# Spec Delta

## MODIFIED Requirements

### Requirement: Access token for configuration
Adding, editing, removing and resetting projects over the dashboard, listing the repositories of the factory's GitHub login, and dictating SHALL require an access token that the factory generates and shows only in its terminal. Viewing, pausing and resuming projects SHALL work without it. The token SHALL never appear in dashboard responses or logs.

#### Scenario: Change without a token
- **WHEN** a browser on the LAN submits a new project without the token
- **THEN** the request is refused, nothing is saved, and the dashboard asks for the token

#### Scenario: Token remembered
- **WHEN** the owner has entered the correct token once in a browser
- **THEN** later changes from that browser don't ask again, also after a factory restart

#### Scenario: Repositories without a token
- **WHEN** a browser on the LAN asks for the list of repositories without the token or with a wrong one
- **THEN** the request is refused, the answer names no repository, and GitHub is not asked
