# project-configuration Specification

## Purpose

Defines what a factory project is and lets the owner add, change and remove projects while the
factory runs, without editing files.

## Requirements

### Requirement: Project definition
A project SHALL have a unique ID, a GitHub repository (`owner/name`), a workflow (`rewrite` or `goal`) and a work branch. A rewrite project SHALL also have a product name, title and summary, a legacy ref and a template repository. A goal project SHALL also have a goal text and a base branch.

#### Scenario: Goal project with defaults
- **WHEN** the owner adds project `film-search` with workflow `goal`, repository `mucsi96/film-tracker` and a goal text, and leaves the branches empty
- **THEN** the base branch is the repository's default branch
- **AND** the work branch is `factory/film-search`

#### Scenario: Rewrite project without a template
- **WHEN** the owner submits a rewrite project without a template repository
- **THEN** it is rejected with a message naming the missing field
- **AND** no project is created

### Requirement: Add a project on the dashboard
The dashboard SHALL let the owner add a project with a form that shows only the fields of the chosen workflow. A new project SHALL be created paused, and work SHALL begin only when the owner starts it.

#### Scenario: Add and start
- **WHEN** the owner adds a valid project while the factory is running
- **THEN** it appears on the dashboard as paused, without a restart
- **AND** nothing is cloned and no agent session starts until the owner starts it

### Requirement: Validation before saving
The factory SHALL reject a project whose ID is not lowercase kebab-case or is already used, whose repository doesn't exist or can't be pushed to with the factory's GitHub login, or whose named branches (other than the work branch) don't exist. Every rejection SHALL name the field and the reason.

#### Scenario: Repository without push access
- **WHEN** the owner submits a project for a repository the GitHub login can only read
- **THEN** the form shows that push access to the repository is missing, and keeps what was typed

#### Scenario: Local path instead of a repository
- **WHEN** the owner enters `/home/me/film-tracker` as the repository
- **THEN** it is rejected with the expected format `owner/name`

### Requirement: One project per repository
The factory SHALL allow at most one project per target repository, so pull requests, branches and test environments always belong to exactly one project.

#### Scenario: Repository already used
- **WHEN** a project for `mucsi96/learn-language` exists and the owner adds another one for the same repository
- **THEN** it is rejected with the ID of the existing project

### Requirement: Edit a project
The owner SHALL be able to change a project's descriptive texts, models and checkpoints at any time, effective from its next cycle without a restart. The ID, repository, workflow and branches SHALL be fixed once the project has been started.

#### Scenario: Change the model while running
- **WHEN** the owner changes the implement model of a project while one of its sessions runs
- **THEN** the running session finishes with the old model
- **AND** the next implementation session uses the new one

#### Scenario: Change the repository after the start
- **WHEN** the owner tries to change the repository of a started project
- **THEN** the change is rejected and the project keeps its repository

### Requirement: Shared defaults
Settings a project doesn't set SHALL come from the shared defaults in `factory.json`.

#### Scenario: Project without its own budget
- **WHEN** the defaults allow 3 fix attempts and a project sets no limit
- **THEN** that project blocks after 3 failed fix attempts

### Requirement: Remove a project
The owner SHALL be able to remove a project after typing its ID. Its history, costs and logs SHALL be archived and its clones deleted. Its branches and pull requests on GitHub SHALL be left untouched. Removal SHALL be refused while one of its sessions runs.

#### Scenario: Remove a paused project
- **WHEN** the owner removes the paused project `film-search` and types `film-search`
- **THEN** it disappears from the dashboard, its history is in the archive and its clones are gone
- **AND** its open pull requests stay open

#### Scenario: Remove a working project
- **WHEN** the owner tries to remove a project while its agent session runs
- **THEN** removal is refused with the advice to pause it first

### Requirement: Access token for configuration
Adding, editing, removing and resetting projects over the dashboard, and listing the repositories of the factory's GitHub login, SHALL require an access token that the factory generates and shows only in its terminal. Viewing, pausing and resuming projects SHALL work without it. The token SHALL never appear in dashboard responses or logs.

#### Scenario: Change without a token
- **WHEN** a browser on the LAN submits a new project without the token
- **THEN** the request is refused, nothing is saved, and the dashboard asks for the token

#### Scenario: Token remembered
- **WHEN** the owner has entered the correct token once in a browser
- **THEN** later changes from that browser don't ask again, also after a factory restart

#### Scenario: Repositories without a token
- **WHEN** a browser on the LAN asks for the list of repositories without the token or with a wrong one
- **THEN** the request is refused, the answer names no repository, and GitHub is not asked

### Requirement: Work at any time
A started project SHALL work at any time of day. Neither the forms for adding and editing a project nor the shared defaults SHALL offer working hours, and a request that sets them SHALL be rejected with the field and the reason.

#### Scenario: Form without working hours
- **WHEN** the owner opens the form for a new project or for an existing one, with workflow `rewrite` or `goal`
- **THEN** it has no fields "Works from" and "Works until"
- **AND** its settings are the checkpoints and the models for planning, implementing and the gates

#### Scenario: Request with working hours
- **WHEN** a request to add a project sets `schedule.windowStart` to `22:00` and `schedule.windowEnd` to `07:00`
- **THEN** it is rejected, saying for both fields that they can't be set
- **AND** no project is created

### Requirement: Schedule from an earlier version
A project whose `project.json` still has a `schedule` SHALL stay usable, whatever the setting contains. The setting SHALL have no effect, and SHALL be gone from the file after the project is next saved on the dashboard. A `schedule` in `factory.json` SHALL have no effect either.

#### Scenario: Started project outside its former working hours
- **WHEN** the `project.json` of a started project has a `schedule` from `22:00` to `07:00` and the factory runs at 12:00
- **THEN** the project works, and isn't shown as paused until 22:00

#### Scenario: Unusable schedule
- **WHEN** a `project.json` has a `schedule` with only `windowStart`, set to `25:00`
- **THEN** the project loads and works like one without the setting

#### Scenario: Dropped at the next save
- **WHEN** a `project.json` has a `schedule` and a `budget` of 5 fix attempts, and the owner changes only the title on the dashboard
- **THEN** the saved file has the new title and the `budget`, and no `schedule`

#### Scenario: Schedule left in the shared defaults
- **WHEN** `factory.json` has a `schedule` from `22:00` to `07:00` and the factory runs at 12:00
- **THEN** the factory starts and its projects work
