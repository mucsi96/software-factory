import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLogged } from './sh.ts';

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
