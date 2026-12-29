import type { Hold } from './checkpoints.ts';
import { currentHold } from './checkpoints.ts';
import type { Config, Factory, Paths, RewriteConfig } from './config.ts';
import { quotaPauseOf } from './costs.ts';
import { diskPauseOf } from './disk.ts';
import type { Pr } from './github.ts';
import { block, prState } from './github.ts';
import { isComplete } from './overview.ts';
import { readJournal } from './progress.ts';
import { loadProject, projectIds, projectPaths, readProject } from './projects.ts';
import { must, sleep } from './sh.ts';
import type { Pause, Slots } from './slots.ts';
import { pausingSlots } from './slots.ts';
import type { State } from './state.ts';
import { journal, journalPause, loadState, saveState } from './state.ts';

export type Outcome = 'continue' | 'blocked' | 'held' | 'done';

export type Ctx = {
  factory: Factory;
  config: RewriteConfig;
  paths: Paths;
  state: State;
  /** The session slots all projects share; at a quota limit or with low disk space, this project's sessions wait. */
  slots: Slots;
  /** Whether this process has brought the project's clones up to date. */
  prepared: boolean;
};

/** One stage or one gate pass of a project. */
export type Cycle = (ctx: Ctx) => Promise<Outcome>;

const HOLD_POLL_MS = 10_000;

/** How often a project is tried again that can't be worked on, because its files are wrong or can't be written. */
const PROBLEM_POLL_MS = 60_000;

/** How often projects that were added or changed are looked for. */
const PROJECTS_POLL_MS = 10_000;

const asRewrite = (config: Config): RewriteConfig => {
  if (config.workflow !== 'rewrite') throw new Error(`Project \`${config.id}\` has the workflow \`${config.workflow}\`, which this version can't run yet.`);
  return config;
};

/**
 * Ends a cycle whose next session must not start, because the owner paused the project meanwhile.
 * The cycle begins again from the repository's state when it is resumed.
 */
class OwnerPause extends Error {
  readonly hold: Hold;

  constructor(hold: Hold) {
    super(hold.reason);
    this.hold = hold;
  }
}

export const openCtx = (factory: Factory, id: string, slots: Slots): Ctx => {
  const { config, paths } = loadProject(factory, id);
  const ctx: Ctx = {
    factory,
    config: asRewrite(config),
    paths,
    state: loadState(paths.state),
    slots: pausingSlots(slots, () => {
      const paused = currentHold(ctx.config, paths, null);
      if (paused) throw new OwnerPause(paused);
      return quotaPauseOf(factory, ctx.config) ?? diskPauseOf(factory);
    }),
    prepared: false,
  };
  return ctx;
};

/** Takes over what changed in the project's files since the last cycle. */
const refresh = (ctx: Ctx): void => {
  const config = asRewrite(loadProject(ctx.factory, ctx.config.id).config);
  // Other refs or repositories need the clones brought up to date again.
  if (JSON.stringify(config) !== JSON.stringify(ctx.config)) ctx.prepared = false;
  ctx.config = config;
  ctx.state = loadState(ctx.paths.state);
};

export const stop = (ctx: Ctx, pr: Pr | null, reason: string): Outcome => {
  const url = pr
    ? block(ctx.config.target.repo, pr, reason, ctx.paths.target)
    : must('gh', ['issue', 'create', '--repo', ctx.config.target.repo, '--title', 'Factory stopped', '--body', `${reason}\n\nRun \`npm run factory -- unblock --project ${ctx.config.id}\` after fixing it.`], ctx.paths.work);
  ctx.state.blocked = { pr: pr?.number ?? 0, url, reason, since: new Date().toISOString() };
  journal(ctx.paths.state, 'blocked', { pr: pr?.number, reason });
  return 'blocked';
};

/** Journals a hold once (not on every poll, but again after re-cloning) and tells the loop to wait for `resume`. */
export const hold = (ctx: Ctx, h: Hold): Outcome => {
  const last = readJournal(ctx.paths, 50).findLast((e) => e.event === 'held' || e.event === 'resumed' || e.event === 'cloning');
  if (!(last?.event === 'held' && last.checkpoint === h.id)) {
    journal(ctx.paths.state, 'held', { checkpoint: h.id, reason: h.reason });
  }
  return 'held';
};

/** What keeps the project from a cycle: a block that isn't resolved yet, or the owner's pause. */
const waitsFor = (ctx: Ctx): Outcome | null => {
  const { config, paths, state } = ctx;
  if (state.blocked) {
    const errorBlockExpired = state.blocked.pr === 0 && Date.now() - Date.parse(state.blocked.since) > config.budget.errorRetryMinutes * 60_000;
    // In paths.work, because paths.target may be missing.
    const stillBlocked = state.blocked.pr === 0 ? !errorBlockExpired : prState(config.target.repo, state.blocked.pr, paths.work) === 'OPEN';
    if (stillBlocked) return 'blocked';
    journal(paths.state, 'unblocked', { pr: state.blocked.pr });
    state.blocked = null;
  }
  const paused = currentHold(config, paths, null);
  return paused ? hold(ctx, paused) : null;
};

/** One cycle whose errors are recorded instead of thrown; too many in a row block the project. */
export const cycleSafely = async (ctx: Ctx, cycle: Cycle): Promise<Outcome> => {
  try {
    const outcome = waitsFor(ctx) ?? (await cycle(ctx));
    ctx.state.fixAttempts.errors = 0;
    return outcome;
  } catch (e) {
    if (e instanceof OwnerPause) {
      // The session didn't start, so a fix attempt counted for it didn't happen.
      ctx.state = loadState(ctx.paths.state);
      return hold(ctx, e.hold);
    }
    journal(ctx.paths.state, 'cycle-error', { error: String(e) });
    const errors = (ctx.state.fixAttempts.errors ?? 0) + 1;
    ctx.state.fixAttempts.errors = errors;
    if (errors <= ctx.config.budget.maxFixAttempts) return 'continue';
    try {
      return stop(ctx, null, `The orchestrator failed ${errors} times in a row:\n\n\`\`\`\n${String(e).slice(0, 3000)}\n\`\`\``);
    } catch (unreported) {
      // GitHub can't be reached either: wait as if blocked, then try again.
      journal(ctx.paths.state, 'cycle-error', { error: String(unreported) });
      return 'blocked';
    }
  }
};

const minutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const inWindow = (config: Config, now = new Date()): boolean => {
  if (!config.schedule) return true;
  const t = now.getHours() * 60 + now.getMinutes();
  const [start, end] = [minutes(config.schedule.windowStart), minutes(config.schedule.windowEnd)];
  return start <= end ? t >= start && t < end : t >= start || t < end;
};

const msUntil = (hhmm: string, now = new Date()): number => {
  const [h, m] = hhmm.split(':').map(Number);
  const next = new Date(now);
  next.setHours(h, m, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
};

/** Why the project should wait before the next cycle, if it should: schedule window or subscription quota. */
const pauseReason = ({ factory, config }: Ctx): Pause | null => {
  if (config.schedule && !inWindow(config)) {
    return { ms: msUntil(config.schedule.windowStart), reason: `outside the schedule window (${config.schedule.windowStart}-${config.schedule.windowEnd})` };
  }
  return quotaPauseOf(factory, config);
};

/** One turn of a project's loop. Returns how long to wait before the next one. */
const turn = async (ctx: Ctx, cycle: Cycle): Promise<number> => {
  const { paths } = ctx;
  const pause = pauseReason(ctx);
  if (pause) {
    journalPause(paths.state, pause);
    return pause.ms;
  }
  const outcome = await cycleSafely(ctx, cycle);
  saveState(paths.state, ctx.state);
  // Journaled once, not on every look for new items.
  if (outcome === 'done' && !isComplete(readJournal(paths, 50))) journal(paths.state, 'run-finished', { outcome });
  if (outcome === 'held') return HOLD_POLL_MS;
  return outcome === 'continue' ? 0 : ctx.config.budget.blockedPollMinutes * 60_000;
};

/**
 * Works on one project until it is removed. Waits out blocks, holds, the schedule window and
 * exhausted quota, and looks for new items when everything is done. Its files are read again before
 * every cycle. Nothing that goes wrong here ends the loop, or reaches the other projects' loops.
 * `busy` has the project's ID during every cycle, when it must not be removed.
 */
export const projectLoop = async (factory: Factory, id: string, slots: Slots, cycle: Cycle, busy: Set<string> = new Set()): Promise<void> => {
  const paths = projectPaths(factory, id);
  const exists = (): boolean => projectIds(factory).includes(id);
  let ctx: Ctx | null = null;
  let problem: string | null = null;

  /** Reports a project that can't be used once, until it changes. */
  const unusable = (e: unknown): void => {
    const reason = e instanceof Error ? e.message : String(e);
    if (reason !== problem) journalPause(paths.state, { ms: PROBLEM_POLL_MS, openEnded: true, reason });
    problem = reason;
  };

  const next = async (): Promise<number> => {
    try {
      if (ctx) refresh(ctx);
      else ctx = openCtx(factory, id, slots);
      problem = null;
    } catch (e) {
      unusable(e);
      return PROBLEM_POLL_MS;
    }
    busy.add(id);
    try {
      return await turn(ctx, cycle);
    } finally {
      busy.delete(id);
    }
  };

  /** The content of project.json, or null while it can't be read. */
  const content = (): string | null => {
    try {
      return JSON.stringify(readProject(factory, id));
    } catch {
      return null;
    }
  };

  /** Waits, but not longer than until project.json changes: a new schedule can end the wait for the old one. */
  const rest = async (ms: number, before: string | null): Promise<void> => {
    const end = Date.now() + ms;
    do await sleep(Math.min(PROJECTS_POLL_MS, Math.max(0, end - Date.now())));
    while (Date.now() < end && exists() && content() === before);
  };

  while (exists()) {
    const before = content();
    const ms = await next().catch((e: unknown) => {
      // Its files can't be read or written, so this can't be journaled. After a removal that is expected.
      if (exists()) console.error(`[${id}] failed, trying again in a minute: ${String(e)}`);
      return PROBLEM_POLL_MS;
    });
    if (exists()) await rest(ms, before);
  }
};

/** Keeps one loop per project, also for projects that are added later. Never returns, whatever becomes of them. */
export const supervise = async (ids: () => string[], loop: (id: string) => Promise<void>): Promise<never> => {
  const active = new Set<string>();
  for (;;) {
    ids()
      .filter((id) => !active.has(id))
      .forEach((id) => {
        active.add(id);
        loop(id)
          .catch((e: unknown) => console.error(`[${id}] its loop ended: ${String(e)}`))
          .finally(() => active.delete(id));
      });
    await sleep(PROJECTS_POLL_MS);
  }
};
