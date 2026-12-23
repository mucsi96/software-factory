import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BACKLOG, isActive, nextItem, readBacklog, readTasks, isArchived } from './backlog.ts';
import type { Config, Paths, PrKind } from './config.ts';
import { loadConfig } from './config.ts';
import { checkoutPr, ensureBranch, prepareWorkspace, syncBranch } from './git.ts';
import type { Pr } from './github.ts';
import { block, comment, merge, openPrs, prState, retarget } from './github.ts';
import { runGates } from './gates.ts';
import { describeEvent, runAgent } from './opencode.ts';
import { costReport, itemCost, percent, quotaNow, readLedger, sumQuota, usd, windowLabel } from './costs.ts';
import type { CostMeta } from './costs.ts';
import { itemOf, prKind } from './pr.ts';
import { must } from './sh.ts';
import type { State } from './state.ts';
import { journal, loadState, saveState } from './state.ts';

type Outcome = 'continue' | 'blocked' | 'done';

type Ctx = { config: Config; paths: Paths; state: State };

const BOOTSTRAP = [
  { id: 'scaffold', agent: 'factory-scaffold', done: (t: string) => existsSync(join(t, 'openspec/config.yaml')) },
  { id: 'inventory', agent: 'factory-inventory', done: (t: string) => existsSync(join(t, BACKLOG)) },
] as const;

const branchRule = (branch: string): string =>
  `All migration work happens on the branch \`${branch}\` (it replaces \`main\` only at cutover). Create your branch from \`origin/${branch}\` and open pull requests against it (\`gh pr create --base ${branch}\`). Never commit to, push to or open pull requests against \`main\`.`;

const session = (ctx: Ctx, agent: string, role: 'author' | 'implement', title: string, meta: CostMeta, prompt: string): Promise<void> =>
  runAgent({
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
  });

const stop = (ctx: Ctx, pr: Pr | null, reason: string): Outcome => {
  const url = pr
    ? block(ctx.config.target.repo, pr, reason, ctx.paths.target)
    : must('gh', ['issue', 'create', '--repo', ctx.config.target.repo, '--title', 'Factory stopped', '--body', `${reason}\n\nRun \`npm run factory -- unblock\` after fixing it.`], ctx.paths.target);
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
  const { config, paths, state } = ctx;
  checkoutPr(paths.target, config.target.repo, pr.number);
  journal(paths.state, 'gating', { pr: pr.number, kind });
  const results = await runGates(kind, pr, config, paths);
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
  const key = String(pr.number);
  const attempts = state.fixAttempts[key] ?? 0;
  if (attempts >= config.budget.maxFixAttempts) {
    return stop(ctx, pr, `Gates still fail after ${attempts} fix attempts.\n\n${results.filter((r) => !r.pass).map((r) => r.report).join('\n\n')}`);
  }
  state.fixAttempts[key] = attempts + 1;
  const failing = results.filter((r) => !r.pass).map((r) => r.report).join('\n\n');
  writeFileSync(join(paths.out, 'findings.md'), failing);
  await session(
    ctx,
    'factory-fix',
    kind === 'plan' || kind === 'bootstrap' ? 'author' : 'implement',
    `factory fix #${pr.number} (${attempts + 1})`,
    { stage: `fix:${kind}`, item: itemOf(pr.title), pr: pr.number },
    [
      `Fix pull request #${pr.number} "${pr.title}" (${pr.url}), a ${kind} pull request. Its branch \`${pr.headRefName}\` is checked out.`,
      `This is fix attempt ${attempts + 1} of ${config.budget.maxFixAttempts}. The gate findings are in \`.factory/out/findings.md\` and in the PR comments.`,
    ].join('\n'),
  );
  journal(paths.state, 'fixed', { pr: pr.number, attempt: attempts + 1 });
  return 'continue';
};

const cycle = async (ctx: Ctx): Promise<Outcome> => {
  const { config, paths, state } = ctx;
  const repo = config.target.repo;

  if (state.blocked) {
    const stillBlocked = state.blocked.pr === 0 || prState(repo, state.blocked.pr, paths.target) === 'OPEN';
    if (stillBlocked) return 'blocked';
    journal(paths.state, 'unblocked', { pr: state.blocked.pr });
    state.blocked = null;
  }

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

  const stage = BOOTSTRAP.find((s) => !s.done(paths.target));
  if (stage) {
    journal(paths.state, 'bootstrap', { stage: stage.id });
    await session(ctx, stage.agent, 'author', `factory bootstrap ${stage.id}`, { stage: `bootstrap:${stage.id}`, item: 'bootstrap', pr: null }, `Run the bootstrap stage \`${stage.id}\`. Open the pull request titled \`factory-bootstrap - ${stage.id}\`, then stop.`);
    return expectPr(ctx, `factory-bootstrap - ${stage.id}`, stage.id);
  }

  const item = nextItem(paths.target);
  if (!item) return 'done';
  const header = `Backlog item **${item.id} \`${item.capability}\` (${item.kind})** - ${item.title}. Change name: \`${item.changeId}\`.`;

  if (!isActive(paths.target, item.changeId)) {
    journal(paths.state, 'spec', { item: item.id });
    await session(ctx, 'factory-spec', 'author', `factory spec ${item.id}`, { stage: 'spec', item: item.id, pr: null }, `${header}\nSpecify and plan it, open its plan pull request, then stop.`);
    return expectPr(ctx, `${item.changeId} - plan`, `spec:${item.id}`);
  }

  const next = readTasks(paths.target, item.changeId).find((t) => !t.done);
  if (next) {
    journal(paths.state, 'implement', { item: item.id, task: next.id });
    rmSync(join(paths.out, 'screenshots'), { recursive: true, force: true });
    await session(ctx, 'factory-implement', 'implement', `factory ${item.id} ${next.id}`, { stage: `implement:${next.id}`, item: item.id, pr: null }, `${header}\nImplement the next step (first unchecked checkbox: ${next.id} ${next.text}), open its pull request, then stop.`);
    return expectPr(ctx, `${item.changeId} - ${next.id}`, `step:${item.id}:${next.id}`);
  }

  journal(paths.state, 'archive', { item: item.id });
  await session(ctx, 'factory-archive', 'author', `factory archive ${item.id}`, { stage: 'archive', item: item.id, pr: null }, `${header}\nAll tasks are done. Archive the change, mark the backlog item done, open the archive pull request, then stop.`);
  return expectPr(ctx, `${item.changeId} - archive`, `archive:${item.id}`);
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

const withLock = async <T>(paths: Paths, fn: () => Promise<T>): Promise<T> => {
  mkdirSync(paths.work, { recursive: true });
  const lock = join(paths.work, '.lock');
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'));
    const alive = (() => { try { process.kill(pid, 0); return true; } catch { return false; } })();
    if (alive) throw new Error(`Another factory run (pid ${pid}) is active.`);
  }
  writeFileSync(lock, String(process.pid));
  try {
    return await fn();
  } finally {
    rmSync(lock, { force: true });
  }
};

const runLoop = async (ctx: Ctx, opts: { once: boolean }): Promise<Outcome | 'budget'> => {
  const started = Date.now();
  const loop = async (n: number): Promise<Outcome | 'budget'> => {
    const hours = (Date.now() - started) / 3_600_000;
    if (!opts.once && (n >= ctx.config.budget.maxCyclesPerRun || hours >= ctx.config.budget.maxHoursPerRun || !inWindow(ctx.config))) {
      journal(ctx.paths.state, 'budget-or-window-exhausted', { cycles: n, hours: hours.toFixed(2) });
      return 'budget';
    }
    const outcome = await cycle(ctx).then(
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
    saveState(ctx.paths.state, ctx.state);
    if (outcome !== 'continue' || opts.once) return outcome;
    return loop(n + 1);
  };
  return loop(0);
};

const status = (ctx: Ctx): void => {
  const { paths, config, state } = ctx;
  ensureBranch(paths.target, config.target.branch, config.legacy.ref);
  syncBranch(paths.target, config.target.branch);
  const items = readBacklog(paths.target);
  const done = items.filter((i) => i.status === '-' || isArchived(paths.target, i.changeId));
  const current = nextItem(paths.target);
  console.log(`Target: ${config.target.repo}, branch ${config.target.branch} (legacy: ${config.legacy.ref})`);
  console.log(`Bootstrap: ${BOOTSTRAP.map((s) => `${s.id} ${s.done(paths.target) ? 'done' : 'todo'}`).join(', ')}`);
  console.log(`Backlog: ${done.length}/${items.length} increments done`);
  if (current) {
    const tasks = readTasks(paths.target, current.changeId);
    console.log(`Current: ${current.id} ${current.capability} - ${current.title} (${tasks.filter((t) => t.done).length}/${tasks.length} tasks)`);
  }
  const ledger = readLedger(paths.costs);
  console.log(`Cost: ${usd(ledger.reduce((n, e) => n + e.apiCost, 0))} API-equivalent over ${ledger.length} agent runs (npm run factory -- costs)`);
  console.log(`Subscription quota now: ${quotaNow(ledger)}`);
  console.log(`Blocked: ${state.blocked ? `${state.blocked.url} - ${state.blocked.reason.split('\n')[0]}` : 'no'}`);
};

/** Follows the newest agent session's log, switching to the next session when one starts. */
const watch = (paths: Paths): void => {
  const newest = (): string | null => {
    const logs = existsSync(paths.logs) ? readdirSync(paths.logs).filter((f) => f.endsWith('.jsonl')) : [];
    return logs.length ? join(paths.logs, logs.sort().at(-1) as string) : null;
  };
  const state = { file: null as string | null, offset: 0 };
  const print = (): void => {
    const file = newest();
    if (!file) return;
    if (file !== state.file) {
      console.log(`\n=== ${file.split('/').at(-1)}`);
      state.file = file;
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.slice(0, -1).map(describeEvent).filter(Boolean).slice(-15).forEach((l) => console.log(`  ${l}`));
      state.offset = statSync(file).size;
      return;
    }
    const content = readFileSync(file);
    const fresh = content.subarray(state.offset).toString('utf8');
    const complete = fresh.slice(0, fresh.lastIndexOf('\n') + 1);
    state.offset += Buffer.byteLength(complete);
    complete.split('\n').map(describeEvent).filter(Boolean).forEach((l) => console.log(`  ${l}`));
  };
  print();
  setInterval(print, 2000);
};

const main = async (): Promise<void> => {
  const [command = 'run', ...rest] = process.argv.slice(2);
  const configIndex = rest.indexOf('--config');
  const configFile = resolve(configIndex >= 0 ? rest[configIndex + 1] : join(import.meta.dirname, '..', 'factory.json'));
  const { config, paths } = loadConfig(configFile);
  const ctx: Ctx = { config, paths, state: loadState(paths.state) };

  if (!['run', 'once', 'status', 'costs', 'watch', 'unblock'].includes(command)) {
    throw new Error(`Unknown command ${command}. Use run, once, status, costs, watch or unblock.`);
  }

  if (command === 'watch') {
    return watch(paths);
  }

  if (command === 'costs') {
    console.log(costReport(readLedger(paths.costs)));
    return;
  }

  if (command === 'unblock') {
    saveState(paths.state, { ...ctx.state, blocked: null, fixAttempts: {} });
    console.log('Unblocked.');
    return;
  }

  await withLock(paths, async () => {
    prepareWorkspace(paths, { target: config.target.repo, legacy: config.legacy, template: config.template });
    cpSync(paths.gates, join(paths.target, '.factory/gates'), { recursive: true });
    cpSync(join(paths.factory, 'templates'), join(paths.target, '.factory/templates'), { recursive: true });
    const openspecConfig = join(paths.target, '.factory/templates/openspec-config.yaml');
    writeFileSync(openspecConfig, readFileSync(openspecConfig, 'utf8').replaceAll('{{BRANCH}}', config.target.branch));
    copyFileSync(configFile, join(paths.target, '.factory/factory.json'));
    if (command === 'status') return status(ctx);
    const outcome = await runLoop(ctx, { once: command === 'once' });
    journal(paths.state, 'run-finished', { outcome });
    process.exitCode = outcome === 'blocked' ? 2 : 0;
  });
};

await main();
