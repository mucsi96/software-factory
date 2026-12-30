# Proposal

Roadmap item **F06 `repository-creation` (new)** of `openspec/roadmaps/repository-picker-when-add-project.md`.

## Why

A project needs a repository that already exists, so a new idea starts with creating one by hand on GitHub. The goal's sixth
point is "Allow adding a new project without a repository even being created. The factory would be responsible for creating
it." This item delivers that. The running application (F07) and the boilerplate (F08, F09) build on it.

## What Changes

- For a goal, the first choice in the Repository field is "Create a new repository". It needs no list from GitHub.
- Such a project gets a repository of the factory's GitHub login, named like the project's ID. The generated ID is therefore
  also free as a repository name there. Adding the project creates nothing on GitHub.
- The first start creates the private repository, with one commit on `main`: a README and a check that runs on every pull
  request. Then the project continues like any goal project.
- If that fails, the project shows the reason and tries again by itself. It never makes a second repository, and never
  takes over one that was there before.
- A project's page links its repository, or says that it is created at the start.
- Starting over keeps the repository, and removing the project leaves it on GitHub.

Unchanged: rewrites, which need an existing application, and projects with an existing repository.

## Capabilities

### New Capabilities

- `repository-creation`: choosing a new repository for a goal, its creation at the first start, and what becomes of it.

### Modified Capabilities

- `repository-picker`: for a goal, the list also has the choice of a new repository, with or without the list from GitHub.
- `project-configuration`: the check that the repository exists doesn't apply to one still to be created, and its name counts
  for a free ID.
- `goal-workflow`: the first commit of a repository the factory creates is on the base branch.

## Impact

- New: `src/repository.ts`, which creates the repository.
- `src/config.ts` and `src/projects.ts` (setting `newRepository` of a goal), `src/state.ts` and `src/reset.ts` (what was created
  already), `src/factory.ts` (before the clone), `src/github.ts`, `src/editor.ts`, `src/ui.ts`, `ui/index.html`, `README.md`.
- Tests in `src/goal.test.ts`, `src/projects.test.ts` and `src/ui.test.ts`.
- `gh` must be allowed to create repositories and push workflows (scopes `repo` and `workflow`). No new dependency.
