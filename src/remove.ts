import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Factory } from './config.ts';
import { stopTestPod } from './opencode.ts';
import { lockedPid } from './progress.ts';
import { projectPaths } from './projects.ts';

/**
 * Removing a project: its directory moves to work/archive/<id>-<timestamp>/ with its history, costs
 * and logs, and its clones are deleted. GitHub is never asked or told anything, so its branches and
 * pull requests stay, and its repository can be used by another project.
 */
export type RemovalPlan = {
  text: string;
  /** Why it can't be removed right now, if it can't. */
  blocker: string | null;
};

/**
 * Only between two cycles. During one, a session may run in the clone, and even while the project
 * waits for CI or the quota, the cycle would go on afterwards: merge its pull request, for example.
 * `busy`: whether this process is in one. Of another factory process, that isn't known.
 */
const blocker = (factory: Factory, busy: boolean): string | null => {
  const pid = lockedPid(factory);
  if (busy) {
    return "The factory is working on this project. Pause it first and wait until it is held: a running session finishes, and a wait for CI or the quota ends. If you can't wait, stop the factory and remove the project with `npm run factory -- ui`.";
  }
  return pid && pid !== process.pid ? `Another factory process (pid ${pid}) may be working on this project. Remove it on that one's dashboard, or stop that process first.` : null;
};

export const removalPlan = (factory: Factory, id: string, busy: boolean): RemovalPlan => ({
  text: [
    `Removing the project ${id}:`,
    `- moves its history, costs and logs to ${join(factory.root, 'archive', `${id}-<timestamp>`)}`,
    "- deletes the factory's clones of its repositories, with everything in them that isn't pushed",
    '- leaves its branches, pull requests and issues on GitHub as they are',
  ].join('\n'),
  blocker: blocker(factory, busy),
});

/** Why the project isn't removed, or where its history is now. `leftover`: why the clones in there couldn't be deleted. */
export type Removal = { refused: string } | { archive: string; leftover: string | null };

/** Removes a project, also one whose project.json can't be used. `confirm` must be its ID. */
export const removeProject = async (factory: Factory, id: string, confirm: string, busy: boolean): Promise<Removal> => {
  const refused = blocker(factory, busy) ?? (confirm === id ? null : `Not confirmed: type the project's ID \`${id}\` to remove it.`);
  if (refused) return { refused };
  const { work, target, legacy, legacySealed, out } = projectPaths(factory, id);
  // Named after the clone's directory: once that is gone, nothing would find the pod anymore.
  stopTestPod(target);

  const archives = join(factory.root, 'archive');
  const archive = join(archives, `${id}-${new Date().toISOString().replaceAll(':', '-')}`);
  mkdirSync(archives, { recursive: true });
  // In one step, so that the project is either still there or gone, and its history is never in between.
  renameSync(work, archive);

  const moved = (path: string): string => join(archive, path.slice(work.length + 1));
  // The history inside the clones: the gates' output, and the inventory's private map in either of its places.
  [
    { from: out, to: 'out' },
    { from: join(legacySealed, 'BACKLOG-SOURCES.md'), to: 'BACKLOG-SOURCES.md' },
    { from: join(legacy, 'BACKLOG-SOURCES.md'), to: 'BACKLOG-SOURCES.exposed.md' },
  ]
    .filter(({ from }) => existsSync(moved(from)))
    .forEach(({ from, to }) => renameSync(moved(from), join(archive, to)));

  // Not synchronous: with build caches, a clone has tens of GB, and the other projects go on meanwhile.
  const clones = [target, legacySealed].flatMap((dir) => [dir, `${dir}.partial`]);
  const results = await Promise.allSettled([...clones, join(work, 'opencode.jsonc')].map((path) => rm(moved(path), { recursive: true, force: true })));
  const failed = results.filter((r) => r.status === 'rejected').map((r) => String(r.reason));
  console.log(`[${id}] removed; its history is in ${archive}${failed.length ? `, with clones that could not be deleted: ${failed.join('; ')}` : ''}`);
  return { archive, leftover: failed.length ? failed.join('; ') : null };
};
