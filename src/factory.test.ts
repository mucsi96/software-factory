import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { ensureBranch, exposeLegacy } from './git.ts';
import { currentHold, pause, readCheckpoints, resume } from './checkpoints.ts';
import type { Config, Paths } from './config.ts';
import type { Progress } from './progress.ts';
import { describeEvent, readVerdict } from './opencode.ts';
import { openItems } from './comments.ts';
import { duration, readRuntime, totalRuntime } from './runtime.ts';
import { FACTORY_BRANCH, reset, resetPlan } from './reset.ts';
import { readJournal } from './progress.ts';
import { pipelineOf } from './pipeline.ts';
import { bottlenecksOf } from './bottlenecks.ts';
import { join } from 'node:path';
import { BACKLOG, changeIdFor, nextItem, readBacklog, readTasks } from './backlog.ts';
import { itemOf, prKind } from './pr.ts';
import { apiCost, costReport, itemCost, pricesFromCatalog, readLedger } from './costs.ts';

const repo = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-'));
  Object.entries(files).forEach(([path, content]) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  });
  return dir;
};

const backlog = `# Backlog

## Milestone 1 - First study loop

- [x] **F01 \`sources\` (new)** - Create a source: a user adds a PDF source.
  - Scope: a learner adds a source with its PDF.
- [ ] **F02 \`card-review/grading\` (new)** - Grade a card: four grades.
  - Notes: Depends on: F01.
- [-] **F03 \`koreader\` (new)** - Skipped: out of scope.
- [ ] **F04 \`sources\` (extend)** - Rename a source.
`;

test('parses backlog items and derives change ids', () => {
  const dir = repo({ [BACKLOG]: backlog });
  const items = readBacklog(dir);
  assert.deepEqual(items.map((i) => [i.id, i.status, i.kind, i.changeId]), [
    ['F01', 'x', 'new', 'f01-sources'],
    ['F02', ' ', 'new', 'f02-card-review-grading'],
    ['F03', '-', 'new', 'f03-koreader'],
    ['F04', ' ', 'extend', 'f04-sources'],
  ]);
  assert.equal(changeIdFor('F07', 'identity/user-auth'), 'f07-identity-user-auth');
});

test('next item is the first one neither archived nor skipped, whatever its checkbox says', () => {
  const dir = repo({
    [BACKLOG]: backlog,
    'openspec/changes/archive/2027-01-02-f01-sources/proposal.md': 'x',
  });
  assert.equal(nextItem(dir)?.id, 'F02');
  const notArchived = repo({ [BACKLOG]: backlog });
  assert.equal(nextItem(notArchived)?.id, 'F01');
});

test('reads tasks in order with their done state', () => {
  const dir = repo({
    'openspec/changes/f02-card-review-grading/tasks.md': `## 1. Grade\n\n- [x] 1.1 Show grades\n- [ ] 1.2 Save grade (ships with 1.3)\n- [ ] 1.3 Schedule next review\n\n## 2. Undo\n\n- [ ] 2.1 Undo last grade\n`,
  });
  const tasks = readTasks(dir, 'f02-card-review-grading');
  assert.deepEqual(tasks.map((t) => [t.id, t.done]), [['1.1', true], ['1.2', false], ['1.3', false], ['2.1', false]]);
  assert.equal(tasks.find((t) => !t.done)?.text, 'Save grade (ships with 1.3)');
});

test('classifies only factory pull requests', () => {
  assert.equal(prKind('factory-bootstrap - scaffold'), 'scaffold');
  assert.equal(prKind('factory-bootstrap - inventory'), 'inventory');
  assert.equal(prKind('factory-bootstrap - boilerplate'), 'boilerplate');
  assert.equal(prKind('factory-bootstrap - roadmap'), 'roadmap');
  assert.equal(prKind('f02-card-review-grading - requirements'), 'requirements');
  assert.equal(prKind('f02-card-review-grading - plan'), 'plan');
  assert.equal(prKind('f02-card-review-grading - 1.2-1.3 - Save and schedule'), 'step');
  assert.equal(prKind('f02-card-review-grading - archive'), 'archive');
  assert.equal(prKind('chore(deps): bump axum'), null);
  assert.equal(prKind('responsive-film-cards - plan'), null);
});

test('prices tokens per million, reasoning at the output price, and flags unpriced models', () => {
  const tokens = { input: 1_000_000, output: 100_000, reasoning: 100_000, cacheRead: 2_000_000, cacheWrite: 0 };
  assert.equal(apiCost(tokens, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 }), 4 + 4 + 0.4);
  assert.equal(apiCost(tokens, undefined), null);
});

test('attributes pull requests to backlog items', () => {
  assert.equal(itemOf('f12-card-review - 2.1 - Grade'), 'F12');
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
  const report = costReport({ app: entries });
  assert.match(report, /^Factory cost: \$3\.75 API-equivalent/);
  assert.match(report, /factory-implement\s+2\s+2\s+.*\$3\.50.*20%/);
  assert.match(report, /Subscription quota used: 30% of a week window/);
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

  assert.equal(ensureBranch(target, 'rewrite', 'main', 'emptied'), true);
  assert.equal(git(target, 'ls-tree', '-r', '--name-only', 'origin/rewrite'), 'LICENSE');
  assert.equal(git(target, 'merge-base', '--is-ancestor', 'origin/main', 'origin/rewrite') === '', true);
  assert.equal(git(target, 'ls-tree', '-r', '--name-only', 'origin/main').split('\n').length, 4);
  assert.equal(ensureBranch(target, 'rewrite', 'main', 'emptied'), false);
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
});

test('running time sums the factory runs, counting the live one up to now', () => {
  const runs = [{ start: 0, last: 60_000 }, { start: 100_000, last: 160_000 }];
  assert.equal(totalRuntime(runs, false, 1_000_000), 120_000);
  assert.equal(totalRuntime(runs, true, 1_000_000), 960_000);
  assert.equal(duration(26 * 3_600_000 + 5 * 60_000), '1d 2h');
  assert.equal(duration(3_900_000), '1h 5m');
});

test('holds: a manual pause first, then the first reached checkpoint that was not resumed', () => {
  const work = mkdtempSync(join(tmpdir(), 'factory-hold-'));
  const p = { checkpoints: join(work, 'checkpoints.json'), state: join(work, 'state.json') } as Paths;
  const config = { pauseAfter: ['scaffold', 'inventory', 'F01'] } as Config;
  const progress = (scaffold: boolean, inventory: boolean, f01: boolean) =>
    ({
      bootstrap: [{ id: 'scaffold', done: scaffold }, { id: 'inventory', done: inventory }],
      items: [{ id: 'F01', done: f01 }],
      current: null,
    }) as unknown as Progress;

  assert.equal(currentHold(config, p, progress(false, false, false)), null);
  assert.equal(currentHold(config, p, progress(true, false, false))?.id, 'scaffold');
  writeFileSync(p.checkpoints, JSON.stringify({ resumed: { scaffold: 'x' } }));
  assert.equal(currentHold(config, p, progress(true, false, false)), null);
  assert.equal(currentHold(config, p, progress(true, true, true))?.id, 'inventory');
  assert.equal(currentHold({} as Config, p, progress(true, true, true)), null);

  pause(p, 'Tuning the testing skill.');
  assert.deepEqual(currentHold({} as Config, p, null), { id: 'pause', reason: 'Tuning the testing skill.', since: readCheckpoints(p).pause?.since });
  assert.equal(resume({} as Config, p), 'pause');
  assert.equal(currentHold({} as Config, p, null), null);
  assert.deepEqual(readCheckpoints(p).resumed, { scaffold: 'x' });
});

test('the checkpoint after the scaffold says what was taken over from the template', () => {
  const p = { checkpoints: join(mkdtempSync(join(tmpdir(), 'factory-hold-')), 'checkpoints.json') } as Paths;
  const config = { id: 'recipe-box', workflow: 'rewrite', template: { repo: 'team/rules', ref: 'main' }, pauseAfter: ['scaffold'] } as Config;
  const progress: Progress = { bootstrap: [{ id: 'scaffold', done: true }], items: [], current: null };
  const message = 'Checkpoint after the scaffold: the skills, the agent instructions, openspec/config.yaml and the application taken over from team/rules are on the work branch. Adjust them there now.';
  const reminder = " To keep the names of the old application's stack out of the new one, add them as `leakTerms` to the project's project.json.";
  assert.deepEqual(currentHold(config, p, progress), { id: 'scaffold', reason: message + reminder });
  assert.deepEqual(currentHold({ ...config, leakTerms: ['(?i)\\bdjango\\b'] } as Config, p, progress), { id: 'scaffold', reason: message });
});

test("the checkpoint after the roadmap says that the stack can be changed only in the factory's new repository", () => {
  const p = { checkpoints: join(mkdtempSync(join(tmpdir(), 'factory-hold-')), 'checkpoints.json') } as Paths;
  const goal = { id: 'film-search', workflow: 'goal', pauseAfter: ['roadmap'] } as Config;
  const progress: Progress = { bootstrap: [{ id: 'roadmap', done: true }], items: [], current: null };
  const message = 'Checkpoint after the roadmap: the items (openspec/roadmaps/film-search.md) are on the work branch. Reorder, change or skip them ([-]) there now.';
  assert.deepEqual(currentHold(goal, p, progress), { id: 'roadmap', reason: message });
  assert.deepEqual(currentHold({ ...goal, newRepository: true } as Config, p, progress), {
    id: 'roadmap',
    reason: `${message} A stack that the roadmap names (\`Stack:\`) can be changed there too.`,
  });
});

test('the checkpoint after the boilerplate says what can be adjusted now, and comes before the one after the roadmap', () => {
  const p = { checkpoints: join(mkdtempSync(join(tmpdir(), 'factory-hold-')), 'checkpoints.json') } as Paths;
  const goal = { id: 'film-search', workflow: 'goal', newRepository: true, boilerplate: 'team/rules', pauseAfter: ['boilerplate', 'roadmap'] } as Config;
  const progress = (boilerplate: boolean, roadmap: boolean): Progress => ({ bootstrap: [{ id: 'boilerplate', done: boilerplate }, { id: 'roadmap', done: roadmap }], items: [], current: null });
  assert.equal(currentHold(goal, p, progress(false, false)), null);
  assert.deepEqual(currentHold(goal, p, progress(true, false)), {
    id: 'boilerplate',
    reason: 'Checkpoint after the boilerplate: the skills, the agent instructions, openspec/config.yaml and, if there is one, the application taken over from team/rules are on the work branch. Adjust them there now.',
  });
  writeFileSync(p.checkpoints, JSON.stringify({ resumed: { boilerplate: 'x' } }));
  assert.deepEqual([currentHold(goal, p, progress(true, false)), currentHold(goal, p, progress(true, true))?.id], [null, 'roadmap']);
});

test('the legacy checkout is in the workspace only while legacy-aware sessions run', () => {
  const work = mkdtempSync(join(tmpdir(), 'factory-seal-'));
  const p = { legacy: join(work, 'target/.factory/legacy'), legacySealed: join(work, '.legacy-sealed') };
  mkdirSync(join(p.legacySealed, 'server'), { recursive: true });
  writeFileSync(join(p.legacySealed, 'server/Card.java'), 'class Card {}');
  exposeLegacy(p, true);
  assert.equal(existsSync(join(p.legacy, 'server/Card.java')), true);
  assert.equal(existsSync(p.legacySealed), false);
  exposeLegacy(p, false);
  exposeLegacy(p, false);
  assert.equal(existsSync(p.legacy), false);
  assert.equal(existsSync(join(p.legacySealed, 'server/Card.java')), true);
});

/** A new application with its old one, which has these files, and `leak-guard` run on one commit with the given files. */
const withLeakGuard = (old: Record<string, string>) => {
  const [root, legacy] = [repo({ '.gitignore': '.factory/\n' }), repo(old)];
  const commit = (dir: string, message: string): void =>
    [['init', '-q'], ['add', '-A'], ['commit', '-qm', message]].forEach((args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir }));
  commit(root, 'base');
  commit(legacy, 'old');
  return {
    root,
    legacy,
    terms: (...terms: string[]): void => {
      mkdirSync(join(root, '.factory'), { recursive: true });
      writeFileSync(join(root, '.factory/leak-terms.txt'), terms.map((t) => `${t}\n`).join(''));
    },
    guard: (files: Record<string, string>): { code: number | null; out: string } => {
      Object.entries(files).forEach(([path, content]) => {
        mkdirSync(join(root, path, '..'), { recursive: true });
        writeFileSync(join(root, path), content);
      });
      commit(root, 'step');
      const r = spawnSync('bash', [join(import.meta.dirname, '../gates/leak-guard.sh'), root, 'HEAD~1', legacy], { encoding: 'utf8' });
      assert.equal(r.stderr, '');
      assert.equal(readFileSync(join(root, '.factory/out/leak-guard.txt'), 'utf8'), r.stdout);
      return { code: r.status, out: r.stdout };
    },
  };
};

const hintsIn = (out: string): string[] => [...(out.split('HINT')[1] ?? '').matchAll(/^ +\d+ (\w+)$/gm)].map((m) => m[1]).sort();

test('leak-guard hints at names shared with the old application, whatever its language and folders are', () => {
  const { guard, legacy } = withLeakGuard({
    'shop/models.py': 'from enum import Enum\n\nclass OrderReminder(Model):\n    pass\n\nclass State(Enum):\n    IN_REVIEW = "r"\n',
    'tools/my import.go': 'type importJob struct {\n}\n',
    'app/Order.kt': 'enum class OrderState { LATE_LUNCH, DONE }\n',
    'lib/order.c': 'struct order_line {\n};\n#define MAX_LINES 3\n',
    'logo.bin': 'class BinaryThing\0',
  });
  writeFileSync(join(legacy, 'generated.py'), 'class BuildOutput:\n');
  const { code, out } = guard({
    'src/a.rs': 'struct OrderReminder; struct importJob; enum OrderState { X } struct order_line; struct BinaryThing; struct BuildOutput;\nconst IN_REVIEW; const LATE_LUNCH; const MAX_LINES; struct State; struct OrderReminders;\n',
  });
  assert.equal(code, 0, out);
  // Untracked and binary files don't count, nor do single words, constants in a file without an enum and longer names.
  assert.deepEqual(hintsIn(out), ['IN_REVIEW', 'LATE_LUNCH', 'OrderReminder', 'OrderState', 'importJob', 'order_line']);
});

test('leak-guard passes without hints when the old application has no such names', () => {
  const { guard } = withLeakGuard({ 'run.sh': 'echo hello\n' });
  const { code, out } = guard({ 'src/a.rs': 'struct OrderReminder;\n' });
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /HINT/);
});

test("leak-guard fails on general wording in every rewrite, and on the old stack's names only where the project lists them", () => {
  const { guard, terms } = withLeakGuard({ 'shop/models.py': 'class OrderReminder:\n' });
  const general = guard({ 'src/a.rs': '// Same as in the legacy app\n' });
  assert.equal(general.code, 1, general.out);
  assert.match(general.out, /src\/a\.rs:1: \[\(\?i\)\\blegacy\\b\] \/\/ Same as/);

  const other = guard({ 'src/a.rs': '// Like the Django view, the Spring bean in Java and the Angular component\n' });
  assert.equal(other.code, 0, other.out);

  terms('(?i)\\bdjango\\b', '#region');
  const own = guard({ 'src/b.rs': '//\n// Like the Django view\n', 'src/c.rs': '#region\n', 'django/a.rs': '\n' });
  assert.equal(own.code, 1, own.out);
  assert.match(own.out, /src\/b\.rs:2: \[\(\?i\)\\bdjango\\b\] \/\/ Like the Django view/);
  assert.match(own.out, /src\/c\.rs:1: \[#region\]/);
  assert.match(own.out, /django\/a\.rs:0: \[/);
  // The general list still counts.
  assert.equal(guard({ 'src/d.rs': '// As in the old app\n' }).code, 1);
});

test("leak-guard fails on a term that Perl can't read, and names it, whatever the change is", () => {
  const { guard, terms } = withLeakGuard({ 'a.py': '\n' });
  terms('fine', '(', '[a');
  const { code, out } = guard({ 'src/a.rs': 'struct A;\n' });
  assert.equal(code, 1, out);
  assert.match(out, /^FAIL: these terms are no valid Perl expressions/);
  assert.match(out, /`leakTerms`/);
  assert.deepEqual([...out.matchAll(/^ {2}\[(.*?)\] \w/gm)].map((m) => m[1]), ['(', '[a']);
});

test('starting over archives the history, zeroes state, cost and running time, and needs the branch name', () => {
  const work = mkdtempSync(join(tmpdir(), 'factory-reset-'));
  const p = {
    work,
    lock: join(work, '.lock'),
    target: join(work, 'target'),
    logs: join(work, 'logs'),
    out: join(work, 'target/.factory/out'),
    legacy: join(work, 'target/.factory/legacy'),
    legacySealed: join(work, '.legacy-sealed'),
    template: join(work, 'target/.factory/template'),
    state: join(work, 'state.json'),
    checkpoints: join(work, 'checkpoints.json'),
    costs: join(work, 'costs.jsonl'),
  } as Paths;
  const config = { target: { repo: 'o/r', branch: 'rewrite' } } as Config;
  mkdirSync(p.logs, { recursive: true });
  mkdirSync(p.out, { recursive: true });
  mkdirSync(p.legacySealed, { recursive: true });
  mkdirSync(p.template, { recursive: true });
  writeFileSync(join(p.logs, 'a-factory-scaffold.jsonl'), '{}\n');
  writeFileSync(join(p.out, 'verdict.json'), '{}');
  writeFileSync(join(p.legacySealed, 'BACKLOG-SOURCES.md'), '# map');
  writeFileSync(p.costs, '{"apiCost":1}\n');
  writeFileSync(join(work, 'journal.jsonl'), '{"at":"x","event":"merged"}\n');
  writeFileSync(join(work, 'runtime.json'), '{"runs":[{"start":0,"last":60000}]}');
  writeFileSync(p.state, JSON.stringify({ fixAttempts: { 12: 3 }, blocked: null }));

  const plan = resetPlan(config, p);
  assert.equal(plan.blocker, null);
  assert.deepEqual(plan.archive.map((f) => f.replace(`${work}/`, '')).sort(), ['.legacy-sealed/BACKLOG-SOURCES.md', 'costs.jsonl', 'journal.jsonl', 'logs', 'runtime.json', 'target/.factory/out'].sort());
  assert.throws(() => reset(config, p, 'main'), /type the branch name `rewrite`/);
  assert.equal(existsSync(p.costs), true);

  writeFileSync(join(work, '.lock'), String(process.pid));
  writeFileSync(join(work, 'journal.jsonl'), '{"at":"x","event":"implement"}\n');
  assert.match(resetPlan(config, p).blocker ?? '', /working/);
  writeFileSync(join(work, 'journal.jsonl'), '{"at":"x","event":"held","checkpoint":"scaffold"}\n');
  assert.equal(resetPlan(config, p).blocker, null);

  const archive = reset(config, p, 'rewrite');
  assert.deepEqual(readdirSync(archive).sort(), ['.legacy-sealed_BACKLOG-SOURCES.md', 'costs.jsonl', 'journal.jsonl', 'logs', 'runtime.json', 'target_.factory_out'].sort());
  assert.equal(existsSync(p.costs), false);
  // The newest state of the template is cloned then.
  assert.equal(existsSync(p.template), false);
  assert.deepEqual(readRuntime(p), []);
  assert.deepEqual(JSON.parse(readFileSync(p.state, 'utf8')), { fixAttempts: {}, blocked: null });
  // The running factory stays held until the owner resumes.
  assert.equal(currentHold({} as Config, p, null)?.id, 'pause');
  assert.equal(existsSync(p.out), true);
  assert.equal(readJournal(p, 5).map((e) => e.event).join(), 'reset');
});

test('starting over deletes only branches the factory creates', () => {
  ['factory/bootstrap-scaffold', 'openspec/f03-card-study/step-1.2', 'openspec/f12-x/requirements', 'openspec/migrate-f11-source-management/step-2.1'].forEach((b) =>
    assert.equal(FACTORY_BRANCH.test(b), true, b),
  );
  ['main', 'openspec/add-dark-mode/plan', 'factory/other', 'feature/f01-thing'].forEach((b) => assert.equal(FACTORY_BRANCH.test(b), false, b));
});

test('pipelineOf replays the journal into the factory floor', () => {
  const gates = { scaffold: [], inventory: [], requirements: [], plan: [], step: ['ci', 'comments', 'review', 'acceptance'], archive: [] } as Config['gates'];
  const ev = (event: string, data: Record<string, unknown> = {}) => ({ at: '2026-01-01T00:00:00Z', event, ...data });
  const authoring = [ev('implement', { item: 'F02', task: '1.2' })];
  assert.deepEqual(
    (({ stage, item, task, step }) => ({ stage, item, task, step }))(pipelineOf(authoring, gates)),
    { stage: 'implement', item: 'F02', task: '1.2', step: 'author' },
  );

  const gating = [
    ...authoring,
    ev('pr-opened', { pr: 7, title: 'f02-card-review - 1.2' }),
    ev('gating', { pr: 7, kind: 'step', title: 'f02-card-review - 1.2', url: 'u' }),
    ev('gate-started', { pr: 7, gate: 'ci' }),
    ev('gate-finished', { pr: 7, gate: 'ci', pass: true }),
    ev('gate-started', { pr: 7, gate: 'comments' }),
  ];
  const g = pipelineOf(gating, gates);
  assert.equal(g.step, 'gates');
  assert.equal(g.pr?.number, 7);
  assert.deepEqual(g.gates.map((x) => `${x.id}:${x.status}`), ['ci:pass', 'comments:running', 'review:pending', 'acceptance:pending']);
  assert.deepEqual(g.gates.map((x) => x.type), ['ci', 'check', 'agent', 'agent']);

  const failed = pipelineOf([...gating, ev('gate-finished', { pr: 7, gate: 'comments', pass: false }), ev('fixing', { pr: 7, attempt: 1, failed: ['comments'] })], gates);
  assert.equal(failed.step, 'fix');
  assert.deepEqual(failed.fix, { attempt: 1, failed: ['comments'] });
  assert.deepEqual(failed.gates.map((x) => x.status), ['pass', 'fail', 'skipped', 'skipped']);

  // Gating the same PR again after the fix keeps the attempt but starts the gates over.
  const again = pipelineOf([...gating, ev('fixing', { pr: 7, attempt: 1, failed: ['comments'] }), ev('fixed', { pr: 7 }), ev('gating', { pr: 7, kind: 'step', title: 'f02-card-review - 1.2' })], gates);
  assert.equal(again.fix?.attempt, 1);
  assert.ok(again.gates.every((x) => x.status === 'pending'));

  assert.equal(pipelineOf([...gating, ev('merged', { pr: 7 })], gates).step, 'merged');

  // Waiting for a free session keeps the stage and step; a pause requested meanwhile doesn't end the wait.
  const queued = [...authoring, { ...ev('session-queued', { agent: 'factory-implement' }), at: '2026-01-01T00:05:00Z' }];
  const waiting = pipelineOf([...queued, ev('pause-requested')], gates);
  assert.deepEqual([waiting.stage, waiting.step, waiting.queuedSince], ['implement', 'author', '2026-01-01T00:05:00Z']);
  const started = pipelineOf([...queued, ev('session-started', { agent: 'factory-implement' })], gates);
  assert.deepEqual([started.stage, started.step, started.queuedSince], ['implement', 'author', null]);
  // The factory was stopped during the wait, and began the stage again.
  assert.equal(pipelineOf([...queued, ...authoring], gates).queuedSince, null);
  const gateWaits = pipelineOf([...gating, ev('session-queued')], gates);
  assert.deepEqual([gateWaits.step, gateWaits.gates[1].status, gateWaits.queuedSince !== null], ['gates', 'running', true]);

  // Journals from before gates were journaled one by one: the running gate agent tells how far they got.
  const old = pipelineOf([...authoring, ev('gating', { pr: 7, kind: 'step', title: 'f02-card-review - 1.2' })], gates, 'factory-review-gate');
  assert.deepEqual(old.gates.map((x) => x.status), ['pass', 'pass', 'running', 'pending']);
});

test('bottlenecks: working time per activity, without waiting or stopped time, compared with the first items', () => {
  const at = (minute: number) => new Date(minute * 60_000).toISOString();
  // Ten items of one step PR and one archive PR; CI takes 4 minutes in the first five and 12 later.
  const journal = Array.from({ length: 10 }, (_, i) => {
    const t = i * 100;
    const ci = i < 5 ? 4 : 12;
    const id = `f${String(i + 1).padStart(2, '0')}-cards`;
    return [
      { at: at(t), event: 'implement', item: id.slice(0, 3).toUpperCase(), task: '1.1' },
      { at: at(t + 2), event: 'pause-requested' },
      { at: at(t + 5), event: 'gating', pr: i, kind: 'step', title: `${id} - 1.1 - Add` },
      { at: at(t + 5), event: 'gate-started', pr: i, gate: 'ci' },
      { at: at(t + 5 + ci), event: 'gate-finished', pr: i, gate: 'ci', pass: true },
      { at: at(t + 5 + ci), event: 'merged', pr: i, title: `${id} - 1.1 - Add` },
      { at: at(t + 5 + ci), event: 'held', checkpoint: 'pause' },
      { at: at(t + 40), event: 'gating', pr: 100 + i, kind: 'archive', title: `${id} - archive` },
      { at: at(t + 40), event: 'gate-started', pr: 100 + i, gate: 'ci' },
      { at: at(t + 43), event: 'gate-finished', pr: 100 + i, gate: 'ci', pass: true },
      { at: at(t + 43), event: 'merged', pr: 100 + i, title: `${id} - archive` },
      { at: at(t + 43), event: 'held', checkpoint: 'pause' },
    ];
  }).flat();
  const b = bottlenecksOf(journal, [{ start: 0, last: 2000 * 60_000 }]);
  assert.deepEqual([b?.baseline[0], b?.recent[0], b?.recent.at(-1)], ['F01', 'F06', 'F10']);
  assert.deepEqual(
    b?.rows.filter((r) => r.ms > 0).map((r) => [r.activity, r.ms / 60_000, r.runs, r.medianMs / 60_000, (r.baselineMedianMs ?? 0) / 60_000]),
    [['ci-step', 60, 5, 12, 4], ['implement', 25, 5, 5, 5], ['ci-specs', 15, 5, 3, 3]],
  );
  assert.equal(b?.totalMs, 100 * 60_000);
  assert.deepEqual([b?.items[0].merged, b?.items[0].perPr['ci-step']], [2, 2 * 60_000]);

  // The process was stopped from minute 2 to 4 of the first implement run.
  const stopped = bottlenecksOf(journal, [{ start: 0, last: 2 * 60_000 }, { start: 4 * 60_000, last: 2000 * 60_000 }]);
  assert.equal(stopped?.items[0].perPr.implement, 1.5 * 60_000);
  assert.equal(bottlenecksOf([], []), null);
});

test('bottlenecks leave out the wait for a free session, and count a session that waited as one run', () => {
  const at = (minute: number) => new Date(minute * 60_000).toISOString();
  const journal = [
    { at: at(0), event: 'implement', item: 'F01', task: '1.1' },
    { at: at(0), event: 'session-queued', agent: 'factory-implement' },
    { at: at(10), event: 'pause-requested' },
    { at: at(30), event: 'session-started', agent: 'factory-implement' },
    // It failed after 5 minutes and had to wait again for its retry.
    { at: at(35), event: 'session-queued', agent: 'factory-implement' },
    { at: at(50), event: 'session-started', agent: 'factory-implement' },
    { at: at(57), event: 'gating', pr: 1, kind: 'step', title: 'f01-cards - 1.1 - Add' },
    { at: at(57), event: 'gate-started', pr: 1, gate: 'review' },
    { at: at(57), event: 'session-queued', agent: 'factory-review-gate' },
    { at: at(60), event: 'session-started', agent: 'factory-review-gate' },
    { at: at(64), event: 'gate-finished', pr: 1, gate: 'review', pass: true },
    { at: at(64), event: 'merged', pr: 1, title: 'f01-cards - 1.1 - Add' },
  ];
  const b = bottlenecksOf(journal, [{ start: 0, last: 100 * 60_000 }]);
  assert.deepEqual(
    b?.rows.filter((r) => r.ms > 0).map((r) => [r.activity, r.ms / 60_000, r.runs]),
    [['implement', 12, 1], ['agent-gates', 4, 1]],
  );
  assert.equal(b?.totalMs, 16 * 60_000);
});
