import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { Factory, GoalConfig, Paths, Project } from './config.ts';
import { loadFactory } from './config.ts';
import { handOver } from './final.ts';
import { ensureBranch, syncBranch } from './git.ts';
import { describePlan, reset, resetPlan } from './reset.ts';
import { phaseOf } from './overview.ts';
import type { JournalEvent } from './progress.ts';
import { readJournal } from './progress.ts';
import { loadProject, projectPaths, saveProject } from './projects.ts';
import { must } from './sh.ts';
import { journal, loadState, saveState } from './state.ts';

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

/**
 * `gh` for one repository at a time: pull requests in a file, branches in the local one. `renamed.json` has the new names of
 * repositories, `refuse-create` GitHub's answer to a creation, and `pre-receive` becomes the hook of a created repository.
 */
const GH = String.raw`#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
const { DIR } = process.env;
const args = process.argv.slice(2);
const repo = /(?:--repo |^repo \w+ |repos\/)(o\/[\w-]+)/.exec(args.join(' '))?.[1] ?? process.env.REPO ?? 'o/films';
const at = (name) => DIR + '/hub/' + name + '.git';
const renamed = existsSync(DIR + '/renamed.json') ? JSON.parse(readFileSync(DIR + '/renamed.json', 'utf8')) : {};
const fullName = existsSync(at(repo)) ? repo : renamed[repo] ?? repo;
const hub = at(fullName);
appendFileSync(DIR + '/gh-calls', args.join(' ') + '\n');
const file = DIR + '/prs.json';
const prs = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
const save = () => writeFileSync(file, JSON.stringify(prs));
const option = (name) => args[args.indexOf(name) + 1];
const pr = prs.find((p) => String(p.number) === args[2]);
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, stdio: 'pipe' });
const command = args.slice(0, 2).join(' ');
if (command === 'repo clone' && !existsSync(hub)) { console.error('GraphQL: Not Found\n(repository)'); process.exit(1); }
else if (command === 'repo clone') git(DIR, 'clone', '-q', hub, args[3]);
else if (command === 'repo create') {
  const fail = (message) => { console.error(message); process.exit(1); };
  if (existsSync(DIR + '/refuse-create')) fail(readFileSync(DIR + '/refuse-create', 'utf8'));
  if (existsSync(at(repo))) fail('GraphQL: Name already exists on this account (createRepository)');
  mkdirSync(at(repo), { recursive: true });
  git(at(repo), 'init', '-q', '--bare', '-b', 'main');
  if (existsSync(DIR + '/pre-receive')) copyFileSync(DIR + '/pre-receive', at(repo) + '/hooks/pre-receive');
  console.log('https://github.com/' + repo);
}
else if (command === 'pr list') {
  const wanted = (p) => ['all', p.state.toLowerCase()].includes(option('--state'))
    && (!args.includes('--head') || p.headRefName === option('--head')) && (!args.includes('--base') || p.baseRefName === option('--base'));
  // An open pull request follows its branch.
  prs.filter((p) => p.state === 'OPEN' && !p.isCrossRepository).forEach((p) => { p.headRefOid = git(hub, 'rev-parse', p.headRefName).toString().trim(); });
  save();
  console.log(JSON.stringify(prs.filter(wanted)));
}
else if (command === 'pr create') {
  const number = prs.length + 1, url = 'https://github.com/' + repo + '/pull/' + number;
  prs.push({ number, title: option('--title'), body: option('--body'), headRefName: option('--head'), baseRefName: option('--base'), url, state: 'OPEN', isCrossRepository: false, headRefOid: git(hub, 'rev-parse', option('--head')).toString().trim() });
  save();
  console.log(url);
} else if (command === 'pr edit') {
  pr.body = option('--body');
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
} else if (command === 'pr close') {
  pr.state = 'CLOSED';
  save();
} else if (args[0] === 'api') {
  const [path, query] = args.find((a) => a.startsWith('repos/')).replace('repos/' + repo, '').split('?');
  const missing = () => { console.error('gh: Not Found (HTTP 404)'); process.exit(1); };
  const read = (...a) => { try { return git(hub, ...a).toString(); } catch { return missing(); } };
  const [, prefix] = /^\/git\/matching-refs\/(.+)/.exec(path) ?? [], [, ref] = /^\/git\/refs?\/(.+)/.exec(path) ?? [], [, name] = /^\/contents\/(.+)/.exec(path) ?? [];
  if (!existsSync(hub)) missing();
  else if (!path) console.log(JSON.stringify({ full_name: fullName, default_branch: 'main', archived: false, permissions: { push: true } }));
  else if (prefix) console.log(JSON.stringify(read('for-each-ref', '--format=%(refname)').split('\n').filter((r) => r.startsWith('refs/' + prefix)).map((r) => ({ ref: r }))));
  else if (name) console.log(JSON.stringify({ content: Buffer.from(read('show', decodeURIComponent(query.replace('ref=', '')) + ':' + name)).toString('base64') }));
  else if (args.includes('DELETE')) {
    read('update-ref', '-d', 'refs/' + ref);
    // Like GitHub, which closes the pull requests from and to a deleted branch.
    const branch = ref.replace('heads/', '');
    prs.filter((p) => p.state === 'OPEN' && (p.baseRefName === branch || (p.headRefName === branch && !p.isCrossRepository))).forEach((p) => { p.state = 'CLOSED'; });
    save();
  } else { read('rev-parse', '--verify', 'refs/' + ref); console.log('{}'); }
} else if (command === 'repo view') console.log(repo);
else if (command !== 'pr comment') { console.error('unexpected: ' + args.join(' ')); process.exit(1); }
`;

/**
 * Every agent: authors push the files that stand for their work and open a pull request; gates pass, unless `fail-gate.json`
 * names the agent and its finding, once. The fix session keeps the findings it starts with in `findings.md`.
 */
const OPENCODE = String.raw`#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
const { DIR } = process.env;
const args = process.argv.slice(2);
const agent = args[args.indexOf('--agent') + 1];
const prompt = args.at(-1);
appendFileSync(DIR + '/sessions.jsonl', JSON.stringify({ agent, prompt, template: existsSync('.factory/template') }) + '\n');
const run = (cmd, ...a) => execFileSync(cmd, a, { stdio: 'pipe' });
const git = (...a) => run('git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a);
const roadmap = '${ROADMAP}', name = /Change name: .([a-z0-9-]+)/.exec(prompt)?.[1], change = 'openspec/changes/' + name;
const base = /--base ([\w/-]+)/.exec(prompt)?.[1];
const work = {
  'factory-scaffold': ['factory/bootstrap-scaffold', 'factory-bootstrap - scaffold', () => {
    cpSync('.factory/template/AGENTS.md.reference', 'AGENTS.md');
    mkdirSync('openspec');
    writeFileSync('openspec/config.yaml', 'schema: spec-driven\n');
  }],
  'factory-inventory': ['factory/bootstrap-inventory', 'factory-bootstrap - inventory', () => {
    writeFileSync('openspec/backlog.md', '- [ ] **F01 \`recipe-list\` (new)** - See all recipes.\n');
  }],
  'factory-goal-boilerplate': ['factory/bootstrap-boilerplate', 'factory-bootstrap - boilerplate', () => {
    cpSync('.factory/template/AGENTS.md.reference', 'AGENTS.md');
    cpSync('.factory/template/package.json', 'package.json');
    rmSync('.github/workflows/check.yml');
    const pipeline = readFileSync('.factory/template/.github/workflows/pipeline.yml', 'utf8');
    writeFileSync('.github/workflows/pipeline.yml', pipeline.replace('  deploy:\n', "  deploy:\n    if: vars.DEPLOY_ENABLED == 'true'\n"));
    mkdirSync('openspec');
    writeFileSync('openspec/config.yaml', 'schema: spec-driven\n');
  }],
  'factory-goal-roadmap': ['factory/bootstrap-roadmap', 'factory-bootstrap - roadmap', () => {
    mkdirSync('openspec/roadmaps', { recursive: true });
    writeFileSync('openspec/config.yaml', 'schema: spec-driven\n');
    writeFileSync(roadmap, '- [ ] **F01 \`film-search\` (new)** - Search films.\n');
  }],
  'factory-goal-plan': ['openspec/' + name + '/plan', name + ' - plan', () => {
    mkdirSync(change, { recursive: true });
    writeFileSync(change + '/tasks.md', '- [ ] 1.1 Search\n');
  }],
  'factory-goal-implement': ['openspec/' + name + '/step-1.1', name + ' - 1.1 - Search', () => {
    git('rm', '-q', '--ignore-unmatch', 'test/old.test.ts');
    mkdirSync('src', { recursive: true });
    writeFileSync('src/' + (name === 'f01-film-search' ? 'search' : name) + '.ts', 'search');
    writeFileSync(change + '/tasks.md', '- [x] 1.1 Search\n');
  }],
  'factory-goal-archive': ['openspec/' + name + '/archive', name + ' - archive', () => {
    mkdirSync('openspec/changes/archive', { recursive: true });
    renameSync(change, 'openspec/changes/archive/2026-12-29-' + name);
  }],
}[agent];
if (work) {
  const [branch, title, change] = work;
  git('switch', '-q', '-c', branch);
  change();
  git('add', '-A');
  git('commit', '-qm', title);
  git('push', '-q', 'origin', branch);
  run('gh', 'pr', 'create', '--title', title, '--body', '', '--head', branch, '--base', base);
} else if (['factory-fix', 'factory-goal-fix'].includes(agent)) {
  cpSync('.factory/out/findings.md', DIR + '/findings.md');
  if (/a (boilerplate|scaffold) pull request/.test(prompt)) appendFileSync('AGENTS.md', 'Fixed.\n');
  else writeFileSync(roadmap, '- [ ] **F01 \`application\` (new)** - The application starts.\n- [ ] **F02 \`film-search\` (new)** - Search films.\n');
  git('commit', '-qam', 'fix');
  git('push', '-q', 'origin', 'HEAD');
} else {
  const file = DIR + '/fail-gate.json', failing = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const fails = failing?.agent === agent;
  if (fails) rmSync(file);
  writeFileSync('.factory/out/verdict.json', JSON.stringify(fails
    ? { verdict: 'fail', summary: 'not ok', findings: [{ severity: 'blocker', file: roadmap, issue: failing.issue, fix: 'Fix it.' }] }
    : { verdict: 'pass', summary: 'ok', findings: [] }));
}
`;

type StoredPr = { number: number; title: string; body: string; headRefName: string; baseRefName: string; state: string; headRefOid?: string; isCrossRepository: boolean };

/** `template`: whether the clone of a template or boilerplate was there. */
type Session = { agent: string; prompt: string; template: boolean };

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
    const cli = (...command: string[]): void => {
      const r = spawnSync('node', [join(ROOT, 'src/factory.ts'), ...command, '--config', join(dir, 'factory.json')], { encoding: 'utf8', timeout: 60_000, env });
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

    // One pull request hands it over, and stays for the owner however often the factory looks.
    const prs = (): StoredPr[] => JSON.parse(readFileSync(join(dir, 'prs.json'), 'utf8')) as StoredPr[];
    const finals = (): StoredPr[] => prs().filter((p) => p.title === 'factory - film-search complete');
    const final = { number: 5, url: 'https://github.com/o/films/pull/5', state: 'OPEN' };
    assert.deepEqual([outcome(), outcome()], ['done', 'done']);
    assert.deepEqual(finals().map((p) => [p.number, p.headRefName, p.baseRefName, p.state]), [[5, WORK, 'main', 'OPEN']]);
    assert.match(finals()[0].body, /- \*\*F01\*\* `film-search` - Search films\./);
    assert.deepEqual(loadState(paths.state).final, final);

    // An item added on the work branch is delivered while that pull request is open, which then names it too.
    git(seed, 'fetch', '-q', hub, WORK);
    git(seed, 'switch', '-q', '-C', 'more', 'FETCH_HEAD');
    put(seed, { [ROADMAP]: `${readFileSync(join(seed, ROADMAP), 'utf8')}- [ ] **F02 \`film-sort\` (new)** - Sort films.\n` });
    git(seed, 'commit', '-qam', 'add an item');
    git(seed, 'push', '-q', hub, `more:${WORK}`);
    assert.deepEqual(Array.from({ length: 7 }, outcome), [...Array.from({ length: 6 }, () => 'continue'), 'done']);
    assert.equal(outcome(), 'done');
    assert.deepEqual(prs().slice(5).map((p) => [p.title, p.state]), [['f02-film-sort - plan', 'MERGED'], ['f02-film-sort - 1.1 - Search', 'MERGED'], ['f02-film-sort - archive', 'MERGED']]);
    assert.equal(finals().length, 1);
    assert.equal(finals()[0].body.match(/\*\*F02\*\*/g)?.length, 1);

    // Never gated, commented on or merged.
    assert.deepEqual(loadState(paths.state).final, final);
    assert.equal(readJournal(paths, Infinity).filter((e) => e.event === 'final-pr-opened').length, 1);
    assert.deepEqual(readJournal(paths, Infinity).filter((e) => e.pr === 5).map((e) => e.event), ['final-pr-opened']);
    assert.doesNotMatch(readFileSync(join(dir, 'gh-calls'), 'utf8'), /^pr (merge|comment|checkout|checks) 5\b/m);
    assert.equal(git(hub, 'rev-parse', 'main'), main);

    // Started over, it begins with the roadmap again, from the base branch, and waits after it again.
    const before = sessions().length;
    cli('reset', '--confirm', WORK);
    assert.deepEqual([finals().map((p) => p.state), git(hub, 'branch', '--format=%(refname:short)').split('\n'), loadState(paths.state)], [['CLOSED'], ['main', 'release/1'], { fixAttempts: {}, blocked: null }]);
    assert.deepEqual([outcome(), outcome(), outcome()], ['continue', 'continue', 'held']);
    assert.deepEqual(sessions().slice(before).map((s) => s.agent), ['factory-goal-roadmap', 'factory-goal-plan-gate']);
    assert.throws(() => git(hub, 'show', `${WORK}:src/search.ts`));
    assert.equal(git(hub, 'rev-parse', 'main'), main);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a completed goal is handed over once per state of the work branch, and only when there is something to merge', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-final-'));
  const { PATH } = process.env;
  try {
    const hub = repository(dir);
    put(dir, { 'bin/gh': GH, 'bin/package.json': '{"type":"module"}', 'gh-calls': '' });
    chmodSync(join(dir, 'bin/gh'), 0o755);
    Object.assign(process.env, { DIR: dir, PATH: `${join(dir, 'bin')}${delimiter}${PATH}` });
    git(dir, 'clone', '-q', hub, 'target');
    const target = join(dir, 'target');
    const paths = { target, state: join(dir, 'state.json') } as Paths;
    const config = { id: 'film-search', workflow: 'goal', goal: 'g', baseBranch: 'main', target: { repo: 'o/films', branch: WORK } } as GoalConfig;
    const file = join(dir, 'prs.json');
    const prs = (): StoredPr[] => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as StoredPr[]) : []);
    const look = (c = config) => {
      syncBranch(target, c.target.branch);
      return handOver(c, paths);
    };
    const push = (files: Record<string, string>, branch: string): void => {
      git(target, 'switch', '-q', '-C', 'owner', `origin/${branch}`);
      put(target, files);
      git(target, 'add', '-A');
      git(target, 'commit', '-qm', 'change');
      git(target, 'push', '-q', 'origin', `owner:${branch}`);
    };
    const end = (state: string): void => writeFileSync(file, JSON.stringify(prs().map((p) => (p.state === 'OPEN' && !p.isCrossRepository ? { ...p, state } : p))));

    // The project works on the default branch itself: GitHub isn't even asked.
    assert.equal(look({ ...config, target: { ...config.target, branch: 'main' } }), null);
    assert.equal(readFileSync(join(dir, 'gh-calls'), 'utf8'), '');

    // Nothing was delivered, also when the base branch has moved on.
    ensureBranch(target, WORK, 'main', 'full');
    assert.equal(look(), null);
    push({ 'src/other.ts': 'other' }, 'main');
    assert.equal(look(), null);
    assert.deepEqual(prs(), []);

    // A fork's branch with the same name isn't the project's.
    writeFileSync(file, JSON.stringify([{ number: 1, title: 'x', body: '', headRefName: WORK, baseRefName: 'main', url: 'fork', state: 'OPEN', isCrossRepository: true }]));
    push({ 'src/search.ts': 'search' }, WORK);
    const url = (n: number): string => `https://github.com/o/films/pull/${n}`;
    assert.deepEqual([look(), look()], [{ number: 2, url: url(2), state: 'OPEN' }, { number: 2, url: url(2), state: 'OPEN' }]);

    // Closed by the owner: not opened again until the work branch moves on.
    end('CLOSED');
    assert.deepEqual([look()?.state, look()?.state, prs().length], ['CLOSED', 'CLOSED', 2]);
    push({ 'src/sort.ts': 'sort' }, WORK);
    assert.deepEqual([look()?.number, prs().length], [3, 3]);

    // Squashed into the base branch, which has more by then: the work branch still has its own commits, but there is nothing to merge.
    end('MERGED');
    push({ 'src/search.ts': 'search', 'src/sort.ts': 'sort' }, 'main');
    assert.deepEqual([look(), prs().length], [{ number: 3, url: url(3), state: 'MERGED' }, 3]);
    git(target, 'switch', '-q', '-C', 'owner', `origin/${WORK}`);
    git(target, 'commit', '-q', '--allow-empty', '-m', 'nothing new');
    git(target, 'push', '-q', 'origin', `owner:${WORK}`);
    assert.deepEqual([look()?.state, prs().length], ['MERGED', 3]);
    push({ 'README.md': 'main' }, 'main');
    push({ 'README.md': 'work' }, WORK);
    assert.deepEqual([look()?.number, prs().length], [4, 4], 'conflicting changes are changes');
    end('MERGED');
    // Then GitHub deletes the work branch, and it starts again from the base branch.
    git(hub, 'branch', '-D', WORK);
    ensureBranch(target, WORK, 'main', 'full');
    assert.deepEqual([look()?.state, prs().length], ['MERGED', 4]);
  } finally {
    process.env.PATH = PATH;
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A started goal project on that "GitHub", without a clone, and what the owner and an earlier project have in the repository. */
const withGoal = (settings: { branch?: string; baseBranch?: string }, fn: (d: { config: GoalConfig; paths: Paths; hub: string; seed: string; branches: () => string[]; prs: () => StoredPr[]; calls: () => string; branch: (name: string, from: string, files?: Record<string, string>) => void; open: (title: string, head: string, base: string, fork?: boolean) => number }) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-over-'));
  const { PATH } = process.env;
  try {
    const hub = repository(dir);
    const seed = join(dir, 'seed');
    put(dir, { 'bin/gh': GH, 'bin/package.json': '{"type":"module"}', 'gh-calls': '', 'prs.json': '[]' });
    chmodSync(join(dir, 'bin/gh'), 0o755);
    Object.assign(process.env, { DIR: dir, PATH: `${join(dir, 'bin')}${delimiter}${PATH}` });
    cpSync(join(ROOT, 'factory.json'), join(dir, 'factory.json'));
    const factory = loadFactory(join(dir, 'factory.json'));
    saveProject(factory, 'film-search', { workflow: 'goal', target: { repo: 'o/films', branch: settings.branch ?? WORK }, goal: 'g', baseBranch: settings.baseBranch ?? 'main' });
    const { config, paths } = loadProject(factory, 'film-search');
    const file = join(dir, 'prs.json');
    const prs = (): StoredPr[] => JSON.parse(readFileSync(file, 'utf8')) as StoredPr[];
    fn({
      config: config as GoalConfig, paths, hub, seed, prs,
      branches: () => git(hub, 'branch', '--format=%(refname:short)').split('\n'),
      calls: () => readFileSync(join(dir, 'gh-calls'), 'utf8'),
      branch: (name, from, files = {}) => {
        git(seed, 'fetch', '-q', hub, from);
        git(seed, 'switch', '-q', '-C', 'new', 'FETCH_HEAD');
        put(seed, { ...files, 'work.txt': name });
        git(seed, 'add', '-A');
        git(seed, 'commit', '-qm', name);
        git(seed, 'push', '-q', hub, `new:refs/heads/${name}`);
      },
      open: (title, head, base, fork = false) => {
        const number = prs().length + 1;
        writeFileSync(file, JSON.stringify([...prs(), { number, title, body: '', headRefName: head, baseRefName: base, url: `u${number}`, state: 'OPEN', isCrossRepository: fork }]));
        return number;
      },
    });
  } finally {
    process.env.PATH = PATH;
    rmSync(dir, { recursive: true, force: true });
  }
};

test('starting a goal over closes its pull requests and deletes its branches, and no others', () =>
  withGoal({}, ({ config, paths, hub, branches, prs, calls, branch, open }) => {
    journal(paths.state, 'branch-created', { branch: WORK, from: 'main' });
    branch(WORK, 'main', { [ROADMAP]: '- [~] **F01 `film-search` (new)** - Search films.\n' });
    // This project's, with and without a pull request, and one that a session gave another name.
    branch('openspec/f01-film-search/plan', WORK);
    branch('openspec/f01-film-search/step-1.1', WORK);
    branch('openspec/f01-film-search/step-1.2', WORK);
    branch('search-films', WORK);
    // The owner's and an earlier project's, some with names or content like this project's.
    const kept = ['factory/bootstrap-boilerplate', 'factory/bootstrap-roadmap', 'factory/old', 'feature/idea', 'feature/x', 'main', 'openspec/add-dark-mode/plan', 'openspec/f01-film-search/old', 'openspec/f01-film-sort/plan', 'openspec/f02-films/plan', 'release/1'];
    ['factory/bootstrap-boilerplate', 'factory/bootstrap-roadmap', 'factory/old', 'feature/x', 'openspec/f01-film-search/old', 'openspec/f01-film-sort/plan'].forEach((b) => branch(b, 'main'));
    ['feature/idea', 'openspec/add-dark-mode/plan', 'openspec/f02-films/plan'].forEach((b) => branch(b, WORK));

    const own = [
      open('f01-film-search - 1.1 - Search', 'openspec/f01-film-search/step-1.1', WORK),
      // Opened against the wrong branch, and not corrected yet.
      open('f01-film-search - 1.2 - More', 'openspec/f01-film-search/step-1.2', 'main'),
      open('Search', 'search-films', WORK),
      open('factory - film-search complete', WORK, 'main'),
      open('f01-film-search - 1.3 follow-up - Typo', 'main', WORK, true),
    ];
    journal(paths.state, 'pr-opened', { pr: own[2], title: 'Search' });
    const idea = open('My idea', 'feature/idea', WORK);
    const others = [
      open('f01-film-sort - plan', 'openspec/f01-film-sort/plan', 'factory/old'),
      open('factory-bootstrap - roadmap', 'factory/bootstrap-roadmap', 'factory/old'),
      open('X', 'feature/x', 'main'),
      open("A fork's own", WORK, 'main', true),
    ];
    const heads = (names: string[]): string[] => names.map((b) => git(hub, 'rev-parse', b));
    const [before, tips] = [branches(), heads(kept)];

    const plan = resetPlan(config, paths);
    assert.equal(plan.blocker, null);
    assert.deepEqual(plan.prs.map((p) => p.number), own);
    assert.deepEqual([plan.branches.toSorted(), plan.branches.at(-1)], [before.filter((b) => !kept.includes(b)), WORK]);
    assert.deepEqual(plan.notes, [`GitHub also closes the other pull requests against \`${WORK}\`: #${idea} My idea.`]);
    assert.match(describePlan(plan, paths), /starts again with the roadmap stage\nNote: GitHub also closes/);
    assert.throws(() => reset(config, paths, 'main'), /type the branch name `factory\/film-search`/);
    assert.deepEqual([branches(), prs().filter((p) => p.state !== 'OPEN')], [before, []]);

    reset(config, paths, WORK);
    assert.deepEqual([branches(), heads(kept)], [kept, tips]);
    assert.deepEqual(prs().filter((p) => p.state === 'OPEN').map((p) => p.number), others);
    assert.deepEqual([...calls().matchAll(/^pr close (\d+)/gm)].map((m) => Number(m[1])), own);
    assert.deepEqual(readJournal(paths, Infinity).map((e) => [e.event, e.closed]), [['reset', own]]);
  }));

test('starting a goal over before its roadmap is merged finds the pushed roadmap, and warns about what it can not undo', () =>
  withGoal({}, ({ config, paths, branches, branch }) => {
    const roadmap = { [ROADMAP]: '- [ ] **F01 `film-search` (new)** - Search films.\n' };
    branch(WORK, 'main');
    branch('factory/bootstrap-roadmap', WORK, roadmap);
    // The work branch was there before, so it can have the owner's commits.
    assert.deepEqual(resetPlan(config, paths).notes, [`\`${WORK}\` existed before this project, so commits that aren't the factory's are deleted with it.`]);
    reset(config, paths, WORK);
    assert.deepEqual(branches(), ['main', 'release/1']);

    // Delivered to the base branch, and the work branch is gone: there is nothing to delete.
    branch('main', 'main', roadmap);
    const plan = resetPlan(config, paths);
    assert.deepEqual([plan.blocker, plan.branches, plan.notes.length], [null, [], 1]);
    assert.match(plan.notes[0], /^`main` already has this project's roadmap/);
  }));

test('a goal that works directly on the default branch or on its base branch can not start over', () =>
  [{ branch: 'main', baseBranch: 'main', reason: /directly on `main`, the default branch/ }, { branch: 'main', baseBranch: 'release/1', reason: /the default branch/ }, { branch: 'release/1', baseBranch: 'release/1', reason: /directly on `release\/1`, its base branch/ }].forEach(({ reason, ...settings }) =>
    withGoal(settings, ({ config, paths, hub, branches, prs, calls, open }) => {
      open('f01-film-search - plan', 'openspec/f01-film-search/plan', settings.branch);
      const state = (): unknown => [branches().map((b) => git(hub, 'rev-parse', b)), prs(), readJournal(paths, Infinity)];
      const before = state();
      assert.match(resetPlan(config, paths).blocker ?? '', reason);
      assert.throws(() => reset(config, paths, settings.branch), reason);
      assert.deepEqual(state(), before);
      // Only asked for the default branch.
      assert.match(calls(), /^(api repos\/o\/films\n)+$/);
    }),
  ));

/** What the sessions and gates of a new repository are told in addition. */
const NEW_REPOSITORY = /so it began without an application\. The section "A new repository" of the `goal-delivery` skill applies too\./;

/** One project on a local "GitHub", with the real commands. */
type Sandbox = {
  dir: string;
  paths: Paths;
  hub: string;
  cli: (...command: string[]) => void;
  /** One cycle, and its outcome. It leaves the journal like `run` does, which doesn't end after a cycle. */
  once: () => unknown;
  events: (name: string) => JournalEvent[];
  calls: (command: RegExp) => number;
  sessions: () => Session[];
  /** The branches, and the hash and the number of the commits on `main`. */
  hubState: () => { branches: string[]; main: string; commits: number };
};

const withProject = (id: string, project: Project, fn: (d: Sandbox) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-new-'));
  try {
    const { repo } = project.target;
    const hub = join(dir, `hub/${repo}.git`);
    put(dir, {
      'bin/gh': GH, 'bin/opencode': OPENCODE, 'bin/openspec': '#!/bin/sh\n', 'bin/package.json': '{"type":"module"}', 'gh-calls': '', 'sessions.jsonl': '',
      // The machine's own name for first branches must not matter.
      gitconfig: '[user]\nname = t\nemail = t@example.com\n[init]\ndefaultBranch = trunk\n',
    });
    ['gh', 'opencode', 'openspec'].forEach((name) => chmodSync(join(dir, 'bin', name), 0o755));
    ['gates', 'templates'].forEach((d) => cpSync(join(ROOT, d), join(dir, d), { recursive: true }));
    const shared = JSON.parse(readFileSync(join(ROOT, 'factory.json'), 'utf8')) as object;
    writeFileSync(join(dir, 'factory.json'), JSON.stringify({ ...shared, minFreeDiskGb: 0 }));
    const factory = loadFactory(join(dir, 'factory.json'));
    saveProject(factory, id, project);
    const paths = projectPaths(factory, id);
    const env = { ...process.env, DIR: dir, REPO: repo, GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` };
    const cli = (...command: string[]): void => {
      const r = spawnSync('node', [join(ROOT, 'src/factory.ts'), ...command, '--config', join(dir, 'factory.json')], { encoding: 'utf8', timeout: 60_000, env });
      assert.equal(r.status, 0, r.stderr + r.stdout);
    };
    const journalFile = join(paths.work, 'journal.jsonl');
    fn({
      dir, paths, hub, cli,
      once: () => {
        cli('once');
        const lines = readFileSync(journalFile, 'utf8').trim().split('\n');
        const last = JSON.parse(lines.at(-1) ?? '') as JournalEvent;
        assert.equal(last.event, 'run-finished');
        writeFileSync(journalFile, lines.slice(0, -1).map((l) => `${l}\n`).join(''));
        return last.outcome;
      },
      events: (name) => readJournal(paths, Infinity).filter((e) => e.event === name),
      calls: (command) => readFileSync(join(dir, 'gh-calls'), 'utf8').split('\n').filter((l) => command.test(l)).length,
      sessions: () => readFileSync(join(dir, 'sessions.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Session),
      hubState: () => ({
        branches: git(hub, 'branch', '--format=%(refname:short)').split('\n'),
        main: git(hub, 'rev-parse', 'main'),
        commits: Number(git(hub, 'rev-list', '--count', 'main')),
      }),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A goal whose repository `o/film-search` is still to be created on that "GitHub". */
const withNewRepository = (fn: (d: Sandbox) => void, settings: Pick<GoalConfig, 'boilerplate' | 'pauseAfter'> = {}): void =>
  withProject('film-search', { workflow: 'goal', newRepository: true, target: { repo: 'o/film-search', branch: WORK }, goal: 'Visitors find films.', baseBranch: 'main', ...settings }, fn);

test('the first start of a goal with a new repository creates it, once, and goes on with the roadmap and the first item', { timeout: 120_000 }, () =>
  withNewRepository(({ dir, paths, hub, cli, once, events, calls, sessions, hubState }) => {
    assert.equal(once(), 'continue');
    assert.deepEqual(events('cycle-error'), []);
    assert.equal(calls(/^repo create o\/film-search --private$/), 1);
    const { main, ...created } = hubState();
    assert.deepEqual(created, { branches: ['factory/bootstrap-roadmap', WORK, 'main'], commits: 1 });
    assert.deepEqual(git(hub, 'ls-tree', '-r', '--name-only', 'main').split('\n'), ['.github/workflows/check.yml', 'README.md']);
    assert.match(git(hub, 'show', 'main:README.md'), /^# film-search\n/);
    assert.equal(git(hub, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
    assert.equal(git(hub, 'rev-parse', WORK), main);
    assert.deepEqual(['repository-created', 'cloning', 'branch-created', 'bootstrap', 'pr-opened'].map((name) => events(name).length), [1, 1, 1, 1, 1]);
    assert.equal(loadState(paths.state).repository, 'created');
    assert.equal(existsSync(join(paths.work, 'new-repository')), false);

    // The check runs for pull requests against any branch, and finds only the markers of a conflict.
    const workflow = git(hub, 'show', 'main:.github/workflows/check.yml');
    assert.match(workflow, /^on:\n {2}pull_request:\n\n/m);
    const script = /run: \|\n((?: {10}.*\n?)+)/.exec(workflow)?.[1].replace(/^ {10}/gm, '') ?? '';
    assert.match(script, /git grep/);
    git(dir, 'clone', '-q', hub, 'pr');
    const check = (content: string): number | null => {
      put(join(dir, 'pr'), { 'docs/notes.md': content });
      git(join(dir, 'pr'), 'add', '-A');
      return spawnSync('bash', ['-e', '-c', script], { cwd: join(dir, 'pr') }).status;
    };
    assert.equal(check('Title\n=======\n\na <<<<<<< b\n<<<<<<<<<<\n'), 0);
    assert.equal(check('<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n'), 1);
    assert.equal(check('a\n>>>>>>> main\n'), 1);
    assert.equal(check('<<<<<<<\n'), 1);
    assert.notEqual(spawnSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } }).status, 0, 'an error of git is no success');

    // Every `once` is a new process: it goes on with the repository, up to the roadmap's checkpoint.
    assert.deepEqual([once(), once()], ['continue', 'held']);
    assert.deepEqual(sessions().map((s) => s.agent), ['factory-goal-roadmap', 'factory-goal-plan-gate']);
    sessions().forEach(({ agent, prompt }) => assert.match(prompt, NEW_REPOSITORY, agent));
    assert.match(String(events('held')[0].reason), /openspec\/roadmaps\/film-search\.md.* A stack that the roadmap names \(`Stack:`\) can be changed there too\.$/);

    // The first item's plan and step, each through its gates, are told the same.
    cli('resume');
    assert.deepEqual(Array.from({ length: 4 }, once), Array.from({ length: 4 }, () => 'continue'));
    assert.deepEqual(sessions().slice(2).map((s) => s.agent), [
      'factory-goal-plan', 'factory-goal-plan-gate',
      'factory-goal-implement', 'factory-goal-review-gate', 'factory-goal-acceptance-gate',
    ]);
    sessions().slice(2).forEach(({ agent, prompt }) => assert.match(prompt, NEW_REPOSITORY, agent));
    assert.equal(events('merged').length, 3);

    // Started over, its work branch begins again from the same first commit.
    cli('reset', '--confirm', WORK);
    assert.deepEqual([hubState(), loadState(paths.state).repository], [{ branches: ['main'], main, commits: 1 }, 'created']);
    assert.equal(once(), 'continue');
    assert.deepEqual([git(hub, 'rev-parse', WORK), hubState().main, hubState().commits], [main, main, 1]);
    assert.deepEqual(events('cycle-error'), []);
    assert.equal(calls(/^repo create/), 1);

    // Deleted by the owner, it isn't created again.
    rmSync(hub, { recursive: true });
    once();
    assert.deepEqual([calls(/^repo create/), existsSync(hub)], [1, false]);
  }));

test("a new repository's roadmap that fails its plan gate goes to a fix session with the finding, and then passes", { timeout: 60_000 }, () =>
  withNewRepository(({ dir, hub, once, events, sessions }) => {
    const issue = 'The first item is not `application`.';
    writeFileSync(join(dir, 'fail-gate.json'), JSON.stringify({ agent: 'factory-goal-plan-gate', issue }));
    assert.deepEqual([once(), once()], ['continue', 'continue']);
    assert.deepEqual(sessions().map((s) => s.agent), ['factory-goal-roadmap', 'factory-goal-plan-gate', 'factory-goal-fix']);
    assert.ok(readFileSync(join(dir, 'findings.md'), 'utf8').includes(issue));
    assert.match(sessions()[2].prompt, /\.factory\/out\/findings\.md/);
    assert.match(sessions()[2].prompt, NEW_REPOSITORY);
    assert.equal(events('merged').length, 0);

    assert.deepEqual([once(), once()], ['continue', 'held']);
    assert.match(git(hub, 'show', `${WORK}:${ROADMAP}`), /^- \[ \] \*\*F01 `application` \(new\)/);
    assert.deepEqual(events('gate-finished').filter((e) => e.gate === 'plan').map((e) => e.pass), [false, true]);
    assert.deepEqual(events('cycle-error'), []);
  }));

test('a repository that GitHub refuses to create pauses the project with the reason, until it works', { timeout: 60_000 }, () =>
  withNewRepository(({ dir, paths, once, events, calls, hubState }) => {
    writeFileSync(join(dir, 'refuse-create'), 'GraphQL: Resource not accessible\n(createRepository)\n');
    const reason = "The repository o/film-search can't be created: GraphQL: Resource not accessible (createRepository)";
    // Tried again, it has nothing new to say.
    [1, 2].forEach((tries) => {
      assert.equal(once(), 'blocked');
      assert.equal(calls(/^repo create/), tries);
      const journaled = readJournal(paths, Infinity);
      assert.deepEqual(journaled.map(({ at: _at, ...e }) => e), [{ event: 'paused', reason }]);
      assert.deepEqual(phaseOf(process.pid, false, null, journaled), { phase: 'paused', reason });
    });
    assert.equal(calls(/^(repo clone|issue)/), 0);
    assert.deepEqual([existsSync(paths.target), readFileSync(join(dir, 'sessions.jsonl'), 'utf8'), loadState(paths.state).blocked], [false, '', null]);

    rmSync(join(dir, 'refuse-create'));
    assert.equal(once(), 'continue');
    assert.deepEqual([hubState().commits, events('repository-created').length], [1, 1]);
  }));

test('a creation that stopped halfway is finished with the same repository and one first commit', { timeout: 60_000 }, () =>
  withNewRepository(({ dir, paths, hub, once, events, calls, hubState }) => {
    writeFileSync(join(dir, 'pre-receive'), '#!/bin/sh\n[ ! -e "$DIR/refuse-push" ] || { rm "$DIR/refuse-push"; echo "without workflow scope" >&2; exit 1; }\n', { mode: 0o755 });
    writeFileSync(join(dir, 'refuse-push'), '');
    assert.equal(once(), 'blocked');
    assert.match(String(events('paused')[0].reason), /^The repository o\/film-search can't be created: .*without workflow scope.*$/);
    assert.deepEqual([git(hub, 'branch'), loadState(paths.state).repository, existsSync(paths.target), existsSync(join(paths.work, 'new-repository'))], ['', 'creating', false, false]);
    assert.equal(once(), 'continue');
    assert.deepEqual([hubState().commits, calls(/^repo create/)], [1, 1]);

    // Stopped after the push, before that was recorded.
    const { main } = hubState();
    saveState(paths.state, { ...loadState(paths.state), repository: 'creating' });
    assert.equal(once(), 'continue');
    assert.deepEqual([hubState().main, hubState().commits, calls(/^repo create/), loadState(paths.state).repository], [main, 1, 1, 'created']);
    assert.deepEqual(events('cycle-error'), []);
  }));

test('a repository that was there before is never used; once it is renamed, its name is free', { timeout: 60_000 }, () =>
  withNewRepository(({ dir, paths, hub, once, events, calls, hubState }) => {
    const films = repository(dir);
    renameSync(films, hub);
    const before = hubState();
    assert.equal(once(), 'blocked');
    assert.match(String(events('paused')[0].reason), /^The repository o\/film-search can't be created: it exists already and isn't the factory's\. Rename or delete/);
    assert.deepEqual([hubState(), calls(/^repo (create|clone)/), loadState(paths.state).repository], [before, 0, undefined]);

    renameSync(hub, films);
    writeFileSync(join(dir, 'renamed.json'), JSON.stringify({ 'o/film-search': 'o/films' }));
    assert.equal(once(), 'continue');
    assert.deepEqual([hubState().commits, calls(/^repo create o\/film-search/), git(films, 'rev-parse', 'main')], [1, 1, before.main]);
    assert.deepEqual(git(films, 'branch', '--format=%(refname:short)').split('\n'), before.branches);
  }));

/** What the sessions and gates of a repository with the boilerplate `o/rules` are told in addition. */
const BOILERPLATE = /taken over from the boilerplate `o\/rules`, and its tech stack is taken over too, .*?\. Once they are in this repository, follow them\. The section "A boilerplate" of the `goal-delivery` skill applies too\./;

const PIPELINE = `on:
  pull_request:
jobs:
  test:
    steps:
      - run: npm test
  deploy:
    steps:
      - run: kubectl apply -f app.yml
`;

/** The template or boilerplate `o/rules` on that "GitHub", with an application and a pipeline that deploys it. */
const withRules = (dir: string) => {
  const [hub, seed] = [join(dir, 'hub/o/rules.git'), join(dir, 'rules')];
  [hub, seed].forEach((d) => mkdirSync(d, { recursive: true }));
  git(hub, 'init', '-q', '--bare', '-b', 'main');
  git(seed, 'init', '-q', '-b', 'main');
  const push = (instructions: string, branch = 'main'): void => {
    put(seed, { 'AGENTS.md': instructions, 'CLAUDE.md': '@AGENTS.md\n', 'src/films.ts': 'films', 'package.json': '{}', '.github/workflows/pipeline.yml': PIPELINE });
    git(seed, 'add', '-A');
    git(seed, 'commit', '-qm', 'rules');
    git(seed, 'push', '-q', hub, `main:${branch}`);
  };
  push('Write few comments.\n');
  return { hub, push };
};

test('a new repository takes over its boilerplate before the roadmap, through its gates, and needs it no more afterwards', { timeout: 180_000 }, () =>
  withNewRepository(({ dir, paths, hub, cli, once, events, calls, sessions }) => {
    const rules = withRules(dir);
    const refs = (at: string): string => git(at, 'for-each-ref', '--format=%(refname) %(objectname)');
    const before = refs(rules.hub);

    assert.equal(once(), 'continue');
    const [pr] = JSON.parse(readFileSync(join(dir, 'prs.json'), 'utf8')) as StoredPr[];
    assert.deepEqual([pr.title, pr.headRefName, pr.baseRefName], ['factory-bootstrap - boilerplate', 'factory/bootstrap-boilerplate', WORK]);
    assert.match(sessions()[0].prompt, /^Run the bootstrap stage `boilerplate`\. Take over .* and the tech stack of the boilerplate `o\/rules`, which is cloned in `\.factory\/template\/`/);
    // Its own instructions don't instruct the session, and nothing gets from it to GitHub.
    assert.deepEqual(['AGENTS.md', 'CLAUDE.md', 'AGENTS.md.reference', 'CLAUDE.md.reference', 'src/films.ts'].map((f) => existsSync(join(paths.template, f))), [false, false, true, true, true]);
    assert.equal(git(paths.template, 'remote'), '');
    assert.throws(() => git(paths.template, 'push'), /No configured push destination/);
    assert.throws(() => git(paths.template, 'push', 'origin', 'main'));

    // A finding of its gate reaches a fix session, and then it passes.
    const issue = 'The rule "Test in the browser" is missing.';
    writeFileSync(join(dir, 'fail-gate.json'), JSON.stringify({ agent: 'factory-goal-plan-gate', issue }));
    assert.deepEqual([once(), events('merged').length], ['continue', 0]);
    assert.ok(readFileSync(join(dir, 'findings.md'), 'utf8').includes(issue));
    // So does one of the application that doesn't start.
    const broken = '`npm start` in AGENTS.md fails.';
    writeFileSync(join(dir, 'fail-gate.json'), JSON.stringify({ agent: 'factory-goal-acceptance-gate', issue: broken }));
    assert.deepEqual([once(), events('merged').length], ['continue', 0]);
    assert.ok(readFileSync(join(dir, 'findings.md'), 'utf8').includes(broken));
    assert.deepEqual([once(), events('merged').length], ['continue', 1]);
    assert.deepEqual(events('gate-finished').map((e) => [e.gate, e.pass]), [
      ['ci', true], ['openspec-validate', true], ['deploy-guard', true], ['plan', false],
      ['ci', true], ['openspec-validate', true], ['deploy-guard', true], ['plan', true], ['acceptance', false],
      ['ci', true], ['openspec-validate', true], ['deploy-guard', true], ['plan', true], ['acceptance', true], ['comments', true],
    ]);
    assert.equal(git(hub, 'show', `${WORK}:AGENTS.md`), 'Write few comments.\nFixed.\nFixed.');

    assert.equal(once(), 'held');
    assert.match(String(events('held')[0].reason), /^Checkpoint after the boilerplate: .* the application taken over from o\/rules are on the work branch/);
    assert.equal(existsSync(paths.template), false);

    // Deleted by its owner, it is missed by nobody: the roadmap and the first item follow.
    const gone = join(dir, 'gone.git');
    renameSync(rules.hub, gone);
    cli('resume');
    assert.deepEqual([once(), once(), once()], ['continue', 'continue', 'held']);
    cli('resume');
    assert.deepEqual(Array.from({ length: 7 }, once), [...Array.from({ length: 6 }, () => 'continue'), 'done']);
    assert.deepEqual(sessions().map((s) => [s.agent, s.template]), [
      ['factory-goal-boilerplate', true], ['factory-goal-plan-gate', true], ['factory-goal-fix', true],
      ['factory-goal-plan-gate', true], ['factory-goal-acceptance-gate', true], ['factory-goal-fix', true], ['factory-goal-plan-gate', true], ['factory-goal-acceptance-gate', true],
      ['factory-goal-roadmap', false], ['factory-goal-plan-gate', false],
      ['factory-goal-plan', false], ['factory-goal-plan-gate', false],
      ['factory-goal-implement', false], ['factory-goal-review-gate', false], ['factory-goal-acceptance-gate', false],
      ['factory-goal-archive', false],
    ]);
    sessions().forEach(({ agent, prompt }) => [NEW_REPOSITORY, BOILERPLATE].forEach((told) => assert.match(prompt, told, agent)));
    assert.deepEqual(events('cycle-error'), []);
    // Cloned once, and otherwise not even asked about.
    assert.deepEqual([refs(gone), calls(/^repo clone o\/rules /), calls(/o\/rules/)], [before, 1, 1]);
  }, { boilerplate: 'o/rules', pauseAfter: ['boilerplate', 'roadmap'] }));

test("a boilerplate that can't be cloned pauses the project with the reason, until it can or the setting is gone", { timeout: 120_000 }, () => {
  const paused = ({ dir, paths, once, events, calls }: Sandbox): void => {
    const reason = "The boilerplate o/rules can't be cloned: GraphQL: Not Found (repository) - To go on without a boilerplate, remove `boilerplate` from the project's project.json.";
    // Tried again, it has nothing new to say.
    [1, 2].forEach((tries) => {
      assert.equal(once(), 'blocked');
      assert.equal(calls(/^repo clone o\/rules /), tries);
      assert.deepEqual(events('paused').map((e) => e.reason), [reason]);
      assert.deepEqual(phaseOf(process.pid, false, null, readJournal(paths, Infinity)), { phase: 'paused', reason });
    });
    assert.deepEqual([calls(/^issue/), readFileSync(join(dir, 'sessions.jsonl'), 'utf8'), loadState(paths.state).blocked, events('cycle-error')], [0, '', null, []]);
  };
  withNewRepository((d) => {
    paused(d);
    withRules(d.dir);
    assert.equal(d.once(), 'continue');
    assert.deepEqual(d.sessions().map((s) => s.agent), ['factory-goal-boilerplate']);
  }, { boilerplate: 'o/rules' });
  withNewRepository((d) => {
    paused(d);
    const file = join(d.paths.work, 'project.json');
    const { boilerplate: _boilerplate, ...project } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify(project));
    assert.equal(d.once(), 'continue');
    assert.deepEqual(d.sessions().map((s) => s.agent), ['factory-goal-roadmap']);
  }, { boilerplate: 'o/rules' });
});

test('started over, a new repository takes over the newest state of its boilerplate', { timeout: 60_000 }, () =>
  withNewRepository(({ dir, paths, hub, cli, once, events, sessions, hubState }) => {
    const rules = withRules(dir);
    assert.equal(once(), 'continue');
    assert.deepEqual(hubState().branches, ['factory/bootstrap-boilerplate', WORK, 'main']);
    rules.push('Write no comments.\n');

    cli('reset', '--confirm', WORK);
    assert.deepEqual([hubState().branches, existsSync(paths.template)], [['main'], false]);
    assert.equal(once(), 'continue');
    assert.deepEqual(sessions().map((s) => s.agent), ['factory-goal-boilerplate', 'factory-goal-boilerplate']);
    assert.equal(git(hub, 'show', 'factory/bootstrap-boilerplate:AGENTS.md'), 'Write no comments.');
    assert.deepEqual(events('cycle-error'), []);
  }, { boilerplate: 'o/rules' }));

/** A rewrite of the application in `o/recipe-box`, with the branch `next` of `o/rules` as its template. */
const withRewrite = (fn: (d: Sandbox) => void): void =>
  withProject('recipe-box', {
    workflow: 'rewrite',
    target: { repo: 'o/recipe-box', branch: 'rewrite' },
    product: { name: 'recipe-box', title: 'Recipe Box', summary: 'Keeps recipes.' },
    legacy: { repo: 'o/recipe-box', ref: 'main' },
    template: { repo: 'o/rules', ref: 'next' },
    pauseAfter: ['scaffold'],
  }, (d) => {
    const [hub, seed] = [repository(d.dir), join(d.dir, 'seed')];
    // So far, `leak-guard` can only look for shared names in an old application like this one.
    put(seed, { 'server/Meal.java': 'enum Meal {\n  LATE_LUNCH,\n}\n' });
    git(seed, 'add', '-A');
    git(seed, 'commit', '-qm', 'third');
    git(seed, 'push', '-q', hub, 'main');
    renameSync(hub, d.hub);
    fn(d);
  });

test('a rewrite takes over the chosen branch of its template, in one state for author, gates and fixes, and needs it no more afterwards', { timeout: 120_000 }, () =>
  withRewrite(({ dir, paths, hub, cli, once, events, calls, sessions }) => {
    const rules = withRules(dir);
    rules.push('Write no comments.\n', 'next');

    assert.equal(once(), 'continue');
    const seen = git(paths.template, 'rev-parse', 'HEAD');
    assert.equal(seen, git(rules.hub, 'rev-parse', 'next'));
    assert.deepEqual(['AGENTS.md', 'CLAUDE.md', 'AGENTS.md.reference', 'CLAUDE.md.reference', 'src/films.ts'].map((f) => existsSync(join(paths.template, f))), [false, false, true, true, true]);
    assert.equal(git(paths.template, 'remote'), '');
    assert.throws(() => git(paths.template, 'push'), /No configured push destination/);

    // It changes while the pull request is open: the gates and the fix still see what the author saw.
    rules.push('Write many comments.\n', 'next');
    const before = git(rules.hub, 'for-each-ref');
    writeFileSync(join(dir, 'fail-gate.json'), JSON.stringify({ agent: 'factory-plan-gate', issue: 'A rule is missing.' }));
    assert.deepEqual([once(), events('merged').length], ['continue', 0]);
    assert.equal(git(paths.template, 'rev-parse', 'HEAD'), seen);
    assert.deepEqual([once(), events('merged').length], ['continue', 1]);
    assert.equal(git(hub, 'show', 'rewrite:AGENTS.md'), 'Write no comments.\nFixed.');
    assert.equal(once(), 'held');
    assert.equal(existsSync(paths.template), false);

    // Deleted by its owner, it is missed by nobody. Every `once` is a new process, like a restart.
    const gone = join(dir, 'gone.git');
    renameSync(rules.hub, gone);
    cli('resume');
    assert.equal(once(), 'continue');
    assert.deepEqual(sessions().map((s) => [s.agent, s.template]), [
      ['factory-scaffold', true], ['factory-plan-gate', true], ['factory-fix', true],
      ['factory-plan-gate', true], ['factory-acceptance-gate', true],
      ['factory-inventory', false],
    ]);
    assert.deepEqual(events('cycle-error'), []);
    assert.deepEqual([git(gone, 'for-each-ref'), calls(/o\/rules/)], [before, 1]);
  }));

test("a template that can't be cloned pauses the rewrite with the reason, until it can", { timeout: 60_000 }, () =>
  withRewrite(({ dir, paths, once, events, calls, sessions }) => {
    const reason = "The template o/rules can't be cloned: GraphQL: Not Found (repository)";
    // Tried again, it has nothing new to say.
    [1, 2].forEach((tries) => {
      assert.equal(once(), 'blocked');
      assert.equal(calls(/^repo clone o\/rules /), tries);
      assert.deepEqual(events('paused').map((e) => e.reason), [reason]);
      assert.deepEqual(phaseOf(process.pid, false, null, readJournal(paths, Infinity)), { phase: 'paused', reason });
    });

    // There, but without the chosen branch. What this leaves is not taken for a complete clone.
    const rules = withRules(dir);
    assert.equal(once(), 'blocked');
    assert.match(String(events('paused').at(-1)?.reason), /^The template o\/rules can't be cloned: .*\bnext$/);
    assert.deepEqual([calls(/^issue/), sessions(), loadState(paths.state).blocked, events('cycle-error')], [0, [], null, []]);

    rules.push('Write no comments.\n', 'next');
    assert.equal(once(), 'continue');
    assert.deepEqual(sessions().map((s) => s.agent), ['factory-scaffold']);
    assert.deepEqual([git(paths.template, 'rev-parse', 'HEAD'), git(paths.template, 'remote')], [git(rules.hub, 'rev-parse', 'next'), '']);
  }));

test('started over, a rewrite takes over the newest state of its template', { timeout: 60_000 }, () =>
  withRewrite(({ dir, paths, hub, cli, once, events, sessions, hubState }) => {
    const rules = withRules(dir);
    rules.push('Write no comments.\n', 'next');
    assert.equal(once(), 'continue');
    rules.push('Write many comments.\n', 'next');

    cli('reset', '--confirm', 'rewrite');
    assert.deepEqual([hubState().branches, existsSync(paths.template)], [['main', 'release/1'], false]);
    assert.equal(once(), 'continue');
    assert.deepEqual(sessions().map((s) => s.agent), ['factory-scaffold', 'factory-scaffold']);
    assert.equal(git(hub, 'show', 'factory/bootstrap-scaffold:AGENTS.md'), 'Write many comments.');
    assert.deepEqual(events('cycle-error'), []);
  }));
