# Spec Delta

## Purpose

Rebuilds any application on the stack of any template. Lets a rewrite start from its template by the same rules by which a new repository starts from its boilerplate, and develop by the rules it took over.

## ADDED Requirements

### Requirement: Template taken over like a boilerplate
The first pull request of a rewrite SHALL take over the template by the rules that hold for a boilerplate: its project skills, agent instructions, OpenSpec workflow, pipeline, and the smallest running application on its stack, whatever that is. What stays behind SHALL be the same too. The name and the description of the product SHALL come from the project's settings. The repository's own license SHALL stay.

#### Scenario: Same source, both workflows
- **WHEN** a rewrite with the template `team/rules` and a goal with a new repository and the boilerplate `team/rules` have merged their takeover
- **THEN** both repositories have the same project skills with the same rules, the same OpenSpec rules, guidance and lifecycle, and the same jobs that build and test
- **AND** they differ in the product's name and description, and in parts the goal doesn't need

#### Scenario: Template on another stack
- **WHEN** the template of a rewrite is `o/log-tool`, a program in Go with the skill `cli-design` and without the skill `server-stack`
- **THEN** the rewrite starts as a program in Go that prints the product's title, with a test of that and the skill `cli-design`
- **AND** no gate asks for a client, a server or the skill `server-stack`

#### Scenario: Rule lost
- **WHEN** the pull request leaves out a rule of the template's skill `testing` that isn't about its product, and doesn't say why
- **THEN** its gate fails, and a fix session gets the finding

#### Scenario: Template without an application
- **WHEN** the template has only skills and agent instructions
- **THEN** the gate of the pull request fails with the reason that a rewrite needs an application to start from

### Requirement: OpenSpec workflow of the template
A rewrite SHALL get the template's OpenSpec configuration with its rules, guidance and lifecycle. Only its description of the product SHALL be written anew. It SHALL NOT contain the factory's work branch or process. A template without such a configuration SHALL leave the rewrite with a basic one.

#### Scenario: Configuration taken over
- **WHEN** the `openspec/config.yaml` of the template has four rules for tasks, a guidance on screenshots and the lifecycle action `plan-review-pr`
- **THEN** the one of the rewrite has all of them with the same text, and OpenSpec accepts it
- **AND** its context describes the product of the rewrite and refers to `AGENTS.md` for the stack and the commands
- **AND** it names neither the branch `rewrite` nor the factory

#### Scenario: Template changed its workflow
- **WHEN** the owner adds a rule for tasks to the template, and then adds and starts a new rewrite
- **THEN** the new rewrite has this rule, without a change in the factory

### Requirement: Factory's process in a rewrite
The sessions of a rewrite SHALL follow the repository's instructions, skills and OpenSpec workflow. Where these speak of waiting for a person, the default branch, pull request titles, who merges, or which planning artifacts share a pull request, the factory's process SHALL take precedence: requirements first, then design and tasks, each in its own pull request. Specs SHALL have business logic only.

#### Scenario: Lifecycle written for people
- **WHEN** the lifecycle says to branch from `main`, to write all planning artifacts in one pull request and to stop until a person merges
- **THEN** the requirements session branches from `rewrite` and opens a pull request with only the proposal and the specs
- **AND** the factory merges it after its gates pass, and a new session writes the design and the tasks

#### Scenario: Gates know the process
- **WHEN** the requirements pull request has no design, although the repository's lifecycle asks for all artifacts
- **THEN** no gate reports that as a finding

#### Scenario: Rewrite from an earlier version
- **WHEN** the factory is updated while the rewrite `recipe-box` has an open step pull request
- **THEN** this project continues with it, and its `openspec/config.yaml`, skills and instructions are unchanged

### Requirement: Skills and commands the repository has
The sessions and gates of a rewrite SHALL use the project skills that are in the repository, and the commands in its agent instructions to build, check and test. They SHALL NOT require a skill, folder or command that the repository doesn't have.

#### Scenario: Skill added by the owner
- **WHEN** the owner adds the skill `db` at the checkpoint after the scaffold
- **THEN** the sessions that design, implement and review a change of stored data follow it

#### Scenario: Other commands
- **WHEN** `AGENTS.md` says that the tests run with `go test ./...`
- **THEN** the implementation session and the acceptance gate run the tests with this command

#### Scenario: Test switched off in another layout
- **WHEN** a step of a rewrite adds `it.skip('a')` in `packages/web/a.spec.ts`
- **THEN** the check for disabled tests fails

#### Scenario: Test deleted in another layout
- **WHEN** a step of a rewrite deletes `pkg/server_test.go`
- **THEN** the check for disabled tests fails

### Requirement: Gates of the scaffold
The pull request that takes over the template SHALL pass CI, the OpenSpec validation, the check that nothing deploys, the check for wording of the old application, an independent comparison with the template, an acceptance that runs the application, and the review comments. None of these gates SHALL see the old application.

#### Scenario: Order
- **WHEN** the pull request `factory-bootstrap - scaffold` is gated
- **THEN** its gates are `ci`, `openspec-validate`, `deploy-guard`, `leak-guard`, `plan`, `acceptance` and `comments`, in this order

#### Scenario: Application that doesn't start
- **WHEN** the start command in `AGENTS.md` fails
- **THEN** the acceptance gate fails, and a fix session gets the finding

#### Scenario: Application not tested
- **WHEN** CI is green, but its log doesn't show that the application was built and tested
- **THEN** the gate `plan` fails

### Requirement: Template is only read
The factory SHALL change nothing in the template's repository. Its sessions SHALL see the chosen branch as a separate clone without a connection to GitHub, in the same state for author, gates and fixes, and only until the takeover is merged. While the template can't be cloned, the project SHALL be shown as paused with the reason and tried again.

#### Scenario: Template changes meanwhile
- **WHEN** the template gets a new commit while the takeover pull request is open
- **THEN** its gates compare with the state the author saw

#### Scenario: Template deleted later
- **WHEN** the template is deleted on GitHub after the takeover was merged, and the factory is restarted
- **THEN** the project continues

#### Scenario: Template can't be read
- **WHEN** GitHub answers `Not Found` when the template is to be cloned at the start
- **THEN** the project is shown as paused with this reason, no session starts and no issue is opened
- **AND** it continues by itself once the template can be read

#### Scenario: Start over
- **WHEN** the owner starts the rewrite over
- **THEN** it begins with the stage Scaffold again, from the newest state of the template's branch

### Requirement: Old application on any stack
The stages that read the old application SHALL work whatever its languages, folders and frameworks are. They SHALL find out from the repository where its tests, screens, interfaces and other deliverables are.

#### Scenario: Another layout
- **WHEN** the old application is a Django project with its tests in `shop/tests/` and a command-line import tool in `tools/`
- **THEN** the inventory covers every test in `shop/tests/` and the import tool with an item

#### Scenario: Names shared with the old code
- **WHEN** the old application has the Python class `OrderReminder`, and a step of the rewrite adds a type with this name
- **THEN** the check for wording of the old application passes and lists `OrderReminder` as a hint for the review gate

### Requirement: Names of the old stack per project
Wording that talks about an old application SHALL be rejected in every rewrite. The names of the old stack SHALL be a setting of the project, `leakTerms` in its `project.json`, and SHALL be rejected only there. Without this setting, the checkpoint after the scaffold SHALL say that it can be added. A term that can't be used SHALL fail the check.

#### Scenario: Own terms
- **WHEN** the `project.json` of the rewrite `recipe-box` has `"leakTerms": ["(?i)\\bdjango\\b"]`, and a step adds the comment "Like the Django view"
- **THEN** its gate `leak-guard` fails and names the line and the term

#### Scenario: Stack of another project
- **WHEN** another rewrite without this setting has a template in Django, and a step adds the same comment
- **THEN** its gate `leak-guard` passes

#### Scenario: General wording
- **WHEN** a step of any rewrite adds the comment "Same as in the legacy app"
- **THEN** its gate `leak-guard` fails

#### Scenario: Kept when the project is edited
- **WHEN** the owner changes the planning model of `recipe-box` on the dashboard
- **THEN** its `leakTerms` are unchanged

#### Scenario: Unusable term
- **WHEN** the project has the term `(`
- **THEN** its gate `leak-guard` fails and names the term
