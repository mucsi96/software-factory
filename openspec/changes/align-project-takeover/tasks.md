# Tasks

Checks: `npm run typecheck`, `npm test` and `shellcheck --severity=warning gates/*.sh`. A factory may be running in this checkout: never touch `work/` or start `run` there. It reads `.opencode/`, `gates/` and
`templates/` without a restart, so each step must also work with the `src/` and `factory.json` from before it. Never create or change a repository on GitHub: use the fake `gh` of the tests.

## 1. Nothing deploys from a repository the factory set up

- [x] 1.1 Let `gates/deploy-guard.sh` check every job and know publishing commands (design 7), and say so in the README. Verify with a test in `src/gates.test.ts` for each scenario of "Every deploying job is switched off", and by running the job check on a copy of the running rewrite's pipeline (read with `gh api`, not committed), which must pass.
- [x] 1.2 Guard the steps of goals in created repositories (design 8): `gates.newRepository` in `factory.json`, `loadProject` in `src/projects.ts`, and in the README the gates of a new repository and what happens when `DEPLOY_ENABLED` is set early. Verify with tests in `src/projects.test.ts` for a created repository, an existing one and an own list, and with the changed list in `src/agents.test.ts`.

## 2. One set of rules

- [x] 2.1 Move the takeover rules from `goal-delivery` to the new skill `project-foundation` (design 1 and 2, without the part for rewrites), with the list of what a repository needs and the row for the design system. `goal-delivery` keeps its headings with references; the goal agents that take over, plan, implement, fix and gate load the new skill when it applies; its name joins the factory's own skills that stay behind. Verify that the existing section tests in `src/agents.test.ts` pass on the new place with the same expressions, and with new ones for the references and the design system.
- [x] 2.2 Let the rewrite's agents and skills use the skills and commands the repository has (design 5): `factory-design`, `factory-implement`, `factory-fix`, the plan, review and acceptance gates, `clean-room` and `feature-design`. Verify with a test in `src/agents.test.ts` that none of them names a project skill, folder or test command and that each refers to the repository's skills or `AGENTS.md`.
- [x] 2.3 Tell rewrite sessions and gates that the factory's process wins over the repository's lifecycle (design 3 and 4): one paragraph for both workflows in `src/workflows.ts`, and the rules of `templates/openspec-config.yaml` that are only there in `requirements-extraction` and `factory-implement`. Verify with tests in `src/workflows.test.ts` for both workflows, and list in the pull request where each rule of that file is now.
- [x] 2.4 Let `gates/test-guard.sh` check every layout in both modes (design 9). Verify with the two layout scenarios in `src/gates.test.ts`; a deleted test still fails without `--report-deleted` and is only reported with it.

## 3. A rewrite starts like a new project

- [x] 3.1 Take over the template by `project-foundation`, with its OpenSpec configuration (design 1, 3, 6, 11): the part for rewrites, `factory-scaffold`, `factory-fix`, the paragraphs in the plan and acceptance gates, the reference in the review gate, the prompt of the stage, the gates in `factory.json`, the checkpoint's message and the hint of the field "Template repository". Delete `target-scaffold` and its deny rules. `installFactoryFiles` stops copying `templates/`, but the file stays until 4.1. Update the README, which describes the workflow by one template. Verify with the tests of design.md's table for "Template taken over like a boilerplate", "OpenSpec workflow of the template" and "Gates of the scaffold".
- [x] 3.2 Clone the template like a boilerplate, and only until it is taken over (design 10), in `src/git.ts` and `src/factory.ts`, with the README. Verify with the cycle tests for "Template is only read" and with the existing ones for boilerplates unchanged.
- [x] 3.3 Read and keep out an old application on any stack (design 12 to 14): the setting `leakTerms` in `src/projects.ts` and `src/config.ts`, its file in the clone, `gates/leak-guard.sh` with both lists and hints from any language, the checkpoint's message, `backlog-inventory` and `requirements-extraction`, and the README. `gates/leak-terms.txt` stays as it is until 4.1. Verify with the tests of design.md's table for "Old application on any stack" and "Names of the old stack per project".

## 4. Clean up after a restart

- [x] 4.1 Delete `templates/openspec-config.yaml`, and the names of an old stack from `gates/leak-terms.txt`. Merge it only after the factory was restarted with group 3 and these names are in the `project.json` of the running rewrite: the pull request says so at the top, with the JSON to copy. Verify that `git grep -n "openspec-config\|target-scaffold" -- ':!openspec/changes'` finds nothing, that the test of `leak-guard` passes with general wording only, and that all checks pass.

## 5. The factory names no real project

- [ ] 5.1 Make the docs generic (design 15 and 16): the README's introduction, examples, history and the section on reusing it; `docs/cutover.md` without the systems and flows of one product; new screenshots in `docs/images/` with invented projects; and the rule in the context of `openspec/config.yaml`. Verify by reading the docs for a name, a stack or a feature of a real project, and by looking at each screenshot.
- [ ] 5.2 Use the invented names in `src/*.test.ts` and `openspec/specs/` (design 15). Verify that all checks and `openspec validate --specs --strict` pass, that the diff changes only names and what follows from them (such as the order in a list), and that a search for the former names with `git grep -i` finds nothing outside `openspec/changes/`, `openspec/roadmaps/` and, for the owner's login, `LICENSE` and the address of this repository. The pull request lists the search.
