# project-workspaces Specification

## Purpose

Keeps every project in clones and files the factory creates and owns, so projects don't disturb each
other or the owner's own clones of the same repositories.

## Requirements

### Requirement: Self-created clones
The factory SHALL clone every repository a project needs from GitHub into that project's own directory below the factory's work directory. It SHALL NOT read, modify, link to or require any other clone on the machine.

#### Scenario: Owner has a clone with uncommitted work
- **WHEN** the owner has `~/film-tracker` checked out on a branch with uncommitted changes and starts a project for `mucsi96/film-tracker`
- **THEN** the factory works in its own new clone
- **AND** the branch, files, stashes and local branches of `~/film-tracker` are unchanged

#### Scenario: Clone deleted
- **WHEN** a paused project's clone has been deleted and the project is resumed
- **THEN** the factory clones the repository again and continues from the state on GitHub

### Requirement: Distinct checkout names
Every project's target clone SHALL have a directory name that is unique on the factory and starts with `factory-`, so test environments named after the checkout directory differ between projects and from the owner's clones.

#### Scenario: Test pods side by side
- **WHEN** the owner's clone `film-tracker` and project `film-search` both run the test pod of `mucsi96/film-tracker`, whose name ends with the checkout directory's name
- **THEN** the pods have different names and stopping one leaves the other running

### Requirement: Separate project data
Each project SHALL have its own state, journal, checkpoints, cost ledger, running time and session logs.

#### Scenario: Reset one project
- **WHEN** the owner starts one project over
- **THEN** its cost and history start at zero
- **AND** the data, clones and branches of every other project are unchanged

### Requirement: Sessions stay in their project
Agent sessions SHALL be denied access to the directories of other projects. The information firewall SHALL apply to every session of a rewrite project and to no session of a goal project.

#### Scenario: Goal project reads its default branch
- **WHEN** a goal project and a rewrite project run side by side
- **THEN** the goal project's agents can read `origin/main` of their repository
- **AND** the rewrite project's legacy-blind agents still can't read the legacy application, in their own directory or another project's

### Requirement: Import of the existing installation
On its first start, the new version SHALL import the rewrite in progress as a project, keeping its state, checkpoints, history, costs, logs, clones and private inventory map. The import SHALL be repeatable: if it is interrupted, the next start completes it.

#### Scenario: Continue where it was
- **WHEN** the old version was stopped while a step pull request was at its gates and the new version starts
- **THEN** the project `learn-language` continues with that pull request
- **AND** its total cost, running time and finished backlog items are the same as before

#### Scenario: Interrupted import
- **WHEN** the import stops after moving some of the files and the factory is started again
- **THEN** the remaining files are moved and nothing is lost or duplicated

#### Scenario: Old version still running
- **WHEN** the new version is started while the old one runs
- **THEN** it refuses to start, names the running process and moves nothing
