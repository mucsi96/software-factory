import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config, Defaults, Factory, Paths, Project } from './config.ts';

/** Why a project can't be used: the field as written in project.json (`legacy.ref`), and what is wrong with it. */
export type Problem = { field: string; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type Check = (value: string) => string | null;

// IDs, repositories and refs become paths and command arguments, so they are held to strict patterns.
export const isId: Check = (v) => (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) ? null : 'must be lowercase kebab-case, like `film-search`');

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

const OVERRIDES = ['models', 'pricing', 'quota', 'opencode', 'budget', 'pauseAfter', 'ci', 'gates'];

const valueAt = (value: unknown, field: string): unknown =>
  field.split('.').reduce<unknown>((v, key) => (isObject(v) && Object.hasOwn(v, key) ? v[key] : undefined), value);

const isModel: Check = (v) => (/^[^\s-]\S*\/\S+$/.test(v) ? null : 'must be a model in the format `provider/model`, like `claude-agent/opus`');

/** The checkpoints a project can name besides its items: the bootstrap stages of its workflow. */
const CHECKPOINTS: Record<Config['workflow'], string[]> = { rewrite: ['scaffold', 'inventory'], goal: ['boilerplate', 'roadmap'] };

/** Problems of the settings that can be changed on the dashboard and would otherwise fail only in a session. */
const overrideProblems = (project: Record<string, unknown>, workflow: Config['workflow']): Problem[] => {
  const { models, pauseAfter } = project;
  const checked = (parent: string, keys: string[], check: Check): Problem[] =>
    keys.flatMap((key) => {
      const value = valueAt(project, `${parent}.${key}`);
      if (value === undefined || value === null) return [];
      const reason = typeof value !== 'string' || !value ? 'is missing' : check(value);
      return reason ? [{ field: `${parent}.${key}`, reason }] : [];
    });
  const stages = CHECKPOINTS[workflow];
  const unknown = Array.isArray(pauseAfter) ? pauseAfter.filter((id) => !stages.includes(String(id)) && !/^F\d+$/.test(String(id))) : [];
  return [
    ...(models === undefined ? [] : checked('models', ['author', 'implement', 'gate'], isModel)),
    ...(unknown.length ? [{ field: 'pauseAfter', reason: `can only name ${stages.map((id) => `\`${id}\``).join(', ')} and backlog items like \`F01\`, not ${unknown.map((id) => `\`${String(id)}\``).join(', ')}` }] : []),
  ];
};

const newRepositoryProblems = ({ newRepository, baseBranch }: Record<string, unknown>): Problem[] => {
  if (newRepository === undefined) return [];
  if (newRepository !== true) return [{ field: 'newRepository', reason: 'can only be `true`; leave it out for a repository that exists' }];
  // A missing or malformed one is reported already.
  return typeof baseBranch === 'string' && baseBranch.trim() && !isRef(baseBranch) && baseBranch !== 'main'
    ? [{ field: 'baseBranch', reason: 'must be `main`: a new repository starts with that branch' }]
    : [];
};

const boilerplateProblems = ({ boilerplate, newRepository }: Record<string, unknown>): Problem[] => {
  if (boilerplate === undefined) return [];
  const reason = typeof boilerplate !== 'string' || !boilerplate.trim() ? 'is empty; leave it out for a repository without one' : isRepo(boilerplate);
  if (reason) return [{ field: 'boilerplate', reason }];
  return newRepository === undefined ? [{ field: 'boilerplate', reason: "can't be used: only a new repository (`newRepository`) can have one" }] : [];
};

/** They become the lines of a file. Whether one is a valid expression only Perl can say, so the gate does. */
const leakTermsProblems = ({ leakTerms }: Record<string, unknown>): Problem[] =>
  leakTerms === undefined || (Array.isArray(leakTerms) && leakTerms.every((term) => typeof term === 'string' && term.trim() && !/[\r\n]/.test(term)))
    ? []
    : [{ field: 'leakTerms', reason: 'must be a list of texts, each a Perl expression on one line, like `["(?i)\\\\bdjango\\\\b"]`' }];

/** Everything wrong with a project, without asking GitHub; empty when it can be used. */
export const projectProblems = (id: string, project: unknown): Problem[] => {
  const badId = isId(id);
  const problems: Problem[] = badId ? [{ field: 'id', reason: badId }] : [];
  const workflow = valueAt(project, 'workflow');
  if (!isObject(project) || (workflow !== 'rewrite' && workflow !== 'goal')) {
    return [...problems, { field: 'workflow', reason: 'must be `rewrite` or `goal`' }];
  }
  const fields = FIELDS[workflow];
  const known = new Set(['workflow', ...Object.keys(fields).map((f) => f.split('.')[0]), ...(workflow === 'goal' ? ['newRepository', 'boilerplate'] : ['leakTerms']), ...OVERRIDES]);
  return [
    ...problems,
    ...Object.entries(fields).flatMap(([field, check]) => {
      const value = valueAt(project, field);
      const reason = typeof value !== 'string' || !value.trim() ? 'is missing' : check(value);
      return reason ? [{ field, reason }] : [];
    }),
    ...(workflow === 'goal' ? [...newRepositoryProblems(project), ...boilerplateProblems(project)] : leakTermsProblems(project)),
    ...overrideProblems(project, workflow),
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

/** What a project of this workflow gets from factory.json. */
export const defaultsOf = ({ defaults }: Factory, workflow: Config['workflow']): Defaults => ({
  ...defaults,
  gates: defaults.gates[workflow] ?? {},
  pauseAfter: defaults.pauseAfter?.[workflow],
});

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

/** The content of project.json without the defaults, and without the `schedule` that earlier versions had. */
export const readProject = (factory: Factory, id: string): unknown => {
  const content: unknown = JSON.parse(readFileSync(projectFile(factory, id), 'utf8'));
  if (!isObject(content)) return content;
  const { schedule: _schedule, ...project } = content;
  return project;
};

/** The other project that works on this repository, if any. GitHub ignores case in names. */
export const projectOfRepo = (factory: Factory, repo: string, except: string): string | null =>
  projectIds(factory).find((id) => {
    if (id === except) return false;
    try {
      return String(valueAt(readProject(factory, id), 'target.repo')).toLowerCase() === repo.toLowerCase();
    } catch {
      // Its file isn't JSON; the dashboard says so.
      return false;
    }
  }) ?? null;

export const loadProject = (factory: Factory, id: string): { config: Config; paths: Paths } => {
  const file = projectFile(factory, id);
  const project = readProject(factory, id) as Project;
  assertValid(id, project, file);
  const defaults = defaultsOf(factory, project.workflow);
  const created = project.workflow === 'goal' && project.newRepository === true;
  const gates = created ? { ...defaults.gates, ...factory.defaults.gates.newRepository } : defaults.gates;
  return { config: { ...(merge({ ...defaults, gates }, project) as Omit<Config, 'id'>), id } as Config, paths: projectPaths(factory, id) };
};

/** Writes project.json in one step, so a reader never sees half of it. */
export const saveProject = (factory: Factory, id: string, project: Project): void => {
  const file = projectFile(factory, id);
  assertValid(id, project, file);
  mkdirSync(join(factory.projects, id), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(project, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
};
