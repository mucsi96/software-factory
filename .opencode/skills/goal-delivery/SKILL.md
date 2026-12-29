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
- **Branches**: `factory/bootstrap-roadmap`, `openspec/<change>/plan`, `openspec/<change>/step-<N.M>`,
  `openspec/<change>/archive`. Create yours from the updated `origin/<work branch>`.

## The roadmap

An ordered list of small changes that together reach the goal.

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

## Gates

The `factory-gate` skill defines the conduct, the severities and the verdict file. In a goal project:

- The references are the goal, the roadmap, the change's specs and design, and the repository's own rules.
- What `factory-gate` says about a legacy application, copied code and other stacks doesn't apply.
- Judge code against the conventions of this repository, not against those you would prefer.
- The base branch, the title and the missing human review are the factory's doing, never a finding.
