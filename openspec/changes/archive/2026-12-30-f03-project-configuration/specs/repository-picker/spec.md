# Spec Delta

## ADDED Requirements

### Requirement: Choose an entry with mouse, keyboard or touch
A click or tap on an entry SHALL put its `owner/name` into the field and close the list. Arrow Down and Arrow Up SHALL mark an entry, Enter SHALL choose the marked one, and Escape SHALL close the list. The field, the list and the marked entry SHALL be announced to screen readers.

#### Scenario: Choose with the mouse or a finger
- **WHEN** the owner clicks or taps `team/shop` in the open list
- **THEN** the field has `team/shop`, the list is closed and nothing is saved yet

#### Scenario: Choose with the keyboard
- **WHEN** the list shows `o/film-tracker`, `team/shop`, `o/notes` and the owner presses Arrow Down twice and Enter
- **THEN** the field has `team/shop`, the list is closed and the form is not submitted

#### Scenario: Ends of the list
- **WHEN** the last entry is marked and the owner presses Arrow Down
- **THEN** the last entry stays marked

#### Scenario: Close without choosing
- **WHEN** the owner has typed `fil` and presses Escape while the list is open
- **THEN** the list closes, the field still has `fil` and the form stays open

## REMOVED Requirements

### Requirement: Choose with mouse, keyboard or touch
**Reason**: One of its scenarios was about the confirmation for working on the default branch, which is gone. Everything else is unchanged in "Choose an entry with mouse, keyboard or touch".
**Migration**: None.
