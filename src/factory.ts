import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isActive, isPlanned, nextItem, readTasks } from './backlog.ts';
import { BOOTSTRAP, lockedPid, readJournal, readProgress } from './progress.ts';
import { currentHold, pause, resume } from './checkpoints.ts';
import { describePlan, reset, resetPlan } from './reset.ts';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import type { Config, Factory, Paths, PrKind, RewriteConfig } from './config.ts';
import { loadFactory } from './config.ts';
import { hasOldLayout, importInstallation } from './import.ts';
import { loadProject, projectIds, projectPaths, selectProjects } from './projects.ts';
import { installPermissions } from './permissions.ts';
import { checkoutPr, ensureBranch, exposeLegacy, hasClones, prepareWorkspace, syncBranch } from './git.ts';
import type { Pr } from './github.ts';
import { block, comment, merge, openPrs, prState, mergeable, retarget } from './github.ts';
import { runGates } from './gates.ts';
import { describeEvent, runAgent } from './opencode.ts';
import { costReport, itemCost, lastReadings, percent, quotaNow, readLedger, sumQuota, usd, windowLabel } from './costs.ts';
import type { CostMeta } from './costs.ts';
import { LEGACY_AWARE, itemOf, prKind } from './pr.ts';
import { must, sleep } from './sh.ts';
import type { Slots } from './slots.ts';
import { sessionSlots } from './slots.ts';
import type { State } from './state.ts';
import { journal, loadState, saveState } from './state.ts';
import { serveUi } from './ui.ts';
import { duration, readRuntime, totalRuntime, trackRuntime } from './runtime.ts';

type Outcome = 'continue' | 'blocked' | 'held' | 'done';

type Ctx = {
  config: RewriteConfig;
  paths: Paths;
  state: State;
  /** The session slots all projects share. */
  slots: Slots;
  /** Whether this process has brought the project's clones up to date. */
  prepared: boolean;
};

const branchRule = (branch: string): string =>
  `All work happens on the branch \`${branch}\`. Create your branch from \`origin/${branch}\` and open pull requests against it (\`gh pr create --base ${branch}\`). Never commit to, push to or open pull requests against any other branch.`;

type Access = { legacy: boolean };

/**
 * One fresh agent session. `legacy` decides whether the legacy checkout is in the workspace: only
 * the stages that extract requirements see it; everything that designs or builds the new
 * application works from the specs alone (see exposeLegacy).
 */
const session = (ctx: Ctx, agent: string, role: 'author' | 'implement', title: string, meta: CostMeta, prompt: string, access: Access): Promise<string> => {
  exposeLegacy(ctx.paths, access.legacy);
  return runAgent({
    agent,
    prompt: `${prompt}\n\n${branchRule(ctx.config.target.branch)}`,
    title,
    meta,
    costs: { ledger: ctx.paths.costs, pricing: ctx.config.pricing ?? {}, chainGapMinutes: ctx.config.quota?.chainGapMinutes ?? 90 },
    cwd: ctx.paths.target,
    model: ctx.config.models[role],
    timeoutMinutes: ctx.config.budget.sessionTimeoutMinutes,
    retries: ctx.config.budget.maxAgentRetries,
    archive: ctx.config.opencode.archiveSessions,
    logs: ctx.paths.logs,
    state: ctx.paths.state,
    slots: ctx.slots,
  });
};

const stop = (ctx: Ctx, pr: Pr | null, reason: string): Outcome => {
  const url = pr
    ? block(ctx.config.target.repo, pr, reason, ctx.paths.target)
    : must('gh', ['issue', 'create', '--repo', ctx.config.target.repo, '--title', 'Factory stopped', '--body', `${reason}\n\nRun \`npm run factory -- unblock --project ${ctx.config.id}\` after fixing it.`], ctx.paths.work);
  ctx.state.blocked = { pr: pr?.number ?? 0, url, reason, since: new Date().toISOString() };
  journal(ctx.paths.state, 'blocked', { pr: pr?.number, reason });
  return 'blocked';
};

const expectPr = (ctx: Ctx, prefix: string, stage: string): Outcome => {
  const found = openPrs(ctx.config.target.repo, ctx.paths.target).find((pr) => pr.title.startsWith(prefix));
  if (found) {
    journal(ctx.paths.state, 'pr-opened', { pr: found.number, title: found.title });
    ctx.state.fixAttempts[`nopr:${stage}`] = 0;
    return 'continue';
  }
  const misses = (ctx.state.fixAttempts[`nopr:${stage}`] ?? 0) + 1;
  ctx.state.fixAttempts[`nopr:${stage}`] = misses;
  journal(ctx.paths.state, 'no-pr', { stage, misses });
  return misses > ctx.config.budget.maxFixAttempts
    ? stop(ctx, null, `Stage \`${stage}\` ended ${misses} times without opening a pull request titled \`${prefix}…\`. See the logs in \`${ctx.paths.logs}\`.`)
    : 'continue';
};

const handlePr = async (ctx: Ctx, pr: Pr, kind: PrKind): Promise<Outcome> => {
  const { config, paths } = ctx;
  checkoutPr(paths.target, config.target.repo, pr.number);
  if ((await mergeable(config.target.repo, pr.number, paths.target)) === 'CONFLICTING') {
    // CI doesn't even run on a conflicting PR, so gating it would only wait for nothing.
    journal(paths.state, 'conflict', { pr: pr.number, title: pr.title });
    return fixPr(ctx, pr, kind, [
      '#### Merge conflict',
      '',
      `The branch conflicts with \`${pr.baseRefName}\`, which moved on since the PR was opened. Merge \`origin/${pr.baseRefName}\` into the branch (a merge commit: never rebase or force push), resolve every conflict keeping the intent of both sides, rerun the checks and push. If both sides changed the same behavior differently, the merged \`${pr.baseRefName}\` (already gated) wins, and this PR's change is re-applied on top of it.`,
    ].join('\n'), ['conflict']);
  }
  journal(paths.state, 'gating', { pr: pr.number, kind, title: pr.title, url: pr.url });
  const results = await runGates(kind, pr, config, paths, ctx.slots);
  const passed = results.length === config.gates[kind].length && results.every((r) => r.pass);
  const ledger = readLedger(paths.costs);
  const item = itemOf(pr.title);
  const quota = (entries: typeof ledger): string =>
    Object.entries(sumQuota(entries)).map(([w, u]) => `${percent(u)} of a ${windowLabel(w)} window`).join(', ');
  const itemEntries = item ? ledger.filter((e) => e.item === item) : [];
  const costLine = [
    `_Cost so far: ${item ? `${item} ${usd(itemCost(ledger, item))}${quota(itemEntries) ? ` (${quota(itemEntries)})` : ''}, ` : ''}`,
    `factory total ${usd(ledger.reduce((n, e) => n + e.apiCost, 0))} API-equivalent${quota(ledger) ? ` (${quota(ledger)})` : ''}._`,
  ].join('');
  comment(config.target.repo, pr.number, [`### Factory gates: ${passed ? 'all passed' : 'failed'}`, ...results.map((r) => r.report), costLine].join('\n\n'), paths.target);
  if (passed) {
    merge(config.target.repo, pr, config.target.branch, paths.target);
    journal(paths.state, 'merged', { pr: pr.number, title: pr.title });
    return 'continue';
  }
  const failing = results.filter((r) => !r.pass);
  return fixPr(ctx, pr, kind, failing.map((r) => r.report).join('\n\n'), failing.map((r) => r.gate));
};

/** A fix session for a PR that failed its gates or conflicts with its base; blocks after maxFixAttempts. */
const fixPr = async (ctx: Ctx, pr: Pr, kind: PrKind, findings: string, failed: string[]): Promise<Outcome> => {
  const { config, paths, state } = ctx;
  const key = String(pr.number);
  const attempts = state.fixAttempts[key] ?? 0;
  if (attempts >= config.budget.maxFixAttempts) {
    return stop(ctx, pr, `Still failing after ${attempts} fix attempts.\n\n${findings}`);
  }
  state.fixAttempts[key] = attempts + 1;
  mkdirSync(paths.out, { recursive: true });
  writeFileSync(join(paths.out, 'findings.md'), findings);
  journal(paths.state, 'fixing', { pr: pr.number, title: pr.title, attempt: attempts + 1, failed });
  const legacy = LEGACY_AWARE.has(kind);
  await session(
    ctx,
    legacy ? 'factory-requirements-fix' : 'factory-fix',
    kind === 'step' || kind === 'archive' ? 'implement' : 'author',
    `factory fix #${pr.number} (${attempts + 1})`,
    { stage: `fix:${kind}`, item: itemOf(pr.title), pr: pr.number },
    [
      `Fix pull request #${pr.number} "${pr.title}" (${pr.url}), a ${kind} pull request. Its branch \`${pr.headRefName}\` is checked out.`,
      `This is fix attempt ${attempts + 1} of ${config.budget.maxFixAttempts}. What to fix (failed gates or a merge conflict) is in \`.factory/out/findings.md\`; gate reports are also in the PR comments.`,
    ].join('\n'),
    { legacy },
  );
  journal(paths.state, 'fixed', { pr: pr.number, attempt: attempts + 1 });
  return 'continue';
};

/**
 * Copies the gate scripts, templates and config into the target's `.factory/`, and generates
 * the permissions in the project's directory, before every cycle, so edits made while the factory is
 * held take effect on resume without a restart (agents and skills in .opencode/ are read by every
 * new session anyway).
 */
const installFactoryFiles = (ctx: Ctx): void => {
  const { config, paths } = ctx;
  cpSync(paths.gates, join(paths.target, '.factory/gates'), { recursive: true });
  cpSync(join(paths.factory, 'templates'), join(paths.target, '.factory/templates'), { recursive: true });
  const openspecConfig = join(paths.target, '.factory/templates/openspec-config.yaml');
  writeFileSync(
    openspecConfig,
    readFileSync(openspecConfig, 'utf8').replaceAll('{{BRANCH}}', config.target.branch).replaceAll('{{PRODUCT}}', `${config.product.title}, ${config.product.summary}`),
  );
  writeFileSync(join(paths.target, '.factory/factory.json'), `${JSON.stringify(config, null, 2)}\n`);
  installPermissions(config, paths);
};

const cycle = async (ctx: Ctx): Promise<Outcome> => {
  const { config, paths, state } = ctx;
  const repo = config.target.repo;

  // Until the clones are ensured below, commands run in paths.work: paths.target may be missing.
  if (state.blocked) {
    const errorBlockExpired = state.blocked.pr === 0 && Date.now() - Date.parse(state.blocked.since) > config.budget.errorRetryMinutes * 60_000;
    const stillBlocked = state.blocked.pr === 0 ? !errorBlockExpired : prState(repo, state.blocked.pr, paths.work) === 'OPEN';
    if (stillBlocked) return 'blocked';
    journal(paths.state, 'unblocked', { pr: state.blocked.pr });
    state.blocked = null;
  }

  const paused = currentHold(config, paths, null);
  if (paused) return hold(ctx, paused);

  // Before anything else touches the target: without its own .git, git would act on the factory's checkout around it.
  if (!ctx.prepared || !hasClones(paths)) {
    await prepareWorkspace(paths, { target: repo, legacy: config.legacy, template: config.template }, (cloning) =>
      journal(paths.state, 'cloning', { repo: cloning }),
    );
    ctx.prepared = true;
  }
  installFactoryFiles(ctx);

  const branch = config.target.branch;
  if (ensureBranch(paths.target, branch, config.legacy.ref)) {
    journal(paths.state, 'branch-created', { branch, from: config.legacy.ref });
  }
  syncBranch(paths.target, branch);

  const factoryPrs = openPrs(repo, paths.target)
    .map((pr) => ({ pr, kind: prKind(pr.title) }))
    .filter((p): p is { pr: Pr; kind: PrKind } => p.kind !== null);
  factoryPrs
    .filter(({ pr }) => pr.baseRefName !== branch)
    .forEach(({ pr }) => {
      retarget(repo, pr.number, branch, paths.target);
      journal(paths.state, 'retargeted', { pr: pr.number, from: pr.baseRefName, to: branch });
    });
  const open = factoryPrs
    .map(({ pr, kind }) => ({ pr: { ...pr, baseRefName: branch }, kind }))
    .sort((a, b) => a.pr.number - b.pr.number);
  if (open.length) {
    return handlePr(ctx, open[0].pr, open[0].kind);
  }

  // Checkpoints are reached when a PR merges, so they are checked once no PR is open.
  const checkpoint = currentHold(config, paths, readProgress(paths.target, branch));
  if (checkpoint) return hold(ctx, checkpoint);

  const stage = BOOTSTRAP.find((s) => !s.done(paths.target));
  if (stage) {
    journal(paths.state, 'bootstrap', { stage: stage.id });
    await session(ctx, stage.agent, 'author', `factory bootstrap ${stage.id}`, { stage: `bootstrap:${stage.id}`, item: 'bootstrap', pr: null }, `Run the bootstrap stage \`${stage.id}\`. Open the pull request titled \`factory-bootstrap - ${stage.id}\`, then stop.`, { legacy: stage.legacy });
    return expectPr(ctx, `factory-bootstrap - ${stage.id}`, stage.id);
  }

  const item = nextItem(paths.target);
  if (!item) return 'done';
  const header = `Backlog item **${item.id} \`${item.capability}\` (${item.kind})** - ${item.title}. Change name: \`${item.changeId}\`.`;

  if (!isActive(paths.target, item.changeId)) {
    journal(paths.state, 'requirements', { item: item.id });
    await session(ctx, 'factory-requirements', 'author', `factory requirements ${item.id}`, { stage: 'requirements', item: item.id, pr: null }, `${header}\nWrite its requirements (proposal and specs), open the requirements pull request, then stop.`, { legacy: true });
    return expectPr(ctx, `${item.changeId} - requirements`, `requirements:${item.id}`);
  }

  if (!isPlanned(paths.target, item.changeId)) {
    journal(paths.state, 'design', { item: item.id });
    await session(ctx, 'factory-design', 'author', `factory design ${item.id}`, { stage: 'design', item: item.id, pr: null }, `${header}\nIts requirements are merged in \`openspec/changes/${item.changeId}/\`. Design it and break it into tasks, open its plan pull request, then stop.`, { legacy: false });
    return expectPr(ctx, `${item.changeId} - plan`, `design:${item.id}`);
  }

  const next = readTasks(paths.target, item.changeId).find((t) => !t.done);
  if (next) {
    journal(paths.state, 'implement', { item: item.id, task: next.id });
    rmSync(join(paths.out, 'screenshots'), { recursive: true, force: true });
    await session(ctx, 'factory-implement', 'implement', `factory ${item.id} ${next.id}`, { stage: `implement:${next.id}`, item: item.id, pr: null }, `${header}\nImplement the next step (first unchecked checkbox: ${next.id} ${next.text}), open its pull request, then stop.`, { legacy: false });
    return expectPr(ctx, `${item.changeId} - ${next.id}`, `step:${item.id}:${next.id}`);
  }

  journal(paths.state, 'archive', { item: item.id });
  await session(ctx, 'factory-archive', 'author', `factory archive ${item.id}`, { stage: 'archive', item: item.id, pr: null }, `${header}\nAll tasks are done. Archive the change, mark the backlog item done, open the archive pull request, then stop.`, { legacy: false });
  return expectPr(ctx, `${item.changeId} - archive`, `archive:${item.id}`);
};

/** Journals a hold once (not on every poll, but again after re-cloning) and tells the loop to wait for `resume`. */
const hold = (ctx: Ctx, h: { id: string; reason: string }): Outcome => {
  const last = readJournal(ctx.paths, 50).reverse().find((e) => e.event === 'held' || e.event === 'resumed' || e.event === 'cloning');
  if (!(last?.event === 'held' && last.checkpoint === h.id)) {
    journal(ctx.paths.state, 'held', { checkpoint: h.id, reason: h.reason });
  }
  return 'held';
};

const minutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const inWindow = (config: Config, now = new Date()): boolean => {
  if (!config.schedule) return true;
  const t = now.getHours() * 60 + now.getMinutes();
  const [start, end] = [minutes(config.schedule.windowStart), minutes(config.schedule.windowEnd)];
  return start <= end ? t >= start && t < end : t >= start || t < end;
};

const withLock = async <T>({ root, lock }: Factory, fn: () => Promise<T>): Promise<T> => {
  mkdirSync(root, { recursive: true });
  const pid = lockedPid({ lock });
  if (pid) throw new Error(`Another factory run (pid ${pid}) is active. Stop it first (Ctrl+C in its terminal).`);
  writeFileSync(lock, String(process.pid));
  try {
    return await fn();
  } finally {
    rmSync(lock, { force: true });
  }
};

const cycleSafely = (ctx: Ctx): Promise<Outcome> =>
  cycle(ctx).then(
    (o) => {
      ctx.state.fixAttempts.errors = 0;
      return o;
    },
    (e: unknown) => {
      journal(ctx.paths.state, 'cycle-error', { error: String(e) });
      const errors = (ctx.state.fixAttempts.errors ?? 0) + 1;
      ctx.state.fixAttempts.errors = errors;
      return errors > ctx.config.budget.maxFixAttempts
        ? stop(ctx, null, `The orchestrator failed ${errors} times in a row:\n\n\`\`\`\n${String(e).slice(0, 3000)}\n\`\`\``)
        : ('continue' as Outcome);
    },
  );

const msUntil = (hhmm: string, now = new Date()): number => {
  const [h, m] = hhmm.split(':').map(Number);
  const next = new Date(now);
  next.setHours(h, m, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
};

/** Why the factory should wait before the next cycle, if it should: schedule window or subscription quota. */
const pauseReason = (ctx: Ctx): { ms: number; reason: string } | null => {
  const { config } = ctx;
  if (config.schedule && !inWindow(config)) {
    return { ms: msUntil(config.schedule.windowStart), reason: `outside the schedule window (${config.schedule.windowStart}-${config.schedule.windowEnd})` };
  }
  const limits = config.budget.pauseAtQuota ?? {};
  const now = Date.now();
  const exhausted = lastReadings(readLedger(ctx.paths.costs)).filter(
    (r) => limits[r.window] !== undefined && r.utilization >= limits[r.window] && r.resetsAt * 1000 > now,
  );
  if (!exhausted.length) return null;
  return {
    ms: Math.max(...exhausted.map((r) => r.resetsAt * 1000)) - now + 60_000,
    reason: `subscription quota: ${exhausted.map((r) => `${windowLabel(r.window)} at ${percent(r.utilization)}`).join(', ')}`,
  };
};

const HOLD_POLL_MS = 10_000;

/** Runs until the backlog is done. Waits out blocks, the schedule window and exhausted quota instead of exiting. */
const runForever = async (ctx: Ctx): Promise<Outcome> => {
  for (;;) {
    ctx.state = loadState(ctx.paths.state);
    const pause = pauseReason(ctx);
    if (pause) {
      journal(ctx.paths.state, 'paused', { reason: pause.reason, until: new Date(Date.now() + pause.ms).toISOString() });
      await sleep(pause.ms);
      continue;
    }
    const outcome = await cycleSafely(ctx);
    saveState(ctx.paths.state, ctx.state);
    if (outcome === 'done') return outcome;
    if (outcome === 'blocked') await sleep(ctx.config.budget.blockedPollMinutes * 60_000);
    if (outcome === 'held') await sleep(HOLD_POLL_MS);
  }
};

/** Time counts up to now only for the project the running process works on: its last span is refreshed every 30 seconds. */
const runningTime = (paths: Paths): number => {
  const runs = readRuntime(paths);
  return totalRuntime(runs, lockedPid(paths) !== null && Date.now() - (runs.at(-1)?.last ?? 0) < 120_000);
};

/**
 * Read-only progress report of one project. It never touches the working tree (a running factory may be using it):
 * it reads openspec/ from origin/<branch> into a temporary directory.
 */
const status = ({ config, paths, state }: Opened): void => {
  const branch = config.target.branch;
  console.log(`Target: ${config.target.repo}, branch ${branch}${config.workflow === 'rewrite' ? ` (requirements from ${config.legacy.repo}@${config.legacy.ref})` : ''}`);
  if (!existsSync(join(paths.target, '.git'))) {
    console.log('Not started yet: run `npm run factory -- run`.');
    return;
  }
  const progress = readProgress(paths.target, branch);
  const held = currentHold(config, paths, progress);
  console.log(`Bootstrap: ${progress.bootstrap.map((s) => `${s.id} ${s.done ? 'done' : 'todo'}`).join(', ')}`);
  console.log(`Backlog: ${progress.items.filter((i) => i.done).length}/${progress.items.length} increments done`);
  if (progress.current) {
    const { item, tasks } = progress.current;
    console.log(`Current: ${item.id} ${item.capability} - ${item.title} (${tasks.filter((t) => t.done).length}/${tasks.length} tasks)`);
  }
  const waiting = openPrs(config.target.repo, paths.target).filter((pr) => prKind(pr.title) !== null && pr.baseRefName === branch);
  console.log(`Open factory PRs: ${waiting.length ? waiting.map((pr) => `#${pr.number} ${pr.title}`).join(', ') : 'none'}`);
  const last = readJournal(paths, 1)[0];
  if (last) console.log(`Last event: ${JSON.stringify(last)}`);
  const ledger = readLedger(paths.costs);
  console.log(`Cost: ${usd(ledger.reduce((n, e) => n + e.apiCost, 0))} API-equivalent over ${ledger.length} agent runs (npm run factory -- costs)`);
  console.log(`Running time: ${duration(runningTime(paths))}`);
  console.log(`Blocked: ${state.blocked ? `${state.blocked.url} - ${state.blocked.reason.split('\n')[0]}` : 'no'}`);
  console.log(`Held: ${held ? `${held.id} - ${held.reason} Resume with \`npm run factory -- resume --project ${config.id}\`.` : 'no'}`);
};

/** The status of every given project, then what they share. One that can't be read doesn't hide the others. */
const statusOf = (factory: Factory, ids: string[]): void => {
  ids.forEach((id) => {
    console.log(`Project: ${id}`);
    try {
      status(openProject(factory, id));
    } catch (e) {
      console.log(`Can't show its status: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    }
    console.log('');
  });
  const pid = lockedPid(factory);
  console.log(`Factory process: ${pid ? `running (pid ${pid})` : 'not running'}`);
  // The subscription is shared, so the newest reading of any project counts.
  console.log(`Subscription quota now: ${quotaNow(projectIds(factory).flatMap((id) => readLedger(projectPaths(factory, id).costs)))}`);
};

/**
 * Follows the newest agent session's log of every selected project, switching to the next session
 * when one starts. With several projects, every line names its project.
 */
const watch = (factory: Factory, select: () => string[]): void => {
  const seen = new Map<string, { file: string; offset: number }>();
  const newest = ({ logs }: Paths): string | undefined =>
    existsSync(logs) ? readdirSync(logs).filter((f) => f.endsWith('.jsonl')).sort().at(-1) : undefined;
  const print = (id: string, label: string): void => {
    const paths = projectPaths(factory, id);
    const file = newest(paths);
    if (!file) return;
    const content = readFileSync(join(paths.logs, file));
    const before = seen.get(id);
    const known = before?.file === file ? before.offset : null;
    const fresh = content.subarray(known ?? 0).toString('utf8');
    const complete = fresh.slice(0, fresh.lastIndexOf('\n') + 1);
    seen.set(id, { file, offset: (known ?? 0) + Buffer.byteLength(complete) });
    if (known === null) console.log(`\n=== ${label}${file}`);
    const lines = complete.split('\n').map(describeEvent).filter(Boolean);
    (known === null ? lines.slice(-15) : lines).forEach((l) => console.log(`  ${label}${l}`));
  };
  const printAll = (): void => {
    const ids = select();
    ids.forEach((id) => print(id, ids.length > 1 ? `[${id}] ` : ''));
  };
  printAll();
  setInterval(printAll, 2000);
};

type Opened = { config: Config; paths: Paths; state: State };

const openProject = (factory: Factory, id: string): Opened => {
  const { config, paths } = loadProject(factory, id);
  return { config, paths, state: loadState(paths.state) };
};

const asRewrite = (config: Config): RewriteConfig => {
  if (config.workflow !== 'rewrite') throw new Error(`Project \`${config.id}\` has the workflow \`${config.workflow}\`, which this version can't run yet.`);
  return config;
};

/** Only `run` and `once` import an old installation, because only they hold the lock. */
const assertImported = (factory: Factory): void => {
  if (!hasOldLayout(factory) && existsSync(factory.projects)) return;
  const pid = lockedPid(factory);
  throw new Error(
    pid
      ? `The running factory (pid ${pid}) is an earlier version. To use this command and the dashboard, restart it: Ctrl+C in its terminal, then \`npm run factory -- run\`.`
      : 'The project is not set up in its own directory yet. Start the factory once with `npm run factory -- run`; that does it.',
  );
};

const main = async (): Promise<void> => {
  const { values: options, positionals } = parseArgs({
    allowPositionals: true,
    options: { config: { type: 'string' }, project: { type: 'string' }, confirm: { type: 'string' } },
  });
  const [command = 'run', ...words] = positionals;
  const configFile = resolve(options.config ?? join(import.meta.dirname, '..', 'factory.json'));
  const commands = ['run', 'once', 'status', 'costs', 'watch', 'ui', 'unblock', 'pause', 'resume', 'reset'];
  if (!commands.includes(command)) {
    throw new Error(`Unknown command ${command}. Use ${commands.join(', ')}.`);
  }
  const factory = loadFactory(configFile);

  if (command === 'run' || command === 'once') {
    await withLock(factory, async () => {
      importInstallation(factory);
      const [id] = selectProjects(factory, options.project, false);
      const { config, paths, state } = openProject(factory, id);
      const ctx: Ctx = { config: asRewrite(config), paths, state, slots: sessionSlots(factory.maxParallelSessions), prepared: false };
      if (command === 'run') {
        trackRuntime(paths);
        serveUi(factory);
      }
      const outcome = command === 'once'
        ? await cycleSafely(ctx).then((o) => { saveState(paths.state, ctx.state); return o; })
        : await runForever(ctx);
      journal(paths.state, 'run-finished', { outcome });
    });
    process.exit(process.exitCode ?? 0);
  }

  assertImported(factory);
  // The dashboard shows every project, also when there is none yet.
  if (command === 'ui') return serveUi(factory);

  const reads = ['status', 'costs', 'watch'].includes(command);
  const select = (): string[] => selectProjects(factory, options.project, reads);
  const ids = select();

  if (command === 'status') return statusOf(factory, ids);

  if (command === 'watch') return watch(factory, select);

  if (command === 'costs') {
    const all = ids.map((id) => ({ id, paths: projectPaths(factory, id) }));
    all.forEach(({ id, paths }) =>
      console.log(`Factory running time${ids.length > 1 ? ` of ${id}` : ''}: ${duration(runningTime(paths))} over ${readRuntime(paths).length} runs`),
    );
    console.log(costReport(Object.fromEntries(all.map(({ id, paths }) => [id, readLedger(paths.costs)]))));
    return;
  }

  const [id] = ids;
  const { config, paths, state } = openProject(factory, id);

  if (command === 'pause') {
    pause(paths, words.join(' ') || undefined);
    console.log(`Paused ${id}: the factory stops before its next session${lockedPid(paths) ? ' (the running session finishes first)' : ''}. Resume with \`npm run factory -- resume --project ${id}\`.`);
    return;
  }

  if (command === 'reset') {
    asRewrite(config);
    const plan = resetPlan(config, paths);
    console.log(`Project: ${id}`);
    console.log(describePlan(plan, paths));
    if (plan.blocker) {
      console.error(`\n${plan.blocker}`);
      process.exitCode = 1;
      return;
    }
    const confirm =
      options.confirm ??
      (await (async () => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = await rl.question(`\nThis can't be undone on GitHub. Type the branch name (${plan.branch}) to start over: `);
        rl.close();
        return answer.trim();
      })());
    if (confirm !== plan.branch) {
      console.log('Not confirmed; nothing changed.');
      process.exitCode = 1;
      return;
    }
    console.log(`Reset. The old history is in ${reset(config, paths, confirm)}.`);
    return;
  }

  if (command === 'resume') {
    const resumed = resume(config, paths);
    console.log(resumed ? `Resumed ${id} (${resumed}).${lockedPid(paths) ? ' The factory continues within seconds.' : ' Start the factory with `npm run factory -- run`.'}` : `Nothing to resume: ${id} is not held.`);
    return;
  }

  // unblock
  saveState(paths.state, { ...state, blocked: null, fixAttempts: {} });
  console.log(`Unblocked ${id}.`);
};

await main();
