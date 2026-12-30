import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { holdUntilStarted, pause, resume } from './checkpoints.ts';
import type { Factory, Project } from './config.ts';
import { loadFactory } from './config.ts';
import { readJournal } from './progress.ts';
import { loadProject, projectIds, projectPaths, saveProject } from './projects.ts';
import { removeProject } from './remove.ts';
import { resetPlan } from './reset.ts';
import { sessionSlots } from './slots.ts';
import { loadState, saveState } from './state.ts';
import type { Cycle } from './supervisor.ts';
import { projectLoop, supervise } from './supervisor.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const defaults = {
  models: { author: null, implement: null, gate: null },
  opencode: { archiveSessions: true },
  budget: { sessionTimeoutMinutes: 90, maxFixAttempts: 2, maxAgentRetries: 2, blockedPollMinutes: 5, errorRetryMinutes: 60 },
  ci: { timeoutMinutes: 75, pollSeconds: 30, noChecksGraceMinutes: 5 },
  gates: { rewrite: { scaffold: ['ci'], inventory: ['ci'], requirements: ['ci'], plan: ['ci'], step: ['ci'], archive: ['ci'] }, goal: { roadmap: ['ci'], plan: ['ci', 'plan'], step: ['ci', 'review'], archive: ['ci'] } },
};

const rewrite = (id: string): Project => ({
  workflow: 'rewrite',
  target: { repo: `o/${id}`, branch: 'rewrite' },
  product: { name: id, title: id, summary: 'an app' },
  legacy: { repo: `o/${id}`, ref: 'main' },
  template: { repo: 'o/template', ref: 'main' },
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

type World = {
  factory: Factory;
  /** Starts the factory with these fake cycles. A second call is a restart: call `stopAll` before. */
  start: (cycles: Record<string, Cycle>) => void;
  /** The projects in the middle of a cycle. */
  busy: Set<string>;
  stopAll: () => void;
  pass: (ms: number) => Promise<void>;
  events: (id: string) => string[];
  issues: () => string;
};

/** Projects under the real supervisor and loops, with a stopped clock and a `gh` that only records what it is asked. */
const withProjects = async (ids: string[], fn: (w: World) => Promise<void>, gh = 'echo "$@" >> "$ISSUES"; echo https://github.com/o/x/issues/1'): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-supervisor-'));
  writeFileSync(join(dir, 'factory.json'), JSON.stringify({ workDir: 'work', minFreeDiskGb: 0, ...defaults }));
  const factory = loadFactory(join(dir, 'factory.json'));
  mkdirSync(factory.projects, { recursive: true });
  ids.forEach((id) => saveProject(factory, id, rewrite(id)));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin/gh'), `#!/bin/bash\n${gh}\n`);
  chmodSync(join(dir, 'bin/gh'), 0o755);
  const issues = join(dir, 'issues');
  const env = { PATH: process.env.PATH, ISSUES: process.env.ISSUES };
  process.env.PATH = `${join(dir, 'bin')}${delimiter}${env.PATH}`;
  process.env.ISSUES = issues;
  const clock = { now: Date.parse('2026-12-29T10:00:00Z') };
  const startClock = (): void => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: clock.now });
  startClock();
  const busy = new Set<string>();
  try {
    await fn({
      factory,
      busy,
      start: (cycles) => {
        const slots = sessionSlots(2);
        void supervise(() => projectIds(factory), (id) => projectLoop(factory, id, slots, cycles[id], busy));
      },
      // Timers that are dropped never fire, so nothing of the stopped process goes on.
      stopAll: () => {
        clock.now = Date.now();
        mock.timers.reset();
        startClock();
      },
      pass: async (ms) => {
        await settle();
        for (let left = ms; left > 0; left -= SECOND) {
          mock.timers.tick(Math.min(left, SECOND));
          await settle();
        }
      },
      events: (id) => readJournal(projectPaths(factory, id), Infinity).map((e) => e.event),
      issues: () => (existsSync(issues) ? readFileSync(issues, 'utf8') : ''),
    });
  } finally {
    mock.timers.reset();
    process.env.PATH = env.PATH;
    if (env.ISSUES === undefined) delete process.env.ISSUES;
    else process.env.ISSUES = env.ISSUES;
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A cycle that counts its calls and always has more to do. */
const working = () => {
  const count = { n: 0 };
  const cycle: Cycle = async () => {
    count.n += 1;
    return 'continue';
  };
  return { count, cycle };
};

test('one project blocks, one throws, one completes, one hangs: the others continue', () =>
  withProjects(['blocks', 'completes', 'hangs', 'throws', 'works'], async ({ factory, start, pass, events, issues }) => {
    const { count, cycle } = working();
    const calls = { blocks: 0, completes: 0 };
    start({
      blocks: async (ctx) => {
        calls.blocks += 1;
        ctx.state.blocked = { pr: 0, url: 'u', reason: 'stuck', since: new Date().toISOString() };
        return 'blocked';
      },
      completes: async () => {
        calls.completes += 1;
        return 'done';
      },
      hangs: () => new Promise(() => {}),
      throws: async () => {
        throw new Error('network');
      },
      works: cycle,
    });
    await pass(10 * SECOND);
    const early = count.n;
    assert.ok(early > 5, String(early));
    await pass(11 * MINUTE);
    assert.ok(count.n > early + 100, String(count.n));

    assert.equal(calls.blocks, 1, 'the block has not expired');
    // Journaled once, though it is looked at again and again.
    assert.ok(calls.completes >= 3);
    assert.deepEqual(events('completes'), ['run-finished']);
    // Too many errors block that project alone, in its own repository.
    assert.deepEqual(events('throws'), ['cycle-error', 'cycle-error', 'cycle-error', 'blocked']);
    assert.match(issues(), /^issue create --repo o\/throws [^]*--project throws/);
    assert.equal(issues().match(/issue create/g)?.length, 1);
    assert.deepEqual(events('works'), []);
    assert.deepEqual(['hangs', 'works'].map((id) => loadState(projectPaths(factory, id).state)), [{ fixAttempts: {}, blocked: null }, { fixAttempts: { errors: 0 }, blocked: null }]);
  }));

test('a restart keeps a paused project paused, and the others go on', () =>
  withProjects(['a', 'b', 'c'], async ({ factory, start, stopAll, pass, events }) => {
    const paths = projectPaths(factory, 'c');
    pause(paths, 'wait');
    const run = () => {
      const all = { a: working(), b: working(), c: working() };
      start({ a: all.a.cycle, b: all.b.cycle, c: all.c.cycle });
      return () => Object.values(all).map(({ count }) => count.n > 0);
    };
    const first = run();
    await pass(30 * SECOND);
    assert.deepEqual(first(), [true, true, false]);

    stopAll();
    const second = run();
    await pass(30 * SECOND);
    assert.deepEqual(second(), [true, true, false]);
    assert.deepEqual(events('c'), ['pause-requested', 'held']);

    resume({} as never, paths);
    await pass(11 * SECOND);
    assert.deepEqual(second(), [true, true, true]);
  }));

test('projects can be added and removed while the factory runs, also when there were none', () =>
  withProjects([], async ({ factory, start, pass }) => {
    const { count, cycle } = working();
    start({ late: cycle });
    await pass(MINUTE);
    saveProject(factory, 'late', rewrite('late'));
    await pass(11 * SECOND);
    assert.ok(count.n > 0);

    rmSync(projectPaths(factory, 'late').work, { recursive: true });
    await pass(2 * SECOND);
    const last = count.n;
    await pass(5 * MINUTE);
    assert.equal(count.n, last);
    assert.equal(existsSync(projectPaths(factory, 'late').work), false);

    saveProject(factory, 'late', rewrite('late'));
    await pass(11 * SECOND);
    assert.ok(count.n > last);
  }));

test('a project can be removed only between its cycles; then its loop ends, and one added with its ID begins anew', () =>
  withProjects(['a', 'b'], async ({ factory, start, busy, pass, events }) => {
    const { count, cycle } = working();
    const release: (() => void)[] = [];
    const begun = { n: 0, prepared: [] as boolean[] };
    start({
      a: async (ctx) => {
        begun.n += 1;
        begun.prepared.push(ctx.prepared);
        ctx.prepared = true;
        await new Promise<void>((resolve) => release.push(resolve));
        return 'continue';
      },
      b: cycle,
    });
    await pass(SECOND);
    const paths = projectPaths(factory, 'a');
    pause(paths);
    // The pause waits for the running cycle, and so does the removal.
    await pass(MINUTE);
    const refused = await removeProject(factory, 'a', 'a', busy.has('a'));
    assert.match('refused' in refused ? refused.refused : '', /Pause it first/);
    release.forEach((r) => r());
    await pass(SECOND);
    assert.deepEqual([busy.has('a'), events('a')], [false, ['pause-requested', 'held']]);

    const removal = await removeProject(factory, 'a', 'a', busy.has('a'));
    assert.ok('archive' in removal);
    const others = count.n;
    await pass(5 * MINUTE);
    assert.equal(begun.n, 1);
    assert.equal(existsSync(paths.work), false);
    assert.ok(count.n > others);

    saveProject(factory, 'a', rewrite('a'));
    await pass(11 * SECOND);
    assert.deepEqual([begun.n, begun.prepared], [2, [false, false]]);
  }));

test('a completed project continues when items are added, is done again after a pause, and can start over', () =>
  withProjects(['a'], async ({ factory, start, pass, events }) => {
    const items = { left: 0 };
    start({ a: async () => (items.left-- > 0 ? 'continue' : 'done') });
    await pass(MINUTE);
    const paths = projectPaths(factory, 'a');
    writeFileSync(factory.lock, String(process.pid));
    assert.equal(resetPlan({ target: { repo: 'o/a', branch: 'rewrite' } } as never, paths).blocker, null);
    items.left = 2;
    await pass(5 * MINUTE);
    assert.ok(items.left < 0);

    pause(paths);
    await pass(5 * MINUTE);
    resume({} as never, paths);
    await pass(11 * SECOND);
    assert.deepEqual(events('a'), ['run-finished', 'pause-requested', 'held', 'resumed', 'run-finished']);
  }));

test('an edited project.json counts from the next cycle; an unusable one stops only its project, and is reported once', () =>
  withProjects(['a', 'b'], async ({ factory, start, pass, events }) => {
    const seen: [string | null, boolean][] = [];
    const { count, cycle } = working();
    start({
      a: async (ctx) => {
        seen.push([ctx.config.models.implement, ctx.prepared]);
        ctx.prepared = true;
        return 'continue';
      },
      b: cycle,
    });
    await pass(3 * SECOND);
    assert.deepEqual([seen[0], seen.at(-1)], [[null, false], [null, true]]);
    const project = rewrite('a');
    saveProject(factory, 'a', { ...project, models: { implement: 'x/new' } });
    const before = seen.length;
    await pass(3 * SECOND);
    // The clones are brought up to date again, as after a restart.
    assert.deepEqual([seen[before], seen.at(-1)], [['x/new', false], ['x/new', true]]);

    const file = join(projectPaths(factory, 'a').work, 'project.json');
    writeFileSync(file, '{"workflow":"rewrite"}');
    await pass(3 * SECOND);
    const [stopped, others] = [seen.length, count.n];
    await pass(5 * MINUTE);
    assert.equal(seen.length, stopped);
    assert.ok(count.n > others);
    assert.deepEqual(events('a'), ['paused']);
    saveProject(factory, 'a', project);
    await pass(MINUTE);
    assert.ok(seen.length > stopped);
  }));

test('a goal project gets cycles like a rewrite', () =>
  withProjects(['a'], async ({ factory, start, pass }) => {
    const [a, goal] = [working(), working()];
    saveProject(factory, 'goal', { workflow: 'goal', target: { repo: 'o/goal', branch: 'factory/goal' }, goal: 'g', baseBranch: 'main' });
    start({ a: a.cycle, goal: goal.cycle });
    await pass(MINUTE);
    assert.ok(a.count.n > 0 && goal.count.n > 0);
  }));

test("one project's unreadable files don't stop the others", () =>
  withProjects(['a', 'b'], async ({ factory, start, pass }) => {
    const { count, cycle } = working();
    writeFileSync(projectPaths(factory, 'a').costs, '{"at":');
    writeFileSync(projectPaths(factory, 'a').state, '{');
    start({ a: async () => assert.fail('its state is unknown'), b: cycle });
    await pass(2 * MINUTE);
    assert.ok(count.n > 50, String(count.n));
  }));

test('when not even the issue can be opened, the project waits and tries again', () =>
  withProjects(['a'], async ({ start, pass, events }) => {
    const offline = { yes: true, after: 0 };
    start({
      a: async () => {
        if (offline.yes) throw new Error('network');
        offline.after += 1;
        return 'continue';
      },
    });
    await pass(MINUTE);
    // Three errors, and the failed issue.
    assert.deepEqual(events('a'), Array(4).fill('cycle-error'));
    offline.yes = false;
    await pass(5 * MINUTE);
    assert.ok(offline.after > 0);
  }, 'exit 1'));

test('a pause while a session waits for its turn takes effect before that session, and gives back the fix attempt', () =>
  withProjects(['a', 'b'], async ({ factory, start, pass, events }) => {
    const { state } = projectPaths(factory, 'b');
    saveState(state, { fixAttempts: { 7: 1 }, blocked: null });
    const ran: string[] = [];
    const release: (() => void)[] = [];
    // Two sessions of `a` use up both slots.
    const session = (ctx: Parameters<Cycle>[0], name: string, work: () => Promise<void>) =>
      ctx.slots(async () => { ran.push(name); await work(); }, { queued: () => ran.push(`${name} queued`), paused: () => {}, started: () => {} });
    const busy = () => new Promise<void>((resolve) => release.push(resolve));
    start({
      a: async (ctx) => {
        await Promise.all([session(ctx, 'a1', busy), session(ctx, 'a2', busy)]);
        return new Promise(() => {});
      },
      b: async (ctx) => {
        ctx.state.fixAttempts[7] = (ctx.state.fixAttempts[7] ?? 0) + 1;
        await session(ctx, 'b', async () => {});
        return 'done';
      },
    });
    await pass(SECOND);
    assert.deepEqual(ran, ['a1', 'a2', 'b queued']);
    pause(projectPaths(factory, 'b'));
    release.forEach((r) => r());
    await pass(MINUTE);
    assert.deepEqual(ran, ['a1', 'a2', 'b queued']);
    assert.deepEqual(events('b'), ['pause-requested', 'held']);
    assert.equal(loadState(state).fixAttempts[7], 1);

    resume({} as never, projectPaths(factory, 'b'));
    await pass(11 * SECOND);
    assert.equal(ran.at(-1), 'b');
    assert.equal(loadState(state).fixAttempts[7], 2);
  }));

test('console output names the project', () =>
  withProjects(['a'], async ({ factory }) => {
    const lines: string[] = [];
    const log = mock.method(console, 'log', (line: string) => lines.push(line));
    try {
      pause(projectPaths(factory, 'a'), 'x');
    } finally {
      log.mock.restore();
    }
    assert.deepEqual(lines, ['[a] pause-requested {"reason":"x"}']);
  }));

test('a new project does nothing until it is started', () =>
  withProjects([], async ({ factory, start, pass, events }) => {
    const { count, cycle } = working();
    start({ added: cycle });
    await pass(MINUTE);
    const paths = projectPaths(factory, 'added');
    mkdirSync(paths.work, { recursive: true });
    holdUntilStarted(paths);
    saveProject(factory, 'added', rewrite('added'));
    await pass(5 * MINUTE);
    assert.deepEqual([count.n, events('added')], [0, ['held']]);
    resume(loadProject(factory, 'added').config, paths);
    await pass(20 * SECOND);
    assert.ok(count.n > 0);
  }));

test('a project with a schedule of an earlier version works at any time', () =>
  withProjects(['mornings', 'afternoons'], async ({ factory, start, pass, events }) => {
    // Whatever the time zone, it is outside one of the two.
    const schedules = { mornings: { windowStart: '00:00', windowEnd: '12:00' }, afternoons: { windowStart: '12:00', windowEnd: '00:00' } };
    Object.entries(schedules).forEach(([id, schedule]) => writeFileSync(join(factory.projects, id, 'project.json'), JSON.stringify({ ...rewrite(id), schedule })));
    const [mornings, afternoons] = [working(), working()];
    start({ mornings: mornings.cycle, afternoons: afternoons.cycle });
    await pass(10 * SECOND);
    assert.ok(mornings.count.n > 5, String(mornings.count.n));
    assert.ok(afternoons.count.n > 5, String(afternoons.count.n));
    assert.deepEqual([events('mornings'), events('afternoons')], [[], []]);
  }));

test('a changed project counts from its next cycle, also while it waits to look for new items', () =>
  withProjects(['a'], async ({ factory, start, pass }) => {
    const models: (string | null)[] = [];
    const cycle: Cycle = async ({ config }) => {
      models.push(config.models.implement);
      // The session that runs now keeps its model.
      if (models.length === 1) saveProject(factory, 'a', { ...rewrite('a'), models: { implement: 'x/new' } });
      return models.length < 2 ? 'continue' : 'done';
    };
    start({ a: cycle });
    // Done, it looks again after 5 minutes.
    await pass(MINUTE);
    assert.deepEqual(models, [null, 'x/new']);
    saveProject(factory, 'a', rewrite('a'));
    await pass(20 * SECOND);
    assert.deepEqual(models, [null, 'x/new', null]);
  }));
