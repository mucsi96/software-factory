import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { holdUntilStarted, readCheckpoints } from './checkpoints.ts';
import type { Project } from './config.ts';
import { loadFactory } from './config.ts';
import type { CostEntry } from './costs.ts';
import { quotaPauseOf, readLedger } from './costs.ts';
import { diskPauseOf } from './disk.ts';
import { askForId } from './naming.ts';
import type { Overview, ProjectSummary } from './overview.ts';
import { readJournal } from './progress.ts';
import { journalPause, saveState } from './state.ts';
import { loadProject, projectPaths, saveProject } from './projects.ts';
import { accessToken } from './token.ts';
import { uiServer } from './ui.ts';
import { REWRITE, goalWorkflow } from './workflows.ts';

const defaults = {
  models: { author: null, implement: null, gate: null },
  opencode: { archiveSessions: true },
  budget: { sessionTimeoutMinutes: 90, maxFixAttempts: 3, maxAgentRetries: 2, blockedPollMinutes: 5, errorRetryMinutes: 60 },
  pauseAfter: { goal: ['roadmap'] },
  ci: { timeoutMinutes: 75, pollSeconds: 30, noChecksGraceMinutes: 5 },
  gates: { rewrite: { scaffold: ['ci'], inventory: ['ci'], requirements: ['ci'], plan: ['ci'], step: ['ci', 'review'], archive: ['ci'] }, goal: { roadmap: ['ci'], plan: ['ci', 'plan'], step: ['ci', 'review'], archive: ['ci'] } },
};

const rewrite: Project = {
  workflow: 'rewrite',
  target: { repo: 'o/learn-language', branch: 'rewrite' },
  product: { name: 'learn-language', title: 'Learn Language', summary: 'an app' },
  legacy: { repo: 'o/learn-language', ref: 'main' },
  template: { repo: 'o/film-tracker', ref: 'main' },
};
const goal: Project = { workflow: 'goal', target: { repo: 'o/film-tracker', branch: 'factory/film-search' }, goal: 'Search films.', baseBranch: 'main' };

const logOf = (id: string): string => `2026-12-29T10-00-00.000Z-${id}-factory-implement.jsonl`;
const says = (text: string): string => `${JSON.stringify({ type: 'text', timestamp: 1, sessionID: 's', part: { text } })}\n`;

const cost = (sessionID: string, apiCost: number): CostEntry => ({
  at: '2026-12-29T10:00:00.000Z', agent: 'factory-implement', title: 't', stage: 'implement:1.1', item: 'F01', pr: null, sessionID, sessions: [],
  tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, reportedCost: 0, apiCost, unpriced: 0, quota: null,
});

/** Runs `fn` against the dashboard of the given projects, in a temporary directory and on a free port. */
const withDashboard = async (
  projects: Record<string, Project>,
  fn: (d: { factory: ReturnType<typeof loadFactory>; token: string; call: (path: string, init?: RequestInit) => Promise<Response>; raw: (path: string) => Promise<number> }) => Promise<void>,
  works?: (id: string) => boolean,
  busy?: (id: string) => boolean,
): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-ui-'));
  writeFileSync(join(dir, 'factory.json'), JSON.stringify({ workDir: 'work', ...defaults }));
  cpSync(join(import.meta.dirname, '../ui'), join(dir, 'ui'), { recursive: true });
  const factory = loadFactory(join(dir, 'factory.json'));
  Object.entries(projects).forEach(([id, project], i) => {
    saveProject(factory, id, project);
    const paths = projectPaths(factory, id);
    mkdirSync(paths.logs);
    writeFileSync(join(paths.logs, logOf(id)), says(`working on ${id}`));
    writeFileSync(join(paths.work, 'journal.jsonl'), `${JSON.stringify({ at: '2026-12-29T10:00:00.000Z', event: 'implement', item: `${id}-item` })}\n`);
    writeFileSync(paths.costs, `${JSON.stringify(cost(id, i + 1))}\n`);
  });
  mkdirSync(factory.root, { recursive: true });
  const token = accessToken(factory);
  const server = uiServer(factory, token, works, busy);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn({
      factory,
      token,
      call: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
      // Sends the path as it is; `fetch` would resolve `..` before sending.
      raw: (path) => new Promise((resolve, reject) => request({ port, host: '127.0.0.1', path }, (res) => resolve(res.resume().statusCode ?? 0)).on('error', reject).end()),
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true });
  }
};

const two = { 'film-search': goal, 'learn-language': rewrite };
const change = { method: 'POST', headers: { 'x-factory': '1' } };
const changeWith = (token: string) => ({ method: 'POST', headers: { 'x-factory': '1', 'x-factory-token': token } });

test('the project list names every project, also one added later or with an unusable file', () =>
  withDashboard(two, async ({ factory, call }) => {
    const overview = async () => (await (await call('/api/projects')).json()) as Overview;
    const list = async () => (await overview()).projects as (ProjectSummary & { problem?: string })[];
    const [film, language] = await list();
    assert.deepEqual([film.id, film.workflow, film.repo, film.branch, film.cost], ['film-search', 'goal', 'o/film-tracker', 'factory/film-search', 1]);
    assert.deepEqual([language.id, language.workflow, language.repo, language.branch, language.cost], ['learn-language', 'rewrite', 'o/learn-language', 'rewrite', 2]);
    assert.deepEqual((await overview()).totals, { cost: 3, runtimeMs: 0, sessions: 0, quotaUsed: {}, quotaNow: [] });

    saveProject(factory, 'another', { ...goal, target: { ...goal.target, repo: 'o/another' } });
    writeFileSync(join(factory.projects, 'film-search/project.json'), '{"workflow":"goal"}');
    // The unusable one needs the owner, so it comes first.
    const [broken, another, untouched] = await list();
    assert.equal(another.id, 'another');
    assert.equal(broken.id, 'film-search');
    assert.equal(broken.needsOwner, true);
    assert.match(String(broken.problem), /target\.repo is missing/);
    assert.deepEqual(untouched, language);
    // Its own page says why; the other project's page isn't affected.
    const state = await call('/api/projects/film-search/state');
    assert.equal(state.status, 500);
    assert.match(await state.text(), /target\.repo is missing/);
    assert.equal((await call('/api/projects/learn-language/state')).status, 200);
  }));

test('without projects, the list is empty', () =>
  withDashboard({}, async ({ call }) => assert.deepEqual(await (await call('/api/projects')).json(), { projects: [], totals: { cost: 0, runtimeMs: 0, sessions: 0, quotaUsed: {}, quotaNow: [] } })));

test('every project has its own state, logs and feed', () =>
  withDashboard(two, async ({ call }) => {
    const get = async (path: string) => (await call(path)).json() as Promise<any>;
    for (const [i, id] of Object.keys(two).entries()) {
      const state = await get(`/api/projects/${id}/state`);
      assert.equal(state.factory.repo, two[id as keyof typeof two].target.repo);
      assert.equal(state.factory.legacy, id === 'learn-language' ? 'main' : null);
      assert.equal(state.costs.total, i + 1);
      assert.deepEqual(state.journal.map((e: { item: string }) => e.item), [`${id}-item`]);
      const logs = await get(`/api/projects/${id}/logs`);
      assert.deepEqual(logs.map((l: { file: string }) => l.file), [logOf(id)]);
      const feed = await get(`/api/projects/${id}/feed?file=${logOf(id)}`);
      assert.deepEqual(feed.actions.map((a: { text: string }) => a.text), [`working on ${id}`]);
      // Read on from there: nothing new.
      assert.deepEqual((await get(`/api/projects/${id}/feed?file=${logOf(id)}&offset=${feed.offset}`)).actions, []);
    }
  }));

test("an unknown log file is not found, also when it exists elsewhere or is another project's", () =>
  withDashboard(two, async ({ call }) => {
    const files = ['nothing.jsonl', logOf('learn-language'), '../project.json', '../state.json', `../../learn-language/logs/${logOf('learn-language')}`, '/etc/passwd', ''];
    for (const file of files) {
      const r = await call(`/api/projects/film-search/feed?file=${encodeURIComponent(file)}`);
      assert.equal(r.status, 404, file);
      assert.equal(await r.text(), 'No such log file', file);
    }
    assert.equal((await call('/api/projects/film-search/feed')).status, 404);
  }));

test('the overview counts running sessions and puts a blocked project first with its issue', () =>
  withDashboard(two, async ({ factory, call }) => {
    const overview = async () => (await (await call('/api/projects')).json()) as { projects: ProjectSummary[]; totals: Overview['totals'] };
    writeFileSync(factory.lock, String(process.pid));
    // The logs' session `s` isn't in the ledgers, so it still runs in both.
    assert.equal((await overview()).totals.sessions, 2);
    assert.equal((await overview()).projects[0].agent, 'factory-implement');

    const { state } = projectPaths(factory, 'learn-language');
    writeFileSync(state, JSON.stringify({ fixAttempts: {}, blocked: { pr: 7, url: 'https://github.com/o/learn-language/issues/8', reason: 'Still failing', since: '2026-12-29T10:00:00.000Z' } }));
    const [first, second] = (await overview()).projects;
    assert.deepEqual([first.id, first.phase, first.reason, first.issue], ['learn-language', 'blocked', 'Still failing', 'https://github.com/o/learn-language/issues/8']);
    assert.deepEqual([second.id, second.phase, second.needsOwner], ['film-search', 'working', false]);
  }));

test('a completed goal links its final pull request in the overview and on its page, until it continues', () =>
  withDashboard(two, async ({ factory, call }) => {
    const { state, work } = projectPaths(factory, 'film-search');
    const final = { number: 9, url: 'https://github.com/o/film-tracker/pull/9', state: 'OPEN' };
    writeFileSync(state, JSON.stringify({ fixAttempts: {}, blocked: null, final }));
    const shown = async () => {
      const { projects } = (await (await call('/api/projects')).json()) as { projects: ProjectSummary[] };
      const page = (await (await call('/api/projects/film-search/state')).json()) as { factory: { phase: string; final: unknown; base: string } };
      return [projects[0].phase, projects[0].final, page.factory.phase, page.factory.final, page.factory.base];
    };
    const log = (event: object) => appendFileSync(join(work, 'journal.jsonl'), `${JSON.stringify({ at: '2026-12-29T11:00:00.000Z', ...event })}\n`);
    log({ event: 'run-finished', outcome: 'done' });
    assert.deepEqual(await shown(), ['done', final, 'done', final, 'main']);
    log({ event: 'plan', item: 'F02' });
    assert.deepEqual(await shown(), ['stopped', null, 'stopped', null, 'main']);
  }));

test('a project the factory was not started for is stopped', () =>
  withDashboard(two, async ({ factory, call }) => {
    writeFileSync(factory.lock, String(process.pid));
    const { projects, totals } = (await (await call('/api/projects')).json()) as { projects: ProjectSummary[]; totals: Overview['totals'] };
    assert.deepEqual(projects.map((p) => [p.id, p.phase]), [['film-search', 'working'], ['learn-language', 'stopped']]);
    assert.equal(totals.sessions, 1);
  }, (id) => id === 'film-search'));

test('running time is shown per project and in total', () =>
  withDashboard(two, async ({ factory, call }) => {
    const total = async () => ((await (await call('/api/projects')).json()) as Overview).totals.runtimeMs;
    const runs = (dir: string, ...spans: [number, number][]) => writeFileSync(join(dir, 'runtime.json'), JSON.stringify({ runs: spans.map(([start, last]) => ({ start, last })) }));
    runs(projectPaths(factory, 'film-search').work, [0, 60_000]);
    runs(projectPaths(factory, 'learn-language').work, [100_000, 130_000]);
    // Before the factory's own runs were recorded, its projects ran one after the other.
    assert.equal(await total(), 90_000);
    runs(factory.root, [0, 100_000]);
    assert.equal(await total(), 100_000);
    const state = (await (await call('/api/projects/film-search/state')).json()) as { costs: { runtimeMs: number } };
    assert.equal(state.costs.runtimeMs, 60_000);
  }));

test('a project in the queue runs no session, even if its last log looks unfinished', () =>
  withDashboard(two, async ({ factory, call }) => {
    writeFileSync(factory.lock, String(process.pid));
    const { work } = projectPaths(factory, 'film-search');
    appendFileSync(join(work, 'journal.jsonl'), `${JSON.stringify({ at: '2026-12-29T10:05:00.000Z', event: 'session-queued', agent: 'factory-implement' })}\n`);
    const { projects, totals } = (await (await call('/api/projects')).json()) as { projects: ProjectSummary[]; totals: Overview['totals'] };
    assert.deepEqual(projects.map((p) => [p.id, p.agent, p.queued]), [['film-search', null, true], ['learn-language', 'factory-implement', false]]);
    assert.equal(totals.sessions, 1);
    const state = (await (await call('/api/projects/film-search/state')).json()) as { active: unknown; pipeline: { queuedSince: string } };
    assert.deepEqual([state.active, state.pipeline.queuedSince], [null, '2026-12-29T10:05:00.000Z']);
  }));

test('a project that waits for disk space is paused with the reason, and runs no session', () =>
  withDashboard(two, async ({ factory, call }) => {
    writeFileSync(factory.lock, String(process.pid));
    journalPause(projectPaths(factory, 'film-search').state, { ms: 60_000, reason: 'low disk space', openEnded: true });
    const { projects } = (await (await call('/api/projects')).json()) as { projects: ProjectSummary[] };
    assert.deepEqual(projects.map((p) => [p.id, p.phase, p.reason, p.until, p.agent]), [
      ['film-search', 'paused', 'low disk space', null, null],
      ['learn-language', 'working', null, null, 'factory-implement'],
    ]);
    const state = (await (await call('/api/projects/film-search/state')).json()) as { active: unknown; factory: { phase: string; reason: string } };
    assert.deepEqual([state.active, state.factory.phase, state.factory.reason], [null, 'paused', 'low disk space']);
  }));

test('an unknown project or request is not found, and changes nothing', () =>
  withDashboard(two, async ({ factory, call, raw }) => {
    const gets = ['/api/projects/nope/state', '/api/projects/film-search/nope', '/api/projects/film-search', '/api/projects/film-search/pause', '/api/projects/__proto__/state', '/api/state', '/api/logs', '/api/feed'];
    for (const path of gets) assert.equal((await call(path)).status, 404, path);
    for (const path of ['/api/projects/../state', '/api/projects/..%2f..%2fwork/state', '/api/projects/%2e%2e/state', '/api/projects/%/state']) assert.equal(await raw(path), 404, path);
    for (const path of ['/api/projects/nope/pause', '/api/projects/film-search/state', '/api/pause', '/api/reset?confirm=rewrite']) assert.equal((await call(path, change)).status, 404, path);
    assert.equal(existsSync(join(factory.projects, 'nope')), false);
    Object.keys(two).forEach((id) => assert.equal(readJournal(projectPaths(factory, id), 10).length, 1, id));
    // Not even a request that isn't a URL ends the factory's process.
    assert.equal(await raw('//'), 500);
    assert.equal((await call('/')).status, 200);
  }));

test('pause and resume act on one project, and only with the header', () =>
  withDashboard(two, async ({ factory, call }) => {
    const paused = (id: string): boolean => Boolean(readCheckpoints(projectPaths(factory, id)).pause);
    for (const action of ['pause', 'resume', 'reset?confirm=rewrite']) {
      assert.equal((await call(`/api/projects/learn-language/${action}`, { method: 'POST' })).status, 403, action);
    }
    assert.equal(paused('learn-language'), false);

    assert.equal((await call('/api/projects/learn-language/pause', change)).status, 200);
    assert.deepEqual([paused('learn-language'), paused('film-search')], [true, false]);
    assert.deepEqual(await (await call('/api/projects/film-search/resume', change)).json(), { resumed: null });
    assert.equal(paused('learn-language'), true);
    assert.deepEqual(await (await call('/api/projects/learn-language/resume', change)).json(), { resumed: 'pause' });
    assert.equal(paused('learn-language'), false);
  }));

test('starting over without the access token, or with a wrong one, changes nothing', () =>
  withDashboard(two, async ({ factory, token, call }) => {
    const { work, costs } = projectPaths(factory, 'learn-language');
    const before = readFileSync(join(work, 'journal.jsonl'), 'utf8');
    const wrong = [change, changeWith(''), changeWith('wrong'), changeWith(token.slice(0, -1)), changeWith(`${token}x`), changeWith(token.toLowerCase())];
    for (const request of wrong) {
      const r = await call('/api/projects/learn-language/reset?confirm=rewrite', request);
      assert.equal(r.status, 401);
      assert.match(await r.text(), /needs the access token/);
    }
    // Neither in the address, nor without the header that keeps other websites out.
    assert.equal((await call(`/api/projects/learn-language/reset?confirm=rewrite&token=${token}`, change)).status, 401);
    assert.equal((await call('/api/projects/learn-language/reset?confirm=rewrite', { method: 'POST', headers: { 'x-factory-token': token } })).status, 403);
    assert.equal(readFileSync(join(work, 'journal.jsonl'), 'utf8'), before);
    assert.equal(existsSync(costs), true);
    assert.equal(existsSync(join(work, 'archive')), false);
  }));

test('the access token is in no response and no journal', () =>
  withDashboard(two, async ({ factory, token, call }) => {
    const base = '/api/projects/learn-language';
    const requests: [string, RequestInit?][] = [
      ['/'], ['/api/projects'], [`${base}/state`], [`${base}/logs`], [`${base}/reset-plan`], [`${base}/feed?file=${logOf('learn-language')}`], [`${base}/feed?file=../../dashboard-token`],
      [`${base}/pause`, changeWith(token)], [`${base}/resume`, changeWith(token)], [`${base}/reset?confirm=rewrite`, change],
      [`${base}/reset?confirm=main`, changeWith(token)], [`${base}/reset?confirm=rewrite`, changeWith(token)], [`${base}/state`],
    ];
    for (const [path, init] of requests) {
      const r = await call(path, init);
      assert.equal(`${JSON.stringify([...r.headers])}${await r.text()}`.includes(token), false, path);
    }
    assert.deepEqual(readJournal(projectPaths(factory, 'learn-language'), 10).map((e) => e.event), ['reset']);
    assert.equal(JSON.stringify(readJournal(projectPaths(factory, 'learn-language'), 10)).includes(token), false);
  }));

test('the access token is random, private and kept over restarts; an unusable file gets a new one', () =>
  withDashboard({}, async ({ factory, token }) => {
    assert.equal(Buffer.from(token, 'base64url').length, 32);
    const mode = () => statSync(factory.token).mode & 0o777;
    assert.equal(mode(), 0o600);
    chmodSync(factory.token, 0o644);
    assert.equal(accessToken(factory), token);
    assert.equal(mode(), 0o600);

    writeFileSync(factory.token, '\n');
    const renewed = accessToken(factory);
    assert.match(renewed, /^[\w-]{43}$/);
    assert.notEqual(renewed, token);
    assert.equal(accessToken(factory), renewed);
    assert.equal(mode(), 0o600);
  }));

test('starting over needs the branch name and archives one project only', () =>
  withDashboard(two, async ({ factory, token, call }) => {
    const plan = (await (await call('/api/projects/learn-language/reset-plan')).json()) as { branch: string; text: string };
    assert.equal(plan.branch, 'rewrite');
    const refused = await call('/api/projects/learn-language/reset?confirm=main', changeWith(token));
    assert.equal(refused.status, 409);
    assert.match(await refused.text(), /type the branch name `rewrite`/);
    assert.equal(existsSync(projectPaths(factory, 'learn-language').costs), true);

    const done = await call('/api/projects/learn-language/reset?confirm=rewrite', changeWith(token));
    assert.equal(done.status, 200);
    const { archive } = (await done.json()) as { archive: string };
    assert.match(readFileSync(join(archive, 'costs.jsonl'), 'utf8'), /learn-language/);
    assert.equal(existsSync(projectPaths(factory, 'learn-language').costs), false);
    assert.equal(existsSync(projectPaths(factory, 'film-search').costs), true);
  }));

test('removing a project needs the token and its ID, and is refused while it is worked on', () => {
  const working = new Set(['learn-language']);
  return withDashboard(two, async ({ factory, token, call }) => {
    const base = '/api/projects/learn-language';
    const { work } = projectPaths(factory, 'learn-language');
    const plan = async () => (await (await call(`${base}/removal-plan`)).json()) as { text: string; blocker: string | null };
    const remove = (confirm: string, init: RequestInit) => call(`${base}/remove?confirm=${confirm}`, init);

    assert.equal((await remove('learn-language', { method: 'POST' })).status, 403);
    for (const init of [change, changeWith('wrong')]) assert.equal((await remove('learn-language', init)).status, 401);
    assert.equal((await call(`${base}/remove?confirm=learn-language`)).status, 404);
    assert.match((await plan()).blocker ?? '', /Pause it first/);
    const busy = await remove('learn-language', changeWith(token));
    assert.equal(busy.status, 409);
    assert.match(await busy.text(), /Pause it first/);

    working.clear();
    assert.equal((await plan()).blocker, null);
    assert.match((await plan()).text, /leaves its branches, pull requests/);
    for (const wrong of ['', 'rewrite', 'film-search']) assert.equal((await remove(wrong, changeWith(token))).status, 409, wrong);
    assert.equal(existsSync(work), true);
    assert.equal((await call('/api/projects/nope/remove?confirm=nope', changeWith(token))).status, 404);

    const done = await remove('learn-language', changeWith(token));
    assert.equal(done.status, 200);
    const { archive, leftover } = (await done.json()) as { archive: string; leftover: null };
    assert.equal(leftover, null);
    assert.match(readFileSync(join(archive, 'costs.jsonl'), 'utf8'), /learn-language/);
    assert.equal(existsSync(work), false);
    const { projects } = (await (await call('/api/projects')).json()) as Overview;
    assert.deepEqual(projects.map((p) => p.id), ['film-search']);
    assert.equal((await call(`${base}/state`)).status, 404);

    // A new project with that ID starts from nothing.
    saveProject(factory, 'learn-language', rewrite);
    const state = (await (await call(`${base}/state`)).json()) as { costs: { total: number }; journal: unknown[] };
    assert.deepEqual([state.costs.total, state.journal], [0, []]);

    // One whose file can't be used can be removed too.
    writeFileSync(join(factory.projects, 'film-search/project.json'), '{');
    assert.equal((await call('/api/projects/film-search/remove?confirm=film-search', changeWith(token))).status, 200);
  }, undefined, (id) => working.has(id));
});

test("a project's page gets the address of its repository, once that exists", () =>
  withDashboard({ ...two, fresh: { ...goal, newRepository: true, target: { repo: 'o/fresh', branch: 'factory/fresh' } } as Project }, async ({ factory, call }) => {
    const repoUrl = async (id: string) => ((await (await call(`/api/projects/${id}/state`)).json()) as { factory: { repoUrl: string | null } }).factory.repoUrl;
    holdUntilStarted(projectPaths(factory, 'film-search'));
    assert.deepEqual([await repoUrl('film-search'), await repoUrl('learn-language')], ['https://github.com/o/film-tracker', 'https://github.com/o/learn-language']);
    const { state } = projectPaths(factory, 'fresh');
    assert.equal(await repoUrl('fresh'), null);
    saveState(state, { fixAttempts: {}, blocked: null, repository: 'creating' });
    assert.equal(await repoUrl('fresh'), null);
    saveState(state, { fixAttempts: {}, blocked: null, repository: 'created' });
    assert.equal(await repoUrl('fresh'), 'https://github.com/o/fresh');
  }));

test('an edited project.json shows without a restart', () =>
  withDashboard(two, async ({ factory, call }) => {
    const branch = async () => ((await (await call('/api/projects/film-search/state')).json()) as { factory: { branch: string } }).factory.branch;
    assert.equal(await branch(), 'factory/film-search');
    saveProject(factory, 'film-search', { ...goal, target: { ...goal.target, branch: 'other' } });
    assert.equal(await branch(), 'other');
  }));

/** What the fake `gh` knows: repositories as GitHub describes them, with their branches. */
const GITHUB: Record<string, { full_name?: string; default_branch?: string; archived?: boolean; push?: boolean; branches?: string[]; roadmaps?: { on: string; files: string[] } }> = {
  'o/old-app': { branches: ['main', 'develop', 'rewrite'] },
  'o/film-tracker': {},
  'o/learn-language': {},
  'o/template': {},
  'o/stack': { default_branch: 'trunk', branches: ['trunk'], push: false },
  'o/trunk': { default_branch: 'trunk', branches: ['trunk'] },
  'O/Trunk': { full_name: 'o/trunk', default_branch: 'trunk', branches: ['trunk'] },
  'o/rewritten': { default_branch: 'rewrite', branches: ['rewrite'] },
  'o/searched': { default_branch: 'factory/film-search', branches: ['factory/film-search'] },
  'o/read-only': { push: false },
  'o/archived': { archived: true },
  'o/empty': { branches: [] },
  'o/renamed': { full_name: 'o/learn-language' },
  'team/shop': {},
  'team/rules': { push: false },
  'o/worked': { branches: ['main', 'factory/film-search'] },
  'o/worked-below': { branches: ['main', 'factory/film-search/old', 'factory/film-search-2'] },
  'o/watchlist': {},
  'o/planned': { branches: ['main', 'develop'], roadmaps: { on: 'develop', files: ['README.md', 'film-search.md'] } },
};

/** The fake `opencode`: what the model answers, or what goes wrong, and the arguments of every session. */
type Model = { answers: (text: string) => void; fails: (message: string) => void; hold: (on?: boolean) => void; asked: () => string[][]; pid: () => number };

type Listed = { full_name: string; pushed_at: string | null; archived: boolean; permissions: { push: boolean } };
const listed = (full_name: string, pushed: string | null, rest: Partial<Listed> = {}): Listed => ({ full_name, pushed_at: pushed && `${pushed}T10:00:00Z`, archived: false, permissions: { push: true }, ...rest });

/**
 * The dashboard with a `gh` that answers from GITHUB and records what it was asked. `outage` makes it fail until `outage(false)`.
 * `lists` sets the login's repositories, of which `gh` gives the first 100 unless it is asked for all pages. `hold` makes it wait until `hold(false)`.
 * `model` is a fake `opencode`, which answers `film-search`.
 */
const withGitHub = (projects: Record<string, Project>, fn: (d: Parameters<Parameters<typeof withDashboard>[1]>[0] & { save: (path: string, values: unknown) => Promise<Response>; asked: () => string[]; outage: (on?: boolean) => void; lists: (repositories: Listed[]) => void; hold: (on?: boolean) => void; model: Model }) => Promise<void>) =>
  withDashboard(projects, async (d) => {
    const { dir } = d.factory;
    const answers = join(dir, 'github');
    const put = (path: string, content: unknown) => {
      mkdirSync(join(answers, path, '..'), { recursive: true });
      writeFileSync(join(answers, `${path}.json`), JSON.stringify(content));
    };
    Object.entries(GITHUB).forEach(([repo, { full_name = repo, default_branch = 'main', archived = false, push = true, branches = ['main'], roadmaps }]) => {
      put(`repos/${repo}`, { full_name, default_branch, archived, permissions: { push } });
      branches.forEach((b) => put(`repos/${full_name}/git/ref/heads/${b}`, { ref: `refs/heads/${b}` }));
      put(`repos/${full_name}/git/matching-refs/heads/factory/?per_page=100`, branches.filter((b) => b.startsWith('factory/')).map((b) => ({ ref: `refs/heads/${b}` })));
      if (roadmaps) put(`repos/${full_name}/contents/openspec/roadmaps?ref=${roadmaps.on}`, roadmaps.files.map((name) => ({ name })));
    });
    put('user', { login: 'o' });
    const flag = (name: string) => (on = true) => (on ? writeFileSync(join(dir, name), '') : rmSync(join(dir, name)));
    const pages = 'user/repos?sort=pushed&direction=desc&per_page=100';
    mkdirSync(join(dir, 'bin'));
    writeFileSync(
      join(dir, 'bin/gh'),
      `#!/bin/bash
echo "$*" >> '${dir}/asked'
[ ! -e '${dir}/outage' ] || { echo 'gh: Server Error (HTTP 500)' >&2; exit 1; }
for _ in {1..200}; do [ -e '${dir}/hold' ] || break; sleep 0.05; done
[ "$*" = 'api ${pages} --paginate' ] && exec cat '${dir}/repositories'
[ "$*" = 'api ${pages}' ] && exec cat '${dir}/first-page'
[ "$1" = api ] && [ "\${3:---paginate}" = --paginate ] && [ -f "${answers}/$2.json" ] && exec cat "${answers}/$2.json"
echo 'gh: Not Found (HTTP 404)' >&2; exit 1
`,
    );
    chmodSync(join(dir, 'bin/gh'), 0o755);
    writeFileSync(
      join(dir, 'bin/opencode'),
      `#!/bin/bash
if [ "$1" = api ]; then
  case "$3" in
    /api/model) echo '{"data":[{"id":"planner","providerID":"x","cost":[{"input":5,"output":25}]}]}' ;;
    /api/session/ses_id) echo '{"data":{"id":"ses_id","model":{"id":"planner","providerID":"x"},"cost":0,"tokens":{"input":3000,"output":10,"reasoning":0,"cache":{"read":0,"write":0}}}}' ;;
    *) echo '{"data":[]}' ;;
  esac
  exit
fi
echo $$ > '${dir}/model-pid'
printf '%s\\0' "$@" >> '${dir}/model-asked'; printf '\\1' >> '${dir}/model-asked'
for _ in {1..200}; do [ -e '${dir}/hold-model' ] || break; sleep 0.05; done
cat '${dir}/model-answer'; exit $(cat '${dir}/model-code')
`,
    );
    chmodSync(join(dir, 'bin/opencode'), 0o755);
    const replies = (type: string, rest: object, code: number) => {
      writeFileSync(join(dir, 'model-answer'), [{ type: 'step_start', sessionID: 'ses_id' }, { type, sessionID: 'ses_id', ...rest }].map((e) => `${JSON.stringify(e)}\n`).join(''));
      writeFileSync(join(dir, 'model-code'), String(code));
    };
    const model: Model = {
      answers: (text) => replies('text', { part: { text } }, 0),
      fails: (message) => replies('error', { error: { message } }, 1),
      hold: flag('hold-model'),
      asked: () => (existsSync(join(dir, 'model-asked')) ? readFileSync(join(dir, 'model-asked'), 'utf8').split('\x01').slice(0, -1).map((args) => args.split('\0').slice(0, -1)) : []),
      pid: () => Number(readFileSync(join(dir, 'model-pid'), 'utf8')),
    };
    model.answers('film-search');
    const before = process.env.PATH;
    process.env.PATH = `${join(dir, 'bin')}:${before}`;
    try {
      await fn({
        ...d,
        save: (path, values) => d.call(path, { ...changeWith(d.token), body: JSON.stringify(values) }),
        asked: () => (existsSync(join(dir, 'asked')) ? readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n') : []),
        outage: flag('outage'),
        hold: flag('hold'),
        model,
        lists: (repositories) => {
          writeFileSync(join(dir, 'repositories'), JSON.stringify(repositories));
          writeFileSync(join(dir, 'first-page'), JSON.stringify(repositories.slice(0, 100)));
        },
      });
    } finally {
      process.env.PATH = before;
    }
  });

const entered = { 'target.repo': 'o/old-app', 'product.name': 'old-app', 'product.title': 'Old App', 'product.summary': 'an app', 'template.repo': 'o/stack' };
const problemsOf = async (r: Response): Promise<Record<string, string>> => {
  assert.equal(r.status, 422);
  const { problems } = (await r.json()) as { problems: { field: string; reason: string }[] };
  return Object.fromEntries(problems.map((p) => [p.field, p.reason]));
};
const projectJson = (factory: ReturnType<typeof loadFactory>, id: string) => JSON.parse(readFileSync(join(factory.projects, id, 'project.json'), 'utf8')) as Record<string, any>;

test('a new project is saved with the branches filled in, and waits to be started', () =>
  withGitHub(two, async ({ factory, call, save, model }) => {
    writeFileSync(factory.lock, String(process.pid));
    model.answers('old-app');
    const r = await save('/api/projects', { ...entered, 'product.summary': ' an app\n for  films ' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(await r.json(), { id: 'old-app' });
    // Shared defaults aren't copied into it.
    assert.deepEqual(projectJson(factory, 'old-app'), {
      workflow: 'rewrite',
      target: { repo: 'o/old-app', branch: 'rewrite' },
      product: { name: 'old-app', title: 'Old App', summary: 'an app for films' },
      legacy: { repo: 'o/old-app', ref: 'main' },
      template: { repo: 'o/stack', ref: 'trunk' },
    });

    const card = async () => ((await (await call('/api/projects')).json()) as { projects: ProjectSummary[] }).projects.find((p) => p.id === 'old-app');
    const added = await card();
    assert.deepEqual([added?.phase, added?.needsOwner, added?.agent, added?.current], ['held', false, null, null]);
    assert.match(String(added?.reason), /until you start it/);
    const state = (await (await call('/api/projects/old-app/state')).json()) as { factory: { repo: string; branch: string } };
    assert.deepEqual([added?.branch, state.factory.repo, state.factory.branch], ['rewrite', 'o/old-app', 'rewrite']);
    const paths = projectPaths(factory, 'old-app');
    assert.equal(existsSync(paths.target), false);
    const plan = (await (await call('/api/projects/old-app/reset-plan')).json()) as { blocker: string };
    assert.match(plan.blocker, /not been started/);

    // Pausing it again doesn't count as a start; resuming does.
    await call('/api/projects/old-app/pause', change);
    assert.equal(readCheckpoints(paths).pause?.unstarted, true);
    await call('/api/projects/old-app/resume', change);
    assert.equal((await card())?.phase, 'working');
    await call('/api/projects/old-app/pause', change);
    assert.equal(readCheckpoints(paths).pause?.unstarted, undefined);
  }));

test('the old application can be on a branch named like the work branch when it is in another repository', () =>
  withGitHub({}, async ({ factory, save, model }) => {
    model.answers('old-app');
    const r = await save('/api/projects', { ...entered, 'target.repo': 'o/film-tracker', 'legacy.repo': 'o/old-app', 'legacy.ref': 'rewrite' });
    assert.equal(r.status, 200, await r.clone().text());
    const { target, legacy } = projectJson(factory, 'old-app');
    assert.deepEqual([target, legacy], [{ repo: 'o/film-tracker', branch: 'rewrite' }, { repo: 'o/old-app', ref: 'rewrite' }]);
  }));

test('every problem of a new project names its field, and nothing is saved', () =>
  withGitHub(two, async ({ factory, save, asked, model }) => {
    const rejected: [Record<string, string>, Record<string, RegExp>][] = [
      [{ 'template.repo': '' }, { 'template.repo': /^is missing$/ }],
      [{ id: 'old-app' }, { id: /^can't be set here$/ }],
      [{ id: '' }, { id: /^can't be set here$/ }],
      [{ 'target.repo': '/home/me/film-tracker' }, { 'target.repo': /`owner\/name`/ }],
      [{ 'target.repo': '' }, { 'target.repo': /^is missing$/ }],
      // Only a goal can start without a repository.
      [{ 'target.repo': 'new' }, { 'target.repo': /`owner\/name`/ }],
      [{ 'target.repo': 'o/nope' }, { 'target.repo': /doesn't exist/ }],
      [{ 'target.repo': 'o/read-only' }, { 'target.repo': /no push access/ }],
      [{ 'target.repo': 'o/archived' }, { 'target.repo': /archived/ }],
      [{ 'target.repo': 'O/Learn-Language' }, { 'target.repo': /doesn't exist/ }],
      [{ 'target.repo': 'o/learn-language' }, { 'target.repo': /already belongs to the project `learn-language`/ }],
      [{ 'target.repo': 'o/renamed' }, { 'target.repo': /already belongs to the project `learn-language`/ }],
      [{ 'target.repo': 'o/rewritten' }, { 'target.repo': /default branch is `rewrite`, the branch the factory would work on/ }],
      [{ 'legacy.ref': 'rewrite' }, { 'legacy.ref': /can't be `rewrite`: the new application is built on that branch/ }],
      [{ 'target.branch': 'rebuild' }, { 'target.branch': /can't be set here/ }],
      [{ 'legacy.ref': 'nope' }, { 'legacy.ref': /`o\/old-app` has no `nope`/ }],
      [{ 'legacy.repo': 'o/nope' }, { 'legacy.repo': /doesn't exist/ }],
      [{ 'template.repo': 'o/empty' }, { 'template.ref': /has no `main`/ }],
      [{ 'template.ref': 'main' }, { 'template.ref': /`o\/stack` has no `main`/ }],
      [{ 'models.gate': 'opus' }, { 'models.gate': /provider\/model/ }],
      [{ 'schedule.windowStart': '22:00', 'schedule.windowEnd': '07:00' }, { 'schedule.windowStart': /can't be set here/, 'schedule.windowEnd': /can't be set here/ }],
      [{ pauseAfter: 'scaffold, later' }, { pauseAfter: /not `later`/ }],
      [{ workflow: 'port' }, { workflow: /`rewrite` or `goal`/ }],
      [{ goal: 'Search films.', confirmDefaultBranch: 'main' }, { goal: /can't be set here/, confirmDefaultBranch: /can't be set here/ }],
      [{ gates: 'none' }, { gates: /can't be set here/ }],
      // All at once.
      [{ 'product.title': ' ', 'target.repo': 'o/read-only', 'template.repo': 'o/nope' }, { 'product.title': /missing/, 'target.repo': /push/, 'template.repo': /exist/ }],
    ];
    for (const [wrong, expected] of rejected) {
      const problems = await problemsOf(await save('/api/projects', { ...entered, ...wrong }));
      assert.deepEqual(Object.keys(problems).sort(), Object.keys(expected).sort(), JSON.stringify(wrong));
      Object.entries(expected).forEach(([field, reason]) => assert.match(problems[field], reason, JSON.stringify(wrong)));
    }
    assert.deepEqual([readdirSync(factory.projects).sort(), model.asked()], [Object.keys(two), []]);
    // Only questions, and none about a name that isn't one.
    assert.deepEqual(asked().filter((a) => !/^api repos\/[\w-]+\/[\w-]+(\/git\/ref\/heads\/\w+)?$/.test(a)), []);
  }));

test("a project isn't saved without the token, with an unusable request, or while GitHub can't be asked", () =>
  withGitHub({ 'learn-language': rewrite }, async ({ factory, token, call, save, outage, asked }) => {
    const file = join(factory.projects, 'learn-language/project.json');
    const before = readFileSync(file, 'utf8');
    for (const [path, values] of [['/api/projects', entered], ['/api/projects/learn-language/config', { 'product.title': 'Changed' }]] as const) {
      const body = JSON.stringify(values);
      assert.equal((await call(path, { ...change, body })).status, 401);
      assert.equal((await call(path, { ...changeWith('wrong'), body })).status, 401);
      assert.equal((await call(path, { method: 'POST', headers: { 'x-factory-token': token }, body })).status, 403);
      for (const unusable of ['', '{', '[]', 'null', '{"id":1}', '{"target":{"repo":"o/r"}}']) assert.equal((await call(path, { ...changeWith(token), body: unusable })).status, 400, unusable);
      assert.equal((await save(path, { ...values, 'product.summary': 'x'.repeat(100_000) })).status, 413);
    }
    assert.deepEqual(asked(), []);
    outage();
    const r = await save('/api/projects', entered);
    assert.equal(r.status, 500);
    assert.match(await r.text(), /GitHub can't be asked/);
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.deepEqual(readdirSync(factory.projects), ['learn-language']);
  }));

test('a started project keeps its repositories and branches; the rest can change, and other overrides stay', () =>
  withGitHub({ 'learn-language': { ...rewrite, budget: { maxFixAttempts: 5 }, models: { gate: 'x/gate' } } as Project }, async ({ factory, call, save, asked }) => {
    const path = '/api/projects/learn-language/config';
    const editor = (await (await call(path)).json()) as { values: Record<string, string>; started: boolean; fixed: string[] };
    assert.equal(editor.started, true);
    assert.deepEqual([editor.values['target.repo'], editor.values['models.gate'], editor.values['models.author'], editor.values.pauseAfter], ['o/learn-language', 'x/gate', '', '']);

    const before = projectJson(factory, 'learn-language');
    assert.deepEqual(editor.fixed, ['workflow', 'target.repo', 'legacy.repo', 'legacy.ref', 'template.repo', 'template.ref']);
    for (const field of editor.fixed.filter((f) => f !== 'workflow')) {
      const problems = await problemsOf(await save(path, { ...editor.values, 'product.title': 'Changed', [field]: field.endsWith('repo') ? 'o/old-app' : 'develop' }));
      assert.deepEqual(problems, { [field]: "can't be changed after the project has been started" });
    }
    assert.deepEqual(await problemsOf(await save(path, { id: 'other' })), { id: "can't be changed" });
    assert.deepEqual(Object.keys(await problemsOf(await save(path, { 'product.title': '', 'models.author': 'opus' }))), ['product.title', 'models.author']);
    assert.deepEqual(projectJson(factory, 'learn-language'), before);

    const r = await save(path, { ...editor.values, 'product.title': 'Sprachen', 'models.implement': 'x/new', 'models.gate': '', pauseAfter: 'F01 F02' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(projectJson(factory, 'learn-language'), {
      ...before,
      product: { name: 'learn-language', title: 'Sprachen', summary: 'an app' },
      models: { implement: 'x/new' },
      pauseAfter: ['F01', 'F02'],
    });
    // Only what is given changes.
    assert.equal((await save(path, { pauseAfter: '' })).status, 200);
    assert.equal('pauseAfter' in projectJson(factory, 'learn-language'), false);
    assert.equal(projectJson(factory, 'learn-language').product.title, 'Sprachen');
    // Nothing that GitHub knows can have changed, so an outage doesn't matter.
    assert.deepEqual(asked(), []);
  }));

test('the names of the old stack stay when a rewrite is edited, before and after its start', () =>
  withGitHub({ 'recipe-box': { ...rewrite, target: { repo: 'o/old-app', branch: 'rewrite' }, leakTerms: ['(?i)\\bdjango\\b'] } }, async ({ factory, save }) => {
    const path = '/api/projects/recipe-box/config';
    const started = await save(path, { 'models.author': 'x/new' });
    assert.equal(started.status, 200, await started.clone().text());
    assert.deepEqual([projectJson(factory, 'recipe-box').models, projectJson(factory, 'recipe-box').leakTerms], [{ author: 'x/new' }, ['(?i)\\bdjango\\b']]);
    holdUntilStarted(projectPaths(factory, 'recipe-box'));
    const waiting = await save(path, { 'template.repo': 'o/stack', 'template.ref': '', 'legacy.repo': 'o/old-app', 'legacy.ref': '' });
    assert.equal(waiting.status, 200, await waiting.clone().text());
    assert.deepEqual(projectJson(factory, 'recipe-box').leakTerms, ['(?i)\\bdjango\\b']);
  }));

test('a schedule of an earlier version is gone after the next save', () =>
  withGitHub({ 'learn-language': rewrite }, async ({ factory, save }) => {
    const before = { ...rewrite, budget: { maxFixAttempts: 5 } };
    writeFileSync(join(factory.projects, 'learn-language/project.json'), JSON.stringify({ ...before, schedule: { windowStart: '22:00', windowEnd: '07:00' } }));
    const r = await save('/api/projects/learn-language/config', { 'product.title': 'Sprachen' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(projectJson(factory, 'learn-language'), { ...before, product: { name: 'learn-language', title: 'Sprachen', summary: 'an app' } });
  }));

test('before the start, repository and branches can still change, with the same checks', () =>
  withGitHub(two, async ({ factory, call, save, model }) => {
    const path = '/api/projects/old-app/config';
    model.answers('old-app');
    assert.equal((await save('/api/projects', entered)).status, 200);
    assert.deepEqual(((await (await call(path)).json()) as { fixed: string[] }).fixed, []);
    assert.match((await problemsOf(await save(path, { 'target.repo': 'o/learn-language' })))['target.repo'], /already belongs/);
    assert.deepEqual(Object.keys(await problemsOf(await save(path, { 'target.repo': 'o/rewritten', 'legacy.ref': '' }))), ['target.repo']);
    assert.equal((await save(path, { 'legacy.ref': 'develop' })).status, 200);
    assert.deepEqual([projectJson(factory, 'old-app').legacy.ref, projectJson(factory, 'old-app').target.branch], ['develop', 'rewrite']);
    assert.equal(readCheckpoints(projectPaths(factory, 'old-app')).pause?.unstarted, true);
    // The old application is in the same repository, so it moves along.
    assert.equal((await save(path, { 'target.repo': 'o/template', 'legacy.ref': '' })).status, 200);
    assert.deepEqual([projectJson(factory, 'old-app').target.repo, projectJson(factory, 'old-app').legacy], ['o/template', { repo: 'o/template', ref: 'main' }]);
    await call('/api/projects/old-app/resume', change);
    assert.deepEqual(Object.keys(await problemsOf(await save(path, { 'legacy.ref': 'develop' }))), ['legacy.ref']);
  }));

const wanted = { workflow: 'goal', 'target.repo': 'o/film-tracker', goal: 'Visitors find films.' };

test('a new goal project gets the default branch as its base and a work branch of its own, and keeps the lines of the goal', () =>
  withGitHub({ 'learn-language': rewrite }, async ({ factory, call, save, model }) => {
    const r = await save('/api/projects', { ...wanted, goal: '\r\n Visitors find films:\r\n\r\n- by title\n- by  year\n' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(projectJson(factory, 'film-search'), {
      workflow: 'goal',
      target: { repo: 'o/film-tracker', branch: 'factory/film-search' },
      goal: 'Visitors find films:\n\n- by title\n- by  year',
      baseBranch: 'main',
    });
    assert.equal(readCheckpoints(projectPaths(factory, 'film-search')).pause?.unstarted, true);
    const { projects } = (await (await call('/api/projects')).json()) as { projects: ProjectSummary[] };
    assert.deepEqual(projects.filter((p) => p.id === 'film-search').map((p) => [p.workflow, p.branch, p.agent]), [['goal', 'factory/film-search', null]]);

    model.answers('other');
    assert.equal((await save('/api/projects', { ...wanted, 'target.repo': 'o/old-app', baseBranch: 'develop', pauseAfter: 'roadmap, F02' })).status, 200);
    const other = projectJson(factory, 'other');
    assert.deepEqual([other.target.branch, other.baseBranch, other.pauseAfter], ['factory/other', 'develop', ['roadmap', 'F02']]);
  }));

test('every problem of a new goal project names its field, and nothing is saved', () =>
  withGitHub({ 'learn-language': rewrite }, async ({ factory, save, model }) => {
    const rejected: [Record<string, string>, Record<string, RegExp>][] = [
      [{ goal: ' \n ' }, { goal: /^is missing$/ }],
      [{ id: 'film-search' }, { id: /^can't be set here$/ }],
      [{ id: '' }, { id: /^can't be set here$/ }],
      [{ 'target.repo': '/home/me/film-tracker' }, { 'target.repo': /`owner\/name`/ }],
      [{ 'target.repo': 'o/read-only' }, { 'target.repo': /no push access/ }],
      [{ 'target.repo': 'o/learn-language' }, { 'target.repo': /already belongs to the project `learn-language`/ }],
      [{ 'target.repo': 'o/empty' }, { baseBranch: /has no `main`/ }],
      [{ 'target.repo': 'o/trunk', 'target.branch': 'trunk', confirmDefaultBranch: 'trunk' }, { 'target.branch': /can't be set here/, confirmDefaultBranch: /can't be set here/ }],
      [{ baseBranch: 'nope' }, { baseBranch: /`o\/film-tracker` has no `nope`/ }],
      [{ 'target.repo': 'new', baseBranch: 'develop' }, { baseBranch: /must be `main`: a new repository starts with that branch/ }],
      [{ 'target.repo': 'new', goal: '', 'models.gate': 'opus' }, { goal: /^is missing$/, 'models.gate': /provider\/model/ }],
      [{ newRepository: 'true' }, { newRepository: /can't be set here/ }],
      [{ 'target.repo': 'new', boilerplate: 'o/nope' }, { boilerplate: /^doesn't exist on GitHub, or the factory's GitHub login can't see it$/ }],
      [{ 'target.repo': 'new', boilerplate: '/home/me/rules' }, { boilerplate: /`owner\/name`/ }],
      [{ 'target.repo': 'new', boilerplate: 'o/empty' }, { boilerplate: /^has no commit, so there is nothing to take over$/ }],
      [{ 'target.repo': 'new', boilerplate: 'o/nope', goal: '' }, { boilerplate: /doesn't exist/, goal: /^is missing$/ }],
      [{ boilerplate: 'team/rules' }, { boilerplate: /only a new repository .*can have one/ }],
      [{ pauseAfter: 'scaffold' }, { pauseAfter: /not `scaffold`/ }],
      [{ 'product.name': 'films', 'template.repo': 'o/template' }, { 'product.name': /can't be set here/, 'template.repo': /can't be set here/ }],
    ];
    for (const [wrong, expected] of rejected) {
      const problems = await problemsOf(await save('/api/projects', { ...wanted, ...wrong }));
      assert.deepEqual(Object.keys(problems).sort(), Object.keys(expected).sort(), JSON.stringify(wrong));
      Object.entries(expected).forEach(([field, reason]) => assert.match(problems[field], reason, JSON.stringify(wrong)));
    }
    assert.deepEqual([readdirSync(factory.projects), model.asked()], [['learn-language'], []]);
  }));

const fresh = { ...wanted, 'target.repo': 'new' };

test('a goal with a new repository is saved with the repository named like its ID, and nothing is created on GitHub', () =>
  withGitHub({}, async ({ factory, save, asked, model, outage }) => {
    // An outage is noticed before the model is asked.
    outage();
    const r = await save('/api/projects', fresh);
    assert.equal(r.status, 500);
    assert.match(await r.text(), /GitHub can't be asked/);
    assert.deepEqual([model.asked(), existsSync(factory.projects)], [[], false]);
    outage(false);

    const added = await save('/api/projects', fresh);
    assert.equal(added.status, 200, await added.clone().text());
    assert.deepEqual(await added.json(), { id: 'film-search' });
    assert.deepEqual(projectJson(factory, 'film-search'), {
      newRepository: true,
      workflow: 'goal',
      target: { repo: 'o/film-search', branch: 'factory/film-search' },
      goal: 'Visitors find films.',
      baseBranch: 'main',
    });
    assert.equal(readCheckpoints(projectPaths(factory, 'film-search')).pause?.unstarted, true);
    // Only questions: who the login is, and whether the name is free.
    assert.deepEqual(asked(), ['api user', 'api user', 'api repos/o/film-search']);
  }));

test('a new repository is saved with its boilerplate, which GitHub is only asked about', () =>
  withGitHub({ 'learn-language': rewrite }, async ({ factory, call, save, asked, model }) => {
    const r = await save('/api/projects', { ...fresh, boilerplate: ' team/rules ' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(projectJson(factory, 'film-search'), {
      newRepository: true,
      workflow: 'goal',
      target: { repo: 'o/film-search', branch: 'factory/film-search' },
      goal: 'Visitors find films.',
      baseBranch: 'main',
      boilerplate: 'team/rules',
    });
    assert.equal(readCheckpoints(projectPaths(factory, 'film-search')).pause?.unstarted, true);
    assert.equal(existsSync(projectPaths(factory, 'film-search').target), false);
    assert.deepEqual(asked(), ['api user', 'api repos/team/rules', 'api repos/team/rules/git/ref/heads/main', 'api repos/o/film-search']);
    const { factory: shown } = (await (await call('/api/projects/film-search/state')).json()) as { factory: { repo: string; boilerplate: string | null } };
    assert.deepEqual([shown.repo, shown.boilerplate], ['o/film-search', 'team/rules']);

    // Another default branch; and one of a project, under GitHub's own name for it.
    for (const [id, given, saved] of [['by-trunk', 'o/stack', 'o/stack'], ['by-project', 'o/renamed', 'o/learn-language']]) {
      model.answers(id);
      assert.equal((await save('/api/projects', { ...fresh, boilerplate: given })).status, 200, id);
      assert.equal(projectJson(factory, id).boilerplate, saved);
    }
  }));

test('of two goals with a new repository added at the same time, each gets its own', () =>
  withGitHub({}, async ({ factory, save, model }) => {
    model.hold();
    const both = [save('/api/projects', fresh), save('/api/projects', { ...fresh, baseBranch: 'main' })];
    await untilAsked(model, 2);
    model.hold(false);
    assert.deepEqual((await Promise.all(both)).map((r) => r.status), [200, 200]);
    assert.deepEqual(['film-search', 'film-search-2'].map((id) => projectJson(factory, id).target.repo), ['o/film-search', 'o/film-search-2']);
  }));

test('a goal whose repository is still to be created can change before its start, and move to an existing repository', () =>
  withGitHub({}, async ({ factory, call, save, asked }) => {
    assert.equal((await save('/api/projects', fresh)).status, 200);
    const path = '/api/projects/film-search/config';
    const before = projectJson(factory, 'film-search');
    const questions = asked().length;
    const { values } = (await (await call(path)).json()) as { values: Record<string, string> };
    assert.deepEqual([values['target.repo'], values.baseBranch], ['o/film-search', 'main']);

    // The form sends all fields.
    const r = await save(path, { ...values, goal: 'Visitors rate films.' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(projectJson(factory, 'film-search'), { ...before, goal: 'Visitors rate films.' });
    // GitHub ignores case, and an empty base branch is the default one.
    assert.equal((await save(path, { 'target.repo': 'O/Film-Search', baseBranch: '', goal: 'Visitors find films.' })).status, 200);
    assert.deepEqual(projectJson(factory, 'film-search'), before);
    assert.match((await problemsOf(await save(path, { baseBranch: 'develop' }))).baseBranch, /must be `main`: a new repository/);
    assert.match((await problemsOf(await save(path, { 'target.repo': 'new' })))['target.repo'], /`owner\/name`/);
    // There was nothing to ask GitHub about.
    assert.equal(asked().length, questions);

    // Another repository is checked like for any project.
    assert.match((await problemsOf(await save(path, { 'target.repo': 'o/nope' })))['target.repo'], /doesn't exist/);
    assert.match((await problemsOf(await save(path, { 'target.repo': 'o/read-only' })))['target.repo'], /no push access/);
    assert.deepEqual(projectJson(factory, 'film-search'), before);
    assert.equal((await save(path, { 'target.repo': 'o/film-tracker' })).status, 200);
    const { newRepository: _newRepository, ...rest } = before;
    assert.deepEqual(projectJson(factory, 'film-search'), { ...rest, target: { repo: 'o/film-tracker', branch: 'factory/film-search' } });
  }));

test('before the start, the boilerplate can change or go, and an existing repository drops it', () =>
  withGitHub({}, async ({ factory, call, save, outage }) => {
    assert.equal((await save('/api/projects', { ...fresh, boilerplate: 'team/rules' })).status, 200);
    const path = '/api/projects/film-search/config';
    const before = projectJson(factory, 'film-search');
    const { boilerplate: _boilerplate, ...without } = before;
    const { newRepository: _newRepository, ...existing } = without;
    const editor = async () => (await (await call(path)).json()) as { values: Record<string, string>; newRepository: boolean; fixed: string[] };
    const { values, newRepository, fixed } = await editor();
    assert.deepEqual([values.boilerplate, newRepository, fixed], ['team/rules', true, []]);

    // Without the field it stays. It is checked like a new one, also when it didn't change.
    assert.equal((await save(path, { goal: 'Visitors rate films.' })).status, 200);
    assert.deepEqual(projectJson(factory, 'film-search'), { ...before, goal: 'Visitors rate films.' });
    assert.match((await problemsOf(await save(path, { ...values, boilerplate: 'o/nope' }))).boilerplate, /doesn't exist/);
    outage();
    assert.equal((await save(path, values)).status, 500);
    outage(false);
    assert.equal((await save(path, { ...values, boilerplate: 'o/watchlist' })).status, 200);
    assert.deepEqual(projectJson(factory, 'film-search'), { ...before, boilerplate: 'o/watchlist' });
    assert.equal((await save(path, { ...values, boilerplate: '' })).status, 200);
    assert.deepEqual(projectJson(factory, 'film-search'), without);

    assert.equal((await save(path, values)).status, 200);
    assert.match((await problemsOf(await save(path, { ...values, 'target.repo': 'o/film-tracker' }))).boilerplate, /only a new repository .*can have one/);
    assert.deepEqual(projectJson(factory, 'film-search'), before);
    assert.equal((await save(path, { 'target.repo': 'o/film-tracker' })).status, 200);
    assert.deepEqual(projectJson(factory, 'film-search'), { ...existing, target: { repo: 'o/film-tracker', branch: 'factory/film-search' } });
    const moved = await editor();
    assert.deepEqual([moved.values.boilerplate, moved.newRepository], ['', false]);
  }));

test('after the start, the boilerplate is fixed', () =>
  withGitHub({}, async ({ factory, call, save }) => {
    assert.equal((await save('/api/projects', { ...fresh, boilerplate: 'team/rules' })).status, 200);
    await call('/api/projects/film-search/resume', change);
    const path = '/api/projects/film-search/config';
    const before = projectJson(factory, 'film-search');
    const { values, newRepository, fixed } = (await (await call(path)).json()) as { values: Record<string, string>; newRepository: boolean; fixed: string[] };
    assert.deepEqual([newRepository, fixed], [true, ['workflow', 'target.repo', 'baseBranch', 'boilerplate']]);
    for (const boilerplate of ['o/notes', '']) {
      assert.deepEqual(await problemsOf(await save(path, { boilerplate })), { boilerplate: "can't be changed after the project has been started" });
    }
    assert.deepEqual(projectJson(factory, 'film-search'), before);
    assert.equal((await save(path, { ...values, goal: 'Visitors rate films.' })).status, 200);
    assert.deepEqual(projectJson(factory, 'film-search'), { ...before, goal: 'Visitors rate films.' });
  }));

test('a started goal keeps the setting of its new repository when its goal changes', () =>
  withGitHub({}, async ({ factory, call, save }) => {
    assert.equal((await save('/api/projects', fresh)).status, 200);
    await call('/api/projects/film-search/resume', change);
    const before = projectJson(factory, 'film-search');
    assert.equal((await save('/api/projects/film-search/config', { goal: 'Visitors rate films.' })).status, 200);
    assert.deepEqual(projectJson(factory, 'film-search'), { ...before, goal: 'Visitors rate films.' });
  }));

test('a goal project that waits on the default branch stays there without a confirmation, until it gets another repository', () =>
  withGitHub({}, async ({ factory, call, save }) => {
    const direct: Project = { workflow: 'goal', target: { repo: 'o/trunk', branch: 'trunk' }, goal: 'Search films.', baseBranch: 'trunk' };
    saveProject(factory, 'direct', direct);
    holdUntilStarted(projectPaths(factory, 'direct'));
    const path = '/api/projects/direct/config';
    const { values } = (await (await call(path)).json()) as { values: Record<string, string> };
    const r = await save(path, { ...values, goal: 'Visitors find films.' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(projectJson(factory, 'direct'), { ...direct, goal: 'Visitors find films.' });
    // The same repository, as GitHub sees it.
    assert.equal((await save(path, { 'target.repo': 'O/Trunk' })).status, 200);
    assert.deepEqual(projectJson(factory, 'direct').target, direct.target);

    assert.equal((await save(path, { 'target.repo': 'o/film-tracker', baseBranch: 'main' })).status, 200);
    assert.deepEqual(projectJson(factory, 'direct').target, { repo: 'o/film-tracker', branch: 'factory/direct' });
    // Going back is a new choice too.
    assert.equal((await save(path, { 'target.repo': 'o/trunk', baseBranch: 'trunk' })).status, 200);
    assert.deepEqual(projectJson(factory, 'direct').target, { repo: 'o/trunk', branch: 'factory/direct' });
  }));

test("a goal project that waits can't move to a repository whose default branch is its work branch", () =>
  withGitHub({}, async ({ factory, save }) => {
    assert.equal((await save('/api/projects', wanted)).status, 200);
    const before = projectJson(factory, 'film-search');
    assert.deepEqual(await problemsOf(await save('/api/projects/film-search/config', { 'target.repo': 'o/searched', baseBranch: '' })), {
      'target.repo': "can't be used: its default branch is `factory/film-search`, the branch the factory would work on",
    });
    assert.deepEqual(projectJson(factory, 'film-search'), before);
  }));

test('a started goal project keeps its repository and branches; its goal can change, and other overrides stay', () =>
  withGitHub({ 'film-search': { ...goal, target: { ...goal.target, branch: 'next' }, budget: { maxFixAttempts: 5 } } as Project }, async ({ factory, call, save, asked }) => {
    const path = '/api/projects/film-search/config';
    const editor = (await (await call(path)).json()) as { values: Record<string, string>; fixed: string[] };
    assert.deepEqual([editor.values.workflow, editor.values.goal, editor.values.baseBranch, 'product.name' in editor.values], ['goal', 'Search films.', 'main', false]);
    assert.deepEqual(editor.fixed, ['workflow', 'target.repo', 'baseBranch', 'boilerplate']);
    const before = projectJson(factory, 'film-search');
    for (const [field, value] of Object.entries({ 'target.repo': 'o/old-app', baseBranch: 'develop' })) {
      assert.deepEqual(await problemsOf(await save(path, { ...editor.values, goal: 'Changed', [field]: value })), { [field]: "can't be changed after the project has been started" });
    }
    assert.deepEqual(await problemsOf(await save(path, { workflow: 'rewrite' })), { workflow: "can't be changed" });
    assert.deepEqual(await problemsOf(await save(path, { goal: '' })), { goal: 'is missing' });
    assert.deepEqual(projectJson(factory, 'film-search'), before);

    assert.equal((await save(path, { ...editor.values, goal: 'Search films.\nAnd series.', 'models.gate': 'x/gate' })).status, 200);
    assert.deepEqual(projectJson(factory, 'film-search'), { ...before, goal: 'Search films.\nAnd series.', models: { gate: 'x/gate' } });
    assert.equal(projectJson(factory, 'film-search').target.branch, 'next');
    assert.deepEqual(asked(), []);
  }));

const asking = (token: string) => ({ headers: { 'x-factory': '1', 'x-factory-token': token } });
const offered = async (r: Response): Promise<{ name: string; pushedAt: string | null }[]> => {
  assert.equal(r.status, 200, await r.clone().text());
  return ((await r.json()) as { repositories: { name: string; pushedAt: string | null }[] }).repositories;
};

test('the repositories offered are those the login can push to, latest push first', () =>
  withGitHub({}, async ({ token, call, lists }) => {
    // GitHub's order is off, and one comes twice, as after a push between two pages.
    lists([listed('o/empty', null), listed('o/notes', '2026-12-01'), listed('o/film-tracker', '2026-12-29'), listed('team/shop', '2026-12-15'), listed('o/notes', '2026-12-01')]);
    assert.deepEqual(await offered(await call('/api/repositories', asking(token))), [
      { name: 'o/film-tracker', pushedAt: '2026-12-29T10:00:00Z' },
      { name: 'team/shop', pushedAt: '2026-12-15T10:00:00Z' },
      { name: 'o/notes', pushedAt: '2026-12-01T10:00:00Z' },
      { name: 'o/empty', pushedAt: null },
    ]);
  }));

test('read-only and archived repositories and those of projects are not offered', () =>
  withGitHub({ 'learn-language': { ...rewrite, target: { repo: 'O/Learn-Language', branch: 'rewrite' } } as Project }, async ({ token, call, lists }) => {
    const unusable = [listed('o/read-only', '2026-12-29', { permissions: { push: false } }), listed('o/archived', '2026-12-28', { archived: true }), listed('o/learn-language', '2026-12-27')];
    lists([...unusable, listed('o/notes', '2026-12-01')]);
    assert.deepEqual((await offered(await call('/api/repositories', asking(token)))).map((r) => r.name), ['o/notes']);
    lists(unusable);
    assert.deepEqual(await offered(await call('/api/repositories', asking(token))), []);
  }));

test('as a boilerplate every repository is offered, from the same answer of GitHub', () =>
  withGitHub(two, async ({ token, call, lists, asked }) => {
    const archived = { archived: true, permissions: { push: false } };
    lists([listed('o/learn-language', '2026-12-29'), listed('team/rules', '2026-12-15', { permissions: { push: false } }), listed('o/notes', '2026-12-01'), listed('o/old', '2026-11-01', archived), listed('o/empty', null)]);
    const { repositories, boilerplates } = (await (await call('/api/repositories', asking(token))).json()) as Record<string, { name: string; pushedAt: string | null }[]>;
    assert.deepEqual(boilerplates.map((r) => r.name), ['o/learn-language', 'team/rules', 'o/notes', 'o/old', 'o/empty']);
    assert.deepEqual(boilerplates[1], { name: 'team/rules', pushedAt: '2026-12-15T10:00:00Z' });
    assert.deepEqual(repositories.map((r) => r.name), ['o/notes', 'o/empty']);
    assert.equal(asked().length, 1);
  }));

test('all repositories are offered, also when GitHub needs several pages for them', () =>
  withGitHub({}, async ({ token, call, lists }) => {
    const names = Array.from({ length: 223 }, (_, i) => `o/app-${i}`);
    lists(names.map((name) => listed(name, '2026-12-01')));
    assert.deepEqual((await offered(await call('/api/repositories', asking(token)))).map((r) => r.name), names);
  }));

test('repositories are not named without the token, and GitHub is not asked', () =>
  withGitHub({}, async ({ token, call, lists, asked }) => {
    lists([listed('team/shop', '2026-12-15')]);
    for (const [init, status] of [[{ headers: { 'x-factory': '1' } }, 401], [asking('wrong'), 401], [{ headers: { 'x-factory-token': token } }, 403]] as const) {
      const r = await call('/api/repositories', init);
      assert.equal(r.status, status);
      const answer = await r.text();
      assert.doesNotMatch(answer, /team|shop/);
      if (status === 401) assert.match(answer, /^This needs the access token/);
    }
    assert.deepEqual(asked(), []);
  }));

test("while GitHub can't be asked for the repositories, the reply says so without details; afterwards the list is back", () =>
  withGitHub({}, async ({ factory, token, call, lists, outage }) => {
    lists([listed('o/notes', '2026-12-01')]);
    outage();
    const r = await call('/api/repositories', asking(token));
    assert.equal(r.status, 500);
    const answer = await r.text();
    assert.match(answer, /GitHub can't be asked/);
    assert.equal(answer.includes(factory.dir), false);
    outage(false);
    assert.deepEqual((await offered(await call('/api/repositories', asking(token)))).map((x) => x.name), ['o/notes']);
  }));

test('the dashboard answers other requests while GitHub is asked for the repositories', () =>
  withGitHub(two, async ({ token, call, lists, hold, asked }) => {
    lists([listed('o/notes', '2026-12-01')]);
    hold();
    const done: string[] = [];
    const list = call('/api/repositories', asking(token)).then((r) => (done.push('list'), r));
    for (let i = 0; i < 500 && !asked().length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(asked().length, 1);
    assert.equal((await call('/api/projects')).status, 200);
    assert.deepEqual(done, []);
    hold(false);
    assert.deepEqual((await offered(await list)).map((r) => r.name), ['o/notes']);
  }));

test('a repository taken after the list was loaded is rejected with the ID of its project', () =>
  withGitHub({}, async ({ factory, token, call, lists, save, model }) => {
    model.answers('shop');
    lists([listed('team/shop', '2026-12-15')]);
    assert.deepEqual((await offered(await call('/api/repositories', asking(token)))).map((r) => r.name), ['team/shop']);
    assert.equal((await save('/api/projects', { ...entered, 'target.repo': 'team/shop' })).status, 200);
    assert.deepEqual(await problemsOf(await save('/api/projects', { ...entered, 'target.repo': 'team/shop' })), { 'target.repo': 'already belongs to the project `shop`' });
    assert.deepEqual([readdirSync(factory.projects), model.asked().length], [['shop'], 1]);
  }));

/** Waits until the fake model was asked `count` times. */
const untilAsked = async (model: Model, count: number): Promise<void> => {
  for (let i = 0; i < 500 && model.asked().length < count; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(model.asked().length, count);
};

test('a new goal project gets its ID from its goal, waits to be started, and has what the ID cost as its first run', () =>
  withGitHub({}, async ({ factory, call, save, model }) => {
    const r = await save('/api/projects', { ...wanted, goal: 'Visitors find films.\n\n- by title' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(await r.json(), { id: 'film-search' });
    assert.deepEqual(projectJson(factory, 'film-search'), {
      workflow: 'goal',
      target: { repo: 'o/film-tracker', branch: 'factory/film-search' },
      goal: 'Visitors find films.\n\n- by title',
      baseBranch: 'main',
    });
    assert.equal(readCheckpoints(projectPaths(factory, 'film-search')).pause?.unstarted, true);
    // No planning model, so OpenCode's default is used.
    assert.deepEqual(model.asked(), [['run', '--agent', 'factory-project-id', '--format', 'json', '--title', 'factory project ID', '--archived', 'Goal:\nVisitors find films.\n\n- by title']]);

    const { runs, costs } = (await (await call('/api/projects/film-search/state')).json()) as { runs: Record<string, any>[]; costs: { total: number } };
    assert.deepEqual(runs.map((run) => [run.agent, run.stage, run.item, run.sessionID, run.tokens.input, run.tokens.output, run.error]), [['factory-project-id', 'id', null, 'ses_id', 3000, 10, undefined]]);
    assert.ok(Math.abs(costs.total - 0.01525) < 1e-9, String(costs.total));

    // The goal can change, the ID doesn't.
    assert.equal((await save('/api/projects/film-search/config', { goal: 'Visitors rate films.' })).status, 200);
    assert.deepEqual([readdirSync(factory.projects), model.asked().length], [['film-search'], 1]);
  }));

test('a new rewrite gets its ID from its name, title and summary', () =>
  withGitHub({}, async ({ factory, save, model }) => {
    model.answers('\nfilm-diary\n');
    const r = await save('/api/projects', { ...entered, 'product.summary': 'an app for films' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(await r.json(), { id: 'film-diary' });
    assert.deepEqual(projectJson(factory, 'film-diary').target, { repo: 'o/old-app', branch: 'rewrite' });
    assert.equal(model.asked()[0].at(-1), 'Name: old-app\nTitle: Old App\nSummary: an app for films');
  }));

test("the ID is asked of the form's planning model, or of the shared one", () =>
  withGitHub({}, async ({ factory, save, model }) => {
    const modelAsked = () => model.asked().at(-1)?.join(' ').match(/ --model (\S+)/)?.[1];
    assert.equal((await save('/api/projects', { ...wanted, 'models.author': 'x/planner', 'models.gate': 'x/gate' })).status, 200);
    assert.equal(modelAsked(), 'x/planner');
    factory.defaults.models.author = 'x/shared';
    assert.equal((await save('/api/projects', { ...wanted, 'target.repo': 'o/template' })).status, 200);
    assert.equal(modelAsked(), 'x/shared');
    // Emptied in the form.
    assert.equal((await save('/api/projects', { ...wanted, 'target.repo': 'o/old-app', 'models.author': '' })).status, 200);
    assert.equal(modelAsked(), undefined);
  }));

test('a taken ID gets the first free number', async () => {
  const other = (repo: string): Project => ({ ...goal, target: { ...goal.target, repo } });
  const taken = { 'film-search': other('o/one'), 'film-search-2': other('o/two') };
  const longest = 'visitors-find-films-by-genre-x';
  assert.equal(longest.length, 30);
  const cases: [string, Record<string, Project>, Record<string, string>, string, string, string][] = [
    ['other projects', taken, wanted, 'film-search', 'film-search-3', 'factory/film-search-3'],
    ['other projects, for a rewrite', taken, entered, 'film-search', 'film-search-3', 'rewrite'],
    ['a branch', {}, { ...wanted, 'target.repo': 'o/worked' }, 'film-search', 'film-search-2', 'factory/film-search-2'],
    ['a branch below the name, and one with the number', {}, { ...wanted, 'target.repo': 'o/worked-below' }, 'film-search', 'film-search-3', 'factory/film-search-3'],
    ['only the beginning of a branch', {}, { ...wanted, 'target.repo': 'o/worked' }, 'film', 'film', 'factory/film'],
    ['the default branch', {}, { ...wanted, 'target.repo': 'o/searched' }, 'film-search', 'film-search-2', 'factory/film-search-2'],
    ['a roadmap on the base branch', {}, { ...wanted, 'target.repo': 'o/planned', baseBranch: 'develop' }, 'film-search', 'film-search-2', 'factory/film-search-2'],
    ['a roadmap on another branch', {}, { ...wanted, 'target.repo': 'o/planned' }, 'film-search', 'film-search', 'factory/film-search'],
    ['a branch, for a rewrite', {}, { ...entered, 'target.repo': 'o/worked' }, 'film-search', 'film-search', 'rewrite'],
    ['a repository of the login, for a new one', {}, fresh, 'watchlist', 'watchlist-2', 'factory/watchlist-2'],
    ['the old name of a renamed repository, for a new one', {}, fresh, 'renamed', 'renamed-2', 'factory/renamed-2'],
    ['a repository of the login, for a goal in another one', {}, wanted, 'watchlist', 'watchlist', 'factory/watchlist'],
    ['another project, for a new repository', { 'film-search': other('o/one') }, fresh, 'film-search', 'film-search-2', 'factory/film-search-2'],
    ["another project's repository that is still to be created", { films: { ...other('O/Film-Search'), newRepository: true } as Project }, fresh, 'film-search', 'film-search-2', 'factory/film-search-2'],
    ['the longest name', { [longest]: other('o/one') }, wanted, longest, `${longest}-2`, `factory/${longest}-2`],
  ];
  for (const [what, projects, values, answer, id, branch] of cases) {
    await withGitHub(projects, async ({ factory, save, model }) => {
      model.answers(answer);
      const r = await save('/api/projects', values);
      assert.equal(r.status, 200, `${what}: ${await r.clone().text()}`);
      assert.deepEqual(await r.json(), { id }, what);
      assert.deepEqual(projectJson(factory, id).target, { repo: values === fresh ? `o/${id}` : values['target.repo'], branch }, what);
    });
  }
  // What is left of a project without a project.json counts too.
  await withGitHub({}, async ({ factory, save }) => {
    mkdirSync(join(factory.projects, 'film-search'), { recursive: true });
    assert.deepEqual(await (await save('/api/projects', wanted)).json(), { id: 'film-search-2' });
  });
});

test('without a usable ID nothing is saved and the reason is given; the next try can succeed', () =>
  withGitHub({}, async ({ factory, save, model }) => {
    const long = 'visitors-find-films-by-genre-xy';
    assert.equal(long.length, 31);
    const unusable: [() => void, string][] = [
      [() => model.fails('Model unavailable: x/nope'), 'Model unavailable: x/nope'],
      ...['../film search', 'Here is one: film-search', long, 'Film-Search'].map((text): [() => void, string] => [() => model.answers(text), `"${text}"`]),
      [() => model.answers('film '.repeat(100)), `"${'film '.repeat(20)}"`],
      [() => model.answers(''), 'gave no answer'],
    ];
    for (const [prepare, reason] of unusable) {
      prepare();
      const r = await save('/api/projects', wanted);
      assert.equal(r.status, 500, reason);
      const said = await r.text();
      assert.ok(said.startsWith('No ID could be generated: ') && said.includes(reason), said);
      assert.equal(said.includes('Visitors find films.'), false, said);
      assert.deepEqual(existsSync(factory.projects) ? readdirSync(factory.projects) : [], [], reason);
    }
    model.answers('film-search');
    assert.equal((await save('/api/projects', wanted)).status, 200);
    assert.deepEqual(readdirSync(factory.projects), ['film-search']);
  }));

test('a model that takes too long is given up, and its session is ended', () =>
  withGitHub({}, async ({ factory, model }) => {
    model.hold();
    await assert.rejects(askForId(factory, goal, null, 500), /^Error: No ID could be generated: the model didn't answer within 0\.5 seconds\.$/);
    assert.equal(model.asked().length, 1);
    assert.throws(() => process.kill(model.pid(), 0), /ESRCH/);
    model.hold(false);
    assert.equal((await askForId(factory, goal, null)).id, 'film-search');
  }));

test('the dashboard answers other requests while the ID is generated', () =>
  withGitHub({ 'learn-language': rewrite }, async ({ call, save, model }) => {
    model.hold();
    const done: string[] = [];
    const added = save('/api/projects', wanted).then((r) => (done.push('added'), r));
    await untilAsked(model, 1);
    const { projects } = (await (await call('/api/projects')).json()) as Overview;
    assert.deepEqual([projects.map((p) => p.id), done], [['learn-language'], []]);
    model.hold(false);
    assert.equal((await added).status, 200);
  }));

test('a wrong form is rejected without asking the model, and without a word about the ID', () =>
  withGitHub({ 'learn-language': rewrite }, async ({ factory, save, model, outage }) => {
    const rejected: [Record<string, string>, string[]][] = [
      [{ ...wanted, goal: ' ' }, ['goal']],
      [{ ...wanted, 'target.repo': 'o/learn-language' }, ['target.repo']],
      [{ ...wanted, 'target.repo': 'o/searched', baseBranch: 'nope' }, ['baseBranch']],
      [{ ...wanted, 'models.author': 'opus' }, ['models.author']],
      [{ ...wanted, 'target.branch': 'trunk' }, ['target.branch']],
      [{ ...wanted, workflow: 'port' }, ['workflow']],
      [{ ...entered, 'target.repo': 'o/rewritten' }, ['target.repo']],
      [{ ...entered, 'product.title': '', 'template.repo': '' }, ['product.title', 'template.repo']],
    ];
    for (const [values, fields] of rejected) assert.deepEqual(Object.keys(await problemsOf(await save('/api/projects', values))).sort(), fields, JSON.stringify(values));
    outage();
    const r = await save('/api/projects', wanted);
    assert.equal(r.status, 500);
    assert.match(await r.text(), /GitHub can't be asked/);
    assert.deepEqual([model.asked(), readdirSync(factory.projects)], [[], ['learn-language']]);
  }));

test('of two projects added for one repository at the same time, the second is rejected with the ID of the first', () =>
  withGitHub({}, async ({ factory, save, model }) => {
    model.hold();
    const both = [save('/api/projects', wanted), save('/api/projects', wanted)];
    await untilAsked(model, 2);
    model.hold(false);
    const [first, second] = (await Promise.all(both)).sort((a, b) => a.status - b.status);
    assert.deepEqual([first.status, await first.json()], [200, { id: 'film-search' }]);
    assert.deepEqual(await problemsOf(second), { 'target.repo': 'already belongs to the project `film-search`' });
    assert.deepEqual(readdirSync(factory.projects), ['film-search']);
    assert.equal(readLedger(projectPaths(factory, 'film-search').costs).length, 1);

    // For different repositories, both are saved, under different IDs.
    model.hold();
    const others = ['o/old-app', 'o/template'].map((repo) => save('/api/projects', { ...wanted, 'target.repo': repo }));
    await untilAsked(model, 4);
    model.hold(false);
    assert.deepEqual((await Promise.all(others)).map((r) => r.status), [200, 200]);
    assert.deepEqual(readdirSync(factory.projects).sort(), ['film-search', 'film-search-2', 'film-search-3']);
  }));

test('a project is added at the limit on sessions, during the quota pause and with little disk space', () =>
  withGitHub({ 'learn-language': rewrite }, async ({ factory, call, save }) => {
    // The running session is the one whose log isn't in the ledger yet.
    writeFileSync(factory.lock, String(process.pid));
    factory.maxParallelSessions = 1;
    factory.minFreeDiskGb = 1e9;
    factory.defaults.budget.pauseAtQuota = { seven_day: 0.9 };
    const now = Date.now();
    const quota = { used: {}, last: [{ window: 'seven_day', at: now, utilization: 0.9, resetsAt: now / 1000 + 86_400 }], chained: true };
    appendFileSync(projectPaths(factory, 'learn-language').costs, `${JSON.stringify({ ...cost('before', 1), quota })}\n`);
    const { config } = loadProject(factory, 'learn-language');
    assert.match(quotaPauseOf(factory, config)?.reason ?? '', /week at 90%/);
    assert.match(diskPauseOf(factory)?.reason ?? '', /low disk space/);
    const sessions = async () => ((await (await call('/api/projects')).json()) as Overview).totals.sessions;
    assert.equal(await sessions(), 1);

    const r = await save('/api/projects', wanted);
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(await r.json(), { id: 'film-search' });
    assert.equal(await sessions(), 1);
  }));

type Repository = { name: string; pushedAt: string | null };
type Offer = { state: 'loading' | 'ready' | 'locked' | 'outdated' | 'failed' | 'unreachable'; repositories: Repository[]; canCreate?: boolean };
type Entered = Record<string, string>;
type Keyed = { open: boolean; marked: number; chosen: boolean; used: boolean };
/** The rules of the repository list, as the page runs them. */
type Rules = {
  pickerState: (status: number) => Offer['state'];
  pickerView: (offer: Offer, typed: string, creates?: boolean) => { entries: Repository[]; notice: string; button: string };
  pickerKey: (key: string, now: { open: boolean; marked: number; count: number }) => Keyed;
  isNewRepository: (typed: string) => boolean;
  sentValues: (workflow: string, values: Entered) => Entered;
  movedAlong: (from: Entered, to: Entered) => Entered;
};
/** Runs one of the page's script elements that don't need the page, and returns what it defines under these names. */
const scriptOf = <T>(element: string, ...names: (keyof T & string)[]): T => {
  const page = readFileSync(join(import.meta.dirname, '../ui/index.html'), 'utf8');
  const code = new RegExp(`<script id="${element}">(.*?)</script>`, 's').exec(page)?.[1];
  assert.ok(code, `ui/index.html has an element ${element}`);
  return runInThisContext(`(() => { ${code}\nreturn { ${names.join(', ')} }; })()`);
};
const { pickerState, pickerView, pickerKey, isNewRepository, sentValues, movedAlong } = scriptOf<Rules>('picker-rules', 'pickerState', 'pickerView', 'pickerKey', 'isNewRepository', 'sentValues', 'movedAlong');
const offer = (...names: string[]): Offer => ({ state: 'ready', repositories: names.map((name) => ({ name, pushedAt: null })) });
const shown = (from: Offer, typed: string): [string[], string] => {
  const { entries, notice } = pickerView(from, typed);
  return [entries.map((r) => r.name), notice];
};
const NEW = 'Create a new repository';
/** The same for a goal, for which the factory can create the repository. */
const shownForGoal = (from: Offer, typed: string): [string[], string] => {
  const { entries, notice } = pickerView({ canCreate: true, ...from }, typed, true);
  return [entries.map((r) => r.name), notice];
};
/** Presses the keys one after the other in the list as it is once it was opened. */
const press = (count: number, ...keys: string[]): Keyed =>
  keys.reduce<Keyed>((now, key) => pickerKey(key, { ...now, count }), { open: true, marked: -1, chosen: false, used: false });

test('the repository list shows everything for an empty field, and narrows by any part of the name', () => {
  const four = offer('o/film-tracker', 'team/shop', 'o/old-films', 'o/notes');
  const all = ['o/film-tracker', 'team/shop', 'o/old-films', 'o/notes'];
  assert.deepEqual(shown(four, ''), [all, '']);
  assert.deepEqual(shown(four, 'FILM'), [['o/film-tracker', 'o/old-films'], '']);
  assert.deepEqual(shown(four, ' film '), [['o/film-tracker', 'o/old-films'], '']);
  assert.deepEqual(shown(four, 'team/'), [['team/shop'], '']);
  // Text removed, down to a space.
  assert.deepEqual(shown(four, ' '), [all, '']);
});

test('the repository field says why no entry is shown', () => {
  const [none, noMatch] = shown(offer('o/film-tracker', 'team/shop'), 'o/brand-new');
  assert.deepEqual(none, []);
  assert.match(noMatch, /^No repository on the list matches\. .*typed name can still be used/);

  const loading: Offer = { state: 'loading', repositories: [] };
  assert.match(shown(loading, '')[1], /being loaded/);
  assert.match(shown(loading, 'film')[1], /being loaded/);
  // Once they have arrived, what was typed meanwhile counts.
  assert.deepEqual(shown(offer('o/film-tracker', 'team/shop'), 'film'), [['o/film-tracker'], '']);

  for (const typed of ['', 'o/brand-new']) assert.match(shown(offer(), typed)[1], /^There is no repository to choose\. Type a name/);
});

test('the repository field says why there is no list, whatever is typed', () => {
  const after = (status: number, typed: string) => pickerView({ state: pickerState(status), repositories: [] }, typed);
  for (const typed of ['', 'o/brand-new']) {
    assert.deepEqual(after(401, typed), { entries: [], notice: '', button: 'Enter the access token to choose from a list' });

    const outdated = after(404, typed);
    assert.match(outdated.notice, /needs a restart of the factory\. .*typed as owner\/name/);
    const failed = after(500, typed);
    assert.match(failed.notice, /^GitHub can’t be asked for the repositories\. .*typed as owner\/name/);
    const unreachable = pickerView({ state: 'unreachable', repositories: [] }, typed);
    assert.match(unreachable.notice, /^The factory can’t be reached/);
    for (const { entries, button } of [outdated, failed, unreachable]) assert.deepEqual([entries, button], [[], '']);
  }
  // With a list there is nothing to enter.
  assert.equal(pickerState(200), 'ready');
  for (const from of [offer('o/film-tracker'), offer(), { state: 'loading', repositories: [] } satisfies Offer]) assert.equal(pickerView(from, '').button, '');
});

test("a goal's list begins with a new repository, which stays while its text contains what is typed", () => {
  const two = offer('o/film-tracker', 'o/news');
  assert.deepEqual(shownForGoal(two, ''), [[NEW, 'o/film-tracker', 'o/news'], '']);
  assert.deepEqual(shownForGoal(two, 'new'), [[NEW, 'o/news'], '']);
  assert.deepEqual(shownForGoal(two, ' NEW R'), [[NEW], '']);
  assert.deepEqual(shownForGoal(two, 'film'), [['o/film-tracker'], '']);
  assert.match(shownForGoal(two, 'o/brand')[1], /^No repository on the list matches/);
  // Not on offer for a rewrite.
  assert.deepEqual(shown(two, ''), [['o/film-tracker', 'o/news'], '']);
  assert.deepEqual(shown({ ...two, canCreate: true }, 'new'), [['o/news'], '']);
});

test('without a list, a new repository is the only entry for a goal, and the field still says why', () => {
  for (const state of ['loading', 'locked', 'outdated', 'failed', 'unreachable', 'ready'] as const) {
    const from: Offer = { state, repositories: [], canCreate: true };
    const forGoal = pickerView(from, '', true), forRewrite = pickerView(from, '');
    assert.deepEqual([forGoal.entries.map((r) => r.name), forRewrite.entries], [[NEW], []], state);
    assert.deepEqual([forGoal.notice, forGoal.button], [forRewrite.notice, forRewrite.button], state);
    assert.ok(forGoal.notice || forGoal.button, state);
    assert.deepEqual(pickerView(from, 'film', true).entries, [], state);
  }
});

test('with a new repository chosen, the field says what will be created, or that the factory needs a restart for it', () => {
  for (const state of ['loading', 'locked', 'outdated', 'failed', 'unreachable', 'ready'] as const) {
    for (const typed of [NEW, ' create a new repository ']) {
      const chosen = pickerView({ state, repositories: [], canCreate: true }, typed, true);
      assert.match(chosen.notice, /private repository.* named like the project’s ID.* created when you start the project/, state);
      assert.equal(chosen.button, '', state);
      const older = pickerView({ state, repositories: [], canCreate: false }, typed, true);
      assert.match(older.notice, /older than this page and needs a restart/, state);
      assert.deepEqual(older.entries.map((r) => r.name), [NEW], state);
    }
  }
  assert.doesNotMatch(shown(offer('o/notes'), NEW)[1], /created|restart/);
});

test('a new repository is sent as `new`, and only for a goal', () => {
  assert.deepEqual([NEW, ` ${NEW.toUpperCase()} `, 'new', '', 'o/new', `${NEW} x`].map(isNewRepository), [true, true, false, false, false, false]);
  const values = { 'target.repo': NEW, goal: NEW };
  assert.deepEqual(sentValues('goal', values), { 'target.repo': 'new', goal: NEW });
  assert.deepEqual(sentValues('rewrite', values), values);
  assert.deepEqual(sentValues('goal', { 'target.repo': 'o/film-tracker', baseBranch: 'main' }), { 'target.repo': 'o/film-tracker', baseBranch: 'main' });
});

test('between the workflows the repository and the models move along, but not the choice of a new repository', () => {
  const models = { 'models.author': 'x/a', 'models.implement': '', 'models.gate': 'x/g' };
  const repo = (from: string, to?: string) => movedAlong({ ...models, 'target.repo': from }, to === undefined ? {} : { 'target.repo': to })['target.repo'];
  assert.deepEqual(movedAlong({ ...models, 'target.repo': 'o/film-tracker', 'product.name': 'films' }, { 'models.author': 'x/old' }), { ...models, 'target.repo': 'o/film-tracker' });
  // To a rewrite, also one that had a repository before.
  assert.equal(repo(NEW), '');
  assert.equal(repo(NEW, 'o/film-tracker'), '');
  // Back to the goal.
  assert.equal(repo('', NEW), NEW);
  assert.equal(repo('o/notes', NEW), 'o/notes');
  // Emptying the field counts for both.
  assert.equal(repo('', 'o/film-tracker'), '');
});

test('the arrow keys mark an entry of the repository list and stay at its ends; Enter chooses the marked one', () => {
  assert.deepEqual(press(3, 'ArrowDown'), { open: true, marked: 0, chosen: false, used: true });
  assert.deepEqual(press(3, 'ArrowDown', 'ArrowDown', 'Enter'), { open: false, marked: 1, chosen: true, used: true });
  assert.deepEqual(press(3, 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown').marked, 2);
  assert.equal(press(3, 'ArrowDown', 'ArrowDown', 'ArrowUp').marked, 0);
  assert.equal(press(3, 'ArrowDown', 'ArrowUp', 'ArrowUp').marked, 0);
  assert.equal(press(3, 'ArrowUp').marked, 2);
});

test('Enter without a marked repository submits the form, and Escape closes only an open list', () => {
  // A key that wasn't used does what it does in every text field: Enter submits, Escape closes the form.
  assert.deepEqual(press(1, 'Enter'), { open: false, marked: -1, chosen: false, used: false });
  assert.deepEqual(press(2, 'ArrowDown', 'Escape'), { open: false, marked: -1, chosen: false, used: true });
  assert.equal(press(2, 'Escape', 'Escape').used, false);
  assert.deepEqual(press(2, 'Escape', 'ArrowDown'), { open: true, marked: 0, chosen: false, used: true });
  assert.equal(press(2, 'a').used, false);
  assert.equal(press(2, 'ArrowDown', 'ArrowLeft').marked, 0);
  // Nothing is shown while there is no match, so no key is taken.
  for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape']) assert.equal(press(0, key).used, false, key);
});

test('the form of a new project starts with the shared defaults', () =>
  withDashboard({}, async ({ call }) => {
    const { values, goal: forGoal, newRepository } = (await (await call('/api/defaults')).json()) as Record<'values' | 'goal', Record<string, string>> & { newRepository: boolean };
    // What a page newer than the process looks for before it offers a new repository.
    assert.equal(newRepository, true);
    assert.deepEqual([values.workflow, values['target.repo'], values['models.author'], values.pauseAfter], ['rewrite', '', '', '']);
    assert.deepEqual([forGoal.workflow, forGoal.goal, forGoal.baseBranch, forGoal.boilerplate, forGoal.pauseAfter, 'product.name' in forGoal], ['goal', '', '', '', 'roadmap', false]);
  }));

type FormRules = {
  FORMS: Record<string, { fields: { name: string; dictate?: boolean; creates?: boolean; existing?: boolean; created?: boolean; picker?: string; hint?: string }[] }[]>;
  isAsked: (field: { existing?: boolean; created?: boolean }, repository: { creates: boolean; created: boolean }) => boolean;
  hintOf: (field: { hint?: string }, use: { fixed: boolean; known: boolean }) => string;
  problemElsewhere: (problem: { field: string; reason: string }) => string;
};
const { FORMS, isAsked, hintOf, problemElsewhere } = scriptOf<FormRules>('form-rules', 'FORMS', 'isAsked', 'hintOf', 'problemElsewhere');

test('the page asks for everything a new project needs, but not for an ID', () =>
  withDashboard({}, async ({ call }) => {
    const { values, goal: forGoal } = (await (await call('/api/defaults')).json()) as Record<'values' | 'goal', Record<string, string>>;
    assert.deepEqual(Object.keys(FORMS), ['rewrite', 'goal']);
    for (const known of [values, forGoal]) {
      const names = FORMS[known.workflow].flatMap((section) => section.fields).map((f) => f.name);
      assert.equal(names.includes('id'), false);
      // The workflow is a choice of its own, and the old application's repository is only for requests.
      assert.deepEqual(names.sort(), Object.keys(known).filter((name) => !['workflow', 'legacy.repo'].includes(name)).sort());
    }
  }));

test('only a goal can have a new repository, and then a boilerplate is asked for instead of a base branch', () => {
  const marked = (mark: 'creates' | 'existing' | 'created') => Object.entries(FORMS).flatMap(([workflow, sections]) => sections.flatMap((s) => s.fields).filter((f) => f[mark]).map((f) => [workflow, f.name]));
  assert.deepEqual(marked('creates'), [['goal', 'target.repo']]);
  assert.deepEqual(marked('existing'), [['goal', 'baseBranch']]);
  assert.deepEqual(marked('created'), [['goal', 'boilerplate']]);

  const asked = (repository: { creates: boolean; created: boolean }) => FORMS.goal[0].fields.filter((f) => isAsked(f, repository)).map((f) => f.name);
  assert.deepEqual(asked({ creates: true, created: true }), ['target.repo', 'boilerplate']);
  assert.deepEqual(asked({ creates: false, created: false }), ['target.repo', 'baseBranch']);
  // Editing a project whose repository is a new one.
  assert.deepEqual(asked({ creates: false, created: true }), ['target.repo', 'baseBranch', 'boilerplate']);
});

test('the boilerplate is optional, says what is taken over, and has its own list without a new repository', () => {
  const field = FORMS.goal.flatMap((s) => s.fields).find((f) => f.name === 'boilerplate');
  assert.ok(field);
  assert.deepEqual([field.picker, field.creates], ['boilerplates', undefined]);
  assert.match(hintOf(field, { fixed: false, known: true }), /^Optional\. .*skills, OpenSpec workflow, agent instructions and tech stack/);
  assert.match(hintOf(field, { fixed: true, known: true }), /^Fixed since the project was started/);
  // The defaults of an older process don't have the field.
  assert.match(hintOf(field, { fixed: false, known: false }), /older than this page and needs a restart/);

  const all: Offer = { ...offer('o/learn-language', 'team/rules', 'o/notes'), canCreate: true };
  assert.deepEqual(pickerView(all, '', field.creates).entries.map((r) => r.name), ['o/learn-language', 'team/rules', 'o/notes']);
  const unlisted = pickerView(all, 'someone/public-rules', field.creates);
  assert.deepEqual(unlisted.entries, []);
  assert.match(unlisted.notice, /The typed name can still be used/);
  const locked = pickerView({ state: 'locked', repositories: [] }, '', field.creates);
  assert.deepEqual(locked.entries, []);
  assert.match(locked.button, /access token/);
});

test('a factory that still demands an ID needs a restart, says the form; other problems keep their reason', () => {
  const older = problemElsewhere({ field: 'id', reason: 'must be lowercase kebab-case, like `film-search`' });
  assert.match(older, /older than this page and needs a restart/);
  assert.doesNotMatch(older, /kebab/);
  assert.equal(problemElsewhere({ field: 'legacy.repo', reason: 'is missing' }), 'legacy.repo is missing.');
});

/** The rules of dictating, as the page runs them. */
type DictationRules = {
  DICTATION: Record<string, string>;
  LONGEST_RECORDING: number;
  insertSpoken: (text: string, at: number, said: string) => { text: string; cursor: number };
  recordingTime: (ms: number) => string;
  noRecorder: (page: { secure: boolean; able: boolean; host: string }) => string;
  noMicrophone: (error: { name: string; message: string }) => string;
  notInstalled: (missing: string[]) => string;
  dictationRefused: (status: number, reason: string) => string;
};
const { DICTATION, LONGEST_RECORDING, insertSpoken, recordingTime, noRecorder, noMicrophone, notInstalled, dictationRefused } = scriptOf<DictationRules>(
  'dictation-rules', 'DICTATION', 'LONGEST_RECORDING', 'insertSpoken', 'recordingTime', 'noRecorder', 'noMicrophone', 'notInstalled', 'dictationRefused',
);

test('only the goal can be dictated', () => {
  const dictated = Object.entries(FORMS).flatMap(([workflow, sections]) => sections.flatMap((s) => s.fields).filter((f) => f.dictate).map((f) => [workflow, f.name]));
  assert.deepEqual(dictated, [['goal', 'goal']]);
});

test('what was said is inserted at the cursor, with a space only next to a word', () => {
  // `|` is the cursor, before and after.
  const cases: [string, string, string][] = [
    ['|', 'Visitors can search the films by title.', 'Visitors can search the films by title.|'],
    ['Search films.| Rate films.', 'Sort them by year.', 'Search films. Sort them by year.| Rate films.'],
    ['Search| films.', 'and rate', 'Search and rate| films.'],
    ['Search films.|', 'Rate films.', 'Search films. Rate films.|'],
    ['Search films. |', 'Rate films.', 'Search films. Rate films.|'],
    ['Search films.\n|', 'Rate films.', 'Search films.\nRate films.|'],
    ['Search films. Fast.|', 'Rate films.', 'Search films. Fast. Rate films.|'],
    ['|Rate films.', 'Search films.', 'Search films.| Rate films.'],
    ['Search |films.', 'and rate', 'Search and rate| films.'],
    ['Search films|.', 'by title', 'Search films by title|.'],
    ['Search films (all|)', 'of them', 'Search films (all of them|)'],
    ['Search films.|\nRate films.', 'Fast.', 'Search films. Fast.|\nRate films.'],
  ];
  for (const [before, said, after] of cases) {
    const { text, cursor } = insertSpoken(before.replace('|', ''), before.indexOf('|'), said);
    assert.equal(`${text.slice(0, cursor)}|${text.slice(cursor)}`, after, before);
  }
});

test('a recording shows its time and ends after 3 minutes', () => {
  assert.deepEqual([0, 5_999, 65_000, LONGEST_RECORDING].map(recordingTime), ['0:00', '0:05', '1:05', '3:00']);
  assert.match(DICTATION.longest, /ends after 3 minutes\. Press “Dictate” to continue/);
});

test('the form says why there is no microphone and what helps', () => {
  const lan = noRecorder({ secure: false, able: false, host: 'factory-box' });
  assert.match(lan, /only on `localhost` or over HTTPS/);
  assert.match(lan, /`ssh -L 4545:localhost:4545 factory-box`/);
  assert.match(lan, /`http:\/\/localhost:4545`/);
  assert.match(noRecorder({ secure: false, able: false, host: '[fd00::1]' }), /4545 fd00::1`/);
  assert.match(noRecorder({ secure: true, able: false, host: 'localhost' }), /^This browser can’t record/);
  assert.equal(noRecorder({ secure: true, able: true, host: 'localhost' }), '');

  assert.match(noMicrophone({ name: 'NotAllowedError', message: 'Permission denied' }), /doesn’t allow the microphone for this page\. Its site settings/);
  assert.equal(noMicrophone({ name: 'NotFoundError', message: 'Requested device not found' }), 'No microphone was found.');
  assert.match(noMicrophone({ name: 'NotReadableError', message: 'Could not start audio source' }), /can’t be used: Could not start audio source$/);
});

test('the form names what is missing for dictation, and why a dictation gave no text', () => {
  const missing = notInstalled(['whisper-cli', 'ggml-large-v3-turbo-q5_0.bin', 'ggml-silero-v6.2.0.bin']);
  assert.match(missing, /Missing: `whisper-cli`, `ggml-large-v3-turbo-q5_0\.bin`, `ggml-silero-v6\.2\.0\.bin`\. The README’s section “Dictation”/);
  assert.match(dictationRefused(404, 'Not found'), /older than this page and needs a restart/);
  assert.equal(dictationRefused(500, 'The transcription failed.'), 'The transcription failed.');
  assert.match(DICTATION.nothing, /^Nothing was understood/);
});

test('the settings in every form are the checkpoints and the models, without working hours or a work branch', () =>
  withDashboard(two, async ({ call }) => {
    const get = async (path: string) => (await call(path)).json() as Promise<any>;
    const { values, goal: forGoal } = await get('/api/defaults');
    const existing = await Promise.all(Object.keys(two).map(async (id) => (await get(`/api/projects/${id}/config`)).values));
    for (const form of [values, forGoal, ...existing]) {
      const settings = Object.keys(form).filter((name) => !/^(workflow|goal|baseBranch|boilerplate|(target|product|legacy|template)\..+)$/.test(name));
      assert.deepEqual(settings.sort(), ['models.author', 'models.gate', 'models.implement', 'pauseAfter']);
      const branches = Object.keys(form).filter((name) => /branch|ref$/i.test(name));
      assert.deepEqual(branches, form.workflow === 'goal' ? ['baseBranch'] : ['legacy.ref', 'template.ref']);
    }
  }));

test("a project's page gets the stages of its workflow, with their agents", () =>
  withDashboard({ 'learn-language': rewrite }, async ({ call }) => {
    const { factory } = (await (await call('/api/projects/learn-language/state')).json()) as { factory: { stages: Record<string, { id: string; agent: string; legacy: boolean }[]> } };
    assert.deepEqual(factory.stages.bootstrap, [{ id: 'scaffold', agent: 'factory-scaffold', legacy: false }, { id: 'inventory', agent: 'factory-inventory', legacy: true }]);
    assert.deepEqual(factory.stages.item.map((s) => s.id), ['requirements', 'design', 'implement', 'archive']);
    assert.deepEqual(factory.stages.item.filter((s) => s.legacy).map((s) => s.agent), ['factory-requirements']);
  }));

test("a goal's page has the stage Boilerplate before the roadmap only if its project has one", () =>
  withDashboard({ 'film-search': { ...goal, newRepository: true, boilerplate: 'team/rules' } as Project, 'film-sort': { ...goal, newRepository: true } as Project }, async ({ call }) => {
    const stages = async (id: string): Promise<string[][]> => {
      const { factory } = (await (await call(`/api/projects/${id}/state`)).json()) as { factory: { stages: { bootstrap: { id: string; agent: string }[] } } };
      return factory.stages.bootstrap.map((s) => [s.id, s.agent]);
    };
    assert.deepEqual(await stages('film-search'), [['boilerplate', 'factory-goal-boilerplate'], ['roadmap', 'factory-goal-roadmap']]);
    assert.deepEqual(await stages('film-sort'), [['roadmap', 'factory-goal-roadmap']]);
  }));

test('the floor knows how every stage of a workflow looks', () => {
  const page = readFileSync(join(import.meta.dirname, '../ui/index.html'), 'utf8');
  const looks = /^const STAGES = \{\n([^]*?)^\};/m.exec(page)?.[1] ?? '';
  const goals = goalWorkflow('film-search', 'team/rules');
  [REWRITE, goals].flatMap((w) => [...w.bootstrap, ...w.item]).forEach(({ id }) => assert.match(looks, new RegExp(`^ {2}${id}: \\{ ico: `, 'm'), id));
});
