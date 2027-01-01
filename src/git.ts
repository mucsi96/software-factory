import { existsSync, mkdirSync, appendFileSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { must, mustAsync, run } from './sh.ts';

/** Untracked files kept across refreshes: the inventory's private map stays with the legacy checkout, behind the firewall. */
const KEEP_IN_CHECKOUT = ['/BACKLOG-SOURCES.md'];

const isClone = (dir: string): boolean => existsSync(join(dir, '.git'));

const partialOf = (dir: string): string => `${dir}.partial`;

/**
 * Clones into a directory next to `dir` and renames it when complete, so an interrupted clone is
 * never taken for a usable one. Whatever is left at `dir` without a repository is replaced.
 */
const clone = async (repo: string, dir: string): Promise<void> => {
  const partial = partialOf(dir);
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(dirname(dir), { recursive: true });
  await mustAsync('gh', ['repo', 'clone', repo, partial, '--', '--quiet'], dirname(dir));
  KEEP_IN_CHECKOUT.filter((file) => existsSync(join(dir, file))).forEach((file) => renameSync(join(dir, file), join(partial, file)));
  rmSync(dir, { recursive: true, force: true });
  renameSync(partial, dir);
};

const update = (ref: string, dir: string): void => {
  must('git', ['fetch', '--quiet', 'origin', ref], dir);
  must('git', ['checkout', '--quiet', '--force', 'FETCH_HEAD'], dir);
  must('git', ['clean', '-fdxq', ...KEEP_IN_CHECKOUT.flatMap((p) => ['-e', p])], dir);
};

const hideInstructions = (dir: string): void =>
  ['AGENTS.md', 'CLAUDE.md']
    .map((name) => join(dir, name))
    .filter(existsSync)
    .forEach((file) => renameSync(file, `${file}.reference`));

const exclude = (target: string, patterns: string[]): void => {
  const file = join(target, '.git/info/exclude');
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const missing = patterns.filter((p) => !current.split('\n').includes(p));
  if (missing.length) {
    appendFileSync(file, `\n${missing.join('\n')}\n`);
  }
};

type LegacyPaths = { legacy: string; legacySealed: string };

/**
 * The information firewall. The legacy checkout is visible (at `.factory/legacy/`) only to the
 * sessions that extract requirements from it. For every other session it is moved out of the
 * target to `legacySealed`, which the permissions in .opencode/opencode.jsonc deny to every agent,
 * so the new application is built from the specs alone. A rename is atomic and instant, and
 * unlike a symlink it keeps search tools working inside the checkout.
 */
export const exposeLegacy = (paths: LegacyPaths, visible: boolean): void => {
  const [from, to] = visible ? [paths.legacySealed, paths.legacy] : [paths.legacy, paths.legacySealed];
  if (existsSync(from) && !existsSync(to)) {
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
  }
};

type WorkspacePaths = { target: string; out: string } & LegacyPaths;

/** What a project works with until it is done. Only a rewrite has a legacy application. */
export type Repos = { target: string; legacy?: { repo: string; ref: string } };

/** Whether every clone in `repos` is there. The legacy one counts in either of its places. */
export const hasClones = (paths: WorkspacePaths, repos: Repos): boolean =>
  isClone(paths.target) && (!repos.legacy || isClone(paths.legacySealed) || isClone(paths.legacy));

/**
 * Clones what is missing and brings the legacy checkout up to date. `beforeClone`
 * is awaited before each clone, which can take minutes and a lot of disk space.
 */
export const prepareWorkspace = async (
  paths: WorkspacePaths,
  repos: Repos,
  beforeClone: (repo: string) => unknown = () => {},
): Promise<void> => {
  const ensure = async (repo: string, dir: string): Promise<void> => {
    if (isClone(dir)) return;
    await beforeClone(repo);
    await clone(repo, dir);
  };
  // First, so that replacing what is left of the target never takes the legacy checkout with it.
  exposeLegacy(paths, false);
  await ensure(repos.target, paths.target);
  exclude(paths.target, ['.factory/']);
  if (repos.legacy) {
    await ensure(repos.legacy.repo, paths.legacySealed);
    update(repos.legacy.ref, paths.legacySealed);
    hideInstructions(paths.legacySealed);
  }
  mkdirSync(paths.out, { recursive: true });
};

/** What a project takes over at its beginning: the template of a rewrite, or the boilerplate of a goal. Without a `ref`, its default branch. */
export type Source = { repo: string; ref?: string };

const remotesOf = (dir: string): string[] => must('git', ['remote'], dir).split('\n').filter(Boolean);

/**
 * Clones the source, if it isn't there yet. It isn't updated afterwards, so its gates see what the author saw.
 * Without a remote, nothing in it reaches GitHub. That is the last step, so a clone that still has one is not complete.
 */
export const prepareTemplate = async ({ repo, ref }: Source, dir: string, beforeClone: () => unknown): Promise<void> => {
  if (isClone(dir) && !remotesOf(dir).length) return;
  await beforeClone();
  await clone(repo, dir);
  if (ref !== undefined) update(ref, dir);
  hideInstructions(dir);
  // A fork's clone has two.
  remotesOf(dir).forEach((remote) => must('git', ['remote', 'remove', remote], dir));
};

export const removeTemplate = (dir: string): void => [dir, partialOf(dir)].forEach((d) => rmSync(d, { recursive: true, force: true }));

const KEEP_ON_START = ['LICENSE'];

/**
 * Creates the work branch on GitHub if it isn't there. A goal continues the code of the branch `from`.
 * A rewrite starts from the legacy ref, so it shares history with it and cutover is a normal merge,
 * but `emptied` (only the license kept), because the new application reuses paths like server/, client/ and test/.
 */
export const ensureBranch = (target: string, branch: string, from: string, content: 'full' | 'emptied'): boolean => {
  must('git', ['fetch', '--quiet', '--prune', 'origin'], target);
  if (run('git', ['rev-parse', '--verify', '--quiet', `origin/${branch}`], target).code === 0) {
    return false;
  }
  if (content === 'full') {
    must('git', ['push', '--quiet', 'origin', `refs/remotes/origin/${from}:refs/heads/${branch}`], target);
    return true;
  }
  must('git', ['switch', '--quiet', '--force', '-C', branch, `origin/${from}`], target);
  must('git', ['rm', '-r', '-q', '--', '.', ...KEEP_ON_START.map((f) => `:!${f}`)], target);
  must('git', ['commit', '--quiet', '-m', `chore: start the ${branch} branch with an empty tree for the migration`], target);
  must('git', ['push', '--quiet', '-u', 'origin', branch], target);
  return true;
};

export const syncBranch = (target: string, branch: string): void => {
  must('git', ['fetch', '--quiet', '--prune', 'origin'], target);
  must('git', ['switch', '--quiet', '--force', branch], target);
  must('git', ['reset', '--quiet', '--hard', `origin/${branch}`], target);
  must('git', ['clean', '-fdq'], target);
};

export const checkoutPr = (target: string, repo: string, pr: number): void => {
  must('git', ['clean', '-fdq'], target);
  must('gh', ['pr', 'checkout', String(pr), '--repo', repo, '--force'], target);
};

export const headSha = (target: string): string => must('git', ['rev-parse', 'HEAD'], target);
