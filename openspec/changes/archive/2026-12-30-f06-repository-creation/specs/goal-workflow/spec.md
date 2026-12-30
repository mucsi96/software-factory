# Spec Delta

## MODIFIED Requirements

### Requirement: Work branch
A goal project SHALL base its branches and pull requests on its work branch and merge only into it. If the work branch doesn't exist, the factory SHALL create it from the base branch with its full content. Only in a repository that the factory creates SHALL it push to the base branch, once: the first commit.

#### Scenario: First start
- **WHEN** project `film-search` starts with base branch `main` and work branch `factory/film-search` in an existing repository
- **THEN** `factory/film-search` is created from `main` with all its files
- **AND** `main` receives no commits from the factory

#### Scenario: First start in a new repository
- **WHEN** project `film-search` starts and the factory creates its repository
- **THEN** `main` has the first commit, `factory/film-search` is created from it
- **AND** `main` receives no further commits from the factory
