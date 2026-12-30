import { existsSync, mkdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { holdUntilStarted, isStarted } from './checkpoints.ts';
import type { Config, Defaults, Factory, GoalConfig, Project, RewriteConfig } from './config.ts';
import type { RepoInfo } from './github.ts';
import { branchesUnder, hasBranch, login, namesIn, repoInfo } from './github.ts';
import { askForId, firstFree, recordNaming } from './naming.ts';
import type { Problem } from './projects.ts';
import { defaultsOf, loadProject, projectOfRepo, projectPaths, projectProblems, readProject, saveProject } from './projects.ts';

/**
 * A project as the dashboard's form shows it: every field by its name in project.json
 * (`target.repo`), as text. Settings the project doesn't have show the shared default.
 */
export type Values = Record<string, string>;

/** The project a request was about, and what is wrong with it. With any problem, nothing was saved. */
export type Saved = { id: string; problems: Problem[] };

const MODELS = ['author', 'implement', 'gate'] as const;

type Workflow = Config['workflow'];

const valuesOf = (workflow: Workflow, config: Defaults & Partial<Omit<RewriteConfig, 'workflow'> & Omit<GoalConfig, 'workflow'>>): Values => ({
  workflow,
  'target.repo': config.target?.repo ?? '',
  ...(workflow === 'goal'
    ? { goal: config.goal ?? '', baseBranch: config.baseBranch ?? '', boilerplate: config.boilerplate ?? '' }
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
  pauseAfter: (config.pauseAfter ?? []).join(', '),
});

/** What decides where the project works. The clones and the work branch are made from it, so it is fixed after the start. */
const FIXED: Record<Workflow, string[]> = {
  rewrite: ['workflow', 'target.repo', 'legacy.repo', 'legacy.ref', 'template.repo', 'template.ref'],
  goal: ['workflow', 'target.repo', 'baseBranch', 'boilerplate'],
};

/** The form's starting point for a new project of this workflow. */
export const newValues = (factory: Factory, workflow: Workflow): Values => valuesOf(workflow, defaultsOf(factory, workflow));

/** The form of an existing project. `newRepository`: whether its repository is one that the factory creates, or has created. */
export const editorOf = (factory: Factory, id: string): { values: Values; started: boolean; fixed: string[]; newRepository: boolean } => {
  const { config, paths } = loadProject(factory, id);
  const started = isStarted(paths);
  return { values: valuesOf(config.workflow, config), started, fixed: started ? FIXED[config.workflow] : [], newRepository: config.workflow === 'goal' && config.newRepository === true };
};

/** One line each, because the texts become part of prompts and configuration files. Only the goal, which is quoted as a whole, keeps its lines. */
const tidy = (field: string, value: string): string => (field === 'goal' ? value.replace(/\r\n?/g, '\n') : value.replace(/\s+/g, ' ')).trim();

const fill = (base: Values, given: Values): Values => ({ ...base, ...Object.fromEntries(Object.entries(given).map(([field, value]) => [field, tidy(field, value)])) });

/** The project the values describe, on this work branch. A setting equal to the shared default isn't stored, so it follows the default. */
const projectOf = (factory: Factory, v: Values, workBranch: string, existing: Partial<Project>): Project => {
  const defaults = defaultsOf(factory, v.workflow as Workflow);
  const { models: _models, pauseAfter: _pauseAfter, boilerplate: _boilerplate, ...kept } = existing as Partial<Project> & Pick<GoalConfig, 'boilerplate'>;
  const models = Object.fromEntries(MODELS.map((role) => [role, v[`models.${role}`] || null] as const).filter(([role, model]) => model !== defaults.models[role]));
  const pauseAfter = v.pauseAfter.split(/[\s,]+/).filter(Boolean);
  const target = { repo: v['target.repo'], branch: workBranch };
  return {
    ...kept,
    ...(v.workflow === 'goal'
      ? { workflow: 'goal', target, goal: v.goal, baseBranch: v.baseBranch, ...(v.boilerplate ? { boilerplate: v.boilerplate } : {}) }
      : {
          workflow: 'rewrite',
          target,
          product: { name: v['product.name'], title: v['product.title'], summary: v['product.summary'] },
          legacy: { repo: v['legacy.repo'], ref: v['legacy.ref'] },
          template: { repo: v['template.repo'], ref: v['template.ref'] },
        }),
    ...(Object.keys(models).length ? { models } : {}),
    ...(isDeepStrictEqual(pauseAfter, defaults.pauseAfter ?? []) ? {} : { pauseAfter }),
  };
};

const goalBranch = (id: string): string => `factory/${id}`;

const belongsTo = (other: string): Problem => ({ field: 'target.repo', reason: `already belongs to the project \`${other}\`` });

const UNKNOWN_REPOSITORY = "doesn't exist on GitHub, or the factory's GitHub login can't see it";

/**
 * Fills in the repositories and branches that were left empty, and checks them all on GitHub. Problems found without asking it come along.
 * The project stays on the work branch `kept`; without one, the factory chooses it.
 * Without an ID, nothing is said about one, and the work branch of a goal is still to be set.
 */
const settle = (factory: Factory, id: string | null, given: Values, existing: Partial<Project>, kept?: string): { project: Project; problems: Problem[] } => {
  const isGoal = given.workflow === 'goal';
  // Any valid ID will do for the checks while there is none.
  const checkedId = id ?? 'new';
  const workBranch = kept ?? (isGoal ? goalBranch(checkedId) : 'rewrite');
  const v: Values = { ...given, ...(isGoal ? {} : { 'legacy.repo': given['legacy.repo'] || given['target.repo'] }) };
  // What is wrong with a value that was filled in from another field is said at that field.
  const derived = new Set(['target.branch', ...(!isGoal && !given['legacy.repo'] ? ['legacy.repo'] : [])]);
  // Branches still missing here are the default branches, known only after asking GitHub.
  const refs = Object.fromEntries((isGoal ? ['baseBranch'] : ['legacy.ref', 'template.ref']).map((field) => [field, v[field] || 'main']));
  const known = projectProblems(checkedId, projectOf(factory, { ...v, ...refs }, workBranch, existing));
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
    else if (!derived.has(field)) problems.push({ field, reason: UNKNOWN_REPOSITORY });
    return info;
  };
  const branch = (field: string, info: RepoInfo | null): void => {
    if (!info || wrong.has(field)) return;
    v[field] ||= info.default_branch;
    if (!hasBranch(info.full_name, v[field], factory.dir)) problems.push({ field, reason: `must be an existing branch: \`${info.full_name}\` has no \`${v[field]}\`` });
  };

  const target = repository('target.repo');
  if (target) {
    const other = projectOfRepo(factory, target.full_name, id ?? '') ?? projectOfRepo(factory, given['target.repo'], id ?? '');
    if (other) problems.push(belongsTo(other));
    if (target.archived) problems.push({ field: 'target.repo', reason: 'is archived, so nothing can be pushed to it' });
    else if (!target.permissions?.push) problems.push({ field: 'target.repo', reason: "can't be used: the factory's GitHub login has no push access to it" });
    // Everything is merged into the work branch without the owner, and a rewrite empties it. Only a goal that already works there may go on.
    if (workBranch === target.default_branch && !(isGoal && (kept || id === null))) {
      problems.push({ field: 'target.repo', reason: `can't be used: its default branch is \`${workBranch}\`, the branch the factory would work on` });
    }
  }
  if (isGoal) branch('baseBranch', target);
  else {
    const legacy = repository('legacy.repo');
    branch('legacy.ref', legacy);
    if (target && legacy?.full_name === target.full_name && v['legacy.ref'] === workBranch && workBranch !== target.default_branch) {
      problems.push({ field: 'legacy.ref', reason: `can't be \`${workBranch}\`: the new application is built on that branch` });
    }
    branch('template.ref', repository('template.repo'));
  }

  const project = projectOf(factory, v, workBranch, existing);
  // Again, because GitHub's answers are checked by the same rules.
  return { project, problems: problems.length ? problems : projectProblems(checkedId, project) };
};

/** What a request has as `target.repo` for a goal whose repository the factory is to create. No repository is called so, without an owner. */
const NEW_REPOSITORY = 'new';

/** Like `settle`, for a repository that is still to be created: there is nothing to ask GitHub about but its boilerplate. */
const settleNew = (factory: Factory, id: string, given: Values, existing: Partial<Project>, workBranch: string): { project: Project; problems: Problem[] } => {
  const settled = (boilerplate: string): { project: Project; problems: Problem[] } => {
    const project = projectOf(factory, { ...given, baseBranch: given.baseBranch || 'main', boilerplate }, workBranch, { ...existing, newRepository: true } as Partial<Project>);
    return { project, problems: projectProblems(id, project) };
  };
  const asGiven = settled(given.boilerplate);
  if (!given.boilerplate || asGiven.problems.some((p) => p.field === 'boilerplate')) return asGiven;
  const info = repoInfo(given.boilerplate, factory.dir);
  const rejected = (reason: string) => ({ ...asGiven, problems: [...asGiven.problems, { field: 'boilerplate', reason }] });
  if (!info) return rejected(UNKNOWN_REPOSITORY);
  if (!hasBranch(info.full_name, info.default_branch, factory.dir)) return rejected('has no commit, so there is nothing to take over');
  // GitHub's own name, which differs after a rename.
  return settled(info.full_name);
};

const isWorkflow = (value: string): value is Workflow => Object.hasOwn(FIXED, value);

/** Values the form of this workflow doesn't have. */
const refused = (given: Values, known: Values): Problem[] =>
  Object.keys(given)
    .filter((field) => !Object.hasOwn(known, field))
    .map((field) => ({ field, reason: "can't be set here" }));

/** Saves a new project, which waits for the owner to start it. */
const create = (factory: Factory, id: string, project: Project): void => {
  const paths = projectPaths(factory, id);
  mkdirSync(paths.work, { recursive: true });
  // First, so that a running factory never sees the project without its pause.
  holdUntilStarted(paths);
  saveProject(factory, id, project);
};

/** The names a goal can't have because an earlier one left a branch or a roadmap with it in the repository. */
const namesLeftIn = ({ repo }: Project['target'], baseBranch: string, cwd: string): Set<string> => {
  const prefix = goalBranch('');
  return new Set([
    // Of `factory/a/b` it is `a`, because Git can't have a branch `factory/a` next to it.
    ...branchesUnder(repo, prefix, cwd).map((branch) => branch.slice(prefix.length).split('/')[0]),
    // The work branch starts with the base branch's files, and with a roadmap the factory wouldn't write one.
    ...namesIn(repo, baseBranch, 'openspec/roadmaps', cwd).map((file) => file.replace(/\.md$/, '')),
  ]);
};

/**
 * Creates a project that waits for the owner to start it. Its planning model is asked for the ID once everything else
 * is known to be right. Throws if there is no usable answer.
 */
export const addProject = async (factory: Factory, given: Values): Promise<Saved> => {
  const workflow = given.workflow ?? 'rewrite';
  if (!isWorkflow(workflow)) return { id: '', problems: [{ field: 'workflow', reason: 'must be `rewrite` or `goal`' }] };
  const base = newValues(factory, workflow);
  const not = refused(given, base);
  if (not.length) return { id: '', problems: not };
  const values = fill(base, given);
  // Only for a new repository, which will be this login's.
  const owner = workflow === 'goal' && values['target.repo'] === NEW_REPOSITORY ? login(factory.dir) : null;
  // Any valid ID will do for the checks while there is none.
  const { project, problems } = owner ? settleNew(factory, 'new', { ...values, 'target.repo': `${owner}/new` }, {}, goalBranch('new')) : settle(factory, null, values, {});
  if (problems.length) return { id: '', problems };
  const left = project.workflow === 'goal' && !owner ? namesLeftIn(project.target, project.baseBranch, factory.dir) : new Set<string>();
  const naming = await askForId(factory, project, values['models.author'] || null);
  // From here on nothing else runs, so no other request can take the repository or the ID.
  const other = owner ? null : projectOfRepo(factory, project.target.repo, '');
  if (other) return { id: '', problems: [belongsTo(other)] };
  /** Whether a repository to be created can't have this name. One that another project is to get isn't on GitHub yet. */
  const isRepoTaken = (repo: string): boolean => projectOfRepo(factory, repo, '') !== null || repoInfo(repo, factory.dir) !== null;
  const id = firstFree(naming.id, (name) => left.has(name) || existsSync(projectPaths(factory, name).work) || (owner !== null && isRepoTaken(`${owner}/${name}`)));
  create(factory, id, project.workflow === 'goal' ? { ...project, target: { repo: owner ? `${owner}/${id}` : project.target.repo, branch: goalBranch(id) } } : project);
  recordNaming(factory, id, naming);
  return { id, problems: [] };
};

/** Changes a project from its next cycle on. Fields that aren't given stay as they are. Returns the problems, like `addProject`. */
export const editProject = (factory: Factory, id: string, given: Values): Problem[] => {
  const { values: current, started } = editorOf(factory, id);
  const never = Object.entries({ id, workflow: current.workflow }).filter(([field, value]) => given[field] !== undefined && given[field] !== value);
  const not = [...refused(given, { ...current, id }), ...never.map(([field]) => ({ field, reason: "can't be changed" }))];
  if (not.length) return not;
  const { id: _id, ...values } = fill(current, given);
  const fixed = FIXED[current.workflow as Workflow];
  const existing = readProject(factory, id) as Project;
  if (!started) {
    // The form doesn't show the old application's repository: when it is the project's own, it moves along.
    if (current.workflow === 'rewrite' && given['legacy.repo'] === undefined && current['legacy.repo'] === current['target.repo']) values['legacy.repo'] = '';
    // In another repository, the stored branch could be the default branch or somebody's own.
    const sameRepo = values['target.repo'].toLowerCase() === current['target.repo'].toLowerCase();
    // Only a new repository can have a boilerplate, and the form doesn't ask for one when another repository is chosen.
    if (!sameRepo && given.boilerplate === undefined && current.workflow === 'goal') values.boilerplate = '';
    const { newRepository, ...rest } = existing as Project & Pick<GoalConfig, 'newRepository'>;
    const { project, problems } =
      newRepository && sameRepo
        ? settleNew(factory, id, { ...values, 'target.repo': current['target.repo'] }, rest, existing.target.branch)
        : settle(factory, id, values, rest, sameRepo ? existing.target.branch : undefined);
    if (!problems.length) saveProject(factory, id, project);
    return problems;
  }
  const moved = fixed.filter((field) => values[field] !== current[field]);
  const project = projectOf(factory, { ...values, ...Object.fromEntries(fixed.map((field) => [field, current[field]])) }, existing.target.branch, existing);
  const problems = [...moved.map((field) => ({ field, reason: "can't be changed after the project has been started" })), ...projectProblems(id, project)];
  if (!problems.length) saveProject(factory, id, project);
  return problems;
};
