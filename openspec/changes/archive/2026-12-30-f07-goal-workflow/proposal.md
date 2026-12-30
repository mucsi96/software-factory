# Proposal

Roadmap item **F07 `goal-workflow` (extend)** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

Since F06 the factory can create a project's repository, but it then has only a README and a check for merge conflicts. The
instructions for goals assume existing code: the roadmap may have no item for foundations, the OpenSpec configuration describes a stack
that isn't there, and nobody is told to replace the first check. The goal's sixth point, "Allow adding a new project without a
repository even being created", is only useful if the project then arrives at an application whose build and tests guard every
later pull request.

## What Changes

- In a repository that the factory created and that has no application yet, the roadmap begins with one item that delivers the smallest
  running application for the goal.
- The roadmap names the chosen stack and the reason. The message of the checkpoint after the roadmap says that it can be changed there.
- That item brings the application with its build, a first test, a CI pipeline in place of the first check, and agent
  instructions that describe them, together in its first step. The gates check this.
- The OpenSpec configuration of such a repository refers to the roadmap for the stack until the application is there.

Unchanged: goals in existing repositories, and rewrites. No deployment is set up. A boilerplate that replaces the free choice of the
stack comes with F08 and F09.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `goal-workflow`: the first item of a roadmap in a new repository, the stack in the roadmap and at its checkpoint, what the first item
  delivers, and the OpenSpec configuration while there is no stack.

## Impact

- `src/workflows.ts` (what sessions and gates are told) and `src/checkpoints.ts` (the message), with tests in `src/workflows.test.ts`,
  `src/agents.test.ts`, `src/factory.test.ts` and `src/goal.test.ts`.
- `.opencode/skills/goal-delivery/SKILL.md`, and the agents of the roadmap and of the three goal gates.
- `README.md`.
- No new setting, stage, gate or dependency.
