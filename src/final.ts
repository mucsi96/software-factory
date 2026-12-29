import type { Item } from './backlog.ts';
import { isArchived, readBacklog, roadmapFile } from './backlog.ts';
import type { GoalConfig, Paths } from './config.ts';
import { appendToPr, createPr, prsBetween } from './github.ts';
import { must, run } from './sh.ts';
import type { FinalPr } from './state.ts';
import { journal } from './state.ts';

/** No stage opens pull requests with such a title, so the factory never gates, fixes or merges this one (see kindOf). */
export const finalTitle = (id: string): string => `factory - ${id} complete`;

const line = (item: Item): string => `- **${item.id}** \`${item.capability}\` - ${item.title}`;

const bodyOf = ({ id, target, baseBranch }: GoalConfig, items: readonly Item[]): string =>
  [
    `The software factory has completed the roadmap \`${roadmapFile(id)}\` on \`${target.branch}\`. Every change passed its gates in its own pull request.`,
    '',
    '### Delivered changes',
    '',
    ...(items.length ? items.map(line) : ['None: every item was skipped.']),
    '',
    `The factory doesn't check or merge this pull request. Merge it into \`${baseBranch}\` when you are ready, or close it. Until then it also gets what is added to the roadmap later.`,
  ].join('\n');

/** Whether merging the work branch would change the base branch. Its commits alone don't tell: they can have been squashed into it. */
const hasChanges = (target: string, base: string, branch: string): boolean => {
  const args = ['merge-tree', '--write-tree', `origin/${base}`, `origin/${branch}`];
  const merged = run('git', args, target);
  // 1: they conflict, so both have changes.
  if (merged.code === 1) return true;
  if (merged.code !== 0) throw new Error(`git ${args.join(' ')} failed (${merged.code}) in ${target}\n${merged.stderr}`);
  return merged.stdout.trim() !== must('git', ['rev-parse', `origin/${base}^{tree}`], target);
};

/**
 * Hands a completed goal over: makes sure there is a pull request from the work branch to the base
 * branch, and returns it, or null if there is nothing to merge. The owner merges or closes it. After
 * that there is a new one only when the work branch has moved on. Expects an up-to-date clone.
 */
export const handOver = (config: GoalConfig, paths: Paths): FinalPr | null => {
  const { baseBranch: base, target: { repo, branch } } = config;
  if (branch === base) return null;
  const items = readBacklog(paths.target, roadmapFile(config.id)).filter((item) => isArchived(paths.target, item.changeId));

  const known = prsBetween(repo, branch, base, paths.target);
  const open = known.find((pr) => pr.state === 'OPEN');
  if (open) {
    // Added, not rewritten, because the owner can have edited the text.
    const missing = items.filter((item) => !open.body.includes(`**${item.id}**`));
    if (missing.length) appendToPr(repo, open, ['### Delivered since', '', ...missing.map(line)].join('\n'), paths.target);
    return { number: open.number, url: open.url, state: open.state };
  }
  const latest = known.at(0);
  if (latest?.headRefOid === must('git', ['rev-parse', `origin/${branch}`], paths.target)) {
    return { number: latest.number, url: latest.url, state: latest.state };
  }
  if (!hasChanges(paths.target, base, branch)) {
    return latest?.state === 'MERGED' ? { number: latest.number, url: latest.url, state: latest.state } : null;
  }
  const created = createPr(repo, { head: branch, base, title: finalTitle(config.id), body: bodyOf(config, items) }, paths.target);
  journal(paths.state, 'final-pr-opened', { pr: created.number, url: created.url });
  return { ...created, state: 'OPEN' };
};
