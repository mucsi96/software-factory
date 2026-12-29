import { existsSync, mkdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { holdUntilStarted, isStarted } from './checkpoints.ts';
import type { Config, Defaults, Factory, GoalConfig, Project, RewriteConfig } from './config.ts';
import type { RepoInfo } from './github.ts';
import { hasBranch, repoInfo } from './github.ts';
import type { Problem } from './projects.ts';
import { defaultsOf, loadProject, projectOfRepo, projectPaths, projectProblems, readProject, saveProject } from './projects.ts';

/**
 * A project as the dashboard's form shows it: every field by its name in project.json
 * (`target.repo`), as text. Settings the project doesn't have show the shared default.
 */
export type Values = Record<string, string>;

const MODELS = ['author', 'implement', 'gate'] as const;

/** The owner's agreement to working on the default branch: the name of that branch. It is asked for, not stored. */
const CONFIRMATION = 'confirmDefaultBranch';

type Workflow = Config['workflow'];

const valuesOf = (workflow: Workflow, config: Defaults & Partial<Omit<RewriteConfig, 'workflow'> & Omit<GoalConfig, 'workflow'>>): Values => ({
  workflow,
  'target.repo': config.target?.repo ?? '',
  'target.branch': config.target?.branch ?? '',
  ...(workflow === 'goal'
    ? { goal: config.goal ?? '', baseBranch: config.baseBranch ?? '' }
    : {
        'product.name': config.product?.name ?? '',
        'product.title': config.product?.title ?? '',
        'product.summary': config.product?.summary ?? '',
        'legacy.repo': config.legacy?.repo ?? '',
        'legacy.ref': config.legacy?.ref ?? '',
        'template.repo': config.template?.repo ?? '',
        'template.ref': config.template?.ref ?? '',
      }),
  ...Object.fromEntries(MODELS.map((role) => [`models.${role}`, config.models[role] ?? ''])),
  'schedule.windowStart': config.schedule?.windowStart ?? '',
  'schedule.windowEnd': config.schedule?.windowEnd ?? '',
  pauseAfter: (config.pauseAfter ?? []).join(', '),
});

/** What decides where the project works. The clones and the work branch are made from it, so it is fixed after the start. */
const FIXED: Record<Workflow, string[]> = {
  rewrite: ['workflow', 'target.repo', 'target.branch', 'legacy.repo', 'legacy.ref', 'template.repo', 'template.ref'],
  goal: ['workflow', 'target.repo', 'target.branch', 'baseBranch'],
};

/** The form's starting point for a new project of this workflow. */
export const newValues = (factory: Factory, workflow: Workflow): Values => valuesOf(workflow, defaultsOf(factory, workflow));

/** The form of an existing project. */
export const editorOf = (factory: Factory, id: string): { values: Values; started: boolean; fixed: string[] } => {
  const { config, paths } = loadProject(factory, id);
  const started = isStarted(paths);
  return { values: valuesOf(config.workflow, config), started, fixed: started ? FIXED[config.workflow] : [] };
};

/** One line each, because the texts become part of prompts and configuration files. Only the goal, which is quoted as a whole, keeps its lines. */
const tidy = (field: string, value: string): string => (field === 'goal' ? value.replace(/\r\n?/g, '\n') : value.replace(/\s+/g, ' ')).trim();

const fill = (base: Values, given: Values): Values => ({ ...base, ...Object.fromEntries(Object.entries(given).map(([field, value]) => [field, tidy(field, value)])) });

/** The project the values describe. A setting equal to the shared default isn't stored, so it follows the default. */
const projectOf = (factory: Factory, v: Values, existing: Partial<Project>): Project => {
  const defaults = defaultsOf(factory, v.workflow as Workflow);
  const { models: _models, schedule: _schedule, pauseAfter: _pauseAfter, ...kept } = existing;
  const models = Object.fromEntries(MODELS.map((role) => [role, v[`models.${role}`] || null] as const).filter(([role, model]) => model !== defaults.models[role]));
  const [windowStart, windowEnd] = [v['schedule.windowStart'], v['schedule.windowEnd']];
  const schedule = windowStart || windowEnd ? { windowStart, windowEnd } : null;
  const pauseAfter = v.pauseAfter.split(/[\s,]+/).filter(Boolean);
  const target = { repo: v['target.repo'], branch: v['target.branch'] };
  return {
    ...kept,
    ...(v.workflow === 'goal'
      ? { workflow: 'goal', target, goal: v.goal, baseBranch: v.baseBranch }
      : {
          workflow: 'rewrite',
          target,
          product: { name: v['product.name'], title: v['product.title'], summary: v['product.summary'] },
          legacy: { repo: v['legacy.repo'], ref: v['legacy.ref'] },
          template: { repo: v['template.repo'], ref: v['template.ref'] },
        }),
    ...(Object.keys(models).length ? { models } : {}),
    ...(isDeepStrictEqual(schedule, defaults.schedule) ? {} : { schedule }),
    ...(isDeepStrictEqual(pauseAfter, defaults.pauseAfter ?? []) ? {} : { pauseAfter }),
  };
};

/** Fills in the repositories and branches that were left empty, and checks them all on GitHub. Problems found without asking it come along. */
const settle = (factory: Factory, id: string, { [CONFIRMATION]: confirmed, ...given }: Values, existing: Partial<Project>): { project: Project; problems: Problem[] } => {
  const isGoal = given.workflow === 'goal';
  const v: Values = {
    ...given,
    'target.branch': given['target.branch'] || (isGoal ? `factory/${id}` : 'rewrite'),
    ...(isGoal ? {} : { 'legacy.repo': given['legacy.repo'] || given['target.repo'] }),
  };
  // What is wrong with a value that was filled in from another field is said at that field.
  const derived = new Set([...(!isGoal && !given['legacy.repo'] ? ['legacy.repo'] : []), ...(isGoal && !given['target.branch'] ? ['target.branch'] : [])]);
  // Branches still missing here are the default branches, known only after asking GitHub.
  const refs = Object.fromEntries((isGoal ? ['baseBranch'] : ['legacy.ref', 'template.ref']).map((field) => [field, v[field] || 'main']));
  const known = projectProblems(id, projectOf(factory, { ...v, ...refs }, existing));
  const problems = known.filter((p) => !derived.has(p.field));
  const wrong = new Set(known.map((p) => p.field));

  const asked = new Map<string, RepoInfo | null>();
  const ask = (repo: string): RepoInfo | null => {
    const key = repo.toLowerCase();
    if (!asked.has(key)) asked.set(key, repoInfo(repo, factory.dir));
    return asked.get(key) ?? null;
  };
  /** The repository in `field`. Its name is replaced by GitHub's own, which differs after a rename. */
  const repository = (field: string): RepoInfo | null => {
    if (wrong.has(field)) return null;
    const info = ask(v[field]);
    if (info) v[field] = info.full_name;
    else if (!derived.has(field)) problems.push({ field, reason: "doesn't exist on GitHub, or the factory's GitHub login can't see it" });
    return info;
  };
  const branch = (field: string, info: RepoInfo | null): void => {
    if (!info || wrong.has(field)) return;
    v[field] ||= info.default_branch;
    if (!hasBranch(info.full_name, v[field], factory.dir)) problems.push({ field, reason: `must be an existing branch: \`${info.full_name}\` has no \`${v[field]}\`` });
  };

  const target = repository('target.repo');
  if (target) {
    const other = projectOfRepo(factory, target.full_name, id) ?? projectOfRepo(factory, given['target.repo'], id);
    if (other) problems.push({ field: 'target.repo', reason: `already belongs to the project \`${other}\`` });
    if (target.archived) problems.push({ field: 'target.repo', reason: 'is archived, so nothing can be pushed to it' });
    else if (!target.permissions?.push) problems.push({ field: 'target.repo', reason: "can't be used: the factory's GitHub login has no push access to it" });
    if (v['target.branch'] === target.default_branch) {
      // A rewrite empties its branch, and starting over deletes it.
      if (!isGoal) problems.push({ field: 'target.branch', reason: `can't be the repository's default branch, \`${target.default_branch}\`` });
      else if (confirmed !== target.default_branch) {
        problems.push({
          field: CONFIRMATION,
          reason: `must be confirmed: \`${target.default_branch}\` is the default branch of \`${target.full_name}\`, so every pull request that passes its gates is merged into it without you, and may be deployed`,
        });
      }
    }
  }
  if (isGoal) branch('baseBranch', target);
  else {
    const legacy = repository('legacy.repo');
    branch('legacy.ref', legacy);
    if (target && legacy?.full_name === target.full_name && v['legacy.ref'] === v['target.branch'] && v['target.branch'] !== target.default_branch) {
      problems.push({ field: 'target.branch', reason: "can't be the legacy application's branch" });
    }
    branch('template.ref', repository('template.repo'));
  }

  const project = projectOf(factory, v, existing);
  // Again, because GitHub's answers are checked by the same rules.
  return { project, problems: problems.length ? problems : projectProblems(id, project) };
};

const isWorkflow = (value: string): value is Workflow => Object.hasOwn(FIXED, value);

/** Values the form of this workflow doesn't have. */
const refused = (given: Values, known: Values): Problem[] =>
  Object.keys(given)
    .filter((field) => field !== 'id' && !Object.hasOwn(known, field) && !(known.workflow === 'goal' && field === CONFIRMATION))
    .map((field) => ({ field, reason: "can't be set here" }));

/** Creates a project that waits for the owner to start it. Returns what is wrong with it, if anything; then nothing is saved. */
export const addProject = (factory: Factory, given: Values): Problem[] => {
  const id = (given.id ?? '').trim();
  const workflow = given.workflow ?? 'rewrite';
  if (!isWorkflow(workflow)) return [{ field: 'workflow', reason: 'must be `rewrite` or `goal`' }];
  const base = newValues(factory, workflow);
  const not = refused(given, base);
  if (not.length) return not;
  const { id: _id, ...values } = fill(base, given);
  const { project, problems } = settle(factory, id, values, {});
  const paths = projectPaths(factory, id);
  // A directory without a project.json counts too: its files would become the new project's.
  const used = !problems.some((p) => p.field === 'id') && existsSync(paths.work) ? [{ field: 'id', reason: `is already used: ${paths.work} exists` }] : [];
  if (used.length || problems.length) return [...used, ...problems];
  mkdirSync(paths.work, { recursive: true });
  // First, so that a running factory never sees the project without its pause.
  holdUntilStarted(paths);
  saveProject(factory, id, project);
  return [];
};

/** Changes a project from its next cycle on. Fields that aren't given stay as they are. Returns the problems, like `addProject`. */
export const editProject = (factory: Factory, id: string, given: Values): Problem[] => {
  const { values: current, started } = editorOf(factory, id);
  const never = Object.entries({ id, workflow: current.workflow }).filter(([field, value]) => given[field] !== undefined && given[field] !== value);
  const not = [...refused(given, current), ...never.map(([field]) => ({ field, reason: "can't be changed" }))];
  if (not.length) return not;
  const { id: _id, ...values } = fill(current, given);
  const fixed = FIXED[current.workflow as Workflow];
  const existing = readProject(factory, id) as Project;
  if (!started) {
    // The form doesn't show the old application's repository: when it is the project's own, it moves along.
    if (current.workflow === 'rewrite' && given['legacy.repo'] === undefined && current['legacy.repo'] === current['target.repo']) values['legacy.repo'] = '';
    const { project, problems } = settle(factory, id, values, existing);
    if (!problems.length) saveProject(factory, id, project);
    return problems;
  }
  const moved = fixed.filter((field) => values[field] !== current[field]);
  const project = projectOf(factory, { ...values, ...Object.fromEntries(fixed.map((field) => [field, current[field]])) }, existing);
  const problems = [...moved.map((field) => ({ field, reason: "can't be changed after the project has been started" })), ...projectProblems(id, project)];
  if (!problems.length) saveProject(factory, id, project);
  return problems;
};
