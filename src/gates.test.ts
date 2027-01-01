import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { Result } from './sh.ts';
import { must, run } from './sh.ts';

const GUARD = join(import.meta.dirname, '../gates/test-guard.sh');
const PASS = 'PASS: no tests were switched off.\n';

type Change = { before?: string[]; remove?: string[]; add?: Record<string, string | Buffer> };

/** Runs test-guard in both modes on a repository whose branch removes and adds the given files. */
const guard = ({ before = [], remove = [], add = {} }: Change): { standard: Result; reporting: Result } => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-gates-'));
  const git = (...args: string[]) => must('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], dir);
  const put = (file: string, content: string | Buffer): void => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  };
  try {
    git('init', '-q', '-b', 'main');
    ['README.md', ...before, ...remove].forEach((file) => put(file, `${file}\n`));
    git('add', '-A');
    git('commit', '-qm', 'before');
    git('switch', '-qc', 'step');
    remove.forEach((file) => rmSync(join(dir, file)));
    Object.entries(add).forEach(([file, content]) => put(file, content));
    git('add', '-A');
    git('commit', '-qm', 'step', '--allow-empty');
    return { standard: run('bash', [GUARD, dir, 'main'], dir), reporting: run('bash', [GUARD, '--report-deleted', dir, 'main'], dir) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test('test-guard passes a change that adds tests and removes other files, in both modes', () => {
  const { standard, reporting } = guard({ remove: ['server/old.rs', 'openspec/changes/a/specs/b/spec.md'], add: { 'test/a.spec.ts': "test('a', () => {});\n" } });
  assert.deepEqual([standard.code, standard.stdout], [0, PASS]);
  assert.deepEqual([reporting.code, reporting.stdout], [0, PASS]);
});

test('test-guard fails on deleted test files, and only reports them with --report-deleted', () => {
  const remove = ['client/b.test.ts', 'server/src/tests.rs', 'test/a.ts'];
  const { standard, reporting } = guard({ remove });
  assert.deepEqual([standard.code, standard.stdout], [1, `FAIL: test files were deleted:\n${remove.join('\n')}\n`]);
  assert.equal(reporting.code, 0);
  assert.match(reporting.stdout, /^REPORT: test files were deleted or moved\./);
  assert.deepEqual(reporting.stdout.split('\n').slice(1), [...remove, PASS.trim(), '']);
});

test('test-guard recognizes the deleted tests of every layout, in both modes', () => {
  const remove = ['app/__tests__/a.js', 'e2e/login.ts', 'lib/test_api.py', 'pkg/server_test.go', 'src/main/FooTest.java', 'web/tests/b.ts'];
  const { standard, reporting } = guard({ remove: [...remove, 'src/latest.ts', 'src/contest/a.ts'] });
  assert.deepEqual([standard.code, standard.stdout], [1, `FAIL: test files were deleted:\n${remove.join('\n')}\n`]);
  assert.equal(reporting.code, 0);
  assert.deepEqual(reporting.stdout.split('\n').slice(1, -2), remove);
});

test('test-guard fails on tests switched off, in both modes', () => {
  const lines = ["test.only('a')", "it.skip('a')", "describe.fixme('a')", "xit('a')", '#[ignore]', 'test.describe.configure({ retries: 2 })'];
  lines.forEach((line) => {
    const { standard, reporting } = guard({ add: { 'test/a.spec.ts': `${line}\n` } });
    [standard, reporting].forEach((r) => {
      assert.equal(r.code, 1, line);
      assert.ok(r.stdout.includes(`+${line}\n`), r.stdout);
      assert.doesNotMatch(r.stdout, /PASS/);
    });
  });
});

test('test-guard finds tests switched off in any folder, in both modes', () => {
  // The file before it isn't UTF-8, which must not hide the rest of the diff.
  const { standard, reporting } = guard({ add: { 'packages/a.txt': Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]), 'packages/web/a.spec.ts': "it.skip('a')\n" } });
  [standard, reporting].forEach((r) => {
    assert.equal(r.code, 1);
    assert.match(r.stdout, /it\.skip\('a'\)/);
  });
});

test('test-guard --report-deleted still fails on a switched off test next to a deleted one', () => {
  const { reporting } = guard({ remove: ['test/a.ts'], add: { 'test/b.ts': "test.skip('b')\n" } });
  assert.equal(reporting.code, 1);
  assert.match(reporting.stdout, /^REPORT: [\s\S]*test\/a\.ts\n[\s\S]*FAIL: /);
});

test('test-guard fails in both modes when the base is unknown', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-gates-'));
  try {
    must('git', ['init', '-q'], dir);
    [[], ['--report-deleted']].forEach((option) => assert.notEqual(run('bash', [GUARD, ...option, dir, 'origin/nope'], dir).code, 0));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Runs deploy-guard on a repository with this workflow, whose variable DEPLOY_ENABLED has this value on "GitHub". */
const deployGuard = (workflow: string, enabled = ''): Result => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-gates-'));
  const [bin, target] = [join(dir, 'bin'), join(dir, 'target')];
  try {
    [bin, join(target, '.github/workflows')].forEach((d) => mkdirSync(d, { recursive: true }));
    writeFileSync(join(target, '.github/workflows/pipeline.yml'), workflow);
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$1 $2" in 'repo view') echo o/film-search;; 'variable get') echo '${enabled}';; *) exit 1;; esac\n`);
    chmodSync(join(bin, 'gh'), 0o755);
    return run('bash', [join(import.meta.dirname, '../gates/deploy-guard.sh'), target, 'origin/main'], target, { PATH: `${bin}${delimiter}${process.env.PATH}` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const deployJob = (condition: string): string => `on: push\njobs:\n  deploy:\n${condition}    steps:\n      - run: kubectl apply -f app.yml\n`;
const SWITCHED_OFF = "    if: vars.DEPLOY_ENABLED == 'true' && (github.ref == 'refs/heads/main')\n";

test('deploy-guard passes a deploy job that waits for DEPLOY_ENABLED, and fails one that does not', () => {
  const off = deployGuard(deployJob(SWITCHED_OFF));
  assert.deepEqual([off.code, off.stdout], [0, 'PASS: no workflow can deploy while DEPLOY_ENABLED is unset.\n']);
  const on = deployGuard(deployJob("    if: github.ref == 'refs/heads/main'\n"));
  assert.equal(on.code, 1);
  assert.match(on.stdout, /^FAIL: \.github\/workflows\/pipeline\.yml: the job `deploy` can deploy or publish .*\n +line 6: run: kubectl apply -f app\.yml\n$/);
});

test('deploy-guard fails while DEPLOY_ENABLED is true, and says what to do in any project', () => {
  const r = deployGuard(deployJob(SWITCHED_OFF), 'true');
  assert.equal(r.code, 1);
  assert.match(r.stdout, /^FAIL: DEPLOY_ENABLED is true on o\/film-search\./);
  assert.match(r.stdout, /unset the variable .* or stop the factory/);
  assert.doesNotMatch(r.stdout, /migration|cutover/);
});

/** A workflow with these jobs: the lines of each, below its name. */
const workflow = (jobs: Record<string, string[]>): string =>
  ['on: [push, pull_request]', 'jobs:', ...Object.entries(jobs).flatMap(([name, lines]) => [`  ${name}:`, ...lines.map((line) => `    ${line}`)]), ''].join('\n');

/** The jobs that deploy-guard names. */
const failing = (jobs: Record<string, string[]>): string[] => {
  const r = deployGuard(workflow(jobs));
  const names = [...r.stdout.matchAll(/^FAIL: \.github\/workflows\/pipeline\.yml: the job `(.+?)`/gm)].map((m) => m[1] ?? '');
  assert.equal(r.code, names.length ? 1 : 0, r.stdout + r.stderr);
  return names;
};

const CONDITION = "vars.DEPLOY_ENABLED == 'true'";

test('deploy-guard checks every job, and names only the one that is not switched off', () => {
  const publish = [`if: ${CONDITION}`, 'steps:', '  - run: docker push ghcr.io/o/film-search'];
  const deploy = ['steps:', '  - run: kubectl apply -f app.yml'];
  assert.deepEqual(failing({ publish, deploy }), ['deploy']);
  assert.deepEqual(failing({ deploy, publish }), ['deploy']);
});

test('deploy-guard knows commands and actions that publish', () => {
  const steps = [
    'run: docker push ghcr.io/o/film-search', 'run: podman push film-search', 'run: docker compose push', 'run: docker buildx build --push .',
    'run: npm publish', 'run: pnpm -r publish', 'run: npm --prefix client publish --access public', 'run: yarn npm publish', 'run: cargo publish', 'run: twine upload dist/*',
    'run: gh release create v1', 'run: gh release upload v1 app.zip', 'uses: softprops/action-gh-release@v3', 'uses: actions/create-release@v1', 'uses: ncipollo/release-action@v1',
    'with: { push: true }',
  ];
  steps.forEach((step) => assert.deepEqual(failing({ release: ['steps:', `  - ${step}`] }), ['release'], step));
  ['true', "${{ github.event_name != 'pull_request' }}"].forEach((push) =>
    assert.deepEqual(failing({ image: ['steps:', '  - uses: docker/build-push-action@v7', '    with:', `      push: ${push}`] }), ['image'], push));
  assert.deepEqual(failing({ release: ['steps:', '  - run: |', '      npm run build', '      npm publish'] }), ['release']);
});

test('deploy-guard passes jobs that only build, test or log in', () => {
  const build = ['steps:', '  - uses: docker/login-action@v4', '  - uses: docker/build-push-action@v7', '    with:', '      push: false', '      load: true', '  - run: docker build -t app .'];
  assert.deepEqual(failing({ build, push: ['steps:', '  - run: npm run publish-check'] }), []);
});

test('deploy-guard accepts the condition on the steps that publish, if each has it', () => {
  const push = (...condition: string[]): string[] => ['  - name: Push', '    run: docker push app', ...condition.map((c) => `    if: ${c}`)];
  const build = (...steps: string[][]): string[] => ['steps:', '  - run: npm test', ...steps.flat(), 'timeout-minutes: 5'];
  assert.deepEqual(failing({ build: build(push(CONDITION)) }), []);
  assert.deepEqual(failing({ build: build(push(CONDITION), push(CONDITION)) }), []);
  assert.deepEqual(failing({ build: build(push(CONDITION), push()) }), ['build']);
  assert.deepEqual(failing({ build: build(['  - run: npm run lint', `    if: ${CONDITION}`], push()) }), ['build']);
  // YAML also allows the steps at the indentation of `steps:`.
  assert.deepEqual(failing({ build: ['steps:', `- if: ${CONDITION}`, '  run: docker push app', '- run: npm test'] }), []);
});

test('deploy-guard ignores comments', () => {
  const deploy = [`# if: ${CONDITION}`, `if: github.ref == 'refs/heads/main' # ${CONDITION}`, 'steps:', `  - run: kubectl apply -f app.yml # ${CONDITION}`];
  assert.deepEqual(failing({ deploy }), ['deploy']);
  assert.deepEqual(failing({ test: ['steps:', '  - run: npm test # never docker push', '  # kubectl apply -f app.yml'] }), []);
  assert.deepEqual(failing({ release: ['steps:', '  - run: echo "film # 1" && npm publish'] }), ['release']);
});

test('deploy-guard accepts only a condition that nothing gets around', () => {
  const main = "github.ref == 'refs/heads/main'";
  const passes = (...condition: string[]): boolean => failing({ deploy: [...condition, 'steps:', '  - run: kubectl apply -f app.yml'] }).length === 0;
  const waiting = [
    `if: ${main} && ${CONDITION}`, `if: ${CONDITION} && (${main} || github.event_name == 'release')`, `if: (${CONDITION} && ${main}) && success()`,
    `if: \${{ ${CONDITION} }}`, `if: "${CONDITION}"`, "if: 'vars.DEPLOY_ENABLED == ''true'''", `if: ${CONDITION} && github.actor != 'a||b'`,
  ];
  waiting.forEach((condition) => assert.ok(passes(condition), condition));
  assert.ok(passes('if: >-', `  ${CONDITION} &&`, `  ${main}`));
  assert.ok(passes('if: |', `  ${CONDITION}`));
  const open = [
    `if: ${CONDITION} || ${main}`, `if: ${main} && success() || ${CONDITION}`, `if: (${CONDITION} || ${main})`, `if: ${main} && (${CONDITION} || success())`,
    `if: "!(${CONDITION})"`, "if: vars.DEPLOY_ENABLED != 'true'", `if: \${{ ${CONDITION} }} && ${main}`, `env: { A: "${CONDITION}" }`,
  ];
  open.forEach((condition) => assert.ok(!passes(condition), condition));
  assert.ok(!passes('if: |', `  \${{ ${CONDITION} }}`), 'the line end makes it a text, which is always true');
  assert.ok(!passes('if: >-', `  ${CONDITION}`, `  || ${main}`));
});

test('deploy-guard fails on what it cannot read', () => {
  const unreadable = ['', 'on: push\n', 'on: push\njobs: { deploy: { steps: [] } }\n', 'on: push\njobs:\n  deploy: { steps: [{ run: make ship }] }\n'];
  unreadable.forEach((text) => {
    const r = deployGuard(text);
    assert.equal(r.code, 1, text);
    assert.match(r.stdout, /^FAIL: \.github\/workflows\/pipeline\.yml: .* can't be read\./, text);
  });
  assert.deepEqual(failing({ ship: [`if: ${CONDITION}`, 'steps:', '  - &ship', '    run: npm publish'], again: ['steps:', '  - *ship'] }), ['again']);
});
