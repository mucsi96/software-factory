# Design

## Context

See proposal.md for the motivation. What shapes the approach:

- `src/factory.ts` runs one `cycle(ctx)` at a time. All it needs is in `ctx` (config, paths, state),
  and progress comes from the repository, so running several contexts is natural. Agent sessions and
  CI polling are already asynchronous; git, `gh` and gate scripts are synchronous (`spawnSync`).
- `loadConfig` derives every path from one `workDir`. The lock, `opencode.jsonc` firewall and
  dashboard assume one project.
- OpenCode reads configuration from the parent directories of a session's checkout. That is how
  `work/target/` gets the factory's agents (`.opencode/`) and firewall (`work/opencode.jsonc`).
- Test pods are named `<product>-test-<checkout directory name>` in learn-language, with free host
  ports. Every clone named `target` would therefore share a pod name within a product.
- `cycle` retargets any factory-titled pull request with another base, and `reset` deletes branches
  by name pattern. Both assume that the repository has one project.
- film-tracker's CI runs on pull requests to any branch and deploys only from `main`. Its OpenSpec
  lifecycle says to branch from the default branch and wait for a person to merge.
- A factory run is active in this checkout. It reads `ui/`, `gates/`, `templates/` and `.opencode/`
  live, but `src/` only at its start.
- The machine has 15 GB of memory and 36 GB of free disk; the current clone uses 24 GB with caches.

## Goals / Non-Goals

**Goals:**
- The rewrite in progress continues through the update, and its agents, skills and gates behave as
  before.
- Reuse the cycle, gates, fix loop, journal and cost ledger for both workflows.

**Non-Goals:**
- Several projects on one repository, or parallel work within one project.
- A mode where the owner merges every pull request. Checkpoints, pause, and the final pull request
  are the owner's control points.
- Merging the default branch into a goal's work branch automatically. The owner can do it with a
  pull request; conflicts appear in the final one.
- Editing gates, budgets or prices in the dashboard form. They can be overridden in `project.json`.
- Dashboard user accounts.

## Decisions

### 1. One process with one loop per project
`run` starts a supervisor that keeps one `runForever(ctx)` loop per started project and starts or
ends loops as projects are added or removed. The root lock `work/.lock` stays.

*Alternative: a child process per project.* It would isolate crashes, but needs inter-process
coordination for session slots, quota and the dashboard. `cycleSafely` already contains errors.
The cost is that synchronous commands briefly delay other projects. Cloning, the only long one,
becomes asynchronous.

### 2. Configuration: shared defaults plus one file per project
- `factory.json` (tracked) keeps the defaults: models, pricing, quota, budget, schedule, CI, gates per
  workflow, and the new `maxParallelSessions` (2) and `minFreeDiskGb` (10).
- `work/projects/<id>/project.json` (untracked) holds the project, plus optional overrides of
  defaults, merged by key. It is written atomically and reread before each cycle.

Dashboard edits therefore never dirty this checkout, which the OpenSpec gates require to be clean.
*Alternative: a `projects` list in `factory.json`* would do exactly that.

`Config` becomes a union on `workflow`: only `rewrite` has `legacy`, `template` and `product`; only
`goal` has `goal` and `baseBranch`. The compiler then finds code that assumes a rewrite.

### 3. Directory layout

```
work/
  .lock  runtime.json  quota.json  dashboard-token
  archive/                      removed projects
  projects/<id>/
    project.json  state.json  checkpoints.json  journal.jsonl  costs.jsonl  runtime.json
    logs/  archive/             archive: earlier runs of this project (start over)
    opencode.jsonc              generated permissions
    .legacy-sealed/             rewrite only
    factory-<id>/               the target clone, with .factory/ as today
```

The clone's directory name makes pods and other names derived from the checkout unique. The
`factory-` prefix separates them from the owner's clones. Clones are full `gh repo clone`s, not
worktrees or `--reference` clones, which would tie them to another clone.

### 4. One project per repository
This removes a class of problems: whose pull request it is, what a reset may delete, who retargets
what, and shared pods. The repository is compared case-insensitively. After a finished project is
removed, its repository can be used again.

### 5. Generated permissions per project
Before every cycle, the factory writes `work/projects/<id>/opencode.jsonc`: a deny for each other
project's directory (`external_directory`, `read`, `edit`, `glob`, `shell`), plus the rules of
`templates/firewall.opencode.jsonc` for rewrites only. The old `work/opencode.jsonc` must be deleted
on import: as a parent configuration it would deny `origin/main` to every goal project.

These are pattern rules, not a sandbox, the same strength as today's firewall.

### 6. Session slots, quota and disk
- A first-in, first-out semaphore wraps `runAgent`, so stages, fixes and agent gates all take a slot;
  the CI gate and script gates don't. The wait before a retry releases the slot. Waiting is
  journaled (`session-queued`, `session-started`), and `bottlenecksOf` treats it as waiting time.
- `pauseReason` uses the newest reading across all ledgers. The quota is checked again whenever a
  session gets its slot, because another project can reach the limit while it queues or during a
  cycle. That wait holds no slot and is journaled as `paused`.
- `work/quota.json` holds, per window, the rises already charged (from, to, last reading). A finishing
  session is charged only for the parts of its rise not in there, then adds them; a new window starts
  at zero. Today's rule for gaps longer than `chainGapMinutes` still applies. The total is right, while
  the split favors whichever session finishes first. An exact split would need the live readings of
  every overlapping session. *Alternative: only the highest utilization charged.* It loses the start
  of a long session after a gap when a shorter one that began later finishes first.
- Free space is checked with `statfs` before cloning and before each session. Low space is a wait
  with a reason, like the quota pause, not a block.

### 7. Workflows as data
`src/workflows.ts` defines each workflow's bootstrap stages, item stages (agent, prompt, pull request
kind, done check) and backlog file. `cycle` walks this list instead of the current chain of `if`s.

| | rewrite | goal |
| --- | --- | --- |
| bootstrap | scaffold, inventory | roadmap |
| per item | requirements, plan, step…, archive | plan, step…, archive |
| list of items | `openspec/backlog.md` | `openspec/roadmaps/<id>.md` |
| new branch | from the legacy ref, emptied | from the base branch, unchanged |

Both lists use the same line format, so `readBacklog` and `prKind` are reused; `prKind` gains
`roadmap`. The goal's file is named after the project because a repository can already contain a
finished backlog. The roadmap agent continues after the highest item ID in the repository.

### 8. Separate agents for goal projects
New `factory-goal-*` agents (roadmap, plan, implement, archive, fix, plan gate, review gate,
acceptance gate) share a new `goal-delivery` skill. The existing agents name the clean-room rules, a
Rust and React stack and the leak guard throughout, and the running factory reads them live.
*Alternative: make them generic.* That risks the rewrite in progress to save some repetition.

Every prompt states the work branch, the pull request title, that the factory merges, and that these
override the repository's lifecycle text. The goal text is included as the owner's goal.

`test-guard.sh` gets an option that reports deleted tests without failing, and in that mode checks the
whole diff rather than learn-language's folders. Without the option it behaves as today. `deploy-guard`
and `leak-guard` aren't used: the default work branch doesn't deploy, and working on the default
branch is a confirmed choice.

### 9. Final pull request
When all items are done, the orchestrator opens `factory - <id> complete` itself, without an agent.
`prKind` doesn't match that title, so the factory never gates or merges it. A completed project is
polled at `blockedPollMinutes` and continues if items are added.

### 10. Dashboard
- `/api/projects` lists summaries; everything else moves to `/api/projects/<id>/…`. Pages use
  `#/projects/<id>`. It stays one HTML file without dependencies.
- If `/api/projects` returns 404, the page asks for a restart. This covers the time between merging
  the new page and restarting the old process.
- **Token**: 32 random bytes in `work/dashboard-token` (mode 0600), printed at the start of `run`, sent
  in a header, compared in constant time and kept in the browser's local storage. Today someone on
  the LAN can pause, resume or reset the factory. With project configuration they could have agents run
  any instructions on this machine, so the `x-factory` header alone is no longer enough.
- User text is escaped in HTML and passed to `gh` and `git` as arguments, never through a shell. IDs,
  repositories and refs are checked against strict patterns first, because they become paths and
  arguments.

## Risks / Trade-offs

- [Disk fills up: 36 GB free, 24 GB for the current project] → `minFreeDiskGb`; removal deletes the
  clone. A second Rust project may still need the owner to free space first.
- [Memory: two pods and two builds in 15 GB] → 2 sessions by default; set `maxParallelSessions` to 1
  to alternate.
- [Quota runs out sooner] → shared pause limits. There are no priorities between projects.
- [A repository's test setup uses fixed ports or names, so it collides with the owner's own pod] →
  can't be solved from outside; the README names it as a requirement for a project's repository.
- [A goal's work branch drifts from the default branch] → the owner merges it in when needed.
- [A repository without CI on its pull requests blocks at the `ci` gate] → intended (fail closed); the
  gate list can be overridden in `project.json`.
- [Losing `work/` now also loses project definitions] → they are short; branches and roadmaps are on
  GitHub.
- [Token over plain HTTP on the LAN] → accepted; it stops casual access, not someone who can read the
  traffic.

## Migration Plan

1. The code is merged while the old process keeps running. `factory.json` keeps today's rewrite
   fields, because the import reads them.
2. The owner stops the factory with `Ctrl+C` and starts it again. If the lock's process is alive, the
   new version refuses to start.
3. The import stops the clone's test pod, writes `project.json` (ID from `product.name`), moves each
   entry of `work/` that still exists to its new place, and deletes `work/opencode.jsonc`. These are
   renames on one file system, so they are fast and each is atomic. After an interruption, the next
   start moves what is left.
4. After the owner has restarted, the last task removes the rewrite fields from `factory.json`. If old
   files are found and those fields are missing, the start fails with instructions.

**Rollback** before a second project exists: stop, move the entries back, rename the clone to `target`,
and check out the previous commit. The README describes this until the last task removes it.
