import { NOTES } from './bottlenecks.ts';
import type { Hold } from './checkpoints.ts';
import type { Config } from './config.ts';
import type { CostEntry } from './costs.ts';
import { lastReadings, sumQuota } from './costs.ts';
import type { Pipeline } from './pipeline.ts';
import type { JournalEvent, Progress } from './progress.ts';
import type { QuotaSnapshot } from './quota.ts';
import type { Blocked, FinalPr } from './state.ts';
import { ITEM_STAGES } from './workflows.ts';

export const WORK_EVENTS: ReadonlySet<string> = new Set(['bootstrap', ...ITEM_STAGES, 'gating', 'fixing']);

export type Phase = 'working' | 'held' | 'paused' | 'blocked' | 'stopped' | 'done';

export type PhaseInfo = { phase: Phase; until?: string; reason?: string };

/** Whether everything was done when the project last did something. */
export const isComplete = (journal: JournalEvent[]): boolean => {
  const latest = journal.findLast((e) => !NOTES.has(e.event));
  return latest?.event === 'run-finished' && latest.outcome === 'done';
};

export const phaseOf = (pid: number | null, blocked: boolean, hold: Hold | null, journal: JournalEvent[]): PhaseInfo => {
  if (blocked) return { phase: 'blocked' };
  if (isComplete(journal)) return { phase: 'done' };
  // Also before the factory has looked at it, and while none runs.
  if (hold?.unstarted) return { phase: 'held' };
  if (!pid) return { phase: 'stopped' };
  // A requested pause takes effect after the running session; until then the factory is still working.
  const holding = [...journal].reverse().find((e) => e.event === 'held' || e.event === 'resumed' || WORK_EVENTS.has(e.event));
  if (hold && holding?.event === 'held') return { phase: 'held' };
  // A pause without a known end (low disk space) lasts until the project does something again.
  const latest = journal.findLast((e) => !NOTES.has(e.event));
  if (latest?.event === 'paused' && latest.until === undefined) return { phase: 'paused', reason: String(latest.reason) };
  const pause = [...journal].reverse().find((e) => e.event === 'paused' || WORK_EVENTS.has(e.event));
  if (pause?.event === 'paused' && Date.parse(String(pause.until)) > Date.now()) {
    return { phase: 'paused', until: String(pause.until), reason: String(pause.reason) };
  }
  return { phase: 'working' };
};

/** What the dashboard knows about a project at one moment, from its own files and its merged progress. */
export type Snapshot = {
  config: Config;
  phase: PhaseInfo;
  blocked: Blocked | null;
  hold: Hold | null;
  final: FinalPr | null;
  pipeline: Pipeline;
  progress: Progress | null;
  ledger: CostEntry[];
  /** The agent whose session runs now. */
  agent: string | null;
};

/** A project's card in the overview. */
export type ProjectSummary = {
  id: string;
  workflow: Config['workflow'];
  repo: string;
  branch: string;
  phase: Phase;
  needsOwner: boolean;
  /** Why it is blocked, held or paused. */
  reason: string | null;
  /** When a pause ends by itself (ISO), if that is known. */
  until: string | null;
  /** The issue that describes the block. */
  issue: string | null;
  /** Of a completed goal: the pull request the owner merges. */
  final: FinalPr | null;
  /** What it works on, or would continue with. `stage` is null for an item that hasn't begun. */
  current: { item: string; title: string; stage: Pipeline['stage']; step: Pipeline['step']; task: string | null; pr: { number: number; url: string | null } | null } | null;
  /** Backlog items; null while there is no backlog. */
  items: { done: number; total: number } | null;
  agent: string | null;
  /** Whether its next session waits until fewer sessions run. */
  queued: boolean;
  cost: number;
};

/** A project whose files can't be used; `problem` says why. */
export type BrokenSummary = { id: string; needsOwner: true; problem: string };

export type Summary = ProjectSummary | BrokenSummary;

export type Overview = {
  projects: Summary[];
  totals: { cost: number; runtimeMs: number; sessions: number; quotaUsed: Record<string, number>; quotaNow: QuotaSnapshot[] };
};

const currentOf = ({ phase, pipeline: p, progress }: Snapshot): ProjectSummary['current'] => {
  if (phase.phase === 'done') return null;
  const at = { stage: p.stage, step: p.step, task: p.task, pr: p.pr && { number: p.pr.number, url: p.pr.url } };
  if (p.item === 'bootstrap' && (!progress || progress.bootstrap.some((s) => !s.done))) return { item: 'bootstrap', title: '', ...at };
  // Between two items, the journal still names the finished one.
  const item = progress?.items.find((i) => i.id === p.item && !i.done) ?? progress?.current?.item;
  if (item) return { item: item.id, title: item.title, ...(item.id === p.item ? at : { stage: null, step: 'idle', task: null, pr: null }) };
  return !progress && p.item ? { item: p.item, title: '', ...at } : null;
};

export const summaryOf = (s: Snapshot): ProjectSummary => {
  const { phase, until, reason } = s.phase;
  return {
    id: s.config.id,
    workflow: s.config.workflow,
    repo: s.config.target.repo,
    branch: s.config.target.branch,
    phase,
    // A pause is the owner's own doing; a checkpoint waits for them to look at something.
    needsOwner: phase === 'blocked' || (phase === 'held' && s.hold?.id !== 'pause'),
    reason: (phase === 'blocked' ? s.blocked?.reason : phase === 'held' ? s.hold?.reason : reason) ?? null,
    until: until ?? null,
    issue: phase === 'blocked' ? (s.blocked?.url ?? null) : null,
    final: phase === 'done' ? s.final : null,
    current: currentOf(s),
    items: s.progress?.items.length ? { done: s.progress.items.filter((i) => i.done).length, total: s.progress.items.length } : null,
    // The log of a session that was killed looks unfinished, but a waiting project runs none.
    agent: phase === 'held' || phase === 'paused' ? null : s.agent,
    queued: phase === 'working' && s.pipeline.queuedSince !== null,
    cost: s.ledger.reduce((n, e) => n + e.apiCost, 0),
  };
};

/** Stuck projects first, then those at a checkpoint. The rest keeps its order, so cards don't jump while projects work. */
const rank = (s: Summary): number => (!s.needsOwner ? 2 : 'problem' in s || s.phase === 'blocked' ? 0 : 1);

export const overviewOf = (projects: readonly { summary: Summary; ledger: CostEntry[] }[], runtimeMs: number): Overview => {
  const ledger = projects.flatMap((p) => p.ledger);
  return {
    projects: projects.map((p) => p.summary).sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)),
    totals: {
      cost: ledger.reduce((n, e) => n + e.apiCost, 0),
      runtimeMs,
      sessions: projects.filter(({ summary }) => 'agent' in summary && summary.agent !== null).length,
      quotaUsed: sumQuota(ledger),
      // The subscription is shared, so the newest reading of any project is everyone's.
      quotaNow: lastReadings(ledger),
    },
  };
};
