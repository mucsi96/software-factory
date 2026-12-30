# Spec Delta

## ADDED Requirements

### Requirement: Work branch chosen by the factory
The factory SHALL choose the work branch of a new project: `factory/<id>` for a goal, `rewrite` for a rewrite. The forms for adding and editing SHALL NOT offer it, and a request that sets it SHALL be rejected with the field and the reason. The project's page SHALL show the branch, also before the start.

#### Scenario: New rewrite
- **WHEN** the owner adds the rewrite `old-app` for `o/old-app`, whose default branch is `main`
- **THEN** its work branch is `rewrite`
- **AND** its page shows `rewrite` next to `o/old-app` before it is started

#### Scenario: New goal project
- **WHEN** the owner adds the goal project `film-search` for `o/film-tracker` with base branch `develop`
- **THEN** its work branch is `factory/film-search` and its base branch is `develop`

#### Scenario: Forms without a work branch
- **WHEN** the owner opens the form for a new project or for an existing one, with workflow `rewrite` or `goal`
- **THEN** it has no field "Work branch" and no confirmation for working on the default branch
- **AND** a goal still has "Base branch", and a rewrite "Branch of the old application" and "Template branch"

#### Scenario: Request with a work branch
- **WHEN** a request to add a goal project for `o/trunk`, whose default branch is `trunk`, sets `target.branch` to `trunk` and `confirmDefaultBranch` to `trunk`
- **THEN** it is rejected, saying for both fields that they can't be set
- **AND** no project is created

### Requirement: Work branch apart from the repository's own branches
A new project SHALL be rejected at the Repository field when the work branch chosen for it is the repository's default branch. A rewrite SHALL be rejected at the field for the branch of the old application when that is the project's work branch in the same repository. Each reason SHALL name the branch.

#### Scenario: Rewrite of a repository with `rewrite` as its default branch
- **WHEN** the owner adds a rewrite for `o/rewritten`, whose default branch is `rewrite`, and leaves the branch of the old application empty
- **THEN** it is rejected only at the Repository field, with the reason that `rewrite` is the default branch of `o/rewritten` and the factory would work on it
- **AND** what was typed is kept and no project is created

#### Scenario: Goal in a repository with the work branch as its default branch
- **WHEN** the owner adds the goal project `film-search` for a repository whose default branch is `factory/film-search`
- **THEN** it is rejected at the Repository field with the reason, and no confirmation is offered

#### Scenario: Old application on the work branch
- **WHEN** the owner adds a rewrite for `o/old-app`, which has the branches `main` (default) and `rewrite`, and enters `rewrite` as the branch of the old application
- **THEN** it is rejected at that field, with the reason that the new application is built on `rewrite`

#### Scenario: Old application in another repository
- **WHEN** a request to add a rewrite for `o/film-tracker` names `o/old-app` and its branch `rewrite` as the old application
- **THEN** the project is created with the work branch `rewrite` of `o/film-tracker`

### Requirement: Work branch of an existing project
A project SHALL keep the work branch in its `project.json`, also when it is the repository's default branch, and changing its other settings SHALL NOT ask about it. Only when the owner chooses another repository before the start SHALL the factory choose the work branch again, as for a new project.

#### Scenario: Started project with a branch of its own
- **WHEN** a started goal project works on `next` and the owner changes its goal
- **THEN** the change is saved and the work branch is still `next`

#### Scenario: Waiting project on the default branch
- **WHEN** a goal project that wasn't started yet has the work branch `trunk`, the default branch of `o/trunk`, and the owner changes its goal
- **THEN** the change is saved without a confirmation and the work branch is still `trunk`

#### Scenario: Other repository before the start
- **WHEN** that project has the ID `direct` and the owner changes its repository to `o/film-tracker` and its base branch to `main`
- **THEN** its work branch is `factory/direct`

## MODIFIED Requirements

### Requirement: Project definition
A project SHALL have a unique ID, a GitHub repository (`owner/name`), a workflow (`rewrite` or `goal`) and a work branch. A rewrite project SHALL also have a product name, title and summary, a legacy ref and a template repository. A goal project SHALL also have a goal text and a base branch.

#### Scenario: Goal project with defaults
- **WHEN** the owner adds project `film-search` with workflow `goal`, repository `mucsi96/film-tracker` and a goal text, and leaves the base branch empty
- **THEN** the base branch is the repository's default branch
- **AND** the work branch is `factory/film-search`

#### Scenario: Rewrite project without a template
- **WHEN** the owner submits a rewrite project without a template repository
- **THEN** it is rejected with a message naming the missing field
- **AND** no project is created
