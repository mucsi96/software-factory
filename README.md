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
   gates: ci,           gates: ci, comments, deploy-guard,          gates: ci, comments,
   comments, spec       test-guard, review, parity                  openspec-validate
        │
        ├─ all pass ──► orchestrator merges (always a merge commit, never squash or rebase), deletes the branch, next stage starts in a new session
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
- **Every step is a new, clean session.** Each stage, each implementation step, each gate and each
  fix is its own `opencode run` (no `--session`, `--continue` or `--fork`), so it starts with empty
  context and one prompt. A retry is a new session too. The only child sessions are subagents an
  agent starts itself. Before every session the orchestrator also resets the workspace: it fetches
  and hard-resets the checkout to the merged `rewrite` (or checks out the PR being gated or fixed)
  and removes untracked files. It also stops the checkout's test pod in case a killed session left
  one running. Two things persist on purpose: gitignored build caches (`node_modules`,
  `server/target`), and `.factory/out/`, which is how gate findings and screenshots reach the next
  session. The verdict file is deleted before every gate.
- **Independent gates.** Gates run cheapest first and stop at the first failure.
  - Deterministic: CI must be green; every review comment is answered (below); nothing can deploy (every deploy job waits for the
    `DEPLOY_ENABLED` repository variable, which only you set); no tests are skipped or deleted.
  - Agents: a spec gate for plans; a review gate for correctness, data safety, security and the
    skills; a parity gate for ported-test integrity and side-by-side visual parity.
  - Gates may use a different model family than the authors (`models.gate`), so their blind spots differ.
- **Review comments are never ignored.** The `comments` gate first waits for the review bots in
  `comments.waitFor` (Codex: until its review-state comment says completed, or up to
  `comments.waitMinutes` after the PR opened if it hasn't shown up). It then fails while any review
  thread is unresolved, from a person or a bot, whatever its priority. It also fails while a
  person's top-level comment or review has no reply. Threads left open on already merged PRs of
  the same change count too, so the next PR of that change fixes them. The fix agent handles each
  one like a gate finding. It fixes it, or replies with evidence why not. Then it replies in the
  thread and resolves it, or answers a top-level comment with `<!-- factory-addressed: <id> -->`.
  Comments by the factory itself carry `<!-- software-factory -->` and are skipped. Gate agents
  can't comment or resolve threads.
- **Merge conflicts are fixed, not gated.** Before gating, the orchestrator asks GitHub whether
  the PR can merge. If it conflicts with `rewrite` (another PR merged first), CI wouldn't even run,
  so it skips the gates and starts a fix session instead. The session merges `origin/rewrite` into
  the branch (a merge commit, never a rebase or force push) and resolves the conflicts, keeping
  the already-merged behavior. This counts as a fix attempt; then the PR is gated as usual.
- **Fail closed, stop loudly.** A gate that can't verify something fails. When fixes run out, the
  factory labels the PR, opens an issue (GitHub notifies you) and stops. Merge or close that PR
  (after fixing it yourself if you like), and the next run continues.

## Cost tracking

**Running time.** `run` records how long the factory process runs in `work/runtime.json` (one span per
run, refreshed every 30 seconds and on exit). The dashboard shows the total next to the API cost
(hover for how much of it agents were busy), `status` and `costs` print it, and every agent run in
the ledger records its own duration.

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

# Then: npm run factory -- run   (see "Run" below)

# 2. Protect the rewrite branch: PRs only, the new Pipeline check required (it exists after the
#    scaffold PR), no force pushes. No required approvals: the factory merges with your gh identity.
```

## Run

Start it inside `tmux`, so it keeps running when you close the terminal or your SSH or VS Code
connection drops:

```bash
sudo apt install tmux        # once
cd ~/software-factory
tmux new -s factory          # a new tmux session named "factory"
npm run factory -- run       # inside it
```

That's all: it works through the whole backlog by itself, one stage after another, and serves the
[dashboard](#dashboard) on http://127.0.0.1:4545 from the same process.

| To | Do |
| --- | --- |
| Leave it running and get your terminal back (detach) | `Ctrl+B`, then `D` |
| See whether the session exists | `tmux ls` (`factory: 1 windows …`; `(attached)` while a terminal shows it) |
| Get back to it, after a disconnect too | `tmux attach -t factory` |
| Stop the factory | attach, then `Ctrl+C` |
| Start it again | in the session: `npm run factory -- run` |
| Close the tmux session too | `exit` in it, or `tmux kill-session -t factory` |

`Ctrl+C` kills the current agent session. The next `run` resumes from the repository's state;
nothing is lost but the interrupted session's work. Nothing starts the factory by itself: after a
reboot the tmux session is gone, and you start it again as above.

It doesn't exit to wait for something:

- **Blocked** (a PR still fails after its fix attempts): it labels the PR, opens an issue and checks
  every `blockedPollMinutes` (5). Fix the PR by hand and merge it, or close it, and the factory
  carries on by itself. If the orchestrator itself keeps failing (network, GitHub), it opens an issue
  and retries after `errorRetryMinutes` (60).
- **Subscription quota**: before each cycle it checks the latest Claude readings. When a window
  reaches its `pauseAtQuota` limit (5h at 95%, weekly at 90%), it pauses until that window resets.
  Lower the weekly limit to keep some quota for yourself.
- **Schedule** (optional): set `schedule` to `{ "windowStart": "22:00", "windowEnd": "07:00" }`
  to work only at night. It then waits for the window instead of stopping. `null` means always.

It exits only when the backlog is complete.

### Dashboard

Open **http://127.0.0.1:4545** while `run` is running, or start it alone with `npm run factory --
ui` to look at the factory while it's stopped. It refreshes by itself.

![The dashboard while the spec agent works on backlog item F03: live cost and actions, agent runs, quota, backlog, cost per agent and per item, events](docs/images/dashboard-full.png)

It shows:

- the state (working, paused, blocked, stopped, done). When **blocked**, a red banner shows the
  reason, the PR and issue links and what to do, and the tab title changes. "Notify me" turns on
  desktop notifications for blocks;
- **now**: which agent is running, what it's working on (stage, backlog item and step, or the PR it
  gates or fixes), for how long, and its **live cost** and tokens including subagents, with the
  agent's actions streaming in (every command, file and message). Pick any earlier session from
  the list to replay its log;
- subscription quota bars with reset times, and how much of it the factory used;
- backlog progress with the current item's tasks, open factory PRs, cost per agent and per backlog
  item, every finished agent run with its cost, and the event journal.

It only reads the factory's files and the repository, so it is safe to run at any time. It listens
on `127.0.0.1` only. From another machine, forward the port (`ssh -L 4545:127.0.0.1:4545 d01`; VS
Code's remote port forwarding works too) or set `ui.host` in `factory.json`. It has no login, so
don't expose it publicly.

### Commands

| Command | What it does |
| --- | --- |
| `npm run factory -- run` | The factory, with the dashboard. |
| `npm run factory -- status` | Bootstrap stages, backlog progress, current change and tasks, open factory PRs, whether the factory is running, last event, cost, quota, blocked state. Read-only, safe while it runs. |
| `npm run factory -- ui` | Only the dashboard, for when the factory isn't running. |
| `npm run factory -- watch` | Follows the current agent session live in the terminal. |
| `npm run factory -- costs` | The cost report (see [Cost tracking](#cost-tracking)). |
| `npm run factory -- unblock` | Clears a block without a PR right away, instead of waiting for `errorRetryMinutes`. |
| `npm run factory -- once` | Debugging only: one cycle (one stage or one gate pass), then exit. |

Everything is logged: `work/journal.jsonl` (events), `work/costs.jsonl` (cost per agent run),
`work/logs/*.jsonl` (each OpenCode session's event stream), PR comments (every gate report) and the OpenCode sessions
themselves (archived by default; set `opencode.archiveSessions` to `false` to see them in the
session list).

## Layout

```
factory.json                  the migration: repos, models, prices, budget, schedule, gates per PR kind
src/factory.ts                orchestrator: cycle, stages, gating, merge or fix or block
src/costs.ts                  cost ledger and report
src/ui.ts, ui/index.html      the dashboard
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
