# Proposal

## Why

The factory can build exactly one thing: the rewrite described in `factory.json`, in one work
directory, in one loop. Most of its waiting is for CI, so it could work on other repositories in the
meantime. Most repositories also don't need a rewrite. They need a larger goal delivered as a series
of ordinary OpenSpec changes.

## What Changes

- The factory works on several **projects** at the same time, one repository each. They share the
  subscription quota and a limit on parallel agent sessions. A blocked or paused project doesn't stop
  the others.
- Projects are added, edited, started, paused and removed on the **dashboard**, without editing files
  or restarting.
- A project follows one of two workflows:
  - **rewrite**: today's clean-room rebuild, unchanged (scaffold, inventory, requirements, design,
    steps, archive, behind the information firewall);
  - **goal**: a larger goal, described in plain text, for an existing repository. The factory writes
    a roadmap of small OpenSpec changes and delivers them one by one (plan, steps, archive), using
    that repository's own stack, skills and OpenSpec configuration.
- Goal projects merge into their own branch by default. When the roadmap is complete, the factory
  opens a final pull request to the default branch and leaves it for the owner to merge.
- Every project gets **clones the factory creates itself**, under `work/projects/<id>/`. It never
  uses, changes or needs the owner's clones elsewhere on the machine.
- The rewrite in progress is imported as the first project, with its state, history, costs and clone.
- **BREAKING**: `run` no longer exits when a backlog is complete. It keeps serving the dashboard and
  the other projects until it is stopped.
- **BREAKING**: with more than one project, commands that change something need `--project <id>`.
- **BREAKING**: files under `work/` move to `work/projects/<id>/`.
- Changing project configuration on the dashboard requires an access token, because it decides what
  unattended agents do and the dashboard is reachable from the LAN.

## Capabilities

### New Capabilities

- `project-configuration`: what a project is, and how the owner adds, edits, removes and authorizes
  projects.
- `project-workspaces`: the clones and files the factory owns per project, their isolation, and the
  import of the existing installation.
- `parallel-execution`: running projects side by side with shared limits and isolated failures.
- `goal-workflow`: delivering a larger goal in an existing repository as a roadmap of OpenSpec changes.
- `project-dashboard`: seeing and steering several projects on the dashboard and the command line.

### Modified Capabilities

None. The factory has no specs yet; the rewrite workflow keeps its behavior.

## Impact

- **Code**: `src/config.ts`, `src/factory.ts`, `src/git.ts`, `src/ui.ts`, `src/costs.ts`,
  `src/runtime.ts`, `src/reset.ts`, `src/progress.ts`, `src/pipeline.ts`, `src/pr.ts`,
  `src/gates.ts`, `src/opencode.ts`, `ui/index.html`, `gates/test-guard.sh`.
- **New agents and skill** for goal projects in `.opencode/`. The existing rewrite agents and skills
  don't change, so the run in progress isn't affected.
- **Data**: `work/` changes layout once, on the first start of the new version. `factory.json` becomes
  the shared defaults.
- **Machine**: every project needs disk space for its clone and build caches (the current one uses
  24 GB) and memory for its test pod.
- **Dependencies**: none added.
