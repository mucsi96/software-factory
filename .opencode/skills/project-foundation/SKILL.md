---
name: project-foundation
description: What a repository that the software factory sets up stands on - how the skills, the OpenSpec workflow, the agent instructions, the design system and the application of a boilerplate, or of a rewrite's template, are taken over, and what an application that is set up without one needs. Use in the sessions that write, fix or gate the pull request factory-bootstrap - boilerplate or factory-bootstrap - scaffold, or plan, implement, fix or gate the item `application` of a goal, and in no other session.
---

# Project foundation

A repository that the factory sets up gets its first application, and the rules that every later session follows, in one of two ways: taken
over from a boilerplate, or built by the item `application` of the roadmap. This skill says what has to be there afterwards, for the author,
the fixes and the gates. Your task, and for a goal the `goal-delivery` skill, say what else applies.

A rewrite takes over its template by the same rules: read [In a rewrite](#in-a-rewrite) first.

## What a repository needs

An application that the factory sets up, taken over or new, comes together with all of this:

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
| With an application: its design system, which is the design rules (such as `DESIGN.md`) and the theme files they refer to | The same path, unchanged. Only the product's name is replaced. The layout uses them. |
| With an application: the application with its build, dependencies, tests, scripts and pipeline | As [The application](#the-application) says. |

- **No OpenSpec configuration there:** write the one of "Setting up OpenSpec" in the `goal-delivery` skill, with the context as in the table. The pull request always leaves an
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

**What the pull request leaves** is everything in the list [What a repository needs](#what-a-repository-needs): the application, a test, the pipeline, `AGENTS.md`,
`README.md`, the context in `openspec/config.yaml` and `.gitignore`. Only this differs:

- **The test** is one of the boilerplate's, changed to look for the name. If it has none, add one with the usual tool of the stack.
- **The pipeline** comes from the boilerplate (below).
- **`AGENTS.md`** keeps what is true here, instead of everything.

**The pipeline.** The boilerplate's workflows in `.github/workflows/` replace the first check, `check.yml`. If it has none that builds and tests, write that in `check.yml`, as the list says.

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
- The features of its application. Without an application, also everything else of it: build, tests, CI and deployment. Its design system stays behind too, also if the agent instructions refer to it; that reference then goes. The check of the new repository, `.github/workflows/check.yml`, then stays as it is.
- `README.md`, and the license, except as `LICENSE.boilerplate` (see [The application](#the-application)).
- Settings of agent tools, because they would also bind the factory's sessions in this repository: `opencode.json*`, `.mcp.json`,
  `.claude/settings*.json`, hooks, agents and commands.
- Secrets, tokens and private addresses, also inside a file that is taken over.
- A skill with the name of one of the factory's own, which it would replace: `backlog-inventory`, `clean-room`, `factory-gate`,
  `feature-design`, `goal-delivery`, `project-foundation`, `requirements-extraction`.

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

- a part of the design system is missing, differs in more than the product's name, or isn't used by the layout;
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

## In a rewrite

This section applies only to the pull request `factory-bootstrap - scaffold`, with which a rewrite begins. The template in `.factory/template/` is its
boilerplate, and its tech stack is always taken over too. So [A boilerplate](#a-boilerplate) applies with all its parts,
[The application](#the-application) and what the gates check included, as if your task said both. Only this differs:

- **The product** comes from `product` in `.factory/factory.json`, and from nowhere else. Where the rules above speak of the goal, use its `summary`; it names no
  other stack. The application shows its `title`. Images, packages, hosts and everything else that is to be named after the new repository is named after its `name`.
- **The application always comes along.** If the template has none, build none yourself: bring the rest, and say so in the body. The pull request then fails its
  gate, because a rewrite needs an application to start from, and the owner has to choose another template.
- **The branch is empty but for `LICENSE`**, which stays as it is. There is no first check to replace.
- **The roadmap is the backlog**, which a later session writes. Nothing here refers to it.
- **No OpenSpec configuration in the template:** write one with `schema: spec-driven` and the context, and nothing else.
- **The factory leaves no trace.** `openspec/config.yaml`, `AGENTS.md` and the skills name neither the factory and its process nor the work branch, also not in place of
  what they say about branches and merging. The repository has the template's own workflow when the rewrite is done.
- **No wording of an old application.** `bash .factory/gates/leak-guard.sh . origin/<base>` passes too. A rule of the template that has such a term is
  reworded with the same meaning, not dropped, and the body names it.

**What its gates check** is the same too, with these blockers in addition for the plan gate:

- there is no application, whatever the body says: a rewrite needs an application to start from;
- `LICENSE` was changed;
- the configuration, the instructions or a skill name the factory, its process or the work branch;
- a rule was dropped because of a term that only had to be reworded. One that was reworded with the same meaning is not a finding.
