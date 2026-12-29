import { statfsSync } from 'node:fs';
import type { Factory } from './config.ts';
import type { Pause } from './slots.ts';
import { waitOut } from './slots.ts';

const GB = 1e9;

/** Nothing tells when space is freed, so it is checked this often. */
const CHECK_MS = 60_000;

/** The space this user can still fill on the file system of `dir`, in bytes. */
export type FreeSpace = (dir: string) => number;

const freeSpace: FreeSpace = (dir) => {
  const { bavail, bsize } = statfsSync(dir);
  return bavail * bsize;
};

/** The wait for free disk space, if the work directory's file system has too little left. */
export const diskPauseOf = ({ root, minFreeDiskGb }: Pick<Factory, 'root' | 'minFreeDiskGb'>, free: FreeSpace = freeSpace): Pause | null => {
  const bytes = free(root);
  if (bytes >= minFreeDiskGb * GB) return null;
  // Rounded down, so it never reads as if there were enough.
  const left = (Math.floor((bytes / GB) * 10) / 10).toFixed(1);
  return { ms: CHECK_MS, openEnded: true, reason: `low disk space: ${left} GB free, at least ${minFreeDiskGb} GB needed (minFreeDiskGb)` };
};

/** Returns once there is enough free disk space; `paused` is told if that takes a wait. */
export const waitForDisk = async (factory: Pick<Factory, 'root' | 'minFreeDiskGb'>, paused: (pause: Pause) => void, free: FreeSpace = freeSpace): Promise<void> => {
  const check = (): Pause | null => diskPauseOf(factory, free);
  const pause = check();
  if (pause) await waitOut(pause, check, paused);
};
