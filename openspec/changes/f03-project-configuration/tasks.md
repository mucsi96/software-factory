# Tasks

Checks: `npm run typecheck` and `npm test`. A factory may be running in this checkout: never touch `work/` or start
`run` there. Look at the page with a dashboard in a temporary directory with a fake `gh`, as the tests have it.

## 1. The factory chooses the work branch

- [ ] 1.1 Take the work branch out of the forms and let the factory choose it (design 1-10). In `src/editor.ts`: remove `target.branch` from the form's values and the fixed fields, and the confirmation; choose `factory/<id>` or `rewrite` for a new project and after a change of the repository before the start, and keep the stored branch otherwise; report a default branch at `target.repo` and the old application's branch at `legacy.ref`. In `ui/index.html`: remove the field from both forms, the confirmation, and the code and style that only the confirmation uses. In the README: say in "Several projects" and "Goal projects" which branch each workflow uses and that an existing one is continued, remove how to choose another one or the default branch, say that existing projects keep theirs, and correct what **Edit project…** can change. Verify with the tests of design.md's table for every scenario, with `git grep -n "confirmDefaultBranch\|confirm-branch" -- src ui README.md` finding only the tests of rejected requests, and with screenshots at 1400x900 and 390x844 of the forms for adding (both workflows, also after switching between them) and editing, of the rejection at the Repository field, and of the page of a project that hasn't been started.
