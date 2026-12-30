# Proposal

Roadmap item **F09 `project-boilerplate` (extend)** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

A boilerplate gives a new repository its skills, OpenSpec workflow and agent instructions (F08), but not its application: the first roadmap item still
builds one from nothing, although the owner has a working setup. The goal's sixth point asks for a boilerplate "for skills, open spec forkflow, agent
instructions and tech stack". This item delivers the last of the four, and with it the goal.

## What Changes

- The pull request that takes over the boilerplate also brings its tech stack: structure, build, dependencies, test setup, scripts and CI, as the smallest
  running application with the new project's name and a passing test. The boilerplate's features stay behind.
- It works for any stack. What the boilerplate lacks for this, a test or a CI pipeline, is added.
- Jobs that deploy or publish come along switched off. No secret is copied, and nothing names the boilerplate's deployment.
- The roadmap then has no item for setting up an application. It still has one if the boilerplate has no application, or if the goal names another stack.
- The agent instructions keep the structure, the stack and the commands that are true for the new repository.
- Two more gates for this pull request: the check that nothing deploys, and the acceptance gate, which runs the application.
- The form and the project's page say that the tech stack is taken over too.

Unchanged: goals without a boilerplate, goals in existing repositories, and rewrites, which have their template.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `project-boilerplate`: the application on the boilerplate's stack, its pipeline and its switched-off deployment are taken over. What stays behind, the
  gates, the checkpoint's message and the page change accordingly.
- `goal-workflow`: no item for an application that came from the boilerplate, and the gates of that pull request.

## Impact

- Rules for the sessions: the skill `goal-delivery`, and the agents `factory-goal-boilerplate`, `factory-goal-plan-gate` and `factory-goal-acceptance-gate`.
- `src/workflows.ts` (what the stage and the later sessions are told), `src/checkpoints.ts` (message), `factory.json` (gates), `gates/deploy-guard.sh` (one message),
  `ui/index.html` (texts), `README.md`.
- Tests in `src/agents.test.ts`, `src/workflows.test.ts`, `src/goal.test.ts`, `src/factory.test.ts`, `src/gates.test.ts` and `src/ui.test.ts`.
- No new dependency, setting, stage or agent.
