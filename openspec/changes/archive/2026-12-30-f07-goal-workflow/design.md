# Design

## Context

- What a goal's sessions know comes from three places: the task of the stage (`goalWorkflow` in `src/workflows.ts`), the rules added to every
  session and gate (`sessionRules`, `gateRules`), and the agents and the skill `goal-delivery` in `.opencode/`.
- `project.json` of a goal keeps `newRepository: true` after the repository was created (F06), so the factory can tell such projects.
- `goal-delivery` forbids items for foundations, asks for the OpenSpec context of the stack "as it is", and says never to rewrite it. The plan
  gate treats an item the goal doesn't need as major, and checks that the context describes the stack correctly.
- The list of items is read with a regular expression per line (`src/backlog.ts`); other lines are ignored.
- The first check is `.github/workflows/check.yml`. It runs on `pull_request` without a filter. A pull request without any check fails its `ci`
  gate after 5 minutes. Goal steps have no `deploy-guard`.
- A running factory reads `.opencode/` afresh for every session, but `src/` only at its start.

## Goals / Non-Goals

**Goals:** the usual stages, gates and pull requests, also for the first item; nothing changes for existing repositories.

**Non-Goals:** a separate scaffold stage; a list of allowed stacks or templates; a field for the stack in the form; a boilerplate (F08, F09); an
empty repository that the owner made by hand; deployment.

## Decisions

1. **An ordinary first item, not a new stage.** It gets a plan, steps, an archive, and with them the gates and the dashboard as they are.
   *Alternative:* a bootstrap stage like the rewrite's scaffold needs its own agent, kind of pull request and gates, and would come before the
   checkpoint at which the owner can change the stack.

2. **One paragraph tells every session and gate.** With `newRepository`, `sessionRules` and `gateRules` add: the factory created this repository for
   the project, so it began without an application; the section "A new repository" of `goal-delivery` applies too. Fix sessions
   get it the same way. `goalWorkflow` and the stages' tasks stay as they are.
   *Alternative:* text in the tasks of single stages misses the fixes and gates.

3. **The rules are one section, "A new repository", in `goal-delivery`,** which every goal agent loads already. It replaces the skill's other
   rules where they differ. It has a part for the roadmap, the plan, the step and the gates.
   It applies only if the task says so, so a factory that is still running the old `src/` behaves as today.

4. **The session looks whether an application is there.** Files like the README, a licence, notes and the first check are none. If there is
   one, for example because the owner pushed it to `main` before the start or before starting over, the usual rules apply. The setting alone can't tell, and a rule in code for
   what counts as an application would have to know every stack.

5. **The item is `application` (new),** with a title like "The application starts and shows its name: stack, tests and CI are set up." A fixed name lets the
   other sessions and the gates recognize it. "Running" fits the goal: a page, or a command that prints its name. It has no
   feature of the goal, so that the owner sees something that works after a day at most.

6. **The stack is a line `Stack: <what>, because <why>.` between the status legend and the items.** The parser ignores it. It is the only place
   that names the stack before the application is there, so the owner changes one line at the checkpoint. The context in `openspec/config.yaml` and
   the first item's notes refer to it.
   *Alternative:* in the item's notes it is easier to miss.

7. **Choosing the stack:** what the goal says comes first. Otherwise the simplest one that fits the goal, whose toolchain is on this machine (the session
   looks) or comes with the project's own package manager, that runs in GitHub Actions, and needs no paid service, account or secret. Every
   later session has to build and test with it here.

8. **Everything in the first step.** The item's first checkbox has the application, its test, the pipeline and the instructions; the plan adds
   more checkboxes only for what can come later. An application without a pipeline would merge unchecked, and a pipeline has nothing to build
   without the application. The specs of the item describe what the application shows. Build, pipeline and
   instructions go into its design and tasks, because they aren't behavior of the product; the plan gate looks for them there.

9. **The pipeline replaces the step inside `.github/workflows/check.yml`.** The file and its trigger stay, so it still runs on every pull request, with no
   filter for branches or paths; the comment in the file already announces this. `pull_request` uses the
   file of the pull request, so the new pipeline runs on its own pull request. It keeps `contents: read`, and has no job that deploys or
   publishes.

10. **Agent instructions are `AGENTS.md`:** what the product is, stack, structure, conventions, and the commands to start, build, check and test. They follow the
    factory's rule (README, "Goal projects") that tests can run twice on this machine: free ports, and names from the checkout's directory. `README.md` says how to
    start the application. The step changes the context in `openspec/config.yaml` to refer to `AGENTS.md`. It also adds a `.gitignore` for what the
    build creates, because the factory cleans only untracked files that aren't ignored.

11. **Gates.** The section says what each checks, and the three gate agents name the section where their own list would contradict it:
    - plan gate, roadmap: a missing first item or stack line is a blocker, and so is a stack that contradicts the goal. The item isn't "an item the goal doesn't
      need". The context must refer to the roadmap. If there is an application, an item that sets one up is a blocker.
    - plan gate, plan of `application`: it uses the stack of the roadmap, and its first checkbox has all of decision 8.
    - review gate, first step: the log of the pipeline's run on this pull request shows the build and the test (`gh run view --log`); no filter on the
      trigger; nothing deploys or publishes. Otherwise a blocker.
    - acceptance gate, first step: the commands in `AGENTS.md` work as written, start and test included.

12. **The checkpoint's message** gets one more sentence with `newRepository`: "A stack that the roadmap names (`Stack:`) can be changed there too." It is
    also right for a roadmap without that line. `describeCheckpoint` gets the project's config for it. The dashboard and `status` show the message already.

13. **Two steps:** first the roadmap with its gate and the checkpoint, then the delivery of the item. After the first, the item is planned and
    built by the general rules, which works, but nobody insists on the pipeline.

## Tests

Tests can't prove what a model writes. They prove that every session and gate gets the rules, and that what the rules ask for fits the parser. In a real project,
the plan, review and acceptance gates judge the result. "Section" is a test in `src/agents.test.ts` that reads "A new repository" from the skill.

| Requirement | Scenario | Proof |
|---|---|---|
| Running application first | New repository | `src/workflows.test.ts`: the paragraph in `sessionRules` and `gateRules` with `newRepository`. Section: the heading that the paragraph names exists; the example roadmap in it, read with `readBacklog`, has F01 `application` (new) first, and `nextStage` plans `f01-application`. `src/goal.test.ts`: the prompts of the roadmap's session and of its gate in the test of the first start |
| | First item missing | section: the gates' part names it as a blocker. `src/goal.test.ts`, new: the fake plan gate fails the roadmap once; the fix session starts with the finding in `.factory/out/findings.md` and has the paragraph |
| | Existing repository | `src/workflows.test.ts`: no such paragraph without `newRepository`, nor for a rewrite |
| | Application there already | section: the condition is there. A second project for the repository has no `newRepository`: as above |
| Stack named in the roadmap | Stack chosen, Stack given by the owner | section: the example has one line `Stack: …, because ….` above the first item, and the rule that the goal comes first |
| | Owner changes the stack | section: the plan's part takes the stack from the roadmap; every session gets the roadmap's path (existing test) |
| What the first item delivers | Application delivered, Later pull request | section: the step's part names `AGENTS.md`, `README.md`, `check.yml`, `openspec/config.yaml` and the trigger without filters. `src/goal.test.ts`: the prompts of the plan and step sessions and of the step's gates have the paragraph |
| | Check left as it was, Deployment added | section: the gates' part names both as blockers; `factory-goal-review-gate` refers to the section. The way from a failed gate to the fix session is the same as for the roadmap |
| Checkpoint after the roadmap | Owner adjusts the roadmap | existing test |
| | Message in a new repository | `src/goal.test.ts`: the reason of `held` after the first start; `src/factory.test.ts`: `currentHold` with `newRepository` |
| | Message in an existing repository | `src/factory.test.ts`: the same without it |
| Repositories without OpenSpec | First use of OpenSpec | existing row "a repository without OpenSpec" |
| | First use in a new repository | section: the roadmap's part has this rule for the context |

No test runs a failed gate and its fix session yet, so the fake `opencode` gets a way to fail a gate once, and the agent `factory-goal-fix`.
For the prompts of the plan and step sessions, the test of the first start resumes after the checkpoint and goes on for the cycles it needs. The fake
step session writes into `src/`, so it has to create that directory in a new repository.

## Risks / Trade-offs

- [The model chooses a stack the owner doesn't want] → the line is short, at the top, and the checkpoint points to it. Without the checkpoint, the owner
  says it in the goal.
- [The toolchain is missing on this machine] → the session has to look before it chooses. If it is missing anyway, for example after the owner changed the
  stack, the step can't pass its gates and the project is blocked with the reason. The README says so.
- [The build uses more Actions minutes than the first check] → the README mentions it.
- [The owner removes or skips the first item] → that is the owner's decision; the next item is then delivered by the usual rules.

## Migration Plan

It takes effect with the next restart. A project whose repository was created before that and whose roadmap is merged keeps that roadmap: only starting over
writes a new one. If its roadmap pull request is still open, the plan gate asks for the new form, and the fix session adds it. Going back is reverting the commits.

**Archive:** the finished change `parallel-projects` still has older texts of requirements of `goal-workflow` in its deltas. Whoever archives it must keep
the main specs' text, as already for F01 to F06.
