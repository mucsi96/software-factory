# goal-workflow Specification

## Purpose

Delivers a larger goal in an existing repository as an ordered roadmap of small OpenSpec changes, each
planned, implemented, gated and archived without the owner's involvement.

## Requirements

### Requirement: Work branch
A goal project SHALL base its branches and pull requests on its work branch and merge only into it. If the work branch doesn't exist, the factory SHALL create it from the base branch with its full content.

#### Scenario: First start
- **WHEN** project `film-search` starts with base branch `main` and work branch `factory/film-search`
- **THEN** `factory/film-search` is created from `main` with all its files
- **AND** `main` receives no commits from the factory

### Requirement: Working directly on the default branch
The owner SHALL be able to choose the repository's default branch as the work branch. The factory SHALL first require an explicit confirmation that every gated pull request then merges without the owner and may deploy.

#### Scenario: Not confirmed
- **WHEN** the owner chooses `main` as the work branch and doesn't confirm the warning
- **THEN** the project isn't saved

### Requirement: Roadmap from the goal
The factory SHALL first turn the goal into a roadmap: an ordered list of small, releasable changes based on the goal, the existing code and the existing specs. The roadmap SHALL be delivered as a pull request with its own gates. Items SHALL NOT repeat behavior the repository already has.

#### Scenario: Roadmap merged
- **WHEN** the roadmap pull request passes its gates
- **THEN** it is merged and the dashboard shows its items in order

#### Scenario: Roadmap of an earlier goal
- **WHEN** the repository contains a finished backlog or roadmap from an earlier project
- **THEN** the new project writes its own roadmap, with item IDs not used before, and leaves the earlier one unchanged

### Requirement: Checkpoint after the roadmap
A goal project SHALL by default wait after its roadmap is merged until the owner resumes it. The owner SHALL be able to turn this checkpoint off and to add checkpoints after items.

#### Scenario: Owner adjusts the roadmap
- **WHEN** the project is held after the roadmap, the owner reorders two items on the work branch and resumes
- **THEN** the factory delivers the items in the new order

### Requirement: Repositories without OpenSpec
If the repository has no OpenSpec configuration, the roadmap pull request SHALL also set OpenSpec up, with a project context describing the existing stack and checks. An existing configuration SHALL NOT be replaced.

#### Scenario: First use of OpenSpec
- **WHEN** a goal project starts on a repository without an `openspec` directory
- **THEN** the roadmap pull request adds the OpenSpec configuration and the roadmap

### Requirement: Each item is one OpenSpec change
For each roadmap item, the factory SHALL open one plan pull request with all planning artifacts, then one pull request per implementation step, then one archive pull request. The next SHALL start only after the previous one is merged.

#### Scenario: Item with two steps
- **WHEN** an item's plan has two steps
- **THEN** four pull requests are merged in order: plan, first step, second step, archive
- **AND** the item is then shown as done

### Requirement: The repository's own conventions
Goal sessions SHALL follow the repository's instructions, skills, OpenSpec rules and test commands. Where these say to wait for a person, to use the default branch, or who merges, the project's settings SHALL take precedence.

#### Scenario: Lifecycle written for people
- **WHEN** the repository's OpenSpec lifecycle says to branch from `main` and stop until a person merges
- **THEN** the session branches from the work branch and opens its pull request against it
- **AND** the factory merges it after its gates pass

### Requirement: Goal gates
Every goal pull request SHALL pass CI and the review-comment gate. Roadmap and plan pull requests SHALL also pass an independent check against the goal. Step pull requests SHALL also pass independent review and acceptance gates and the check for disabled tests. The rules about legacy wording SHALL NOT apply.

#### Scenario: Plan misses the goal
- **WHEN** a plan leaves out behavior its roadmap item promises
- **THEN** the plan gate fails and a fix session gets the finding

#### Scenario: Obsolete test removed
- **WHEN** a step deletes a test because its change removes that behavior
- **THEN** the disabled-test check reports the deletion without failing
- **AND** the review gate judges whether the specs justify it

### Requirement: Final pull request
When every roadmap item is done and the work branch differs from the base branch, the factory SHALL open one pull request from the work branch to the base branch that summarizes the delivered changes. It SHALL NOT merge it.

#### Scenario: Goal reached
- **WHEN** the last item of `film-search` is archived
- **THEN** the project is shown as done with a link to an open pull request from `factory/film-search` to `main`
- **AND** the pull request stays open until the owner merges or closes it

#### Scenario: Items added later
- **WHEN** the owner adds an item to the roadmap of a completed project on the work branch
- **THEN** the project continues with that item

### Requirement: Start a goal over
Starting a goal project over SHALL close its open pull requests and delete its work branch and the branches it created. It SHALL be refused when the work branch is the default branch.

#### Scenario: Work branch is the default branch
- **WHEN** the owner starts over a project that works directly on `main`
- **THEN** it is refused with the reason and nothing changes on GitHub
