import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLogged, runWithin } from './sh.ts';

test('a finished command has its whole log on disk, errors after its output included', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-sh-'));
  const log = join(dir, 'a.jsonl');
  // Whoever waits for a session reads its log right away: its ID for the costs, its messages for the verdict.
  const script = 'head -c 5000000 /dev/zero | tr "\\0" x; echo; exec >&-; sleep 0.1; echo late >&2; exit 3';
  assert.deepEqual(await runLogged('bash', ['-c', script], dir, log, 60_000), { code: 3, timedOut: false });
  const written = readFileSync(log, 'utf8');
  assert.equal(written.length, 5_000_000 + '\nlate\n'.length);
  assert.ok(written.endsWith('x\nlate\n'));
});

test('a command with a time limit gives its output and code, gets no input, and is never rejected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-sh-'));
  // `cat` ends only because its input does.
  assert.deepEqual(await runWithin('bash', ['-c', 'cat; echo out; echo err >&2; exit 3'], dir, 60_000), { code: 3, stdout: 'out\n', stderr: 'err\n', timedOut: false });
  assert.deepEqual(await runWithin('bash', ['-c', 'exit 4', 'secret'], dir, 60_000), { code: 4, stdout: '', stderr: '', timedOut: false });
  const missing = await runWithin('factory-no-such-command', ['secret'], dir, 60_000);
  assert.deepEqual([missing.code, missing.stderr, missing.timedOut], [1, 'spawn factory-no-such-command ENOENT', false]);
  assert.deepEqual(await runWithin('echo', ['a\0b'], dir, 60_000), { code: 1, stdout: '', stderr: '', timedOut: false });
});

test('a command that exceeds its time limit is ended, also while something it started goes on', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-sh-'));
  const started = Date.now();
  const { code, timedOut } = await runWithin('bash', ['-c', 'sleep 8 & wait'], dir, 100);
  assert.deepEqual([code, timedOut], [1, true]);
  assert.ok(Date.now() - started < 5000);
});
