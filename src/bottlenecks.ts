import type { PrKind } from './config.ts';
import { itemOf } from './pr.ts';
import type { JournalEvent } from './progress.ts';
import type { RunSpan } from './runtime.ts';

/** What the factory spends its time on. CI is split, because spec-only pull requests wait for it too. */
export type Activity = 'requirements' | 'design' | 'plan' | 'implement' | 'archive' | 'fix' | 'ci-step' | 'ci-specs' | 'agent-gates' | 'other';

/** One uninterrupted stretch of work on a backlog item. */
type Stretch = { item: string; activity: Activity; ms: number };

export type Bottlenecks = {
  /** The newest items, compared with the first ones. Fewer than `2 * WINDOW` items: no comparison. */
  recent: string[];
  baseline: string[];
  totalMs: number;
  /** Largest share of the recent time first. */
  rows: { activity: Activity; ms: number; share: number; runs: number; medianMs: number; baselineMedianMs: number | null }[];
  /** Every item's working time per merged pull request, so items with many steps compare fairly. */
  items: { item: string; merged: number; ms: number; perPr: Partial<Record<Activity, number>> }[];
};

const WINDOW = 5;

const AGENT_GATES = new Set(['requirements', 'plan', 'review', 'acceptance']);

/** Events that only annotate the work going on; they don't end it. */
export const NOTES: ReadonlySet<string> = new Set(['pause-requested', 'resumed', 'retargeted']);

/** Between these events and the next one the factory waits (for you, a quota, a free session or a retry) instead of working. */
const WAITING = new Set(['held', 'paused', 'blocked', 'cycle-error', 'run-finished', 'session-queued']);

const activityOf = (e: JournalEvent, kinds: ReadonlyMap<unknown, PrKind>): Activity => {
  switch (e.event) {
    case 'requirements':
    case 'design':
    case 'plan':
    case 'implement':
    case 'archive':
      return e.event;
    case 'fixing':
      return 'fix';
    case 'gate-started':
      if (e.gate === 'ci') return kinds.get(e.pr) === 'step' ? 'ci-step' : 'ci-specs';
      return AGENT_GATES.has(String(e.gate)) ? 'agent-gates' : 'other';
    default:
      return 'other';
  }
};

const itemOfEvent = (e: JournalEvent): string | null =>
  typeof e.item === 'string' ? e.item : typeof e.title === 'string' ? itemOf(e.title) : null;

/** How much of [from, to] the factory process was running. */
const running = (from: number, to: number, spans: readonly RunSpan[]): number =>
  spans.reduce((ms, s) => ms + Math.max(0, Math.min(to, s.last) - Math.max(from, s.start)), 0);

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const sum = (stretches: readonly Stretch[]): number => stretches.reduce((ms, s) => ms + s.ms, 0);

/**
 * Where the factory's working time goes, and what got slower, from the whole journal: the time from
 * each event to the next belongs to the activity the first one started. Time the factory waited or
 * wasn't running (`spans`, see runtime.ts) doesn't count. Work still going on isn't in it yet.
 */
export const bottlenecksOf = (journal: readonly JournalEvent[], spans: readonly RunSpan[]): Bottlenecks | null => {
  const events = journal.filter((e) => !NOTES.has(e.event));
  const kinds = new Map(events.filter((e) => e.event === 'gating').map((e) => [e.pr as unknown, e.kind as PrKind]));
  const stretches: Stretch[] = [];
  const merged = new Map<string, number>();
  let item: string | null = null;
  events.forEach((e, i) => {
    item = itemOfEvent(e) ?? item;
    if (!item || item === 'bootstrap') return;
    if (e.event === 'merged') merged.set(item, (merged.get(item) ?? 0) + 1);
    const next = events[i + 1];
    if (!next || WAITING.has(e.event)) return;
    const ms = running(Date.parse(e.at), Date.parse(next.at), spans);
    const last = stretches.at(-1);
    // A session that got its turn continues what queued it: still one run of that activity.
    if (e.event === 'session-started' && last) last.ms += ms;
    else stretches.push({ item, activity: activityOf(e, kinds), ms });
  });

  const ids = [...merged.keys()];
  if (!ids.length) return null;
  const recent = ids.slice(-WINDOW);
  const baseline = ids.length >= 2 * WINDOW ? ids.slice(0, WINDOW) : [];
  const now = stretches.filter((s) => recent.includes(s.item));
  const before = stretches.filter((s) => baseline.includes(s.item));
  const totalMs = sum(now);
  const of = (list: readonly Stretch[], activity: Activity) => list.filter((s) => s.activity === activity);

  return {
    recent,
    baseline,
    totalMs,
    rows: [...new Set(now.map((s) => s.activity))]
      .map((activity) => {
        const mine = of(now, activity);
        const old = of(before, activity);
        return {
          activity,
          ms: sum(mine),
          share: totalMs ? sum(mine) / totalMs : 0,
          runs: mine.length,
          medianMs: median(mine.map((s) => s.ms)),
          baselineMedianMs: old.length ? median(old.map((s) => s.ms)) : null,
        };
      })
      .sort((a, b) => b.ms - a.ms),
    items: ids.map((id) => {
      const mine = stretches.filter((s) => s.item === id);
      const prs = merged.get(id) as number;
      return {
        item: id,
        merged: prs,
        ms: sum(mine),
        perPr: Object.fromEntries([...new Set(mine.map((s) => s.activity))].map((a) => [a, sum(of(mine, a)) / prs])),
      };
    }),
  };
};
