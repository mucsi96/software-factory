# goal-workflow Specification

## Purpose

Delivers a larger goal in an existing repository or a new one as an ordered roadmap of small OpenSpec
changes, each planned, implemented, gated and archived without the owner's involvement.

## Requirements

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

### Requirement: Roadmap from the goal
The factory SHALL first turn the goal into a roadmap, or right after it has taken over the project's boilerplate: an ordered list of small, releasable changes based on the goal, the existing code and the existing specs. The roadmap SHALL be delivered as a pull request with its own gates. Items SHALL NOT repeat behavior the repository already has.

#### Scenario: Roadmap merged
- **WHEN** the roadmap pull request passes its gates
- **THEN** it is merged and the dashboard shows its items in order

#### Scenario: Roadmap of an earlier goal
- **WHEN** the repository contains a finished backlog or roadmap from an earlier project
- **THEN** the new project writes its own roadmap, with item IDs not used before, and leaves the earlier one unchanged

#### Scenario: Project with a boilerplate
- **WHEN** `film-search` with the boilerplate `team/rules` is started
- **THEN** the session for the roadmap starts only after the pull request `factory-bootstrap - boilerplate` is merged
- **AND** it is told to follow the OpenSpec rules and the agent instructions that were taken over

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

### Requirement: Instructions of a boilerplate stay
The first implementation step of the item for the application SHALL add the stack, the structure and the commands to agent instructions that were taken over from a boilerplate. It SHALL keep what these say.

#### Scenario: Agent instructions taken over
- **WHEN** `AGENTS.md` has the sentence "Write comments only for what the code can't say" from the boilerplate, and the first step of F01 `application` is merged
- **THEN** `AGENTS.md` still has this sentence, and now also the stack, the structure and the commands
