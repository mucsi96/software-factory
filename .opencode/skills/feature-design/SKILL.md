---
name: feature-design
description: Turn a change's merged requirements (proposal and business-logic specs) into its design.md and tasks.md - an idiomatic design on the project's stack that follows the project skills, and small mergeable implementation tasks - and open the plan pull request. Use in the factory's design stage, when fixing a plan pull request, and in the plan gate.
---

# Feature design

The change's proposal and specs are merged in `openspec/changes/<change>/`. They say what the
product must do, in business terms only. You decide how, following the `clean-room` skill.

## Steps

1. **Branch**: `git fetch origin && git switch <base> && git pull --ff-only`, then
   `git switch -c openspec/<change>/plan`.
2. **Read**: the change's proposal and specs, the related current specs in `openspec/specs/`,
   `openspec/config.yaml` (context and rules), `AGENTS.md`, the project skills in the repository
   that concern the change, and the code it builds on. Run `openspec status --change "<change>"`; the next artifact is `design`.
3. **design.md** (`openspec instructions design --change "<change>"`):
   - *Context*: what the specs need and the existing code and data it builds on.
   - *Decisions*, as far as the change has them: modules and files, interfaces (such as routes,
     payloads and status codes, or commands), data model and migrations (exactly as the project
     skills define it, where they do), screens and components, external services and how the tests
     replace them. One line of reason each. Prefer extending what exists over new mechanisms.
   - *Scenario coverage*: every scenario of the change's specs, mapped to the test that will prove
     it (file and title), of the kind the project's rules for tests prescribe.
   - *Open questions*: what the specs leave open, and the simplest choice made for it.
4. **tasks.md** (`openspec instructions tasks --change "<change>"`): small, mergeable vertical
   slices as `rules.tasks` in `openspec/config.yaml` say. Each checkbox names the scenarios it makes
   pass. Together, the checkboxes cover every scenario.
5. **Validate**: `openspec validate "<change>" --strict` and
   `bash .factory/gates/leak-guard.sh . origin/<base>` (after committing); fix what they report.
6. Commit only `openspec/changes/<change>/design.md` and `tasks.md`, push, and open the pull
   request with `gh pr create --base <base>` titled `<change> - plan`. In the body, summarize the
   main decisions and list the task groups (`## N. ...`). Then stop. Don't implement.

Don't change the proposal or the specs. If they are contradictory or impossible to build, say so in
the PR body and design around it with the simplest reading; the owner can correct the specs.
