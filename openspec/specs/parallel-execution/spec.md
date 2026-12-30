# parallel-execution Specification

## Purpose

Lets the factory work on several projects at once within the limits of one machine and one
subscription, without one project's trouble stopping the others.

## Requirements

### Requirement: Projects advance independently
The factory SHALL work on all started projects at the same time, each through its own stages, gates and fixes. Within one project, work SHALL remain sequential: one session and one pull request at a time.

#### Scenario: One waits for CI
- **WHEN** project A waits 20 minutes for CI and project B has an unfinished step
- **THEN** project B's agent session runs during that time

### Requirement: Isolated failures
A blocked, held, paused, failing or completed project SHALL NOT stop or delay the others beyond the shared limits.

#### Scenario: One project blocks
- **WHEN** project A blocks after its last fix attempt
- **THEN** an issue is opened in project A's repository
- **AND** project B continues with its next stage

#### Scenario: Clone fails
- **WHEN** cloning project A's repository fails
- **THEN** the error is recorded and retried for project A only

### Requirement: Limit on parallel sessions
The factory SHALL run at most the configured number of agent sessions at the same time across all projects, 2 by default. Projects that need a session when the limit is reached SHALL wait and get one in the order they asked. Waiting for CI SHALL NOT use up the limit. The session that generates a new project's ID SHALL neither wait nor count.

#### Scenario: Third project waits
- **WHEN** the limit is 2, projects A and B run sessions, and project C needs one
- **THEN** project C is shown as waiting for a free session
- **AND** it starts when the first of the two sessions ends

#### Scenario: Project added at the limit
- **WHEN** the limit is 2, projects A and B run sessions, and the owner adds a project
- **THEN** its ID is generated and it is saved while both sessions go on

### Requirement: Shared subscription quota
The factory SHALL compare the newest quota reading of any project with the pause limits. When a window reaches its limit, no project SHALL start a new session until that window resets. The session that generates a new project's ID SHALL still start.

#### Scenario: Weekly limit reached
- **WHEN** a session of project A reports the weekly window at 90% and the limit is 90%
- **THEN** projects A and B both pause until that window resets

#### Scenario: Project added during the quota pause
- **WHEN** the weekly window is at 90%, the limit is 90%, and the owner adds a project
- **THEN** its ID is generated and it is saved

### Requirement: Quota counted once
The quota use recorded across all projects SHALL NOT count the same rise twice when sessions overlap. The split between overlapping projects MAY be approximate.

#### Scenario: Overlapping sessions
- **WHEN** sessions of projects A and B overlap while the weekly window rises from 40% to 44%
- **THEN** the use recorded for A and B adds up to 4% of a weekly window

### Requirement: Free disk space
The factory SHALL NOT create a clone or start an agent session while free disk space is below a configured minimum, 10 GB by default. It SHALL show the reason and continue by itself when space is available. The session that generates a new project's ID SHALL still start.

#### Scenario: Disk almost full
- **WHEN** 6 GB are free and a project is about to start a session
- **THEN** the session doesn't start and the project shows that disk space is low
- **AND** it starts after the owner has freed enough space

#### Scenario: Project added with little disk space
- **WHEN** 6 GB are free and the owner adds a project
- **THEN** its ID is generated and it is saved

### Requirement: Continuous operation
`run` SHALL keep running until it is stopped, also when there are no projects or all are complete. After a restart, every started project SHALL resume from the state of its repository. Only one factory process SHALL run per installation.

#### Scenario: Everything done
- **WHEN** the last project completes
- **THEN** the dashboard stays available and a newly added project can be started

#### Scenario: Restart
- **WHEN** the factory is stopped with three started projects, one of them paused, and is started again
- **THEN** two continue and the paused one stays paused
