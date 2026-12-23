# software-factory

An unattended, spec-driven software factory on [OpenCode](https://opencode.ai) and
[OpenSpec](https://github.com/Fission-AI/OpenSpec). It runs a chain of fresh OpenCode sessions
(spec, implement, fix, archive), each opening one small pull request, and a set of quality gates
(deterministic scripts plus independent reviewer agents) that decide whether that pull request merges.

Its first job is to **rewrite [learn-language](https://github.com/mucsi96/learn-language)
(Angular + Java/Spring Boot) on the stack of [film-tracker](https://github.com/mucsi96/film-tracker)
(React + Rust/Axum/Diesel)**, increment by increment, without losing behavior and without
touching the production database's schema or data.

Inspired by [pstack](https://github.com/michael-denyer/pstack-claude)'s *plan, delegate, verify*:
here the planning is OpenSpec, delegation is one fresh OpenCode session per step, and verification
is a gate pipeline that fails closed.

## How it works

```
                       ┌─────────────── bootstrap (once) ───────────────┐
 legacy repo  ───────► │ scaffold ─► db-baseline ─► inventory (backlog) │
 (read-only)           └────────────────────────────────────────────────┘
                                             │
             for each backlog item (top to bottom of openspec/migration/FEATURES.md)
                                             ▼
   ┌──────────┐ plan PR ┌───────────┐ step PR ┌───────────┐  ...  ┌──────────┐ archive PR
   │   spec   │───────► │ implement │───────► │ implement │ ────► │ archive  │──────────►
   └──────────┘         └───────────┘         └───────────┘       └──────────┘
        │                     │                     │                   │
        ▼                     ▼                     ▼                   ▼
   gates: ci, spec      gates: ci, deploy-guard, migration-guard,   gates: ci,
                        schema-diff, test-guard, review, parity     openspec-validate
        │
        ├─ all pass ──► orchestrator squash-merges, next stage starts in a new session
        └─ fail ──────► findings posted on the PR ─► `fix` session (max 3) ─► gates again
                         └─ still failing ─► PR labelled factory:blocked + issue, factory stops
```

- **Code owns the control flow, agents own the work.** `src/factory.ts` is a small,
  dependency-free state machine. It decides what happens next from the state of the target
  repository's `main` (backlog, active OpenSpec change, `tasks.md` checkboxes, open PRs). It is
  restartable at any point and needs no database of its own.
- **One session, one step, one pull request.** Every stage is a new `opencode run --agent
  <stage>` session with clean context. This is the same workflow as film-tracker's
  `openspec/config.yaml` lifecycle (plan PR, then one checkbox per PR, then an archive PR). The
  only difference is that the factory merges instead of a human.
- **Independent gates.** Gates run cheapest first and stop at the first failure.
  - Deterministic: CI must be green; nothing can deploy; migrations are append-only and
    non-destructive; the schema equals the legacy one; no tests are skipped or deleted.
  - Agents: a spec gate for plans; a review gate for correctness, data safety, security and the
    skills; a parity gate for ported-test integrity and side-by-side visual parity.
  - Gates may use a different model family than the authors (`models.gate`), so their blind spots differ.
- **Fail closed, stop loudly.** A gate that can't verify something fails. When fixes run out, the
  factory labels the PR, opens an issue (GitHub notifies you) and stops. Merge or close that PR
  (after fixing it yourself if you like), and the next run continues.

## Protecting the database

The new app must run on the production database the legacy app uses today. Five layers protect it:

1. **Frozen goldens.** The `db-baseline` stage runs the legacy Liquibase changelog in Podman and
   commits the resulting schema and seed rows (including sequence positions) as
   `parity/legacy-schema.sql` and `parity/legacy-seed.sql`. Agents cannot edit them, and the
   migration guard rejects any change to them.
2. **`schema-diff` gate**, on every PR. It runs the target's Diesel migrations twice: on an empty
   database, where they must build exactly the golden schema and seed rows, and on a simulated
   production database (golden schema and data plus Liquibase's tables), where they must change
   **nothing**. A migration that re-seeds, alters or drops anything fails.
3. **`migration-guard` gate.** Merged migrations are never edited. No `down.sql`, `DROP`,
   `TRUNCATE`, `DELETE`, `UPDATE … SET`, `RENAME` or column type changes.
4. **Data-format parity through the legacy tests.** Ported legacy E2E tests arrange data with the
   legacy SQL and keep their database assertions. That proves the new app reads and writes the
   legacy formats (JSON shapes, enum strings, timestamps). The parity gate rejects weakened ports.
5. **Nothing deploys.** Every deploy-capable workflow job must be gated by
   `vars.DEPLOY_ENABLED == 'true'` (`deploy-guard`). Agents can't set variables, run `helm`,
   `kubectl`, `az` or deploy scripts, or merge (`.opencode/opencode.jsonc`). Cutover is a short
   human runbook with a rehearsal on a restored backup: [docs/cutover.md](docs/cutover.md).

## Not repeating the last rollback

learn-language's earlier React migration was rolled back over visual regressions
(`docs/stack-rollback.md` there). Every UI step therefore attaches **legacy versus new**
screenshot pairs at desktop and phone size. The parity gate compares information, controls, texts,
states and layout, and fails on missing content or broken layouts. Styling may differ, because
the new design system is shadcn/ui themed from film-tracker's `DESIGN.md`.

## Setup (once)

Requirements: Node 24+, `opencode` (logged in to your model provider), `openspec`, `gh` (logged
in), `podman`, `git`, plus the target stack's toolchains (Rust, Node) for the agents to build and test with.

```bash
git clone https://github.com/mucsi96/software-factory && cd software-factory
npm install            # only TypeScript, for `npm run typecheck`

# 1. The target repository, empty.
gh repo create mucsi96/learn-language-next --public

# 2. Protect main: PRs only, the Pipeline check required, no force pushes. (No required approvals:
#    the factory merges with your gh identity.)

# 3. Review factory.json: repos, models per role, budget, schedule window, gates.

npm run factory -- status   # clones the repos into work/ and shows progress
npm run factory -- once     # one cycle in the foreground, to watch the first stage
```

## Run

| Command | What it does |
| --- | --- |
| `npm run factory -- run` | Cycles until the backlog is done, the factory is blocked, the budget (`maxCyclesPerRun`, `maxHoursPerRun`) runs out or the schedule window ends. |
| `npm run factory -- once` | Exactly one cycle (one stage or one gate pass), ignoring the window. |
| `npm run factory -- status` | Bootstrap stages, backlog progress, current change and tasks, blocked state. |
| `npm run factory -- unblock` | Clears a stop that has no PR attached (for example repeated orchestrator errors), after you fixed the cause. |

Everything is logged: `work/journal.jsonl` (events), `work/logs/*.log` (each OpenCode session's
output), PR comments (every gate report) and the OpenCode sessions themselves (archived by default;
set `opencode.archiveSessions` to `false` to see them in the session list).

### Schedule

Run it unattended at night with a systemd user timer. It stops at `schedule.windowEnd`, so you can
use the machine and your model quota during the day:

```bash
mkdir -p ~/.config/systemd/user
cp systemd/software-factory.* ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now software-factory.timer
loginctl enable-linger "$USER"   # run even when you're not logged in
```

## Layout

```
factory.json                  the migration: repos, db, models, budget, schedule, gates per PR kind
src/factory.ts                orchestrator: cycle, stages, gating, merge or fix or block
src/{backlog,git,github,opencode,gates,state}.ts
gates/*.sh                    deterministic gates (and the legacy schema capture)
.opencode/opencode.jsonc      hard permission limits for every factory session
.opencode/agents/factory-*.md the stages and the three agent gates
.opencode/skills/             legacy-parity, factory-gate, target-scaffold, db-baseline,
                              migration-inventory, migration-spec
templates/openspec-config.yaml the target's OpenSpec workflow (film-tracker's, factory-merged)
docs/cutover.md               the human cutover runbook
```

At run time the orchestrator clones the target into `work/<target>/`. Because that directory is
under this repository, OpenCode picks up the factory's agents, skills and permissions from
`.opencode/` without copying them into the target. Inside the target, `.factory/` (git-excluded)
holds the read-only legacy and template checkouts, the gate scripts, the config and the gates'
output. The stack skills the agents follow (Rust, Axum, Diesel, React, shadcn, Playwright,
delivery, architecture, testing) are film-tracker's. The scaffold stage installs them into the
target exactly as film-tracker pins them.

## Reusing it for another migration

Point `factory.json` at another legacy repository, template repository and database schema. Then
adapt the parts that name learn-language: `templates/openspec-config.yaml` (context) and the
examples in the skills.

## License

MIT
