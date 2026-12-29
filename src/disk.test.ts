import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadFactory } from './config.ts';
import { diskPauseOf, waitForDisk } from './disk.ts';
import type { Pause } from './slots.ts';
import { pausingSlots, sessionSlots } from './slots.ts';

const GB = 1e9;
const MINUTE = 60_000;
const factory = { root: '/factory/work', minFreeDiskGb: 10 };

const settle = () => new Promise((resolve) => setImmediate(resolve));

const withClock = async (fn: (minute: () => Promise<void>) => Promise<void>): Promise<void> => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await fn(async () => {
      mock.timers.tick(MINUTE);
      await settle();
    });
  } finally {
    mock.timers.reset();
  }
};

/** A session that asks for a slot, and what is reported about it. */
const ask = (pauseNow: () => Pause | null, slots = sessionSlots(1)) => {
  const events: string[] = [];
  const done = pausingSlots(slots, pauseNow)(async () => void events.push('run'), {
    queued: () => events.push('queued'),
    paused: ({ reason }) => events.push(reason.split(':')[0]),
    started: () => events.push('started'),
  });
  return { events, done };
};

test('too little free space on the file system of the work directory is a reason to wait', () => {
  const asked: string[] = [];
  const pause = (bytes: number) => diskPauseOf(factory, (dir) => { asked.push(dir); return bytes; });
  assert.equal(pause(10 * GB), null);
  assert.deepEqual(pause(6 * GB), { ms: MINUTE, openEnded: true, reason: 'low disk space: 6.0 GB free, at least 10 GB needed (minFreeDiskGb)' });
  // Never rounded up to the minimum.
  assert.match(String(pause(10 * GB - 1)?.reason), /: 9\.9 GB free/);
  assert.deepEqual([...new Set(asked)], ['/factory/work']);
  // The real free space.
  assert.equal(diskPauseOf({ root: tmpdir(), minFreeDiskGb: 0 }), null);
  assert.match(String(diskPauseOf({ root: tmpdir(), minFreeDiskGb: 1e9 })?.reason), /low disk space/);
});

test('a session waits without a slot while space is low, is reported once, and starts by itself', () =>
  withClock(async (minute) => {
    let free = 6 * GB;
    const slots = sessionSlots(1);
    const { events, done } = ask(() => diskPauseOf(factory, () => free), slots);
    await settle();
    await minute();
    await minute();
    assert.deepEqual(events, ['low disk space']);
    let ran = false;
    await slots(async () => { ran = true; }, { queued: () => assert.fail('the wait holds the slot'), paused: () => {}, started: () => {} });
    assert.equal(ran, true);

    free = 12 * GB;
    await minute();
    await done;
    assert.deepEqual(events, ['low disk space', 'started', 'run']);
  }));

test('a wait whose reason changes is reported again', () =>
  withClock(async (minute) => {
    const low = diskPauseOf(factory, () => 0);
    let pause: Pause | null = low;
    const { events, done } = ask(() => pause);
    await settle();
    pause = { ms: MINUTE, reason: 'quota: week' };
    await minute();
    assert.deepEqual(events, ['low disk space', 'quota']);
    pause = low;
    await minute();
    assert.deepEqual(events, ['low disk space', 'quota', 'low disk space']);
    pause = null;
    await minute();
    await done;
    assert.deepEqual(events.slice(3), ['started', 'run']);
  }));

test('cloning waits for space, and goes on at once when there is enough', () =>
  withClock(async (minute) => {
    let free = 12 * GB;
    const reasons: string[] = [];
    const wait = () => waitForDisk(factory, ({ reason }) => reasons.push(reason), () => free);
    await wait();
    assert.deepEqual(reasons, []);

    free = 6 * GB;
    let ready = false;
    const waiting = wait().then(() => { ready = true; });
    await settle();
    await minute();
    assert.deepEqual([ready, reasons.length], [false, 1]);
    free = 10 * GB;
    await minute();
    await waiting;
    assert.equal(ready, true);
  }));

test('the minimum comes from factory.json, 10 GB by default, for all projects', () => {
  const load = (settings: object) => {
    const file = join(mkdtempSync(join(tmpdir(), 'factory-disk-')), 'factory.json');
    writeFileSync(file, JSON.stringify({ workDir: 'work', ...settings }));
    return loadFactory(file);
  };
  assert.equal(load({}).minFreeDiskGb, 10);
  assert.equal(load({ minFreeDiskGb: 0 }).minFreeDiskGb, 0);
  assert.equal('minFreeDiskGb' in load({ minFreeDiskGb: 5 }).defaults, false);
  [-1, '10', null].forEach((minFreeDiskGb) => assert.throws(() => load({ minFreeDiskGb }), /minFreeDiskGb .* at least 0/));
});
