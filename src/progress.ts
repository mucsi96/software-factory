import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Item, Task } from './backlog.ts';
import { BACKLOG, isArchived, nextItem, readBacklog, readTasks } from './backlog.ts';
import type { Paths } from './config.ts';
import { run } from './sh.ts';

/** `legacy`: whether the stage may see the legacy application (only to extract requirements). */
export const BOOTSTRAP = [
  { id: 'scaffold', agent: 'factory-scaffold', legacy: false, done: (t: string) => existsSync(join(t, 'openspec/config.yaml')) },
  { id: 'inventory', agent: 'factory-inventory', legacy: true, done: (t: string) => existsSync(join(t, BACKLOG)) },
] as const;

export type Progress = {
  bootstrap: { id: string; done: boolean }[];
  items: (Item & { done: boolean })[];
  current: { item: Item; tasks: Task[] } | null;
};

/**
 * The migration's progress as merged on origin/<branch>. Never touches the working tree (a running
 * factory may be using it): it extracts openspec/ from the branch into a temporary directory.
 */
export const readProgress = (target: string, branch: string): Progress => {
  run('git', ['fetch', '--quiet', 'origin', branch], target);
  const snapshot = mkdtempSync(join(tmpdir(), 'factory-progress-'));
  try {
    run('bash', ['-c', `git archive --format=tar origin/${branch} openspec 2>/dev/null | tar -x -C "${snapshot}"`], target);
    const item = nextItem(snapshot);
    return {
      bootstrap: BOOTSTRAP.map((s) => ({ id: s.id, done: s.done(snapshot) })),
      items: readBacklog(snapshot).map((i) => ({ ...i, done: i.status === '-' || isArchived(snapshot, i.changeId) })),
      current: item ? { item, tasks: readTasks(snapshot, item.changeId) } : null,
    };
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
};

export type JournalEvent = { at: string; event: string } & Record<string, unknown>;

export const readJournal = (paths: Paths, last: number): JournalEvent[] => {
  const file = join(paths.work, 'journal.jsonl');
  return existsSync(file)
    ? readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .slice(-last)
        .filter(Boolean)
        .map((l) => JSON.parse(l) as JournalEvent)
    : [];
};

export const lockedPid = (paths: Paths): number | null => {
  const lock = join(paths.work, '.lock');
  if (!existsSync(lock)) return null;
  const pid = Number(readFileSync(lock, 'utf8'));
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
};
