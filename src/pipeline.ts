import { NOTES } from './bottlenecks.ts';
import type { PrKind } from './config.ts';
import type { JournalEvent } from './progress.ts';
import { itemOf } from './pr.ts';

/** The stations of the factory floor: the bootstrap stages, then the four stages of every backlog item. */
export type Stage = 'scaffold' | 'inventory' | 'requirements' | 'design' | 'implement' | 'archive';

/** Where the current pull request is: its author session runs, it waits to be gated, it is gated, fixed or merged. */
export type Step = 'idle' | 'author' | 'opened' | 'gates' | 'fix' | 'merged';

export type GateStatus = 'pending' | 'running' | 'pass' | 'fail' | 'skipped';

export type Pipeline = {
  stage: Stage | null;
  item: string | null;
  task: string | null;
  step: Step;
  /** When the current step began (ISO). */
  since: string | null;
  /** Since when its next session waits for a free one (ISO), if it does. */
  queuedSince: string | null;
  pr: { number: number; title: string; url: string | null; kind: PrKind | null } | null;
  gates: { id: string; type: 'ci' | 'agent' | 'check'; agent: string | null; status: GateStatus }[];
  fix: { attempt: number; failed: string[] } | null;
};

const STAGE_OF_KIND: Record<PrKind, Stage> = {
  scaffold: 'scaffold',
  inventory: 'inventory',
  requirements: 'requirements',
  plan: 'design',
  step: 'implement',
  archive: 'archive',
};

export const GATE_AGENTS: Record<string, string> = {
  requirements: 'factory-requirements-gate',
  plan: 'factory-plan-gate',
  review: 'factory-review-gate',
  acceptance: 'factory-acceptance-gate',
};

const gateList = (ids: readonly string[]): Pipeline['gates'] =>
  ids.map((id) => ({
    id,
    type: id === 'ci' ? 'ci' : id in GATE_AGENTS ? 'agent' : 'check',
    agent: GATE_AGENTS[id] ?? null,
    status: 'pending',
  }));

const empty: Pipeline = { stage: null, item: null, task: null, step: 'idle', since: null, queuedSince: null, pr: null, gates: [], fix: null };

/**
 * What the factory floor looks like now, replayed from the journal: the stage of the current
 * backlog item, where its pull request is, and how far its gates got. `activeAgent` (the agent
 * whose session runs now) fills in the running gate for journals written before gates were
 * journaled one by one.
 */
export const pipelineOf = (journal: readonly JournalEvent[], gates: Record<PrKind, string[]>, activeAgent: string | null = null): Pipeline => {
  const p = journal.reduce<Pipeline>((before, e) => {
    // Any other event ends the wait, also when the factory was stopped during it.
    const s = { ...before, queuedSince: NOTES.has(e.event) ? before.queuedSince : null };
    const at = e.at;
    const pr = typeof e.pr === 'number' ? e.pr : null;
    switch (e.event) {
      case 'bootstrap':
        return { ...empty, stage: e.stage as Stage, item: 'bootstrap', step: 'author', since: at };
      case 'requirements':
      case 'design':
      case 'archive':
        return { ...empty, stage: e.event, item: String(e.item), step: 'author', since: at };
      case 'implement':
        return { ...empty, stage: 'implement', item: String(e.item), task: String(e.task), step: 'author', since: at };
      case 'pr-opened':
        return { ...s, step: 'opened', since: at, pr: { number: pr ?? 0, title: String(e.title ?? ''), url: null, kind: null } };
      case 'no-pr':
        return { ...s, step: 'idle', since: at };
      case 'gating': {
        const kind = e.kind as PrKind;
        const title = String(e.title ?? '');
        const samePr = s.pr?.number === pr;
        return {
          ...s,
          stage: STAGE_OF_KIND[kind] ?? s.stage,
          item: itemOf(title) ?? s.item,
          step: 'gates',
          since: at,
          pr: { number: pr ?? 0, title, url: e.url ? String(e.url) : null, kind },
          gates: gateList(gates[kind] ?? []),
          fix: samePr ? s.fix : null,
        };
      }
      case 'gate-started':
        return { ...s, gates: s.gates.map((g) => (g.id === e.gate ? { ...g, status: 'running' } : g)) };
      case 'gate-finished': {
        const index = s.gates.findIndex((g) => g.id === e.gate);
        return {
          ...s,
          gates: s.gates.map((g, i) =>
            i === index ? { ...g, status: e.pass ? 'pass' : 'fail' } : !e.pass && i > index ? { ...g, status: 'skipped' } : g,
          ),
        };
      }
      case 'conflict':
        return { ...s, step: 'fix', since: at, pr: { number: pr ?? 0, title: String(e.title ?? ''), url: s.pr?.url ?? null, kind: s.pr?.kind ?? null } };
      case 'fixing':
        return {
          ...s,
          step: 'fix',
          since: at,
          pr: s.pr?.number === pr ? s.pr : { number: pr ?? 0, title: String(e.title ?? ''), url: null, kind: null },
          fix: { attempt: Number(e.attempt), failed: (e.failed as string[] | undefined) ?? [] },
        };
      case 'fixed':
        return { ...s, step: 'opened', since: at };
      case 'merged':
        return { ...s, step: 'merged', since: at, gates: s.gates.map((g) => ({ ...g, status: 'pass' })) };
      case 'session-queued':
        return { ...s, queuedSince: at };
      case 'cycle-error':
        return { ...s, gates: s.gates.map((g) => (g.status === 'running' ? { ...g, status: 'pending' } : g)) };
      default:
        return s;
    }
  }, empty);

  if (p.step !== 'gates' || p.gates.some((g) => g.status !== 'pending')) return p;
  // An older journal: no gate events. Gates run in order, so the running agent gate tells how far they got.
  const running = p.gates.findIndex((g) => g.agent !== null && g.agent === activeAgent);
  return running < 0
    ? p
    : { ...p, gates: p.gates.map((g, i) => ({ ...g, status: i < running ? 'pass' : i === running ? 'running' : 'pending' })) };
};
