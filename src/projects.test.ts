import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pause, readCheckpoints } from './checkpoints.ts';
import type { Factory, Project } from './config.ts';
import { loadFactory } from './config.ts';
import { readLedger } from './costs.ts';
import { hasClones, prepareWorkspace } from './git.ts';
import { hasOldLayout, importInstallation } from './import.ts';
import type { Rule } from './permissions.ts';
import { installPermissions } from './permissions.ts';
import { readJournal } from './progress.ts';
import { loadProject, projectIds, projectPaths, projectProblems, saveProject } from './projects.ts';
import { readRuntime } from './runtime.ts';
import { loadState } from './state.ts';

const defaults = {
  models: { author: 'm/opus', implement: 'm/opus', gate: 'm/opus' },
  opencode: { archiveSessions: true },
  budget: { sessionTimeoutMinutes: 90, maxFixAttempts: 3, maxAgentRetries: 2, blockedPollMinutes: 5, errorRetryMinutes: 60, pauseAtQuota: { five_hour: 0.95, seven_day: 0.9 } },
  pauseAfter: { rewrite: ['scaffold'], goal: ['roadmap'] },
  ci: { timeoutMinutes: 75, pollSeconds: 30, noChecksGraceMinutes: 5 },
  gates: { rewrite: { scaffold: ['ci'], inventory: ['ci'], requirements: ['ci'], plan: ['ci', 'plan'], step: ['ci', 'review'], archive: ['ci'] }, goal: { roadmap: ['ci'], plan: ['ci', 'plan'], step: ['ci', 'review'], archive: ['ci'] } },
};

/** Cycles in these tests don't depend on how full this machine's disk is. */
const shared = { minFreeDiskGb: 0 };

const former = {
  target: { repo: 'o/learn-language', branch: 'rewrite' },
  product: { name: 'learn-language', title: 'Learn Language', summary: 'an app' },
  legacy: { repo: 'o/learn-language', ref: 'main' },
  template: { repo: 'o/film-tracker', ref: 'main' },
};

const repos = { target: former.target.repo, legacy: former.legacy };

const rewrite: Project = { workflow: 'rewrite', ...former };
const goal: Project = { workflow: 'goal', target: { repo: 'o/film-tracker', branch: 'factory/film-search' }, goal: 'Search films.', baseBranch: 'main' };

/** A factory in a temporary directory, never this checkout: its work/ may belong to a running factory. */
const factoryIn = (rewriteFields: object = former): { factory: Factory; file: string } => {
  const file = join(mkdtempSync(join(tmpdir(), 'factory-projects-')), 'factory.json');
  writeFileSync(file, JSON.stringify({ name: 'old-name', workDir: 'work', ...rewriteFields, ...shared, ...defaults }));
  return { factory: loadFactory(file), file };
};

const files = (dir: string, prefix = ''): Record<string, string> =>
  Object.assign(
    {},
    ...readdirSync(join(dir, prefix)).map((name) => {
      const path = join(prefix, name);
      return statSync(join(dir, path)).isDirectory() ? files(dir, path) : { [path]: readFileSync(join(dir, path), 'utf8') };
    }),
  ) as Record<string, string>;

const OLD_FILES: Record<string, string> = {
  'state.json': '{"fixAttempts":{"12":2},"blocked":null}',
  'checkpoints.json': '{"resumed":{"scaffold":"2026-12-24T11:24:00.411Z"},"pause":null}',
  'journal.jsonl': '{"at":"2026-12-24T11:24:00.411Z","event":"gating","pr":12}\n',
  'costs.jsonl': '{"agent":"factory-implement","apiCost":1.5}\n',
  'runtime.json': '{"runs":[{"start":0,"last":60000}]}',
  'logs/a-factory-implement.jsonl': '{}\n',
  'archive/run-1/journal.jsonl': 'first run\n',
  '.legacy-sealed/BACKLOG-SOURCES.md': '# map',
  'target/.git/HEAD': 'ref: refs/heads/rewrite',
  // Records where the clone was when its pod was stopped, next to this factory's work directory.
  'target/scripts/pod_down.sh': 'basename "$PWD" >> ../../pods-stopped',
  'opencode.jsonc': '{}',
};

const install = (factory: Factory): void =>
  Object.entries(OLD_FILES).forEach(([path, content]) => {
    mkdirSync(join(factory.root, path, '..'), { recursive: true });
    writeFileSync(join(factory.root, path), content);
  });

const imported = {
  ...Object.fromEntries(
    Object.entries(OLD_FILES)
      .filter(([path]) => path !== 'opencode.jsonc')
      .map(([path, content]) => [`projects/learn-language/${path.replace(/^target\//, 'factory-learn-language/')}`, content]),
  ),
  'projects/learn-language/project.json': `${JSON.stringify(rewrite, null, 2)}\n`,
};

test('a project gets the shared defaults, and overrides them key by key', () => {
  const { factory } = factoryIn();
  saveProject(factory, 'plain', rewrite);
  const plain = loadProject(factory, 'plain').config;
  assert.deepEqual(plain, { id: 'plain', ...defaults, gates: defaults.gates.rewrite, pauseAfter: ['scaffold'], ...rewrite });

  saveProject(factory, 'film-search', { ...goal, budget: { maxFixAttempts: 1, pauseAtQuota: { seven_day: 0.5 } }, pauseAfter: [] });
  const { config } = loadProject(factory, 'film-search');
  assert.deepEqual(config.budget, { ...defaults.budget, maxFixAttempts: 1, pauseAtQuota: { five_hour: 0.95, seven_day: 0.5 } });
  assert.deepEqual(config.pauseAfter, []);
  // The stages differ per workflow, and with them the gates and the default checkpoint. Overrides are per kind of pull request.
  assert.deepEqual(config.gates, defaults.gates.goal);
  saveProject(factory, 'film-search', { ...goal, gates: { step: ['ci'] } });
  assert.deepEqual(loadProject(factory, 'film-search').config.gates, { ...defaults.gates.goal, step: ['ci'] });
  assert.deepEqual(loadProject(factory, 'film-search').config.pauseAfter, ['roadmap']);
  assert.deepEqual(config.models, defaults.models);
  // The rewrite still described in factory.json is no default for other projects.
  assert.equal('product' in config || 'legacy' in config || 'template' in config || 'name' in config, false);
  assert.deepEqual(projectIds(factory), ['film-search', 'plain']);
});

test('the steps of a goal are checked for deployment only in a repository that the factory created, unless the project has its own list', () => {
  const { factory } = factoryIn();
  factory.defaults.gates = loadFactory(join(import.meta.dirname, '../factory.json')).defaults.gates;
  const gatesOf = (project: Project) => {
    saveProject(factory, 'film-search', project);
    return loadProject(factory, 'film-search').config.gates;
  };
  const existing = gatesOf(goal);
  assert.equal(existing.step?.includes('deploy-guard'), false);

  const fresh = { ...goal, newRepository: true } as Project;
  assert.deepEqual(gatesOf(fresh), { ...existing, step: ['ci', 'deploy-guard', ...(existing.step ?? []).slice(1)] });
  // Its own list counts as it is; one for another kind leaves the steps guarded.
  assert.deepEqual(gatesOf({ ...fresh, gates: { step: ['ci', 'review'] } }), { ...existing, step: ['ci', 'review'] });
  assert.equal(gatesOf({ ...fresh, gates: { plan: ['ci'] } }).step?.[1], 'deploy-guard');
});

test('a schedule of an earlier version has no effect, whatever it contains', () => {
  const night = { windowStart: '22:00', windowEnd: '07:00' };
  const { factory } = factoryIn({ ...former, schedule: night });
  assert.deepEqual(factory.defaults, defaults);

  saveProject(factory, 'film-search', goal);
  const { config } = loadProject(factory, 'film-search');
  for (const schedule of [night, { windowStart: '25:00' }, null, 'at night']) {
    writeFileSync(join(factory.projects, 'film-search/project.json'), JSON.stringify({ ...goal, schedule }));
    assert.deepEqual(loadProject(factory, 'film-search').config, config, JSON.stringify(schedule));
  }
});

test('every invalid field of a project is rejected by name', () => {
  assert.deepEqual(projectProblems('learn-language', rewrite), []);
  assert.deepEqual(projectProblems('film-search', goal), []);

  const rejected = (project: unknown, id = 'ok'): string[] => projectProblems(id, project).map((p) => p.field);
  ['', 'Film', 'film_search', '-film', 'film-', 'a--b', '../film', 'a/b', 'a b', 'film\n'].forEach((id) => assert.deepEqual(rejected(goal, id), ['id'], id));
  [undefined, 'port'].forEach((workflow) => assert.deepEqual(rejected({ ...goal, workflow }), ['workflow']));
  assert.deepEqual(rejected(null), ['workflow']);

  const repos = ['/home/me/film-tracker', 'film-tracker', 'https://github.com/o/r', 'o/r/x', '-o/r', 'o/..', 'o/r.git', 'o/r;ls', 'o/$(ls)'];
  repos.forEach((repo) => assert.deepEqual(rejected({ ...goal, target: { ...goal.target, repo } }), ['target.repo'], repo));
  assert.match(projectProblems('ok', { ...goal, target: { ...goal.target, repo: repos[0] } })[0].reason, /`owner\/name`/);

  const refs = ['-f', '--force', 'a..b', '/a', 'a/', 'a//b', '.a', 'a/.b', 'a.', 'a.lock', 'a b', 'a:b', 'a~1', '$(ls)', 'a;ls', '@{u}', 'HEAD', 'a\n'];
  refs.forEach((ref) => {
    assert.deepEqual(rejected({ ...goal, target: { ...goal.target, branch: ref } }), ['target.branch'], ref);
    assert.deepEqual(rejected({ ...goal, baseBranch: ref }), ['baseBranch'], ref);
    assert.deepEqual(rejected({ ...rewrite, legacy: { ...former.legacy, ref } }), ['legacy.ref'], ref);
    assert.deepEqual(rejected({ ...rewrite, template: { ...former.template, ref } }), ['template.ref'], ref);
  });
  assert.deepEqual(rejected({ ...goal, baseBranch: 'release/1.2_x' }), []);

  assert.deepEqual(rejected({ workflow: 'rewrite' }), ['target.repo', 'target.branch', 'product.name', 'product.title', 'product.summary', 'legacy.repo', 'legacy.ref', 'template.repo', 'template.ref']);
  assert.deepEqual(rejected({ workflow: 'goal', goal: ' ' }), ['target.repo', 'target.branch', 'goal', 'baseBranch']);
  assert.deepEqual(rejected({ ...rewrite, legacy: { ...former.legacy, repo: '/tmp/x' }, template: { ...former.template, repo: 'x' } }), ['legacy.repo', 'template.repo']);
  assert.deepEqual(rejected({ ...goal, legacy: former.legacy, bugdet: {} }), ['legacy', 'bugdet']);
  // Only a goal can have its repository created, which then starts with `main`.
  assert.deepEqual(rejected({ ...goal, newRepository: true }), []);
  [false, 'true', null, {}].forEach((newRepository) => assert.deepEqual(rejected({ ...goal, newRepository }), ['newRepository'], String(newRepository)));
  assert.deepEqual(rejected({ ...rewrite, newRepository: true }), ['newRepository']);
  assert.deepEqual(rejected({ ...goal, newRepository: true, baseBranch: 'develop' }), ['baseBranch']);
  assert.deepEqual(rejected({ ...goal, newRepository: true, baseBranch: '-f' }), ['baseBranch']);
  // Only a new repository can take over a boilerplate.
  const fresh = { ...goal, newRepository: true };
  assert.deepEqual(rejected({ ...fresh, boilerplate: 'team/rules' }), []);
  ['', ' ', 'rules', '/home/me/rules', 'https://github.com/team/rules', '--upload-pack=x/y', null, 7, {}].forEach((boilerplate) => assert.deepEqual(rejected({ ...fresh, boilerplate }), ['boilerplate'], String(boilerplate)));
  assert.deepEqual(rejected({ ...goal, boilerplate: 'team/rules' }), ['boilerplate']);
  assert.deepEqual(rejected({ ...rewrite, boilerplate: 'team/rules' }), ['boilerplate']);
  assert.deepEqual(rejected({ ...fresh, boilerplate: 'team/rules', pauseAfter: ['boilerplate', 'roadmap', 'F01'] }), []);
  assert.deepEqual(rejected({ ...rewrite, pauseAfter: ['boilerplate'] }), ['pauseAfter']);
  // Only a rewrite has an old stack. Each term becomes a line of a file; whether Perl can read it, the gate says.
  [[], ['(?i)\\bdjango\\b', '#region', '(']].forEach((leakTerms) => assert.deepEqual(rejected({ ...rewrite, leakTerms }), []));
  ['django', {}, null, [7], [''], [' '], ['a\nb'], ['a\r']].forEach((leakTerms) => assert.deepEqual(rejected({ ...rewrite, leakTerms }), ['leakTerms'], JSON.stringify(leakTerms)));
  assert.deepEqual(rejected({ ...goal, leakTerms: ['django'] }), ['leakTerms']);
  // A checkpoint of the other workflow would never be reached.
  assert.deepEqual(rejected({ ...goal, pauseAfter: ['roadmap', 'F01'] }), []);
  assert.deepEqual(rejected({ ...goal, pauseAfter: ['scaffold'] }), ['pauseAfter']);
  assert.deepEqual(rejected({ ...rewrite, pauseAfter: ['roadmap'] }), ['pauseAfter']);
});

test('an invalid project is neither saved nor loaded, and the message names the field', () => {
  const { factory } = factoryIn();
  assert.throws(() => saveProject(factory, 'film-search', { ...goal, goal: '' }), /film-search[\s\S]*- goal is missing/);
  assert.equal(existsSync(factory.projects), false);
  saveProject(factory, 'film-search', goal);
  writeFileSync(join(factory.projects, 'film-search/project.json'), JSON.stringify({ ...goal, baseBranch: '--force' }));
  assert.throws(() => loadProject(factory, 'film-search'), /- baseBranch must be a branch name/);
});

test("a project's files are in its own directory, and its clone is named after it", () => {
  const { factory } = factoryIn();
  const [a, b] = ['learn-language', 'film-search'].map((id) => projectPaths(factory, id));
  assert.equal(a.work, join(factory.root, 'projects/learn-language'));
  assert.equal(a.target, join(a.work, 'factory-learn-language'));
  assert.equal(a.lock, join(factory.root, '.lock'));
  assert.equal(a.gates, join(factory.dir, 'gates'));
  assert.deepEqual([a.state, a.costs, a.logs, a.checkpoints, a.legacySealed].map((p) => p.slice(a.work.length + 1)), ['state.json', 'costs.jsonl', 'logs', 'checkpoints.json', '.legacy-sealed']);
  assert.deepEqual([a.legacy, a.template, a.out].map((p) => p.slice(a.target.length + 1)), ['.factory/legacy', '.factory/template', '.factory/out']);
  const shared = (Object.keys(a) as (keyof typeof a)[]).filter((k) => a[k] === b[k]);
  assert.deepEqual(shared.sort(), ['factory', 'gates', 'lock', 'quota']);
});

test('the import moves the existing installation into its project, once', () => {
  const { factory } = factoryIn();
  install(factory);
  assert.equal(hasOldLayout(factory), true);
  importInstallation(factory);
  // The pod was stopped while the clone still had the name the pod was named after.
  assert.deepEqual(files(factory.dir), { ...prefixed(imported), 'factory.json': readFileSync(join(factory.dir, 'factory.json'), 'utf8'), 'pods-stopped': 'target\n' });
  assert.equal(hasOldLayout(factory), false);

  const { config, paths } = loadProject(factory, 'learn-language');
  assert.equal(config.target.branch, 'rewrite');
  assert.equal(loadState(paths.state).fixAttempts['12'], 2);
  assert.equal(readCheckpoints(paths).resumed.scaffold, '2026-12-24T11:24:00.411Z');
  assert.equal(readJournal(paths, 1)[0].event, 'gating');
  assert.equal(readLedger(paths.costs)[0].apiCost, 1.5);
  assert.deepEqual(readRuntime(paths), [{ start: 0, last: 60_000 }]);

  // Later starts leave the project and the shared files of the new layout alone.
  writeFileSync(join(factory.root, 'runtime.json'), 'shared');
  mkdirSync(join(factory.root, 'archive/removed-project'), { recursive: true });
  const before = files(factory.root);
  importInstallation(factory);
  assert.deepEqual(files(factory.root), before);
});

const prefixed = (work: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(work).map(([path, content]) => [`work/${path}`, content]));

test('an import interrupted at any move is completed by the next start', () => {
  const moves = new Set(Object.keys(OLD_FILES).filter((f) => f !== 'opencode.jsonc').map((f) => f.split('/')[0])).size;
  // `done` moves succeed before the interruption; with all of them done, only the old firewall is left.
  Array.from({ length: moves + 1 }, (_, done) => done).forEach((done) => {
    const { factory } = factoryIn();
    install(factory);
    const count = { moved: 0 };
    const interrupted = (from: string, to: string): void => {
      if (count.moved === done) throw new Error('interrupted');
      renameSync(from, to);
      count.moved += 1;
    };
    if (done < moves) {
      assert.throws(() => importInstallation(factory, interrupted), /interrupted/);
    } else {
      importInstallation(factory, interrupted);
      writeFileSync(join(factory.root, 'opencode.jsonc'), '{}');
    }
    assert.equal(count.moved, done);
    assert.equal(hasOldLayout(factory), true, `after ${done} moves`);
    importInstallation(factory);
    assert.deepEqual(files(factory.root), imported, `after ${done} moves`);
  });
});

test('the import never overwrites a file and moves nothing when one is in the way', () => {
  const { factory } = factoryIn();
  install(factory);
  mkdirSync(join(factory.projects, 'learn-language'), { recursive: true });
  writeFileSync(join(factory.projects, 'learn-language/costs.jsonl'), 'other');
  const before = files(factory.root);
  assert.throws(() => importInstallation(factory), /costs\.jsonl exists too/);
  assert.deepEqual(files(factory.root), before);
});

test('without the rewrite fields, old files stop the start with instructions and stay where they are', () => {
  const { factory } = factoryIn({});
  install(factory);
  const before = files(factory.root);
  assert.throws(() => importInstallation(factory), /Put `product`, `legacy`, `template` and `target` back into factory\.json/);
  assert.deepEqual(files(factory.root), before);
});

test('the factory.json of this repository describes no project: imported ones load, old files stop the start', () => {
  const shipped = (): Factory => {
    const file = join(mkdtempSync(join(tmpdir(), 'factory-projects-')), 'factory.json');
    cpSync(join(import.meta.dirname, '../factory.json'), file);
    return loadFactory(file);
  };
  const factory = shipped();
  assert.deepEqual(Object.values(factory.former).filter((field) => field !== undefined), []);
  importInstallation(factory);
  assert.deepEqual(projectIds(factory), []);
  saveProject(factory, 'learn-language', rewrite);
  importInstallation(factory);
  const { config } = loadProject(factory, 'learn-language');
  assert.deepEqual([config.workflow, config.target, config.pauseAfter], ['rewrite', former.target, ['scaffold']]);

  const unimported = shipped();
  install(unimported);
  const before = files(unimported.root);
  const r = spawnSync('node', [join(import.meta.dirname, 'factory.ts'), 'run', '--config', join(unimported.dir, 'factory.json')], { encoding: 'utf8', timeout: 60_000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Put `product`, `legacy`, `template` and `target` back into factory\.json/);
  const { '.lock': _lock, ...after } = files(unimported.root);
  assert.deepEqual(after, before);
});

test('the very first start creates the project of factory.json; a removed project does not come back', () => {
  const { factory } = factoryIn();
  importInstallation(factory);
  assert.deepEqual(projectIds(factory), ['learn-language']);
  assert.deepEqual(Object.keys(files(factory.root)), ['projects/learn-language/project.json']);
  rmSync(join(factory.projects, 'learn-language'), { recursive: true });
  importInstallation(factory);
  assert.deepEqual(projectIds(factory), []);
});

test('nothing starts or moves while the old process lives', () => {
  const { factory, file } = factoryIn();
  install(factory);
  // This test's own process stands in for the running factory.
  writeFileSync(factory.lock, String(process.pid));
  const before = files(factory.dir);
  const cli = (command: string) => spawnSync('node', [join(import.meta.dirname, 'factory.ts'), command, '--config', file], { encoding: 'utf8', timeout: 30_000 });
  ['run', 'once', 'status', 'pause'].forEach((command) => {
    const r = cli(command);
    assert.equal(r.status, 1, command);
    assert.match(r.stderr, new RegExp(`pid ${process.pid}`), command);
    assert.deepEqual(files(factory.dir), before, command);
  });

  // Stopped, reading commands point to `run`, which imports.
  rmSync(factory.lock);
  const status = cli('status');
  assert.equal(status.status, 1);
  assert.match(status.stderr, /Start the factory once with `npm run factory -- run`/);
  assert.equal(existsSync(factory.projects), false);
});

/** Generates every given project's permissions and answers like OpenCode: whole-value wildcards, the last match wins. */
const permissionsOf = (projects: Record<string, Project>) => {
  const { factory } = factoryIn();
  cpSync(join(import.meta.dirname, '../templates'), join(factory.dir, 'templates'), { recursive: true });
  Object.entries(projects).forEach(([id, project]) => saveProject(factory, id, project));
  const matches = (pattern: string, value: string): boolean => {
    const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.');
    return new RegExp(`^${source.replace(/ \.\*$/, '( .*)?')}$`, 's').test(value);
  };
  const generated = Object.fromEntries(
    Object.keys(projects).map((id) => {
      const { config, paths } = loadProject(factory, id);
      installPermissions(config, paths);
      const [comment, ...json] = readFileSync(join(paths.work, 'opencode.jsonc'), 'utf8').split('\n');
      assert.match(comment, /^\/\/ Generated/);
      return [id, (JSON.parse(json.join('\n')) as { permissions: Rule[] }).permissions];
    }),
  );
  return {
    factory,
    rules: generated,
    denied: (id: string, action: string, resource: string): boolean =>
      generated[id].filter((r) => r.action === action && matches(r.resource, resource)).at(-1)?.effect === 'deny',
  };
};

const LEGACY_COMMANDS = ['git show origin/main:pom.xml', 'git log main', 'git worktree add x', 'ls ../.legacy-sealed'];

test('a rewrite alone gets the firewall, and nothing about other projects', () => {
  const { factory, rules, denied } = permissionsOf({ 'learn-language': rewrite });
  LEGACY_COMMANDS.forEach((command) => assert.equal(denied('learn-language', 'shell', command), true, command));
  const sealed = projectPaths(factory, 'learn-language').legacySealed;
  assert.equal(denied('learn-language', 'external_directory', `${sealed}/*`), true);
  assert.equal(denied('learn-language', 'shell', 'git log origin/rewrite'), false);
  assert.equal(rules['learn-language'].some((r) => r.resource.includes('projects/')), false);
});

test('a goal project alone is only kept from the access token and the removed projects: it can read its default branch', () => {
  const { factory, rules, denied } = permissionsOf({ 'film-search': goal });
  assert.deepEqual(rules['film-search'].filter((r) => r.resource !== '*dashboard-token*' && !/archive/.test(r.resource)), []);
  assert.equal(denied('film-search', 'read', factory.token), true);
  ['cat ../../../dashboard-token', `cat ${factory.token}`].forEach((command) => assert.equal(denied('film-search', 'shell', command), true, command));
  assert.equal(denied('film-search', 'shell', 'git show origin/main:README.md'), false);
  const log = join(factory.root, 'archive/old-app-2026/logs/a.jsonl');
  ['external_directory', 'read', 'edit'].forEach((action) => assert.equal(denied('film-search', action, log), true, action));
  ['ls ../../../archive', `cat ${log}`, 'grep -r x ../../../archive/old-app-2026'].forEach((command) => assert.equal(denied('film-search', 'shell', command), true, command));
  // The repository's own directories of that name stay usable.
  assert.equal(denied('film-search', 'shell', 'ls openspec/changes/archive'), false);
  assert.equal(denied('film-search', 'edit', `${projectPaths(factory, 'film-search').target}/openspec/changes/archive/x/tasks.md`), false);
});

test('side by side, every project is kept out of the others, and only the rewrite is behind the firewall', () => {
  // `film` is a prefix of `film-search`, which must not lock the longer one out of its own directory.
  const ids = ['film', 'film-search', 'learn-language'];
  const { factory, denied } = permissionsOf({ film: goal, 'film-search': goal, 'learn-language': rewrite });
  ids.forEach((own) =>
    ids.forEach((id) => {
      const { work, target } = projectPaths(factory, id);
      const other = id !== own;
      const check = (action: string, resource: string): void => assert.equal(denied(own, action, resource), other, `${own}: ${action} ${resource}`);
      [work, `${work}/*`, `${target}/*`].forEach((dir) => check('external_directory', dir));
      ['read', 'edit'].forEach((action) => check(action, `${target}/README.md`));
      [`${target}/**/*.ts`, `../../${id}/**`].forEach((pattern) => check('glob', pattern));
      [
        `cat ${target}/README.md`,
        `ls ${work}`,
        `ls ${work} -la`,
        `ls "${work}"`,
        `ls '../../${id}'`,
        `cat ../../${id}/journal.jsonl`,
        `git -C ../../${id}/factory-${id} log`,
        `cat ~/software-factory/work/projects/${id}/state.json`,
      ].forEach((command) => check('shell', command));
    }),
  );
  LEGACY_COMMANDS.forEach((command) => {
    assert.equal(denied('learn-language', 'shell', command), true, command);
    assert.equal(denied('film-search', 'shell', command), false, command);
  });
  // The rewrite's legacy checkout is off limits for goal projects too, sealed or not.
  const { legacy, legacySealed } = projectPaths(factory, 'learn-language');
  [legacy, legacySealed].forEach((dir) => assert.equal(denied('film-search', 'external_directory', `${dir}/*`), true, dir));
});

test('the permissions follow the projects and the edited firewall at the next cycle', () => {
  const { factory } = permissionsOf({ 'film-search': goal, 'learn-language': rewrite });
  rmSync(join(factory.projects, 'film-search'), { recursive: true });
  writeFileSync(
    join(factory.dir, 'templates/firewall.opencode.jsonc'),
    '{ /* mine */ "$schema": "https://opencode.ai/config.json",\n"permissions": [\n{ "action": "shell", "resource": "x // y, ]", "effect": "deny" }, // why\n],\n}',
  );
  const { config, paths } = loadProject(factory, 'learn-language');
  installPermissions(config, paths);
  const text = readFileSync(join(paths.work, 'opencode.jsonc'), 'utf8');
  const generated = JSON.parse(text.slice(text.indexOf('\n'))) as { permissions: Rule[] };
  assert.deepEqual({ ...generated, permissions: generated.permissions.filter((r) => !/archive/.test(r.resource)) }, {
    $schema: 'https://opencode.ai/config.json',
    permissions: [
      { action: 'shell', resource: 'x // y, ]', effect: 'deny' },
      ...['read', 'edit', 'glob', 'shell'].map((action) => ({ action, resource: '*dashboard-token*', effect: 'deny' })),
    ],
  });
  assert.equal(existsSync(join(paths.work, 'opencode.jsonc.tmp')), false);
});

const git = (cwd: string, ...args: string[]): string => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

/**
 * A rewrite whose repositories are local bare ones, with a `gh` that clones from them, has no pull
 * requests and records its calls. Its scaffold is merged, so a cycle ends at that checkpoint, without
 * an agent session.
 */
const withLocalGitHub = () => {
  const { factory, file } = factoryIn();
  const hub = join(factory.dir, 'hub');
  const repositories = { 'o/learn-language': 'old app', 'o/film-tracker': 'stack' };
  Object.entries(repositories).forEach(([repo, readme]) => {
    const [bare, seed] = [join(hub, `${repo}.git`), join(factory.dir, 'seed', repo)];
    [bare, seed].forEach((dir) => mkdirSync(dir, { recursive: true }));
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    git(seed, 'init', '-q', '-b', 'main');
    writeFileSync(join(seed, 'README.md'), readme);
    git(seed, 'add', '-A');
    git(seed, 'commit', '-q', '-m', 'first');
    git(seed, 'push', '-q', bare, 'main');
  });
  const seed = join(factory.dir, 'seed/o/learn-language');
  mkdirSync(join(seed, 'openspec'));
  writeFileSync(join(seed, 'openspec/config.yaml'), 'schema: spec-driven\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'scaffold');
  git(seed, 'push', '-q', join(hub, 'o/learn-language.git'), 'main:rewrite');

  const bin = join(factory.dir, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash
echo "$*" >> '${factory.dir}/gh-calls'
case "$1 $2" in
  'repo clone') [ ! -e '${factory.dir}/offline' ] || { echo 'no network' >&2; exit 1; }; git clone --quiet "${hub}/$3.git" "$4" ;;
  'pr list') echo '[]' ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  ['gates', 'templates'].forEach((dir) => cpSync(join(import.meta.dirname, '..', dir), join(factory.dir, dir), { recursive: true }));
  saveProject(factory, 'learn-language', rewrite);
  const PATH = `${bin}:${process.env.PATH}`;
  return {
    factory,
    file,
    env: { ...process.env, PATH },
    hub,
    paths: projectPaths(factory, 'learn-language'),
    clones: (): number => (existsSync(join(factory.dir, 'gh-calls')) ? readFileSync(join(factory.dir, 'gh-calls'), 'utf8').split('\n').filter((l) => l.startsWith('repo clone')).length : 0),
    offline: (on: boolean): void => (on ? writeFileSync(join(factory.dir, 'offline'), '') : rmSync(join(factory.dir, 'offline'))),
    cli: (...args: string[]) => {
      const r = spawnSync('node', [join(import.meta.dirname, 'factory.ts'), ...args, '--config', file], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, PATH } });
      assert.equal(r.status, 0, r.stderr + r.stdout);
      return r.stdout;
    },
    /** Runs `fn` with the fake `gh` in this process. */
    here: async <T>(fn: () => Promise<T>): Promise<T> => {
      const before = process.env.PATH;
      process.env.PATH = PATH;
      try {
        return await fn();
      } finally {
        process.env.PATH = before;
      }
    },
  };
};

test("a paused project's deleted clone comes back after the resume; the owner's clone is unchanged", () => {
  const { factory, hub, paths, clones, cli } = withLocalGitHub();
  // The owner's own clone of the same repository, in the middle of something.
  const own = join(factory.dir, 'learn-language');
  git(factory.dir, 'clone', '-q', join(hub, 'o/learn-language.git'), own);
  git(own, 'switch', '-q', '-c', 'mine');
  writeFileSync(join(own, 'README.md'), 'stashed');
  git(own, 'stash');
  writeFileSync(join(own, 'README.md'), 'uncommitted');
  writeFileSync(join(own, 'new.txt'), 'untracked');
  const before = files(own);

  cli('once');
  assert.equal(readJournal(paths, 2)[0].checkpoint, 'scaffold');
  assert.equal(hasClones(paths, repos), true);
  // Its scaffold is merged, so the template isn't needed, and the clone that an earlier version kept goes.
  assert.equal(clones(), 2);
  assert.equal(existsSync(paths.template), false);
  git(factory.dir, 'clone', '-q', join(hub, 'o/film-tracker.git'), paths.template);
  cli('once');
  assert.deepEqual([existsSync(paths.template), clones()], [false, 2]);
  // The sessions get the gates and the settings, and no OpenSpec configuration of the factory.
  assert.deepEqual(['gates', 'factory.json', 'templates'].map((name) => existsSync(join(paths.target, '.factory', name))), [true, true, false]);
  writeFileSync(join(paths.legacySealed, 'BACKLOG-SOURCES.md'), '# map');

  cli('pause');
  rmSync(paths.target, { recursive: true });
  cli('once');
  assert.equal(existsSync(paths.target), false, 'nothing is cloned while paused');
  cli('resume');
  cli('once');
  assert.equal(git(paths.target, 'rev-parse', 'HEAD'), git(join(hub, 'o/learn-language.git'), 'rev-parse', 'rewrite'));
  assert.equal(git(paths.target, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(paths.legacySealed, 'BACKLOG-SOURCES.md'), 'utf8'), '# map');
  assert.equal(clones(), 3, 'only the target was missing');
  // Held at its checkpoint again, so starting over is possible again.
  assert.deepEqual(readJournal(paths, 2).map((e) => e.event), ['held', 'run-finished']);

  assert.deepEqual(files(own), before);
});

test("the names of the old stack are in a rewrite's clone as the project has them in this cycle", () => {
  const { factory, paths, cli } = withLocalGitHub();
  const file = join(paths.target, '.factory/leak-terms.txt');
  saveProject(factory, 'learn-language', { ...rewrite, leakTerms: ['(?i)\\bdjango\\b', '#region'] });
  cli('once');
  assert.equal(readFileSync(file, 'utf8'), '(?i)\\bdjango\\b\n#region\n');
  assert.equal(git(paths.target, 'status', '--porcelain'), '');
  saveProject(factory, 'learn-language', rewrite);
  cli('once');
  assert.equal(existsSync(file), false);
});

test('a failed clone is recorded and leaves nothing that looks like a clone; the next cycle clones', () => {
  const { paths, offline, cli } = withLocalGitHub();
  offline(true);
  cli('once');
  const error = readJournal(paths, 2)[0];
  assert.equal(error.event, 'cycle-error');
  assert.match(String(error.error), /no network/);
  assert.equal(existsSync(paths.target), false);
  offline(false);
  cli('once');
  assert.equal(hasClones(paths, repos), true);
});

test('with low disk space, the factory waits before it clones, and says so', { timeout: 30_000 }, async () => {
  const { paths, file, env, clones } = withLocalGitHub();
  writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), minFreeDiskGb: 1e9 }));
  const child = spawn('node', [join(import.meta.dirname, 'factory.ts'), 'once', '--config', file], { env });
  try {
    for await (const chunk of child.stdout) if (/paused/.test(String(chunk))) break;
    const [event, ...more] = readJournal(paths, 5);
    assert.equal(event.event, 'paused');
    assert.match(String(event.reason), /low disk space/);
    assert.equal('until' in event, false);
    assert.deepEqual(more, []);
    assert.equal(clones(), 0);
    assert.equal(child.exitCode, null, 'it waits');
  } finally {
    child.kill();
  }
});

test('cloning does not hold up the process, and replaces what an interruption or a deletion left', async () => {
  const { paths, here } = withLocalGitHub();
  // A partial clone, and a target without its repository that still has the legacy checkout in it.
  mkdirSync(join(`${paths.target}.partial`, '.git'), { recursive: true });
  mkdirSync(paths.legacy, { recursive: true });
  writeFileSync(join(paths.legacy, 'BACKLOG-SOURCES.md'), '# map');
  const cloned: string[] = [];
  const ticks = { count: 0 };
  const timer = setInterval(() => (ticks.count += 1), 1);
  await here(() => prepareWorkspace(paths, repos, (repo) => cloned.push(repo)));
  clearInterval(timer);
  assert.ok(ticks.count > 0, 'timers ran while cloning');
  assert.deepEqual(cloned, ['o/learn-language', 'o/learn-language']);
  assert.equal(hasClones(paths, repos), true);
  assert.equal(existsSync(`${paths.target}.partial`), false);
  assert.equal(readFileSync(join(paths.legacySealed, 'README.md'), 'utf8'), 'old app');
  assert.equal(readFileSync(join(paths.legacySealed, 'BACKLOG-SOURCES.md'), 'utf8'), '# map');

  await here(() => prepareWorkspace(paths, repos, (repo) => cloned.push(repo)));
  assert.equal(cloned.length, 2, 'complete clones are only brought up to date');
});

const agentRun = (item: string, apiCost: number, at: string, utilization: number) =>
  `${JSON.stringify({
    at, agent: 'factory-implement', title: 't', stage: 'implement:1.1', item, pr: null, sessionID: at, sessions: [], tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    reportedCost: 0, apiCost, unpriced: 0, quota: { used: { seven_day: 0.1 }, chained: true, last: [{ window: 'seven_day', at: Date.parse(at), utilization, resetsAt: 4102444800 }] },
  })}\n`;

/** The commands on the given projects, none of them cloned. `cli` doesn't check the exit code. */
const commandsOn = (projects: Record<string, Project>) => {
  const { factory, file } = factoryIn();
  mkdirSync(factory.projects, { recursive: true });
  Object.entries(projects).forEach(([id, project], i) => {
    saveProject(factory, id, project);
    const { costs, state } = projectPaths(factory, id);
    writeFileSync(costs, agentRun('F01', i + 1, `2026-12-29T1${i}:00:00.000Z`, 0.4 + i / 10));
    writeFileSync(state, JSON.stringify({ fixAttempts: { 12: 2 }, blocked: null }));
  });
  const args = (rest: string[]): string[] => [join(import.meta.dirname, 'factory.ts'), ...rest, '--config', file];
  return { factory, args, cli: (...rest: string[]) => spawnSync('node', args(rest), { encoding: 'utf8', timeout: 30_000 }) };
};

const both = { 'film-search': goal, 'learn-language': rewrite };
const CHANGES = [['once'], ['pause', 'film-search'], ['resume'], ['reset', '--confirm', 'rewrite'], ['unblock']];

test('without projects, every command says how to describe one', () => {
  const { factory, cli } = commandsOn({});
  [...CHANGES, ['status'], ['costs'], ['watch'], ['status', '--project', 'nope']].forEach((command) => {
    const r = cli(...command);
    assert.equal(r.status, 1, command.join(' '));
    assert.match(r.stderr, /No project yet: describe it in/, command.join(' '));
  });
  assert.deepEqual(files(factory.root), {});
});

test('with one project, commands need no --project', () => {
  const { factory, cli } = commandsOn({ 'learn-language': rewrite });
  const paths = projectPaths(factory, 'learn-language');
  assert.match(cli('status').stdout, /^Project: learn-language\nTarget: o\/learn-language, branch rewrite \(requirements from o\/learn-language@main\)/);
  const costs = cli('costs').stdout;
  assert.match(costs, /^Factory cost: \$1\.00/m);
  assert.doesNotMatch(costs, /By project|learn-language/);

  // Option values are not part of the reason.
  assert.match(cli('pause', 'new', 'skills').stdout, /^Paused learn-language/m);
  assert.equal(readCheckpoints(paths).pause?.reason, 'new skills');
  assert.match(cli('resume').stdout, /^Resumed learn-language/m);
  assert.equal(readCheckpoints(paths).pause, null);
  assert.match(cli('unblock').stdout, /^Unblocked learn-language/);
  assert.deepEqual(loadState(paths.state).fixAttempts, {});
});

test('with two projects, a command that changes something refuses without --project and lists them', () => {
  const { factory, cli } = commandsOn(both);
  const before = files(factory.root);
  [...CHANGES, ['pause', '--project', 'nope'], ['pause', '--project', '../film-search'], ['status', '--project', 'nope']].forEach((command) => {
    const r = cli(...command);
    assert.equal(r.status, 1, command.join(' '));
    assert.match(r.stderr, /The projects are:\n- film-search\n- learn-language\n/, command.join(' '));
    assert.deepEqual(files(factory.root), before, command.join(' '));
  });
  // A mistyped option doesn't count as left out.
  assert.equal(cli('pause', '--projcet', 'film-search').status, 1);
  assert.equal(cli('pause', '--project').status, 1);
  assert.deepEqual(files(factory.root), before);
});

test('with two projects, --project changes that one only', () => {
  const { factory, cli } = commandsOn(both);
  const [film, language] = Object.keys(both).map((id) => projectPaths(factory, id));
  const untouched = files(language.work);
  assert.equal(cli('pause', '--project', 'film-search', 'wait').status, 0);
  assert.equal(readCheckpoints(film).pause?.reason, 'wait');
  assert.equal(cli('resume', '--project=film-search').status, 0);
  assert.equal(readCheckpoints(film).pause, null);
  assert.equal(cli('unblock', '--project', 'film-search').status, 0);
  assert.deepEqual(loadState(film.state).fixAttempts, {});
  assert.deepEqual(files(language.work), untouched);

  // Paused, a cycle ends before it clones.
  const filmBefore = files(film.work);
  cli('pause', '--project', 'learn-language');
  assert.equal(cli('once', '--project', 'learn-language').status, 0);
  assert.deepEqual(readJournal(language, 2).map((e) => e.event), ['held', 'run-finished']);
  assert.equal(cli('reset', '--project', 'learn-language', '--confirm', 'rewrite').status, 0);
  assert.equal(existsSync(language.costs), false);
  assert.deepEqual(files(film.work), filmBefore);
});

test('with two projects, status and costs cover both, or the named one', () => {
  const { factory, cli } = commandsOn(both);
  const status = cli('status');
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, /Project: film-search\nTarget: o\/film-tracker, branch factory\/film-search\n[^]*Project: learn-language\nTarget: o\/learn-language/);
  assert.equal(status.stdout.match(/Factory process: not running/g)?.length, 1);
  const one = cli('status', '--project', 'film-search').stdout;
  assert.doesNotMatch(one, /learn-language/);
  // The quota is shared: the newest reading is the other project's.
  [status.stdout, one].forEach((out) => assert.match(out, /Subscription quota now: week 50%/));

  const costs = cli('costs').stdout;
  assert.match(costs, /^Factory cost: \$3\.00/m);
  assert.match(costs, /By project[^]*learn-language .*\$2\.00[^]*film-search .*\$1\.00[^]*By agent/);
  // Both have an F01.
  assert.match(costs, /^film-search F01 .*\$1\.00/m);
  assert.match(costs, /^learn-language F01 .*\$2\.00/m);
  assert.match(cli('costs', '--project', 'film-search').stdout, /^Factory cost: \$1\.00/m);

  // One that can't be read doesn't hide the other.
  writeFileSync(join(factory.projects, 'film-search/project.json'), '{"workflow":"goal"}');
  const broken = cli('status');
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /Project: film-search\nCan't show its status: [^]*target\.repo is missing[^]*Project: learn-language\nTarget: o\/learn-language/);
});

test('run needs no project, names projects in its output, keeps running and stops for a signal', { timeout: 60_000 }, async () => {
  const { factory, args, cli } = commandsOn({});
  assert.match(cli('run', '--project', 'nope').stderr, /No project yet/);
  // The dashboard's port may be taken by a real factory; `run` only warns then.
  const child = spawn('node', args(['run']));
  const seen = { out: '' };
  child.stdout.on('data', (chunk) => (seen.out += String(chunk)));
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const until = async (what: () => boolean): Promise<void> => {
    while (!what()) await new Promise((resolve) => setTimeout(resolve, 50));
  };
  try {
    await until(() => existsSync(join(factory.root, 'runtime.json')));
    Object.entries(both).forEach(([id, project]) => {
      mkdirSync(projectPaths(factory, id).work, { recursive: true });
      pause(projectPaths(factory, id), 'not yet');
      saveProject(factory, id, project);
    });
    await until(() => /\[learn-language\] held/.test(seen.out) && /\[film-search\] held/.test(seen.out));
    assert.equal(child.exitCode, null);
    // The access token is for this terminal only.
    const token = readFileSync(factory.token, 'utf8').trim();
    assert.ok(seen.out.includes(`access token for changes on the dashboard: ${token}\n`));
    Object.keys(both).forEach((id) => assert.equal(JSON.stringify(files(projectPaths(factory, id).work)).includes(token), false, id));
    assert.match(cli('status').stdout, /Factory process: running[^]*Factory running time: /);
    assert.match(cli('costs').stdout, /Factory running time of film-search: [^]*Factory running time in total: /);
  } finally {
    child.kill('SIGINT');
  }
  assert.equal(await exited, 130);
  [factory.root, ...Object.keys(both).map((id) => projectPaths(factory, id).work)].forEach((work) => assert.equal(readRuntime({ work }).length, 1, work));
});

test('with two projects, watch follows both and names the project on every line', { timeout: 30_000 }, async () => {
  const { factory, args } = commandsOn(both);
  const says = (text: string): string => `${JSON.stringify({ type: 'text', timestamp: 1, sessionID: 's', part: { text } })}\n`;
  const log = (id: string): string => join(projectPaths(factory, id).logs, 'a.jsonl');
  Object.keys(both).forEach((id) => {
    mkdirSync(projectPaths(factory, id).logs);
    writeFileSync(log(id), says(`hello from ${id}`));
  });
  const child = spawn('node', args(['watch']));
  const seen = { out: '' };
  try {
    for await (const chunk of child.stdout) {
      const first = !seen.out;
      seen.out += String(chunk);
      if (first) appendFileSync(log('film-search'), says('more'));
      if (/more/.test(seen.out)) break;
    }
  } finally {
    child.kill();
  }
  assert.match(seen.out, /=== \[film-search\] a\.jsonl\n {2}\[film-search\] .*hello from film-search/);
  assert.match(seen.out, /\[learn-language\] .*hello from learn-language/);
  assert.match(seen.out, /\[film-search\] .*more/);
  assert.equal(seen.out.match(/hello from film-search/g)?.length, 1);
});
