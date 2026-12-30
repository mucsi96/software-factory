# Tasks

Checks for every step: `npm run typecheck`, `npm test`, and
`shellcheck --severity=warning gates/*.sh` when a gate changes. A factory may be running in this
checkout: never touch `work/` or start `run` there; tests use temporary directories.

## 1. The rewrite as a project with its own workspace

- [x] 1.1 Add the project model: `project.json` merged over the `factory.json` defaults, `Config` as a union on `workflow`, ID, repository and ref validation, and paths below `work/projects/<id>/` with the clone in `factory-<id>/`. Verify with unit tests for merging, each rejected field and the paths. (ships with 1.2)
- [x] 1.2 Import the existing installation on the first start: refuse while the old process lives, stop the test pod, write `project.json`, move the files, delete `work/opencode.jsonc`. Load the project from its new place and update the README's paths, upgrade and rollback. Verify with tests on a temporary `work/`: complete, interrupted at every move, repeated, old process alive, missing rewrite fields.
- [x] 1.3 Generate each project's `opencode.jsonc` (firewall for rewrites, denies for other projects). Verify with tests for one rewrite, one goal and two projects together.
- [x] 1.4 Make cloning asynchronous and re-clone a missing clone. Verify with a test against a local bare repository that a deleted clone comes back and that another clone of the same repository is unchanged.

## 2. Dashboard and commands for several projects

- [x] 2.1 Serve `/api/projects` and `/api/projects/<id>/…` instead of the single-project endpoints, and make the page use them with an address per project and the "restart the factory" message on 404. Verify with HTTP tests for two projects, an unknown ID and an unknown log file, and by opening the page against an old process.
- [x] 2.2 Add the overview: a card per project, those needing the owner first, totals, tab title, notifications naming the project, and the empty state. Verify the ordering and summaries with tests, and the page with screenshots at desktop and phone size using fixture data.
- [x] 2.3 Add `--project <id>` to the commands, the refusal with a list of IDs, and `status` and `costs` over all projects. Update the README's command table. Verify with tests for zero, one and two projects.

## 3. Projects in parallel

- [x] 3.1 Add the session limit (`maxParallelSessions`): first in, first out, released on failure, timeout and retry waits, journaled, shown as waiting on the floor and left out of the bottlenecks. Verify with tests for order, release after an error, and replaying the journal.
- [x] 3.2 Share the quota: pause on the newest reading of any project, and charge rises once through `work/quota.json`. Verify with tests for overlapping sessions, a window reset during a session, and a long gap.
- [x] 3.3 Wait while free disk space is below `minFreeDiskGb`, before cloning and before sessions, and show the reason. Verify with a test that injects the free space.
- [x] 3.4 Run one loop per started project under a supervisor that doesn't exit when projects complete, with project IDs in the console output and running time per project and in total. Document parallel projects in the README. Verify with tests using fake cycles: one blocks, one throws, one completes, the others continue; a restart keeps a paused project paused.

## 4. Configure projects on the dashboard

- [x] 4.1 Add the access token: generate, print, check on configuration and reset requests, and ask for it once in the page. Verify with HTTP tests that requests without it or with a wrong one change nothing, and that it never appears in a response or the journal.
- [x] 4.2 Add creating and editing projects: API with GitHub checks (exists, push access, branches), one project per repository, fixed fields after the start, and the form for the rewrite workflow (goal projects are refused until 5.7). New projects start paused. Verify with HTTP tests using a fake `gh`, and with screenshots of the form with errors at both sizes.
- [x] 4.3 Add removing a project: typed ID, refusal while a session runs, history archived, clones deleted, GitHub untouched. Verify with tests on a temporary `work/`. Document adding, editing and removing projects in the README.

## 5. Goal workflow

- [x] 5.1 Move the stages into `src/workflows.ts` and let `cycle`, `readProgress`, `pipelineOf` and the floor use them, without changing the rewrite. Verify that the existing tests pass unchanged and that new tests cover the next stage for every rewrite state.
- [x] 5.2 Extend `test-guard.sh` with the option that reports deleted tests and checks the whole diff. Verify with tests of both modes on a temporary repository; the default mode's results stay the same.
- [x] 5.3 Add the `goal-delivery` skill and the `factory-goal-*` agents with their permissions. Verify with a test that every agent named by a workflow or gate exists, and that gate agents can't edit, push or comment. (ships with 5.4)
- [x] 5.4 Add the goal workflow: work branch from the base branch, roadmap (with OpenSpec setup when missing), plan, steps, archive, its gates, prompts that override the repository's lifecycle, and the default checkpoint after the roadmap. Verify with tests for branch creation, item IDs after an earlier backlog, and the next stage for every goal state.
- [x] 5.5 Open the final pull request when the roadmap is complete, show it, and continue when items are added. Verify with tests that it is opened once, is never gated or merged, and is skipped when there is nothing to merge.
- [x] 5.6 Support starting a goal over, and refuse it when the work branch is the default branch. Verify with tests for the branches and pull requests that are and aren't touched.
- [x] 5.7 Offer the goal workflow in the form, with the confirmation for working on the default branch, and document it in the README, including what a repository needs. Verify with HTTP tests and screenshots at both sizes.

## 6. Finish

- [x] 6.1 After the owner confirms that the factory was restarted and the import worked, remove the rewrite fields from `factory.json` and the rollback notes from the README. Verify that the project still loads and that an unimported `work/` fails with instructions.
- [x] 6.2 Try it end to end with the owner's agreement: a small goal project on a repository the owner names, next to the running rewrite. Verify that both advance at the same time, that the roadmap and one item are merged into the work branch only, and that the owner's clone of that repository is unchanged. Record the result in the pull request.
