import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Pause } from './slots.ts';

/** A subscription usage reading the provider sent with a response (Claude: `five_hour`, `seven_day`). */
export type QuotaSnapshot = { window: string; at: number; utilization: number; resetsAt: number };

/** Share of each subscription window this run consumed (1 = a whole window), and the last readings. */
export type QuotaUse = { used: Record<string, number>; last: QuotaSnapshot[]; chained: boolean };

/** A rise in utilization that is charged to a session, in the window that ends at `resetsAt`. `at`: its last reading. */
type Rise = { resetsAt: number; from: number; to: number; at: number };

/** What is charged so far over all projects, per window. Rises of the same window don't overlap. */
export type Charged = Record<string, Rise[]>;

/** Older rises can't overlap a session that is still running. */
const KEEP_MS = 24 * 3_600_000;

/** Adds a rise, joined with those it overlaps or continues. */
const add = (rises: readonly Rise[], rise: Rise): Rise[] => {
  const touches = (r: Rise): boolean => r.resetsAt === rise.resetsAt && r.from <= rise.to && r.to >= rise.from;
  const joined = [rise, ...rises.filter(touches)];
  return [
    ...rises.filter((r) => !touches(r)),
    {
      resetsAt: rise.resetsAt,
      from: Math.min(...joined.map((r) => r.from)),
      to: Math.max(...joined.map((r) => r.to)),
      at: Math.max(...joined.map((r) => r.at)),
    },
  ];
};

/** The part of a rise that no session was charged for yet. */
const uncharged = (rises: readonly Rise[], { resetsAt, from, to }: Rise): number =>
  rises
    .filter((r) => r.resetsAt === resetsAt)
    .reduce((left, r) => left - Math.max(0, Math.min(to, r.to) - Math.max(from, r.from)), to - from);

/**
 * What a session's rises in one window are: from its first reading to its highest, and from zero in
 * every window that began while it ran. It starts from the reading before it when that is recent
 * (back-to-back factory sessions), so small runs still add up. After a longer gap it starts from its
 * own first reading, so your own use of the subscription in between isn't charged to the factory.
 */
const risesOf = (own: QuotaSnapshot[], charged: readonly Rise[], chainGapMs: number): Rise[] => {
  const [first] = own;
  const before = charged
    .filter((r) => r.at <= first.at && first.at - r.at <= chainGapMs)
    .reduce<Rise | null>((newest, r) => (newest && newest.at >= r.at ? newest : r), null);
  const start = !before ? first.utilization : before.resetsAt === first.resetsAt ? Math.min(before.to, first.utilization) : 0;
  return [...Map.groupBy(own, (s) => s.resetsAt).entries()].map(([resetsAt, readings], i) => ({
    resetsAt,
    from: i === 0 ? start : 0,
    to: Math.max(...readings.map((s) => s.utilization)),
    at: Math.max(...readings.map((s) => s.at)),
  }));
};

/**
 * Charges a finished session for what its readings (oldest first) rose, except for what overlapping
 * sessions were already charged for. So the total over all projects is right in whatever order they
 * finish, while the split between overlapping ones favors the first to finish.
 */
export const chargeQuota = (snapshots: QuotaSnapshot[], charged: Charged, chainGapMs: number): { use: QuotaUse | null; charged: Charged } => {
  if (!snapshots.length) return { use: null, charged };
  const perWindow = [...Map.groupBy(snapshots, (s) => s.window).entries()].map(([window, own]) => {
    const before = charged[window] ?? [];
    const rises = risesOf(own, before, chainGapMs);
    const after = rises.reduce(add, before);
    const newest = Math.max(...after.map((r) => r.at));
    return {
      window,
      used: Math.max(0, rises.reduce((sum, r) => sum + uncharged(before, r), 0)),
      last: own.at(-1) as QuotaSnapshot,
      chained: before.some((r) => own[0].at - r.at <= chainGapMs),
      charged: after.filter((r) => newest - r.at <= KEEP_MS + chainGapMs),
    };
  });
  return {
    use: {
      used: Object.fromEntries(perWindow.map((w) => [w.window, w.used])),
      last: perWindow.map((w) => w.last),
      chained: perWindow.every((w) => w.chained),
    },
    charged: { ...charged, ...Object.fromEntries(perWindow.map((w) => [w.window, w.charged])) },
  };
};

/**
 * `chargeQuota` against the file all projects share. Nothing else runs between reading and writing
 * it, because there is one factory process and this is synchronous.
 */
export const chargeSharedQuota = (file: string, snapshots: QuotaSnapshot[], chainGapMs: number): QuotaUse | null => {
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Charged) : {};
  const { use, charged } = chargeQuota(snapshots, before, chainGapMs);
  if (use) {
    writeFileSync(`${file}.tmp`, `${JSON.stringify(charged, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  }
  return use;
};

/** What the rises in the shared file end with, for every window that any session was charged for, also of projects that were removed or started over since. */
export const chargedReadings = (file: string): QuotaSnapshot[] => {
  try {
    const charged = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Charged) : {};
    return Object.entries(charged).flatMap(([window, rises]) => rises.map(({ at, to, resetsAt }) => ({ window, at, utilization: to, resetsAt })));
  } catch {
    // Written in one step, so this is somebody's edit. The projects' own readings still count.
    return [];
  }
};

export const windowLabel = (window: string): string => window.replace('five_hour', '5h').replace('seven_day', 'week').replaceAll('_', ' ');

export const percent = (n: number): string => `${Math.round(n * 100)}%`;

/** The newest reading per window. */
export const newestReadings = (readings: readonly QuotaSnapshot[]): QuotaSnapshot[] =>
  [...Map.groupBy(readings, (r) => r.window).values()].map((own) => own.reduce((newest, r) => (r.at > newest.at ? r : newest)));

/** The wait until every window that reached its limit has reset, given the newest reading per window. */
export const quotaPause = (readings: readonly QuotaSnapshot[], limits: Record<string, number>, now = Date.now()): Pause | null => {
  const exhausted = readings.filter((r) => limits[r.window] !== undefined && r.utilization >= limits[r.window] && r.resetsAt * 1000 > now);
  if (!exhausted.length) return null;
  return {
    ms: Math.max(...exhausted.map((r) => r.resetsAt * 1000)) - now + 60_000,
    reason: `subscription quota: ${exhausted.map((r) => `${windowLabel(r.window)} at ${percent(r.utilization)}`).join(', ')}`,
  };
};
