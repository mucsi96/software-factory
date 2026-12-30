# repository-creation Specification

## Purpose

Lets the owner start a goal without a repository: the factory creates one on GitHub when the project is started
for the first time, ready for its pull requests and checks.

## Requirements

### Requirement: Choose a new repository
In the form for a new goal project, the Repository field SHALL offer "Create a new repository" as its first choice, also when the repositories can't be listed. With it, the form SHALL say what will be created, and SHALL NOT ask for a base branch. It SHALL NOT be offered for a rewrite or when editing a project.

#### Scenario: First choice
- **WHEN** the owner chooses the workflow Goal and clicks the empty Repository field, and the login can push to `o/film-tracker` and `o/notes`
- **THEN** the list is "Create a new repository", `o/film-tracker`, `o/notes`

#### Scenario: Chosen
- **WHEN** the owner chooses "Create a new repository"
- **THEN** the field shows this text and says that a private repository, named like the project's ID, is created when the project is started
- **AND** the field "Base branch" is not shown, and is back when the owner enters `o/film-tracker` instead

#### Scenario: Without a list
- **WHEN** the browser doesn't know the access token, or GitHub can't be asked for the repositories
- **THEN** the list has only "Create a new repository", and it can be chosen

#### Scenario: Rewrite
- **WHEN** the owner has chosen "Create a new repository" for a goal and changes the workflow to Rewrite
- **THEN** the Repository field is empty and its list doesn't have this choice
- **AND** the choice is there again after changing back to Goal

#### Scenario: Request for a rewrite
- **WHEN** a request to add a rewrite asks for a new repository
- **THEN** it is rejected at the repository with the expected format `owner/name`, and no project is created

#### Scenario: Running factory older than the page
- **WHEN** the owner chooses "Create a new repository" and the running factory process doesn't know it
- **THEN** the field says that the factory needs a restart for it

### Requirement: Nothing on GitHub before the first start
Adding a project with a new repository SHALL create nothing on GitHub. The repository SHALL belong to the factory's GitHub login and be named like the project's ID, with `main` as the base branch. Until the first start, the owner SHALL be able to choose an existing repository instead.

#### Scenario: Project added
- **WHEN** the login is `o`, the owner adds a goal project with a new repository and the model answers `film-search`
- **THEN** the project `film-search` waits to be started, with the repository `o/film-search`, the base branch `main` and the work branch `factory/film-search`
- **AND** GitHub has no repository `o/film-search`

#### Scenario: Another base branch
- **WHEN** a request to add a project with a new repository sets the base branch to `develop`
- **THEN** it is rejected at the base branch, with the reason that a new repository starts with `main`

#### Scenario: Goal changed before the start
- **WHEN** the owner changes only the goal of that project
- **THEN** the change is saved although `o/film-search` doesn't exist, and the repository is still to be created

#### Scenario: Existing repository before the start
- **WHEN** the owner changes the repository of that project to `o/film-tracker`, which exists
- **THEN** it is checked like for any project, and the first start creates no repository

### Requirement: Created at the first start
At the first start of such a project, the factory SHALL create the repository as a private one, with one commit on `main` that has a README and a check. The check SHALL run on every pull request, whatever its base branch. Then the project SHALL continue like every goal project.

#### Scenario: First start
- **WHEN** the owner starts `film-search`
- **THEN** GitHub has the private repository `o/film-search`, whose default branch `main` has one commit with `README.md` and `.github/workflows/check.yml`
- **AND** the work branch `factory/film-search` is created from it, and the session for the roadmap starts

#### Scenario: Check on a pull request
- **WHEN** a pull request against `factory/film-search` is opened
- **THEN** the check runs, and passes if no file has the markers of an unresolved merge conflict

#### Scenario: Restart
- **WHEN** the factory is restarted after the repository was created
- **THEN** the project continues with it and creates nothing

#### Scenario: Repository deleted later
- **WHEN** the owner deletes `o/film-search` on GitHub after it was created
- **THEN** the factory doesn't create it again

### Requirement: Creation fails
If the repository can't be created, the project SHALL be shown as paused with the reason, and the factory SHALL try again by itself, continuing where it stopped. It SHALL NOT create a second repository, and SHALL NOT use one that existed before. The other projects SHALL go on, and the project SHALL be removable meanwhile.

#### Scenario: GitHub refuses
- **WHEN** GitHub answers `Resource not accessible` to the creation of `o/film-search`
- **THEN** the overview and the project's page show the project as paused, with this reason
- **AND** nothing is cloned and no agent session starts

#### Scenario: First commit not pushed
- **WHEN** the repository was created but pushing its first commit failed, and the push works at the next try
- **THEN** the repository gets its first commit, and there is still only one

#### Scenario: Interrupted after the push
- **WHEN** the factory is stopped after the push, before it has recorded it, and is started again
- **THEN** the project continues with that repository, whose `main` still has one commit

#### Scenario: Name taken since the project was added
- **WHEN** the owner creates a repository `o/film-search` by hand after adding the project and before starting it
- **THEN** the project is paused, with the reason that `o/film-search` exists and isn't the factory's
- **AND** nothing is pushed to it
- **AND** after the owner has renamed it to `o/films`, the factory creates `o/film-search`

### Requirement: Repository on the project's page
A project's page SHALL link its repository on GitHub. While the repository is still to be created, the page SHALL say so instead of linking it.

#### Scenario: Before the start
- **WHEN** the owner opens the page of `film-search` before its first start
- **THEN** it says that the private repository `o/film-search` is created at the start, without a link to it

#### Scenario: After the start
- **WHEN** the repository was created
- **THEN** the page links `https://github.com/o/film-search`

#### Scenario: Existing repository
- **WHEN** a project works on `o/film-tracker`, which existed before
- **THEN** its page links `https://github.com/o/film-tracker`, also before the start

### Requirement: Repository is kept
Starting the project over and removing it SHALL leave the repository on GitHub. After starting over, the project SHALL continue with the same repository.

#### Scenario: Start over
- **WHEN** the owner starts `film-search` over and lets it continue
- **THEN** its work branch is created again from `main` of `o/film-search`, and no repository is created

#### Scenario: Remove the project
- **WHEN** the owner removes `film-search` after its repository was created
- **THEN** `o/film-search` is still on GitHub
- **AND** a later project with a new repository, for which the model answers `film-search`, gets the ID `film-search-2`
