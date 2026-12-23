import { existsSync, mkdirSync, appendFileSync, readFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { must, run } from './sh.ts';

const cloneOrUpdate = (repo: string, ref: string, dir: string): void => {
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(dirname(dir), { recursive: true });
    must('gh', ['repo', 'clone', repo, dir, '--', '--quiet'], dirname(dir));
  }
  must('git', ['fetch', '--quiet', 'origin', ref], dir);
  must('git', ['checkout', '--quiet', '--force', 'FETCH_HEAD'], dir);
  must('git', ['clean', '-fdxq'], dir);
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

export const prepareWorkspace = (
  paths: { target: string; legacy: string; template: string; out: string },
  repos: { target: string; legacy: { repo: string; ref: string }; template: { repo: string; ref: string } },
): void => {
  if (!existsSync(join(paths.target, '.git'))) {
    mkdirSync(dirname(paths.target), { recursive: true });
    must('gh', ['repo', 'clone', repos.target, paths.target, '--', '--quiet'], dirname(paths.target));
  }
  exclude(paths.target, ['.factory/']);
  cloneOrUpdate(repos.legacy.repo, repos.legacy.ref, paths.legacy);
  cloneOrUpdate(repos.template.repo, repos.template.ref, paths.template);
  hideInstructions(paths.legacy);
  hideInstructions(paths.template);
  mkdirSync(paths.out, { recursive: true });
};

const KEEP_ON_START = ['LICENSE'];

/**
 * Creates the migration branch on first run: it starts from the legacy ref, so it shares history
 * with it and cutover is a normal merge, but with an empty tree (only the license kept), because
 * the new application reuses paths like server/, client/ and test/.
 */
export const ensureBranch = (target: string, branch: string, from: string): boolean => {
  must('git', ['fetch', '--quiet', '--prune', 'origin'], target);
  if (run('git', ['rev-parse', '--verify', '--quiet', `origin/${branch}`], target).code === 0) {
    return false;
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
