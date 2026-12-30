# Spec Delta

## MODIFIED Requirements

### Requirement: Open the list before typing
In the form for a new project, for both workflows, a click on the Repository field or moving to it with the keyboard SHALL open the list. An empty field SHALL show the whole list, each repository with its name and the day of its last push; for a goal, "Create a new repository" comes first. Leaving the field SHALL close the list and keep its text.

#### Scenario: Click on the empty field
- **WHEN** the owner opens the form, which begins with the workflow Rewrite, and clicks the empty Repository field
- **THEN** the list is open with `o/film-tracker`, the repository pushed to last, at the top
- **AND** no entry is chosen and the field is still empty
- **AND** for a goal, `o/film-tracker` is the second entry, after "Create a new repository"

#### Scenario: Reach the field with the keyboard
- **WHEN** the owner moves to the empty Repository field with Tab
- **THEN** the list is open
- **AND** a further Tab closes it and moves to the next field

#### Scenario: Opened before the list has arrived
- **WHEN** the owner clicks the field while GitHub is still being asked
- **THEN** the field says that the repositories are being loaded, and accepts typing
- **AND** the entries matching what was typed appear when they arrive, without another click

#### Scenario: Change the workflow
- **WHEN** the owner has chosen `o/film-tracker` for a rewrite and changes the workflow to Goal
- **THEN** the Repository field still has `o/film-tracker`, and a click on it opens the list there too

#### Scenario: Focus after a rejection
- **WHEN** saving is rejected because of the repository and the form moves the focus to the Repository field
- **THEN** the reason is visible and not covered by the list, which opens on the next click or keystroke

### Requirement: Narrow the list by typing
Typing SHALL reduce the list to the repositories whose `owner/name` contains the typed text anywhere, ignoring case and surrounding spaces, in unchanged order. "Create a new repository" SHALL stay if its own text contains the typed text.

#### Scenario: Part of the name
- **WHEN** the list is `o/film-tracker`, `team/shop`, `o/old-films`, `o/notes` and the owner types `FILM`
- **THEN** the list shows `o/film-tracker`, `o/old-films`

#### Scenario: Part of the owner
- **WHEN** the list is `o/film-tracker`, `team/shop`, `o/notes` and the owner types `team/`
- **THEN** the list shows only `team/shop`

#### Scenario: Text removed
- **WHEN** the owner deletes everything that was typed
- **THEN** the whole list is shown again

#### Scenario: New repository while typing
- **WHEN** a goal's list is "Create a new repository", `o/film-tracker`, `o/news` and the owner types `new`
- **THEN** the list shows "Create a new repository", `o/news`
- **AND** with `film` it shows only `o/film-tracker`

### Requirement: Plain text when the list is not available
When the repositories can't be loaded, the Repository field SHALL say why and SHALL keep working as a text field, so that a project can still be added. A later click on the field SHALL try again. For a goal, "Create a new repository" SHALL stay available as the only entry.

#### Scenario: Browser without the access token
- **WHEN** a browser that doesn't know the access token opens the form
- **THEN** no repository name is shown, for a rewrite no list either, and no token dialog opens by itself
- **AND** the field offers to enter the access token to choose from a list

#### Scenario: Access token entered at the field
- **WHEN** the owner uses that offer and enters the correct token
- **THEN** the list opens, what was typed in the form is kept, and saving doesn't ask for the token again

#### Scenario: GitHub can't be asked
- **WHEN** GitHub answers the request for the repositories with an error
- **THEN** the field says that GitHub can't be asked for the repositories and that the name can be typed as `owner/name`
- **AND** a click on the field after GitHub has recovered opens the list

#### Scenario: Running factory older than the page
- **WHEN** the running factory process doesn't know the request for the repositories
- **THEN** the field says that the list needs a restart of the factory, and a typed repository can be saved

#### Scenario: Nothing to choose from
- **WHEN** GitHub answers and no repository qualifies for the list
- **THEN** the field says that there is no repository to choose and that a name can be typed
