import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKLOG, changeIdFor, nextItem, readBacklog, readTasks } from './backlog.ts';
import { prKind } from './pr.ts';

const repo = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-'));
  Object.entries(files).forEach(([path, content]) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  });
  return dir;
};

const backlog = `# Migration backlog

## Milestone 1 - First study loop

- [x] **F01 \`sources\` (new)** - Create a source: a user adds a PDF source.
  - Tests: \`test/tests/sources.spec.ts\` › "creates source"
- [ ] **F02 \`card-review/grading\` (new)** - Grade a card: four grades.
  - Notes: Depends on: F01.
- [-] **F03 \`koreader\` (new)** - Skipped: out of scope.
- [ ] **F04 \`sources\` (extend)** - Rename a source.
`;

test('parses backlog items and derives change ids', () => {
  const dir = repo({ [BACKLOG]: backlog });
  const items = readBacklog(dir);
  assert.deepEqual(items.map((i) => [i.id, i.status, i.kind, i.changeId]), [
    ['F01', 'x', 'new', 'migrate-f01-sources'],
    ['F02', ' ', 'new', 'migrate-f02-card-review-grading'],
    ['F03', '-', 'new', 'migrate-f03-koreader'],
    ['F04', ' ', 'extend', 'migrate-f04-sources'],
  ]);
  assert.equal(changeIdFor('F07', 'identity/user-auth'), 'migrate-f07-identity-user-auth');
});

test('next item is the first one neither archived nor skipped, whatever its checkbox says', () => {
  const dir = repo({
    [BACKLOG]: backlog,
    'openspec/changes/archive/2027-01-02-migrate-f01-sources/proposal.md': 'x',
  });
  assert.equal(nextItem(dir)?.id, 'F02');
  const notArchived = repo({ [BACKLOG]: backlog });
  assert.equal(nextItem(notArchived)?.id, 'F01');
});

test('reads tasks in order with their done state', () => {
  const dir = repo({
    'openspec/changes/migrate-f02-card-review-grading/tasks.md': `## 1. Grade\n\n- [x] 1.1 Show grades\n- [ ] 1.2 Save grade (ships with 1.3)\n- [ ] 1.3 Schedule next review\n\n## 2. Undo\n\n- [ ] 2.1 Undo last grade\n`,
  });
  const tasks = readTasks(dir, 'migrate-f02-card-review-grading');
  assert.deepEqual(tasks.map((t) => [t.id, t.done]), [['1.1', true], ['1.2', false], ['1.3', false], ['2.1', false]]);
  assert.equal(tasks.find((t) => !t.done)?.text, 'Save grade (ships with 1.3)');
});

test('classifies only factory pull requests', () => {
  assert.equal(prKind('factory-bootstrap - scaffold'), 'bootstrap');
  assert.equal(prKind('migrate-f02-card-review-grading - plan'), 'plan');
  assert.equal(prKind('migrate-f02-card-review-grading - 1.2-1.3 - Save and schedule'), 'step');
  assert.equal(prKind('migrate-f02-card-review-grading - archive'), 'archive');
  assert.equal(prKind('chore(deps): bump axum'), null);
  assert.equal(prKind('responsive-film-cards - plan'), null);
});
