# Spec Delta

## Purpose

Makes sure that nothing the factory merges into a repository it set up can deploy or publish before the owner switches that on.

## ADDED Requirements

### Requirement: Every deploying job is switched off
The check SHALL fail if a job in a GitHub Actions workflow deploys, or publishes a package, an image or a release, without waiting for the repository variable `DEPLOY_ENABLED` to be `true`. The condition SHALL be on the job, or on each of its steps that deploys or publishes. The finding SHALL name the file and the job.

#### Scenario: One of two jobs switched off
- **WHEN** `pipeline.yml` has the job `publish` with the condition `vars.DEPLOY_ENABLED == 'true'` and the job `deploy`, which runs `kubectl apply`, without it
- **THEN** the check fails and names `pipeline.yml` and `deploy`, and not `publish`

#### Scenario: Publishing
- **WHEN** a job without the condition runs `docker push`, `npm publish` or `gh release create`, or creates a release with an action
- **THEN** the check fails and names the job

#### Scenario: Job that also tests
- **WHEN** the job `build` tests the application on every pull request, and only its step that pushes the image has the condition
- **THEN** the check passes

#### Scenario: Condition only in a comment
- **WHEN** a comment mentions `vars.DEPLOY_ENABLED == 'true'`, but the deploying job has no such condition
- **THEN** the check fails

#### Scenario: Image built for a test
- **WHEN** a job builds an image without pushing it
- **THEN** the check passes

#### Scenario: Condition that lets others through
- **WHEN** the condition of a deploying job is `vars.DEPLOY_ENABLED == 'true' || github.ref == 'refs/heads/main'`
- **THEN** the check fails

### Requirement: Where deployment is checked
The check SHALL guard the takeover pull request and every step pull request of a rewrite, and of a goal in a repository that the factory created. It SHALL NOT guard a goal in a repository that existed before.

#### Scenario: Step in a new repository
- **WHEN** a step of `film-search`, whose repository the factory created, adds a job that publishes an image without the condition
- **THEN** its gate `deploy-guard`, right after `ci`, fails, and a fix session gets the finding

#### Scenario: Existing repository
- **WHEN** a goal works on `o/film-tracker`, which existed before and deploys from `main`
- **THEN** its step pull requests have no gate `deploy-guard`

#### Scenario: Own list of gates
- **WHEN** the `project.json` of `film-search` has its own list of gates for steps
- **THEN** this list counts as it is

#### Scenario: Switched on too early
- **WHEN** the owner has set `DEPLOY_ENABLED` to `true`, adds an item to the finished project `film-search`, and its first step is gated
- **THEN** the check fails and says to unset the variable until the work is done
