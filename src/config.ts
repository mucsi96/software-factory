import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Price } from './costs.ts';

export type PrKind = 'bootstrap' | 'plan' | 'step' | 'archive';

export type Config = {
  name: string;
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
  ci: { timeoutMinutes: number; pollSeconds: number; noChecksGraceMinutes: number };
  gates: Record<PrKind, string[]>;
};

export type Paths = {
  factory: string;
  work: string;
  target: string;
  legacy: string;
  template: string;
  out: string;
  logs: string;
  state: string;
  costs: string;
  gates: string;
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
      template: resolve(target, '.factory/template'),
      out: resolve(target, '.factory/out'),
      logs: resolve(work, 'logs'),
      state: resolve(work, 'state.json'),
      costs: resolve(work, 'costs.jsonl'),
      gates: resolve(factory, 'gates'),
    },
  };
};
