# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Edit a project
The owner SHALL be able to change a project's descriptive texts, models and checkpoints at any time, effective from its next cycle without a restart. The ID, repository, workflow and branches SHALL be fixed once the project has been started.

#### Scenario: Change the model while running
- **WHEN** the owner changes the implement model of a project while one of its sessions runs
- **THEN** the running session finishes with the old model
- **AND** the next implementation session uses the new one

#### Scenario: Change the repository after the start
- **WHEN** the owner tries to change the repository of a started project
- **THEN** the change is rejected and the project keeps its repository
