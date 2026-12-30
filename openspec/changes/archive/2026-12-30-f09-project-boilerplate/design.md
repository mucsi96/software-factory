# Design

## Context

- The stage `boilerplate` (F08) opens `factory-bootstrap - boilerplate` before the roadmap. It is done when the work branch has an OpenSpec configuration. The clone in
  `.factory/template/` exists for its author, gates and fixes, and is deleted after the merge.
- What to take over is the section "A boilerplate" of the skill `goal-delivery`, for author, fix and gate. It lists the application, build, tests and CI under "What stays behind".
- The section "A new repository" of that skill already has both cases for the roadmap: with an application no item sets one up, and the plan gate treats one as a blocker; without
  one, `application` comes first. Its list "The first step" says what a repository needs once it has an application.
- `ci` passes when a pull request has a check and none failed; skipped ones count as passed. A pull request without a check fails after 5 minutes.
- `gates/deploy-guard.sh` fails when a workflow with a known deploy command doesn't mention `vars.DEPLOY_ENABLED == 'true'`, or when that variable is `true`. Only rewrites use it.
- The rewrite's scaffold does the same for one template with fixed paths, in one session and one pull request (skill `target-scaffold`).
- A running factory reads `.opencode/` afresh for every session, but `src/` and `factory.json` only at its start.

## Goals / Non-Goals

**Goals:** any stack; the application is there before the roadmap is written; the rules of F07 and F08 are reused, not repeated.

**Non-Goals:** choosing parts of a boilerplate in the form; replacing single parts of its stack; setting up a deployment or its secrets; a CI other than GitHub Actions; updating a project when
its boilerplate changes; changing the rewrite's scaffold.

## Decisions

1. **The same stage, session and pull request.** Skills, instructions and OpenSpec context describe the application, so they are adapted together, and the stage's `done` stays as it is.
   *Alternative:* a second stage after it needs its own agent, kind, gates and a rule for when it is done that knows every stack, and the clone would have to stay longer.

2. **The rules are a new part, "The application", of the section "A boilerplate".** It applies only if the task says that the tech stack is taken over too. The stage's prompt in `goalWorkflow` and
   the paragraph in `newRepositoryRules` say so from now on. So a factory that still runs the old `src/` takes over what F08 does. The changed rows and lists of the section name the same condition,
   and so does the agent `factory-goal-boilerplate`, which says "no code" today.

3. **When there is an application to take over:** the boilerplate has something that starts, a page or a command, and the goal doesn't contradict its stack. If the goal contradicts any part of it, nothing
   of the application comes along and F07 applies; something the goal only adds to the stack is no contradiction. A library or a collection of rules is no application. The pull request body says which case it is and why.
   *Alternative:* swapping one part of the stack is a rebuild that nobody has proven, in the pull request that should be a copy.

4. **Copy, then remove.** The session copies the application, removes the features, renames, and runs it. It keeps the versions of the lock file, and lets the package manager drop what is no longer used.
   - Stays: what every feature needs (layout, navigation, error handling, sign-in, configuration, database connection and migrations, test setup, scripts, formatter and linter settings, container files).
   - Goes: features with their screens, tables, migrations, jobs, sample data, mocks, tests and dependencies; whole parts the goal doesn't need, like a second client.
   - It must start here without a secret or a paid service. What can't, goes too, and the body says so.
   - It shows the project's name. No spec is written for it: the first item that touches it does that.

5. **What the pull request must leave is F07's list "The first step":** application, test, pipeline, `AGENTS.md`, `README.md`, the context in `openspec/config.yaml` that refers to `AGENTS.md`, and `.gitignore`. The part refers to it
   and says only what differs: the pipeline comes from the boilerplate, and `AGENTS.md` keeps what is true here. In the table of what is taken over, the rows for `openspec/config.yaml` and `AGENTS.md` get both cases.

6. **No test or no CI there: both are added,** the test with the stack's usual tool, the pipeline as in F07, inside `check.yml`. The roadmap's note suggests keeping only the first check as the simplest. That would leave every later step
   without a build and test in CI, and no later item would be for it. It is little work, because the commands are known.

7. **The pipeline:** the workflows of the boilerplate replace `.github/workflows/check.yml`. Triggers lose filters for branches and paths on `pull_request`. Unlike in F07, jobs may stay conditional on changed files, as in the boilerplate, as long as
   each pull request has a job that isn't skipped, and a change of the application runs its build and tests. Jobs that need a secret or a runner of the boilerplate are adapted or left out.
   Schedules stay only for jobs that neither deploy nor publish.

8. **Deployment:** each job that deploys or publishes gets `if: vars.DEPLOY_ENABLED == 'true'` in addition to its conditions, the variable the rewrite uses too. Images, packages, releases and hosts are named after the new
   repository or are variables, so switching it on can't reach the boilerplate's. `AGENTS.md` says what to set, and that new jobs of this kind follow the rule, so later items keep it.
   *Alternative:* leaving the jobs out is safer, but the scope asks for them, and the owner would have to write them again.

9. **Secrets:** `.env` files, keys and tokens are never copied; examples only without values. The session searches the diff before it commits, and the gate searches every commit of the pull request, because a later commit doesn't remove a secret from the history.

10. **License of someone else's boilerplate:** if its owner isn't the new repository's and it has a license, the text comes along unchanged as `LICENSE.boilerplate`, because common licenses ask for that with copied code. The rule that its names are
    made neutral doesn't apply to this file. Otherwise the license stays behind as before.

11. **Gates: `ci`, `openspec-validate`, `deploy-guard`, `plan`, `acceptance`, `comments`.**
    - `deploy-guard` is the existing script. It knows only some deploy commands, so `plan` checks the rule itself too. Its message about a set `DEPLOY_ENABLED` speaks of a migration and gets neutral words.
    - `plan` compares with `.factory/template/` as before. New blockers: no application and no good reason; a feature came along; the log of the pipeline's run doesn't show the build and the test (`gh run view <id> --log`);
      a pull request can stay without a check; a job deploys or publishes without the variable, or names the boilerplate's target; a secret; a missing part of decision 5.
    - `acceptance` runs the commands in `AGENTS.md`: start, build, check and test. If the body says that no application was taken over, it has nothing to run and passes, because `plan` judges the reason.

    Goal steps still have no `deploy-guard`: existing repositories may deploy.
    *Alternative:* the review gate too. For a copy, the comparison and the run cover what it would find, for one session less.

12. **The roadmap** needs no new rule. The section "A new repository" gets one clause: an application can also have come from a boilerplate. The checkpoint after the roadmap says "A stack that the roadmap names (`Stack:`) can be changed there too", which stays right without such a line.

13. **Texts:** the checkpoint after the boilerplate names the application "if there is one"; the hint of the field, the banner before the start and the stage on the floor name the tech stack.

14. **Two steps:** the stage with its gates and README, then the texts of the form and the page.

## Tests

As for F07 and F08, tests can't prove what a model writes. They prove that every session and gate gets the rules, and what code does. In a real project the gates judge the content. "Section" is a test in
`src/agents.test.ts` that reads the part "The application" or another named part of "A boilerplate". "Cycle" is the test "a new repository takes over its boilerplate before the roadmap" in `src/goal.test.ts`; its boilerplate and the fake author get
an application and a pipeline. "Rules" are the tests of the page's script elements.

| Requirement | Scenario | Proof |
|---|---|---|
| Application on the boilerplate's stack | Application taken over | section: what is copied, and that F07's list applies; `src/workflows.test.ts` and cycle: the prompts of author, gates and fix say that the tech stack is taken over |
| | Another stack, Features of the boilerplate, No test | section: any stack, the lists of what stays and goes, the test that is added |
| | Goal names another stack, Boilerplate without an application | section: decision 3, and the reason in the body; a missing application without a good reason is a blocker |
| | Application that doesn't start | section: acceptance runs the commands; `factory-goal-acceptance-gate` refers to it; cycle: `acceptance` fails once, and its finding reaches the fix session |
| Pipeline of the boilerplate | Pipeline taken over, Only a plan, No pipeline, Job that needs a secret | section: the rules of decisions 6 and 7 |
| | Application not tested | section: the log of the run is a blocker of `plan` |
| Deployment switched off | Deploy job, Job left switched on | section: the condition and its blocker; `src/gates.test.ts`, new: `deploy-guard` passes a workflow with the condition and fails one without; `src/agents.test.ts`: the list of gates |
| | Names of the deployment, Secret in a file | section: the rules and their blockers |
| Boilerplate fixed at the start | Page before the start | `src/ui.test.ts`: `boilerplate` in `state` (existing); browser |
| | the others | existing tests |
| Taken over before the roadmap | Gates | `src/agents.test.ts`: the list; cycle: the gates in the journal, in order |
| | Checkpoint | `src/factory.test.ts` and cycle: the message |
| | the others | existing tests |
| What is taken over | OpenSpec workflow, both of Agent instructions | section: the two rows of the table with both cases |
| | the others | existing tests |
| What stays behind | Application, Feature taken along | section: the list and the blockers |
| | the others | existing tests |
| Goal gates | Boilerplate pull request | `src/agents.test.ts`, cycle |
| | the others | existing tests |
| Running application first | Application from the boilerplate, Boilerplate without an application | section "A new repository": the clause of decision 12, with the existing tests of both cases and their blockers |
| | the others | existing tests |
| Stack named in the roadmap | all | existing tests |

Two things change in the tests around this: the one that no goal gate is `deploy-guard` holds for all kinds but `boilerplate`, and the fake `gh` needs an answer for `repo view`, which `deploy-guard` calls.
The field's hint is proven by the rules, in the existing test of the field.

## Risks / Trade-offs

- [Removing features breaks the application, or one stays] → CI builds and tests it, `acceptance` runs it, and `plan` compares it with the original. A fix session still has the clone.
- [The pull request is large] → it is a copy, and the body lists what was adapted and removed. A session has 90 minutes, and failed ones are tried again as in every stage.
- [The stack's toolchain is missing on this machine] → the session keeps the stack and says what has to be installed. The acceptance gate fails and the project is blocked with the reason, as for a stack in the roadmap. The README says so.
- [The factory denies its sessions shell commands that contain the name of a deploy script, also for copying it] → the part says to copy directories as a whole and to change such files with the edit tool.
- [`deploy-guard` doesn't know a deploy command] → `plan` checks every job.
- [A private boilerplate's code ends up in the new repository] → that is what the owner asks for; the new repository is private.

## Migration Plan

It takes effect with the next restart. A boilerplate pull request that is open then is gated by the new rules: `plan` asks for the application, and a fix session adds it. A project whose boilerplate was taken over before keeps its
roadmap with `application`; starting over takes over the application too. Going back is reverting the commits.

**Archive:** the purpose of `openspec/specs/project-boilerplate/spec.md` should then name the tech stack too. The finished change `parallel-projects` still has older texts of `goal-workflow` in its deltas; whoever archives it must keep the main specs' text.
