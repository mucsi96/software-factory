import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Config, PrKind } from './config.ts';
import { pipelineOf } from './pipeline.ts';
import { prKind } from './pr.ts';
import { readProgress } from './progress.ts';
import { REWRITE, nextStage, stageOfKind } from './workflows.ts';

const write = (dir: string, files: Record<string, string>): string => {
  Object.entries(files).forEach(([path, content]) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  });
  return dir;
};
const tree = (files: Record<string, string>): string => write(mkdtempSync(join(tmpdir(), 'factory-workflow-')), files);

const scaffolded = { 'openspec/config.yaml': 'x' };
const planned = {
  ...scaffolded,
  'openspec/backlog.md': [
    '- [x] **F01 `sources` (new)** - Create a source.',
    '- [-] **F02 `koreader` (new)** - Skipped.',
    '- [ ] **F03 `card-review/grading` (extend)** - Grade a card: four grades',
  ].join('\n'),
  'openspec/changes/archive/2027-01-02-f01-sources/proposal.md': 'x',
};
const CHANGE = 'openspec/changes/f03-card-review-grading';
const specified = { ...planned, [`${CHANGE}/proposal.md`]: 'x' };
const withTasks = (...done: boolean[]) => ({
  ...specified,
  [`${CHANGE}/tasks.md`]: done.map((d, i) => `- [${d ? 'x' : ' '}] 1.${i + 1} Part ${i + 1}`).join('\n'),
});
const HEADER = 'Backlog item **F03 `card-review/grading` (extend)** - Grade a card: four grades. Change name: `f03-card-review-grading`.\n';

const item = 'F03';
const pr = null;

/** Every state of a rewrite, and the session that must follow. A running factory's state and pull requests depend on these names. */
const states = {
  'an empty branch': {
    files: {},
    next: {
      stage: 'scaffold', agent: 'factory-scaffold', role: 'author', legacy: false, kind: 'scaffold',
      event: { name: 'bootstrap', data: { stage: 'scaffold' } }, title: 'factory bootstrap scaffold', meta: { stage: 'bootstrap:scaffold', item: 'bootstrap', pr },
      prompt: 'Run the bootstrap stage `scaffold`. Open the pull request titled `factory-bootstrap - scaffold`, then stop.', pr: 'factory-bootstrap - scaffold', key: 'scaffold',
    },
  },
  'the scaffold merged': {
    files: scaffolded,
    next: {
      stage: 'inventory', agent: 'factory-inventory', role: 'author', legacy: true, kind: 'inventory',
      event: { name: 'bootstrap', data: { stage: 'inventory' } }, title: 'factory bootstrap inventory', meta: { stage: 'bootstrap:inventory', item: 'bootstrap', pr },
      prompt: 'Run the bootstrap stage `inventory`. Open the pull request titled `factory-bootstrap - inventory`, then stop.', pr: 'factory-bootstrap - inventory', key: 'inventory',
    },
  },
  'an item that has not begun, after a finished and a skipped one': {
    files: planned,
    next: {
      stage: 'requirements', agent: 'factory-requirements', role: 'author', legacy: true, kind: 'requirements',
      event: { name: 'requirements', data: { item } }, title: 'factory requirements F03', meta: { stage: 'requirements', item, pr },
      prompt: `${HEADER}Write its requirements (proposal and specs), open the requirements pull request, then stop.`, pr: 'f03-card-review-grading - requirements', key: 'requirements:F03',
    },
  },
  'its requirements merged': {
    files: specified,
    next: {
      stage: 'design', agent: 'factory-design', role: 'author', legacy: false, kind: 'plan',
      event: { name: 'design', data: { item } }, title: 'factory design F03', meta: { stage: 'design', item, pr },
      prompt: `${HEADER}Its requirements are merged in \`${CHANGE}/\`. Design it and break it into tasks, open its plan pull request, then stop.`, pr: 'f03-card-review-grading - plan', key: 'design:F03',
    },
  },
  'its plan merged': {
    files: withTasks(false, false),
    next: {
      stage: 'implement', agent: 'factory-implement', role: 'implement', legacy: false, kind: 'step',
      event: { name: 'implement', data: { item, task: '1.1' } }, title: 'factory F03 1.1', meta: { stage: 'implement:1.1', item, pr },
      prompt: `${HEADER}Implement the next step (first unchecked checkbox: 1.1 Part 1), open its pull request, then stop.`, pr: 'f03-card-review-grading - 1.1', key: 'step:F03:1.1',
    },
  },
  'its first step merged': {
    files: withTasks(true, false),
    next: {
      stage: 'implement', agent: 'factory-implement', role: 'implement', legacy: false, kind: 'step',
      event: { name: 'implement', data: { item, task: '1.2' } }, title: 'factory F03 1.2', meta: { stage: 'implement:1.2', item, pr },
      prompt: `${HEADER}Implement the next step (first unchecked checkbox: 1.2 Part 2), open its pull request, then stop.`, pr: 'f03-card-review-grading - 1.2', key: 'step:F03:1.2',
    },
  },
  'all its steps merged': {
    files: withTasks(true, true),
    next: {
      stage: 'archive', agent: 'factory-archive', role: 'author', legacy: false, kind: 'archive',
      event: { name: 'archive', data: { item } }, title: 'factory archive F03', meta: { stage: 'archive', item, pr },
      prompt: `${HEADER}All tasks are done. Archive the change, mark the backlog item done, open the archive pull request, then stop.`, pr: 'f03-card-review-grading - archive', key: 'archive:F03',
    },
  },
  'every item archived or skipped': {
    files: { ...planned, 'openspec/changes/archive/2027-01-03-f03-card-review-grading/proposal.md': 'x' },
    next: null,
  },
};

Object.entries(states).forEach(([state, { files, next: expected }]) =>
  test(`rewrite: the next stage after ${state}`, () => {
    const next = nextStage(REWRITE, tree(files));
    if (!next || !expected) return assert.equal(next, expected);
    const { stage: { id, agent, role, legacy, kind }, ...rest } = next;
    assert.deepEqual({ stage: id, agent, role, legacy, kind, ...rest }, expected);
    // Its pull request gets the gates of the stage's kind.
    assert.equal(prKind(next.pr), kind);
  }),
);

test('rewrite: a plan without any task goes on to the archive', () => {
  assert.equal(nextStage(REWRITE, tree({ ...specified, [`${CHANGE}/tasks.md`]: '# Tasks\n' }))?.stage.id, 'archive');
});

test('rewrite: the floor shows every stage while its author works and while its pull request is gated', () => {
  const gates = { scaffold: ['ci'], inventory: ['ci'], requirements: ['ci'], plan: ['ci'], step: ['ci'], archive: ['ci'] } as Config['gates'];
  const at = '2026-12-29T10:00:00.000Z';
  Object.values(states).forEach(({ files }) => {
    const next = nextStage(REWRITE, tree(files));
    if (!next) return;
    const authoring = pipelineOf([{ at, event: next.event.name, ...next.event.data }], gates, null, REWRITE);
    assert.deepEqual([authoring.stage, authoring.item, authoring.task, authoring.step], [next.stage.id, next.meta.item, next.event.data.task ?? null, 'author']);
    // Also when the journal's tail begins at the gates.
    const gating = pipelineOf([{ at, event: 'gating', pr: 1, kind: next.stage.kind, title: next.pr }], gates, null, REWRITE);
    assert.deepEqual([gating.stage, gating.item, gating.step], [next.stage.id, next.meta.item, 'gates']);
  });
});

test('rewrite: every kind of pull request has its stage, and only two see the legacy application', () => {
  const kinds: PrKind[] = ['scaffold', 'inventory', 'requirements', 'plan', 'step', 'archive'];
  assert.deepEqual(kinds.map((k) => stageOfKind(REWRITE, k)?.id), ['scaffold', 'inventory', 'requirements', 'design', 'implement', 'archive']);
  assert.deepEqual(kinds.filter((k) => stageOfKind(REWRITE, k)?.legacy), ['inventory', 'requirements']);
});

test('progress is read from the pushed branch, with the bootstrap stages and the list of the workflow', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-progress-test-'));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
  git(root, 'init', '-q', '--bare', '-b', 'rewrite', 'origin.git');
  git(root, 'clone', '-q', join(root, 'origin.git'), 'clone');
  const clone = join(root, 'clone');
  const push = (files: Record<string, string>) => {
    write(clone, files);
    git(clone, 'add', '-A');
    git(clone, 'commit', '-qm', 'x');
    git(clone, 'push', '-q', 'origin', 'HEAD:rewrite');
  };

  push(scaffolded);
  assert.deepEqual(readProgress(clone, 'rewrite', REWRITE), { bootstrap: [{ id: 'scaffold', done: true }, { id: 'inventory', done: false }], items: [], current: null });

  push(withTasks(true, false));
  const progress = readProgress(clone, 'rewrite', REWRITE);
  assert.deepEqual(progress.bootstrap.map((s) => s.done), [true, true]);
  assert.deepEqual(progress.items.map((i) => [i.id, i.done]), [['F01', true], ['F02', true], ['F03', false]]);
  assert.deepEqual([progress.current?.item.id, progress.current?.tasks.map((t) => t.done)], ['F03', [true, false]]);

  push({ 'openspec/other.md': '- [ ] **F09 `other` (new)** - Another list.' });
  assert.deepEqual(readProgress(clone, 'rewrite', { ...REWRITE, backlog: 'openspec/other.md' }).items.map((i) => i.id), ['F09']);
});
