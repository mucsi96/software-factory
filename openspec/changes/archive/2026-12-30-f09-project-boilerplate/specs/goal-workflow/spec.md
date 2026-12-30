# Spec Delta

## MODIFIED Requirements

### Requirement: Goal gates
Every goal pull request SHALL pass CI and the review-comment gate. Roadmap and plan pull requests SHALL also pass an independent check against the goal; the one that takes over a boilerplate SHALL pass one against the boilerplate, the OpenSpec validation, the check that nothing deploys, and the acceptance gate. Step pull requests SHALL also pass independent review and acceptance gates and the check for disabled tests. The rules about legacy wording SHALL NOT apply.

#### Scenario: Plan misses the goal
- **WHEN** a plan leaves out behavior its roadmap item promises
- **THEN** the plan gate fails and a fix session gets the finding

#### Scenario: Obsolete test removed
- **WHEN** a step deletes a test because its change removes that behavior
- **THEN** the disabled-test check reports the deletion without failing
- **AND** the review gate judges whether the specs justify it

#### Scenario: Boilerplate pull request
- **WHEN** the pull request `factory-bootstrap - boilerplate` of `film-search` is gated
- **THEN** its gates are `ci`, `openspec-validate`, `deploy-guard`, `plan`, `acceptance` and `comments`, in this order

### Requirement: Running application first
If the factory created the project's repository and its work branch has no application yet, the roadmap SHALL begin with exactly one item that delivers the smallest running application for the goal, with its build, tests and CI. Every other item SHALL deliver a part of the goal. In any other repository, the roadmap SHALL NOT have an item for foundations only.

#### Scenario: New repository
- **WHEN** the roadmap for the goal "Visitors find a film by a part of its title." is written in the repository `o/film-search`, which the factory created and which has only `README.md` and `.github/workflows/check.yml`
- **THEN** its first item is F01 `application` (new), whose title says that the application starts and shows its name
- **AND** F02 and every later item deliver a part of the goal, such as the search by title

#### Scenario: First item missing
- **WHEN** the roadmap pull request for that repository begins with the search by title instead
- **THEN** its plan gate fails, and a fix session gets the finding

#### Scenario: Existing repository
- **WHEN** a goal project works on `o/film-tracker`, which existed before
- **THEN** neither its sessions nor its gates are told to begin with an application

#### Scenario: Application there already
- **WHEN** the owner merged the application of `o/film-search` into `main`, removed the project and adds another one for that repository, and its roadmap is written
- **THEN** it has no item that sets up an application

#### Scenario: Application from the boilerplate
- **WHEN** the application of `team/rules` was taken over into `o/film-search`, and the roadmap for the goal "Visitors find a film by a part of its title." is written
- **THEN** its F01 delivers a part of the goal, such as the search by title, no item sets up an application, and no line `Stack:` is needed
- **AND** a roadmap that begins with `application` nevertheless fails its plan gate

#### Scenario: Boilerplate without an application
- **WHEN** only skills, the OpenSpec workflow and agent instructions were taken over from `team/conventions`
- **THEN** the first item of the roadmap is F01 `application` (new)

### Requirement: Stack named in the roadmap
A roadmap that begins with the application SHALL name the chosen stack and the reason in one line above its items. A stack that the goal names SHALL be used, or else the one that skills from a boilerplate describe. Without either, the stack SHALL be one that can be built and tested on the factory's machine and in GitHub Actions without paid services or secrets. The sessions SHALL build the application on the stack that the merged roadmap names.

#### Scenario: Stack chosen
- **WHEN** the goal doesn't name a stack
- **THEN** the roadmap has a line like `Stack: TypeScript on Node 24 with SQLite and Playwright, because the search needs one small server and Node is installed here.`

#### Scenario: Stack given by the owner
- **WHEN** the goal says "Use Python and Django."
- **THEN** the line begins with `Stack: Python with Django` and gives the goal as the reason

#### Scenario: Owner changes the stack
- **WHEN** the project is held after the roadmap, the owner changes the line to `Stack: Go with SQLite, because I know it.` on the work branch and resumes
- **THEN** the plan of the first item uses Go with SQLite

#### Scenario: Stack of the boilerplate's skills
- **WHEN** the goal doesn't name a stack, and the boilerplate `team/conventions` has no application, but skills that describe React with Rust and Axum
- **THEN** the line begins with `Stack: React with Rust and Axum` and gives the skills as the reason
- **AND** with the goal "Use Python and Django." it begins with `Stack: Python with Django`
