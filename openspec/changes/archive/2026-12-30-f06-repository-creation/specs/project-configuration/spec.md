# Spec Delta

## MODIFIED Requirements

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
