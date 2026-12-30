import { FACTORY_MARKER } from './comments.ts';
import { must, mustAsync, run, sleep } from './sh.ts';

export type Pr = {
  number: number;
  title: string;
  headRefName: string;
  baseRefName: string;
  url: string;
  /** From a fork: a branch of the repository itself with the name `headRefName` is another one. */
  isCrossRepository: boolean;
};

export const openPrs = (repo: string, cwd: string): Pr[] =>
  JSON.parse(
    must(
      'gh',
      ['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '100', '--json', 'number,title,headRefName,baseRefName,url,isCrossRepository'],
      cwd,
    ),
  ) as Pr[];

export type HandedOver = Pick<Pr, 'number' | 'url'> & { state: 'OPEN' | 'MERGED' | 'CLOSED'; headRefOid: string; body: string };

/** Every pull request from one branch of the repository to another, also merged and closed ones, newest first. */
export const prsBetween = (repo: string, head: string, base: string, cwd: string): HandedOver[] =>
  (
    JSON.parse(
      must(
        'gh',
        ['pr', 'list', '--repo', repo, '--head', head, '--base', base, '--state', 'all', '--limit', '100', '--json', 'number,url,state,headRefOid,body,isCrossRepository'],
        cwd,
      ),
    ) as (HandedOver & { isCrossRepository: boolean })[]
  )
    // `--head` also finds branches with this name in forks.
    .filter((pr) => !pr.isCrossRepository)
    .sort((a, b) => b.number - a.number);

export const createPr = (repo: string, pr: { head: string; base: string; title: string; body: string }, cwd: string): Pick<Pr, 'number' | 'url'> => {
  const printed = must('gh', ['pr', 'create', '--repo', repo, '--head', pr.head, '--base', pr.base, '--title', pr.title, '--body', pr.body], cwd);
  const [url, number] = /https:\/\/\S+\/pull\/(\d+)/.exec(printed) ?? [];
  if (!url) throw new Error(`gh pr create didn't print the address of the pull request: ${printed}`);
  return { number: Number(number), url };
};

export const appendToPr = (repo: string, pr: Pick<HandedOver, 'number' | 'body'>, text: string, cwd: string): void => {
  must('gh', ['pr', 'edit', String(pr.number), '--repo', repo, '--body', `${pr.body.trimEnd()}\n\n${text}`], cwd);
};

/** What GitHub has at `path`, or null when there is nothing the factory's login can see. */
const lookUp = (path: string, cwd: string, options: readonly string[] = []): string | null => {
  const r = run('gh', ['api', path, ...options], cwd);
  if (r.code === 0) return r.stdout;
  // 409: the repository has no commit yet, so it has no branch either.
  if (/HTTP (404|409)/.test(r.stderr)) return null;
  throw new Error(`GitHub can't be asked about ${path}: ${(r.stderr || r.stdout).trim()}`);
};

/** The name of the factory's GitHub login. */
export const login = (cwd: string): string => {
  const found = lookUp('user', cwd);
  if (found === null) throw new Error("GitHub doesn't know the factory's login");
  return (JSON.parse(found) as { login: string }).login;
};

export type RepoInfo = { full_name: string; default_branch: string; archived: boolean; permissions?: { push: boolean } };

export const repoInfo = (repo: string, cwd: string): RepoInfo | null => {
  const found = lookUp(`repos/${repo}`, cwd);
  return found === null ? null : (JSON.parse(found) as RepoInfo);
};

/** Every repository the factory's login has access to, latest push first. Asked without blocking, because it takes seconds. */
export const ownRepos = async (cwd: string): Promise<(RepoInfo & { pushed_at: string | null })[]> => {
  const found = JSON.parse(await mustAsync('gh', ['api', 'user/repos?sort=pushed&direction=desc&per_page=100', '--paginate'], cwd)) as (RepoInfo & { pushed_at: string | null })[];
  // A push between two pages moves the repositories, so one can come twice or in the wrong place.
  return [...new Map(found.map((r) => [r.full_name, r])).values()].sort((a, b) => Date.parse(b.pushed_at ?? '1970-01-01') - Date.parse(a.pushed_at ?? '1970-01-01'));
};

export const hasBranch = (repo: string, branch: string, cwd: string): boolean => lookUp(`repos/${repo}/git/ref/heads/${branch}`, cwd) !== null;

/** The names of the branches that begin with `prefix`. */
export const branchesUnder = (repo: string, prefix: string, cwd: string): string[] =>
  (JSON.parse(lookUp(`repos/${repo}/git/matching-refs/heads/${prefix}?per_page=100`, cwd, ['--paginate']) ?? '[]') as { ref: string }[]).map(({ ref }) => ref.replace('refs/heads/', ''));

/** The content of a file on a branch, or null if it isn't there. */
export const fileOn = (repo: string, branch: string, file: string, cwd: string): string | null => {
  const found = lookUp(`repos/${repo}/contents/${file}?ref=${encodeURIComponent(branch)}`, cwd);
  return found === null ? null : Buffer.from((JSON.parse(found) as { content: string }).content, 'base64').toString('utf8');
};

/** The names in a directory on a branch; none if it isn't there. */
export const namesIn = (repo: string, branch: string, directory: string, cwd: string): string[] =>
  (JSON.parse(lookUp(`repos/${repo}/contents/${directory}?ref=${encodeURIComponent(branch)}`, cwd) ?? '[]') as { name: string }[]).map(({ name }) => name);

export type Check = { name: string; bucket: 'pass' | 'fail' | 'pending' | 'skipping' | 'cancel'; link?: string };

/** The CI checks of a pull request as GitHub reports them now (`gh pr checks` exits non-zero while some are pending). */
export const prChecks = (repo: string, pr: number, cwd: string): Check[] => {
  const r = run('gh', ['pr', 'checks', String(pr), '--repo', repo, '--json', 'name,bucket,link'], cwd);
  return r.stdout.trim() ? (JSON.parse(r.stdout) as Check[]) : [];
};

export const waitForChecks = async (
  repo: string,
  pr: number,
  cwd: string,
  opts: { timeoutMinutes: number; pollSeconds: number; noChecksGraceMinutes: number },
): Promise<{ pass: boolean; findings: string }> => {
  const started = Date.now();
  const elapsedMin = () => (Date.now() - started) / 60_000;
  const poll = async (): Promise<{ pass: boolean; findings: string }> => {
    const checks = prChecks(repo, pr, cwd);
    const pending = checks.filter((c) => c.bucket === 'pending');
    const failed = checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
    if (failed.length) {
      return { pass: false, findings: `CI checks failed: ${failed.map((c) => c.name).join(', ')}. Read the failing job logs with \`gh run view --log-failed\`.` };
    }
    if (checks.length && !pending.length) {
      return { pass: true, findings: '' };
    }
    if (!checks.length && elapsedMin() > opts.noChecksGraceMinutes) {
      return { pass: false, findings: 'No CI checks were reported for this pull request.' };
    }
    if (elapsedMin() > opts.timeoutMinutes) {
      return { pass: false, findings: `CI still pending after ${opts.timeoutMinutes} minutes: ${pending.map((c) => c.name).join(', ')}` };
    }
    await sleep(opts.pollSeconds * 1000);
    return poll();
  };
  return poll();
};

export const comment = (repo: string, pr: number, body: string, cwd: string): void => {
  must('gh', ['pr', 'comment', String(pr), '--repo', repo, '--body', `${FACTORY_MARKER}\n${body}`], cwd);
};

export const merge = (repo: string, pr: Pr, branch: string, cwd: string): void => {
  const base = must('gh', ['pr', 'view', String(pr.number), '--repo', repo, '--json', 'baseRefName', '--jq', '.baseRefName'], cwd);
  if (base !== branch) {
    throw new Error(`Refusing to merge #${pr.number}: it targets ${base}, not the work branch ${branch}.`);
  }
  must('gh', ['pr', 'merge', String(pr.number), '--repo', repo, '--merge', '--delete-branch'], cwd);
  cleanUpBranch(pr.headRefName, branch, cwd);
};

/**
 * The PR branch is gone after the merge: delete it on GitHub (if gh didn't) and in the local clone,
 * leaving the clone on the up-to-date migration branch.
 */
const cleanUpBranch = (head: string, branch: string, cwd: string): void => {
  if (head === branch) return;
  run('git', ['push', '--quiet', 'origin', '--delete', head], cwd);
  must('git', ['fetch', '--quiet', '--prune', 'origin'], cwd);
  must('git', ['switch', '--quiet', '--force', branch], cwd);
  must('git', ['reset', '--quiet', '--hard', `origin/${branch}`], cwd);
  run('git', ['branch', '-D', head], cwd);
};

export const retarget = (repo: string, pr: number, branch: string, cwd: string): void => {
  must('gh', ['pr', 'edit', String(pr), '--repo', repo, '--base', branch], cwd);
};

export const block = (repo: string, pr: Pr, reason: string, cwd: string): string => {
  run('gh', ['label', 'create', 'factory:blocked', '--repo', repo, '--color', 'B60205', '--force'], cwd);
  run('gh', ['pr', 'edit', String(pr.number), '--repo', repo, '--add-label', 'factory:blocked'], cwd);
  comment(repo, pr.number, `### Factory stopped\n\n${reason}\n\nMerge or close this pull request to let the factory continue.`, cwd);
  return must(
    'gh',
    [
      'issue', 'create', '--repo', repo,
      '--title', `Factory blocked on #${pr.number}: ${pr.title}`,
      '--body', `The factory stopped at ${pr.url}.\n\n${reason}\n\nMerge or close the pull request (after fixing it by hand if needed). The next scheduled run continues from there.`,
    ],
    cwd,
  );
};

/** Whether GitHub can merge the PR into its base. GitHub computes it lazily, so UNKNOWN is retried a few times. */
export const mergeable = async (repo: string, pr: number, cwd: string, tries = 10): Promise<'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'> => {
  const state = must('gh', ['pr', 'view', String(pr), '--repo', repo, '--json', 'mergeable', '--jq', '.mergeable'], cwd) as 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  if (state !== 'UNKNOWN' || tries <= 1) return state;
  await sleep(6000);
  return mergeable(repo, pr, cwd, tries - 1);
};

export const prState = (repo: string, pr: number, cwd: string): 'OPEN' | 'MERGED' | 'CLOSED' =>
  must('gh', ['pr', 'view', String(pr), '--repo', repo, '--json', 'state', '--jq', '.state'], cwd) as 'OPEN' | 'MERGED' | 'CLOSED';
