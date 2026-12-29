import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCheckpoints } from './checkpoints.ts';
import type { Project } from './config.ts';
import { loadFactory } from './config.ts';
import type { CostEntry } from './costs.ts';
import type { Overview, ProjectSummary } from './overview.ts';
import { readJournal } from './progress.ts';
import { journalPause } from './state.ts';
import { projectPaths, saveProject } from './projects.ts';
import { accessToken } from './token.ts';
import { uiServer } from './ui.ts';

const defaults = {
  models: { author: null, implement: null, gate: null },
  opencode: { archiveSessions: true },
  budget: { sessionTimeoutMinutes: 90, maxFixAttempts: 3, maxAgentRetries: 2, blockedPollMinutes: 5, errorRetryMinutes: 60 },
  schedule: null,
  ci: { timeoutMinutes: 75, pollSeconds: 30, noChecksGraceMinutes: 5 },
  gates: { scaffold: ['ci'], inventory: ['ci'], requirements: ['ci'], plan: ['ci'], step: ['ci', 'review'], archive: ['ci'] },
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
  const server = uiServer(factory, token, works);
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

test('an edited project.json shows without a restart', () =>
  withDashboard(two, async ({ factory, call }) => {
    const branch = async () => ((await (await call('/api/projects/film-search/state')).json()) as { factory: { branch: string } }).factory.branch;
    assert.equal(await branch(), 'factory/film-search');
    saveProject(factory, 'film-search', { ...goal, target: { ...goal.target, branch: 'other' } });
    assert.equal(await branch(), 'other');
  }));
