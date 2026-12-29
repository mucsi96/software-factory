import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Config } from './config.ts';
import type { CostEntry } from './costs.ts';
import type { QuotaSnapshot } from './quota.ts';
import type { Snapshot } from './overview.ts';
import { overviewOf, phaseOf, summaryOf } from './overview.ts';
import { pipelineOf } from './pipeline.ts';
import type { JournalEvent, Progress } from './progress.ts';

const gates = { scaffold: ['ci'], inventory: ['ci'], requirements: ['ci'], plan: ['ci'], step: ['ci', 'review'], archive: ['ci'] };
const configOf = (id: string) => ({ id, workflow: 'goal', target: { repo: `o/${id}`, branch: `factory/${id}` }, goal: 'g', baseBranch: 'main', gates }) as unknown as Config;

const pipeline = (...events: Record<string, unknown>[]) => pipelineOf(events.map((e) => ({ at: '2026-12-29T10:00:00.000Z', ...e }) as JournalEvent), gates);

const item = (id: string, done: boolean) => ({ id, status: ' ' as const, capability: 'c', kind: 'new' as const, title: `Title ${id}`, changeId: `${id.toLowerCase()}-c`, done });
const progress: Progress = {
  bootstrap: [{ id: 'scaffold', done: true }, { id: 'inventory', done: true }],
  items: [item('F01', true), item('F02', false), item('F03', false)],
  current: { item: item('F02', false), tasks: [] },
};

const cost = (apiCost: number, last: QuotaSnapshot[] = [], used: Record<string, number> = {}) => ({ apiCost, quota: { used, last, chained: true } }) as unknown as CostEntry;

const snapshot = (id: string, over: Partial<Snapshot> = {}): Snapshot => ({
  config: configOf(id), phase: { phase: 'working' }, blocked: null, hold: null, final: null, pipeline: pipeline(), progress, ledger: [], agent: null, ...over,
});
const blocked = (id: string) => snapshot(id, { phase: { phase: 'blocked' }, blocked: { pr: 3, url: `https://github.com/o/${id}/issues/4`, reason: 'CI fails', since: '2026-12-29T10:00:00.000Z' } });
const held = (id: string, hold: string) => snapshot(id, { phase: { phase: 'held' }, hold: { id: hold, reason: `held at ${hold}` } });

const entry = (s: Snapshot) => ({ summary: summaryOf(s), ledger: s.ledger });

test('projects that need the owner come first, the others keep their order whatever they do', () => {
  const list = [
    snapshot('a-done', { phase: { phase: 'done' } }),
    held('b-paused-by-owner', 'pause'),
    snapshot('c-working'),
    held('d-checkpoint', 'F01'),
    snapshot('e-quota', { phase: { phase: 'paused', until: '2026-12-30T10:00:00.000Z', reason: 'subscription quota' } }),
    blocked('f-blocked'),
    snapshot('g-stopped', { phase: { phase: 'stopped' } }),
  ].map(entry);
  const broken = { summary: { id: 'h-broken', needsOwner: true as const, problem: 'target.repo is missing' }, ledger: [] };
  const { projects } = overviewOf([...list, broken], 0);
  assert.deepEqual(projects.map((p) => p.id), ['f-blocked', 'h-broken', 'd-checkpoint', 'a-done', 'b-paused-by-owner', 'c-working', 'e-quota', 'g-stopped']);
  assert.deepEqual(projects.filter((p) => p.needsOwner).map((p) => p.id), ['f-blocked', 'h-broken', 'd-checkpoint']);
});

test('a summary says why the project waits, and links the issue only while it is blocked', () => {
  const b = summaryOf(blocked('x'));
  assert.deepEqual([b.reason, b.issue, b.until], ['CI fails', 'https://github.com/o/x/issues/4', null]);
  const h = summaryOf(held('x', 'scaffold'));
  assert.deepEqual([h.reason, h.issue], ['held at scaffold', null]);
  const p = summaryOf(snapshot('x', { phase: { phase: 'paused', until: '2026-12-30T10:00:00.000Z', reason: 'subscription quota' } }));
  assert.deepEqual([p.reason, p.until], ['subscription quota', '2026-12-30T10:00:00.000Z']);
  // A pause that was requested but waits for the running session.
  assert.equal(summaryOf(snapshot('x', { hold: { id: 'pause', reason: 'later' } })).reason, null);
});

test('a pause without a known end lasts until the project does something again', () => {
  const phase = (...events: Record<string, unknown>[]) =>
    phaseOf(1, false, null, events.map((e) => ({ at: '2026-12-29T10:00:00.000Z', ...e }) as JournalEvent));
  const low = { event: 'paused', reason: 'low disk space' };
  assert.deepEqual(phase({ event: 'implement' }, low), { phase: 'paused', reason: 'low disk space' });
  assert.equal(phase({ event: 'implement' }, low, { event: 'pause-requested' }).phase, 'paused');
  ['session-started', 'session-queued', 'cloning'].forEach((event) => assert.equal(phase({ event: 'implement' }, low, { event }).phase, 'working', event));
});

test('a completed project is done while the factory runs, until it does something again', () => {
  const phase = (pid: number | null, ...events: Record<string, unknown>[]) =>
    phaseOf(pid, false, null, events.map((e) => ({ at: '2026-12-29T10:00:00.000Z', ...e }) as JournalEvent)).phase;
  const done = { event: 'run-finished', outcome: 'done' };
  assert.deepEqual([phase(1, done), phase(null, done), phase(1, done, { event: 'pause-requested' })], ['done', 'done', 'done']);
  assert.deepEqual([phase(1, done, { event: 'requirements', item: 'F09' }), phase(null, done, { event: 'requirements', item: 'F09' })], ['working', 'stopped']);
  assert.equal(phase(1, { event: 'run-finished', outcome: 'continue' }), 'working');
});

test('a project in the queue for a session says so, but not once it is held or stopped', () => {
  const at = pipeline({ event: 'implement', item: 'F02', task: '1.2' }, { event: 'session-queued', agent: 'factory-implement' });
  const queued = (over: Partial<Snapshot> = {}) => summaryOf(snapshot('x', { pipeline: at, ...over })).queued;
  assert.equal(queued(), true);
  assert.equal(queued({ phase: { phase: 'stopped' } }), false);
  assert.equal(queued({ pipeline: pipeline({ event: 'implement', item: 'F02', task: '1.2' }) }), false);
});

test('the current item has its stage and step', () => {
  const at = pipeline(
    { event: 'implement', item: 'F02', task: '1.2' },
    { event: 'gating', pr: 9, kind: 'step', title: 'f02-c - 1.2 - x', url: 'https://github.com/o/x/pull/9' },
  );
  const s = summaryOf(snapshot('x', { pipeline: at }));
  assert.deepEqual(s.current, { item: 'F02', title: 'Title F02', stage: 'implement', step: 'gates', task: '1.2', pr: { number: 9, url: 'https://github.com/o/x/pull/9' } });
  assert.deepEqual(s.items, { done: 1, total: 3 });
});

test('between items, the next one is shown without the stage of the finished one', () => {
  const at = pipeline({ event: 'archive', item: 'F01' }, { event: 'pr-opened', pr: 8, title: 'f01-c - archive' }, { event: 'merged', pr: 8 });
  assert.deepEqual(summaryOf(snapshot('x', { pipeline: at })).current, { item: 'F02', title: 'Title F02', stage: null, step: 'idle', task: null, pr: null });
});

test('bootstrap, no data yet, and everything done', () => {
  const at = pipeline({ event: 'bootstrap', stage: 'scaffold' });
  const early: Progress = { bootstrap: [{ id: 'scaffold', done: false }], items: [], current: null };
  const boot = summaryOf(snapshot('x', { pipeline: at, progress: early }));
  assert.deepEqual([boot.current?.item, boot.current?.stage, boot.current?.step, boot.items], ['bootstrap', 'scaffold', 'author', null]);
  assert.equal(summaryOf(snapshot('x', { progress: early })).current, null);
  // Progress can't be read, so the journal has to do.
  assert.equal(summaryOf(snapshot('x', { progress: null, pipeline: pipeline({ event: 'design', item: 'F02' }) })).current?.item, 'F02');
  assert.equal(summaryOf(snapshot('x', { phase: { phase: 'done' } })).current, null);
});

test('the final pull request is shown only while everything is done, and leaves the project where it is in the list', () => {
  const final = { number: 9, url: 'https://github.com/o/x/pull/9', state: 'OPEN' as const };
  const done = summaryOf(snapshot('x', { phase: { phase: 'done' }, final }));
  assert.deepEqual([done.final, done.needsOwner], [final, false]);
  // Items were added, so the project continues.
  assert.equal(summaryOf(snapshot('x', { final })).final, null);
});

test('totals add up cost and quota use, count running sessions and take the newest quota reading of any project', () => {
  const reading = (at: number, utilization: number): QuotaSnapshot => ({ window: 'seven_day', at, utilization, resetsAt: 2_000_000_000 });
  const { projects, totals } = overviewOf([
    snapshot('a', { agent: 'factory-fix', ledger: [cost(1, [reading(1, 0.1)], { seven_day: 0.1 }), cost(2, [reading(5, 0.4)], { seven_day: 0.2 })] }),
    snapshot('b', { ledger: [cost(4, [reading(3, 0.3)], { seven_day: 0.3 })] }),
    // Its last session was killed: the log looks unfinished, but a held project runs none.
    { ...held('c', 'pause'), agent: 'factory-implement' },
  ].map(entry), 90_000);
  assert.equal(totals.runtimeMs, 90_000);
  assert.deepEqual(projects.map((p) => 'cost' in p && p.cost), [3, 4, 0]);
  assert.equal(totals.cost, 7);
  assert.equal(totals.sessions, 1);
  assert.equal(totals.quotaUsed.seven_day.toFixed(2), '0.60');
  assert.deepEqual(totals.quotaNow, [reading(5, 0.4)]);
});
