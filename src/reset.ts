import { existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isStarted } from './checkpoints.ts';
import type { Config, Paths } from './config.ts';
import type { Pr } from './github.ts';
import { removeTemplate } from './git.ts';
import { openPrs } from './github.ts';
import { prKind } from './pr.ts';
import { goalBlocker, goalUndo } from './goal-reset.ts';
import { isComplete } from './overview.ts';
import { lockedPid, readJournal } from './progress.ts';
import { must, run } from './sh.ts';
import { journal, loadState, saveState } from './state.ts';
import { RUNTIME_FILE } from './runtime.ts';
import { workflowOf } from './workflows.ts';

/** What is undone on GitHub. */
export type Undo = {
  /** Pull requests to close. */
  prs: Pr[];
  /** Branches to delete, the work branch included. */
  branches: string[];
  /** What else the owner should know before confirming. */
  notes: string[];
};

/**
 * Starting over: everything the factory produced is undone on GitHub (its open pull requests are
 * closed, the work branch and the factory's branches are deleted) and its local history is
 * archived, so the next `run` recreates the work branch (from the legacy ref, or from the base
 * branch of a goal) and starts with the first stage, at zero cost and running time. Nothing is deleted locally: the journal, the
 * cost ledger, the running time, the session logs, the gates' output and the inventory's private
 * map move to the project's archive/<timestamp>/.
 */
export type ResetPlan = Omit<Undo, 'prs'> & {
  branch: string;
  prs: Pick<Pr, 'number' | 'title' | 'url'>[];
  archive: string[];
  /** The stage it starts with afterwards. */
  stage: string;
  /** Why starting over isn't possible right now, if it isn't. Then the rest isn't worked out. */
  blocker: string | null;
};

/** Branch names only the factory creates in a rewrite's repository, so your own branches (on main, say) are never touched. */
export const FACTORY_BRANCH = /^(factory\/bootstrap-[a-z]+|openspec\/(migrate-)?f\d+-[^/]+\/.+)$/;

const WORK_FILES = ['journal.jsonl', 'costs.jsonl', RUNTIME_FILE];

const archivable = (paths: Paths): string[] =>
  [
    ...WORK_FILES.map((f) => join(paths.work, f)),
    paths.logs,
    paths.out,
    join(paths.legacy, 'BACKLOG-SOURCES.md'),
    join(paths.legacySealed, 'BACKLOG-SOURCES.md'),
  ].filter((p) => existsSync(p) && (!statSync(p).isDirectory() || readdirSync(p).length > 0));

/**
 * Only while no agent session can be affected: the factory is stopped, or it is running but the project is held
 * (waiting at a checkpoint or paused) or done, so its loop is idle and reloads everything on the next poll.
 */
const blocker = (config: Config, paths: Paths): string | null => {
  if (!isStarted(paths)) return 'The project has not been started yet, so there is nothing to undo.';
  const never = config.workflow === 'goal' ? goalBlocker(config, paths) : null;
  if (never) return never;
  if (!lockedPid(paths)) return null;
  return readJournal(paths, 1)[0]?.event === 'held' || isComplete(readJournal(paths, 50))
    ? null
    : 'The factory is working. Pause it and wait until it is held (the running session finishes first), or stop it, then start over.';
};

const rewriteUndo = ({ target: { repo, branch } }: Config, paths: Paths): Undo => {
  const cloned = existsSync(join(paths.target, '.git'));
  const prs = cloned ? openPrs(repo, paths.target).filter((pr) => prKind(pr.title) !== null && pr.baseRefName === branch) : [];
  const remote = cloned
    ? must('git', ['ls-remote', '--heads', 'origin'], paths.target)
        .split('\n')
        .map((l) => l.split('\trefs/heads/')[1])
        .filter(Boolean)
    : [];
  return { prs, branches: remote.filter((b) => b === branch || FACTORY_BRANCH.test(b) || prs.some((pr) => pr.headRefName === b)), notes: [] };
};

export const resetPlan = (config: Config, paths: Paths): ResetPlan => {
  const { branch } = config.target;
  const blocked = blocker(config, paths);
  const { prs, branches, notes }: Undo = blocked ? { prs: [], branches: [], notes: [] } : config.workflow === 'goal' ? goalUndo(config, paths) : rewriteUndo(config, paths);
  return {
    branch,
    prs: prs.map(({ number, title, url }) => ({ number, title, url })),
    branches: [...branches.filter((b) => b !== branch), ...branches.filter((b) => b === branch)],
    notes,
    archive: archivable(paths),
    stage: workflowOf(config).bootstrap[0].id,
    blocker: blocked,
  };
};

export const describePlan = (plan: ResetPlan, paths: Paths): string =>
  [
    `Starting over undoes everything the factory did on \`${plan.branch}\`:`,
    plan.prs.length ? `- close ${plan.prs.length} open factory PR(s): ${plan.prs.map((p) => `#${p.number} ${p.title}`).join(', ')}` : '- no open factory PRs to close',
    plan.branches.length ? `- delete ${plan.branches.length} branch(es) on GitHub: ${plan.branches.join(', ')}` : '- no branches to delete on GitHub',
    plan.archive.length
      ? `- move to ${join(paths.work, 'archive', '<timestamp>')}: ${plan.archive.map((p) => p.replace(`${paths.work}/`, '')).join(', ')}`
      : '- nothing to archive',
    '- reset the factory state, checkpoints, cost and running time to zero, and clean the local checkout',
    lockedPid(paths)
      ? `- the running factory stays paused afterwards: resume it to start with the ${plan.stage} stage`
      : `- then \`npm run factory -- run\` starts again with the ${plan.stage} stage`,
    ...plan.notes.map((note) => `Note: ${note}`),
  ].join('\n');

/** Starts over. `confirm` must be the work branch's name. Returns the archive directory. */
export const reset = (config: Config, paths: Paths, confirm: string): string => {
  const plan = resetPlan(config, paths);
  if (plan.blocker) throw new Error(plan.blocker);
  if (confirm !== plan.branch) throw new Error(`Not confirmed: type the branch name \`${plan.branch}\` to start over.`);
  const { repo } = config.target;

  plan.prs.forEach((pr) =>
    must('gh', ['pr', 'close', String(pr.number), '--repo', repo, '--comment', 'Closed: the software factory was reset to start over.'], paths.work),
  );
  plan.branches.forEach((b) => {
    const r = run('gh', ['api', '-X', 'DELETE', `repos/${repo}/git/refs/heads/${b}`], paths.work);
    // Already gone (deleted with its PR, say) is fine; anything else (branch protection) stops the reset.
    if (r.code !== 0 && !/Reference does not exist|Not Found/.test(r.stderr + r.stdout)) {
      throw new Error(`Could not delete branch ${b}: ${(r.stderr || r.stdout).trim()}`);
    }
  });

  const archive = join(paths.work, 'archive', new Date().toISOString().replaceAll(':', '-'));
  mkdirSync(archive, { recursive: true });
  plan.archive.forEach((p) => {
    const name = p.startsWith(paths.work) ? p.slice(paths.work.length + 1).replaceAll('/', '_') : p.split('/').slice(-2).join('_');
    renameSync(p, join(archive, name));
  });
  mkdirSync(paths.out, { recursive: true });
  // So that it is taken over again from the boilerplate's newest state.
  if (config.workflow === 'goal') removeTemplate(paths.template);

  // Its repository stays, and without this the project would take it for somebody else's.
  saveState(paths.state, { fixAttempts: {}, blocked: null, repository: loadState(paths.state).repository });
  // A running factory stays held, so nothing starts until the owner resumes.
  const running = lockedPid(paths) !== null;
  writeFileSync(
    paths.checkpoints,
    `${JSON.stringify({ resumed: {}, pause: running ? { since: new Date().toISOString(), reason: `Reset to start over. Resume to begin with the ${plan.stage} stage.` } : null }, null, 2)}\n`,
  );
  // The running process's runtime tracker counts from here on (see trackRuntime).
  writeFileSync(join(paths.work, RUNTIME_FILE), `${JSON.stringify({ runs: [], resetAt: Date.now() }, null, 1)}\n`);

  if (existsSync(join(paths.target, '.git'))) {
    must('git', ['checkout', '--quiet', '--detach'], paths.target);
    must('git', ['reset', '--quiet', '--hard'], paths.target);
    must('git', ['clean', '-fdq'], paths.target);
    const local = must('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], paths.target).split('\n').filter(Boolean);
    if (local.length) must('git', ['branch', '-q', '-D', ...local], paths.target);
    must('git', ['fetch', '--quiet', '--prune', 'origin'], paths.target);
  }
  journal(paths.state, 'reset', { archive, closed: plan.prs.map((p) => p.number), deleted: plan.branches });
  return archive;
};
