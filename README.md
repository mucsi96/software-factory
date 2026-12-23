# software-factory

An unattended, spec-driven software factory on [OpenCode](https://opencode.ai) and
[OpenSpec](https://github.com/Fission-AI/OpenSpec). It runs a chain of fresh OpenCode sessions
(spec, implement, fix, archive), each opening one small pull request, and a set of quality gates
(deterministic scripts plus independent reviewer agents) that decide whether that pull request merges.

Its first job is to **rewrite [learn-language](https://github.com/mucsi96/learn-language)
(Angular + Java/Spring Boot) on the stack of [film-tracker](https://github.com/mucsi96/film-tracker)
(React + Rust/Axum/Diesel)**, increment by increment, without losing behavior. The rewrite
happens on a `rewrite` branch of learn-language itself, next to the untouched `main`. Nothing
deploys until the whole migration is complete and verified against the legacy database, and
cutover is merging `rewrite` into `main`.

Inspired by [pstack](https://github.com/michael-denyer/pstack-claude)'s *plan, delegate, verify*:
here the planning is OpenSpec, delegation is one fresh OpenCode session per step, and verification
is a gate pipeline that fails closed.

## How it works

```
                       ┌─────────────── bootstrap (once) ───────────────┐
 legacy repo  ───────► │ scaffold ─► inventory (backlog)                │
 (read-only)           └────────────────────────────────────────────────┘
                                             │
             for each backlog item (top to bottom of openspec/migration/FEATURES.md)
                                             ▼
   ┌──────────┐ plan PR ┌───────────┐ step PR ┌───────────┐  ...  ┌──────────┐ archive PR
   │   spec   │───────► │ implement │───────► │ implement │ ────► │ archive  │──────────►
   └──────────┘         └───────────┘         └───────────┘       └──────────┘
        │                     │                     │                   │
        ▼                     ▼                     ▼                   ▼
   gates: ci, spec      gates: ci, deploy-guard, test-guard,        gates: ci,
                        review, parity                              openspec-validate
        │
        ├─ all pass ──► orchestrator squash-merges, next stage starts in a new session
        └─ fail ──────► findings posted on the PR ─► `fix` session (max 3) ─► gates again
                         └─ still failing ─► PR labelled factory:blocked + issue, factory stops
```

- **One repository, two branches.** On its first run the factory creates `rewrite` from `main`
  with one commit that empties the tree (only `LICENSE` stays), because the new app reuses paths
  like `server/`, `client/` and `test/`. The legacy app keeps living on `main`, where you can
  keep working on it. The factory reads it from a separate read-only checkout. Every factory
  branch and pull request is based on `rewrite`. A factory PR opened against `main` by mistake
  is retargeted, and the orchestrator refuses to merge anything that doesn't target `rewrite`.
  Other pull requests (yours, Dependabot's) are ignored.
- **Code owns the control flow, agents own the work.** `src/factory.ts` is a small,
  dependency-free state machine. It decides what happens next from the state of the `rewrite`
  branch (backlog, active OpenSpec change, `tasks.md` checkboxes, open PRs). It is
  restartable at any point and needs no database of its own.
- **One session, one step, one pull request.** Every stage is a new `opencode run --agent
  <stage>` session with clean context. This is the same workflow as film-tracker's
  `openspec/config.yaml` lifecycle (plan PR, then one checkbox per PR, then an archive PR). The
  only difference is that the factory merges instead of a human.
- **Independent gates.** Gates run cheapest first and stop at the first failure.
  - Deterministic: CI must be green; nothing can deploy (every deploy job waits for the
    `DEPLOY_ENABLED` repository variable, which only you set); no tests are skipped or deleted.
  - Agents: a spec gate for plans; a review gate for correctness, data safety, security and the
    skills; a parity gate for ported-test integrity and side-by-side visual parity.
  - Gates may use a different model family than the authors (`models.gate`), so their blind spots differ.
- **Fail closed, stop loudly.** A gate that can't verify something fails. When fixes run out, the
  factory labels the PR, opens an issue (GitHub notifies you) and stops. Merge or close that PR
  (after fixing it yourself if you like), and the next run continues.

## Cost tracking

After every OpenCode session (stage, gate, fix, including failed or timed-out attempts), the
factory reads the session and all of its subagent sessions from the OpenCode API. It appends one
line to `work/costs.jsonl` with the agent, stage, backlog item, PR, model, tokens (input, output,
reasoning, cache read and write) and three measures of what it cost:

- **API-equivalent cost**: tokens × the model's list price per million tokens from OpenCode's
  model catalog, with reasoning priced as output. Subscription models such as `claude-agent/opus`
  have no catalog price of their own, so they take the price of the catalog model with the same
  name ("Claude Opus 5.5"). Anything still unpriced counts as $0 and is flagged. Set or override
  prices under `pricing` in `factory.json`:

  ```json
  "pricing": { "claude-agent/opus": { "input": 4, "output": 20, "cacheRead": 0.2, "cacheWrite": 0 } }
  ```

- **Subscription quota used**: Claude subscriptions (`claude-agent`) send their usage with each
  response, as utilization of the 5-hour and the weekly window. The factory records these readings
  and charges each run the rise in utilization since the previous reading, counting from zero again
  when a window resets. So "120% of a week window" means the migration used 1.2 weeks of your
  subscription. Utilization comes in whole percent, so each run is measured from the previous run's
  last reading when that run ended less than `quota.chainGapMinutes` (90) ago. That way small
  sessions still add up. After a longer gap, a run starts from its own first reading, so your own
  daytime use isn't charged to the factory. The readings cover your whole account, though: anything
  else you run on the subscription during a factory run is counted too.
- **Billed**: what the provider reported as charged (`$0` on subscriptions).

```bash
npm run factory -- costs    # totals, current quota, then by agent, stage, backlog item, model and day
```

`status` shows the running total and the current quota (with reset times). Every gate comment on a
PR shows the cost and quota used by its backlog item so far, and the factory totals. The ledger is
plain JSONL, so you can load it into a spreadsheet. Keep a copy if you delete `work/`.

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

# 1. Review factory.json: repo and branch, models per role, budget, schedule window, gates.

npm run factory -- status   # clones into work/, creates the rewrite branch, shows progress
npm run factory -- once     # one cycle in the foreground, to watch the first stage

# 2. Protect the rewrite branch: PRs only, the new Pipeline check required (it exists after the
#    scaffold PR), no force pushes. No required approvals: the factory merges with your gh identity.
```

## Run

| Command | What it does |
| --- | --- |
| `npm run factory -- run` | Cycles until the backlog is done, the factory is blocked, the budget (`maxCyclesPerRun`, `maxHoursPerRun`) runs out or the schedule window ends. |
| `npm run factory -- once` | Exactly one cycle (one stage or one gate pass), ignoring the window. A stage can take an hour or more; progress is printed as the agent works. |
| `npm run factory -- status` | Bootstrap stages, backlog progress, current change and tasks, total cost, blocked state. |
| `npm run factory -- costs` | The cost report (see [Cost tracking](#cost-tracking)). |
| `npm run factory -- watch` | Follows the current agent session live (tools it runs, what it says), from any terminal. Useful for the nightly runs. |
| `npm run factory -- unblock` | Clears a stop that has no PR attached (for example repeated orchestrator errors), after you fixed the cause. |

Everything is logged: `work/journal.jsonl` (events), `work/costs.jsonl` (cost per agent run),
`work/logs/*.jsonl` (each OpenCode session's event stream), PR comments (every gate report) and the OpenCode sessions themselves (archived by default;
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
factory.json                  the migration: repos, models, prices, budget, schedule, gates per PR kind
src/factory.ts                orchestrator: cycle, stages, gating, merge or fix or block
src/costs.ts                  cost ledger and report
src/{backlog,git,github,opencode,gates,state,pr}.ts
gates/*.sh                    deterministic gates
.opencode/opencode.jsonc      hard permission limits for every factory session
.opencode/agents/factory-*.md the stages and the three agent gates
.opencode/skills/             legacy-parity, factory-gate, target-scaffold,
                              migration-inventory, migration-spec
templates/openspec-config.yaml the target's OpenSpec workflow (film-tracker's, factory-merged)
docs/cutover.md               final database verification and cutover (by hand)
```

At run time the orchestrator clones the repository into `work/target/` (on `rewrite`). Because
that directory is under this repository, OpenCode picks up the factory's agents, skills and permissions from
`.opencode/` without copying them into the target. Inside the target, `.factory/` (git-excluded)
holds the read-only legacy and template checkouts, the gate scripts, the config and the gates'
output. The stack skills the agents follow (Rust, Axum, Diesel, React, shadcn, Playwright,
delivery, architecture, testing) are film-tracker's. The scaffold stage installs them on `rewrite`
exactly as film-tracker pins them.

## Reusing it for another migration

Point `factory.json` at another repository (and migration branch) and template repository. Then
adapt the parts that name learn-language: `templates/openspec-config.yaml` (context) and the
examples in the skills.

## License

MIT
