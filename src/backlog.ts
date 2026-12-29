import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const BACKLOG = 'openspec/backlog.md';

const ROADMAPS = 'openspec/roadmaps';

/** A goal's list of items, in the format of the backlog. Named after the project, because the repository can have the lists of earlier ones. */
export const roadmapFile = (id: string): string => `${ROADMAPS}/${id}.md`;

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

/** The items of a list in the format of the backlog. */
export const parseBacklog = (text: string): Item[] =>
  text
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

/** The items in `file`, a list in the format of the backlog. */
export const readBacklog = (target: string, file = BACKLOG): Item[] =>
  parseBacklog(existsSync(join(target, file)) ? readFileSync(join(target, file), 'utf8') : '');

const namesIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : []);

/** The first item ID above every one the repository uses, in its lists and in its changes, archived ones too. */
export const nextItemId = (target: string): string => {
  const listed = [BACKLOG, ...namesIn(join(target, ROADMAPS)).filter((f) => f.endsWith('.md')).map((f) => `${ROADMAPS}/${f}`)].flatMap((file) =>
    readBacklog(target, file).map((item) => item.id.slice(1)),
  );
  const changed = ['openspec/changes', 'openspec/changes/archive'].flatMap((dir) =>
    namesIn(join(target, dir)).flatMap((name) => /^(?:\d{4}-\d{2}-\d{2}-)?f(\d+)-/.exec(name)?.[1] ?? []),
  );
  return `F${String(Math.max(0, ...[...listed, ...changed].map(Number)) + 1).padStart(2, '0')}`;
};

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
