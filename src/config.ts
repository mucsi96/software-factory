import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export type PrKind = 'bootstrap' | 'plan' | 'step' | 'archive';

export type Config = {
  name: string;
  legacy: { repo: string; ref: string };
  template: { repo: string; ref: string };
  target: { repo: string; defaultBranch: string };
  db: {
    schema: string;
    postgresImage: string;
    legacyChangelogDir: string;
    legacyChangelogFile: string;
    liquibaseImage: string;
  };
  workDir: string;
  models: { author: string | null; implement: string | null; gate: string | null };
  opencode: { archiveSessions: boolean };
  budget: {
    maxCyclesPerRun: number;
    maxHoursPerRun: number;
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
  gates: string;
};

export const loadConfig = (file: string): { config: Config; paths: Paths } => {
  const config = JSON.parse(readFileSync(file, 'utf8')) as Config;
  const factory = dirname(resolve(file));
  const work = resolve(factory, config.workDir);
  const target = resolve(work, config.target.repo.split('/')[1]);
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
      gates: resolve(factory, 'gates'),
    },
  };
};
