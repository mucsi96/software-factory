# Proposal

Roadmap item **F02 `project-configuration` (extend)** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

The project form asks for "Works from" and "Works until", which the owner never requested (the goal's fifth point:
"drop works from and work until"). The setting makes the form longer and can keep a started project idle for hours.
Without it, a started project works at any time.

## What Changes

- The fields "Works from" and "Works until" are gone from the forms for adding and editing, for both workflows.
- **BREAKING** The `schedule` setting is gone from `factory.json` and `project.json`. A project no longer waits for
  a time of day.
- A `project.json` that still has `schedule` keeps loading, whatever the setting contains. It has no effect and is
  dropped the next time the project is saved. A `schedule` left in `factory.json` has no effect either.
- The README no longer describes the setting.

Unchanged: pausing, checkpoints, and the waits for quota, disk space, a free session and blocked pull requests. The
other fields of the form are the subject of later items.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `project-configuration`: "Edit a project" no longer names the schedule. New requirements say that a project works at
  any time and what happens to a schedule that is still in a file.

## Impact

- `src/config.ts`, `src/projects.ts`, `src/editor.ts`, `src/supervisor.ts`, `factory.json`: the setting, its checks
  and the wait.
- `ui/index.html`: the two fields, their style, and the menu's description of **Edit project…**.
- Tests in `src/projects.test.ts`, `src/supervisor.test.ts` and `src/ui.test.ts`; `README.md`.
- No new dependency, and nothing to migrate by hand.
