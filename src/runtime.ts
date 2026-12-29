import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Factory, Paths } from './config.ts';
import { projectIds, projectPaths } from './projects.ts';

/** One `run` of the factory process: when it started and when it was last seen alive. */
export type RunSpan = { start: number; last: number; estimated?: boolean };

export const RUNTIME_FILE = 'runtime.json';

/** `resetAt`: when the factory was last reset; a run that was going on then counts from there. */
type Runtime = { runs: RunSpan[]; resetAt?: number };

/** The directory with the file: a project's own, or work/ for the factory as a whole. */
type Work = Pick<Paths, 'work'>;

const file = (paths: Work): string => join(paths.work, RUNTIME_FILE);

const readFile = (paths: Work): Runtime =>
  existsSync(file(paths)) ? { runs: [], ...(JSON.parse(readFileSync(file(paths), 'utf8')) as Partial<Runtime>) } : { runs: [] };

export const readRuntime = (paths: Work): RunSpan[] => readFile(paths).runs;

const save = (paths: Work, runtime: Runtime): void => writeFileSync(file(paths), `${JSON.stringify(runtime, null, 1)}\n`);

/** The factory's own runs, whatever projects it worked on. Before they had a file, one project at a time ran. */
export const factoryRuntime = (factory: Factory): RunSpan[] =>
  existsSync(join(factory.root, RUNTIME_FILE))
    ? readRuntime({ work: factory.root })
    : projectIds(factory)
        .flatMap((id) => readRuntime(projectPaths(factory, id)))
        .sort((a, b) => a.start - b.start);

/** Begins the file of the factory's own runs with those of its projects so far. */
export const startFactoryRuntime = (factory: Factory): void => save({ work: factory.root }, { runs: factoryRuntime(factory) });

/**
 * Records running time while this process lives, for each `work` directory it is asked to: a new
 * span now, refreshed every 30 seconds, when the returned function ends it, and on exit. A killed
 * process (crash, reboot) loses at most the last 30 seconds.
 */
export const runtimeTracker = (): ((paths: Work) => () => void) => {
  const touches = new Set<() => void>();
  const touchAll = (): void => touches.forEach((touch) => touch());
  setInterval(touchAll, 30_000).unref();
  process.on('exit', touchAll);
  // Exiting runs the handler above.
  ['SIGINT', 'SIGTERM'].forEach((signal) => process.once(signal, () => process.exit(130)));

  return (paths) => {
    const started = Date.now();
    const touch = (): void => {
      // A removed project has no directory anymore.
      if (!existsSync(paths.work)) return;
      try {
        const current = readFile(paths);
        // After a reset (see reset.ts), this run counts only from the reset on.
        const start = Math.max(started, current.resetAt ?? 0);
        const runs = current.runs.filter((r) => r.start !== start);
        save(paths, { ...current, runs: [...runs, { start, last: Date.now() }] });
      } catch (e) {
        // Not worth ending the factory for.
        console.warn(`[factory] running time not recorded in ${paths.work}: ${String(e)}`);
      }
    };
    touch();
    touches.add(touch);
    return () => {
      touch();
      touches.delete(touch);
    };
  };
};

/** Total running time over all runs; the current run counts up to now while the factory is alive. */
export const totalRuntime = (runs: RunSpan[], running: boolean, now = Date.now()): number =>
  runs.reduce((sum, r, i) => sum + ((running && i === runs.length - 1 ? now : r.last) - r.start), 0);

/** Total running time; the last run counts up to now while the process lives and still refreshes it. */
export const runningTime = (runs: RunSpan[], pid: number | null): number =>
  totalRuntime(runs, pid !== null && Date.now() - (runs.at(-1)?.last ?? 0) < 120_000);

export const duration = (ms: number): string => {
  const m = Math.floor(ms / 60_000);
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  return d > 0 ? `${d}d ${h % 24}h` : h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
};
