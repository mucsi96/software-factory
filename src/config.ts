import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Price } from './costs.ts';

/**
 * scaffold and inventory (rewrite), boilerplate and roadmap (goal) are the bootstrap PRs; requirements (proposal
 * and specs, rewrite only), plan (design and tasks; all planning artifacts for a goal), step and
 * archive are the PRs of each item.
 */
export type PrKind = 'scaffold' | 'inventory' | 'boilerplate' | 'roadmap' | 'requirements' | 'plan' | 'step' | 'archive';

type RepoRef = { repo: string; ref: string };

/** What every project has. Everything but the first two comes from factory.json unless the project overrides it. */
type SharedConfig = {
  /** The name of the project's directory below work/projects/. */
  id: string;
  /** Every branch and pull request of the project is based on `branch` of `repo`, its work branch. */
  target: { repo: string; branch: string };
  models: { author: string | null; implement: string | null; gate: string | null };
  pricing?: Record<string, Price>;
  quota?: { chainGapMinutes: number };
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
  /**
   * Checkpoints after which the factory stops and waits for `resume` (dashboard button or CLI):
   * a bootstrap stage (`scaffold`, `inventory`; `boilerplate`, `roadmap` for a goal) or an item ID (paused after that item is archived).
   */
  pauseAfter?: string[];
  ci: { timeoutMinutes: number; pollSeconds: number; noChecksGraceMinutes: number };
  /** For the kinds of pull requests its workflow has. */
  gates: Partial<Record<PrKind, string[]>>;
};

/** The clean-room rebuild of a legacy application. Its work branch starts from `legacy.ref` with an empty tree. */
export type RewriteConfig = SharedConfig & {
  workflow: 'rewrite';
  /** What the application is, in business terms. The legacy-blind stages (scaffold) learn it only from here. */
  product: { name: string; title: string; summary: string };
  legacy: RepoRef;
  template: RepoRef;
  /** The names of the old application's stack, as Perl expressions: `leak-guard` rejects them in this project, besides its general wording. */
  leakTerms?: string[];
};

/** A larger goal in an existing repository. Its work branch starts from `baseBranch` with its full content. */
export type GoalConfig = SharedConfig & {
  workflow: 'goal';
  goal: string;
  baseBranch: string;
  /** The factory creates `target.repo` at the first start. It stays after that. */
  newRepository?: true;
  /** The repository (`owner/name`) whose skills, OpenSpec workflow and agent instructions the new one takes over. Only with `newRepository`. */
  boilerplate?: string;
};

export type Config = RewriteConfig | GoalConfig;

/** The settings a project of one workflow gets from factory.json; it can override each of them. */
export type Defaults = Omit<SharedConfig, 'id' | 'target'>;

/** The defaults as factory.json has them: what depends on the stages is there once per workflow. */
export type SharedDefaults = Omit<Defaults, 'gates' | 'pauseAfter'> & {
  /** `newRepository` has the kinds that differ for a goal in a repository that the factory creates. */
  gates: Record<Config['workflow'], Defaults['gates']> & { newRepository?: Defaults['gates'] };
  pauseAfter?: Partial<Record<Config['workflow'], string[]>>;
};

/** The content of a project's project.json: the project itself, plus the defaults it overrides, by key. */
export type Project = (Omit<RewriteConfig, 'id' | keyof Defaults> | Omit<GoalConfig, 'id' | keyof Defaults>) & {
  [K in keyof Defaults]?: Defaults[K] extends Record<string, unknown> ? Partial<Defaults[K]> : Defaults[K];
};

/** The rewrite that factory.json itself described before projects had their own files; only the import reads it. */
export type FormerProject = Partial<Pick<RewriteConfig, 'product' | 'legacy' | 'template' | 'target'>>;

/** This installation: what all projects share. */
export type Factory = {
  /** The factory's own checkout. */
  dir: string;
  /** The work directory with everything the factory creates. */
  root: string;
  lock: string;
  projects: string;
  /** The file with the access token for changes on the dashboard (see token.ts). */
  token: string;
  /** Which rises of the subscription's utilization are charged already, over all projects (see quota.ts). */
  quota: string;
  /** How many agent sessions run at the same time, over all projects. */
  maxParallelSessions: number;
  /** With less free disk space than this, nothing is cloned and no agent session starts. */
  minFreeDiskGb: number;
  defaults: SharedDefaults;
  former: FormerProject;
};

export type Paths = {
  factory: string;
  /** Held by the one factory process of this installation. */
  lock: string;
  /** The project's own directory, work/projects/<id>/. */
  work: string;
  target: string;
  /** Where legacy-aware sessions see the legacy checkout (inside the target). */
  legacy: string;
  /** Where the legacy checkout is kept while legacy-blind sessions run (outside the target). */
  legacySealed: string;
  /** The clone of a rewrite's template or a goal's boilerplate, until it is taken over. */
  template: string;
  out: string;
  logs: string;
  state: string;
  costs: string;
  /** Shared by all projects, like the subscription. */
  quota: string;
  gates: string;
  checkpoints: string;
};

export const loadFactory = (file: string): Factory => {
  // `name` and `schedule` are settings of earlier versions.
  const { workDir, maxParallelSessions = 2, minFreeDiskGb = 10, name: _name, schedule: _schedule, product, legacy, template, target, ...defaults } = JSON.parse(readFileSync(file, 'utf8')) as SharedDefaults &
    FormerProject & { workDir: string; maxParallelSessions?: number; minFreeDiskGb?: number; name?: string; schedule?: unknown };
  // With less than one, every session would wait forever.
  if (!Number.isInteger(maxParallelSessions) || maxParallelSessions < 1) {
    throw new Error(`maxParallelSessions in ${file} must be a whole number of at least 1.`);
  }
  if (!Number.isFinite(minFreeDiskGb) || minFreeDiskGb < 0) {
    throw new Error(`minFreeDiskGb in ${file} must be a number of at least 0.`);
  }
  const dir = dirname(resolve(file));
  const root = resolve(dir, workDir);
  return { dir, root, lock: join(root, '.lock'), projects: join(root, 'projects'), token: join(root, 'dashboard-token'), quota: join(root, 'quota.json'), maxParallelSessions, minFreeDiskGb, defaults, former: { product, legacy, template, target } };
};
