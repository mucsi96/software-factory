# project-configuration Specification

## Purpose

Defines what a factory project is and lets the owner add, change and remove projects while the
factory runs, without editing files.

## Requirements

### Requirement: Project definition
A project SHALL have a unique ID, a GitHub repository (`owner/name`), a workflow (`rewrite` or `goal`) and a work branch. A rewrite project SHALL also have a product name, title and summary, a legacy ref and a template repository. A goal project SHALL also have a goal text and a base branch.

#### Scenario: Goal project with defaults
- **WHEN** the owner adds a project with workflow `goal`, repository `mucsi96/film-tracker` and a goal text, leaves the base branch empty, and the project gets the ID `film-search`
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
The factory SHALL reject a project whose repository doesn't exist or can't be pushed to with the factory's GitHub login, or whose named branches (other than the work branch) don't exist. A repository that the factory is to create SHALL NOT have to exist. Every rejection SHALL name the field and the reason.

#### Scenario: Repository without push access
- **WHEN** the owner submits a project for a repository the GitHub login can only read
- **THEN** the form shows that push access to the repository is missing, and keeps what was typed

#### Scenario: Local path instead of a repository
- **WHEN** the owner enters `/home/me/film-tracker` as the repository
- **THEN** it is rejected with the expected format `owner/name`

#### Scenario: Repository to be created
- **WHEN** the owner adds a goal project with "Create a new repository"
- **THEN** it is saved although GitHub has no such repository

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
Adding, editing, removing and resetting projects over the dashboard, listing the repositories of the factory's GitHub login, and dictating SHALL require an access token that the factory generates and shows only in its terminal. Viewing, pausing and resuming projects SHALL work without it. The token SHALL never appear in dashboard responses or logs.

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
A new rewrite, and a project that gets another repository before the start, SHALL be rejected at the Repository field when the work branch chosen for it is the repository's default branch. A rewrite SHALL be rejected at the field for the branch of the old application when that is the project's work branch in the same repository. Each reason SHALL name the branch.

#### Scenario: Rewrite of a repository with `rewrite` as its default branch
- **WHEN** the owner adds a rewrite for `o/rewritten`, whose default branch is `rewrite`, and leaves the branch of the old application empty
- **THEN** it is rejected only at the Repository field, with the reason that `rewrite` is the default branch of `o/rewritten` and the factory would work on it
- **AND** what was typed is kept and no project is created

#### Scenario: Goal in a repository with the work branch as its default branch
- **WHEN** the owner changes the repository of the goal project `film-search`, which wasn't started yet, to one whose default branch is `factory/film-search`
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

### Requirement: ID written by AI
When the owner adds a project, the factory SHALL have the project's planning model propose its ID: from the goal, or from the product's name, title and summary for a rewrite. Without a planning model, OpenCode's default model SHALL be used. The ID SHALL stay the same when these texts change later.

#### Scenario: Goal project
- **WHEN** the owner adds a goal project for `o/film-tracker` with the goal `Visitors find films.` and the model answers `film-search`
- **THEN** the project `film-search` is created, paused, with the work branch `factory/film-search`
- **AND** the page of `film-search` opens

#### Scenario: Rewrite
- **WHEN** the owner adds a rewrite with the name `old-app`, the title `Old App` and the summary `an app for films`
- **THEN** the model is given these three texts
- **AND** its answer `film-diary` becomes the project's ID

#### Scenario: Planning model of the form
- **WHEN** the owner enters `x/planner` as the model for planning and adds the project
- **THEN** `x/planner` is asked for the ID

#### Scenario: Goal changed later
- **WHEN** the owner changes the goal of `film-search` to `Visitors rate films.`
- **THEN** its ID is still `film-search` and no model is asked

### Requirement: No ID to enter
The form for a new project SHALL NOT offer an ID, and a request to add a project that sets one SHALL be rejected with the field and the reason. If the running factory process is older than the page and still demands an ID, the form SHALL say that the factory needs a restart.

#### Scenario: Form without an ID
- **WHEN** the owner opens the form for a new project, with workflow `rewrite` or `goal`
- **THEN** it has no field "ID"

#### Scenario: Request with an ID
- **WHEN** a request to add a project sets `id` to `film-search`
- **THEN** it is rejected, saying that `id` can't be set
- **AND** no model is asked and no project is created

#### Scenario: Running factory older than the page
- **WHEN** the owner adds a project and the running process rejects it because the ID is missing
- **THEN** the form says that the factory needs a restart, and keeps what was typed

### Requirement: Valid and unused ID
A generated ID SHALL be lowercase kebab-case with at most 30 characters. If it is taken, the factory SHALL append the first free number from `-2` on. Taken are the IDs of other projects and, for a goal, the names after `factory/` of the repository's branches and the names of the roadmaps in `openspec/roadmaps/` on the base branch. For a goal with a new repository, it is instead the names of the GitHub login's repositories.

#### Scenario: ID of another project
- **WHEN** the projects `film-search` and `film-search-2` exist and the model answers `film-search` for a new project
- **THEN** the new project's ID is `film-search-3`

#### Scenario: Branch of an earlier project
- **WHEN** the repository of a new goal project has the branch `factory/film-search` and the model answers `film-search`
- **THEN** the ID is `film-search-2` and the work branch `factory/film-search-2`

#### Scenario: Branch below the name
- **WHEN** the repository of a new goal project has the branch `factory/film-search/old` and the model answers `film-search`
- **THEN** the ID is `film-search-2`

#### Scenario: Roadmap of an earlier project
- **WHEN** the base branch `develop` of a new goal project has `openspec/roadmaps/film-search.md` and the model answers `film-search`
- **THEN** the ID is `film-search-2`

#### Scenario: Rewrite with such a branch
- **WHEN** the repository of a new rewrite has the branch `factory/film-search`, no project has that ID and the model answers `film-search`
- **THEN** the ID is `film-search`

#### Scenario: Name of a repository
- **WHEN** the login `o` has the repository `o/film-search`, no project has that ID, and the model answers `film-search` for a goal with a new repository
- **THEN** the ID is `film-search-2` and the repository to be created `o/film-search-2`

#### Scenario: Goal in an existing repository with such a name
- **WHEN** the login `o` has the repository `o/film-search` and the model answers `film-search` for a goal in `o/film-tracker`
- **THEN** the ID is `film-search`

### Requirement: While the ID is generated
The form SHALL show that the factory is working, and SHALL NOT let the owner change or close it, until the project is saved or rejected. The model SHALL be asked only after everything else was checked. Meanwhile the dashboard SHALL answer other requests and the projects SHALL go on.

#### Scenario: Progress
- **WHEN** the owner presses "Add project" and the model hasn't answered yet
- **THEN** the form says that the project is checked and its ID generated
- **AND** the fields, "Cancel", "Add project" and Escape have no effect

#### Scenario: Other requests
- **WHEN** the model needs 10 seconds and the overview is requested meanwhile
- **THEN** the overview is answered before the model has answered

#### Scenario: Rejected before the model is asked
- **WHEN** the owner adds a goal project without a goal
- **THEN** it is rejected at the goal's field and no model is asked

#### Scenario: Repository taken meanwhile
- **WHEN** two projects for `o/film-tracker` are added at the same time and the first is saved as `film-search` while the model is asked for the second
- **THEN** the second is rejected at the Repository field with the ID `film-search`, and only one project exists

### Requirement: No usable ID
If the model can't be asked, doesn't answer within 60 seconds or answers anything but a valid ID, the factory SHALL save nothing. The form SHALL show the reason and keep everything that was typed, so that the owner can try again.

#### Scenario: Unknown model
- **WHEN** OpenCode reports `Model unavailable: x/nope` for the planning model
- **THEN** the form says that no ID could be generated, with `Model unavailable: x/nope`
- **AND** no project is created and the form still has everything that was typed

#### Scenario: Answer that isn't an ID
- **WHEN** the model answers `../film search`, `Here is one: film-search` or a name of 31 characters
- **THEN** no project is created, no file is written, and the form shows the answer as the reason

#### Scenario: No answer in time
- **WHEN** the model hasn't answered after 60 seconds
- **THEN** the request to it is ended and the form says that it didn't answer in time

#### Scenario: Second try
- **WHEN** the owner presses "Add project" again and the model answers `film-search`
- **THEN** the project `film-search` is created

### Requirement: Cost of the ID
What the model used for a project's ID SHALL be recorded as the first run in that project's costs, before the project is started. A project that wasn't saved has no costs.

#### Scenario: New project's costs
- **WHEN** the project `film-search` was added and hasn't been started
- **THEN** its list of agent runs has one run, of the agent `factory-project-id`, with its tokens and cost
