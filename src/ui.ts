import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, Server } from 'node:http';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { bottlenecksOf } from './bottlenecks.ts';
import type { Config, Factory, Paths } from './config.ts';
import type { CostEntry } from './costs.ts';
import { groupCosts, lastReadings, measureSession, readLedger, sumQuota } from './costs.ts';
import { missingForDictation, transcribe } from './dictation.ts';
import type { Check } from './github.ts';
import { openPrs, ownRepos, prChecks } from './github.ts';
import { pipelineOf } from './pipeline.ts';
import { parseEvent } from './opencode.ts';
import type { Summary } from './overview.ts';
import { WORK_EVENTS, overviewOf, phaseOf, summaryOf } from './overview.ts';
import { lockedPid, readJournal, readProgress } from './progress.ts';
import { loadProject, projectIds, projectOfRepo } from './projects.ts';
import { isToBeCreated } from './repository.ts';
import { loadState } from './state.ts';
import { currentHold, pause, resume } from './checkpoints.ts';
import type { Saved, Values } from './editor.ts';
import { addProject, editProject, editorOf, newValues } from './editor.ts';
import { removalPlan, removeProject } from './remove.ts';
import { describePlan, reset, resetPlan } from './reset.ts';
import { factoryRuntime, readRuntime, runningTime } from './runtime.ts';
import { accessToken, isToken } from './token.ts';
import type { Workflow } from './workflows.ts';
import { kindOf, workflowOf } from './workflows.ts';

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

/** What the floor shows of a stage. */
const slimStage = ({ id, agent, legacy }: Workflow['item' | 'bootstrap'][number]) => ({ id, agent, legacy });

// All interfaces, so a browser on the LAN can open it directly. Viewing, pausing and resuming need no login: keep the port firewalled to the LAN.
const HOST = '0.0.0.0';
const PORT = 4545;

type Reply = { status: number; type: string; body: string };

const json = (value: unknown): Reply => ({ status: 200, type: 'application/json', body: JSON.stringify(value) });
const text = (status: number, body: string): Reply => ({ status, type: 'text/plain', body });
const NOT_FOUND = text(404, 'Not found');

/** The changes that need the access token. Pausing and resuming don't: they only decide when agents work, not on what. */
const NEEDS_TOKEN = new Set(['reset', 'config', 'remove']);

const MAX_BODY = 64 * 1024;
/** The longest recording the page makes, 3 minutes, is smaller at any usual bit rate. */
const MAX_RECORDING = 16 * 1024 * 1024;

/** The body of a request, or null if it has more than `limit` bytes. */
const readBody = async (req: IncomingMessage, limit: number): Promise<Buffer | null> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    // The rest is still read, because the browser takes the answer only after it has sent everything.
    if (size <= limit) chunks.push(chunk);
  }
  return size > limit ? null : Buffer.concat(chunks);
};

/** The form's values in a request, or the reply to a request that has none. */
const readValues = async (req: IncomingMessage): Promise<Values | Reply> => {
  const body = await readBody(req, MAX_BODY);
  if (!body) return text(413, 'Too long');
  const invalid = text(400, 'The request must be a JSON object of texts.');
  try {
    const values: unknown = JSON.parse(body.toString('utf8'));
    const usable = typeof values === 'object' && values !== null && !Array.isArray(values) && Object.values(values).every((v) => typeof v === 'string');
    return usable ? (values as Values) : invalid;
  } catch {
    return invalid;
  }
};

const isReply = (v: Values | Reply): v is Reply => typeof v.status === 'number';

/** Problems with single fields, which the form shows next to them. */
const verdict = ({ id, problems }: Saved): Reply => (problems.length ? { ...json({ problems }), status: 422 } : json({ id }));

/** Answers the requests below /api/projects/<id>/. */
type Answer = (method: string | undefined, action: string, query: URLSearchParams) => Reply;

type Api = { answer: Answer; overview: () => { summary: Summary; ledger: CostEntry[] } };

const projectApi = (config: Config, paths: Paths, worked: boolean): Api => {
  const pricing = config.pricing ?? {};
  const workflow = workflowOf(config);
  const progress = cached(30_000, () => readProgress(paths.target, config.target.branch, workflow));
  const prs = cached(30_000, () =>
    // Before the first clone there is nothing to ask about.
    (existsSync(paths.target) ? openPrs(config.target.repo, paths.target) : [])
      .map((pr) => ({ number: pr.number, title: pr.title, url: pr.url, kind: kindOf(workflow, pr.title), base: pr.baseRefName }))
      .filter((pr) => pr.kind !== null),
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

  /** What both the overview and the project's page show, without asking GitHub. */
  const look = () => {
    const ledger = readLedger(paths.costs);
    const finished = new Set(ledger.map((e) => e.sessionID));
    const journal = readJournal(paths, 300);
    const stored = loadState(paths.state);
    const { blocked, final = null } = stored;
    /** Null while the factory still has to create the repository. */
    const repoUrl = config.workflow === 'goal' && isToBeCreated(config, stored) ? null : `https://github.com/${config.target.repo}`;
    const pid = worked ? lockedPid(paths) : null;
    const hold = currentHold(config, paths, progress());
    const newest = logFiles(paths).at(-1);
    const newestSession = newest ? sessionOf(join(paths.logs, newest)) : null;
    const unfinished = Boolean(pid && newest && (!newestSession || !finished.has(newestSession)));
    const pipeline = pipelineOf(journal, config.gates, unfinished && newest ? agentOf(newest) : null, workflow);
    const phase = phaseOf(pid, blocked !== null, hold, journal);
    // The log of a session that was killed looks unfinished, but a project in the queue or in a pause runs none.
    const activeRunning = unfinished && !pipeline.queuedSince && phase.phase !== 'paused';
    const agent = activeRunning && newest ? agentOf(newest) : null;
    return { config, ledger, journal, blocked, final, repoUrl, pid, hold, newest, newestSession, activeRunning, agent, pipeline, phase, progress: progress() };
  };

  const state = () => {
    const { ledger, journal, blocked, final, repoUrl, pid, hold, newest, newestSession, activeRunning, pipeline, phase } = look();
    const context = [...journal].reverse().find((e) => WORK_EVENTS.has(e.event)) ?? null;
    const ciGate = pipeline.gates.find((g) => g.id === 'ci');
    // CI is looked up only while the PR is at the gates: that's when the factory waits for it.
    const ci = pipeline.pr && pipeline.step === 'gates' && ciGate ? ciOf(pipeline.pr.number) : null;
    return {
      now: Date.now(),
      factory: {
        workflow: config.workflow,
        stages: { bootstrap: workflow.bootstrap.map(slimStage), item: workflow.item.map(slimStage) },
        repo: config.target.repo,
        repoUrl,
        branch: config.target.branch,
        legacy: config.workflow === 'rewrite' ? config.legacy.ref : null,
        pid,
        ...phase,
        blocked,
        hold,
        final: phase.phase === 'done' ? final : null,
        base: config.workflow === 'goal' ? config.baseBranch : null,
        boilerplate: config.workflow === 'goal' ? (config.boilerplate ?? null) : null,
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
        runtimeMs: runningTime(readRuntime(paths), pid),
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

  const feed = (file: string, offset: number) => {
    const path = join(paths.logs, file);
    const start = offset <= statSync(path).size ? offset : 0;
    const chunk = readFileSync(path).subarray(start).toString('utf8');
    const complete = chunk.slice(0, chunk.lastIndexOf('\n') + 1);
    const actions = complete.split('\n').map((l) => parseEvent(l)).filter((a) => a !== null);
    return {
      file,
      agent: agentOf(file),
      offset: start + Buffer.byteLength(complete),
      actions: start === 0 ? actions.slice(-300) : actions,
    };
  };

  const answer: Answer = (method, action, query) => {
    if (method === 'POST') {
      if (action === 'pause') {
        pause(paths, 'Paused from the dashboard.');
        return json({ paused: true });
      }
      if (action === 'resume') return json({ resumed: resume(config, paths) });
      if (action === 'reset') {
        try {
          return json({ archive: reset(config, paths, query.get('confirm') ?? '') });
        } catch (e) {
          return text(409, e instanceof Error ? e.message : String(e));
        }
      }
      return NOT_FOUND;
    }
    if (action === 'state') return json(state());
    if (action === 'reset-plan') {
      const plan = resetPlan(config, paths);
      return json({ ...plan, text: describePlan(plan, paths) });
    }
    if (action === 'logs') {
      return json(logFiles(paths).reverse().map((f) => ({ file: f, agent: agentOf(f), startedAt: startedAt(f) })));
    }
    if (action === 'feed') {
      const file = query.get('file') ?? '';
      // Only names from the directory listing are read, so a request can't reach other files.
      return logFiles(paths).includes(file) ? json(feed(file, Number(query.get('offset') ?? 0))) : text(404, 'No such log file');
    }
    return NOT_FOUND;
  };

  return {
    answer,
    overview: () => {
      const snapshot = look();
      return { summary: summaryOf(snapshot), ledger: snapshot.ledger };
    },
  };
};

/**
 * The dashboard of all projects, not listening yet. Projects are looked up per request, so new ones
 * appear without a restart. `token`: what a request must know to change a project. `works`: whether the running factory works on a project (not if it was started for another one).
 * `busy`: whether it is in the middle of a cycle of the project.
 */
export const uiServer = (factory: Factory, token: string, works: (id: string) => boolean = () => true, busy: (id: string) => boolean = () => false): Server => {
  const apis = new Map<string, { key: string; api: Api }>();
  /** Keeps a project's API, with its cached lookups, until its configuration changes. */
  const apiOf = (id: string): Api => {
    const { config, paths } = loadProject(factory, id);
    const key = JSON.stringify(config);
    const known = apis.get(id);
    if (known?.key === key) return known.api;
    const api = projectApi(config, paths, works(id));
    apis.set(id, { key, api });
    return api;
  };

  /** One project's unusable files don't hide the others. */
  const overviewEntry = (id: string): ReturnType<Api['overview']> => {
    try {
      return apiOf(id).overview();
    } catch (e) {
      return { summary: { id, needsOwner: true, problem: e instanceof Error ? e.message : String(e) }, ledger: [] };
    }
  };

  /** Why a request isn't answered, if it may not change anything or needs the token. */
  const refusal = (req: IncomingMessage, needsToken: boolean): Reply | null => {
    // A custom header can't be sent cross-origin without a preflight this server never answers,
    // so other websites open in the browser can't change anything.
    if (req.headers['x-factory'] !== '1') return text(403, 'Forbidden');
    return needsToken && !isToken(req.headers['x-factory-token'], token)
      ? text(401, 'This needs the access token that the factory prints in its terminal when it starts.')
      : null;
  };

  /** Saves the form's values with `save`, which returns what is wrong with them. */
  const configure = async (req: IncomingMessage, save: (values: Values) => Saved | Promise<Saved>): Promise<Reply> => {
    const values = await readValues(req);
    if (isReply(values)) return values;
    const { id, problems } = await save(values);
    if (!problems.length) console.log(`[${id}] configuration saved from the dashboard`);
    return verdict({ id, problems });
  };

  const remove = async (id: string, confirm: string): Promise<Reply> => {
    const removal = await removeProject(factory, id, confirm, busy(id));
    if ('refused' in removal) return text(409, removal.refused);
    // A later project with this ID must not get this one's cached lookups.
    apis.delete(id);
    return json(removal);
  };

  /** The repositories a new project can use, and those that can be the boilerplate of a new one: all, because it is only read. Latest push first. */
  const repositories = async (): Promise<Reply> => {
    try {
      const all = await ownRepos(factory.dir);
      const usable = all.filter((r) => r.permissions?.push && !r.archived && !projectOfRepo(factory, r.full_name, ''));
      const entries = (repos: typeof all) => repos.map((r) => ({ name: r.full_name, pushedAt: r.pushed_at }));
      return json({ repositories: entries(usable), boilerplates: entries(all) });
    } catch (e) {
      // The details contain paths and nothing the owner needs in the form.
      console.warn(`[ui] ${e instanceof Error ? e.message : String(e)}`);
      return text(500, "GitHub can't be asked for the repositories.");
    }
  };

  /** What was said in the recording that a request sends. */
  const dictate = async (req: IncomingMessage): Promise<Reply> => {
    const recording = await readBody(req, MAX_RECORDING);
    if (!recording) return text(413, 'The recording is too long.');
    const transcription = await transcribe(factory, recording);
    return 'failed' in transcription ? text(500, transcription.failed) : json(transcription);
  };

  const answer = (req: IncomingMessage): Reply | Promise<Reply> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/') return { status: 200, type: 'text/html; charset=utf-8', body: readFileSync(join(factory.dir, 'ui/index.html'), 'utf8') };
    if (url.pathname === '/api/defaults') return json({ values: newValues(factory, 'rewrite'), goal: newValues(factory, 'goal'), newRepository: true });
    // Needs the token although it changes nothing, because it names private repositories.
    if (url.pathname === '/api/repositories') return refusal(req, true) ?? repositories();
    if (url.pathname === '/api/dictation') {
      return refusal(req, true) ?? (req.method === 'POST' ? dictate(req) : missingForDictation(factory).then((missing) => json({ missing })));
    }
    if (url.pathname === '/api/projects' && req.method === 'POST') {
      return refusal(req, true) ?? configure(req, (values) => addProject(factory, values));
    }
    if (url.pathname === '/api/projects') return json(overviewOf(projectIds(factory).map(overviewEntry), runningTime(factoryRuntime(factory), lockedPid(factory))));
    const [, id, action] = /^\/api\/projects\/([^/]+)\/([^/]+)$/.exec(url.pathname) ?? [];
    if (!id) return NOT_FOUND;
    const refused = req.method === 'POST' ? refusal(req, NEEDS_TOKEN.has(action)) : null;
    if (refused?.status === 403) return refused;
    if (!projectIds(factory).includes(id)) return text(404, 'No such project');
    if (refused) return refused;
    if (action === 'config') {
      return req.method === 'POST' ? configure(req, (values) => ({ id, problems: editProject(factory, id, values) })) : json(editorOf(factory, id));
    }
    // Not in the project's own API, because a project with an unusable project.json has none.
    if (action === 'removal-plan' && req.method !== 'POST') return json(removalPlan(factory, id, busy(id)));
    if (action === 'remove' && req.method === 'POST') return remove(id, url.searchParams.get('confirm') ?? '');
    return apiOf(id).answer(req.method, action, url.searchParams);
  };

  const answerSafely = async (req: IncomingMessage): Promise<Reply> => {
    try {
      return await answer(req);
    } catch (e) {
      return text(500, e instanceof Error ? e.message : String(e));
    }
  };

  return createServer(async (req, res) => {
    const { status, type, body } = await answerSafely(req);
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  });
};

export const serveUi = (factory: Factory, works?: (id: string) => boolean, busy?: (id: string) => boolean): void => {
  const token = accessToken(factory);
  console.log(`[factory] access token for changes on the dashboard: ${token}`);
  uiServer(factory, token, works, busy)
    .on('error', (e) => console.warn(`[factory] dashboard not started on ${HOST}:${PORT}: ${e.message}`))
    .listen(PORT, HOST, () => console.log(`[factory] dashboard on http://${HOST}:${PORT}`));
};
