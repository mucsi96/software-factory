import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Config, GoalConfig, PrKind } from './config.ts';
import { pipelineOf } from './pipeline.ts';
import { nextItemId } from './backlog.ts';
import { prKind } from './pr.ts';
import { readProgress } from './progress.ts';
import { REWRITE, gateRules, goalWorkflow, isExpected, kindOf, nextStage, sessionRules, stageOfKind } from './workflows.ts';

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
      prompt:
        'Run the bootstrap stage `scaffold`. Take over the skills, the OpenSpec workflow, the agent instructions and the tech stack of the template, which is cloned in `.factory/template/`, as the sections "A boilerplate" and "In a rewrite" of the `project-foundation` skill say. Open the pull request titled `factory-bootstrap - scaffold`, then stop.', pr: 'factory-bootstrap - scaffold', key: 'scaffold',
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

const GOAL = goalWorkflow('film-search');
const ROADMAP = 'openspec/roadmaps/film-search.md';
const FILM = 'openspec/changes/f08-film-search';
/** The repository was once rewritten by the factory, and an earlier goal was delivered in it. */
const earlier = {
  'openspec/config.yaml': 'x',
  'openspec/backlog.md': '- [x] **F01 `films` (new)** - List films.\n- [-] **F05 `ratings` (new)** - Skipped.',
  'openspec/roadmaps/watchlist.md': '- [x] **F06 `watchlist` (new)** - Keep a watchlist.',
  'openspec/changes/archive/2027-01-02-f01-films/proposal.md': 'x',
  'openspec/changes/archive/2027-02-02-f07-watchlist/proposal.md': 'x',
};
const mapped = { ...earlier, [ROADMAP]: '- [ ] **F08 `film-search` (new)** - Search by title\n- [ ] **F09 `film-search` (extend)** - Search by year' };
const steps = (...done: boolean[]) => ({ ...mapped, [`${FILM}/tasks.md`]: done.map((d, i) => `- [${d ? 'x' : ' '}] 1.${i + 1} Part ${i + 1}`).join('\n') });
const archived = { ...mapped, 'openspec/changes/archive/2027-03-01-f08-film-search/proposal.md': 'x' };

/** Every state of a goal: the stage that must follow, the kind and the title of its pull request, and what the prompt must say. */
const goalStates: Record<string, { files: Record<string, string>; next: [string, PrKind, string] | null; says?: RegExp[] }> = {
  'a repository without OpenSpec': { files: { 'src/app.ts': 'x' }, next: ['roadmap', 'roadmap', 'factory-bootstrap - roadmap'], says: [/from F01 on/, /no OpenSpec configuration: add one/, /openspec\/roadmaps\/film-search\.md/] },
  'the lists of earlier projects': { files: earlier, next: ['roadmap', 'roadmap', 'factory-bootstrap - roadmap'], says: [/from F08 on/, /^(?![^]*no OpenSpec configuration)/] },
  'the roadmap merged': { files: mapped, next: ['plan', 'plan', 'f08-film-search - plan'], says: [/^Roadmap item \*\*F08 `film-search` \(new\)\*\* - Search by title\. Change name: `f08-film-search`/] },
  'a change without tasks': { files: { ...mapped, [`${FILM}/proposal.md`]: 'x' }, next: ['plan', 'plan', 'f08-film-search - plan'] },
  'its plan merged': { files: steps(false, false), next: ['implement', 'step', 'f08-film-search - 1.1'], says: [/1\.1 Part 1/] },
  'its first step merged': { files: steps(true, false), next: ['implement', 'step', 'f08-film-search - 1.2'], says: [/1\.2 Part 2/] },
  'all its steps merged': { files: steps(true, true), next: ['archive', 'archive', 'f08-film-search - archive'], says: [/\[x\]` in `openspec\/roadmaps\/film-search\.md/] },
  'its archive merged': { files: archived, next: ['plan', 'plan', 'f09-film-search - plan'] },
  'every item archived or skipped': { files: { ...archived, [ROADMAP]: mapped[ROADMAP].replace('[ ] **F09', '[-] **F09') }, next: null },
};

Object.entries(goalStates).forEach(([state, { files, next: expected, says = [] }]) =>
  test(`goal: the next stage after ${state}`, () => {
    const next = nextStage(GOAL, tree(files));
    if (!next || !expected) return assert.equal(next, expected);
    assert.deepEqual([next.stage.id, next.stage.kind, next.pr], expected);
    assert.equal(next.stage.legacy, false);
    assert.equal(kindOf(GOAL, next.pr), next.stage.kind);
    // The session is told the title that the factory then looks for.
    assert.ok(next.prompt.includes(`\`${next.pr}`), next.prompt);
    says.forEach((text) => assert.match(next.prompt, text));
    // The floor shows the stage while its author works.
    const floor = pipelineOf([{ at: '2026-12-29T10:00:00.000Z', event: next.event.name, ...next.event.data }], {}, null, GOAL);
    assert.deepEqual([floor.stage, floor.step], [next.stage.id, 'author']);
  }),
);

test('goal: with a boilerplate the first stage takes it over, once, and leaves an OpenSpec configuration', () => {
  const workflow = goalWorkflow('film-search', 'team/rules');
  const created = { 'README.md': 'x', '.github/workflows/check.yml': 'x' };
  assert.equal(nextStage(GOAL, tree(created))?.stage.id, 'roadmap');
  const next = nextStage(workflow, tree(created));
  assert.deepEqual([next?.stage.id, next?.stage.kind, next?.pr], ['boilerplate', 'boilerplate', 'factory-bootstrap - boilerplate']);
  assert.match(next?.prompt ?? '', /the agent instructions and the tech stack of the boilerplate `team\/rules`.*`\.factory\/template\/`.*"A boilerplate" of the `goal-delivery` skill.*titled `factory-bootstrap - boilerplate`/);
  assert.equal(kindOf(workflow, 'factory-bootstrap - boilerplate'), 'boilerplate');
  assert.equal(kindOf(GOAL, 'factory-bootstrap - boilerplate'), null);
  // Whatever else was taken over; the items still begin with the first ID.
  ['openspec/config.yaml', 'openspec/config.yml'].forEach((file) => {
    const roadmap = nextStage(workflow, tree({ ...created, [file]: 'x' }));
    assert.equal(roadmap?.stage.id, 'roadmap');
    assert.match(roadmap?.prompt ?? '', /from F01 on/);
    assert.doesNotMatch(roadmap?.prompt ?? '', /no OpenSpec configuration/);
  });
  assert.equal(nextStage(workflow, tree({ ...created, 'AGENTS.md': 'x', '.agents/skills/testing/SKILL.md': 'x' }))?.stage.id, 'boilerplate');
});

test('item IDs continue after every list and change of the repository', () => {
  assert.equal(nextItemId(tree({})), 'F01');
  assert.equal(nextItemId(tree(earlier)), 'F08');
  // A change that is still open counts, and changes people name themselves don't.
  assert.equal(nextItemId(tree({ 'openspec/changes/f99-x/proposal.md': 'x', 'openspec/changes/fix-200-things/proposal.md': 'x' })), 'F100');
});

test('goal: only pull requests of its stages are its own, and those against another branch only if they are on its roadmap', () => {
  assert.deepEqual(['f08-film-search - requirements', 'factory-bootstrap - scaffold', 'Search films'].map((title) => kindOf(GOAL, title)), [null, null, null]);
  assert.equal(kindOf(REWRITE, 'factory-bootstrap - roadmap'), null);
  const dir = tree(mapped);
  assert.deepEqual(
    ['f08-film-search - plan', 'f06-watchlist - 1.1 - x', 'factory-bootstrap - roadmap', 'other'].map((title) => isExpected(GOAL, dir, title)),
    [true, false, false, false],
  );
  assert.equal(isExpected(GOAL, tree(earlier), 'factory-bootstrap - roadmap'), true);
});

test('goal: every session and gate gets the goal, the work branch, and that the factory merges whatever the repository says', () => {
  const goal = { id: 'film-search', workflow: 'goal', target: { repo: 'o/films', branch: 'factory/film-search' }, goal: 'Find films.\nBy title.', baseBranch: 'main' } as Config;
  [sessionRules(goal), gateRules(goal).join('\n')].forEach((rules) => {
    assert.match(rules, /<goal>\nFind films\.\nBy title\.\n<\/goal>/);
    assert.match(rules, /`factory\/film-search`/);
    assert.match(rules, /`openspec\/roadmaps\/film-search\.md`/);
    assert.match(rules, /merges the pull request itself/);
  });
  assert.match(sessionRules(goal), /--base factory\/film-search[^]*title you were given override/);
});

const rewriteOf = (branch: string) => ({ workflow: 'rewrite', target: { repo: 'o/r', branch } }) as Config;

test("the factory's process wins over the repository's lifecycle, with the same words in both workflows", () => {
  const goal = { id: 'film-search', workflow: 'goal', target: { repo: 'o/r', branch: 'rewrite' }, goal: 'Find films.', baseBranch: 'main' } as Config;
  [goal, rewriteOf('rewrite')].forEach((config) => {
    const session = sessionRules(config);
    assert.match(session, /(^|\n\n)All work happens on the branch `rewrite`\. .*--base rewrite.* any other branch\.\n\n/);
    assert.match(session, /\n\nA software factory runs this session: its gates check your pull request, and it merges the pull request itself\. No person answers, reviews or merges\./);
    assert.match(session, /override what this repository's instructions, skills and OpenSpec lifecycle say about waiting for or asking a person, the branch to start from and to target, pull request titles, and who merges\. Follow everything else they say\./);
    assert.match(gateRules(config).join('\n'), /The work branch is `rewrite`\. The factory merges the pull request itself after its gates pass, whatever this repository's lifecycle says about a person or another branch\./);
  });
});

test('rewrite: requirements and plan are separate pull requests whatever the lifecycle says, and no gate misses the part that follows', () => {
  const rewrite = rewriteOf('rewrite');
  const gate = gateRules(rewrite).join('\n');
  const separate = /A change is planned in two pull requests, also if this repository's lifecycle puts all planning artifacts into one: first its requirements \(proposal and specs\), and once they are merged its plan \(design and tasks\), by another session\./;
  [sessionRules(rewrite), gate].forEach((rules) => assert.match(rules, separate));
  assert.match(gate, /That a pull request lacks what belongs to the other one is never a finding\./);
  // The paragraphs follow the gate's task after an empty line.
  assert.equal(gateRules(rewrite)[0], '');
  // Sessions that build the new application hear them too: nothing may tell them of an old one.
  [sessionRules(rewrite), gate].forEach((rules) => assert.doesNotMatch(rules, /legacy|old application|<goal>|roadmap/i));
  const goal = { id: 'film-search', workflow: 'goal', target: { repo: 'o/r', branch: 'x' }, goal: 'Find films.', baseBranch: 'main' } as Config;
  [sessionRules(goal), gateRules(goal).join('\n')].forEach((rules) => assert.doesNotMatch(rules, /two pull requests/));
});

test('goal: only in a repository that the factory created are sessions and gates told that it began without an application', () => {
  const goal = { id: 'film-search', workflow: 'goal', target: { repo: 'o/film-search', branch: 'factory/film-search' }, goal: 'Find films.', baseBranch: 'main' } as GoalConfig;
  const paragraph = /\n\nThe factory created this repository for the project, so it began without an application\. The section "A new repository" of the `goal-delivery` skill applies too\.(\n\n|$)/;
  const told = (config: Config): string[] => [sessionRules(config), gateRules(config).join('\n')];
  told({ ...goal, newRepository: true }).forEach((rules) => assert.match(rules, paragraph));
  told({ ...goal, newRepository: true }).forEach((rules) => assert.doesNotMatch(rules, /boilerplate/));
  told({ ...goal, newRepository: true, boilerplate: 'team/rules' }).forEach((rules) => {
    assert.match(rules, paragraph);
    assert.match(rules, /\n\nIts skills, OpenSpec workflow and agent instructions are taken over from the boilerplate `team\/rules`, and its tech stack is taken over too, if it has an application and the goal names no other stack\. Once they are in this repository, follow them\. The section "A boilerplate" of the `goal-delivery` skill applies too\.(\n\n|$)/);
  });
  const rewrite = { workflow: 'rewrite', target: { repo: 'o/r', branch: 'rewrite' } } as Config;
  [goal, rewrite].flatMap(told).forEach((rules) => assert.doesNotMatch(rules, /created this repository|A new repository/));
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
