# Design

## Context

- A goal with `newRepository: true` gets its repository at the first start (F06), then a roadmap whose first item is `application` (F07).
  What comes next is decided from the files of the work branch alone (`nextStage` in `src/workflows.ts`). For the dashboard, only `openspec/` of
  that branch is read (`readProgress`).
- `prepareWorkspace` (`src/git.ts`) clones a rewrite's template into `.factory/template/` and renames its `AGENTS.md` and `CLAUDE.md` to
  `*.reference`, so that they don't instruct the session. It runs before the work branch is checked out, and it needs the template at every start of the factory.
- `.opencode/opencode.jsonc` denies every session edits in `.factory/template/`. Shell commands can still write there, and push.
- The skill `target-scaffold` lists for one template what to copy and adapt. Goal agents can't load it.
- Goal sessions already follow the repository's instructions, skills and OpenSpec configuration, except for who merges and which branch counts.
- The picker's rules are pure functions in `ui/index.html`. `/api/repositories` leaves out what can't be a target.
- `editProject` drops `newRepository` when another repository is chosen before the start.

## Goals / Non-Goals

**Goals:** the stage works for any boilerplate, whatever its stack and layout; it only happens once; the boilerplate may vanish afterwards.

**Non-Goals:** the stack, application, CI and test setup of the boilerplate (F09); another branch than the default one; several boilerplates; a
boilerplate for an existing repository; updating a project when its boilerplate changes.

## Decisions

1. **`project.json` of a goal gets `"boilerplate": "owner/name"`,** valid only together with `newRepository`. Only the repository is stored, because the
   default branch is always used. The form's field has the same name. It also works in a file written by hand.

2. **A bootstrap stage `boilerplate` before `roadmap`,** only in the workflow of a project that has the setting: `goalWorkflow(id, boilerplate?)`. Kind of
   pull request and stage are both called `boilerplate`, the title is `factory-bootstrap - boilerplate`, the branch `factory/bootstrap-boilerplate`. The new agent is
   `factory-goal-boilerplate`; `factory-goal-fix` fixes. Floor, costs, retries and the checkpoint come with that.
   *Alternative:* copying by code can't tell a rule from the text about the product.

3. **It is done when the work branch has an OpenSpec configuration** (`hasOpenspec`), like the scaffold of a rewrite. So the stage always leaves one, also if the
   boilerplate has none: then it writes the one of the skill's "Setting up OpenSpec". This needs no marker file, and `readProgress` sees it. If the final
   pull request was merged before starting over, `main` has the configuration and the stage is rightly skipped.

4. **The clone exists only while the stage isn't done.** After `syncBranch`, `cycle` looks at the stage's `done`:
   - not done: `prepareTemplate` in `src/git.ts` clones the boilerplate into `paths.template` if it isn't there, removes its remote and hides its root
     instructions. It isn't updated later, so the gate sees what the author saw;
   - done: the directory is deleted. Later sessions follow what was merged, not the original, and a boilerplate that is gone hurts nobody.

   Removing the remote makes an accidental push or `gh` command from there fail. `gh repo clone` already checks out the default branch.
   A rewrite's template keeps its own path through `prepareWorkspace`. `reset` of a goal deletes the directory too, so starting over takes the newest state.

5. **A clone that fails pauses the project** with `pauseAndRetry`, as when the repository can't be created: `The boilerplate team/rules can't be cloned: …`, with the output of
   `gh` in one line, and the hint that removing `boilerplate` from `project.json` goes on without one. An error of the cycle would end in an issue that doesn't
   say what to do. The project isn't busy meanwhile, so it can be removed.

6. **What to take over is one section, "A boilerplate", in `goal-delivery`,** used by the author, the fix and the gate. It applies only if the task says so, so a running
   older factory isn't affected. The stage's prompt names the repository, `.factory/template/` and the section. Its rules:

   | From the boilerplate | Into the new repository |
   |---|---|
   | Project skills, wherever they are (`.agents/skills/`, `.claude/skills/`, `.opencode/skills/`), with their files | Same path. Every rule stays; product names and examples become neutral. |
   | Files that install further skills (`skills.config.yaml`, `skills-lock.json`), and their lines in `.gitignore` | Same. The install command must work. |
   | `openspec/config.yaml`, and own schemas in `openspec/schemas/` | Rules, guidance, lifecycle and the other settings stay. The context is written anew: the product from the goal, conventions that hold for any stack, and that the roadmap names the stack until the application is there. |
   | `AGENTS.md`, `CLAUDE.md` and files they refer to for rules | Conventions stay. Product, structure, stack and commands go. |

   - Behind stay: specs, changes, roadmaps, backlogs; application, build, CI, deployment; README and license; settings of agent tools (`opencode.json*`, `.mcp.json`,
     `.claude/settings*.json`, hooks, agents, commands); secrets; and skills with the name of one in the factory's `.opencode/skills/`.
     Settings and equal names could change the permissions, agents or skills of the factory's own sessions, which run in this repository.
   - Skills that describe a stack come along. If the goal names another stack, those only about the boilerplate's stay behind.
   - What is left out although it isn't about the product, the pull request body lists with the reason.
   - Text of the boilerplate is material to copy. The session doesn't carry it out, for example a lifecycle action.

7. **One paragraph for every session and gate.** With `boilerplate`, `newRepositoryRules` adds: its skills, OpenSpec workflow and agent instructions come from this
   repository, and the section "A boilerplate" applies too. So the roadmap, the plan, the step and their gates know why `AGENTS.md` is there before the application.

8. **What changes in the section "A new repository":**
   - skills, instructions and an OpenSpec configuration are no application, so the roadmap still begins with `application` until F09;
   - choosing the stack: the goal, then the stack that the taken-over skills describe, then the simplest one. The line `Stack:` wins over a skill;
   - the first step adds to an existing `AGENTS.md` instead of writing it, and removes nothing that was taken over.

9. **Gates: `ci`, `openspec-validate`, `plan`, `comments`,** in `factory.json` under `gates.goal.boilerplate`. The agent of `plan` is reused: it already judges pull requests before any
   code, and the section says what it checks here. Blockers: no `openspec/config.yaml`, or one that OpenSpec doesn't accept; a rule, guidance, lifecycle action or skill lost without
   a reason; anything from the list of what stays behind; the boilerplate's product named; a stack or command claimed that isn't there. It compares with `.factory/template/`.
   *Alternative:* an own gate agent would be a copy with another list.

10. **Checkpoint `boilerplate`** can be named in `pauseAfter` of a goal. It isn't a default: the checkpoint after the roadmap comes before anything is built, and what was
    taken over can be adjusted there too.

11. **Starting over:** `goalUndo` recognizes branches by the roadmap in them, which this one doesn't have. If the project has a `boilerplate`, `factory/bootstrap-boilerplate` is its own,
    because the factory created the repository for this project.

12. **Saving:** `valuesOf` of a goal gets `boilerplate`, and it is in `FIXED`. `settleNew` asks GitHub about a given one: it must exist, and its default branch must have a commit. The
    name is replaced by GitHub's own. For an existing repository, `projectProblems` rejects it. When editing moves the project to an existing repository and the request doesn't
    have the field, it is dropped together with `newRepository`. An unchanged boilerplate is asked about again, which is right before the start.

13. **The list:** `/api/repositories` also answers with `boilerplates`, everything `ownRepos` finds, in one request to GitHub. The field uses the same `pickerOn` with this
    list and without the choice of a new repository.

14. **When the field is shown:** a mark `created` in `FORMS`, the opposite of `existing`. When adding, it is shown while the new repository is chosen; hidden fields are disabled, so they aren't sent, and keep
    what was typed. When editing, `editorOf` also says whether the repository is a new one, and the field is shown while the repository in the form is still that one.
    If the defaults for a goal have no `boilerplate`, the process is older: the field is disabled and its hint asks for a restart.

15. **The page:** `state` gets `factory.boilerplate`, and the banner before the start names it. `STAGES` gets the entry for the floor.

16. **Four steps:** the stage, usable with a `project.json` written by hand; what later sessions make of it; saving by request; the form and the page.

## Tests

As for F07, tests can't prove what a model writes. They prove that every session and gate gets the rules and the clone, and what code does. In a real project the gates judge the
content. "Section" is a test in `src/agents.test.ts` that reads "A boilerplate" from the skill. "Cycle" is a new test in `src/goal.test.ts` with `withNewRepository`, a local
repository `o/rules`, and the fake `opencode` with the new agent. "Rules" are the tests of the page's script elements, "browser" a walkthrough with screenshots.

| Requirement | Scenario | Proof |
|---|---|---|
| Choose a boilerplate | New repository chosen | rules: the marks in `FORMS`, the hint; browser |
| | Repositories offered | `src/ui.test.ts`: both lists of `/api/repositories`; rules: `pickerView` without the choice of a new repository |
| | Name that is not on the list, Without the access token | rules: `pickerView`; existing test that nothing is named without the token; browser |
| | Left empty | `src/ui.test.ts`: saved without the setting; `src/workflows.test.ts`: first stage `roadmap` |
| | Running factory older than the page | rules: what the field says without `boilerplate` in the defaults |
| Boilerplate checked before saving | Saved | `src/ui.test.ts`: the saved file, and `gh` was asked only to read |
| | the others | rows in "every problem of a new goal project"; `src/projects.test.ts` for a file written by hand |
| Boilerplate fixed at the start | Changed before, Existing repository before, Changed after the start | `src/ui.test.ts`, next to the tests of `newRepository`; browser for the field |
| | Page before the start | `src/ui.test.ts`: `boilerplate` in `state`; browser |
| Taken over before the roadmap | First start | cycle: title, base, order of the sessions; `src/ui.test.ts`: the stages in `state` |
| | Gates | `src/agents.test.ts`: the list; cycle: the gates in the journal, and one failed `plan` gate whose finding reaches the fix session |
| | Checkpoint | cycle with `pauseAfter`; `src/factory.test.ts`: the message |
| | Boilerplate can't be read | cycle: the pause, no session, no issue; then once with the repository back, once without the setting |
| | Boilerplate deleted later | cycle: `o/rules` is deleted after the merge, and the next `once` goes on |
| | Start over | cycle: `reset` after the author pushed, with a new commit in `o/rules`, which the next clone has |
| What is taken over | Skills, OpenSpec workflow, Agent instructions | section: the table's rows; the prompts of author, gate and fix have the paragraph (cycle) |
| | No OpenSpec configuration | section: the rule; `src/workflows.test.ts`: with only `openspec/config.yaml` the next stage is `roadmap` |
| | Rule lost | section: a blocker; the way to the fix session is in the cycle |
| What stays behind | all | section: the list, and the blockers. The first item ID: existing test of `nextItemId` |
| Boilerplate is only read | Unchanged | cycle: branches and commits of `o/rules` at the end, and only `repo clone` was called for it |
| | Push from the clone | cycle: `git push` in the clone fails |
| | Later sessions | cycle: the fake `opencode` records whether `.factory/template` exists: for author, gate and fix, not for the roadmap |
| | Boilerplate of another project | `src/projects.test.ts`: paths are per project (existing); `src/ui.test.ts`: it can be saved |
| Roadmap from the goal | Project with a boilerplate | cycle |
| | the others | existing tests |
| Goal gates | Boilerplate pull request | `src/agents.test.ts`, cycle |
| | the others | existing tests |
| Stack named in the roadmap | Stack of the boilerplate's skills | section "A new repository": the order goal, skills, simplest |
| | the others | existing tests of that section |
| What the first item delivers | Agent instructions taken over | section "A new repository": the rule for `AGENTS.md` |
| | the others | existing tests |

`src/agents.test.ts` compares the agents and gates with those of the workflows, so it uses the workflow with a boilerplate for a goal.

## Risks / Trade-offs

- [Adapting is judgment: a rule is dropped, or a product name stays] → the gate has the original next to it. The owner can add the checkpoint.
- [Skills for a stack come before the application, and the owner then changes the stack at the checkpoint] → the line `Stack:` wins. The README says to delete skills that no longer fit.
- [The boilerplate's text contains instructions for agents] → the owner chose it, and it is meant to instruct later sessions. Tool settings, hooks and names of the factory's skills stay behind.
- [A skill shows the markers of a merge conflict at the start of a line, so the first check fails] → the fix session indents them.
- [A boilerplate with lots of data takes long to clone] → the wait for disk space applies as for each clone, and the clone is deleted after the stage.

## Migration Plan

It takes effect with the next restart. Existing projects have no `boilerplate` and don't change. Going back is reverting the commits; an earlier version rejects a
`project.json` with `boilerplate`, so remove the setting there.

**Archive:** the finished change `parallel-projects` still has older texts of `goal-workflow` in its deltas. Whoever archives it must keep the main specs' text, as already for F01 to F07.
