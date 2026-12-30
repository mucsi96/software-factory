# Spec Delta

## ADDED Requirements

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

### Requirement: Stack named in the roadmap
A roadmap that begins with the application SHALL name the chosen stack and the reason in one line above its items. A stack that the goal names SHALL be used. Otherwise the stack SHALL be one that can be built and tested on the factory's machine and in GitHub Actions without paid services or secrets. The sessions SHALL build the application on the stack that the merged roadmap names.

#### Scenario: Stack chosen
- **WHEN** the goal doesn't name a stack
- **THEN** the roadmap has a line like `Stack: TypeScript on Node 24 with SQLite and Playwright, because the search needs one small server and Node is installed here.`

#### Scenario: Stack given by the owner
- **WHEN** the goal says "Use Python and Django."
- **THEN** the line begins with `Stack: Python with Django` and gives the goal as the reason

#### Scenario: Owner changes the stack
- **WHEN** the project is held after the roadmap, the owner changes the line to `Stack: Go with SQLite, because I know it.` on the work branch and resumes
- **THEN** the plan of the first item uses Go with SQLite

### Requirement: What the first item delivers
The first implementation step of the item for the application SHALL deliver together: the application, a test of what it shows, a CI pipeline in place of the first check, and agent instructions. The pipeline SHALL build and test the application on every pull request, whatever its base branch and changed files. The agent instructions SHALL name the stack, the structure, and the commands to start, build, check and test. The step SHALL NOT set up a deployment or publish anything.

#### Scenario: Application delivered
- **WHEN** the first step of F01 `application` in `o/film-search` is merged
- **THEN** the command in `AGENTS.md` starts the application, and it shows its name
- **AND** `.github/workflows/check.yml` builds and tests it instead of looking for conflict markers, and ran on this pull request
- **AND** `README.md` says how to start it, and the project context in `openspec/config.yaml` refers to `AGENTS.md` for the stack and the commands

#### Scenario: Later pull request
- **WHEN** the plan of F02, which changes only files in `openspec/`, is opened against `factory/film-search`
- **THEN** the pipeline runs on it, so its `ci` gate has a result

#### Scenario: Check left as it was
- **WHEN** the first step adds the application but CI doesn't build or test it
- **THEN** its review gate fails, and a fix session gets the finding

#### Scenario: Deployment added
- **WHEN** the step adds a job that deploys the application or publishes a package or an image
- **THEN** its review gate fails, and a fix session gets the finding

## MODIFIED Requirements

### Requirement: Checkpoint after the roadmap
A goal project SHALL by default wait after its roadmap is merged until the owner resumes it. The owner SHALL be able to turn this checkpoint off and to add checkpoints after items. In a repository that the factory created, the checkpoint's message SHALL say that the stack named in the roadmap can be changed too.

#### Scenario: Owner adjusts the roadmap
- **WHEN** the project is held after the roadmap, the owner reorders two items on the work branch and resumes
- **THEN** the factory delivers the items in the new order

#### Scenario: Message in a new repository
- **WHEN** `film-search`, whose repository the factory created, is held after the roadmap
- **THEN** the dashboard and `status` name `openspec/roadmaps/film-search.md` and say that the stack on its line `Stack:` can be changed there now

#### Scenario: Message in an existing repository
- **WHEN** a project that works on `o/film-tracker`, which existed before, is held after the roadmap
- **THEN** the message doesn't mention a stack

### Requirement: Repositories without OpenSpec
If the repository has no OpenSpec configuration, the roadmap pull request SHALL also set OpenSpec up, with a project context describing the existing stack and checks. While there is no application, the context SHALL refer to the roadmap for the stack instead. An existing configuration SHALL NOT be replaced.

#### Scenario: First use of OpenSpec
- **WHEN** a goal project starts on a repository without an `openspec` directory
- **THEN** the roadmap pull request adds the OpenSpec configuration and the roadmap

#### Scenario: First use in a new repository
- **WHEN** the roadmap for `o/film-search` is written, which has no application yet
- **THEN** the added project context says what the product is, and that `openspec/roadmaps/film-search.md` names the stack until the application is there
- **AND** it doesn't name the stack itself, so that the owner can change it in one place
