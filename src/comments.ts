import { must, sleep } from './sh.ts';

/** Every comment the factory (orchestrator or agent) posts carries this, so it isn't mistaken for a reviewer's. */
export const FACTORY_MARKER = '<!-- software-factory -->';

/** A reply that addresses a top-level comment or review names it: `<!-- factory-addressed: 123 -->`. */
const ADDRESSED = /<!--\s*factory-addressed:\s*(\d+)\s*-->/g;

type Author = { login: string; __typename: string } | null;
type Comment = { databaseId: number; author: Author; body: string; url: string; createdAt: string };
type Thread = {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path: string;
  line: number | null;
  comments: { nodes: Comment[] };
};
type Review = Comment & { state: string };
export type PrDiscussion = {
  number: number;
  url: string;
  createdAt: string;
  reviewThreads: { nodes: Thread[] };
  comments: { nodes: Comment[] };
  reviews: { nodes: Review[] };
};

const QUERY = `query($owner: String!, $name: String!, $n: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $n) {
      number url createdAt
      reviewThreads(first: 100) { nodes { id isResolved isOutdated path line
        comments(first: 30) { nodes { databaseId author { login __typename } body url createdAt } } } }
      comments(first: 100) { nodes { databaseId author { login __typename } body url createdAt } }
      reviews(first: 100) { nodes { databaseId author { login __typename } body url createdAt state } }
    }
  }
}`;

export const fetchDiscussion = (repo: string, pr: number, cwd: string): PrDiscussion => {
  const [owner, name] = repo.split('/');
  const out = must('gh', ['api', 'graphql', '-f', `query=${QUERY}`, '-F', `owner=${owner}`, '-F', `name=${name}`, '-F', `n=${pr}`], cwd);
  return (JSON.parse(out) as { data: { repository: { pullRequest: PrDiscussion } } }).data.repository.pullRequest;
};

const isBot = (a: Author): boolean => a?.__typename === 'Bot' || Boolean(a?.login.endsWith('[bot]'));
const isFactory = (body: string): boolean => body.includes(FACTORY_MARKER) || /^#{2,4} Factory /.test(body.trimStart());
const botLogin = (a: Author): string => (a?.login ?? '').replace(/\[bot\]$/, '');

export type Open = { kind: 'thread' | 'comment'; id: string; pr: number; author: string; where: string; url: string; body: string };

/**
 * What still needs an answer on a pull request:
 * - every unresolved review thread, from people and bots alike (Codex posts its findings as threads);
 * - every top-level comment and review body written by a person (not the factory itself) that no
 *   later comment addresses with `<!-- factory-addressed: <id> -->`.
 * Top-level comments by bots are status chatter (Codex's summary and receipts) and are skipped.
 */
export const openItems = (d: PrDiscussion): Open[] => {
  const all = [...d.comments.nodes, ...d.reviews.nodes, ...d.reviewThreads.nodes.flatMap((t) => t.comments.nodes)];
  const addressed = new Set(all.flatMap((c) => [...c.body.matchAll(ADDRESSED)].map((m) => m[1])));
  const threads = d.reviewThreads.nodes
    .filter((t) => !t.isResolved && t.comments.nodes.length > 0)
    .map((t): Open => {
      const first = t.comments.nodes[0];
      return {
        kind: 'thread',
        id: t.id,
        pr: d.number,
        author: first.author?.login ?? 'ghost',
        where: `${t.path}${t.line ? `:${t.line}` : ''}${t.isOutdated ? ' (outdated)' : ''}`,
        url: first.url,
        body: t.comments.nodes.map((c) => `${c.author?.login ?? 'ghost'}: ${c.body}`).join('\n\n---\n\n'),
      };
    });
  const comments = [...d.comments.nodes, ...d.reviews.nodes]
    .filter((c) => c.body.trim() !== '' && !isBot(c.author) && !isFactory(c.body) && !addressed.has(String(c.databaseId)))
    .map((c): Open => ({
      kind: 'comment',
      id: String(c.databaseId),
      pr: d.number,
      author: c.author?.login ?? 'ghost',
      where: 'state' in c ? `review (${(c as Review).state.toLowerCase()})` : 'comment',
      url: c.url,
      body: c.body,
    }));
  return [...threads, ...comments];
};

/** Codex's summary comment carries `codex-review-state:v1 {json}`; anything but completed means it's still reviewing. */
const codexStatus = (body: string): string | null => {
  const m = /codex-review-state:v1 (\{.*?\}) -->/s.exec(body);
  if (!m) return null;
  try {
    return (JSON.parse(m[1]) as { code_review?: { status?: string | null } }).code_review?.status ?? null;
  } catch {
    return null;
  }
};

/** Bots we expect to review that haven't finished yet. */
export const pendingReviewers = (d: PrDiscussion, bots: string[], waitMinutes: number, now = Date.now()): string[] =>
  bots.filter((bot) => {
    const mine = [...d.comments.nodes, ...d.reviews.nodes].filter((c) => botLogin(c.author) === bot);
    const statuses = mine.map((c) => codexStatus(c.body)).filter((s) => s !== null);
    if (statuses.some((s) => s !== 'completed')) return true;
    if (mine.length > 0) return false;
    return now - Date.parse(d.createdAt) < waitMinutes * 60_000;
  });

const prsOfChange = (repo: string, prefix: string, cwd: string): number[] =>
  (
    JSON.parse(
      must('gh', ['pr', 'list', '--repo', repo, '--state', 'merged', '--limit', '100', '--search', `"${prefix}" in:title`, '--json', 'number,title'], cwd),
    ) as { number: number; title: string }[]
  )
    .filter((p) => p.title.startsWith(`${prefix} - `))
    .map((p) => p.number);

const quote = (s: string): string => s.trim().slice(0, 1500).split('\n').map((l) => `> ${l}`).join('\n');

const describe = (o: Open): string =>
  o.kind === 'thread'
    ? `- **Review thread** \`${o.id}\` on #${o.pr} by \`${o.author}\` at \`${o.where}\` (${o.url})\n${quote(o.body)}`
    : `- **${o.where}** id \`${o.id}\` on #${o.pr} by \`${o.author}\` (${o.url})\n${quote(o.body)}`;

export type CommentsGate = { pass: boolean; report: string };

/**
 * The `comments` gate: waits for the expected bot reviews, then fails while anything on this PR (or
 * on an already merged PR of the same change) is unanswered. Nothing a reviewer says is dropped.
 */
export const commentsGate = async (
  repo: string,
  pr: { number: number; title: string },
  cwd: string,
  opts: { waitFor: string[]; waitMinutes: number; pollSeconds: number },
): Promise<CommentsGate> => {
  const deadline = Date.now() + opts.waitMinutes * 60_000;
  const poll = async (): Promise<{ d: PrDiscussion; pending: string[] }> => {
    const d = fetchDiscussion(repo, pr.number, cwd);
    const pending = pendingReviewers(d, opts.waitFor, opts.waitMinutes);
    if (pending.length === 0 || Date.now() > deadline) return { d, pending };
    await sleep(opts.pollSeconds * 1000);
    return poll();
  };
  const { d, pending } = await poll();
  const prefix = pr.title.split(' - ')[0];
  const earlier = prsOfChange(repo, prefix, cwd).filter((n) => n !== pr.number);
  const open = [...openItems(d), ...earlier.flatMap((n) => openItems(fetchDiscussion(repo, n, cwd)).filter((o) => o.kind === 'thread'))];
  const waited = pending.length ? `\n\n_Stopped waiting for ${pending.join(', ')} after ${opts.waitMinutes} minutes._` : '';
  if (open.length === 0) {
    return { pass: true, report: `#### Gate \`comments\`: PASS\n\nNo unresolved review threads or unanswered comments.${waited}` };
  }
  return {
    pass: false,
    report: [
      `#### Gate \`comments\`: FAIL`,
      `${open.length} review comment${open.length > 1 ? 's' : ''} not answered yet. Fix each one, or reply with evidence why not; then resolve the thread (or, for a top-level comment, reply with \`<!-- factory-addressed: <id> -->\`).`,
      ...open.map(describe),
    ].join('\n\n') + waited,
  };
};
