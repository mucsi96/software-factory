import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Pause } from './slots.ts';

export type Blocked = { pr: number; url: string; reason: string; since: string };

/** The pull request that hands a completed goal over to the owner, as last seen on GitHub. */
export type FinalPr = { number: number; url: string; state: 'OPEN' | 'MERGED' | 'CLOSED' };

export type State = {
  fixAttempts: Record<string, number>;
  blocked: Blocked | null;
  /** Only of a goal, and current only while it is complete. */
  final?: FinalPr | null;
  /** Only of a goal with a new repository: whether the factory has begun to create it, or is done with that. */
  repository?: 'creating' | 'created';
};

/** New every time: projects change their state in place. */
const empty = (): State => ({ fixAttempts: {}, blocked: null });

export const loadState = (file: string): State =>
  existsSync(file) ? { ...empty(), ...(JSON.parse(readFileSync(file, 'utf8')) as State) } : empty();

export const saveState = (file: string, state: State): void =>
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);

/** The project a file directly in its directory belongs to, to name it in the console output. */
export const projectOf = (file: string): string => basename(dirname(file));

export const journal = (file: string, event: string, data: Record<string, unknown> = {}): void => {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...data });
  appendFileSync(join(dirname(file), 'journal.jsonl'), `${line}\n`);
  console.log(`[${projectOf(file)}] ${event} ${Object.keys(data).length ? JSON.stringify(data) : ''}`);
};

/** Without `until`, the pause lasts until the next event. */
export const journalPause = (file: string, { ms, reason, openEnded }: Pause): void =>
  journal(file, 'paused', openEnded ? { reason } : { reason, until: new Date(Date.now() + ms).toISOString() });
