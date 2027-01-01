import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { lockedPid, readJournal, readProgress } from './progress.ts';
import { currentHold, pause, resume } from './checkpoints.ts';
import { describePlan, reset, resetPlan } from './reset.ts';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import type { Config, Factory, Paths, PrKind } from './config.ts';
import { loadFactory } from './config.ts';
import { hasOldLayout, importInstallation } from './import.ts';
import { loadProject, projectIds, projectPaths, selectProjects } from './projects.ts';
import { waitForDisk } from './disk.ts';
import { handOver } from './final.ts';
import { installPermissions } from './permissions.ts';
import { checkoutPr, ensureBranch, exposeLegacy, hasClones, prepareTemplate, prepareWorkspace, removeTemplate, syncBranch } from './git.ts';
import type { Source } from './git.ts';
import type { Pr } from './github.ts';
import { comment, merge, openPrs, mergeable, retarget } from './github.ts';
import { gatesOf, runGates } from './gates.ts';
import { describeEvent, runAgent } from './opencode.ts';
import { allEntries, costReport, itemCost, quotaNow, readLedger, sumQuota, usd } from './costs.ts';
import type { CostMeta } from './costs.ts';
import { percent, windowLabel } from './quota.ts';
import { isComplete } from './overview.ts';
import { itemOf } from './pr.ts';
import { createRepository, isToBeCreated } from './repository.ts';
import { sessionSlots } from './slots.ts';
import type { State } from './state.ts';
import { journal, journalPause, loadState, saveState } from './state.ts';
import type { Ctx, Outcome } from './supervisor.ts';
import { cycleSafely, hold, openCtx, pauseAndRetry, projectLoop, stop, supervise } from './supervisor.ts';
import { serveUi } from './ui.ts';
import type { StageId } from './workflows.ts';
import { isExpected, kindOf, nextStage, sessionRules, stageOfKind, workflowOf } from './workflows.ts';
import { duration, factoryRuntime, readRuntime, runningTime, runtimeTracker, startFactoryRuntime } from './runtime.ts';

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
    prompt: `${prompt}\n\n${sessionRules(ctx.config)}`,
    title,
    meta,
    costs: { ledger: ctx.paths.costs, quota: ctx.paths.quota, pricing: ctx.config.pricing ?? {}, chainGapMinutes: ctx.config.quota?.chainGapMinutes ?? 90 },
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
  const passed = results.length === gatesOf(config, kind).length && results.every((r) => r.pass);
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
  const stage = stageOfKind(workflowOf(config), kind);
  if (!stage) throw new Error(`No stage of the workflow \`${config.workflow}\` opens ${kind} pull requests.`);
  await session(
    ctx,
    stage.fixAgent,
    kind === 'step' || kind === 'archive' ? 'implement' : 'author',
    `factory fix #${pr.number} (${attempts + 1})`,
    { stage: `fix:${kind}`, item: itemOf(pr.title), pr: pr.number },
    [
      `Fix pull request #${pr.number} "${pr.title}" (${pr.url}), a ${kind} pull request. Its branch \`${pr.headRefName}\` is checked out.`,
      `This is fix attempt ${attempts + 1} of ${config.budget.maxFixAttempts}. What to fix (failed gates or a merge conflict) is in \`.factory/out/findings.md\`; gate reports are also in the PR comments.`,
    ].join('\n'),
    { legacy: stage.legacy },
  );
  journal(paths.state, 'fixed', { pr: pr.number, attempt: attempts + 1 });
  return 'continue';
};

/** Next to the gate scripts, so `leak-guard` and a session's own check see the same list. Without the setting, none is left over. */
const installLeakTerms = (config: Config, paths: Paths): void => {
  const file = join(paths.target, '.factory/leak-terms.txt');
  const terms = config.workflow === 'rewrite' ? (config.leakTerms ?? []) : [];
  if (terms.length) writeFileSync(file, `${terms.join('\n')}\n`);
  else rmSync(file, { force: true });
};

/**
 * Copies the gate scripts and config into the target's `.factory/`, and generates
 * the permissions in the project's directory, before every cycle, so edits made while the factory is
 * held take effect on resume without a restart (agents and skills in .opencode/ are read by every
 * new session anyway).
 */
const installFactoryFiles = (ctx: Ctx): void => {
  const { config, paths } = ctx;
  cpSync(paths.gates, join(paths.target, '.factory/gates'), { recursive: true });
  writeFileSync(join(paths.target, '.factory/factory.json'), `${JSON.stringify(config, null, 2)}\n`);
  installLeakTerms(config, paths);
  installPermissions(config, paths);
};

/** What the project takes over, the stage that does it, and what the owner can do if it can't be cloned. */
const sourceOf = (config: Config): { source: Source; stage: StageId; name: string; advice: string } | null => {
  if (config.workflow === 'rewrite') return { source: config.template, stage: 'scaffold', name: 'template', advice: '' };
  if (config.boilerplate === undefined) return null;
  return {
    source: { repo: config.boilerplate },
    stage: 'boilerplate',
    name: 'boilerplate',
    advice: " - To go on without a boilerplate, remove `boilerplate` from the project's project.json.",
  };
};

/**
 * Keeps a clone of the template or boilerplate while it is still to be taken over, and none afterwards: then what was merged
 * counts, and the original may be gone. Returns why there is no clone, in one line for the owner.
 */
const prepareSource = async ({ factory, config, paths }: Ctx): Promise<string | null> => {
  const from = sourceOf(config);
  if (!from || workflowOf(config).bootstrap.find((s) => s.id === from.stage)?.done(paths.target)) {
    removeTemplate(paths.template);
    return null;
  }
  const { source, name, advice } = from;
  const failed = `The ${name} ${source.repo} can't be cloned: `;
  // Tried again, it stays shown as paused with the reason.
  const last = readJournal(paths, 1)[0];
  const retries = last?.event === 'paused' && String(last.reason).startsWith(failed);
  try {
    await prepareTemplate(source, paths.template, async () => {
      await waitForDisk(factory, (pause) => journalPause(paths.state, pause));
      if (!retries) journal(paths.state, 'cloning', { repo: source.repo });
    });
    return null;
  } catch (e) {
    const reason = !(e instanceof Error) ? String(e) : typeof e.cause === 'string' ? e.cause : e.message;
    return `${failed}${reason.trim().replace(/\s*\n\s*/g, ' ')}${advice}`;
  }
};

const cycle = async (ctx: Ctx): Promise<Outcome> => {
  const { config, paths, state } = ctx;
  const repo = config.target.repo;
  const workflow = workflowOf(config);
  const repos = config.workflow === 'rewrite' ? { target: repo, legacy: config.legacy } : { target: repo };

  if (config.workflow === 'goal' && isToBeCreated(config, state)) {
    await waitForDisk(ctx.factory, (pause) => journalPause(paths.state, pause));
    try {
      createRepository(config, paths, state);
    } catch (e) {
      // Not an error of the cycle: that would end in an issue, and there is no repository for it.
      return pauseAndRetry(ctx, e instanceof Error ? e.message : String(e));
    }
  }

  // Before anything else touches the target: without its own .git, git would act on the factory's checkout around it.
  if (!ctx.prepared || !hasClones(paths, repos)) {
    await prepareWorkspace(paths, repos, async (cloning) => {
      await waitForDisk(ctx.factory, (pause) => journalPause(paths.state, pause));
      journal(paths.state, 'cloning', { repo: cloning });
    });
    ctx.prepared = true;
  }
  installFactoryFiles(ctx);

  const branch = config.target.branch;
  const from = config.workflow === 'rewrite' ? config.legacy.ref : config.baseBranch;
  if (ensureBranch(paths.target, branch, from, config.workflow === 'rewrite' ? 'emptied' : 'full')) {
    journal(paths.state, 'branch-created', { branch, from });
  }
  syncBranch(paths.target, branch);

  const problem = await prepareSource(ctx);
  // Like a repository that can't be created: an issue wouldn't say what to do.
  if (problem) return pauseAndRetry(ctx, problem);

  const factoryPrs = openPrs(repo, paths.target)
    .map((pr) => ({ pr, kind: kindOf(workflow, pr.title) }))
    .filter((p): p is { pr: Pr; kind: PrKind } => p.kind !== null)
    // An earlier project on a goal's repository can have left pull requests against its own branch.
    .filter(({ pr }) => config.workflow === 'rewrite' || pr.baseRefName === branch || isExpected(workflow, paths.target, pr.title));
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
  const checkpoint = currentHold(config, paths, readProgress(paths.target, branch, workflow));
  if (checkpoint) return hold(ctx, checkpoint);

  const next = nextStage(workflow, paths.target);
  if (!next) {
    if (config.workflow === 'goal') state.final = handOver(config, paths);
    return 'done';
  }
  journal(paths.state, next.event.name, next.event.data);
  if (next.stage.id === 'implement') rmSync(join(paths.out, 'screenshots'), { recursive: true, force: true });
  await session(ctx, next.stage.agent, next.stage.role, next.title, next.meta, next.prompt, { legacy: next.stage.legacy });
  return expectPr(ctx, next.pr, next.key);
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
  const workflow = workflowOf(config);
  const progress = readProgress(paths.target, branch, workflow);
  const held = currentHold(config, paths, progress);
  console.log(`Bootstrap: ${progress.bootstrap.map((s) => `${s.id} ${s.done ? 'done' : 'todo'}`).join(', ')}`);
  console.log(`Backlog: ${progress.items.filter((i) => i.done).length}/${progress.items.length} increments done`);
  if (progress.current) {
    const { item, tasks } = progress.current;
    console.log(`Current: ${item.id} ${item.capability} - ${item.title} (${tasks.filter((t) => t.done).length}/${tasks.length} tasks)`);
  }
  const waiting = openPrs(config.target.repo, paths.target).filter((pr) => kindOf(workflow, pr.title) !== null && pr.baseRefName === branch);
  console.log(`Open factory PRs: ${waiting.length ? waiting.map((pr) => `#${pr.number} ${pr.title}`).join(', ') : 'none'}`);
  if (state.final && isComplete(readJournal(paths, 50))) console.log(`Final pull request: ${state.final.url} (${state.final.state.toLowerCase()})`);
  const last = readJournal(paths, 1)[0];
  if (last) console.log(`Last event: ${JSON.stringify(last)}`);
  const ledger = readLedger(paths.costs);
  console.log(`Cost: ${usd(ledger.reduce((n, e) => n + e.apiCost, 0))} API-equivalent over ${ledger.length} agent runs (npm run factory -- costs)`);
  console.log(`Running time: ${duration(runningTime(readRuntime(paths), lockedPid(paths)))}`);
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
  console.log(`Factory running time: ${duration(runningTime(factoryRuntime(factory), pid))}`);
  // The subscription is shared, so the newest reading of any project counts.
  console.log(`Subscription quota now: ${quotaNow(allEntries(factory))}`);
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

/** Works on all projects, or only on the wanted one, and serves the dashboard, until the process is stopped. */
const runAll = async (factory: Factory, wanted: string | undefined): Promise<never> => {
  importInstallation(factory);
  // Without any project yet, the other commands can tell this from an earlier version's work directory.
  mkdirSync(factory.projects, { recursive: true });
  if (wanted !== undefined) selectProjects(factory, wanted, false);
  const works = (id: string): boolean => wanted === undefined || id === wanted;
  startFactoryRuntime(factory);
  const track = runtimeTracker();
  track({ work: factory.root });
  const busy = new Set<string>();
  serveUi(factory, works, (id) => busy.has(id));
  const slots = sessionSlots(factory.maxParallelSessions);
  return supervise(
    () => projectIds(factory).filter(works),
    async (id) => {
      const stopTracking = track(projectPaths(factory, id));
      try {
        await projectLoop(factory, id, slots, cycle, busy);
      } finally {
        stopTracking();
      }
    },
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

  if (command === 'run') return withLock(factory, () => runAll(factory, options.project));

  if (command === 'once') {
    await withLock(factory, async () => {
      importInstallation(factory);
      const [id] = selectProjects(factory, options.project, false);
      const ctx = openCtx(factory, id, sessionSlots(factory.maxParallelSessions));
      const outcome = await cycleSafely(ctx, cycle);
      saveState(ctx.paths.state, ctx.state);
      journal(ctx.paths.state, 'run-finished', { outcome });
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
      console.log(`Factory running time${ids.length > 1 ? ` of ${id}` : ''}: ${duration(runningTime(readRuntime(paths), lockedPid(paths)))} over ${readRuntime(paths).length} runs`),
    );
    if (ids.length > 1) {
      const runs = factoryRuntime(factory);
      console.log(`Factory running time in total: ${duration(runningTime(runs, lockedPid(factory)))} over ${runs.length} runs`);
    }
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
    const plan = resetPlan(config, paths);
    console.log(`Project: ${id}`);
    if (plan.blocker) {
      console.error(plan.blocker);
      process.exitCode = 1;
      return;
    }
    console.log(describePlan(plan, paths));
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
