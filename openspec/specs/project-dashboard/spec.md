# project-dashboard Specification

## Purpose

Shows the owner what every project is doing, and lets them steer each one from the dashboard or the
command line.

## Requirements

### Requirement: Project overview
The dashboard SHALL open with an overview of all projects: name, repository, workflow, state, current item and step, progress and cost, plus the total cost, shared quota and sessions in use. Projects that need the owner SHALL be listed first.

#### Scenario: One project blocked
- **WHEN** one of three projects is blocked
- **THEN** it is listed first with its reason and a link to its issue
- **AND** the browser tab title shows that a project is blocked

#### Scenario: No projects
- **WHEN** no project exists
- **THEN** the overview explains what a project is and offers to add one

### Requirement: Project page
Each project SHALL have its own page, with its own address, showing the existing panels (floor, bottlenecks, backlog, pull requests, costs, runs, logs, events) for that project only.

#### Scenario: Open a link
- **WHEN** the owner opens the address of project `film-search` in a new tab
- **THEN** that project's page is shown

### Requirement: Stages of the workflow
The factory floor SHALL show the stages of the project's workflow, and SHALL mention the legacy application only for rewrite projects.

#### Scenario: Goal project floor
- **WHEN** a goal project implements a step
- **THEN** its floor shows plan, implement and archive as the stages of the item

### Requirement: Controls per project
Start, pause, resume and start over SHALL act on one project only. Desktop notifications SHALL name the project.

#### Scenario: Pause one
- **WHEN** the owner pauses project A
- **THEN** project A stops before its next session and project B continues

### Requirement: Commands with several projects
Commands SHALL accept `--project <id>`. With exactly one project it MAY be left out. With several, reading commands without it SHALL cover all projects, and commands that change something SHALL refuse and list the project IDs.

#### Scenario: Pause without a project
- **WHEN** two projects exist and the owner runs `pause` without `--project`
- **THEN** nothing is paused and both IDs are listed

#### Scenario: Status of all
- **WHEN** two projects exist and the owner runs `status`
- **THEN** the state of both is printed

### Requirement: Dashboard newer than the running factory
When the dashboard page is newer than the running factory process, it SHALL say that the factory needs a restart instead of failing.

#### Scenario: Files updated, process not restarted
- **WHEN** the page asks for the project list and the running process doesn't know it
- **THEN** the page shows how to restart the factory
