# Spec Delta

## ADDED Requirements

### Requirement: Design system of the boilerplate
With the application, the pull request SHALL bring the boilerplate's design system unchanged: its design rules and the theme files they refer to. Only the product's name SHALL be replaced. Without the application, it SHALL stay behind.

#### Scenario: Design rules taken over
- **WHEN** `team/rules` has `DESIGN.md` and `design/shadcn-theme.css`, and its application is taken over
- **THEN** `o/film-search` has both at the same path with the same colors, and its layout uses them

#### Scenario: Goal names another stack
- **WHEN** the goal says "Use Python and Django.", so no application is taken over
- **THEN** neither file is in `o/film-search`
