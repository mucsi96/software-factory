import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const BACKLOG = 'openspec/backlog.md';

export type Item = {
  id: string;
  status: ' ' | '~' | 'x' | '-';
  capability: string;
  kind: 'new' | 'extend';
  title: string;
  changeId: string;
};

const ITEM = /^- \[( |~|x|-)\] \*\*(F\d+) `([^`]+)` \((new|extend)\)\*\* - (.+)$/;

export const changeIdFor = (id: string, capability: string): string =>
  `${id.toLowerCase()}-${capability.replaceAll('/', '-')}`;

/** The items in `file`, a list in the format of the backlog. */
export const readBacklog = (target: string, file = BACKLOG): Item[] =>
  (existsSync(join(target, file)) ? readFileSync(join(target, file), 'utf8') : '')
    .split('\n')
    .map((line) => ITEM.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, status, id, capability, kind, title]) => ({
      id,
      status: status as Item['status'],
      capability,
      kind: kind as Item['kind'],
      title,
      changeId: changeIdFor(id, capability),
    }));

export const isArchived = (target: string, changeId: string): boolean => {
  const dir = join(target, 'openspec/changes/archive');
  return existsSync(dir) && readdirSync(dir).some((name) => name.endsWith(`-${changeId}`));
};

export const isActive = (target: string, changeId: string): boolean =>
  existsSync(join(target, 'openspec/changes', changeId));

/** The change has its design and tasks (the plan PR merged), so implementation can start. */
export const isPlanned = (target: string, changeId: string): boolean =>
  existsSync(join(target, 'openspec/changes', changeId, 'tasks.md'));

export type Task = { id: string; text: string; done: boolean; group: string };

export const readTasks = (target: string, changeId: string): Task[] => {
  const file = join(target, 'openspec/changes', changeId, 'tasks.md');
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => /^\s*- \[( |x)\] (\d+)\.(\d+)\s+(.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, mark, group, n, text]) => ({ id: `${group}.${n}`, group, text, done: mark === 'x' }));
};

export const nextItem = (target: string, file = BACKLOG): Item | null =>
  readBacklog(target, file).find((item) => item.status !== '-' && !isArchived(target, item.changeId)) ?? null;
