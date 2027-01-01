# Proposal

## Why

A rewrite and a goal in a new repository both start by taking over the way of working of an existing repository, but by two separate sets of rules. The rewrite's
rules are written for film-tracker alone: a fixed list of skills and files, and the factory's own copy of film-tracker's OpenSpec workflow, which no longer matches
the original. Its takeover pull request is also checked less. So two projects with the same source repository develop by different rules.

## What Changes

The source repository (a rewrite's template, a goal's boilerplate) decides the stack, the skills, the agent instructions, the CI pipeline, the deployment and the OpenSpec workflow, in both workflows.

- **One set of takeover rules** for both, in one skill. It replaces the skill `target-scaffold` and the section "A boilerplate" of `goal-delivery`. An application that is set up without a boilerplate is held to the same list of what a repository needs.
- **BREAKING: a new rewrite gets the template's OpenSpec configuration**, not the factory's. `templates/openspec-config.yaml` goes. What only the factory's rewrite sessions need moves into what they are told: the work branch, who merges,
  separate pull requests for requirements and plan, and specs with business logic only.
- **The same gates for both takeover pull requests**: CI, OpenSpec validation, nothing deploys, comparison with the source, a run of the application, and review comments. A rewrite's keeps the check for wording of the old application.
- **Rewrite sessions follow the skills and commands the repository has**, instead of a list of film-tracker's. The check for disabled tests covers any folder layout.
- **The deployment check looks at every job.** Today one switched-off job makes a whole workflow file pass. It also knows jobs that publish packages, images or releases.
- **The deployment check also guards the steps of a goal in a repository the factory created**, as it does for a rewrite.
- **The template is cloned like a boilerplate**: one state for author and gates, no connection to GitHub, and gone once it is taken over.
- **A design system comes along in both**, unchanged.

Unchanged: the information firewall and the clean-room rules of rewrites, goals in existing repositories, and what rewrites and goals have already taken over. `learn-language` keeps its configuration.

## Capabilities

### New Capabilities

- `rewrite-workflow`: how a rewrite takes over its template, which gates check that, and how its sessions follow the repository's own rules.
- `deployment-guard`: which pull requests are checked for jobs that deploy or publish, and what such a job must wait for.

### Modified Capabilities

- `project-boilerplate`: the boilerplate's design system is taken over unchanged.

## Impact

- `.opencode/skills/`: new `project-foundation`; `target-scaffold` is deleted; `goal-delivery`, `clean-room`, `feature-design`, `requirements-extraction` change.
- `.opencode/agents/`: the rewrite's scaffold, design, implement, fix and gate agents; the goal agents that take over a boilerplate or set up an application.
- `gates/deploy-guard.sh`, `gates/test-guard.sh`, `factory.json` (gates), `templates/openspec-config.yaml` (deleted).
- `src/workflows.ts`, `src/factory.ts`, `src/git.ts`, `src/projects.ts`, `src/checkpoints.ts`, with their tests; one hint in `ui/index.html`; the README.
- In a new repository whose owner has set `DEPLOY_ENABLED` to `true`, further steps of the same project fail their gates until it is unset.
