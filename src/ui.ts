import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { bottlenecksOf } from './bottlenecks.ts';
import type { Config, Paths } from './config.ts';
import type { CostEntry } from './costs.ts';
import { groupCosts, lastReadings, measureSession, readLedger, sumQuota } from './costs.ts';
import type { Check } from './github.ts';
import { openPrs, prChecks } from './github.ts';
import { pipelineOf } from './pipeline.ts';
import { parseEvent } from './opencode.ts';
import { prKind } from './pr.ts';
import type { JournalEvent } from './progress.ts';
import { lockedPid, readJournal, readProgress } from './progress.ts';
import { loadState } from './state.ts';
import type { Hold } from './checkpoints.ts';
import { currentHold, pause, resume } from './checkpoints.ts';
import { describePlan, reset, resetPlan } from './reset.ts';
import { readRuntime, totalRuntime } from './runtime.ts';

/** Caches a slow lookup (git, GitHub, OpenCode API) for a while, keeping the last good value on errors. */
const cached = <T>(ms: number, fn: () => T): (() => T | null) => {
  const memo: { at: number; value: T | null } = { at: 0, value: null };
  return () => {
    if (Date.now() - memo.at > ms) {
      memo.at = Date.now();
      try {
        memo.value = fn();
      } catch (e) {
        console.warn(`[ui] ${String(e).slice(0, 200)}`);
      }
    }
    return memo.value;
  };
};

const logFiles = (paths: Paths): string[] =>
  existsSync(paths.logs) ? readdirSync(paths.logs).filter((f) => f.endsWith('.jsonl')).sort() : [];

const sessionOf = (file: string): string | null => {
  const first = readFileSync(file, 'utf8').split('\n', 1)[0];
  try {
    return (JSON.parse(first) as { sessionID?: string }).sessionID ?? null;
  } catch {
    return null;
  }
};

const agentOf = (name: string): string => /-(factory-[a-z-]+)\.jsonl$/.exec(name)?.[1] ?? 'unknown';

const startedAt = (name: string): number => Date.parse(name.slice(0, 24).replace(/T(\d\d)-(\d\d)-(\d\d)/, 'T$1:$2:$3'));

/** The newest agent action of a session log, read from its tail, for the one-line ticker on the factory floor. */
const lastAction = (file: string) => {
  const size = statSync(file).size;
  const tail = readFileSync(file).subarray(Math.max(0, size - 256 * 1024)).toString('utf8').split('\n');
  for (let i = tail.length - 1; i >= 0; i--) {
    const a = parseEvent(tail[i], 200);
    if (a) return a;
  }
  return null;
};

const WORK_EVENTS = new Set(['bootstrap', 'requirements', 'design', 'implement', 'archive', 'gating', 'fixing']);

type Phase = 'working' | 'held' | 'paused' | 'blocked' | 'stopped' | 'done';

const phaseOf = (pid: number | null, blocked: boolean, hold: Hold | null, journal: JournalEvent[]): { phase: Phase; until?: string; reason?: string } => {
  const last = journal.at(-1);
  if (blocked) return { phase: 'blocked' };
  if (!pid) return { phase: last?.event === 'run-finished' && last.outcome === 'done' ? 'done' : 'stopped' };
  // A requested pause takes effect after the running session; until then the factory is still working.
  const holding = [...journal].reverse().find((e) => e.event === 'held' || e.event === 'resumed' || WORK_EVENTS.has(e.event));
  if (hold && holding?.event === 'held') return { phase: 'held' };
  const pause = [...journal].reverse().find((e) => e.event === 'paused' || WORK_EVENTS.has(e.event));
  if (pause?.event === 'paused' && Date.parse(String(pause.until)) > Date.now()) {
    return { phase: 'paused', until: String(pause.until), reason: String(pause.reason) };
  }
  return { phase: 'working' };
};

const slimRun = (e: CostEntry) => ({
  at: e.at,
  agent: e.agent,
  stage: e.stage,
  item: e.item,
  pr: e.pr,
  sessionID: e.sessionID,
  sessions: e.sessions.length,
  apiCost: e.apiCost,
  quota: e.quota?.used ?? {},
  tokens: e.tokens,
  error: e.error,
  durationMs: e.durationMs,
});

// All interfaces, so a browser on the LAN can open it directly. There is no login: keep the port firewalled to the LAN.
const HOST = '0.0.0.0';
const PORT = 4545;

export const serveUi = (config: Config, paths: Paths): void => {
  const pricing = config.pricing ?? {};
  const progress = cached(30_000, () => readProgress(paths.target, config.target.branch));
  const prs = cached(30_000, () =>
    openPrs(config.target.repo, paths.target)
      .filter((pr) => prKind(pr.title) !== null)
      .map((pr) => ({ number: pr.number, title: pr.title, url: pr.url, kind: prKind(pr.title), base: pr.baseRefName })),
  );
  const bottlenecks = cached(30_000, () => bottlenecksOf(readJournal(paths, Infinity), readRuntime(paths)));
  const checks = new Map<number, () => Check[] | null>();
  const ciOf = (pr: number) => {
    if (!checks.has(pr)) checks.set(pr, cached(15_000, () => prChecks(config.target.repo, pr, paths.target)));
    return (checks.get(pr) as () => Check[] | null)();
  };
  const live = new Map<string, () => ReturnType<typeof measureSession> | null>();
  const measure = (sessionID: string) => {
    if (!live.has(sessionID)) live.set(sessionID, cached(10_000, () => measureSession(sessionID, paths.target, pricing)));
    return (live.get(sessionID) as () => ReturnType<typeof measureSession> | null)();
  };

  const state = () => {
    const ledger = readLedger(paths.costs);
    const finished = new Set(ledger.map((e) => e.sessionID));
    const journal = readJournal(paths, 300);
    const factoryState = loadState(paths.state);
    const pid = lockedPid(paths);
    const hold = currentHold(config, paths, progress());
    const newest = logFiles(paths).at(-1);
    const newestSession = newest ? sessionOf(join(paths.logs, newest)) : null;
    const activeRunning = Boolean(pid && newest && (!newestSession || !finished.has(newestSession)));
    const context = [...journal].reverse().find((e) => WORK_EVENTS.has(e.event)) ?? null;
    const activeAgent = activeRunning && newest ? agentOf(newest) : null;
    const pipeline = pipelineOf(journal, config.gates, activeAgent);
    const ciGate = pipeline.gates.find((g) => g.id === 'ci');
    // CI is looked up only while the PR is at the gates: that's when the factory waits for it.
    const ci = pipeline.pr && pipeline.step === 'gates' && ciGate ? ciOf(pipeline.pr.number) : null;
    return {
      now: Date.now(),
      factory: {
        repo: config.target.repo,
        branch: config.target.branch,
        legacy: config.workflow === 'rewrite' ? config.legacy.ref : null,
        pid,
        ...phaseOf(pid, factoryState.blocked !== null, hold, journal),
        blocked: factoryState.blocked,
        hold,
        maxFixAttempts: config.budget.maxFixAttempts,
        blockedPollMinutes: config.budget.blockedPollMinutes,
        errorRetryMinutes: config.budget.errorRetryMinutes,
      },
      active:
        activeRunning && newest
          ? {
              agent: agentOf(newest),
              log: newest,
              sessionID: newestSession,
              startedAt: startedAt(newest),
              context,
              live: newestSession ? measure(newestSession) : null,
              lastAction: lastAction(join(paths.logs, newest)),
            }
          : null,
      pipeline: { ...pipeline, ci },
      progress: progress(),
      prs: prs(),
      bottlenecks: bottlenecks(),
      costs: {
        total: ledger.reduce((n, e) => n + e.apiCost, 0),
        runtimeMs: totalRuntime(readRuntime(paths), pid !== null),
        runtimeRuns: readRuntime(paths).length,
        agentMs: ledger.reduce((n, e) => n + (e.durationMs ?? 0), 0),
        billed: ledger.reduce((n, e) => n + e.reportedCost, 0),
        runs: ledger.length,
        quotaUsed: sumQuota(ledger),
        quotaNow: lastReadings(ledger),
        byAgent: groupCosts(ledger, (e) => e.agent),
        byItem: groupCosts(ledger, (e) => e.item ?? '(none)'),
      },
      runs: ledger.slice(-60).reverse().map(slimRun),
      journal: journal.slice(-80).reverse(),
    };
  };

  const feed = (file: string | null, offset: number) => {
    const name = file && logFiles(paths).includes(file) ? file : logFiles(paths).at(-1);
    if (!name) return { file: null, offset: 0, actions: [] };
    const path = join(paths.logs, name);
    const size = statSync(path).size;
    const start = name === file && offset <= size ? offset : 0;
    const chunk = readFileSync(path).subarray(start).toString('utf8');
    const complete = chunk.slice(0, chunk.lastIndexOf('\n') + 1);
    const actions = complete.split('\n').map((l) => parseEvent(l)).filter((a) => a !== null);
    return {
      file: name,
      agent: agentOf(name),
      offset: start + Buffer.byteLength(complete),
      actions: start === 0 ? actions.slice(-300) : actions,
    };
  };

  const html = join(paths.factory, 'ui/index.html');
  createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    };
    try {
      if (url.pathname === '/') return send(200, 'text/html; charset=utf-8', readFileSync(html, 'utf8'));
      if (url.pathname === '/api/state') return send(200, 'application/json', JSON.stringify(state()));
      if (url.pathname === '/api/reset-plan') {
        const plan = resetPlan(config, paths);
        return send(200, 'application/json', JSON.stringify({ ...plan, text: describePlan(plan, paths) }));
      }
      if (req.method === 'POST' && url.pathname === '/api/reset') {
        if (req.headers['x-factory'] !== '1') return send(403, 'text/plain', 'Forbidden');
        try {
          const archive = reset(config, paths, url.searchParams.get('confirm') ?? '');
          return send(200, 'application/json', JSON.stringify({ archive }));
        } catch (e) {
          return send(409, 'text/plain', e instanceof Error ? e.message : String(e));
        }
      }
      if (req.method === 'POST' && (url.pathname === '/api/pause' || url.pathname === '/api/resume')) {
        // A custom header can't be sent cross-origin without a preflight this server never answers,
        // so other websites open in the browser can't pause or resume the factory.
        if (req.headers['x-factory'] !== '1') return send(403, 'text/plain', 'Forbidden');
        if (url.pathname === '/api/pause') {
          pause(paths, 'Paused from the dashboard.');
          return send(200, 'application/json', JSON.stringify({ paused: true }));
        }
        return send(200, 'application/json', JSON.stringify({ resumed: resume(config, paths) }));
      }
      if (url.pathname === '/api/feed') {
        return send(200, 'application/json', JSON.stringify(feed(url.searchParams.get('file'), Number(url.searchParams.get('offset') ?? 0))));
      }
      if (url.pathname === '/api/logs') {
        return send(200, 'application/json', JSON.stringify(logFiles(paths).reverse().map((f) => ({ file: f, agent: agentOf(f), startedAt: startedAt(f) }))));
      }
      return send(404, 'text/plain', 'Not found');
    } catch (e) {
      return send(500, 'text/plain', String(e));
    }
  })
    .on('error', (e) => console.warn(`[factory] dashboard not started on ${HOST}:${PORT}: ${e.message}`))
    .listen(PORT, HOST, () => console.log(`[factory] dashboard on http://${HOST}:${PORT}`));
};
