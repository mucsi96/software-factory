# Proposal

Roadmap item **F04 `project-configuration` (extend)** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

The form for a new project asks for an ID, which the owner has to invent in a format of its own. The goal's second point is
"I want the ID to be AI generated". What the owner types anyway says enough to find a good one.

## What Changes

- The field "ID" is gone from the form for a new project, for both workflows. When the project is added, the project's
  planning model proposes a short ID from the goal, or from the product's name, title and summary for a rewrite.
- The factory uses the answer only if it is a valid ID, and appends a number if it is taken: by another project or, for a
  goal, by a `factory/…` branch or a roadmap in the repository.
- The form shows that it is working, then opens the new project's page. If there is no usable ID, nothing is saved, the
  reason is shown and everything typed stays.
- **BREAKING** A request to add a project that sets `id` is rejected.
- A new goal project no longer continues an existing branch `factory/<id>`, because its ID is never one of those.
- The ID's session starts at once, whatever the limit on parallel sessions, the quota pause and the disk space say. Its
  cost counts for the new project.

Unchanged: IDs of existing projects, that an ID can't be edited, and the check of everything else before saving.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `project-configuration`: new requirements for the generated ID. "Project definition", "Validation before saving" and
  "Work branch apart from the repository's own branches" no longer have an owner who types it.
- `parallel-execution`: the limit on parallel sessions, the shared quota and the free disk space get the ID's session as
  an exception.

## Impact

- New: the agent `.opencode/agents/factory-project-id.md` and `src/naming.ts`.
- `src/editor.ts` (adding becomes asynchronous), `src/ui.ts`, `src/github.ts` (the files of a directory), `src/sh.ts` (a
  command with a time limit that doesn't block), `ui/index.html`, `README.md`.
- Tests in `src/ui.test.ts` and `src/agents.test.ts`.
- The format of `project.json` stays. No new dependency and no API key: it uses `opencode`, like every session.
