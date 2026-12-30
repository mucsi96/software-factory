# Proposal

Roadmap item **F08 `project-boilerplate` (new)** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

A repository that the factory creates has no skills, no OpenSpec workflow and no agent instructions, so each new project works by
rules that the factory's sessions make up. The owner has these rules already, in other repositories. The goal's sixth point says: "I can
specify a repository which should be used as boilerplate for skills, open spec forkflow, agent instructions and tech stack." This item
delivers all of that but the tech stack, which is F09.

## What Changes

- The form for a goal has an optional field "Boilerplate" when a new repository is to be created. Its list has every repository
  the factory's GitHub login has access to, also those that belong to a project. Any other one that it can read can be typed.
- Before the roadmap, a new stage opens a pull request that brings over the boilerplate's project skills, OpenSpec configuration and
  agent instructions, adapted to the new project. The pull request has its own list of gates.
- The boilerplate's specs, changes, roadmaps, product-specific text and application stay behind.
- Every later session follows what was taken over. If the goal names no stack, the roadmap prefers the one that these skills describe.
- The boilerplate is only read: it is cloned for this stage, and the clone is deleted afterwards.

Unchanged: goals without a boilerplate, goals in existing repositories, and rewrites, which have their template.

## Capabilities

### New Capabilities

- `project-boilerplate`: naming a boilerplate for a new repository, what is taken over from it and what isn't, and when.

### Modified Capabilities

- `goal-workflow`: with a boilerplate, its pull request comes before the roadmap and has gates. The stack that its skills describe
  counts when the roadmap chooses one, and the first item keeps the agent instructions that were taken over.

## Impact

- `src/config.ts` and `src/projects.ts` (setting `boilerplate` of a goal, checkpoint), `src/workflows.ts` and `src/pr.ts` (stage and kind of pull
  request), `src/git.ts` and `src/factory.ts` (clone), `src/checkpoints.ts`, `src/reset.ts` and `src/goal-reset.ts`, `src/editor.ts`,
  `src/ui.ts`, `ui/index.html`, `factory.json` (gates), `README.md`.
- New agent `.opencode/agents/factory-goal-boilerplate.md`. The skill `goal-delivery` and the plan gate's agent get rules for it.
- Tests in `src/workflows.test.ts`, `src/agents.test.ts`, `src/goal.test.ts`, `src/projects.test.ts`, `src/factory.test.ts` and `src/ui.test.ts`.
- No new dependency.
