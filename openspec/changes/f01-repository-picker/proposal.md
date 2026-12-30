# Proposal

Roadmap item **F01 `repository-picker`** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

To add a project, the owner has to know and type the exact `owner/name` of its repository; a typo is found
only on saving. The goal's first point asks for a field that shows the recently used repositories on a click
and completes what is typed. The repository in question is nearly always one of the last few worked on, so
adding a project then starts with a click.

## What Changes

- The Repository field of **Add project**, for rewrites and goals, opens a list on a click or on keyboard
  focus, before anything is typed. The repository with the latest push comes first.
- Typing narrows the list by any part of `owner/name`. Mouse, keyboard and touch can choose from it.
- The list has the repositories the factory's GitHub login can push to, without archived ones and those that
  already belong to a project.
- A name that isn't on the list can still be typed, and saving checks the repository as before.
- The dashboard's new request for the list needs the access token, because it names private repositories.
  Until now, everything that is only viewed worked without the token.
- When the list can't be shown (no token, GitHub can't be asked, the running factory is older than the page),
  the field says why and works as the plain text field it is today.

Not in this change: the form for editing a project, the Template repository field, and creating a repository or
naming a boilerplate (F06 and F08 build on this field).

## Capabilities

### New Capabilities

- `repository-picker`: choosing a GitHub repository in a form from a list of those worked on most recently.

### Modified Capabilities

- `project-configuration`: the requirement "Access token for configuration" also covers the list of
  repositories. The requirement is in the finished, not yet archived change `parallel-projects`; see "Migration
  Plan" in design.md for what that means for the archive.

## Impact

- `src/github.ts`: a question for the login's repositories. `src/ui.ts`: `GET /api/repositories`.
- `ui/index.html`: the field, its list and its notices.
- `src/ui.test.ts` (with its fake `gh`) and `README.md`.
- No new dependency, setting, stored data or GitHub permission.
