---
name: goal-delivery
description: How the software factory delivers a larger goal in an existing repository - a roadmap of small OpenSpec changes, each planned, implemented step by step and archived in its own pull requests, following that repository's own conventions. Use in every factory-goal-* session (roadmap, plan, implement, archive, fix and the goal gates), and in no other session.
---

# Goal delivery

A repository that people work on has a larger goal, written by its owner. The factory delivers it as a
roadmap of small OpenSpec changes. Every session does one thing, opens (or fixes, or gates) one pull
request and stops; the next session starts from what is merged.

Your task names the **work branch**, the **roadmap file**, the **pull request title** and the **goal**.

## Which rules win

1. Your task: the work branch, the title, one pull request, and that the factory merges.
2. The repository's own rules: `AGENTS.md` (or `CLAUDE.md`, `CONTRIBUTING.md`), its skills
   (`.agents/skills/` and similar), `openspec/config.yaml` (context, rules, guidance, lifecycle), its test
   and check commands.
3. This skill, for what neither says.

The repository's rules are written for people. Read them with these replacements, and follow the rest:

- "the default branch", `main` or `master` as the branch to start from or to target: the work branch.
- "wait for a person", "ask the user", "let the user review or merge": decide yourself, write the decision
  in the pull request body, open the pull request and stop. The factory gates and merges it.
- Another title for the pull request: the title from your task. The factory recognizes its pull requests by it.
- A lifecycle check that looks for open pull requests or a clean, up-to-date branch still applies, against the work branch.

You may read every branch and the whole history. There is no information firewall here, and no wording is
forbidden: existing code may be named, extended, replaced and called what it is.

Never deploy, release, publish, change repository settings, or start workflows by hand.

## Working in the repository

- **Fit in.** Use the stack, structure, names, helpers and test style that are there. Add a dependency or a
  new mechanism only when the plan justifies it. Change only what the task needs.
- **`.factory/`** belongs to the factory and is excluded from git. Put throwaway files into `.factory/out/`. Commit nothing of it.
- **Test environments.** Use the repository's own scripts, and stop what you started. The owner may run
  their own copy on this machine: never stop, remove or reuse containers, pods, databases or processes that
  you didn't start.
- **OpenSpec commands** (`openspec ...`) act on the nearest `openspec/` directory, also one **above** this
  repository, which belongs to another project. Before the first command that writes, run
  `openspec list --json` and check that `root.path` is this repository's top directory
  (`git rev-parse --show-toplevel`). If it isn't, stop using the CLI and create the configuration first (below).
- **Branches**: `factory/bootstrap-boilerplate`, `factory/bootstrap-roadmap`, `openspec/<change>/plan`, `openspec/<change>/step-<N.M>`,
  `openspec/<change>/archive`. Create yours from the updated `origin/<work branch>`.

## The roadmap

An ordered list of small changes that together reach the goal. If your task says that the factory created the
repository, read [A new repository](#a-new-repository) first: it changes some of these rules.

1. **Survey** the code, tests, docs and `openspec/specs/`. Find out what the goal needs that already
   exists. An item never repeats behavior the repository has.
2. **Slice.** One item is one OpenSpec change that creates or extends one capability: about a day of work, 1-5
   requirements, releasable on its own, with something someone can observe. Simplest useful version
   first, then variants, edge cases and polish. No items only for data models, refactoring or tests:
   those belong to the item that needs them. Few items are fine; a small goal can be one.
3. **Order** them so each builds only on earlier ones and the most valuable or uncertain comes first.
4. **Stay within the goal.** Leave out what it doesn't ask for. Where it is ambiguous, take the simplest
   reading and write it down in the pull request body.
5. **Write the roadmap file in exactly this format**; the factory reads the item lines with a regular expression:

   ```markdown
   # Roadmap: <the goal in a few words>

   Each item becomes one OpenSpec change (`<id>-<capability>`, lowercase, `/` replaced by `-`).
   The factory delivers them top to bottom.

   Status: `[ ]` todo · `[~]` in progress · `[x]` archived · `[-]` skipped (reason given)

   - [ ] **F08 `film-search` (new)** - Search by title: a visitor finds a film by a part of its title.
     - Scope: what works after this item, and what is left to later ones.
     - Notes: depends on F07. Open questions.
   ```

   - The item line is exactly `- [ ] **F<nn> \`<capability>\` (new|extend)** - <title>`. The capability is a
     durable kebab-case name; use the names in `openspec/specs/` for existing ones (`extend`).
   - IDs are consecutive and start at the one your task names. Never reuse an ID of another list.
   - Leave every other backlog or roadmap as it is.
6. **Set up OpenSpec only if your task says it is missing** (next section).
7. Commit only the roadmap file (and that configuration). In the pull request body, list the items, how
   they reach the goal, what already existed, and your decisions.

### Setting up OpenSpec

Write `openspec/config.yaml` by hand. Don't run `openspec init`: it adds files for tools nobody asked for. Never replace or
rewrite an existing configuration.

```yaml
schema: spec-driven

context: |
  <What the product is. Its stack, structure and conventions as they are, with paths.
  The commands that build, check and test it, and how CI runs them.>

rules:
  specs:
    - Describe observable behavior with concrete example values, so that a test can be written from every scenario.
  tasks:
    - Each checkbox (`- [ ] N.M ...`) is a small change that can be merged as its own pull request and leaves the build and the tests green. Put a behavior's test in the same checkbox.
```

Then check that `openspec list --json` names this repository as its root.

## The plan of an item

One pull request with all planning artifacts of the change named in your task: proposal, specs, design and tasks.

1. Use the `openspec-propose` skill with exactly that change name. Read the item in the roadmap, the related
   specs and the code it builds on.
2. **proposal**: names the roadmap item and what it contributes to the goal. **specs**: everything the item promises, as
   requirements with scenarios that have concrete values; MODIFIED where it changes existing behavior,
   REMOVED where it takes some away. **design**: decisions with a reason each, and which test
   proves each scenario. **tasks**: `## N. <group>` with checkboxes `- [ ] N.M <text>` (the factory reads
   them), each mergeable on its own or marked "(ships with N.M)", together covering every scenario.
3. If the item is too large, narrow it and add the rest as new items right after it, with the next free IDs.
4. Mark the item `[~]` in the roadmap. Commit only the change's directory and the roadmap.
5. `openspec validate <change> --strict` passes. Don't implement anything.

## A step

1. Use the `openspec-apply-change` skill for the change. The step is the first unchecked checkbox; add the
   following ones of the same group only if it can't be merged without them.
2. Work test-first, from the scenarios' concrete values. If a spec removes behavior, remove its
   tests too and list them in the pull request body with the requirement that justifies it. Never skip, focus or weaken a test.
3. Run the repository's checks, and the tests the step affects. CI runs the rest.
4. After committing, run `bash .factory/gates/test-guard.sh --report-deleted . origin/<work branch>`.
5. If the step changes what a user sees, save screenshots of every affected screen and state to
   `.factory/out/screenshots/` (`<screen>-<state>-<viewport>.png`), at desktop (1400x900) and phone (390x844)
   size unless the repository names others.
6. Tick the checkboxes. In the pull request body, list them, the scenarios with their tests, and your decisions.

## The archive

1. Use the `openspec-archive-change` skill; sync the delta specs into `openspec/specs/`.
2. Mark the item `[x]` in the roadmap. Commit only `openspec/`.
3. `openspec validate --all --strict` passes.

## A new repository

This section applies only if your task says that the factory created the repository for the project. Where it differs from the
rest of this skill, it wins.

Such a repository began with a `README.md` and a first check, `.github/workflows/check.yml`, that only looks for the markers of
a merge conflict. Whether it has an application by now, look yourself: on the work branch, or as a gate on the pull request's
base. A README, a licence, notes and the first check are none. Neither are skills, agent instructions and an
OpenSpec configuration, also if they describe a stack. An application can have come from a boilerplate, or the owner can have merged one before the
project started over.

### Its roadmap

If there is an application, write the roadmap by the usual rules, without an item that sets one up. If there is none:

1. **The first item is `application` (new)**, with exactly this capability name and a title like the one in the example. It delivers
   the smallest running application for the goal, with its build, a test and CI: a page, or a command, that shows
   the application's name. It has no feature of the goal. It is the only item for foundations; every other one delivers a part of the goal.
2. **One line above the items names the stack and the reason**: `Stack: <what>, because <why>.`, between the status legend and the
   first item. The owner can change it there before anything is built, so name the stack nowhere else: the
   item's notes and the OpenSpec context refer to this line.
3. **Choose the stack** in this order:
   1. What the goal says. The goal is then the reason.
   2. Otherwise what the skills taken over from a boilerplate describe. They are then the reason:
      `Stack: React with Rust and Axum, because the skills taken over describe it.`
   3. Otherwise, and for a part that neither names, the simplest one that fits the goal and
      - whose toolchain is installed on this machine (look: run its version commands) or comes with the project's own package manager,
        because every later session builds and tests with it here;
      - that builds and tests in GitHub Actions;
      - that needs no paid service, account or secret.

   If the stack of the goal or of the skills has a toolchain that is missing here, keep it, and say in the pull request body what has to be installed.
4. **The OpenSpec context**, if your task asks for the configuration, says what the product is, and that the roadmap (with its path)
   names the stack until the application is there. It names no stack, structure or commands. The rest of the
   configuration is as in "Setting up OpenSpec".

For the goal "Visitors find a film by a part of its title.":

```markdown
# Roadmap: visitors find films

Each item becomes one OpenSpec change (`<id>-<capability>`, lowercase, `/` replaced by `-`).
The factory delivers them top to bottom.

Status: `[ ]` todo · `[~]` in progress · `[x]` archived · `[-]` skipped (reason given)

Stack: TypeScript on Node 24 with SQLite and Playwright, because the search needs one small server and Node is installed here.

- [ ] **F01 `application` (new)** - The application starts and shows its name: stack, tests and CI are set up.
  - Scope: one page with the name "Film Search", its test, and a pipeline that builds and tests it on every pull request. No search yet.
  - Notes: the stack is on the line `Stack:` above.
- [ ] **F02 `film-search` (new)** - Search by title: a visitor finds a film by a part of its title.
  - Scope: a search field and the list of films that match. Sorting is left out.
  - Notes: depends on F01. Open: where the films come from.
```

### Its application

The plan and the steps use the stack that the line `Stack:` of the merged roadmap names. The owner can have changed it at the checkpoint, so
don't take it from the roadmap's pull request. The line also wins over a skill that describes another stack: follow only the rules of such a
skill that hold for any stack.

This is for the item `application`; later items follow the usual rules.

**The plan** puts all of this into the first checkbox, even if that makes it larger than others: without the pipeline the
application would merge unchecked, and without the application the pipeline has nothing to build. Add more checkboxes only for what can come later. The
specs say what the application shows. The build, the pipeline and the instructions aren't behavior of the product: they belong in the design and the tasks.

**The first step** delivers together:

1. **The application** with its build: it starts with one command and shows its name. No feature of the goal yet.
2. **A test** of what it shows, which fails if the name is missing. Tests can run twice at the same time on this machine: use free ports, and
   derive the names of containers and databases from the checkout's directory.
3. **The pipeline**, in `.github/workflows/check.yml`: steps that build and test the application replace the step that looks for conflict markers,
   and the comment at the top that announces this goes. Set `timeout-minutes` to what the build needs. The trigger stays `pull_request` without a
   filter for branches or paths, because a pull request without a check, also one that changes only `openspec/`, fails its `ci` gate. The permissions stay `contents: read`.
4. **`AGENTS.md`**: what the product is, the stack, the structure, the conventions, and the commands to start, build, check and test. Run each
   command as you wrote it before you commit. If it was taken over from a boilerplate, add this to it and keep what it says. Remove nothing that
   was taken over, also no skill for another stack: the owner decides about that.
5. **`README.md`** says how to start the application.
6. **The context in `openspec/config.yaml`** refers to `AGENTS.md` for the stack and the commands, instead of to the roadmap. Leave the rest of the file as it is.
7. **`.gitignore`** has everything that the build, the tests and the package manager create.

No step of this item sets up a deployment or publishes anything: no such job, and no push of a package, an image or a release.

### What its gates check

**The roadmap.** If the base has no application, each of these is a blocker:

- the first item isn't `application` (new), or another item is for foundations only;
- the line `Stack: …, because ….` above the items is missing;
- the stack contradicts the goal, or, if the goal names none, the one that skills taken over from a boilerplate describe;
- neither the goal nor such skills name the stack, and it can't be built and tested here and in GitHub Actions without
  a paid service, account or secret;
- a new `openspec/config.yaml` doesn't refer to the roadmap for the stack, or names a stack itself.

The item `application` is then never "an item the goal doesn't need", and a context without the stack and the checks is correct.
If the base has an application, an item that sets one up is a blocker, and the usual checks apply.

**The plan of `application`.** Each of these is a blocker:

- the stack isn't the one on the line `Stack:` of the roadmap on the base branch, also if a skill describes another one;
- the first checkbox leaves out a part of what the first step delivers (the list in "Its application"), or the design doesn't say how the pipeline builds and tests;
- a checkbox sets up a deployment, publishes something, or delivers a feature of the goal.

A first checkbox that is larger than others is then correct, and so are specs that don't mention the build, the pipeline and the instructions.

**The review of its first step.** Each of these is a blocker:

- the log of the pipeline's run on this pull request (`gh run view <id> --log`) doesn't show that the application was built and its test ran. A green check alone proves nothing: the first check was green too;
- the trigger has a filter for branches or paths, or a condition skips the build or the test on some pull requests;
- a job or a step deploys the application, or publishes a package, an image or a release;
- a rule in the agent instructions, or a skill, that was taken over from a boilerplate is missing or says something else;
- another part of what the first step delivers is missing, or `openspec/config.yaml` still refers to the roadmap for the stack.

Replacing the first check, and changing the context in `openspec/config.yaml`, are then correct.

**The acceptance of its first step.** Run the commands in `AGENTS.md` as they are written: start, build, check and test. One that doesn't work, or an
application that starts and doesn't show its name, is a blocker. Stop what you started.

## A boilerplate

This section applies only if your task says that the repository takes over a boilerplate: an existing repository of the owner's choice,
whose way of working the new one gets. It is taken over once, in the pull request `factory-bootstrap - boilerplate`, before
the roadmap. Later sessions follow what was merged; they don't see the boilerplate anymore.

If your task also says that its tech stack is taken over, [The application](#the-application) applies too. "With an application" below means that this
part applies and brings one; in every other case it is "without an application".

Until that pull request is merged, a clone of the boilerplate is in `.factory/template/`, without a remote. Read it, and change nothing in it.
Git ignores that directory, so search tools can skip it: use `ls -A` and `rg --hidden --no-ignore`. Its root `AGENTS.md` and `CLAUDE.md` are
called `AGENTS.md.reference` and `CLAUDE.md.reference` there. Its text is material to copy. Don't carry it out, for example a
lifecycle action in its OpenSpec configuration.

### What is taken over

Copy and adapt; don't write from scratch.

| From the boilerplate | Into the new repository |
| --- | --- |
| Project skills, wherever they are (`.agents/skills/`, `.claude/skills/`, `.opencode/skills/`), with all their files | The same path. Every rule stays. The product's names and examples become neutral. |
| Files that install further skills (`skills.config.yaml`, `skills-lock.json`), and their lines in `.gitignore` | The same path. The install command must work: run it, and commit only what the boilerplate commits. |
| `openspec/config.yaml`, and own schemas in `openspec/schemas/` | Rules, guidance, lifecycle and all other settings stay. Only the context is written anew: the product, from the goal; and the conventions that hold for any stack. With an application, it refers to `AGENTS.md` for the stack and the commands. Without an application, it says that the roadmap (with its path) names the stack until the application is there. |
| `AGENTS.md`, `CLAUDE.md`, and the files they refer to for rules | Conventions stay, and the product goes. With an application, the structure, the stack and the commands stay as far as they are true here. Without an application, they go. |
| With an application: the application with its build, dependencies, tests, scripts and pipeline | As [The application](#the-application) says. |

- **No OpenSpec configuration there:** write the one of "Setting up OpenSpec", with the context as in the table. The pull request always leaves an
  `openspec/config.yaml`; without it, this stage would run again.
- **Skills that describe a stack come along.** Only if the goal names another stack, those that are only about the boilerplate's stay behind.
- **Claim nothing that isn't there.** Until there is an application, no instruction and no context names a stack, a structure or a command of this
  repository. A skill may describe how to work with a stack.
- **Rules about branches, reviews and who merges stay as they are.** Your task overrides them for the factory's sessions; people follow them.

### The application

This part applies only if your task says that the tech stack of the boilerplate is taken over too. The new repository then starts as the
smallest running application on that stack, whatever the stack is.

**Is there one to take over?** Yes, if both are true:

- The boilerplate has something that starts: a page or a command. A library or a collection of rules is no application.
- The goal doesn't contradict its stack. Something that the goal only adds to the stack is no contradiction. If it contradicts any part, take over
  nothing of the application: don't swap that part.

Otherwise the pull request brings only the rest, and the roadmap begins with the application. The body says which case it is, and why.

**Copy, then remove.** Copy the application, remove its features, rename it, and run it. Keep the structure and the versions of the lock file, and let the
package manager drop the dependencies that are no longer used.

- **Stays:** what every feature needs, such as the layout, the navigation, error handling, sign-in, configuration, the database connection with its migrations, the
  test setup, scripts, settings of the formatter and the linter, and container files.
- **Goes:** the features, with their screens, tables, migrations, jobs, sample data, mocks, tests and dependencies; and whole parts that the goal doesn't need, like a
  second client.
- **It starts on this machine without a secret or a paid service.** What can't, goes too, and the body says so. If the toolchain is missing here, keep the
  stack, and say in the body what has to be installed.
- **It shows the project's name**, or a title made of it: "Film Search" for `film-search`. It has no feature of the goal yet. Write no spec for it.

**What the pull request leaves** is everything in the list "The first step" of [Its application](#its-application): the application, a test, the pipeline, `AGENTS.md`,
`README.md`, the context in `openspec/config.yaml` and `.gitignore`. Only this differs:

- **The test** is one of the boilerplate's, changed to look for the name. If it has none, add one with the usual tool of the stack.
- **The pipeline** comes from the boilerplate (below).
- **`AGENTS.md`** keeps what is true here, instead of everything.

**The pipeline.** The boilerplate's workflows in `.github/workflows/` replace the first check, `check.yml`. If it has none that builds and tests, write that in `check.yml`, as for the first step.

- The trigger `pull_request` loses its filters for branches and paths. Jobs may stay conditional on the changed files, as long as every pull request, also one
  that changes only `openspec/`, has a job that isn't skipped, and a change of the application has it built and tested.
- It passes without a secret. A job that needs one, or a runner of the boilerplate, is adapted or left out, and the body says so.
- A schedule stays only for jobs that neither deploy nor publish.
- The permissions only read, such as `contents: read`. Only a job that is switched off may have others.

**Deployment is switched off.**

- Every job that deploys, or publishes a package, an image or a release, gets the condition `vars.DEPLOY_ENABLED == 'true'` in addition to its own ones, with these
  in brackets: `if: vars.DEPLOY_ENABLED == 'true' && (<its own>)`. If a job also builds or tests, only its steps that publish get it.
- Images, packages, releases, hosts and everything else that names a target, also in scripts and configuration files, are named after the new repository or are
  variables without a value. Nothing here may reach what the boilerplate deploys.
- `AGENTS.md` says how deployment is switched on: `DEPLOY_ENABLED`, which only the owner sets, and the names of the other variables and secrets it needs. It also says that every new
  job of this kind gets the same condition.
- The factory denies shell commands that name some deploy scripts. Copy their directory as a whole, and change them with the edit tool.

**Secrets.** Never copy an `.env` file, a key or a token; an example file comes along without values. Search the staged diff for them before every commit: a later
commit doesn't remove a secret from the history. `AGENTS.md` or `README.md` names the variables that have to be set, without values.

**The license.** If the boilerplate has one and belongs to another owner than this repository, its text comes along unchanged as `LICENSE.boilerplate`, names included. Otherwise it stays behind.

### What stays behind

- Specs, changes (archived ones too), roadmaps and backlogs, and everything else about the boilerplate's product.
- The features of its application. Without an application, also everything else of it: build, tests, CI and deployment. The check of the new repository, `.github/workflows/check.yml`, then stays as it is.
- `README.md`, and the license, except as `LICENSE.boilerplate` (see [The application](#the-application)).
- Settings of agent tools, because they would also bind the factory's sessions in this repository: `opencode.json*`, `.mcp.json`,
  `.claude/settings*.json`, hooks, agents and commands.
- Secrets, tokens and private addresses, also inside a file that is taken over.
- A skill with the name of one of the factory's own, which it would replace: `backlog-inventory`, `clean-room`, `factory-gate`,
  `feature-design`, `goal-delivery`, `requirements-extraction`, `target-scaffold`.

### Its pull request

1. Search what you took over for the boilerplate's names (repository, product, database, hosts) and its domain words, and make them neutral. `LICENSE.boilerplate` stays as it is.
2. No line begins with the markers of a merge conflict, or the first check fails. Indent them in a skill that shows some.
3. `openspec list --json` names this repository as its root, `openspec validate --all --strict` passes, and `openspec lifecycle actions` lists the same
   actions as in the boilerplate.
4. The body lists what was taken over, what was adapted, and **what was left out although it isn't about the product, with the reason**.
   If your task says that the tech stack is taken over too, it also says whether there is an application, and if not, why.
5. With an application: every command in `AGENTS.md` works as it is written, and `bash .factory/gates/deploy-guard.sh . origin/<work branch>` passes.

### What its gates check

**The plan gate.** Compare the pull request with `.factory/template/`, file by file. The rules for a roadmap or a plan don't apply to it. Each of these is a blocker:

- there is no `openspec/config.yaml`, or OpenSpec doesn't accept it;
- a skill, a rule, a guidance or a lifecycle action of the boilerplate is missing or says something else, and the body gives no good reason;
- something is there from the list of what stays behind;
- the boilerplate's product is named, or described in the context or the instructions;
- the context or the instructions claim a stack, a structure or a command that this repository doesn't have;
- something is there that neither comes from the boilerplate nor is asked for above.

If your task says that the tech stack is taken over too, each of these is a blocker as well:

- there is no application, and the body gives no reason that [The application](#the-application) accepts; or there is one, although the goal contradicts its stack.

And with an application:

- a feature of the boilerplate came along: a screen, a table, a job, a test or a dependency of it;
- the log of the pipeline's run on this pull request (`gh run view <id> --log`) doesn't show that the application was built and its test ran. A green check alone proves nothing;
- a pull request can stay without a check, or change the application without having it built and tested;
- a job or a step deploys or publishes without waiting for `vars.DEPLOY_ENABLED == 'true'`. Look at every job yourself: the gate `deploy-guard` knows only some commands;
- something names a place where the boilerplate deploys or publishes;
- a secret is in any commit of the pull request (`git log -p origin/<base>..HEAD`), also if a later one removes it;
- another part of what the pull request leaves is missing, the instructions on how deployment is switched on and a due `LICENSE.boilerplate` included.

**The acceptance gate.** It has no scenarios or screenshots to check here. Run the commands in `AGENTS.md` as they are written: start, build, check and test. One that doesn't work, or an application that
starts and doesn't show the project's name, is a blocker. Stop what you started. If the body says that no application was taken over, there is nothing to run: pass. The plan
gate judges the reason.

## Gates

The `factory-gate` skill defines the conduct, the severities and the verdict file. In a goal project:

- The references are the goal, the roadmap, the change's specs and design, and the repository's own rules.
- What `factory-gate` says about a legacy application, copied code and other stacks doesn't apply.
- Judge code against the conventions of this repository, not against those you would prefer.
- The base branch, the title and the missing human review are the factory's doing, never a finding.
