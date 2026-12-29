import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { bottlenecksOf } from './bottlenecks.ts';
import { loadFactory } from './config.ts';
import { readLedger } from './costs.ts';
import type { AgentRun } from './opencode.ts';
import { runAgent } from './opencode.ts';
import { quotaPause } from './quota.ts';
import type { Pause, Slots } from './slots.ts';
import { pausingSlots, sessionSlots } from './slots.ts';

/** Lets everything that can continue do so. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Starts named sessions that run until they are told to end, and records what happens. */
const recorder = (slots: Slots) => {
  const events: string[] = [];
  const running = new Map<string, { end: () => void; fail: (e: Error) => void }>();
  const ask = (name: string): Promise<string> =>
    slots(
      () => {
        events.push(`run ${name}`);
        return new Promise((resolve, reject) => running.set(name, { end: () => resolve(name), fail: reject }));
      },
      { queued: () => events.push(`queued ${name}`), paused: ({ reason }) => events.push(`paused ${name}: ${reason}`), started: () => events.push(`started ${name}`) },
    );
  return { events, ask, end: (name: string) => running.get(name)?.end(), fail: (name: string) => running.get(name)?.fail(new Error(name)) };
};

test('sessions over the limit wait and start in the order they asked', async () => {
  const { events, ask, end } = recorder(sessionSlots(2));
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(ask);
  await settle();
  // Those that don't wait aren't reported.
  assert.deepEqual(events.splice(0), ['run a', 'run b', 'queued c', 'queued d']);

  end('b');
  // Asked while the slot changes hands: it doesn't get ahead of the queue.
  const e = ask('e');
  assert.equal(await b, 'b');
  await settle();
  assert.deepEqual(events.splice(0), ['queued e', 'started c', 'run c']);

  end('a');
  end('c');
  await Promise.all([a, c]);
  await settle();
  assert.deepEqual(events.splice(0), ['started d', 'run d', 'started e', 'run e']);

  end('d');
  end('e');
  await Promise.all([d, e]);
  const f = ask('f');
  await settle();
  assert.deepEqual(events, ['run f']);
  end('f');
  await f;
});

test('a session that fails gives its slot to the next one', async () => {
  const slots = sessionSlots(1);
  const { events, ask, end, fail } = recorder(slots);
  const [a, b] = ['a', 'b'].map(ask);
  await settle();
  fail('a');
  await assert.rejects(a, /a/);
  await settle();
  assert.deepEqual(events, ['run a', 'queued b', 'started b', 'run b']);
  // Neither does an error in reporting the turn keep the slot.
  const c = slots(async () => 'c', { queued: () => {}, paused: () => {}, started: () => { throw new Error('disk full'); } });
  const d = ask('d');
  end('b');
  await b;
  await assert.rejects(c, /disk full/);
  await settle();
  assert.equal(events.at(-1), 'run d');
  end('d');
  await d;
});

test('a session whose turn comes during a pause waits without a slot, and asks again', async () => {
  let pause: Pause | null = null;
  const shared = sessionSlots(1);
  const { events, ask, end } = recorder(pausingSlots(shared, () => pause));
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const [a, b] = ['a', 'b'].map(ask);
    await settle();
    // The limit is reached by the running session, which finishes, while the other one is queued.
    pause = { ms: 1000, reason: 'quota' };
    end('a');
    await a;
    await settle();
    assert.deepEqual(events.splice(0), ['run a', 'queued b', 'paused b: quota']);
    assert.equal(await shared(async () => 'free', { queued: () => assert.fail('the pause holds the slot'), paused: () => {}, started: () => {} }), 'free');

    mock.timers.tick(1000);
    await settle();
    assert.deepEqual(events.splice(0), ['paused b: quota']);

    pause = null;
    mock.timers.tick(1000);
    await settle();
    assert.deepEqual(events, ['started b', 'run b']);
    end('b');
    assert.equal(await b, 'b');
  } finally {
    mock.timers.reset();
  }
});

test('the limit comes from factory.json, 2 by default, and must be at least 1', () => {
  const load = (settings: object) => {
    const file = join(mkdtempSync(join(tmpdir(), 'factory-slots-')), 'factory.json');
    writeFileSync(file, JSON.stringify({ workDir: 'work', ...settings }));
    return loadFactory(file);
  };
  assert.equal(load({}).maxParallelSessions, 2);
  assert.equal(load({ maxParallelSessions: 1 }).maxParallelSessions, 1);
  assert.equal('maxParallelSessions' in load({ maxParallelSessions: 1 }).defaults, false);
  [0, -1, 1.5, '2', null].forEach((maxParallelSessions) => assert.throws(() => load({ maxParallelSessions }), /maxParallelSessions .* at least 1/));
});

/** Runs `fn` with an `opencode` that runs the script of the project it is started in. */
const withFakeOpencode = async (fn: (project: (name: string, script: string, over?: Partial<AgentRun>) => { spec: AgentRun; dir: string; events: () => string[] }) => Promise<void>): Promise<void> => {
  const root = mkdtempSync(join(tmpdir(), 'factory-agents-'));
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin/opencode'), '#!/bin/bash\nsource ./session.sh\n');
  chmodSync(join(root, 'bin/opencode'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${join(root, 'bin')}${delimiter}${path}`;
  const slots = sessionSlots(1);
  try {
    await fn((name, script, over = {}) => {
      const dir = join(root, name);
      mkdirSync(dir);
      writeFileSync(join(dir, 'session.sh'), script);
      const journal = join(dir, 'journal.jsonl');
      return {
        dir,
        events: () => (existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n').map((l) => (JSON.parse(l) as { event: string }).event) : []),
        spec: {
          agent: `factory-${name}`, prompt: 'p', cwd: dir, title: name, model: null, timeoutMinutes: 5, retries: 0, archive: false,
          logs: join(dir, 'logs'), state: join(dir, 'state.json'), slots,
          meta: { stage: 'implement:1.1', item: 'F01', pr: null }, costs: { ledger: join(dir, 'costs.jsonl'), quota: join(root, 'quota.json'), pricing: {}, chainGapMinutes: 90 },
          ...over,
        },
      };
    });
  } finally {
    process.env.PATH = path;
  }
};

/** Not by timer, because a test may have stopped the clock. */
const until = async (what: () => boolean): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!what()) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await settle();
  }
};

test('a session that times out gives its slot to the next one', () =>
  withFakeOpencode(async (project) => {
    const slow = project('slow', 'exec sleep 60\n', { timeoutMinutes: 0.2 / 60, retries: 2 });
    const next = project('next', 'exit 0\n');
    const [timedOut, done] = await Promise.allSettled([runAgent(slow.spec), runAgent(next.spec)]);
    assert.match(String(timedOut.status === 'rejected' && timedOut.reason), /timed out/);
    assert.equal(done.status, 'fulfilled');
    assert.deepEqual([slow.events(), next.events()], [[], ['session-queued', 'session-started']]);
  }));

test('the wait before a retry holds no slot, and the retry queues again', () =>
  withFakeOpencode(async (project) => {
    const flaky = project('flaky', 'if [ -e failed ]; then exit 0; fi\ntouch failed\nexit 1\n', { retries: 1 });
    const other = project('other', 'touch running\nwhile [ ! -e finish ]; do sleep 0.02; done\n');
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const first = runAgent(flaky.spec);
      const second = runAgent(other.spec);
      // The clock stands still, so the flaky one is still waiting for its retry.
      await until(() => existsSync(join(other.dir, 'running')));
      assert.deepEqual([flaky.events(), other.events()], [[], ['session-queued', 'session-started']]);
      mock.timers.tick(60_000);
      await until(() => flaky.events().length > 0);
      assert.deepEqual(flaky.events(), ['session-queued']);
      writeFileSync(join(other.dir, 'finish'), '');
      await Promise.all([first, second]);
      assert.deepEqual(flaky.events(), ['session-queued', 'session-started']);
    } finally {
      mock.timers.reset();
    }
  }));

/** An `opencode` whose session of each project sends the readings in its readings.json, and whose API returns them. */
const METERED = `if [ "$1" = run ]; then
  echo "{\\"sessionID\\":\\"ses_$(basename "$PWD")\\"}"
  exit 0
fi
case "$3" in
  /api/model*) echo '{"data":[]}' ;;
  *parentID=*) echo '{"data":[]}' ;;
  */message*) cat readings.json ;;
  *) echo "{\\"data\\":{\\"id\\":\\"ses_$(basename "$PWD")\\"}}" ;;
esac
`;

test('a weekly limit that one project reaches pauses the next session of another, and their rise is charged once', () =>
  withFakeOpencode(async (project) => {
    const now = Date.now();
    const resetsAt = Math.ceil(now / 1000) + 3600;
    const readings = (dir: string, ...values: [number, number][]) =>
      writeFileSync(join(dir, 'readings.json'), JSON.stringify({
        data: values.map(([minute, utilization]) => ({ type: 'assistant', time: { completed: now + minute * 60_000 }, native: { rateLimit: { unifiedWindows: { seven_day: { utilization, resetsAt } } } } })),
      }));
    const a = project('a', METERED);
    const b = project('b', METERED);
    readings(a.dir, [0, 0.86], [20, 0.9]);
    readings(b.dir, [10, 0.88], [15, 0.89]);
    const entries = () => [a, b].flatMap(({ spec }) => readLedger(spec.costs.ledger));
    const latest = () => entries().flatMap((e) => e.quota?.last ?? []).sort((x, y) => y.at - x.at).slice(0, 1);
    const slots = pausingSlots(a.spec.slots, () => quotaPause(latest(), { seven_day: 0.9 }));

    mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
    try {
      const first = runAgent({ ...a.spec, slots });
      const second = runAgent({ ...b.spec, slots });
      await first;
      const deadline = performance.now() + 10_000;
      while (!b.events().includes('paused')) {
        assert.ok(performance.now() < deadline, 'the other project never paused');
        await settle();
      }
      assert.deepEqual(b.events(), ['session-queued', 'paused']);
      assert.equal(readLedger(b.spec.costs.ledger).length, 0);
      await settle();
      mock.timers.tick(3600_000 + 61_000);
      await second;
    } finally {
      mock.timers.reset();
    }
    assert.deepEqual(b.events(), ['session-queued', 'paused', 'session-started']);
    assert.equal(entries().reduce((sum, e) => sum + (e.quota?.used.seven_day ?? 0), 0).toFixed(2), '0.04');
  }));

test('a quota pause within an item does not count as working time', () => {
  const at = (minute: number) => new Date(minute * 60_000).toISOString();
  const b = bottlenecksOf(
    [
      { at: at(0), event: 'implement', item: 'F01', task: '1.1' },
      { at: at(0), event: 'paused', reason: 'subscription quota' },
      { at: at(300), event: 'session-started', agent: 'factory-implement' },
      { at: at(320), event: 'merged', pr: 1, title: 'f01-x - 1.1 - Y' },
    ],
    [{ start: 0, last: 400 * 60_000 }],
  );
  assert.deepEqual(b?.rows.map((r) => [r.activity, r.ms / 60_000, r.runs]), [['implement', 20, 1]]);
});
