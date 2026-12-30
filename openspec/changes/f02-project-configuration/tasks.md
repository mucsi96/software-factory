# Tasks

Checks: `npm run typecheck` and `npm test`. A factory may be running in this checkout: never touch `work/` or start
`run` there. Look at the page with a dashboard in a temporary directory with a fake `gh`, as the tests have it.

## 1. Work at any time

- [ ] 1.1 Remove the working hours everywhere (design 1-6): the `schedule` type, checks and override in `src/config.ts` and `src/projects.ts`, its values in `src/editor.ts`, the wait for the window in `src/supervisor.ts`, the default in `factory.json`, and in `ui/index.html` the two fields, the time input and its style, their names in the list that moves along when the workflow changes, and "schedule" in the menu's text. Leave a `schedule` in an existing `project.json` or `factory.json` out when reading it. Remove it from the README (Setup, **Edit project…**, the list of waits, the table of what can be changed, the file overview). Verify with the tests of design.md's table for every scenario, with `git grep -niE "schedule|windowStart|Works (from|until)" -- src ui README.md factory.json` finding only the code and tests for files of an earlier version, the test of rejected requests, and unrelated uses of the word, and with screenshots of the forms for adding (both workflows, also after switching between them) and editing at 1400x900 and 390x844.
