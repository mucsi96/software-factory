import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Item, Task } from './backlog.ts';
import { BACKLOG, isActive, isArchived, isPlanned, nextItem, readTasks } from './backlog.ts';
import type { Config, PrKind } from './config.ts';
import type { CostMeta } from './costs.ts';

export type StageId = 'scaffold' | 'inventory' | 'requirements' | 'design' | 'implement' | 'archive';

/** One author session that ends with a pull request. */
type Stage = {
  /** Also names it in the journal. */
  id: StageId;
  agent: string;
  /** Which of the project's models it uses. */
  role: 'author' | 'implement';
  /** The kind of its pull requests, which decides their gates. */
  kind: PrKind;
  /** Whether its sessions, also those that fix its pull requests, see the legacy application: only to extract requirements from it. */
  legacy: boolean;
};

/** Runs once, before the first item. `done` looks at the files of the work branch. */
export type BootstrapStage = Stage & { done: (tree: string) => boolean };

/** Runs for every item; `implement` once per step. */
export type ItemStage = Stage & {
  done: (tree: string, item: Item) => boolean;
  /** What to do, after the header that names the item. */
  prompt: (item: Item, task: Task | null) => string;
};

export type Workflow = {
  /** The file with the ordered list of items. */
  backlog: string;
  bootstrap: readonly BootstrapStage[];
  item: readonly ItemStage[];
};

const nextTask = (tree: string, item: Item): Task | null => readTasks(tree, item.changeId).find((t) => !t.done) ?? null;

export const REWRITE: Workflow = {
  backlog: BACKLOG,
  bootstrap: [
    { id: 'scaffold', agent: 'factory-scaffold', role: 'author', kind: 'scaffold', legacy: false, done: (tree) => existsSync(join(tree, 'openspec/config.yaml')) },
    { id: 'inventory', agent: 'factory-inventory', role: 'author', kind: 'inventory', legacy: true, done: (tree) => existsSync(join(tree, BACKLOG)) },
  ],
  item: [
    {
      id: 'requirements',
      agent: 'factory-requirements',
      role: 'author',
      kind: 'requirements',
      legacy: true,
      done: (tree, item) => isActive(tree, item.changeId),
      prompt: () => 'Write its requirements (proposal and specs), open the requirements pull request, then stop.',
    },
    {
      id: 'design',
      agent: 'factory-design',
      role: 'author',
      kind: 'plan',
      legacy: false,
      done: (tree, item) => isPlanned(tree, item.changeId),
      prompt: (item) => `Its requirements are merged in \`openspec/changes/${item.changeId}/\`. Design it and break it into tasks, open its plan pull request, then stop.`,
    },
    {
      id: 'implement',
      agent: 'factory-implement',
      role: 'implement',
      kind: 'step',
      legacy: false,
      done: (tree, item) => nextTask(tree, item) === null,
      prompt: (_, task) => `Implement the next step (first unchecked checkbox: ${task?.id} ${task?.text}), open its pull request, then stop.`,
    },
    {
      id: 'archive',
      agent: 'factory-archive',
      role: 'author',
      kind: 'archive',
      legacy: false,
      done: (tree, item) => isArchived(tree, item.changeId),
      prompt: () => 'All tasks are done. Archive the change, mark the backlog item done, open the archive pull request, then stop.',
    },
  ],
};

/** Goal projects can't run yet (see supervisor.ts); until they have their own stages, the dashboard shows them with these. */
export const workflowOf = (_config: Pick<Config, 'workflow'>): Workflow => REWRITE;

/** The stage that opens pull requests of this kind. */
export const stageOfKind = (workflow: Workflow, kind: PrKind): Stage | undefined =>
  [...workflow.bootstrap, ...workflow.item].find((s) => s.kind === kind);

/** The next author session: what it is told, and how the journal, the ledger and the state name it. */
export type Next = {
  stage: Stage;
  event: { name: string; data: Record<string, string> };
  title: string;
  meta: CostMeta;
  prompt: string;
  /** How the title of its pull request begins. */
  pr: string;
  /** Counts in state.json how often it ended without a pull request. */
  key: string;
};

/** What to do next, from the files of the work branch alone. Null when every item is done. */
export const nextStage = (workflow: Workflow, tree: string): Next | null => {
  const boot = workflow.bootstrap.find((s) => !s.done(tree));
  if (boot) {
    const pr = `factory-bootstrap - ${boot.id}`;
    return {
      stage: boot,
      event: { name: 'bootstrap', data: { stage: boot.id } },
      title: `factory bootstrap ${boot.id}`,
      meta: { stage: `bootstrap:${boot.id}`, item: 'bootstrap', pr: null },
      prompt: `Run the bootstrap stage \`${boot.id}\`. Open the pull request titled \`${pr}\`, then stop.`,
      pr,
      key: boot.id,
    };
  }

  const item = nextItem(tree, workflow.backlog);
  const stage = item && workflow.item.find((s) => !s.done(tree, item));
  if (!stage) return null;
  const task = stage.id === 'implement' ? nextTask(tree, item) : null;
  return {
    stage,
    event: { name: stage.id, data: { item: item.id, ...(task && { task: task.id }) } },
    title: task ? `factory ${item.id} ${task.id}` : `factory ${stage.id} ${item.id}`,
    meta: { stage: task ? `${stage.id}:${task.id}` : stage.id, item: item.id, pr: null },
    prompt: `Backlog item **${item.id} \`${item.capability}\` (${item.kind})** - ${item.title}. Change name: \`${item.changeId}\`.\n${stage.prompt(item, task)}`,
    pr: `${item.changeId} - ${task?.id ?? stage.kind}`,
    key: task ? `step:${item.id}:${task.id}` : `${stage.id}:${item.id}`,
  };
};
