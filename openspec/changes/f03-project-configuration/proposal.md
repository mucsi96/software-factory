# Proposal

Roadmap item **F03 `project-configuration` (extend)** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

The project form asks for a work branch, which the owner doesn't want to set (the goal's third point: "No need the
ability to set a work branch"). The factory already has a good name for it, so the field only makes the form longer.
It is also the only way to a project that merges into the default branch without the owner.

## What Changes

- The field "Work branch" is gone from the forms for adding and editing, for both workflows. A new goal project works
  on `factory/<id>`, a new rewrite on `rewrite`.
- **BREAKING** A new project can't work directly on the repository's default branch anymore. The confirmation for it is
  gone too. Requests that set the work branch or the confirmation are rejected.
- A repository whose default branch has the name of the work branch is rejected with the reason at the Repository
  field. For a rewrite, that is a repository with `rewrite` as its default branch.
- A rewrite that reads the old application from its own work branch is rejected at "Branch of the old application".
- Existing projects keep the work branch in their `project.json`, also when it is the default branch. Starting those
  over stays refused. Only choosing another repository before the start lets the factory choose the branch again.
- The README says which branch is used. The project's page and the overview go on showing it.

Unchanged: the base branch, the branches of the old application and the template, and everything that happens on the
work branch.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `project-configuration`: new requirements say which work branch a project gets and that existing projects keep theirs.
  "Project definition" no longer has an owner who leaves the work branch empty.
- `goal-workflow`: "Working directly on the default branch" is removed.
- `repository-picker`: "Choose with mouse, keyboard or touch" loses its scenario about the confirmation. It is replaced
  by "Choose an entry with mouse, keyboard or touch", which is otherwise the same.

## Impact

- `src/editor.ts`: the values of the form, the choice of the branch and the checks.
- `ui/index.html`: the field, the confirmation, and the code and style only the confirmation has.
- Tests in `src/ui.test.ts`; `README.md`.
- The format of `project.json` stays. No new dependency, and nothing to migrate.
