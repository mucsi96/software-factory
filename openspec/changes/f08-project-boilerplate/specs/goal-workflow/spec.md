# Spec Delta

## MODIFIED Requirements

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

### Requirement: Goal gates
Every goal pull request SHALL pass CI and the review-comment gate. Roadmap and plan pull requests SHALL also pass an independent check against the goal; the one that takes over a boilerplate SHALL pass one against the boilerplate, and the OpenSpec validation. Step pull requests SHALL also pass independent review and acceptance gates and the check for disabled tests. The rules about legacy wording SHALL NOT apply.

#### Scenario: Plan misses the goal
- **WHEN** a plan leaves out behavior its roadmap item promises
- **THEN** the plan gate fails and a fix session gets the finding

#### Scenario: Obsolete test removed
- **WHEN** a step deletes a test because its change removes that behavior
- **THEN** the disabled-test check reports the deletion without failing
- **AND** the review gate judges whether the specs justify it

#### Scenario: Boilerplate pull request
- **WHEN** the pull request `factory-bootstrap - boilerplate` of `film-search` is gated
- **THEN** its gates are `ci`, `openspec-validate`, `plan` and `comments`, in this order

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
- **WHEN** the goal doesn't name a stack, and the skills taken over from `team/rules` describe React with Rust and Axum
- **THEN** the line begins with `Stack: React with Rust and Axum` and gives the skills as the reason
- **AND** with the goal "Use Python and Django." it begins with `Stack: Python with Django`

### Requirement: What the first item delivers
The first implementation step of the item for the application SHALL deliver together: the application, a test of what it shows, a CI pipeline in place of the first check, and agent instructions. The pipeline SHALL build and test the application on every pull request, whatever its base branch and changed files. The agent instructions SHALL name the stack, the structure, and the commands to start, build, check and test. Instructions taken over from a boilerplate SHALL stay. The step SHALL NOT set up a deployment or publish anything.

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

#### Scenario: Agent instructions taken over
- **WHEN** `AGENTS.md` has the sentence "Write comments only for what the code can't say" from the boilerplate, and the first step of F01 `application` is merged
- **THEN** `AGENTS.md` still has this sentence, and now also the stack, the structure and the commands
