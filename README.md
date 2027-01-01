# software-factory

An unattended, spec-driven software factory on [OpenCode](https://opencode.ai) and
[OpenSpec](https://github.com/Fission-AI/OpenSpec). It runs a chain of fresh OpenCode sessions
(requirements, design, implement, fix, archive), each opening one small pull request, and a set of
quality gates (deterministic scripts plus independent reviewer agents) that decide whether that pull
request merges.

Its first job is to **rebuild [learn-language](https://github.com/mucsi96/learn-language)
(Angular + Java/Spring Boot) on the stack of [film-tracker](https://github.com/mucsi96/film-tracker)
(React + Rust/Axum/Diesel)**, increment by increment, without losing behavior. It is a **clean-room
rebuild**, not a port: the legacy application is reduced to business-logic requirements, and the
new application is designed and built from those requirements alone, so it reads as if written from
scratch, idiomatically for its stack (see [The information firewall](#the-information-firewall)).
The rebuild happens on a `rewrite` branch of learn-language itself, next to the untouched `main`.
Nothing deploys until the whole migration is complete and verified, and cutover is merging
`rewrite` into `main`.

It can also deliver a larger **goal** in an existing repository, on that repository's own stack and by its own
rules, next to the rebuild: see [Goal projects](#goal-projects).

Inspired by [pstack](https://github.com/michael-denyer/pstack-claude)'s *plan, delegate, verify*:
here the planning is OpenSpec, delegation is one fresh OpenCode session per step, and verification
is a gate pipeline that fails closed.

## How it works

```
                 bootstrap (once)
                 scaffold ──► ✋ checkpoint ──► inventory (openspec/backlog.md)
                 (template)   (you adjust the   (legacy-aware)
                               skills, resume)
                                        │
             for each backlog item (top to bottom of openspec/backlog.md)
                                        ▼
 legacy-aware │ legacy-blind: the specs and the project skills are all they see
 ─────────────┼─────────────────────────────────────────────────────────────────────────────
 ┌──────────────┐ requirements ┌────────┐ plan PR ┌───────────┐ step PR  ...  ┌─────────┐ archive PR
 │ requirements │─────PR──────►│ design │───────► │ implement │ ────────────► │ archive │──────────►
 └──────────────┘              └────────┘         └───────────┘               └─────────┘
        │                          │                    │                          │
        ▼                          ▼                    ▼                          ▼
   ci, leak-guard,            ci, leak-guard,      ci, deploy-guard,            ci, leak-guard,
   requirements,              plan, comments       test-guard, leak-guard,      openspec-validate,
   comments                                        review, acceptance, comments comments
        │
        ├─ all pass ──► orchestrator merges (always a merge commit, never squash or rebase), deletes the branch, next stage starts in a new session
        └─ fail ──────► findings posted on the PR ─► `fix` session (max 3) ─► gates again
                         └─ still failing ─► PR labelled factory:blocked + issue, project stops
```

- **One repository, two branches.** On its first run the factory creates `rewrite` from `main`
  with one commit that empties the tree (only `LICENSE` stays), because the new app reuses paths
  like `server/`, `client/` and `test/`. The legacy app keeps living on `main`, where you can
  keep working on it. The factory reads it from a separate read-only checkout, which only the
  legacy-aware stages see. Every factory
  branch and pull request is based on `rewrite`. A factory PR opened against `main` by mistake
  is retargeted, and the orchestrator refuses to merge anything that doesn't target `rewrite`.
  Other pull requests (yours, Dependabot's) are ignored.
- **Code owns the control flow, agents own the work.** `src/factory.ts` is a small,
  dependency-free state machine. It decides what happens next from the state of the `rewrite`
  branch (backlog, active OpenSpec change, whether it has its design and tasks yet, `tasks.md`
  checkboxes, open PRs). It is restartable at any point and needs no database of its own.
- **One session, one step, one pull request.** Every stage is a new `opencode run --agent
  <stage>` session with clean context: first the plan, then one checkbox per PR, then an archive PR. The
  plan is two PRs (requirements, then design and tasks) written by sessions on either side of the firewall.
- **The template decides how.** The stack, the project skills, the agent instructions, the pipeline and the OpenSpec
  workflow come from [the template](#the-template), and every session follows them. Only where they speak of waiting
  for a person, branches, titles, who merges or which planning artifacts share a PR, the factory's process wins.
- **Every step is a new, clean session.** Each stage, each implementation step, each gate and each
  fix is its own `opencode run` (no `--session`, `--continue` or `--fork`), so it starts with empty
  context and one prompt. A retry is a new session too. The only child sessions are subagents an
  agent starts itself. Before every session the orchestrator also resets the workspace: it fetches
  and hard-resets the checkout to the merged `rewrite` (or checks out the PR being gated or fixed)
  and removes untracked files. It also stops the checkout's test pod in case a killed session left
  one running. Two things persist on purpose: gitignored build caches (such as `node_modules`), and `.factory/out/`, which is how gate findings and screenshots reach the next
  session. The verdict file is deleted before every gate.
- **Independent gates.** Gates run cheapest first and stop at the first failure.
  - Deterministic: CI must be green; every review comment is answered (below); nothing can deploy (every job that deploys, or
    publishes a package, an image or a release, waits for the `DEPLOY_ENABLED` repository variable, which only you set); no tests are skipped or deleted;
    nothing of the old implementation leaks in (`leak-guard`, below).
  - Agents: a requirements gate (legacy-aware: are the specs complete in business logic and free
    of implementation?); a plan gate (does the design cover every scenario and follow the project
    skills?); a review gate for correctness against the specs, data safety, security, idiomatic
    design and the skills; an acceptance gate (does every scenario have a faithful, passing test,
    and do the screens show what the specs require at desktop and phone size?).
  - Gates may use a different model family than the authors (`models.gate`), so their blind spots differ.
- **Review comments are never ignored.** The `comments` gate runs last, right before the merge. It
  doesn't wait for reviewers: it looks once at what is there by then, so reviews (Codex's included)
  that arrived while CI and the other gates ran are caught, and a PR nobody commented on merges
  at once. It fails while any review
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
  factory labels the PR, opens an issue (GitHub notifies you) and stops work on that project. Merge or close that PR
  (after fixing it yourself if you like), and it continues.

## Cost tracking

**Running time.** `run` records how long it works on each project in the project's `runtime.json`,
and how long the factory runs in total in `work/runtime.json` (one span per run, refreshed every 30
seconds and on exit). Projects run side by side, so theirs add up to more than the total. The dashboard
shows the total in the overview and a project's time on its page, next to the API cost (hover for how
much of it agents were busy). `status` and `costs` print both, and every agent run in the ledger records
its own duration.

After every OpenCode session (stage, gate, fix, including failed or timed-out attempts), the
factory reads the session and all of its subagent sessions from the OpenCode API. It appends one
line to the project's `costs.jsonl` with the agent, stage, backlog item, PR, model, tokens (input, output,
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
  subscription. Utilization comes in whole percent, so each run is measured from the last reading of
  the factory's previous run, of any project, when that was less than `quota.chainGapMinutes` (90)
  ago. That way small sessions still add up. When runs of several projects overlap, a rise is charged
  only once (`work/quota.json` remembers which are), mostly to the run that finishes first: the total
  is right, the split between those projects is approximate. After a longer gap, a run starts from its own first reading, so your own
  daytime use isn't charged to the factory. The readings cover your whole account, though: anything
  else you run on the subscription during a factory run is counted too.
- **Billed**: what the provider reported as charged (`$0` on subscriptions).

```bash
npm run factory -- costs    # totals, current quota, then by agent, stage, backlog item, model and day
```

`status` shows the running total and the current quota (with reset times). Every gate comment on a
PR shows the cost and quota used by its backlog item so far, and the factory totals. The ledger is
plain JSONL, so you can load it into a spreadsheet. Keep a copy if you delete `work/`.

The session that writes a new project's ID is the first run in that project's ledger (agent `factory-project-id`), before
the project is started. If no project was saved, its cost is only in OpenCode's own history.

## The information firewall

The new application must not be a translation of the old one: no Java-shaped Rust, no Angular-shaped
React, no legacy enums, tables or endpoints carried over because they were there. So the legacy
application is turned into **requirements that contain only business logic** (what users can do and
see, the domain rules, what the product remembers, in domain words), and everything after that is
done by sessions that never see the legacy application.

| Legacy-aware (reads `.factory/legacy/`) | Legacy-blind (specs and project skills only) |
| --- | --- |
| inventory, requirements, requirements gate, requirements fix | scaffold, design, implement, archive, fix, plan gate, review gate, acceptance gate |

- **Specs carry business logic only.** No endpoints, payloads, status codes, tables, columns,
  stored formats, enum constants, components, frameworks or libraries, and no wording about a
  legacy or old application. The one exception is an interface that a system outside the product
  calls (KOReader, film-tracker): it is stated exactly, as `External interface - <caller>`.
  Legacy tests become scenarios in domain terms with their concrete values. The
  `requirements-extraction` skill has the rules; the requirements gate enforces them with the
  legacy code at hand, checking completeness as well.
- **Design is free, within the project skills.** API, data model, modules and screens are decided
  per change by the design stage, idiomatically for the stack. The project skills are the owner's
  lever: whatever a skill defines (for example a database schema you add at the scaffold
  checkpoint) is followed exactly.
- **The legacy checkout is physically absent from blind sessions.** The orchestrator keeps it in
  `work/projects/<id>/.legacy-sealed/` and moves it into the target's `.factory/legacy/` only for the duration of
  a legacy-aware session. The firewall permissions (`templates/firewall.opencode.jsonc`, written
  to a rewrite's `work/projects/<id>/opencode.jsonc`, so they bind only that project's sessions) deny every agent the sealed
  location and the target's `main` branch through git. Blind agents can't load the requirements
  skills. The inventory's map from backlog items to legacy tests and sources
  (`BACKLOG-SOURCES.md`) is never committed and lives inside the legacy checkout.
- **`leak-guard` checks every PR.** It fails on the terms in `gates/leak-terms.txt` ("legacy" and similar
  wording) and on the project's own [`leakTerms`](#names-of-the-old-stack) in any added line or file path. It lists names that
  also exist in the legacy code (types, enum constants), in whatever language that is, as hints, which the review gate judges: a
  natural domain name is fine, a cluster of translated names is not.

What the firewall can't do: the `rewrite` branch shares history with `main`, so a blind agent
determined to dig through `git log` past the branch's first commit could still find legacy code.
The instructions forbid it, the permissions block the obvious paths, and `leak-guard` and the
review gate catch what would come out of it.

The generated `work/projects/<id>/opencode.jsonc` also denies every session the directories of the
other projects and the archive of removed ones (`src/permissions.ts`). For OpenCode's file tools that is complete. Shell commands are
matched as text, so the usual ways to write such a path are denied, but a command that never names
the other project (`grep -r x ../..`) isn't: these are guard rails, not a sandbox.

The earlier React migration of learn-language was rolled back over visual regressions. Now that the
new UI isn't compared with the old one, the specs carry the information, controls, texts and states
each screen must show, and the acceptance gate checks every affected screen at desktop and phone
size for missing content and broken layouts.

## Setup (once)

Requirements: Node 24+, `opencode` (logged in to your model provider), `openspec` 2.5+, `gh` (logged
in), `git`, plus what the target's stack needs to build and test, such as its toolchains and `podman`, for the agents.

```bash
git clone https://github.com/mucsi96/software-factory && cd software-factory
npm install            # only TypeScript, for `npm run typecheck`

# 1. Review factory.json, the defaults for all projects: models per role, budget, checkpoints, gates.

# 2. npm run factory -- run   (see "Run" below), then add a project on the dashboard
#    (see "Several projects" below). For a rewrite, the product's name, title and summary are all the
#    blind scaffold knows about the product.

# 3. For a rewrite, protect its work branch: PRs only, the checks of its pipeline required (they exist after the
#    scaffold PR), no force pushes. No required approvals: the factory merges with your gh identity.
```

### The project

What the factory builds is a **project** with its own directory, `work/projects/<id>/`. Its
`project.json` names the workflow (`rewrite`), the repositories and branches, and the product:

```json
{
  "workflow": "rewrite",
  "target": { "repo": "mucsi96/learn-language", "branch": "rewrite" },
  "product": { "name": "learn-language", "title": "Learn Language", "summary": "a personal web app for …" },
  "legacy": { "repo": "mucsi96/learn-language", "ref": "main" },
  "template": { "repo": "mucsi96/film-tracker", "ref": "main" }
}
```

The dashboard writes this file when you add or edit a project (see below). All settings in
`factory.json` but `maxParallelSessions` and `minFreeDiskGb`, which all projects share, are defaults: to change one for the project only, add it to `project.json` (for example
`"budget": { "maxFixAttempts": 5 }`; objects are merged by key, lists are replaced).

#### Names of the old stack

The old application can be on any stack: the sessions that read it find out from its repository where its tests, screens, interfaces and other deliverables are.
What its stack is called only you can say. List the names in `leakTerms` of a rewrite's `project.json`, and `leak-guard` rejects them in every pull request of this project:

```json
"leakTerms": ["(?i)\\bdjango\\b", "\\bmodels\\.Model\\b"]
```

Each entry is a Perl expression on one line, so a backslash is written twice in JSON; `(?i)` ignores case. Leave out names that the new stack has too. An expression that Perl
can't read fails the gate, which names it. The setting isn't in the dashboard's form, which leaves it as it is. It takes effect with the next cycle, and without it the checkpoint
after the scaffold reminds you of it.

### The template

A rewrite begins with the pull request `factory-bootstrap - scaffold`. It takes over the template by the same rules by which a new repository takes
over [a boilerplate](#a-boilerplate): the project skills, the OpenSpec workflow, the agent instructions, the design system, and the smallest application
that starts, on the template's stack, whatever that is, with its tests and pipeline. What stays behind is the same too, and deployment is switched off in the same way. Only this differs:

- the name, the title and the description of the product come from `product` in `project.json`;
- the template must have an application that starts. Without one, the pull request fails its gates, because a rewrite needs an application to start from;
- the repository's own `LICENSE` stays;
- nothing may have the wording of an old application (`leak-guard`, above). A rule of the template that does is reworded.

`openspec/config.yaml` is the template's, with its rules, guidance and lifecycle; only the description of the product is new. So a rule you add to the template holds in
the next rewrite, without a change in the factory, and when the rewrite is done, the repository has your usual workflow. What was taken over once isn't updated later.

The template itself is only read. The factory clones its branch for this pull request, without a connection to GitHub, and deletes the clone once it is merged. The author, the gates and the fixes
see the same state, and later changes to the template, or its deletion, don't matter to the rewrite. To take over its newest state, [start over](#starting-over). If it can't be cloned, the project is
shown as paused with the reason, and the factory tries again every `blockedPollMinutes` (5).

Its gates are CI, the OpenSpec validation, `deploy-guard`, `leak-guard`, an agent that compares it with the template, one that starts, builds, checks and tests the
application with the commands in `AGENTS.md`, and the review comments. None of them sees the old application.

### Several projects

The factory works on all projects in `work/projects/` at the same time, each in its own loop with its own
clone, state, history and cost. Within one project, work stays sequential: one session and one pull
request at a time. While one project waits for CI, another one's agent works.

To add one, press **Add project** on the [dashboard](#dashboard) and choose its workflow:

- **Rewrite** rebuilds the repository's application, as described above. It needs the repository, the product's
  name, title and summary, and the [template](#the-template) repository. What you leave empty is filled in:
  the default branches of the repository and the template. It works on the branch `rewrite`.
- **Goal** delivers a larger goal in an existing repository, or in [a new one](#a-new-repository) that the factory creates. It
  needs the repository and the goal; see [Goal projects](#goal-projects). It works on the branch `factory/<id>`.

The project's **ID** is written by AI. When you press **Add project**, the project's planning model (**Model for planning**
in the form, or OpenCode's default model) proposes a short one, like `film-search`: from the goal, or from the product's
name, title and summary for a rewrite. It gets only these texts and no tools. The form stays locked until the project
is saved, usually for some seconds.

- An ID that is taken gets a number: `film-search-2`. Taken are the IDs of other projects and, for a goal, also the names of
  the repository's `factory/…` branches and of the roadmaps on the base branch. For a goal with a new repository, it is instead the
  names of your GitHub login's repositories, because the new one is named like the ID.
- If the model can't be asked, doesn't answer within 60 seconds or answers something else than a short name, nothing is
  saved. The form shows the reason and keeps what you typed; press **Add project** again, or choose another model.
- The ID can't be changed, also when the goal changes later. If you don't like it, remove the project before its start and
  add it again.

The factory always chooses the work branch itself. A rewrite continues the branch `rewrite` if it already exists; a new
goal project never continues an existing branch, because its ID is a new name. A repository whose default branch is
`rewrite` is rejected for a rewrite.

Click the **Repository** field to choose from the repositories your GitHub login can push to, the one with the latest
push first. Typing narrows the list by any part of `owner/name`; the arrow keys and Enter choose from it too. Archived
repositories and those of other projects aren't listed. For a goal, the first choice is **Create a new repository**. It opens
the field **Boilerplate**, for a repository whose [way of working and tech stack](#a-boilerplate) the new one takes over. You can
still type a name that isn't on the list. The list needs the [access token](#access-token) in this browser. Without it, the
field is a plain text field with a button to enter the token; a goal can still get a new repository.
When GitHub can't be asked or the running factory is older than the page, the field says so and takes a typed name; the
next click on it tries again.

The **Boilerplate** field works the same way, but its list has more: every repository your GitHub login has access to, also archived ones, those it
can only read and those of other projects, because a boilerplate is only read.

The factory checks everything with its GitHub login before it saves: the repositories and branches must exist (the
work branch doesn't have to, nor a repository that the factory is to create), and the repository must allow pushes and
belong to no other project.

A new project waits: nothing is cloned and no agent runs until you press **Start** on its page (or run
`npm run factory -- resume --project <id>`). No restart is needed.

**Edit project…** in the **⋯** menu of its page changes the texts, models and checkpoints at any time,
from the project's next cycle on. The repository, a goal's base branch and boilerplate, and a rewrite's template and branch of
the old application can change only until the first start, the ID and the workflow never. A project keeps its
work branch, unless you choose another repository before the start: then the factory chooses it again. Settings
equal to the shared default aren't stored, so they follow `factory.json`.

You can also write `project.json` by hand, for what the form doesn't offer (budget, gates, prices, an old
application in another repository). A project whose file you create yourself starts within seconds, without
waiting, and without the checks on GitHub.

#### A new repository

A goal can also start without a repository: choose **Create a new repository** in the **Repository** field. The repository will belong to
your GitHub login, be named like the project's ID and have the base branch `main`, so the form doesn't ask for one. Adding the project creates nothing
on GitHub. Until you start it, its page says that the repository is not created yet, and with **Edit…** you can still enter an existing one instead, or change its [boilerplate](#a-boilerplate).

For another name or owner, write `project.json` by hand with `"newRepository": true`, the name the repository is to have, below an owner for
whom your GitHub login can create repositories, and the base branch `main`:

```json
{
  "workflow": "goal",
  "newRepository": true,
  "target": { "repo": "mucsi96/film-search", "branch": "factory/film-search" },
  "goal": "Visitors find a film by a part of its title.",
  "baseBranch": "main"
}
```

When the project starts for the first time, the factory creates the **private** repository with one commit on `main`: a `README.md`, and
`.github/workflows/check.yml`, a check that runs on every pull request and fails if a file has the markers of an unresolved merge
conflict. The project's own build and tests replace it: those of the boilerplate's application, or else of the first item of the roadmap. Then the project continues like any goal project, and its page links the repository.

Unless an application comes from a [boilerplate](#a-boilerplate), there is none yet, so the roadmap begins with one: its first item, `application`, delivers the smallest application that starts and shows
its name, with its build, tests and CI. The features of the goal follow. If `main` has an application by the
time you [start over](#starting-over), the new roadmap has no such item.

The first step of that item delivers in one pull request:

- the application and a test of what it shows;
- its pipeline, in `.github/workflows/check.yml` in place of the first check. It builds and tests the application on every pull request;
- `AGENTS.md`, which tells the later sessions the stack, the structure and the commands to start, build, check and test, and a `README.md` that says how to start it.

The gates check that the pipeline really built and tested the application, and that the commands work. **No deployment is set up**, and nothing is published.

Every implementation step in a repository that the factory created, this one and all later ones, has the gate `deploy-guard` right after `ci`. It fails if a job can deploy or
publish while the repository variable `DEPLOY_ENABLED` isn't `true`, and also if you have set that variable already. So set it only when the project is done. If you
add items to a finished project that deploys, its next step fails this gate until you unset the variable: `gh variable delete DEPLOY_ENABLED --repo <owner/name>`. To go on
while it deploys, give the project its own list for steps in `project.json` (`gates.step`), without `deploy-guard`: such a list counts as it is.

The roadmap names the **stack** in one line above its items, for example
`Stack: TypeScript on Node 24 with SQLite and Playwright, because the search needs one small server and Node is installed here.`

- To decide it yourself, say it in the goal ("Use Python and Django."). Otherwise it is the one that the skills of a [boilerplate](#a-boilerplate) describe.
  Without either, the factory chooses one that it can build and test on this machine and in GitHub Actions, without paid services or secrets.
- To change it, edit that line on the work branch while the project waits at the checkpoint after the roadmap, then press **Resume**. Without
  that checkpoint the factory goes on at once, so say it in the goal.
- The toolchain of a stack that you, these skills or the boilerplate's application bring must be installed on this machine. Otherwise the first pull request with the application can't pass its gates, and the project is blocked with the reason.

The checks of a private repository use the Actions minutes of your GitHub account. The first check takes seconds per run, but GitHub
counts every job as at least one minute. The pipeline that replaces it builds and tests the application on every pull request, so it uses more.

`gh` needs the scopes `repo` and `workflow` for this. `gh auth status` lists the ones it has; `gh auth refresh -s workflow` adds the second one.

##### A boilerplate

The new repository can take over the way of working and the tech stack of a repository you already have. Choose it in the field **Boilerplate**, which the form shows
while a new repository is chosen. It is optional. Until the project's first start, **Edit…** can change or empty it; entering an existing repository
instead of the new one drops it. In a `project.json` written by hand, it stands next to `"newRepository": true`:

```json
  "boilerplate": "mucsi96/film-tracker",
```

Your GitHub login must be able to read it, and it needs at least one commit. Then the project begins with one more stage: a session opens the pull request
`factory-bootstrap - boilerplate`, and the roadmap is written once that is merged. It takes over, from the default branch and adapted to the new project:

- the **project skills**, and the files that install further ones;
- the **OpenSpec workflow**: `openspec/config.yaml` with its rules, guidance and lifecycle. Its description of the product is written anew. Without
  such a file, the new repository gets a basic one;
- the **agent instructions**: the conventions in `AGENTS.md` and `CLAUDE.md`, without what they say about the product. The structure, the stack and the
  commands stay as far as they are true for the new repository;
- the **application**, as the smallest one that starts and shows the new project's name, on the same stack, whatever that is: its structure, build, dependencies,
  test setup, scripts and CI, and what every feature needs, such as the layout, the sign-in and the database connection. The roadmap then has no item that sets one up;
- with the application, its **design system**: the design rules, such as `DESIGN.md`, and the theme files they refer to, unchanged except for the product's name.

Its specs, changes and roadmaps, the features of its application with their screens, tables, jobs and tests, its README and license, settings of agent tools (`opencode.json`, `.claude/settings.json`, hooks,
agents, commands) and secrets stay behind, and so does a skill named like one of the factory's. If the boilerplate belongs to another owner than the new repository, its license comes along with the code, as `LICENSE.boilerplate`.

**No application is taken over** if the boilerplate has none (a library or a collection of rules is none), or if the goal names another stack, also for a part
of it. The pull request says so. The first check then stays, and the roadmap begins with the item `application`, as in any new repository.

**Tests and CI.** The boilerplate's workflows replace the first check. They run on pull requests to any branch and need no secret; a job that does is adapted or left out, and
the pull request says so. If the boilerplate has no test, one is added that looks for the project's name; if it has no CI, a workflow that builds and tests the application.

**Deployment is switched off.** Jobs that deploy or publish come along, but run only while the repository variable `DEPLOY_ENABLED` is `true`, which the factory
never sets. Their images, packages and hosts are named after the new repository or are variables, so they can't reach the boilerplate's. To switch
deployment on when the project is done, set the variables and secrets that `AGENTS.md` lists, then `gh variable set DEPLOY_ENABLED --body true --repo <owner/name>`. While it is
`true`, the pull request that takes over a boilerplate fails its gates, and so does [every later step](#a-new-repository).

The gate `deploy-guard` checks every job by itself. A job with a command or an action that it knows to deploy or publish must have `vars.DEPLOY_ENABLED == 'true'` in its `if`, or in the `if` of each step
that does so, without an `||` outside brackets that lets it run anyway. The finding names the file, the job and the lines. A workflow that it can't read, such as one with a job written in a single line, fails too.

If no application is taken over and the goal names no stack, the roadmap takes the one that these skills describe. The line `Stack:` in the roadmap wins over a skill. So if you
[change it](#a-new-repository) there, delete the skills that no longer fit in the same commit: the factory keeps them, and later sessions would still read
them. The first step of `application` then adds the stack, the structure and the commands to the `AGENTS.md` that was taken over, and keeps what it says.

The gates of this pull request are CI, the OpenSpec validation, the check that nothing deploys (`deploy-guard`), an agent that compares it with the boilerplate, one that starts, builds, checks and tests
the application with the commands in `AGENTS.md`, and the review comments. The stack's toolchain must be installed on this machine for that; otherwise the project is blocked with the reason. To
look at the result yourself before the roadmap is written, add the [checkpoint](#checkpoints-pausing-and-intervening) `boilerplate`.

The boilerplate itself is only read. The factory clones it for this stage and deletes the clone afterwards, so later changes to it, or its
deletion, don't matter to the project. To take over another one after the start, change the setting and [start over](#starting-over).

If the boilerplate can't be cloned, the project is shown as paused with GitHub's answer, and the factory tries again every
`blockedPollMinutes` (5). Correct its name or the access to it, or remove `boilerplate` from `project.json` to go on without one: the
project then continues with the roadmap.

##### If it can't be created, and when it is deleted

If the repository can't be created, the project is shown as paused with the reason. The factory tries again every
`blockedPollMinutes` (5) and continues where it stopped, without creating a second one. It never uses a repository with
this name that was there before: rename or delete that one, or remove the project and add it again with another name.

[Starting over](#starting-over) and removing the project keep the repository. Starting over continues with it; after a removal,
delete it on GitHub if you don't need it. One that you delete while the project exists isn't created again. Leave `newRepository` in the file.

**Remove project…** in the same menu asks you to type the project's ID, then:

- moves its history, costs and logs, its settings and the inventory's private map to
  `work/archive/<id>-<timestamp>/`. Its cost no longer counts in the totals;
- stops its test pod and deletes the factory's clones, with everything in them that isn't pushed;
- leaves its branches, pull requests and issues on GitHub as they are. Close what you don't need there.

Afterwards its ID and its repository can be used for a new project. Removal is refused while the factory
works on the project, which includes waiting for CI in the middle of a pull request's gates: pause it and
wait until it is held. A project paused while a session waits for the quota is held only once the quota
resets; to remove it sooner, stop the factory and use the dashboard of `npm run factory -- ui`. If some files of a clone can't be
deleted, or the factory is stopped meanwhile, what is left of it is in the archive directory; delete it
by hand. A project whose `project.json` can't be used has a **Remove…** button on its card.

The projects share:

- the **limit on parallel sessions**, `maxParallelSessions` (2). Every project also needs memory for its
  builds and its test pod; set it to 1 to let the projects take turns;
- the **subscription quota**: when a window reaches its limit, all of them wait;
- the **disk**: each clone with its build caches can take tens of GB. See `minFreeDiskGb` below.

The short session that writes a new project's ID is outside these limits: it starts at once and doesn't count, so you
can add a project at any time.

Nothing else is shared. A project that is blocked, held, paused, failing or done doesn't stop the others,
and its issue is opened in its own repository. Git and GitHub commands run one at a time in the factory's
process, so they can delay other projects by seconds. A project whose `project.json` can't be used waits,
with the reason on the dashboard, until you have corrected it.

### Goal projects

A goal project works in a repository that people already work on, or in [a new one](#a-new-repository) that the factory creates. You
describe the goal in your own words: what people can do afterwards, what matters, what to leave out. You can also say it: the button **Dictate** below the text area turns
speech into text, once [Whisper is installed](#dictation). The factory then:

1. creates the work branch, `factory/<id>`, from the base branch (the default branch unless you name another one);
2. writes a **roadmap** of small changes, `openspec/roadmaps/<id>.md`, and waits for you at a checkpoint. Reorder, change or
   skip (`[-]`) its items on the work branch, then press **Resume**. Clear **Checkpoints** in the form to go on without waiting. In a
   new repository without an application from a [boilerplate](#a-boilerplate), the first item sets one up, and you can change its [stack](#a-new-repository) there too;
3. delivers the items one by one, each as an OpenSpec change: a pull request with the plan, one per
   implementation step, and one that archives the change. Each merges into the work branch after its gates pass;
4. opens a **final pull request** to the base branch and leaves it to you.

The sessions follow the repository's own instructions, skills, OpenSpec rules and tests. Only where those say to
wait for a person, which branch to use or who merges, the project's settings win. The clean-room rules and the
information firewall don't apply. Changing the goal later affects the sessions from then on, but not a roadmap that is already merged:
edit that on the work branch.

**What the repository needs** (in one that the factory creates, all but the last two are given at the beginning):

- **CI on pull requests to the work branch.** A workflow limited to `main` (`pull_request: branches: [main]`) doesn't run there, and
  a pull request without checks fails its `ci` gate. If the repository has no CI, override the gate lists (`gates`) in `project.json`.
- **No deployment from the work branch or from pull requests.** In a repository that existed before, no `deploy-guard` gate checks this. In [a new one](#a-new-repository) it checks every step, and the pull request that takes over a [boilerplate](#a-boilerplate).
- **Merge commits allowed**, and no required approvals on the work branch: the factory merges with your GitHub login.
- **Issues turned on**, because the factory opens one when it is blocked.
- **Tests that can run twice on this machine.** Fixed ports, or fixed names of containers and databases, collide with
  your own copy of the application. Derive the names from the checkout's directory and use free ports.
- **Its toolchain installed here**, for the agents to build and test with.

`AGENTS.md`, project skills and an OpenSpec configuration help, but aren't required. Without an
OpenSpec configuration, the roadmap pull request adds one.

**Projects added by an earlier version** keep their work branch, also when it is the repository's default branch.
On the default branch, every pull request that passes its gates is merged without you, and may be deployed. Such a
project has no final pull request if that is its base branch too, and it can't [start over](#starting-over).

### Upgrading from a version without projects

Earlier versions kept the files of the one rewrite directly in `work/` and described it in `factory.json`.
`factory.json` no longer has those fields, so `run` refuses to start on such a `work/` and moves nothing. To
import it, put `product`, `legacy`, `template` and `target` back into `factory.json` (they are in its git
history), stop the old version with `Ctrl+C` and start with `npm run factory -- run`. It stops the clone's
test pod, writes `project.json`, moves everything to `work/projects/<product name>/` (the clone `work/target/`
becomes `factory-<product name>/`) and continues where it was, with the same history, cost and running time.
If the import is interrupted, the next `run` completes it. Afterwards, remove the fields again. The first
build in the moved clone can take longer, because build caches may depend on its path.

## Run

Start it inside `tmux`, so it keeps running when you close the terminal or your SSH or VS Code
connection drops:

```bash
sudo apt install tmux        # once
cd ~/software-factory
tmux new -s factory          # a new tmux session named "factory"
npm run factory -- run       # inside it
```

That's all: it works through the backlog of every project by itself, one stage after another, and serves the
[dashboard](#dashboard) on http://localhost:4545 from the same process. At its start it prints the
[access token](#access-token) for changes on the dashboard.

| To | Do |
| --- | --- |
| Leave it running and get your terminal back (detach) | `Ctrl+B`, then `D` |
| See whether the session exists | `tmux ls` (`factory: 1 windows …`; `(attached)` while a terminal shows it) |
| Get back to it, after a disconnect too | `tmux attach -t factory` |
| Stop the factory | attach, then `Ctrl+C` |
| Start it again | in the session: `npm run factory -- run` |
| Close the tmux session too | `exit` in it, or `tmux kill-session -t factory` |

`Ctrl+C` kills the running agent sessions. The next `run` resumes every project from its repository's
state; nothing is lost but the interrupted sessions' work, and a paused project stays paused. Nothing starts the factory by itself: after a
reboot the tmux session is gone, and you start it again as above.

At most `maxParallelSessions` (2, in `factory.json`) agent sessions run at the same time. Another one
waits for a free session, first come, first served. The wait before a retry and the wait for CI don't
count.

In the terminal, every line starts with the ID of its project; `[factory]` is the process itself.

It doesn't exit to wait for something. Except for the quota and the disk, only the project concerned waits:

- **Blocked** (a PR still fails after its fix attempts): it labels the PR, opens an issue and checks
  every `blockedPollMinutes` (5). Fix the PR by hand and merge it, or close it, and the factory
  carries on by itself. If the orchestrator itself keeps failing (network, GitHub), it opens an issue
  and retries after `errorRetryMinutes` (60), or after `blockedPollMinutes` if it can't open the issue either.
- **Done**: when a backlog is complete, the project is shown as done. The factory looks for new items on
  the work branch every `blockedPollMinutes` and continues if you add some. A goal project also opens a
  final pull request, `factory - <id> complete`, from its work branch to its base branch, and links it on the
  dashboard. The factory never gates or merges it: merge it when you are ready, or close it. Items you
  add later are included while it is open; after that, they get a new one.
- **Subscription quota**: before each cycle and each agent session it checks the latest Claude
  readings of all projects. When a window reaches its `pauseAtQuota` limit (5h at 95%, weekly at 90%),
  no new session starts until that window resets. Running sessions finish.
  Lower the weekly limit to keep some quota for yourself.
- **Disk space**: with less than `minFreeDiskGb` (10, in `factory.json`; 0 turns it off) free, it
  clones nothing and starts no agent session. The dashboard shows the reason, with the space left when the wait began. It checks every
  minute and continues by itself once you have freed enough. Running sessions finish.

It runs until you stop it, also when every project is done or there is none yet.

### Checkpoints, pausing and intervening

The factory is meant to run unattended, but you can steer it at any time.

- **Checkpoints.** `pauseAfter` in `factory.json` lists per workflow where the factory stops and waits for you
  (in a `project.json` it is just the list):
  `scaffold` (default: what was taken over from [the template](#the-template) is merged: the application, project skills,
  `AGENTS.md` and `openspec/config.yaml`; adjust them, for example add the database schema to a skill, before any feature is
  built), `inventory` (the backlog is merged), for a goal `boilerplate` (what a [boilerplate](#a-boilerplate) gave the new repository is merged: skills, instructions, OpenSpec workflow and, if there is one, the application) and
  `roadmap` (default), or a backlog item ID such as `F01` (that item is
  archived: a good moment to review the first real feature). The process keeps running while held.
- **Pause** any time with the dashboard's **Pause** button or `npm run factory -- pause [reason]`.
  The running agent session finishes; the project stops before the next one, also when that one is already
  waiting for a free session, for the quota or for disk space. If that is in the middle of a pull request's
  gates, they start over on resume.
- **Resume** with the dashboard's **Resume** button or `npm run factory -- resume`. It works whether
  or not the factory is running; held, it continues within seconds.

While a project is held (or the factory is stopped), you can change:

| What | Where | Takes effect |
| --- | --- | --- |
| Project skills, `AGENTS.md`, `openspec/config.yaml`, specs, the backlog (reorder, edit, skip with `[-]`) | the `rewrite` branch: push, or merge your own PR | the next session |
| The factory's agents and skills | `.opencode/agents/`, `.opencode/skills/` | the next session |
| Gate scripts, general leak terms, firewall permissions | `gates/`, `templates/` | the next cycle |
| The project's texts (a goal too), models and checkpoints | **Edit project…** on the dashboard, or `work/projects/<id>/project.json` | the next cycle |
| The [names of the old stack](#names-of-the-old-stack) (`leakTerms`) | `work/projects/<id>/project.json` | the next cycle |
| `factory.json` | here | the next `run` (restart it) |

And while it runs:

- **Comment on a factory PR** before its gates finish. The `comments` gate, checked just before the
  merge, holds the PR until every comment is answered.
  The fix agent treats a comment of the repository owner as an instruction that outranks the
  specs' wording for that PR, and replies with what it changed.
- **Open your own PR** against `rewrite`. Titled like a factory PR (`<change> - <N.M> follow-up -
  ...`), it is gated, fixed and merged like one. Any other title is ignored by the factory: merge
  it yourself, and an open factory PR that then conflicts gets a fix session.

### Starting over

`npm run factory -- reset`, or **Start over…** in the dashboard's **⋯** menu, undoes everything the factory did
and starts again from the first stage. It shows what it will do first and asks you to type the
branch name (`rewrite`) to confirm:

- closes the open factory PRs against `rewrite` and deletes `rewrite` and the factory's branches
  on GitHub (`factory/bootstrap-*` and `openspec/f<nn>-*/*`; your own branches are never touched);
- moves the journal, the cost ledger, the running time, the session logs, the gates' output and
  the inventory's private map to `work/projects/<id>/archive/<timestamp>/`, so cost and running
  time start at zero (nothing local is deleted);
- clears the factory state and the checkpoints, and cleans the local checkout. The first stage then takes over the newest
  state of [the template](#the-template).

It refuses while an agent session runs: pause first and wait until the factory is held, or stop
it. In a running factory, the project stays paused after the reset; resume it to begin. Stopped, the next `run`
recreates `rewrite` from `main` with an empty tree. If branch protection prevents deleting
`rewrite`, the reset stops with that error; lift it, start over, and protect the new branch again.

A `goal` project starts over in the same way, with its own work branch, which the next `run` creates again from
the base branch. Two things differ:

- Earlier projects and people can use similar names in its repository. So of the branches named
  `factory/bootstrap-roadmap` and `openspec/f<nn>-*/*`, only those that contain this project's roadmap are deleted
  (and the change they are named after must be on it), plus those of pull requests its sessions opened.
  Its open pull requests are closed, the final one too. GitHub also closes your own pull requests against the work
  branch, because that branch is deleted; the plan lists them.
- It is refused when the project works directly on the repository's default branch or on its base branch.

If the project has a [boilerplate](#a-boilerplate), the branch `factory/bootstrap-boilerplate` is deleted too, and the project begins with that stage again, from the
boilerplate's newest state. If `main` already has an OpenSpec configuration, because you merged the final pull request, the stage is skipped.

A repository that the factory created stays too, with its first commit. What you have merged into the base branch stays, the roadmap included. The project then continues with that roadmap.

### Dashboard

Open **http://localhost:4545** while `run` is running, or start it alone with `npm run factory --
ui` to look at the factory while it's stopped. It refreshes by itself.

It opens with an **overview**: a card per project with its state, current item and step, progress and
cost, and above them the total cost and running time, the sessions running now and the subscription quota, which all
projects share. Projects that need you come first: blocked ones with the reason and a link to the
issue, projects whose `project.json` can't be used, then those waiting at a checkpoint. The tab title
says so too.

![The overview: a blocked project first with its reason and issue, then one at a checkpoint, then the others](docs/images/overview.png)

A click on a card opens the project's own page, which has its own address,
`http://localhost:4545/#/projects/<id>`.

After an update of this checkout, the page can be newer than the running process, which reads its code
only at its start. The page then asks you to restart the factory (`Ctrl+C`, then `npm run factory --
run`) and continues by itself once you have.

![The dashboard while the acceptance gate checks step 2.1 of backlog item F42: the factory floor on top, then the bottlenecks, the backlog, agent runs, quota, open pull requests, cost per agent and per item, events](docs/images/dashboard-full.png)

A project's page shows:

- the **factory floor**, an animated diagram of what is going on, so one look tells you who is
  working. The top lane is the current backlog item's stages (requirements, design, implement with
  its step progress, archive; scaffold and inventory while bootstrapping), with the stages that see
  the legacy application marked. The lane below follows the current pull request from its author
  agent to the PR, through each of its gates in order (passed, running, failed or skipped) to the
  merge, with the fix loop back to the PR and its attempt count. The node that is working glows,
  the running agent is named on it with its running time, and a one-line ticker under the floor
  shows its live cost and its newest action. While the factory waits for CI, the CI gate lists
  every GitHub check with its state and link. A strip of squares in the corner is the whole
  backlog (done, current, skipped, to do). The animation stops when the factory is held, paused,
  blocked or stopped;

  ![The CI gate running: the GitHub checks of the PR, three of six finished](docs/images/floor-ci.png)

  ![The review gate failed: the fix agent works on attempt 1 of 3 while the loop leads back to the PR](docs/images/floor-fix.png)

- the state (working, held, paused, blocked, stopped, done). When **held** at a checkpoint or
  paused, a banner says why and what you can change, with a **Resume** button; **Pause** in the
  header stops the factory before its next session, and **Start over…** in the header's **⋯** menu resets it (below). When **blocked**, a red banner shows the
  reason, the PR and issue links and what to do, and the tab title changes. "Notify me" turns on
  desktop notifications that name the project when it gets blocked or held, whichever page is open;
- the **agent log**, folded away under the other panels: open it to see the running agent's
  actions streaming in (every command, file and message), or pick any earlier session to replay
  its log;
- the **bottlenecks**: where the working time of the newest five backlog items went (each agent
  stage, reviewer agents, CI on step PRs and CI on spec-only PRs), the median time of each and how
  that compares with the first five items, and a chart of the working time per merged PR for every
  item, so a slowdown and its cause stand out. It is computed from the journal; time the factory was
  held, blocked, paused for quota, waiting for a free session or not running doesn't count. Tests an agent runs itself count as
  that agent's time;

  ![The bottlenecks panel: waiting for CI takes 55% of the time of F38 to F42, 3.4 times as long each time as in F01 to F05, next to the chart of working time per merged PR](docs/images/bottlenecks.png)

- subscription quota bars with reset times, and how much of it the factory used;
- backlog progress with the current item's tasks, open factory PRs, cost per agent and per backlog
  item, every finished agent run with its cost, and the event journal.

It listens on port 4545 on all interfaces (hardcoded in `src/ui.ts`), so any browser on the LAN can
open it at `http://<hostname>:4545` if the host's firewall admits the port. Everyone who can open it can
see everything and pause and resume projects, so don't expose it publicly.

#### Access token

Changes that decide what the agents do (**Add project**, **Edit project…**, **Remove project…** and **Start over…**) need an access token. So does the
list of the repositories your GitHub login can push to (`GET /api/repositories`), because it names private ones, and
[dictation](#dictation) (`/api/dictation`), because it keeps this machine busy. `run` and `ui`
print it in the terminal when they start; it is also in `work/dashboard-token`, readable only by you. The
page asks for it at the first such change, when you ask for the list at the **Repository** field or when you press **Dictate**, and the browser remembers it, also after a restart of the
factory. To replace it, delete the file and restart: every browser then asks again. The commands below
don't need it.

The dashboard uses plain HTTP, so the token stops casual access from the LAN, not someone who can read
the network traffic. Agent sessions are denied access to the file.

#### Dictation

The factory can turn a recording into text with [Whisper](https://github.com/ggml-org/whisper.cpp), in the language that
was spoken. It runs on this machine: neither the recording nor the text is sent to another service, no API key is needed, and
the recording is deleted afterwards.

In the form of a [goal project](#goal-projects), press **Dictate** below the goal, speak, and press **Stop**. The text is inserted
at the cursor of the text area, or at the end if you haven't clicked there. Nothing is saved until you save the form. A recording ends by
itself after 3 minutes; **Dictate** then continues.

Browsers allow the microphone only on `localhost` or over HTTPS, so not at `http://<hostname>:4545`. From another machine
on the LAN, forward the port and keep the command running:

```bash
ssh -L 4545:localhost:4545 <hostname>     # then open http://localhost:4545 there
```

To the browser, `localhost` is another address than `<hostname>`, so it asks for the [access token](#access-token) once more. A reverse proxy
with HTTPS works too.

Dictation is optional; without it, the button says what is missing. It needs, on the machine that runs the factory:

- `ffmpeg` on the `PATH`;
- `whisper-cli` of whisper.cpp v1.9.6 on the `PATH`;
- two models in `work/whisper/`: `ggml-large-v3-turbo-q5_0.bin` (Whisper) and `ggml-silero-v6.2.0.bin` (finds the speech, because
  Whisper invents words for silence).

In the factory's directory, with `ffmpeg`, `git`, `cmake`, a C++ compiler and `curl` or `wget` installed:

```bash
git clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp /tmp/whisper.cpp
cmake -S /tmp/whisper.cpp -B /tmp/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF
cmake --build /tmp/whisper.cpp/build -j 8 --target whisper-cli
mkdir -p ~/.local/bin work/whisper
cp /tmp/whisper.cpp/build/bin/whisper-cli ~/.local/bin/     # or another directory on the PATH
sh /tmp/whisper.cpp/models/download-ggml-model.sh large-v3-turbo-q5_0 "$PWD/work/whisper"
sh /tmp/whisper.cpp/models/download-vad-model.sh silero-v6.2.0 "$PWD/work/whisper"
```

Then `/tmp/whisper.cpp` can be deleted: `-DBUILD_SHARED_LIBS=OFF` puts whisper.cpp's own libraries into the program. The factory
needs no restart, unless the directory with `whisper-cli` wasn't on its `PATH` when it started.

The models take 550 MB of disk. A transcription takes about 1 GB of memory and up to 8 threads while it runs, and nothing in between.
Recordings are transcribed one at a time, outside the limit on parallel sessions. On an i7-13700T, 11 seconds of
speech took 20 to 27 seconds and 3 minutes took 99. After 4 minutes a transcription is given up. A recording can have up to
16 MB, and what comes after its first 200 seconds is ignored.

To try it without the page, ask what is missing, then send a recording in any format that `ffmpeg` reads. `<token>` is the access token:

```bash
curl -H 'x-factory: 1' -H 'x-factory-token: <token>' http://localhost:4545/api/dictation
# {"missing":[]}
curl -H 'x-factory: 1' -H 'x-factory-token: <token>' --data-binary @speech.wav http://localhost:4545/api/dictation
# {"text":"Visitors can search the films by title."}
```

The text is empty if nothing was said. When a transcription fails, the answer is a sentence with the reason, and the factory's
terminal has the details.

### Commands

Every command but `ui` works on projects and takes `--project <id>`. With one project you can leave it
out. With several, `run`, `status`, `costs` and `watch` then cover all of them, and every other command
refuses, changes nothing and lists the project IDs.

| Command | What it does |
| --- | --- |
| `npm run factory -- run` | The factory, with the dashboard. Works on all projects, or with `--project` only on that one; the others are then shown as stopped. |
| `npm run factory -- status` | Per project: bootstrap stages, backlog progress, current change and tasks, open factory PRs, last event, cost, running time, blocked and held state. Then whether the factory is running, its total running time, and the shared quota. Read-only, safe while it runs. |
| `npm run factory -- ui` | Only the dashboard, with all projects, for when the factory isn't running. |
| `npm run factory -- watch` | Follows the current agent session live in the terminal. With several projects, every line names its project. |
| `npm run factory -- costs` | The cost report (see [Cost tracking](#cost-tracking)), over all projects with a table per project, or for one. |
| `npm run factory -- pause [reason]` | Stops the project before its next session (see [Checkpoints](#checkpoints-pausing-and-intervening)). |
| `npm run factory -- resume` | Lifts a pause or the pending checkpoint. |
| `npm run factory -- reset` | Starts over (see [Starting over](#starting-over)): shows what it will undo and asks you to type the branch name. `--confirm <branch>` skips the prompt. |
| `npm run factory -- unblock` | Clears a block without a PR right away, instead of waiting for `errorRetryMinutes`. |
| `npm run factory -- once` | Debugging only: one cycle (one stage or one gate pass), then exit. |

Everything is logged in `work/projects/<id>/`: `journal.jsonl` (events), `costs.jsonl` (cost per agent
run) and `logs/*.jsonl` (each OpenCode session's event stream); also PR comments (every gate report) and the OpenCode sessions
themselves (archived by default; set `opencode.archiveSessions` to `false` to see them in the
session list).

## Layout

```
factory.json                  the limit on parallel sessions; defaults for projects: models, prices, budget, checkpoints, gates per PR kind
src/factory.ts                the commands, and a project's cycle: stages, gating, merge or fix
src/workflows.ts              the stages, agents and gate agents of each workflow as data, what comes next on the work branch, and what every session is told
src/supervisor.ts             one loop per project, what each waits for, and how errors stay within one
src/{config,projects}.ts      the project model: project.json over the defaults, validation, paths
src/import.ts                 moves the files of earlier versions into their project
src/slots.ts                  the limit on parallel agent sessions, first in, first out
src/permissions.ts            the generated opencode.jsonc: other projects denied, the firewall for rewrites
src/runtime.ts                running time per project and in total
src/checkpoints.ts            checkpoints, pause and resume
src/costs.ts                  cost ledger and report
src/quota.ts                  the shared subscription quota: what is charged already, and the pause at a limit
src/ui.ts, ui/index.html      the dashboard
src/editor.ts                 adding and editing projects on the dashboard, with the checks on GitHub
src/naming.ts                 the ID of a new project: the question to the model, the check of its answer, a number if it is taken
src/dictation.ts              dictation: what is missing for it, and a recording turned into text with Whisper
src/repository.ts             the new repository of a goal: created on GitHub with its first commit
src/remove.ts                 removing a project: history archived, clones deleted, GitHub untouched
src/token.ts                  the access token for changes on the dashboard
src/overview.ts               the overview: a summary per project, those that need the owner first, totals
src/bottlenecks.ts            where the time goes: the journal replayed into time per activity
src/final.ts                  the pull request that hands a completed goal over to the owner
src/pipeline.ts               the factory floor: the journal replayed into stage, PR, gates and fix loop
src/{backlog,git,github,opencode,gates,state,pr}.ts
gates/*.sh, gates/leak-terms.txt  deterministic gates
.opencode/opencode.jsonc      hard permission limits for every factory session
.opencode/agents/factory-*.md the stages, the fixes and the agent gates; factory-goal-*.md are those of goal projects;
                              factory-project-id.md names a new project
.opencode/skills/             legacy-aware: requirements-extraction, backlog-inventory
                              legacy-blind: clean-room, feature-design
                              both: factory-gate
                              goal projects: goal-delivery (and factory-gate)
                              what a repository starts from: project-foundation, for a rewrite's template, a
                              goal's boilerplate and the item application
openspec/, .agents/skills/    OpenSpec for changes to the factory itself (see below)
templates/openspec-config.yaml no longer used; only a factory started before still reads it
templates/firewall.opencode.jsonc  firewall permissions, part of a rewrite's work/projects/<id>/opencode.jsonc
docs/cutover.md               final verification and cutover (by hand)
```

At run time the orchestrator clones the repository into `work/projects/<id>/factory-<id>/` (on
`rewrite`). Test pods are named after that directory, so they never collide with those of your own
clones. A clone you delete while the factory is paused or stopped is created again when it continues,
from the state on GitHub. Because that directory is under this repository, OpenCode picks up the factory's agents, skills and permissions from
`.opencode/` without copying them into the target. Inside the target, `.factory/` (git-excluded)
holds the clone of the template or boilerplate until it is taken over, the legacy checkout during legacy-aware sessions, the
gate scripts, the config and the gates' output. The project skills the agents follow are those in the target's own
repository: a rewrite's come from [its template](#the-template), a goal's were there or come from [a boilerplate](#a-boilerplate).

## Changing the factory with OpenSpec

The factory's own changes can be planned with OpenSpec too. Open `opencode` in this directory and
type `/openspec` with what you want, or `/openspec-propose "<idea>"`, then `/openspec-apply-change`
and `/openspec-archive-change`. Specs and changes live in `openspec/`, the workflow skills in
`.agents/skills/openspec*`. After upgrading the CLI, run `openspec update` and commit the result.

The skills run prerequisite gates first, the same as film-tracker's (`lifecycle` in
`openspec/config.yaml`). If a check fails, the agent stops and reports without changing files. You
merge each PR yourself.

| Before | Checks | Then |
| --- | --- | --- |
| propose | clean working tree, up-to-date `main` | branch `openspec/<change>/plan`, one PR for the plan |
| apply | no step done in this session yet, clean working tree, no open PR for the change, up-to-date `main` | branch `openspec/<change>/step-<N.M>`, one PR for the next step |
| archive | clean working tree, no open PR for the change, up-to-date `main`, all tasks done (asks otherwise) | branch `openspec/<change>/archive`, one PR for the archive |

This is separate from the target's OpenSpec project. Factory sessions run in the project's clone,
below this directory, so OpenCode finds both sets of skills, and the nearer one (the target's
`.agents/skills/`) wins. Keep the OpenSpec skills out of `.opencode/skills/`: OpenCode ranks that
folder above every `.agents/skills/`, so they would replace the target's version.

## Reusing it for another migration

Add a rewrite project for the other repository, with its product and template repository, on the
dashboard, and the [names of its old stack](#names-of-the-old-stack) in its `project.json`.

## License

MIT
