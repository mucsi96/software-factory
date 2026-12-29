import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config, Factory, Paths, Project } from './config.ts';

/** Why a project can't be used: the field as written in project.json (`legacy.ref`), and what is wrong with it. */
export type Problem = { field: string; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type Check = (value: string) => string | null;

// IDs, repositories and refs become paths and command arguments, so they are held to strict patterns.
const isId: Check = (v) => (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) ? null : 'must be lowercase kebab-case, like `film-search`');

const isRepo: Check = (v) =>
  /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/.test(v) && !/\/\.{1,2}$|\.git$/.test(v) ? null : 'must be a GitHub repository in the format `owner/name`';

const isRef: Check = (v) =>
  v !== 'HEAD' && v.split('/').every((part) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) && !/\.\.|\.$|\.lock$/.test(part))
    ? null
    : 'must be a branch name of letters, digits, `.`, `_`, `-` and `/`';

const isText: Check = () => null;

const FIELDS: Record<Config['workflow'], Record<string, Check>> = {
  rewrite: {
    'target.repo': isRepo,
    'target.branch': isRef,
    'product.name': isText,
    'product.title': isText,
    'product.summary': isText,
    'legacy.repo': isRepo,
    'legacy.ref': isRef,
    'template.repo': isRepo,
    'template.ref': isRef,
  },
  goal: { 'target.repo': isRepo, 'target.branch': isRef, goal: isText, baseBranch: isRef },
};

const OVERRIDES = ['models', 'pricing', 'quota', 'opencode', 'budget', 'schedule', 'pauseAfter', 'ci', 'gates'];

const valueAt = (value: unknown, field: string): unknown =>
  field.split('.').reduce<unknown>((v, key) => (isObject(v) && Object.hasOwn(v, key) ? v[key] : undefined), value);

/** Everything wrong with a project, without asking GitHub; empty when it can be used. */
export const projectProblems = (id: string, project: unknown): Problem[] => {
  const badId = isId(id);
  const problems: Problem[] = badId ? [{ field: 'id', reason: badId }] : [];
  const workflow = valueAt(project, 'workflow');
  if (!isObject(project) || (workflow !== 'rewrite' && workflow !== 'goal')) {
    return [...problems, { field: 'workflow', reason: 'must be `rewrite` or `goal`' }];
  }
  const fields = FIELDS[workflow];
  const known = new Set(['workflow', ...Object.keys(fields).map((f) => f.split('.')[0]), ...OVERRIDES]);
  return [
    ...problems,
    ...Object.entries(fields).flatMap(([field, check]) => {
      const value = valueAt(project, field);
      const reason = typeof value !== 'string' || !value.trim() ? 'is missing' : check(value);
      return reason ? [{ field, reason }] : [];
    }),
    ...Object.keys(project)
      .filter((key) => !known.has(key))
      .map((field) => ({ field, reason: `is not a setting of a ${workflow} project` })),
  ];
};

const assertValid = (id: string, project: unknown, where: string): void => {
  const problems = projectProblems(id, project);
  if (problems.length) {
    throw new Error(`Project \`${id}\` (${where}) can't be used:\n${problems.map((p) => `- ${p.field} ${p.reason}`).join('\n')}`);
  }
};

/** `over` wins; objects are merged key by key, anything else (lists too) is replaced as a whole. */
const merge = (base: unknown, over: unknown): unknown =>
  isObject(base) && isObject(over)
    ? { ...base, ...Object.fromEntries(Object.entries(over).map(([k, v]) => [k, Object.hasOwn(base, k) ? merge(base[k], v) : v])) }
    : over;

export const projectPaths = (factory: Factory, id: string): Paths => {
  const work = join(factory.projects, id);
  // Test pods are named after the checkout's directory, so it must differ between projects and from the owner's clones.
  const target = join(work, `factory-${id}`);
  return {
    factory: factory.dir,
    lock: factory.lock,
    work,
    target,
    legacy: join(target, '.factory/legacy'),
    legacySealed: join(work, '.legacy-sealed'),
    template: join(target, '.factory/template'),
    out: join(target, '.factory/out'),
    logs: join(work, 'logs'),
    state: join(work, 'state.json'),
    costs: join(work, 'costs.jsonl'),
    quota: factory.quota,
    gates: join(factory.dir, 'gates'),
    checkpoints: join(work, 'checkpoints.json'),
  };
};

const projectFile = (factory: Factory, id: string): string => join(factory.projects, id, 'project.json');

export const projectIds = (factory: Factory): string[] =>
  existsSync(factory.projects) ? readdirSync(factory.projects).filter((id) => existsSync(projectFile(factory, id))).sort() : [];

/**
 * The projects a command is about: the wanted one, or the only one. With several and none named,
 * `reads` decides: a command that only reads covers all, one that changes something is refused.
 */
export const selectProjects = (factory: Factory, wanted: string | undefined, reads: boolean): string[] => {
  const ids = projectIds(factory);
  const list = ids.map((id) => `- ${id}`).join('\n');
  if (!ids.length) throw new Error(`No project yet: describe it in ${join(factory.projects, '<id>', 'project.json')} (see README.md, Setup).`);
  if (wanted !== undefined) {
    if (!ids.includes(wanted)) throw new Error(`There is no project \`${wanted}\`. The projects are:\n${list}`);
    return [wanted];
  }
  if (ids.length > 1 && !reads) throw new Error(`Several projects exist: name one with \`--project <id>\`. Nothing was changed. The projects are:\n${list}`);
  return ids;
};

export const loadProject = (factory: Factory, id: string): { config: Config; paths: Paths } => {
  const file = projectFile(factory, id);
  const project = JSON.parse(readFileSync(file, 'utf8')) as Project;
  assertValid(id, project, file);
  return { config: { ...(merge(factory.defaults, project) as Omit<Config, 'id'>), id } as Config, paths: projectPaths(factory, id) };
};

/** Writes project.json in one step, so a reader never sees half of it. */
export const saveProject = (factory: Factory, id: string, project: Project): void => {
  const file = projectFile(factory, id);
  assertValid(id, project, file);
  mkdirSync(join(factory.projects, id), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(project, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
};
