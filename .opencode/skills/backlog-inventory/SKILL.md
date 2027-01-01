---
name: backlog-inventory
description: Build the product backlog openspec/backlog.md - an ordered list of small, releasable, business-level increments that together rebuild everything the legacy application (in .factory/legacy/) does - plus the private map from items to legacy sources that stays behind the firewall. Use in the factory's inventory bootstrap stage and when fixing its pull request.
---

# Backlog inventory

Write `openspec/backlog.md`: an **incremental delivery plan** for building the product from the
walking skeleton the scaffold stage merged, as a checklist of small increments. The factory takes
the items top to bottom, one OpenSpec change each (requirements, plan, steps, archive).

Follow the `requirements-extraction` skill: the backlog is committed and read by legacy-blind
sessions, so it describes **behavior in business terms only**. No legacy file paths, class names,
endpoints, tables or test titles in it.

**Goal of the whole effort**: when every item is done, `openspec/specs/` describes everything the
product does, and the new application does all of it.

**Agile mindset**: imagine a team building the product from the walking skeleton, shipping a
working, releasable product after *every* increment. Each increment adds one small, user-visible
slice of value. Large features grow across many increments (simplest useful version first, then
refinements, edge cases, bulk variants, settings, polish).

**Boundary**: commit only `openspec/backlog.md`. Write the private map
`.factory/legacy/BACKLOG-SOURCES.md` (never committed; it stays with the legacy checkout). No
changes, specs or source code.

## Steps

1. **Survey the legacy application** thoroughly. Use explore subagents in parallel for big areas.
   Nothing is known about its languages, folders and frameworks: find out from the repository first
   where it keeps each of these, and look in every part of it.
   - **What it says about itself**: its README, its agent instructions (`AGENTS.md.reference`), other docs and to-do lists, and requirements already written down, such as `openspec/specs/` (reuse their capability names and business requirements).
   - **Tests first**: they are the best catalogue of observable behavior. Find them all, whatever they are called and wherever they are: end-to-end, integration and unit tests, in each part of the repository. List every test file and every title in it.
   - **What people see and use**: screens, pages, dialogs and their main parts, commands of a command line, reports, messages it sends.
   - **What it does without a screen**: interfaces that others call, scheduled and background jobs, what happens at the start, external services it uses.
   - **Other deliverables**: whatever else is built, installed or run from the repository, such as plugins, import tools, scripts and the deployment. Other systems that call the product have interfaces that are external contracts.
   - **What cuts across**: signing in and roles, error handling, configuration, languages, screen sizes, files it reads or creates, costs it tracks.

2. **Identify capabilities**: durable kebab-case business names (`meal-planning`, `recipe-import`), never implementation (`RecipeController`) or work (`add-recipes`). No `misc` or `api`.

3. **Slice into small increments**: one item = one change = one capability (create or extend), about one day of work, 1-5 requirements. Split by happy path first and edge cases later, one item before bulk, one kind of thing at a time (recipes typed in, then recipes from a photo), fixed behavior before settings, manual before AI-assisted, core flow before filters and statistics. Every increment is releasable. No data-model-only or API-only items: every item delivers behavior someone can observe.
   - Every legacy test must be covered by exactly one increment (tracked in the private map). One that checks only an internal detail belongs to the increment whose behavior it supports.
   - Every other deliverable that someone uses, such as an import tool, is covered by an increment too.
   - External interfaces (systems that call the product) get their own increments early enough that nothing that depends on them waits.

4. **Order** as a from-scratch build: start with the thinnest end-to-end path through the core value loop, then widen and deepen. Name dependencies explicitly. Group under `##` release milestones.

5. **Write `openspec/backlog.md` in exactly this format** (the factory parses the item lines with a regular expression, so keep them byte-exact):

   ```markdown
   # Backlog

   Each item is one small, releasable increment and becomes one OpenSpec change
   (`<id>-<capability-path with / replaced by ->`) that creates or extends a capability.
   The factory processes items strictly top to bottom.

   Status: `[ ]` todo · `[~]` in progress · `[x]` archived · `[-]` skipped (reason given)

   ## Milestone 1 - <release goal>

   - [ ] **F01 `capability-path` (new)** - <Increment title>: one-line summary of the user-observable behavior.
     - Scope: what users can do after this increment; explicitly what is left for later items.
     - Notes: Depends on: F00. Open questions.
   ```

   - The item line is exactly: `- [ ] **F<nn> \`<capability-path>\` (new|extend)** - <title>`.
   - IDs are consecutive in file order. An item split later gets the next free ID.

6. **Write the private map** `.factory/legacy/BACKLOG-SOURCES.md`: for every item, the legacy tests
   (file › title) and the main legacy sources it comes from, and a final `## Coverage` section
   listing every legacy test file, and every other deliverable, with the item IDs that cover it. The requirements stage of each
   item starts from it, and the requirements gate checks completeness against it.

7. **Validate your own output**: every legacy test is covered once in the map; dependencies point
   upward only; every item line matches the format; `bash .factory/gates/leak-guard.sh .
   origin/<base branch> .factory/legacy` passes after committing.

8. Commit `openspec/backlog.md` on branch `factory/bootstrap-inventory`, push, and open the pull
   request titled `factory-bootstrap - inventory`. In the body, give the number of milestones and
   increments, the first ten increments, and anything ambiguous you decided (and why), in business
   terms. Then stop.
