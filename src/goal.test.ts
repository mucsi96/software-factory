import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { Factory, Project } from './config.ts';
import { loadFactory } from './config.ts';
import { ensureBranch, syncBranch } from './git.ts';
import { readJournal } from './progress.ts';
import { projectPaths, saveProject } from './projects.ts';
import { must } from './sh.ts';

const ROOT = join(import.meta.dirname, '..');
const WORK = 'factory/film-search';
const ROADMAP = 'openspec/roadmaps/film-search.md';

const git = (cwd: string, ...args: string[]): string => must('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], cwd);

const put = (dir: string, files: Record<string, string>): void =>
  Object.entries(files).forEach(([file, content]) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  });

/** A repository on a local "GitHub" with a default branch and a release branch. */
const repository = (dir: string): string => {
  const hub = join(dir, 'hub/o/films.git');
  const seed = join(dir, 'seed');
  [hub, seed].forEach((d) => mkdirSync(d, { recursive: true }));
  git(hub, 'init', '-q', '--bare', '-b', 'main');
  git(seed, 'init', '-q', '-b', 'main');
  put(seed, { 'README.md': 'films', 'src/app.ts': 'app', LICENSE: 'MIT' });
  git(seed, 'add', '-A');
  git(seed, 'commit', '-qm', 'first');
  git(seed, 'push', '-q', hub, 'main', 'main:release/1');
  put(seed, { 'src/new.ts': 'new' });
  git(seed, 'add', '-A');
  git(seed, 'commit', '-qm', 'second');
  git(seed, 'push', '-q', hub, 'main');
  return hub;
};

test('the work branch of a goal starts from its base branch with everything in it, once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-goal-'));
  try {
    const hub = repository(dir);
    git(dir, 'clone', '-q', hub, 'target');
    const target = join(dir, 'target');
    const head = (branch: string): string => git(hub, 'rev-parse', branch);
    const main = head('main');

    assert.equal(ensureBranch(target, WORK, 'release/1', 'full'), true);
    assert.equal(head(WORK), head('release/1'));
    syncBranch(target, WORK);
    assert.deepEqual([git(target, 'branch', '--show-current'), existsSync(join(target, 'src/app.ts')), existsSync(join(target, 'src/new.ts'))], [WORK, true, false]);

    // It exists now, so it stays as it is; so does the default branch as a work branch.
    assert.equal(ensureBranch(target, WORK, 'main', 'full'), false);
    assert.equal(ensureBranch(target, 'main', 'main', 'full'), false);
    assert.deepEqual([head(WORK), head('main')], [head('release/1'), main]);
    assert.throws(() => ensureBranch(target, 'factory/other', 'gone', 'full'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** `gh` for one repository: pull requests in a file, branches in the local one. */
const GH = String.raw`#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
const { DIR } = process.env;
const hub = DIR + '/hub/o/films.git';
const args = process.argv.slice(2);
appendFileSync(DIR + '/gh-calls', args.join(' ') + '\n');
const file = DIR + '/prs.json';
const prs = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
const save = () => writeFileSync(file, JSON.stringify(prs));
const option = (name) => args[args.indexOf(name) + 1];
const pr = prs.find((p) => String(p.number) === args[2]);
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, stdio: 'pipe' });
const command = args.slice(0, 2).join(' ');
if (command === 'repo clone') git(DIR, 'clone', '-q', hub, args[3]);
else if (command === 'pr list') console.log(JSON.stringify(prs.filter((p) => p.state === option('--state').toUpperCase())));
else if (command === 'pr create') {
  prs.push({ number: prs.length + 1, title: option('--title'), headRefName: option('--head'), baseRefName: option('--base'), url: 'u', state: 'OPEN' });
  save();
} else if (command === 'pr checkout') {
  git(process.cwd(), 'fetch', '-q', 'origin');
  git(process.cwd(), 'switch', '-q', '--force-create', pr.headRefName, 'origin/' + pr.headRefName);
} else if (command === 'pr view') console.log({ mergeable: 'MERGEABLE', baseRefName: pr.baseRefName, state: pr.state }[option('--json')]);
else if (command === 'pr checks') console.log(JSON.stringify([{ name: 'test', bucket: 'pass' }]));
else if (command === 'pr merge') {
  const dir = mkdtempSync(DIR + '/merge-');
  git(dir, 'clone', '-q', '-b', pr.baseRefName, hub, '.');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'merge', 'origin/' + pr.headRefName);
  git(dir, 'push', '-q', 'origin', pr.baseRefName, ':' + pr.headRefName);
  pr.state = 'MERGED';
  save();
} else if (command === 'api graphql') {
  const none = { nodes: [] };
  console.log(JSON.stringify({ data: { repository: { pullRequest: { number: 1, url: 'u', createdAt: 'x', reviewThreads: none, comments: none, reviews: none } } } }));
} else if (command !== 'pr comment') { console.error('unexpected: ' + args.join(' ')); process.exit(1); }
`;

/** Every agent: authors push the files that stand for their work and open a pull request; gates pass. */
const OPENCODE = String.raw`#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
const { DIR } = process.env;
const args = process.argv.slice(2);
const agent = args[args.indexOf('--agent') + 1];
const prompt = args.at(-1);
appendFileSync(DIR + '/sessions.jsonl', JSON.stringify({ agent, prompt }) + '\n');
const run = (cmd, ...a) => execFileSync(cmd, a, { stdio: 'pipe' });
const git = (...a) => run('git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a);
const roadmap = '${ROADMAP}', change = 'openspec/changes/f01-film-search';
const work = {
  'factory-goal-roadmap': ['factory/bootstrap-roadmap', 'factory-bootstrap - roadmap', () => {
    mkdirSync('openspec/roadmaps', { recursive: true });
    writeFileSync('openspec/config.yaml', 'schema: spec-driven\n');
    writeFileSync(roadmap, '- [ ] **F01 \`film-search\` (new)** - Search films.\n');
  }],
  'factory-goal-plan': ['openspec/f01-film-search/plan', 'f01-film-search - plan', () => {
    mkdirSync(change, { recursive: true });
    writeFileSync(change + '/tasks.md', '- [ ] 1.1 Search\n');
  }],
  'factory-goal-implement': ['openspec/f01-film-search/step-1.1', 'f01-film-search - 1.1 - Search', () => {
    git('rm', '-q', 'test/old.test.ts');
    writeFileSync('src/search.ts', 'search');
    writeFileSync(change + '/tasks.md', '- [x] 1.1 Search\n');
  }],
  'factory-goal-archive': ['openspec/f01-film-search/archive', 'f01-film-search - archive', () => {
    mkdirSync('openspec/changes/archive', { recursive: true });
    renameSync(change, 'openspec/changes/archive/2026-12-29-f01-film-search');
  }],
}[agent];
if (work) {
  const [branch, title, change] = work;
  git('switch', '-q', '-c', branch);
  change();
  git('add', '-A');
  git('commit', '-qm', title);
  git('push', '-q', 'origin', branch);
  run('gh', 'pr', 'create', '--title', title, '--head', branch, '--base', '${WORK}');
} else writeFileSync('.factory/out/verdict.json', JSON.stringify({ verdict: 'pass', summary: 'ok', findings: [] }));
`;

type Session = { agent: string; prompt: string };

test('a goal is delivered on its work branch: roadmap, checkpoint, plan, step and archive, each through its gates', { timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-goal-'));
  try {
    const hub = repository(dir);
    const seed = join(dir, 'seed');
    put(seed, { 'test/old.test.ts': 'old' });
    git(seed, 'add', '-A');
    git(seed, 'commit', '-qm', 'third');
    git(seed, 'push', '-q', hub, 'main');
    const main = git(hub, 'rev-parse', 'main');

    put(dir, { 'bin/gh': GH, 'bin/opencode': OPENCODE, 'bin/openspec': '#!/bin/sh\n', 'bin/package.json': '{"type":"module"}' });
    ['gh', 'opencode', 'openspec'].forEach((name) => chmodSync(join(dir, 'bin', name), 0o755));
    ['gates', 'templates'].forEach((d) => cpSync(join(ROOT, d), join(dir, d), { recursive: true }));
    // The real defaults, so that this also checks the gates and the checkpoint of factory.json.
    const settings = JSON.parse(readFileSync(join(ROOT, 'factory.json'), 'utf8')) as object;
    writeFileSync(join(dir, 'factory.json'), JSON.stringify({ ...settings, minFreeDiskGb: 0 }));
    const factory: Factory = loadFactory(join(dir, 'factory.json'));
    const project: Project = { workflow: 'goal', target: { repo: 'o/films', branch: WORK }, goal: 'Visitors find films.', baseBranch: 'main' };
    saveProject(factory, 'film-search', project);
    const paths = projectPaths(factory, 'film-search');

    const env = { ...process.env, DIR: dir, PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` };
    const cli = (command: string): void => {
      const r = spawnSync('node', [join(ROOT, 'src/factory.ts'), command, '--config', join(dir, 'factory.json')], { encoding: 'utf8', timeout: 60_000, env });
      assert.equal(r.status, 0, r.stderr + r.stdout);
    };
    const outcome = (): unknown => {
      cli('once');
      const errors = readJournal(paths, 50).filter((e) => e.event === 'cycle-error');
      assert.deepEqual(errors, []);
      return readJournal(paths, 1)[0].outcome;
    };
    const sessions = (): Session[] => readFileSync(join(dir, 'sessions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Session);

    // The roadmap's session, then its gates and merge, then the checkpoint.
    assert.deepEqual([outcome(), outcome(), outcome()], ['continue', 'continue', 'held']);
    assert.deepEqual(sessions().map((s) => s.agent), ['factory-goal-roadmap', 'factory-goal-plan-gate']);
    assert.match(String(readJournal(paths, 2)[0].reason), /openspec\/roadmaps\/film-search\.md/);
    // Only the repository itself is cloned, and it gets nothing of a rewrite.
    assert.deepEqual([paths.template, paths.legacy, paths.legacySealed, join(paths.target, '.factory/templates')].filter(existsSync), []);
    assert.equal(readFileSync(join(dir, 'gh-calls'), 'utf8').match(/^repo clone/gm)?.length, 1);

    cli('resume');
    assert.deepEqual(Array.from({ length: 7 }, outcome), [...Array.from({ length: 6 }, () => 'continue'), 'done']);
    assert.deepEqual(sessions().slice(2).map((s) => s.agent), [
      'factory-goal-plan', 'factory-goal-plan-gate',
      'factory-goal-implement', 'factory-goal-review-gate', 'factory-goal-acceptance-gate',
      'factory-goal-archive',
    ]);
    sessions().forEach(({ agent, prompt }) => {
      assert.match(prompt, /<goal>\nVisitors find films\.\n<\/goal>/, agent);
      assert.match(prompt, /factory\/film-search/, agent);
    });
    const gates = readJournal(paths, Infinity).filter((e) => e.event === 'gate-finished');
    assert.deepEqual(gates.map((e) => [e.pr, e.gate, e.pass]), [
      [1, 'ci', true], [1, 'plan', true], [1, 'comments', true],
      [2, 'ci', true], [2, 'plan', true], [2, 'comments', true],
      // The deleted test is reported, not refused.
      [3, 'ci', true], [3, 'test-guard', true], [3, 'review', true], [3, 'acceptance', true], [3, 'comments', true],
      [4, 'ci', true], [4, 'openspec-validate', true], [4, 'comments', true],
    ]);
    assert.match(readFileSync(join(dir, 'gh-calls'), 'utf8'), /REPORT: test files were deleted or moved/);

    // Everything is on the work branch, and nothing on the default branch.
    assert.equal(git(hub, 'show', `${WORK}:src/search.ts`), 'search');
    assert.equal(git(hub, 'show', `${WORK}:README.md`), 'films');
    assert.equal(git(hub, 'rev-parse', 'main'), main);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
