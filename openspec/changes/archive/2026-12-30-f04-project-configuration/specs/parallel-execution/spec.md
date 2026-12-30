# Spec Delta

## MODIFIED Requirements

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

### Requirement: Free disk space
The factory SHALL NOT create a clone or start an agent session while free disk space is below a configured minimum, 10 GB by default. It SHALL show the reason and continue by itself when space is available. The session that generates a new project's ID SHALL still start.

#### Scenario: Disk almost full
- **WHEN** 6 GB are free and a project is about to start a session
- **THEN** the session doesn't start and the project shows that disk space is low
- **AND** it starts after the owner has freed enough space

#### Scenario: Project added with little disk space
- **WHEN** 6 GB are free and the owner adds a project
- **THEN** its ID is generated and it is saved
