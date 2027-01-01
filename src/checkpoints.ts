import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Config, Paths } from './config.ts';
import type { Progress } from './progress.ts';
import { readProgress } from './progress.ts';
import { journal } from './state.ts';
import { workflowOf } from './workflows.ts';

/**
 * Holds let the owner stop the factory between sessions, adjust skills, instructions or the
 * backlog, and resume. A hold is either a configured checkpoint (after the scaffold has installed
 * the project skills, after a boilerplate is taken over, after the backlog is written, after a
 * backlog item is archived) or a manual pause. Only `pause` and `resume` (CLI or dashboard) write this file; the factory only reads it,
 * so they never race with the running factory's own state file.
 */
type Checkpoints = {
  resumed: Record<string, string>;
  /** A manual pause: the factory stops before its next session. `unstarted`: the owner has never let the project begin. */
  pause?: { since: string; reason: string; unstarted?: true } | null;
};

export type Hold = { id: string; reason: string; since?: string; unstarted?: true };

export const readCheckpoints = (paths: Paths): Checkpoints => {
  const stored = existsSync(paths.checkpoints) ? (JSON.parse(readFileSync(paths.checkpoints, 'utf8')) as Partial<Checkpoints>) : {};
  return { ...stored, resumed: stored.resumed ?? {} };
};

const writeCheckpoints = (paths: Paths, c: Checkpoints): void => writeFileSync(paths.checkpoints, `${JSON.stringify(c, null, 2)}\n`);

/** Whether the owner has ever let the project begin. From then on, its repositories and branches are fixed. */
export const isStarted = (paths: Paths): boolean => !readCheckpoints(paths).pause?.unstarted;

/** Holds a new project until the owner starts it, which is its first `resume`. */
export const holdUntilStarted = (paths: Paths): void =>
  writeCheckpoints(paths, { resumed: {}, pause: { since: new Date().toISOString(), reason: 'Paused until you start it for the first time.', unstarted: true } });

/** Whether the checkpoint's milestone is on the migration branch. */
const reached = (progress: Progress, id: string): boolean => {
  const stage = progress.bootstrap.find((s) => s.id === id);
  if (stage) return stage.done;
  return progress.items.some((i) => i.id === id && i.done);
};

const describeCheckpoint = (id: string, config: Config): string =>
  id === 'scaffold'
    ? `Checkpoint after the scaffold: the skills, the agent instructions, openspec/config.yaml and the application${config.workflow === 'rewrite' ? ` taken over from ${config.template.repo}` : ''} are on the work branch. Adjust them there now.${config.workflow === 'rewrite' && !config.leakTerms?.length ? " To keep the names of the old application's stack out of the new one, add them as `leakTerms` to the project's project.json." : ''}`
    : id === 'inventory'
      ? 'Checkpoint after the inventory: the backlog (openspec/backlog.md) is on the migration branch.'
      : id === 'boilerplate'
        ? `Checkpoint after the boilerplate: the skills, the agent instructions, openspec/config.yaml and, if there is one, the application${config.workflow === 'goal' && config.boilerplate ? ` taken over from ${config.boilerplate}` : ''} are on the work branch. Adjust them there now.`
        : id === 'roadmap'
          ? `Checkpoint after the roadmap: the items (${workflowOf(config).backlog}) are on the work branch. Reorder, change or skip them ([-]) there now.${config.workflow === 'goal' && config.newRepository ? ' A stack that the roadmap names (`Stack:`) can be changed there too.' : ''}`
          : `Checkpoint after backlog item ${id}: it is archived.`;

/** What the factory waits for before its next session, if anything: a manual pause or the first reached, unresumed checkpoint. */
export const currentHold = (config: Config, paths: Paths, progress: Progress | null): Hold | null => {
  const c = readCheckpoints(paths);
  if (c.pause) return { id: 'pause', ...c.pause };
  const id = progress ? (config.pauseAfter ?? []).find((cp) => reached(progress, cp) && !c.resumed[cp]) : undefined;
  return id ? { id, reason: describeCheckpoint(id, config) } : null;
};

/** Pauses the factory before its next session (the running session finishes). */
export const pause = (paths: Paths, reason = 'Paused by the owner.'): void => {
  const current = readCheckpoints(paths);
  writeCheckpoints(paths, { ...current, pause: { ...current.pause, since: new Date().toISOString(), reason } });
  journal(paths.state, 'pause-requested', { reason });
};

/** Lifts a manual pause, or else resumes the pending checkpoint. Works whether or not the factory runs. */
export const resume = (config: Config, paths: Paths): string | null => {
  const current = readCheckpoints(paths);
  if (current.pause) {
    writeCheckpoints(paths, { ...current, pause: null });
    journal(paths.state, 'resumed', { checkpoint: 'pause' });
    return 'pause';
  }
  const hold = currentHold(config, paths, readProgress(paths.target, config.target.branch, workflowOf(config)));
  if (!hold) return null;
  writeCheckpoints(paths, { ...current, resumed: { ...current.resumed, [hold.id]: new Date().toISOString() } });
  journal(paths.state, 'resumed', { checkpoint: hold.id });
  return hold.id;
};
