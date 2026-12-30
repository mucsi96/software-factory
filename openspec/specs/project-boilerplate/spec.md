# project-boilerplate Specification

## Purpose

Lets the owner name an existing repository as the boilerplate of a new one, so that the new project works from the beginning by the
skills, the OpenSpec workflow and the agent instructions the owner already has.

## Requirements

### Requirement: Choose a boilerplate
The form for a goal SHALL have an optional field "Boilerplate" while a new repository is to be created, and only then. It SHALL work like the Repository field. Its list SHALL have every repository that the factory's GitHub login has access to, latest push first, also archived ones, those it can only read and those of projects. It SHALL NOT offer to create one.

#### Scenario: New repository chosen
- **WHEN** the owner adds a goal and chooses "Create a new repository"
- **THEN** the field "Boilerplate" is shown, empty, and says that it is optional and what is taken over
- **AND** it is gone when the owner enters `o/film-tracker` as the repository instead, and for a rewrite

#### Scenario: Repositories offered
- **WHEN** the login has access to `o/notes` (last push 2026-12-01), `o/learn-language` (2026-12-29), which belongs to a project, and `team/rules` (2026-12-15), which it can only read, and the owner clicks the empty field
- **THEN** the list is `o/learn-language`, `team/rules`, `o/notes`
- **AND** the list of the Repository field still has only "Create a new repository" and `o/notes`

#### Scenario: Name that is not on the list
- **WHEN** the owner types `someone/public-rules`, a public repository that is not on the list
- **THEN** the field says that the typed name can still be used, and the project is saved with it

#### Scenario: Without the access token
- **WHEN** the browser doesn't know the access token
- **THEN** the field names no repository, offers to enter the token, and takes a typed name

#### Scenario: Left empty
- **WHEN** the owner adds the goal without a boilerplate
- **THEN** the project is saved, and its first stage is the roadmap

#### Scenario: Running factory older than the page
- **WHEN** the running factory process doesn't know boilerplates
- **THEN** the field can't be filled in and says that the factory needs a restart for it
- **AND** the project can be saved without one

### Requirement: Boilerplate checked before saving
The factory SHALL reject a boilerplate that isn't written as `owner/name`, that its GitHub login can't read, or that has no commit, and any boilerplate for a project without a new repository. Each rejection SHALL name the field and the reason. Push access SHALL NOT be needed.

#### Scenario: Saved
- **WHEN** the owner adds a goal with a new repository and the boilerplate `team/rules`, which the login can only read, and the model answers `film-search`
- **THEN** the project `film-search` waits to be started, with the repository `o/film-search` and the boilerplate `team/rules`
- **AND** nothing is cloned, and nothing is created or changed on GitHub

#### Scenario: Unknown repository
- **WHEN** the owner enters `o/nope`, which GitHub doesn't know, or `/home/me/rules`
- **THEN** it is rejected at the field "Boilerplate" with the reason, no model is asked, and what was typed is kept

#### Scenario: Empty repository
- **WHEN** the owner enters `o/empty`, which has no commit
- **THEN** it is rejected at the field, with the reason that there is nothing to take over

#### Scenario: Existing repository as the target
- **WHEN** a request to add a goal for `o/film-tracker` has the boilerplate `team/rules`
- **THEN** it is rejected at the boilerplate, with the reason that only a new repository can have one

### Requirement: Boilerplate fixed at the start
Until the first start, the owner SHALL be able to change or remove the boilerplate. After it, the dashboard SHALL refuse to change it. Choosing an existing repository before the start SHALL drop it. The project's page SHALL name the boilerplate before the start.

#### Scenario: Changed before the start
- **WHEN** the owner edits the waiting project `film-search`, empties the field "Boilerplate" and saves
- **THEN** the project has no boilerplate, and its repository is still to be created

#### Scenario: Existing repository before the start
- **WHEN** the owner changes the repository of the waiting project `film-search`, which has the boilerplate `team/rules`, to `o/film-tracker`
- **THEN** the field "Boilerplate" is gone, and the project is saved without a boilerplate

#### Scenario: Changed after the start
- **WHEN** a request changes the boilerplate of the started project `film-search` to `o/notes`
- **THEN** it is rejected at the boilerplate, and the project keeps `team/rules`

#### Scenario: Page before the start
- **WHEN** the owner opens the page of `film-search` before its first start
- **THEN** it says that the private repository `o/film-search` is created and takes over the skills, the OpenSpec workflow, the agent instructions and the tech stack of `team/rules`

### Requirement: Taken over before the roadmap
For a project with a boilerplate, the first stage SHALL open one pull request with what is taken over from the default branch of the boilerplate. The roadmap SHALL start only after it passed its gates and is merged. The stage SHALL run once. The owner SHALL be able to name it as a checkpoint.

#### Scenario: First start
- **WHEN** the owner starts `film-search` with the boilerplate `team/rules`
- **THEN** the repository `o/film-search` is created, and a pull request titled `factory-bootstrap - boilerplate` against `factory/film-search` is opened
- **AND** the project's page shows the stages Boilerplate and Roadmap, and after the merge the session for the roadmap starts

#### Scenario: Gates
- **WHEN** this pull request is gated
- **THEN** CI, the OpenSpec validation, the check that nothing deploys, an independent check against the boilerplate, an acceptance that runs the application, and the review comments must pass before it is merged
- **AND** a finding goes to a fix session

#### Scenario: Checkpoint
- **WHEN** the project's checkpoints are `boilerplate, roadmap` and the pull request is merged
- **THEN** the project waits, and says that the skills, the agent instructions, `openspec/config.yaml` and the application, if there is one, can be adjusted on the work branch now

#### Scenario: Boilerplate can't be read
- **WHEN** GitHub answers `Not Found` when `team/rules` is to be cloned at the start
- **THEN** the project is shown as paused with this reason, no session starts, and the factory tries again by itself
- **AND** the project continues when `team/rules` can be read again, or with the roadmap when the owner has removed `boilerplate` from its `project.json`

#### Scenario: Boilerplate deleted later
- **WHEN** `team/rules` is deleted on GitHub after the pull request was merged, and the factory is restarted
- **THEN** the project continues

#### Scenario: Start over
- **WHEN** the owner starts `film-search` over, and nothing of what it took over is on `main`
- **THEN** the branch `factory/bootstrap-boilerplate` is deleted if it is still there, and the project begins with the stage Boilerplate again, from the newest state of `team/rules`

### Requirement: What is taken over
The pull request SHALL bring the boilerplate's project skills, with the files that install further ones, its OpenSpec configuration with its rules, guidance and lifecycle, and its agent instructions. They SHALL be adapted to the project's name and goal. A boilerplate without an OpenSpec configuration SHALL leave the new repository with a basic one. Nothing SHALL claim a stack, a structure or commands that aren't there.

#### Scenario: Skills
- **WHEN** `team/rules` has the skill `.agents/skills/testing/SKILL.md` with the rule "Test in the browser" and the example "a user rates a film in film-tracker"
- **THEN** `o/film-search` has this skill at the same path, with the rule unchanged and without the name `film-tracker`

#### Scenario: OpenSpec workflow
- **WHEN** the `openspec/config.yaml` of `team/rules` has two rules for tasks, a guidance for the archive and a lifecycle action before each change
- **THEN** the one of `o/film-search` has all of them, and OpenSpec accepts it
- **AND** its context describes the product of `film-search` instead of that of `team/rules`, and refers to `AGENTS.md` for the stack and the commands
- **AND** if no application was taken over, it refers to `openspec/roadmaps/film-search.md` for the stack instead

#### Scenario: Agent instructions
- **WHEN** the `AGENTS.md` of `team/rules` says "Write comments only for what the code can't say", "Start it with `npm run dev`" and "Import films with `npm run import`", and its application is taken over without the import
- **THEN** the `AGENTS.md` of `o/film-search` has the first two sentences and not the third, and names the stack, the structure, and the commands to start, build, check and test

#### Scenario: Agent instructions without an application
- **WHEN** the same `AGENTS.md` is taken over, but the goal names another stack
- **THEN** the `AGENTS.md` of `o/film-search` has only the first sentence, and names no stack, structure or command

#### Scenario: No OpenSpec configuration
- **WHEN** `team/rules` has skills but no `openspec` directory
- **THEN** the pull request adds an `openspec/config.yaml` like the one a roadmap adds to a repository without OpenSpec
- **AND** the stage doesn't run again after the merge

#### Scenario: Rule lost
- **WHEN** the pull request leaves out a skill or a rule of the boilerplate that isn't about its product, and doesn't say why
- **THEN** its gate fails, and a fix session gets the finding

### Requirement: What stays behind
The pull request SHALL NOT bring the boilerplate's specs, changes, roadmaps or backlogs, its product-specific text, the features of its application, its README, settings of agent tools, or secrets. A skill or an agent named like one of the factory's SHALL stay behind too.

#### Scenario: Specs and changes
- **WHEN** `team/rules` has `openspec/specs/films/spec.md`, a finished change in `openspec/changes/archive/` and `openspec/roadmaps/films.md`
- **THEN** none of them is in `o/film-search`, and the items of its roadmap begin with F01

#### Scenario: Application
- **WHEN** `team/rules` has `src/`, `package.json`, `Dockerfile` and `.github/workflows/pipeline.yml`, and the goal names another stack
- **THEN** none of them is in `o/film-search`, whose check is still the one from its first commit

#### Scenario: Feature taken along
- **WHEN** the pull request has the screen for ratings of `film-tracker`, its table or its test
- **THEN** its gate fails, and a fix session gets the finding

#### Scenario: Settings of agent tools
- **WHEN** `team/rules` has `opencode.json`, `.claude/settings.json` with hooks and `.opencode/agents/factory-goal-fix.md`
- **THEN** none of them is in `o/film-search`

#### Scenario: Something taken along
- **WHEN** the pull request has a spec of `team/rules` or names its product
- **THEN** its gate fails, and a fix session gets the finding

### Requirement: Boilerplate is only read
The factory SHALL change nothing in the boilerplate's repository. Its sessions SHALL see it only as a separate clone of the project, without a connection to GitHub, and only until the pull request with what was taken over is merged.

#### Scenario: Unchanged
- **WHEN** `film-search` has taken over `team/rules` and its first item is delivered
- **THEN** `team/rules` has the same branches and commits as before, and no issue or pull request from the factory

#### Scenario: Push from the clone
- **WHEN** `git push` runs in the clone of the boilerplate
- **THEN** it fails, because the clone has no remote repository

#### Scenario: Later sessions
- **WHEN** the session for the roadmap starts
- **THEN** the project's clone of `team/rules` is gone

#### Scenario: Boilerplate of another project
- **WHEN** the boilerplate `o/learn-language` belongs to the running project `learn-language`
- **THEN** `film-search` makes its own clone of the default branch, and the clone of the project `learn-language` is unchanged

### Requirement: Application on the boilerplate's stack
If the boilerplate has an application and the goal doesn't name another stack, the pull request SHALL also bring the smallest running application on the same stack, whatever that stack is: its structure, build, dependencies, test setup and scripts. It SHALL show the new project's name, have at least one passing test of that, and have none of the boilerplate's features. Otherwise the pull request SHALL say why there is no application.

#### Scenario: Application taken over
- **WHEN** `team/rules` has the application `film-tracker` with a React client, an Axum server and browser tests, and the pull request for `film-search` is merged
- **THEN** `o/film-search` has a client, a server and browser tests with the same structure, build and dependencies
- **AND** the start command in its `AGENTS.md` starts it, it shows `film-search` or a title made of it such as "Film Search", and its test fails if that is missing

#### Scenario: Another stack
- **WHEN** the boilerplate `o/log-tool` is a command-line program in Go
- **THEN** `o/film-search` gets a program in Go with the same layout, which prints the project's name, and a test of that

#### Scenario: Features of the boilerplate
- **WHEN** `film-tracker` has a screen for ratings, the table `ratings`, a job that imports films and a package that only this import uses
- **THEN** `o/film-search` has none of them
- **AND** it keeps what every feature needs, such as the layout, the sign-in, the database connection with its migrations, and the test setup

#### Scenario: No test
- **WHEN** `o/log-tool` has no test
- **THEN** the pull request adds one for what the application shows, and the command to run it is in `AGENTS.md`

#### Scenario: Goal names another stack
- **WHEN** the boilerplate is `team/rules` and the goal says "Use Python and Django."
- **THEN** the pull request brings the skills, the OpenSpec workflow and the agent instructions without an application, and says that the goal is the reason

#### Scenario: Boilerplate without an application
- **WHEN** the boilerplate `team/conventions` has only skills, `AGENTS.md` and `openspec/config.yaml`
- **THEN** the pull request brings these and says that there is no application to take over

#### Scenario: Application that doesn't start
- **WHEN** a command in `AGENTS.md` to start, build, check or test the application fails, or the application doesn't show its name
- **THEN** the acceptance gate fails, and a fix session gets the finding

### Requirement: Pipeline of the boilerplate
With the application, the pull request SHALL bring the boilerplate's GitHub Actions pipeline in place of the first check. Every pull request SHALL get a check from it, whatever its base branch and changed files, and one that changes the application SHALL have it built and tested. It SHALL work without secrets. A boilerplate without such a pipeline SHALL leave the new repository with one that builds and tests the application.

#### Scenario: Pipeline taken over
- **WHEN** the pipeline of `team/rules` runs only on pull requests to `main`, and the pull request for `film-search` against `factory/film-search` is opened
- **THEN** the pipeline of `o/film-search` runs on it, and its log shows that the application was built and its test ran
- **AND** the first check, which looks for conflict markers, is gone

#### Scenario: Only a plan
- **WHEN** a later pull request against `factory/film-search` changes only files in `openspec/`
- **THEN** it gets at least one check that isn't skipped, so its `ci` gate has a result

#### Scenario: No pipeline
- **WHEN** `o/log-tool` has no workflow in `.github/workflows/`
- **THEN** `.github/workflows/check.yml` of `o/film-search` builds and tests the application instead of looking for conflict markers

#### Scenario: Job that needs a secret
- **WHEN** a job of `team/rules` tests against a paid service with the secret `FILMS_API_KEY`
- **THEN** `o/film-search` has no job that needs this secret to pass, and the pull request says what was left out

#### Scenario: Application not tested
- **WHEN** the check of the pull request is green, but its log doesn't show that the application was built and tested
- **THEN** its gate fails, and a fix session gets the finding

### Requirement: Deployment switched off
Jobs of the boilerplate that deploy or publish SHALL be taken over switched off: they run only when the owner sets the repository variable `DEPLOY_ENABLED` to `true`, which the factory never does. They SHALL NOT name a place where the boilerplate deploys or publishes. Secrets SHALL NOT be copied. The agent instructions SHALL say how deployment is switched on.

#### Scenario: Deploy job
- **WHEN** the pipeline of `team/rules` deploys after each push to `main`, and the owner merges the final pull request of `film-search`
- **THEN** the job is in the pipeline of `o/film-search` and is skipped
- **AND** it runs after a push to `main` once the owner has set `DEPLOY_ENABLED` to `true`

#### Scenario: Names of the deployment
- **WHEN** a job of `team/rules` publishes the image `team/film-tracker` and deploys it to `films.example.com`
- **THEN** the job in `o/film-search` publishes `o/film-search`, and the address is a variable that the owner has to set
- **AND** nothing in `o/film-search` can change the image or the deployment of `film-tracker`

#### Scenario: Secret in a file
- **WHEN** `team/rules` has a `.env` with a password and a configuration file with a token
- **THEN** neither the password nor the token is in any commit of the pull request
- **AND** `AGENTS.md` or `README.md` names the variables that have to be set, without values

#### Scenario: Job left switched on
- **WHEN** the pull request has a job that deploys or publishes without waiting for `DEPLOY_ENABLED`
- **THEN** its gate fails, and a fix session gets the finding
