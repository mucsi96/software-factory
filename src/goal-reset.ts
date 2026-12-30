import { parseBacklog, roadmapFile } from './backlog.ts';
import type { GoalConfig, Paths } from './config.ts';
import type { Pr } from './github.ts';
import { branchesUnder, fileOn, hasBranch, openPrs, repoInfo } from './github.ts';
import { readJournal } from './progress.ts';
import type { Undo } from './reset.ts';
import { kindOf, workflowOf } from './workflows.ts';

/** Why a goal can never start over: it would delete a branch the factory didn't create and can't create again. */
export const goalBlocker = ({ target: { repo, branch }, baseBranch }: GoalConfig, paths: Paths): string | null => {
  const cant = (what: string): string => `This project works directly on \`${branch}\`, ${what}. Starting over would delete that branch, so it isn't possible. Undo what you don't want with pull requests of your own.`;
  const info = repoInfo(repo, paths.work);
  if (!info) return `The repository ${repo} doesn't exist on GitHub, or the factory's GitHub login can't see it.`;
  if (branch === info.default_branch) return cant('the default branch of its repository');
  return branch === baseBranch ? cant('its base branch') : null;
};

/**
 * What a goal project created on GitHub. Branch names alone don't tell: earlier projects of the
 * repository, and its people, can use the same ones. But every branch of this project contains its
 * roadmap, and the roadmap lists the change the branch is named after. It is all read from GitHub,
 * so it is also found when the clone is gone. Only the branch that takes over the boilerplate comes before
 * the roadmap, but then the factory created the repository for this project.
 */
export const goalUndo = (config: GoalConfig, paths: Paths): Undo => {
  const { id, baseBranch, boilerplate, target: { repo, branch } } = config;
  const cwd = paths.work;
  const workflow = workflowOf(config);
  const roadmap = roadmapFile(id);
  const journal = readJournal(paths, Infinity);

  const created = ['factory/bootstrap-', 'openspec/']
    .flatMap((prefix) => branchesUnder(repo, prefix, cwd))
    .filter((name) => {
      if (name === 'factory/bootstrap-boilerplate') return boilerplate !== undefined;
      const change = /^openspec\/(f\d+-[^/]+)\/.+$/.exec(name)?.[1];
      if (!change && name !== 'factory/bootstrap-roadmap') return false;
      const list = fileOn(repo, name, roadmap, cwd);
      return list !== null && (!change || parseBacklog(list).some((item) => item.changeId === change));
    });
  /** Pull requests that this project's sessions opened, whatever they called the branch. */
  const opened = new Set(journal.filter((e) => e.event === 'pr-opened').map((e) => e.pr));

  const open = openPrs(repo, cwd);
  const fromOwnBranch = (pr: Pr): boolean => !pr.isCrossRepository && (pr.headRefName === branch || created.includes(pr.headRefName));
  const prs = open.filter((pr) => fromOwnBranch(pr) || opened.has(pr.number) || (pr.baseRefName === branch && kindOf(workflow, pr.title) !== null));
  const heads = prs.filter((pr) => opened.has(pr.number) && !pr.isCrossRepository && pr.headRefName !== baseBranch).map((pr) => pr.headRefName);

  const exists = hasBranch(repo, branch, cwd);
  const others = open.filter((pr) => pr.baseRefName === branch && !prs.includes(pr));
  return {
    prs,
    branches: [...new Set([...created, ...heads, ...(exists ? [branch] : [])])],
    notes: [
      ...(exists && !journal.some((e) => e.event === 'branch-created' && e.branch === branch)
        ? [`\`${branch}\` existed before this project, so commits that aren't the factory's are deleted with it.`]
        : []),
      ...(exists && others.length ? [`GitHub also closes the other pull requests against \`${branch}\`: ${others.map((pr) => `#${pr.number} ${pr.title}`).join(', ')}.`] : []),
      ...(fileOn(repo, baseBranch, roadmap, cwd) === null
        ? []
        : [`\`${baseBranch}\` already has this project's roadmap (\`${roadmap}\`). What is merged there stays, so the project continues with that roadmap instead of writing a new one.`]),
    ],
  };
};
