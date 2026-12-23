import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { ensureBranch } from './git.ts';
import { describeEvent, readVerdict } from './opencode.ts';
import { openItems, pendingReviewers } from './comments.ts';
import { duration, totalRuntime } from './runtime.ts';
import { join } from 'node:path';
import { BACKLOG, changeIdFor, nextItem, readBacklog, readTasks } from './backlog.ts';
import { itemOf, prKind } from './pr.ts';
import { apiCost, consumed, costReport, itemCost, pricesFromCatalog, quotaUse, readLedger } from './costs.ts';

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

test('prices tokens per million, reasoning at the output price, and flags unpriced models', () => {
  const tokens = { input: 1_000_000, output: 100_000, reasoning: 100_000, cacheRead: 2_000_000, cacheWrite: 0 };
  assert.equal(apiCost(tokens, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 }), 4 + 4 + 0.4);
  assert.equal(apiCost(tokens, undefined), null);
});

test('attributes pull requests to backlog items', () => {
  assert.equal(itemOf('migrate-f12-card-review - 2.1 - Grade'), 'F12');
  assert.equal(itemOf('factory-bootstrap - inventory'), 'bootstrap');
  assert.equal(itemOf('chore(deps): bump axum'), null);
});

test('reports totals and per-item cost from the ledger', () => {
  const ledger = join(mkdtempSync(join(tmpdir(), 'factory-')), 'costs.jsonl');
  const entry = (agent: string, item: string, cost: number) =>
    JSON.stringify({
      at: '2027-01-05T22:10:00.000Z', agent, title: agent, sessionID: 's', stage: 'implement:1.1', item, pr: null,
      sessions: [{ id: 's', parentID: null, model: 'github-copilot/claude-opus-5.6', tokens: { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, reportedCost: 0, apiCost: cost }],
      tokens: { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, reportedCost: 0, apiCost: cost, unpriced: 0, quota: { used: { seven_day: 0.1 }, last: [], chained: true },
    });
  writeFileSync(ledger, [entry('factory-implement', 'F01', 1.5), entry('factory-review-gate', 'F01', 0.25), entry('factory-implement', 'F02', 2)].join('\n') + '\n');
  const entries = readLedger(ledger);
  assert.equal(itemCost(entries, 'F01'), 1.75);
  const report = costReport(entries);
  assert.match(report, /^Factory cost: \$3\.75 API-equivalent/);
  assert.match(report, /factory-implement\s+2\s+2\s+.*\$3\.50.*20%/);
  assert.match(report, /Subscription quota used: 30% of a week window/);
});

const reading = (at: number, utilization: number, resetsAt = 1000, window = 'seven_day') => ({ window, at, utilization, resetsAt });

test('sums quota rises between readings and restarts from zero in a new window', () => {
  assert.equal(consumed([reading(1, 0.1), reading(2, 0.12), reading(3, 0.12), reading(4, 0.15)]).toFixed(2), '0.05');
  assert.equal(consumed([reading(1, 0.9), reading(2, 0.95), reading(3, 0.03, 2000)]).toFixed(2), '0.08');
  assert.equal(consumed([reading(1, 0.4)]), 0);
});

test('chains from the previous run only when it ended recently, so outside usage is not charged', () => {
  const minute = 60_000;
  const previous = [reading(0, 0.1)];
  const own = [reading(10 * minute, 0.11), reading(20 * minute, 0.13)];
  const chained = quotaUse(own, previous, 90 * minute);
  assert.equal(chained?.used.seven_day.toFixed(2), '0.03');
  assert.equal(chained?.chained, true);
  const afterGap = quotaUse([reading(200 * minute, 0.3), reading(210 * minute, 0.32)], previous, 90 * minute);
  assert.equal(afterGap?.used.seven_day.toFixed(2), '0.02');
  assert.equal(afterGap?.chained, false);
  assert.equal(quotaUse([], previous, 90 * minute), null);
});

test('a subscription model without a price takes the list price of the same model elsewhere in the catalog', () => {
  const prices = pricesFromCatalog([
    { id: 'claude-opus-5.5', providerID: 'github-copilot', name: 'Claude Opus 5.5', cost: [{ input: 4, output: 20, cache: { read: 0.2, write: 0 } }] },
    { id: 'claude-haiku-4.5', providerID: 'github-copilot', name: 'Claude Haiku 4.5 (latest)', cost: [{ input: 1, output: 5 }] },
    { id: 'opus', providerID: 'claude-agent', name: 'Claude Opus 5.5', cost: [] },
    { id: 'claude-haiku-4-5-20251001', providerID: 'claude-agent', name: 'Claude Haiku 4.5', cost: [] },
    { id: 'mystery', providerID: 'claude-agent', name: 'Claude Mystery', cost: [] },
  ]);
  assert.deepEqual(prices.get('claude-agent/opus'), { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 });
  assert.equal(prices.get('claude-agent/claude-haiku-4-5-20251001')?.output, 5);
  assert.equal(prices.has('claude-agent/mystery'), false);
});

test('starts the migration branch from the legacy ref with only the license, once', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-git-'));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git(root, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(root, 'clone', '-q', join(root, 'origin.git'), 'legacy');
  const legacy = join(root, 'legacy');
  ['LICENSE', 'server/pom.xml', 'client/src/main.ts', 'AGENTS.md'].forEach((f) => {
    mkdirSync(join(legacy, f, '..'), { recursive: true });
    writeFileSync(join(legacy, f), f);
  });
  git(legacy, 'add', '-A');
  git(legacy, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'legacy');
  git(legacy, 'push', '-q', 'origin', 'main');
  git(root, 'clone', '-q', join(root, 'origin.git'), 'target');
  const target = join(root, 'target');
  git(target, 'config', 'user.name', 't');
  git(target, 'config', 'user.email', 't@example.com');

  assert.equal(ensureBranch(target, 'rewrite', 'main'), true);
  assert.equal(git(target, 'ls-tree', '-r', '--name-only', 'origin/rewrite'), 'LICENSE');
  assert.equal(git(target, 'merge-base', '--is-ancestor', 'origin/main', 'origin/rewrite') === '', true);
  assert.equal(git(target, 'ls-tree', '-r', '--name-only', 'origin/main').split('\n').length, 4);
  assert.equal(ensureBranch(target, 'rewrite', 'main'), false);
});

test('a missing backlog (before the inventory stage) is an empty backlog', () => {
  const dir = repo({});
  assert.deepEqual(readBacklog(dir), []);
  assert.equal(nextItem(dir), null);
});

test('describes agent events in one short line', () => {
  assert.equal(describeEvent(JSON.stringify({ type: 'tool_use', part: { tool: 'shell', state: { status: 'completed', input: { command: 'cargo test\n  --locked' } } } })), 'shell: cargo test --locked');
  assert.equal(describeEvent(JSON.stringify({ type: 'text', part: { text: 'Skills installed.' } })), 'Skills installed.');
  assert.equal(describeEvent(JSON.stringify({ type: 'step_finish' })), null);
  assert.equal(describeEvent('not json'), null);
});

test('takes the verdict from the final message when the gate could not write its file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-'));
  const log = join(dir, 'gate.jsonl');
  const text = 'I could not save it. Here it is:\n\n```json\n{ "verdict": "pass", "summary": "ok", "findings": [{ "severity": "minor", "issue": "nit" }] }\n```\n';
  writeFileSync(log, [JSON.stringify({ type: 'step_start' }), JSON.stringify({ type: 'text', part: { text } })].join('\n'));
  assert.equal(readVerdict(join(dir, 'out'), 'review', log).verdict, 'pass');
  assert.equal(readVerdict(join(dir, 'out'), 'review', null).verdict, 'fail');
  writeFileSync(log, JSON.stringify({ type: 'text', part: { text: text.replace('"minor"', '"major"') } }));
  assert.equal(readVerdict(join(dir, 'out'), 'review', log).verdict, 'fail');
});

test('comments gate: unresolved threads and unanswered human comments stay open; bots and the factory are skipped', () => {
  const c = (id: number, login: string, type: string, body: string) => ({ databaseId: id, author: { login, __typename: type }, body, url: `u${id}`, createdAt: '2026-12-23T10:00:00Z' });
  const d = {
    number: 573,
    url: 'x',
    createdAt: '2026-12-23T10:00:00Z',
    reviewThreads: {
      nodes: [
        { id: 'T1', isResolved: false, isOutdated: false, path: 'spec.md', line: 100, comments: { nodes: [c(1, 'chatgpt-codex-connector', 'Bot', 'P2: move the assertion')] } },
        { id: 'T2', isResolved: true, isOutdated: false, path: 'a.rs', line: 1, comments: { nodes: [c(2, 'mucsi96', 'User', 'done?')] } },
      ],
    },
    comments: {
      nodes: [
        c(10, 'chatgpt-codex-connector', 'Bot', '<!-- codex-review-state:v1 {"code_review":{"status":"completed"}} -->'),
        c(11, 'mucsi96', 'User', '### Factory gates: all passed'),
        c(12, 'mucsi96', 'User', 'Please also keep the old URL.'),
        c(13, 'mucsi96', 'User', 'And rename the route.'),
        c(14, 'mucsi96', 'User', '<!-- software-factory -->\nKept it. <!-- factory-addressed: 13 -->'),
      ],
    },
    reviews: { nodes: [{ ...c(20, 'chatgpt-codex-connector', 'Bot', 'receipt'), state: 'COMMENTED' }] },
  };
  assert.deepEqual(openItems(d).map((o) => `${o.kind}:${o.id}`), ['thread:T1', 'comment:12']);
  assert.deepEqual(pendingReviewers(d, ['chatgpt-codex-connector'], 20), []);
  const running = { ...d, comments: { nodes: [c(10, 'chatgpt-codex-connector', 'Bot', '<!-- codex-review-state:v1 {"code_review":{"status":"in_progress"}} -->')] }, reviews: { nodes: [] } };
  assert.deepEqual(pendingReviewers(running, ['chatgpt-codex-connector'], 20), ['chatgpt-codex-connector']);
  const silent = { ...d, comments: { nodes: [] }, reviews: { nodes: [] } };
  assert.deepEqual(pendingReviewers(silent, ['chatgpt-codex-connector'], 20, Date.parse('2026-12-23T10:05:00Z')), ['chatgpt-codex-connector']);
  assert.deepEqual(pendingReviewers(silent, ['chatgpt-codex-connector'], 20, Date.parse('2026-12-23T10:30:00Z')), []);
});

test('running time sums the factory runs, counting the live one up to now', () => {
  const runs = [{ start: 0, last: 60_000 }, { start: 100_000, last: 160_000 }];
  assert.equal(totalRuntime(runs, false, 1_000_000), 120_000);
  assert.equal(totalRuntime(runs, true, 1_000_000), 960_000);
  assert.equal(duration(26 * 3_600_000 + 5 * 60_000), '1d 2h');
  assert.equal(duration(3_900_000), '1h 5m');
});
