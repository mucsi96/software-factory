import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Price } from './costs.ts';

/**
 * scaffold and inventory are the bootstrap PRs; requirements (proposal and specs), plan (design and
 * tasks), step and archive are the PRs of each backlog item.
 */
export type PrKind = 'scaffold' | 'inventory' | 'requirements' | 'plan' | 'step' | 'archive';

export type Config = {
  name: string;
  /** What the application is, in business terms. The legacy-blind stages (scaffold) learn it only from here. */
  product: { name: string; title: string; summary: string };
  legacy: { repo: string; ref: string };
  template: { repo: string; ref: string };
  /** The migration happens on `branch` of `repo`, which starts from `legacy.ref` with an empty tree. */
  target: { repo: string; branch: string };
  workDir: string;
  models: { author: string | null; implement: string | null; gate: string | null };
  pricing?: Record<string, Price>;
  quota?: { chainGapMinutes: number };
  ui?: { host: string; port: number };
  /** Review bots to wait for before the `comments` gate judges a PR (GitHub logins without [bot]). */
  comments?: { waitFor: string[]; waitMinutes: number };
  opencode: { archiveSessions: boolean };
  budget: {
    /** How often a blocked factory checks whether its blocking pull request was merged or closed. */
    blockedPollMinutes: number;
    /** After repeated orchestrator errors (no PR to blame), retry automatically after this long. */
    errorRetryMinutes: number;
    /** Pause until the window resets when a subscription window reaches this utilization (0-1). */
    pauseAtQuota?: Record<string, number>;
    sessionTimeoutMinutes: number;
    maxFixAttempts: number;
    maxAgentRetries: number;
  };
  schedule: { windowStart: string; windowEnd: string } | null;
  /**
   * Checkpoints after which the factory stops and waits for `resume` (dashboard button or CLI):
   * `scaffold`, `inventory` or a backlog item ID (paused after that item is archived).
   */
  pauseAfter?: string[];
  ci: { timeoutMinutes: number; pollSeconds: number; noChecksGraceMinutes: number };
  gates: Record<PrKind, string[]>;
};

export type Paths = {
  factory: string;
  work: string;
  target: string;
  /** Where legacy-aware sessions see the legacy checkout (inside the target). */
  legacy: string;
  /** Where the legacy checkout is kept while legacy-blind sessions run (outside the target). */
  legacySealed: string;
  template: string;
  out: string;
  logs: string;
  state: string;
  costs: string;
  gates: string;
  checkpoints: string;
};

export const loadConfig = (file: string): { config: Config; paths: Paths } => {
  const config = JSON.parse(readFileSync(file, 'utf8')) as Config;
  const factory = dirname(resolve(file));
  const work = resolve(factory, config.workDir);
  const target = resolve(work, 'target');
  return {
    config,
    paths: {
      factory,
      work,
      target,
      legacy: resolve(target, '.factory/legacy'),
      legacySealed: resolve(work, '.legacy-sealed'),
      template: resolve(target, '.factory/template'),
      out: resolve(target, '.factory/out'),
      logs: resolve(work, 'logs'),
      state: resolve(work, 'state.json'),
      costs: resolve(work, 'costs.jsonl'),
      gates: resolve(factory, 'gates'),
      checkpoints: resolve(work, 'checkpoints.json'),
    },
  };
};
