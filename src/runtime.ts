import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Paths } from './config.ts';

/** One `run` of the factory process: when it started and when it was last seen alive. */
export type RunSpan = { start: number; last: number; estimated?: boolean };

const file = (paths: Paths): string => join(paths.work, 'runtime.json');

export const readRuntime = (paths: Paths): RunSpan[] =>
  existsSync(file(paths)) ? ((JSON.parse(readFileSync(file(paths), 'utf8')) as { runs: RunSpan[] }).runs ?? []) : [];

const save = (paths: Paths, runs: RunSpan[]): void => writeFileSync(file(paths), `${JSON.stringify({ runs }, null, 1)}\n`);

/**
 * Records this process's running time: a new span now, refreshed every 30 seconds and on exit. A
 * killed process (Ctrl+C, crash, reboot) loses at most the last 30 seconds.
 */
export const trackRuntime = (paths: Paths): void => {
  const start = Date.now();
  const touch = () => {
    const runs = readRuntime(paths).filter((r) => r.start !== start);
    save(paths, [...runs, { start, last: Date.now() }]);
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
