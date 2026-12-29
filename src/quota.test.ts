import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadFactory } from './config.ts';
import { quotaPauseOf } from './costs.ts';
import { loadProject, projectPaths, saveProject } from './projects.ts';
import type { Charged, QuotaSnapshot } from './quota.ts';
import { chargeQuota, chargeSharedQuota, quotaPause } from './quota.ts';

const MINUTE = 60_000;
const GAP = 90 * MINUTE;

/** A weekly reading, `at` in minutes. */
const reading = (at: number, utilization: number, resetsAt = 1000, window = 'seven_day'): QuotaSnapshot => ({ window, at: at * MINUTE, utilization, resetsAt });

/** Charges sessions in the order they finish. Returns what each was charged of the weekly window, in percent. */
const charge = (...sessions: QuotaSnapshot[][]): number[] =>
  sessions.reduce<{ used: number[]; charged: Charged }>(
    ({ used, charged }, own) => {
      const after = chargeQuota(own, charged, GAP);
      return { used: [...used, Math.round((after.use?.used.seven_day ?? 0) * 100)], charged: after.charged };
    },
    { used: [], charged: {} },
  ).used;

test('sums the rises of one session, from zero in a window that begins while it runs', () => {
  assert.deepEqual(charge([reading(1, 0.1), reading(2, 0.12), reading(3, 0.12), reading(4, 0.15)]), [5]);
  assert.deepEqual(charge([reading(1, 0.9), reading(2, 0.95), reading(3, 0.03, 2000)]), [8]);
  assert.deepEqual(charge([reading(1, 0.4)]), [0]);
  assert.equal(chargeQuota([], {}, GAP).use, null);
});

test('sessions one after another continue from the last reading, so small ones add up', () => {
  assert.deepEqual(charge([reading(0, 0.1)], [reading(10, 0.11)], [reading(20, 0.11)], [reading(30, 0.12), reading(40, 0.13)]), [0, 1, 0, 2]);
  // The window was reset in between: everything in the new one is the factory's.
  assert.deepEqual(charge([reading(0, 0.95)], [reading(10, 0.02, 2000), reading(20, 0.03, 2000)]), [0, 3]);
});

test('overlapping sessions share a rise from 40% to 44%, whichever finishes first', () => {
  const before = [reading(0, 0.4)];
  const a = [reading(10, 0.4), reading(20, 0.41), reading(50, 0.44)];
  const b = [reading(15, 0.4), reading(30, 0.42), reading(40, 0.43)];
  assert.deepEqual(charge(before, b, a), [0, 3, 1]);
  assert.deepEqual(charge(before, a, b), [0, 4, 0]);
});

test('overlapping sessions after a long gap: nothing of the longer one is lost, and nothing before it is charged', () => {
  const before = [reading(0, 0.1), reading(10, 0.12)];
  const long = [reading(500, 0.4), reading(580, 0.44)];
  const short = [reading(530, 0.42), reading(540, 0.43)];
  assert.deepEqual(charge(before, short, long), [2, 1, 3]);
  assert.deepEqual(charge(before, long, short), [2, 4, 0]);
  // The same without any earlier session.
  assert.deepEqual(charge(short, long), [1, 3]);
});

test('a third session continues from overlapping ones', () => {
  const a = [reading(0, 0.4), reading(50, 0.44)];
  const b = [reading(10, 0.41), reading(60, 0.45)];
  assert.deepEqual(charge(a, b, [reading(70, 0.46)]), [4, 1, 1]);
});

test('a window reset while sessions overlap is counted once on both sides of it', () => {
  // 90% to 95%, then a new window up to 4%: 9% in total.
  const a = [reading(0, 0.9), reading(20, 0.95), reading(30, 0.01, 2000), reading(50, 0.04, 2000)];
  const b = [reading(10, 0.92), reading(20, 0.95), reading(40, 0.03, 2000)];
  assert.deepEqual(charge(b, a), [6, 3]);
  assert.deepEqual(charge(a, b), [9, 0]);
});

test('after a long gap, what you used in between is not charged', () => {
  const first = chargeQuota([reading(0, 0.1), reading(10, 0.11)], {}, GAP);
  const chained = chargeQuota([reading(100, 0.12)], first.charged, GAP);
  assert.deepEqual([chained.use?.used.seven_day.toFixed(2), chained.use?.chained], ['0.01', true]);
  const late = chargeQuota([reading(101, 0.3), reading(110, 0.32)], first.charged, GAP);
  assert.deepEqual([late.use?.used.seven_day.toFixed(2), late.use?.chained], ['0.02', false]);
});

test('windows are charged separately, and one without new readings is kept', () => {
  const five = (at: number, utilization: number, resetsAt = 500) => reading(at, utilization, resetsAt, 'five_hour');
  const first = chargeQuota([five(0, 0.5), reading(0, 0.4), five(10, 0.7), reading(10, 0.41)], {}, GAP);
  assert.deepEqual(Object.entries(first.use?.used ?? {}).map(([w, u]) => [w, u.toFixed(2)]), [['five_hour', '0.20'], ['seven_day', '0.01']]);
  const second = chargeQuota([five(20, 0.1, 800)], first.charged, GAP);
  assert.equal(second.use?.used.five_hour.toFixed(2), '0.10');
  assert.deepEqual(second.charged.seven_day, first.charged.seven_day);
});

test('the charged rises are kept in the shared file, without those too old to matter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-quota-'));
  const file = join(dir, 'quota.json');
  assert.equal(chargeSharedQuota(file, [], GAP), null);
  assert.equal(existsSync(file), false);
  assert.equal(chargeSharedQuota(file, [reading(0, 0.4), reading(10, 0.43)], GAP)?.used.seven_day.toFixed(2), '0.03');
  assert.equal(chargeSharedQuota(file, [reading(5, 0.41), reading(20, 0.44)], GAP)?.used.seven_day.toFixed(2), '0.01');
  assert.deepEqual(readdirSync(dir), ['quota.json']);
  const old = chargeQuota([reading(0, 0.1)], {}, GAP).charged;
  assert.deepEqual(chargeQuota([reading(3 * 24 * 60, 0.5)], old, GAP).charged.seven_day.map((r) => r.to), [0.5]);
});

test('pauses at a limit until the last exhausted window has reset', () => {
  const now = 1_000_000;
  const at = (window: string, utilization: number, resetsInMinutes: number): QuotaSnapshot => ({ window, at: 0, utilization, resetsAt: (now + resetsInMinutes * MINUTE) / 1000 });
  const limits = { five_hour: 0.95, seven_day: 0.9 };
  assert.equal(quotaPause([at('five_hour', 0.94, 10), at('seven_day', 0.89, 600)], limits, now), null);
  assert.deepEqual(quotaPause([at('five_hour', 0.2, 10), at('seven_day', 0.9, 600)], limits, now), { ms: 601 * MINUTE, reason: 'subscription quota: week at 90%' });
  assert.deepEqual(quotaPause([at('five_hour', 0.95, 10), at('seven_day', 0.91, 600)], limits, now), { ms: 601 * MINUTE, reason: 'subscription quota: 5h at 95%, week at 91%' });
  // A window that has reset since, and one without a limit.
  assert.equal(quotaPause([at('seven_day', 0.99, -1), at('seven_day_opus', 1, 600)], limits, now), null);
});

test('the newest reading of any project pauses all of them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-quota-'));
  const file = join(dir, 'factory.json');
  writeFileSync(file, JSON.stringify({ workDir: 'work', gates: {}, budget: { pauseAtQuota: { seven_day: 0.9 } } }));
  const factory = loadFactory(file);
  const ids = ['a', 'b'];
  ids.forEach((id) => saveProject(factory, id, { workflow: 'goal', goal: 'g', baseBranch: 'main', target: { repo: `o/${id}`, branch: `factory/${id}` } }));
  const resetsAt = Math.ceil(Date.now() / 1000) + 3600;
  const measured = (id: string, at: number, utilization: number) =>
    writeFileSync(projectPaths(factory, id).costs, `${JSON.stringify({ quota: { used: {}, chained: true, last: [reading(at, utilization, resetsAt)] } })}\n`);
  const reasons = () => ids.map((id) => quotaPauseOf(factory, loadProject(factory, id).config)?.reason ?? null);

  assert.deepEqual(reasons(), [null, null], 'no readings yet');
  measured('a', 10, 0.9);
  measured('b', 5, 0.88);
  assert.deepEqual(reasons(), ['subscription quota: week at 90%', 'subscription quota: week at 90%']);
  // A newer reading below the limit, whatever the older one said.
  measured('b', 20, 0.1);
  assert.deepEqual(reasons(), [null, null]);

  // The newest one stays known when its project is removed, because it was charged.
  chargeSharedQuota(factory.quota, [reading(30, 0.95, resetsAt)], GAP);
  assert.deepEqual(reasons(), ['subscription quota: week at 95%', 'subscription quota: week at 95%']);
  measured('b', 40, 0.2);
  assert.deepEqual(reasons(), [null, null]);
  writeFileSync(factory.quota, '{');
  assert.deepEqual(reasons(), [null, null]);
});
