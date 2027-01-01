import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Item, Task } from './backlog.ts';
import { BACKLOG, isActive, isArchived, isPlanned, nextItem, nextItemId, readBacklog, readTasks, roadmapFile } from './backlog.ts';
import type { Config, GoalConfig, PrKind } from './config.ts';
import type { CostMeta } from './costs.ts';
import { itemOf, prKind } from './pr.ts';

export type StageId = 'scaffold' | 'inventory' | 'boilerplate' | 'roadmap' | 'requirements' | 'design' | 'plan' | 'implement' | 'archive';

/** One author session that ends with a pull request. */
type Stage = {
  /** Also names it in the journal. */
  id: StageId;
  agent: string;
  /** Fixes its pull requests. */
  fixAgent: string;
  /** Which of the project's models it uses. */
  role: 'author' | 'implement';
  /** The kind of its pull requests, which decides their gates. */
  kind: PrKind;
  /** Whether its sessions, also those that fix its pull requests, see the legacy application: only to extract requirements from it. */
  legacy: boolean;
};

/** Runs once, before the first item. `done` looks at the files of the work branch. */
export type BootstrapStage = Stage & {
  done: (tree: string) => boolean;
  /** What to do, if the stage's name doesn't say it all. */
  prompt?: (tree: string) => string;
};

/** Runs for every item; `implement` once per step. */
export type ItemStage = Stage & {
  done: (tree: string, item: Item) => boolean;
  /** What to do, after the header that names the item. */
  prompt: (item: Item, task: Task | null) => string;
};

/** A gate that is an agent session. `legacy`: whether it sees the legacy application. */
export type GateAgent = { agent: string; legacy: boolean };

export type Workflow = {
  /** The file with the ordered list of items. */
  backlog: string;
  /** What an item of that list is called in prompts. */
  itemName: string;
  /** The gates that are agent sessions, by their name in the lists of gates. */
  gateAgents: Partial<Record<string, GateAgent>>;
  bootstrap: readonly BootstrapStage[];
  item: readonly ItemStage[];
};

const nextTask = (tree: string, item: Item): Task | null => readTasks(tree, item.changeId).find((t) => !t.done) ?? null;

export const REWRITE: Workflow = {
  backlog: BACKLOG,
  itemName: 'Backlog item',
  // Only the requirements gate sees the legacy application (it checks that the specs capture its behavior completely
  // and nothing of its implementation); the others judge the new application against the specs and the project skills alone.
  gateAgents: {
    requirements: { agent: 'factory-requirements-gate', legacy: true },
    plan: { agent: 'factory-plan-gate', legacy: false },
    review: { agent: 'factory-review-gate', legacy: false },
    acceptance: { agent: 'factory-acceptance-gate', legacy: false },
  },
  bootstrap: [
    {
      id: 'scaffold',
      agent: 'factory-scaffold',
      fixAgent: 'factory-fix',
      role: 'author',
      kind: 'scaffold',
      legacy: false,
      done: (tree) => existsSync(join(tree, 'openspec/config.yaml')),
      prompt: () =>
        'Take over the skills, the OpenSpec workflow, the agent instructions and the tech stack of the template, which is cloned in `.factory/template/`, as the sections "A boilerplate" and "In a rewrite" of the `project-foundation` skill say.',
    },
    { id: 'inventory', agent: 'factory-inventory', fixAgent: 'factory-requirements-fix', role: 'author', kind: 'inventory', legacy: true, done: (tree) => existsSync(join(tree, BACKLOG)) },
  ],
  item: [
    {
      id: 'requirements',
      agent: 'factory-requirements',
      fixAgent: 'factory-requirements-fix',
      role: 'author',
      kind: 'requirements',
      legacy: true,
      done: (tree, item) => isActive(tree, item.changeId),
      prompt: () => 'Write its requirements (proposal and specs), open the requirements pull request, then stop.',
    },
    {
      id: 'design',
      agent: 'factory-design',
      fixAgent: 'factory-fix',
      role: 'author',
      kind: 'plan',
      legacy: false,
      done: (tree, item) => isPlanned(tree, item.changeId),
      prompt: (item) => `Its requirements are merged in \`openspec/changes/${item.changeId}/\`. Design it and break it into tasks, open its plan pull request, then stop.`,
    },
    {
      id: 'implement',
      agent: 'factory-implement',
      fixAgent: 'factory-fix',
      role: 'implement',
      kind: 'step',
      legacy: false,
      done: (tree, item) => nextTask(tree, item) === null,
      prompt: (_, task) => `Implement the next step (first unchecked checkbox: ${task?.id} ${task?.text}), open its pull request, then stop.`,
    },
    {
      id: 'archive',
      agent: 'factory-archive',
      fixAgent: 'factory-fix',
      role: 'author',
      kind: 'archive',
      legacy: false,
      done: (tree, item) => isArchived(tree, item.changeId),
      prompt: () => 'All tasks are done. Archive the change, mark the backlog item done, open the archive pull request, then stop.',
    },
  ],
};

const hasOpenspec = (tree: string): boolean => ['config.yaml', 'config.yml'].some((name) => existsSync(join(tree, 'openspec', name)));

const GOAL_STAGE = { fixAgent: 'factory-goal-fix', legacy: false } as const;

/** A larger goal in an existing repository, or in a new one that first takes over a `boilerplate` (`owner/name`). The list of items has the project's name (see roadmapFile). */
export const goalWorkflow = (id: string, boilerplate?: string): Workflow => {
  const roadmap = roadmapFile(id);
  return {
    backlog: roadmap,
    itemName: 'Roadmap item',
    gateAgents: {
      plan: { agent: 'factory-goal-plan-gate', legacy: false },
      review: { agent: 'factory-goal-review-gate', legacy: false },
      acceptance: { agent: 'factory-goal-acceptance-gate', legacy: false },
    },
    bootstrap: [
      ...(boilerplate === undefined
        ? []
        : [
            {
              ...GOAL_STAGE,
              id: 'boilerplate',
              agent: 'factory-goal-boilerplate',
              role: 'author',
              kind: 'boilerplate',
              // It always leaves an OpenSpec configuration, also if the boilerplate has none.
              done: hasOpenspec,
              prompt: () =>
                `Take over the skills, the OpenSpec workflow, the agent instructions and the tech stack of the boilerplate \`${boilerplate}\`, which is cloned in \`.factory/template/\`, as the section "A boilerplate" of the \`goal-delivery\` skill says.`,
            } satisfies BootstrapStage,
          ]),
      {
        ...GOAL_STAGE,
        id: 'roadmap',
        agent: 'factory-goal-roadmap',
        role: 'author',
        kind: 'roadmap',
        done: (tree) => existsSync(join(tree, roadmap)),
        prompt: (tree) =>
          [
            `Write the roadmap for the owner's goal below to \`${roadmap}\`. Number its items from ${nextItemId(tree)} on; lower IDs belong to earlier items of this repository.`,
            ...(hasOpenspec(tree) ? [] : ['This repository has no OpenSpec configuration: add one in the same pull request, as the `goal-delivery` skill says.']),
          ].join(' '),
      },
    ],
    item: [
      {
        ...GOAL_STAGE,
        id: 'plan',
        agent: 'factory-goal-plan',
        role: 'author',
        kind: 'plan',
        done: (tree, item) => isPlanned(tree, item.changeId),
        prompt: (item) => `Plan it: write its proposal, specs, design and tasks, open the pull request titled \`${item.changeId} - plan\`, then stop.`,
      },
      {
        ...GOAL_STAGE,
        id: 'implement',
        agent: 'factory-goal-implement',
        role: 'implement',
        kind: 'step',
        done: (tree, item) => nextTask(tree, item) === null,
        prompt: (item, task) =>
          `Implement the next step (first unchecked checkbox: ${task?.id} ${task?.text}), open its pull request titled \`${item.changeId} - ${task?.id} - <summary>\` (\`${item.changeId} - ${task?.id}-<N.K> - <summary>\` for several checkboxes), then stop.`,
      },
      {
        ...GOAL_STAGE,
        id: 'archive',
        agent: 'factory-goal-archive',
        role: 'author',
        kind: 'archive',
        done: (tree, item) => isArchived(tree, item.changeId),
        prompt: (item) => `All tasks are done. Archive the change, mark the item \`[x]\` in \`${roadmap}\`, open the pull request titled \`${item.changeId} - archive\`, then stop.`,
      },
    ],
  };
};

export const workflowOf = (config: Config): Workflow => (config.workflow === 'goal' ? goalWorkflow(config.id, config.boilerplate) : REWRITE);

/** The stages of the items in any workflow. Each names its sessions in the journal. */
export const ITEM_STAGES: readonly StageId[] = [...new Set([REWRITE, goalWorkflow('any')].flatMap((w) => w.item.map((s) => s.id)))];

const branchRule = (branch: string): string =>
  `All work happens on the branch \`${branch}\`. Create your branch from \`origin/${branch}\` and open pull requests against it (\`gh pr create --base ${branch}\`). Never commit to, push to or open pull requests against any other branch.`;

/** The repository's own rules are written for people: what of them doesn't hold in a session of the factory. */
const processRule =
  "A software factory runs this session: its gates check your pull request, and it merges the pull request itself. No person answers, reviews or merges. This, the branch above and the pull request title you were given override what this repository's instructions, skills and OpenSpec lifecycle say about waiting for or asking a person, the branch to start from and to target, pull request titles, and who merges. Follow everything else they say.";

const gateProcessRule = (branch: string): string =>
  `The work branch is \`${branch}\`. The factory merges the pull request itself after its gates pass, whatever this repository's lifecycle says about a person or another branch.`;

/** Only in a rewrite: the session that designs must not see what the one that writes the requirements saw. */
const separatePlanningRule =
  "A change is planned in two pull requests, also if this repository's lifecycle puts all planning artifacts into one: first its requirements (proposal and specs), and once they are merged its plan (design and tasks), by another session.";

const goalText = (goal: string): string => `The owner's goal for this project:\n\n<goal>\n${goal.trim()}\n</goal>`;

/** What sessions and gates are told in addition if the factory created the repository: the goal's other rules assume existing code. */
const newRepositoryRules = ({ newRepository, boilerplate }: GoalConfig): string[] =>
  newRepository
    ? [
        'The factory created this repository for the project, so it began without an application. The section "A new repository" of the `goal-delivery` skill applies too.',
        ...(boilerplate === undefined
          ? []
          : [`Its skills, OpenSpec workflow and agent instructions are taken over from the boilerplate \`${boilerplate}\`, and its tech stack is taken over too, if it has an application and the goal names no other stack. Once they are in this repository, follow them. The section "A boilerplate" of the \`goal-delivery\` skill applies too.`]),
      ]
    : [];

/** What every author and fix session is told after its task. */
export const sessionRules = (config: Config): string =>
  config.workflow === 'rewrite'
    ? [branchRule(config.target.branch), processRule, separatePlanningRule].join('\n\n')
    : [
        goalText(config.goal),
        `The roadmap towards it is \`${roadmapFile(config.id)}\`. Do only the task above, not the rest of the goal.`,
        ...newRepositoryRules(config),
        branchRule(config.target.branch),
        processRule,
      ].join('\n\n');

/** What every agent gate is told after its task, one paragraph per entry. */
export const gateRules = (config: Config): string[] =>
  config.workflow === 'rewrite'
    ? ['', gateProcessRule(config.target.branch), '', `${separatePlanningRule} That a pull request lacks what belongs to the other one is never a finding.`]
    : [
        '',
        goalText(config.goal),
        '',
        `The roadmap towards it is \`${roadmapFile(config.id)}\`. ${gateProcessRule(config.target.branch)}`,
        ...newRepositoryRules(config).flatMap((rule) => ['', rule]),
      ];

/** The kind of a pull request with this title, if one of the workflow's stages opens such. Any other pull request isn't the factory's. */
export const kindOf = (workflow: Workflow, title: string): PrKind | null => {
  const kind = prKind(title);
  return kind && stageOfKind(workflow, kind) ? kind : null;
};

/** Whether the title is one of this project's: for a bootstrap stage that isn't done yet, or an item on its list. */
export const isExpected = (workflow: Workflow, tree: string, title: string): boolean => {
  const kind = kindOf(workflow, title);
  const boot = workflow.bootstrap.find((s) => s.kind === kind);
  return boot ? !boot.done(tree) : kind !== null && readBacklog(tree, workflow.backlog).some((item) => item.id === itemOf(title));
};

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
      prompt: `Run the bootstrap stage \`${boot.id}\`. ${boot.prompt ? `${boot.prompt(tree)} ` : ''}Open the pull request titled \`${pr}\`, then stop.`,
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
    prompt: `${workflow.itemName} **${item.id} \`${item.capability}\` (${item.kind})** - ${item.title}. Change name: \`${item.changeId}\`.\n${stage.prompt(item, task)}`,
    pr: `${item.changeId} - ${task?.id ?? stage.kind}`,
    key: task ? `step:${item.id}:${task.id}` : `${stage.id}:${item.id}`,
  };
};
