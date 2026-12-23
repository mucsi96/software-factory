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

export const isEmptyRepo = (target: string): boolean => run('git', ['rev-parse', '--verify', 'HEAD'], target).code !== 0
  && run('git', ['ls-remote', '--heads', 'origin'], target).stdout.trim() === '';

export const syncDefaultBranch = (target: string, branch: string): void => {
  if (isEmptyRepo(target)) {
    return;
  }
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
