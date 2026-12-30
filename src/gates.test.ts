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

test('test-guard --report-deleted recognizes the tests of other layouts, which the default mode ignores', () => {
  const remove = ['app/__tests__/a.js', 'e2e/login.ts', 'lib/test_api.py', 'pkg/server_test.go', 'src/main/FooTest.java', 'web/tests/b.ts'];
  const { standard, reporting } = guard({ remove: [...remove, 'src/latest.ts', 'src/contest/a.ts'] });
  assert.deepEqual([standard.code, standard.stdout], [0, PASS]);
  assert.deepEqual(reporting.stdout.split('\n').slice(1, -2), remove);
});

test('test-guard fails on tests switched off in the known folders, in both modes', () => {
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

test('test-guard checks folders it does not know only with --report-deleted', () => {
  // The file before it isn't UTF-8, which must not hide the rest of the diff.
  const { standard, reporting } = guard({ add: { 'packages/a.txt': Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]), 'packages/web/a.spec.ts': "test.skip('a')\n" } });
  assert.deepEqual([standard.code, standard.stdout], [0, PASS]);
  assert.equal(reporting.code, 1);
  assert.match(reporting.stdout, /test\.skip\('a'\)/);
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
  assert.match(on.stdout, /^FAIL: \.github\/workflows\/pipeline\.yml can deploy/);
});

test('deploy-guard fails while DEPLOY_ENABLED is true, and says what to do in any project', () => {
  const r = deployGuard(deployJob(SWITCHED_OFF), 'true');
  assert.equal(r.code, 1);
  assert.match(r.stdout, /^FAIL: DEPLOY_ENABLED is true on o\/film-search\./);
  assert.match(r.stdout, /unset the variable .* or stop the factory/);
  assert.doesNotMatch(r.stdout, /migration|cutover/);
});
