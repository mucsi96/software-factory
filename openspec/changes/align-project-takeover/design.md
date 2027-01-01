# Design

See proposal.md for the motivation. "Source" below is a rewrite's template or a goal's boilerplate.

## Context

- **Goal:** the section "A boilerplate" of the skill `goal-delivery` has the takeover rules for any stack, for author, fix and gates. `goal-delivery` is not for rewrite sessions.
- **Rewrite:** the skill `target-scaffold` is a table of one template's files. `openspec/config.yaml` comes from `templates/openspec-config.yaml`, which `installFactoryFiles` fills in on every cycle. The agents `factory-design`,
  `factory-implement`, `factory-fix`, the gates, `clean-room` and `feature-design` name that template's skills, folders and commands.
- **What goal sessions are told** (`sessionRules`, `gateRules`) says that the factory's branch, titles and merging win over the repository's lifecycle. Rewrite sessions hear only the branch rule, because their configuration was already adapted.
- `gates/deploy-guard.sh` searches each workflow file as a whole. `gates/test-guard.sh` knows only `test client server extension` unless it runs with `--report-deleted`.
- A rewrite's template is brought up to date on every cycle and stays for good; a boilerplate is cloned once, without a remote, and removed after the merge.
- A running factory reads `.opencode/` and `gates/` afresh, `templates/` every cycle, but `src/` and `factory.json` only at its start. One rewrite is in progress ("the running rewrite" below).
- `gates/leak-terms.txt` has general wording and the names of one old stack. `leak-guard.sh` takes its hints from `*.java` in `server/` and `*.ts` in `client/src/`. `backlog-inventory` names the same folders.
- Real projects are named in skills, README, `docs/cutover.md`, screenshots, tests and main specs.

## Goals / Non-Goals

**Goals:** one text for each rule; adding a source on another stack needs no change in the factory; no change for projects past their takeover.

**Non-Goals:** redoing the scaffold of the running rewrite; updating a project when its source changes; changing the firewall, the clean-room rules or the stages; a boilerplate for a goal in an existing repository; rewriting archived changes and finished
roadmaps; the optional `scripts/pod_down.sh`, which the factory runs only if a repository has it; the denied deploy tools in `opencode.jsonc`, which are a safety net and no assumption.

## Decisions

1. **One skill, `project-foundation`,** for everything a project that the factory starts stands on. It takes the section "A boilerplate" as it is, and these parts:
   - *What a repository needs*: the list "The first step" from `goal-delivery` (application, test, pipeline, `AGENTS.md`, `README.md`, OpenSpec context, `.gitignore`). `goal-delivery` refers to it for the item `application`, so an application without a source meets the same list.
   - *In a rewrite*: only what differs. Name, title and summary come from `product` in `.factory/factory.json` instead of the goal. The application always comes along, because there is no goal that could name another stack. `LICENSE` is there and stays.
     The roadmap is the backlog. No wording of the old application: a source's rule that contains such a term is reworded, not dropped.

   Goal and rewrite agents that take over, set up, fix or gate this load it. *Alternative:* rewrites load `goal-delivery`; it says much that is wrong for them, such as reading every branch.

2. **`goal-delivery` keeps the headings** "A boilerplate" and "Its application", each with a reference to the new skill. A factory that still runs the old `src/` names these sections in its prompts.

3. **The source's OpenSpec configuration is taken over as it is**, without the factory's additions. What was added in `templates/openspec-config.yaml` goes where the rewrite's sessions already look:

   | Added there | Goes to |
   |---|---|
   | Work branch, who merges, stop after one pull request | `sessionRules` and `gateRules` |
   | Requirements and plan in separate pull requests | the same, and `requirements-extraction` and `feature-design` (there already) |
   | Specs with business logic only, external interfaces, the backlog item in the proposal | `requirements-extraction` |
   | Decisions, scenario coverage, open questions, checkboxes that name their scenarios | `feature-design` (there already) |
   | Test-first, both screenshot sizes, `.factory/out/screenshots/` | `factory-implement` |
   | Mark the backlog item at the archive | `factory-archive` (there already) |
   | `DEPLOY_ENABLED` | `AGENTS.md`, as the takeover rules ask |

   So the repository has the owner's normal workflow when the rewrite is done. *Alternative:* an overlay that the scaffold writes into the configuration. It would name a temporary branch there, and every source's lifecycle would have to be merged with it by a model.

4. **`sessionRules` and `gateRules` get the goal's paragraph for rewrites too,** from one function, plus one sentence on the two planning pull requests. For the running rewrite it repeats what its configuration says.

5. **Agents name no skill of a source.** They say "the project skills in the repository that concern the changed files" and "the commands in `AGENTS.md`". What is about the factory stays: quick checks in full, only the affected slow tests, no whole slow suite.
   Skills that bind every rewrite (`clean-room`, `feature-design`) lose their examples from one stack where these read as rules.

6. **Gates of `scaffold`:** `ci`, `openspec-validate`, `deploy-guard`, `leak-guard`, `plan`, `acceptance`, `comments`, like `boilerplate` with `leak-guard` added. `factory-plan-gate` and `factory-acceptance-gate` get the paragraph for this pull
   request that the goal's have. `review` goes, because comparison and run cover it; its agent keeps a sentence that refers to the new skill, for a running factory with the old list and for a project's own list.

7. **`deploy-guard` looks at each job,** in `awk`, without a new dependency. Comments are removed first. A job is the block under a key one level below `jobs:`, a step an entry of its `steps:`.
   - It fails for a job with a deploying or publishing line, unless the job's `if`, or the `if` of every such step, has `vars.DEPLOY_ENABLED == 'true'` and no `||` outside brackets.
   - New patterns: `docker push`, `podman push`, `push: true`, `npm|pnpm|yarn|cargo publish`, `twine upload`, `gh release create|upload`, `action-gh-release`. A dynamic `push:` value counts as publishing. Not a login alone.
   - What it can't read (a job in one line, `jobs:` missing) fails, as everything a gate can't verify.
   - The `plan` gate still checks every job itself, for commands the script doesn't know.

   The pipeline of the running rewrite passes: its `publish-server`, `publish-client` and `deploy` have the condition on the job. *Alternative:* a YAML parser means a runtime dependency for a script that has none.

8. **Gates for created repositories:** `factory.json` gets `gates.newRepository` with the kinds that differ: `step` with `deploy-guard` after `ci`. `loadProject` puts it over `gates.goal` if the project has `newRepository`, and the project's own lists over that. Dashboard and gates read
   `config.gates` as before. *Alternative:* a list entry that is skipped at run time would show a gate that doesn't run.

9. **`test-guard` checks every layout in both modes.** The modes then differ only in whether a deleted test fails (rewrite) or is reported (goal).

10. **One clone for both sources.** `prepareTemplate` gets an optional branch: clone, switch to it, then remove the remote. A remote that is still there means that this was interrupted, and it is repeated. `prepareBoilerplate` becomes the
    function for both stages: clone while the takeover isn't on the work branch, remove afterwards, pause with the reason if it fails. `prepareWorkspace` and `hasClones` no longer know a template.
    The advice to remove `boilerplate` from `project.json` is only for goals.

11. **The stage keeps its name `scaffold`**, its branch and its title. They are in journals, checkpoints and the reset's branch pattern.

12. **`leakTerms` is a setting in `project.json`,** a list of Perl expressions, one per entry, for rewrites only. The factory writes it to `.factory/leak-terms.txt` in the clone on every cycle; `leak-guard.sh` reads that file in addition to its own list, so
    the gate and a session's own check see the same. Validation asks for a list of texts of one line. Whether an expression works only Perl can say: the script compiles each and fails with its text. It is a key of its own and not part of `legacy`, which the form
    writes anew. *Alternatives:* a field in the form, for a setting few will write; finding the names automatically, which can't tell a stack's words from the domain's.

13. **Hints come from any language:** declarations of types (`class`, `interface`, `enum`, `record`, `struct`, `trait`, `protocol`, `type`) with at least two words, and constants with an underscore in files that declare an enum, in all text files that git tracks in the old
    application. They stay hints, at most 40.

14. **Skills describe what to look for, not where.** `backlog-inventory` and `requirements-extraction` ask for tests, screens, interfaces, jobs and other deliverables, wherever the repository has them. Examples come from invented domains. An example may name a
    technology, if it is clearly one and the rule holds without it.

15. **Invented names, the same everywhere:** `film-club` and `film-search` for goals, `recipe-box` for a rewrite, `team/rules` for a source, and the login `o`. Main specs are changed directly for this, not by deltas: no requirement changes, and 40 copied requirements
    would hide the real ones. The context in `openspec/config.yaml` gets the rule that the factory names no real project, so that later changes keep it.

16. **Screenshots are taken again** from a dashboard in a temporary directory with invented projects, at the sizes of the present ones.

## Tests

Tests can't prove what a model writes. As before they prove that sessions and gates get the rules, and what code does; in a real project the gates judge the content. "Skill" is a test in `src/agents.test.ts` that reads a part of `project-foundation`.

| Requirement | Scenarios | Proof |
|---|---|---|
| Template taken over like a boilerplate | Same source; Another stack; Without an application | skill: the part for rewrites has only the differences of decision 1; `factory-scaffold` and `factory-goal-boilerplate` load the same skill; no agent or skill names `server-stack` or `client/` |
| | Rule lost | skill: blocker; `factory-plan-gate` refers to it for the scaffold |
| OpenSpec workflow of the template | all | skill: the table's row and the blocker for factory text; `src/factory.test.ts`: no `.factory/templates/` in a rewrite's clone |
| Factory's process in a rewrite | Lifecycle; Gates know | `src/workflows.test.ts`: `sessionRules` and `gateRules` of a rewrite |
| | From an earlier version | `src/projects.test.ts`, existing cycle with a merged scaffold: no session, no commit on the work branch |
| Skills and commands the repository has | Skill added; Other commands | `src/agents.test.ts`: agents refer to the repository's skills and `AGENTS.md` |
| | both layouts | `src/gates.test.ts`: `test-guard` without an option |
| Gates of the scaffold | Order | `src/agents.test.ts`: the list |
| | Doesn't start; Not tested | skill: what the gates check; both agents refer to it |
| Template is only read | all | `src/goal.test.ts`, its boilerplate cycle repeated for a rewrite with a branch: no remote, same commit after a new one in the source, removed after the merge, pause with the reason; `src/factory.test.ts`: reset |
| Old application on any stack | Another layout | `src/agents.test.ts`: `backlog-inventory` names no folder or language as a rule |
| | Names shared with the old code | `src/factory.test.ts`, the test of `leak-guard`: an old application in Python |
| Names of the old stack per project | Own terms; Another project; General wording; Unusable term | the same test, with and without `.factory/leak-terms.txt`; `src/projects.test.ts`: validation; `src/factory.test.ts`: the file is written, and the checkpoint's message |
| | Kept when edited | `src/ui.test.ts`: edit of a project with the setting |
| Every deploying job is switched off | all | `src/gates.test.ts`: one workflow per scenario |
| Where deployment is checked | Step; Existing repository; Own list | `src/projects.test.ts`: `config.gates` of the three projects |
| | Switched on too early | `src/gates.test.ts`, existing |
| Design system of the boilerplate | both | skill: the table's row |

## Risks / Trade-offs

- [The source's lifecycle and the factory's process contradict each other in one session] → goal projects have worked this way since F08, with the same paragraph. Rules and gates both say what wins.
- [A source whose own OpenSpec schema has no `design.md` or `tasks.md` stalls a rewrite, whose stages look for them] → the same limit as for goals. The comparison gate reports such a schema as a blocker.
- [`deploy-guard` fails a harmless job] → the finding names the job and the line; the fix is a condition, or a list of gates in `project.json`.
- [The wider `test-guard` stops a step of the running rewrite] → it already covers the folders that project has; only tests elsewhere are new.
- [A rule is lost while the text moves between skills] → the existing tests of the section move along with it and must pass with the same expressions.
- [The running rewrite loses the check for its old stack's names] → 4.1 is merged only after they are in its `project.json`; the pull request has the list to copy.
- [A factory from before doesn't know `leakTerms` and refuses the project] → add the setting only after the restart.
- [A new rewrite starts without such names] → general wording, hints and the review gate still work, and the checkpoint says what can be added.
- [A new repository that the owner already deploys gets further items] → the steps stop with what to do. The README says so.

## Migration Plan

Each step leaves a running factory working. Step 3.1 stops reading `templates/openspec-config.yaml`, but a factory started before still reads it on every cycle of a rewrite, so 4.1 deletes it only after the factory was restarted. The order is: merge groups 1 to 3, restart, copy the old stack's names into the `project.json` of the running rewrite, merge 4.1. The template's clone of
the running rewrite is removed at the restart, because its scaffold is merged. Going back is reverting the commits.

The finished change `parallel-projects` isn't archived and has older texts of `goal-workflow`. This change has no delta there, but 5.2 changes names in the main specs: archive `parallel-projects` before it, or keep the main specs' text then.
