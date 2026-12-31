/**
 * Loaded by `npm test` in the process of each test file. Gives it a temporary directory of its own and
 * removes that at the end, so nothing the tests or the programs they start leave behind fills /tmp.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'factory-tests-'));
process.env.TMPDIR = dir;
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
// An interrupted run ends each test file with SIGTERM, which alone would skip the removal.
process.on('SIGTERM', () => process.exit(143));
