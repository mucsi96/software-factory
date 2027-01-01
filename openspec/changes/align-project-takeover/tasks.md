# Tasks

Checks: `npm run typecheck`, `npm test` and `shellcheck --severity=warning gates/*.sh`. A factory may be running in this checkout: never touch `work/` or start `run` there. It reads `.opencode/`, `gates/` and
`templates/` without a restart, so each step must also work with the `src/` and `factory.json` from before it. Never create or change a repository on GitHub: use the fake `gh` of the tests.

## 1. Nothing deploys from a repository the factory set up

- [ ] 1.1 Let `gates/deploy-guard.sh` check every job and know publishing commands (design 7), and say so in the README. Verify with a test in `src/gates.test.ts` for each scenario of "Every deploying job is switched off", and by running the job check read-only on the pipeline of `mucsi96/learn-language`'s branch `rewrite` (`gh api`), which must pass.
- [ ] 1.2 Guard the steps of goals in created repositories (design 8): `gates.newRepository` in `factory.json`, `loadProject` in `src/projects.ts`, and in the README the gates of a new repository and what happens when `DEPLOY_ENABLED` is set early. Verify with tests in `src/projects.test.ts` for a created repository, an existing one and an own list, and with the changed list in `src/agents.test.ts`.

## 2. One set of rules

- [ ] 2.1 Move the takeover rules from `goal-delivery` to the new skill `project-foundation` (design 1 and 2, without the part for rewrites), with the list of what a repository needs and the row for the design system. `goal-delivery` keeps its headings with references; the goal agents that take over, plan, implement, fix and gate load the new skill when it applies; its name joins the factory's own skills that stay behind. Verify that the existing section tests in `src/agents.test.ts` pass on the new place with the same expressions, and with new ones for the references and the design system.
- [ ] 2.2 Let the rewrite's agents and skills use the skills and commands the repository has (design 5): `factory-design`, `factory-implement`, `factory-fix`, the plan, review and acceptance gates, `clean-room` and `feature-design`. Verify with a test in `src/agents.test.ts` that none of them names a skill, folder or test command of film-tracker and that each refers to the repository's skills or `AGENTS.md`.
- [ ] 2.3 Tell rewrite sessions and gates that the factory's process wins over the repository's lifecycle (design 3 and 4): one paragraph for both workflows in `src/workflows.ts`, and the rules of `templates/openspec-config.yaml` that are only there in `requirements-extraction` and `factory-implement`. Verify with tests in `src/workflows.test.ts` for both workflows, and list in the pull request where each rule of that file is now.
- [ ] 2.4 Let `gates/test-guard.sh` check every layout in both modes (design 9). Verify with the two layout scenarios in `src/gates.test.ts`; a deleted test still fails without `--report-deleted` and is only reported with it.

## 3. A rewrite starts like a new project

- [ ] 3.1 Take over the template by `project-foundation`, with its OpenSpec configuration (design 1, 3, 6, 11): the part for rewrites, `factory-scaffold`, `factory-fix`, the paragraphs in the plan and acceptance gates, the reference in the review gate, the prompt of the stage, the gates in `factory.json`, the checkpoint's message and the hint of the field "Template repository". Delete `target-scaffold` and its deny rules. `installFactoryFiles` stops copying `templates/`, but the file stays until 4.1. Update the README, which calls the workflow film-tracker's. Verify with the tests of design.md's table for "Template taken over like a boilerplate", "OpenSpec workflow of the template" and "Gates of the scaffold".
- [ ] 3.2 Clone the template like a boilerplate, and only until it is taken over (design 10), in `src/git.ts` and `src/factory.ts`, with the README. Verify with the cycle tests for "Template is only read" and with the existing ones for boilerplates unchanged.

## 4. Clean up

- [ ] 4.1 Delete `templates/openspec-config.yaml` and its mentions in the README and in the context of `openspec/config.yaml`. Merge it only after the factory was restarted with 3.1; the pull request says so at the top. Verify that `git grep -n "openspec-config\|target-scaffold" -- ':!openspec/changes'` finds nothing and all checks pass.
