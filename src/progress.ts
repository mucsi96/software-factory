import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Item, Task } from './backlog.ts';
import { isArchived, nextItem, readBacklog, readTasks } from './backlog.ts';
import type { Paths } from './config.ts';
import { run } from './sh.ts';
import type { Workflow } from './workflows.ts';

export type Progress = {
  bootstrap: { id: string; done: boolean }[];
  items: (Item & { done: boolean })[];
  current: { item: Item; tasks: Task[] } | null;
};

/**
 * The project's progress as merged on origin/<branch>. Never touches the working tree (a running
 * factory may be using it): it extracts openspec/ from the branch into a temporary directory.
 */
export const readProgress = (target: string, branch: string, workflow: Workflow): Progress => {
  run('git', ['fetch', '--quiet', 'origin', branch], target);
  const snapshot = mkdtempSync(join(tmpdir(), 'factory-progress-'));
  try {
    run('bash', ['-c', `git archive --format=tar origin/${branch} openspec 2>/dev/null | tar -x -C "${snapshot}"`], target);
    const item = nextItem(snapshot, workflow.backlog);
    return {
      bootstrap: workflow.bootstrap.map((s) => ({ id: s.id, done: s.done(snapshot) })),
      items: readBacklog(snapshot, workflow.backlog).map((i) => ({ ...i, done: i.status === '-' || isArchived(snapshot, i.changeId) })),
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

export const lockedPid = (paths: Pick<Paths, 'lock'>): number | null => {
  if (!existsSync(paths.lock)) return null;
  const pid = Number(readFileSync(paths.lock, 'utf8'));
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
};
