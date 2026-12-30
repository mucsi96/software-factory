# Tasks

Checks: `npm run typecheck` and `npm test`. A factory may be running in this checkout: never touch `work/` or start `run` there. It reads
`.opencode/` without a restart, so new rules there must depend on what the task of a session says (design 3).

## 1. A new repository starts with a running application

- [x] 1.1 Begin the roadmap of a new repository with the application and name its stack (design 2-7, 11, 12). In `src/workflows.ts`, add the paragraph to `sessionRules` and `gateRules` for a goal with `newRepository`. In `src/checkpoints.ts`, add the sentence to the message. In `.opencode/skills/goal-delivery/SKILL.md`, add the section "A new repository" with when it applies, the roadmap's part (the first item, the `Stack:` line, choosing the stack, the OpenSpec context, an example roadmap) and what the plan gate checks in a roadmap; refer to it from "The roadmap". Refer to it in `factory-goal-roadmap.md` and `factory-goal-plan-gate.md`. In the README, under "Goal projects" and "A new repository": the first item, where the stack is named and how to change it, and that its toolchain must be installed here. Verify with the tests of design.md's table for "Running application first", "Stack named in the roadmap", "Checkpoint after the roadmap" and "Repositories without OpenSpec".
- [ ] 1.2 Deliver the application with its test, pipeline and agent instructions in the item's first step (design 8-11). In the skill's section, add the parts for the plan and the step of `application`, and what the plan, review and acceptance gates check; refer to it in `factory-goal-plan-gate.md`, `factory-goal-review-gate.md` and `factory-goal-acceptance-gate.md`. In the README: what the first item delivers, that its pipeline replaces the first check and uses more Actions minutes, and that no deployment is set up. Verify with the tests of design.md's table for "What the first item delivers", for which the test of the first start in `src/goal.test.ts` goes on through the plan and the step.

## Workflow follow-up

- When archiving, change the Purpose of `openspec/specs/goal-workflow/spec.md` from "in an existing repository" to "in an existing repository or a new one".
