import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Paths } from './config.ts';

/** One `run` of the factory process: when it started and when it was last seen alive. */
export type RunSpan = { start: number; last: number; estimated?: boolean };

export const RUNTIME_FILE = 'runtime.json';

/** `resetAt`: when the factory was last reset; a run that was going on then counts from there. */
type Runtime = { runs: RunSpan[]; resetAt?: number };

const file = (paths: Paths): string => join(paths.work, RUNTIME_FILE);

const readFile = (paths: Paths): Runtime =>
  existsSync(file(paths)) ? { runs: [], ...(JSON.parse(readFileSync(file(paths), 'utf8')) as Partial<Runtime>) } : { runs: [] };

export const readRuntime = (paths: Paths): RunSpan[] => readFile(paths).runs;

const save = (paths: Paths, runtime: Runtime): void => writeFileSync(file(paths), `${JSON.stringify(runtime, null, 1)}\n`);

/**
 * Records this process's running time: a new span now, refreshed every 30 seconds and on exit. A
 * killed process (Ctrl+C, crash, reboot) loses at most the last 30 seconds.
 */
export const trackRuntime = (paths: Paths): void => {
  const started = Date.now();
  const touch = () => {
    const current = readFile(paths);
    // After a reset (see reset.ts), this run counts only from the reset on.
    const start = Math.max(started, current.resetAt ?? 0);
    const runs = current.runs.filter((r) => r.start !== start);
    save(paths, { ...current, runs: [...runs, { start, last: Date.now() }] });
  };
  touch();
  setInterval(touch, 30_000).unref();
  process.on('exit', touch);
  ['SIGINT', 'SIGTERM'].forEach((signal) =>
    process.once(signal, () => {
      touch();
      process.exit(130);
    }),
  );
};

/** Total running time over all runs; the current run counts up to now while the factory is alive. */
export const totalRuntime = (runs: RunSpan[], running: boolean, now = Date.now()): number =>
  runs.reduce((sum, r, i) => sum + ((running && i === runs.length - 1 ? now : r.last) - r.start), 0);

export const duration = (ms: number): string => {
  const m = Math.floor(ms / 60_000);
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  return d > 0 ? `${d}d ${h % 24}h` : h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
};
