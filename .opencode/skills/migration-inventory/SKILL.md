---
name: migration-inventory
description: Build the migration backlog openspec/migration/FEATURES.md, an ordered list of small, releasable increments that rebuild the legacy application (in .factory/legacy/) on the target stack. Adapted from learn-language's reverse-engineer-inventory skill. Use in the factory's inventory bootstrap stage.
---

# Migration inventory

Write `openspec/migration/FEATURES.md`: an **incremental delivery plan** for rebuilding the legacy
application from an empty repository on the target stack, as a checklist of small increments. The
factory then takes items top to bottom, one OpenSpec change each (specify, implement step by step,
archive).

**Goal of the whole effort**: when every item is done, `openspec/specs/` describes the legacy
application completely and the target passes the entire ported legacy E2E suite. So the inventory
is about *behavior*, not code structure.

**Agile mindset**: imagine a team rebuilding the app from the walking skeleton the scaffold stage
already merged, shipping a working, releasable product after *every* increment. Each increment adds
one small, user-visible slice of value. Large features are grown across many increments (simplest
useful version first, then refinements, edge cases, bulk variants, settings, polish).

**Boundary**: write only `openspec/migration/FEATURES.md` (and `openspec/migration/README.md` if useful). No changes, specs or source code.

## Steps

1. **Survey the legacy application** thoroughly. Use explore subagents in parallel for big areas.
   - `README.md`, `AGENTS.md.reference`, `docs/`, `TODO.md`, `openspec/specs/` (already-specified capabilities: reuse their names and requirements).
   - **Tests first**: `test/tests/**` is the best catalogue of user-visible behavior. List every spec file and every `test(...)`/`describe(...)` title.
   - Client routes, pages, dialogs, main components (`client/src/**`).
   - Server endpoints, scheduled jobs, background workers, startup behavior, external integrations (`server/src/**`).
   - Database: `server/src/main/resources/db/changelog/` and `parity/legacy-schema.sql` in this repo.
   - Other deliverables: `koreader-plugin/` (its server API is a frozen contract), `mock_*_server/` (test infrastructure to port), `scripts/`, deployment.
   - Cross-cutting: auth (gateway, API tokens), error handling, configuration, health, caching, i18n, responsive behavior, PDF and image processing, cost tracking.

2. **Identify capabilities**: durable kebab-case behavior names (`card-review`, `pdf-word-extraction`), never implementation (`CardController`) or work (`add-cards`). No `misc` or `api`.

3. **Slice into small increments**: one item = one change = one capability (create or extend), about one day of work, 1-5 requirements, a handful of E2E tests. Split by happy path first and edge cases later, one item before bulk, one card or source type at a time, fixed behavior before settings, manual before AI-assisted, core flow before filters and statistics. Every increment is releasable. No data-model-only items.
   - Every legacy E2E test must end up in exactly one increment.
   - External API contracts (KOReader, `/internal/*`) get their own increments early enough that nothing that depends on them waits.

4. **Order** as a from-scratch build: the walking skeleton already exists (scaffold stage), so start with the thinnest end-to-end path through the core value loop (create a source, create one card, study it with grading), then widen and deepen. Name dependencies explicitly. Group under `##` release milestones.

5. **Write the file in exactly this format** (the factory parses the item lines with a regular expression, so keep them byte-exact):

   ```markdown
   # Migration backlog

   Each item is one small, releasable increment and becomes one OpenSpec change
   (`migrate-<id>-<capability-path with / replaced by ->`) that creates or extends a capability.
   The factory processes items strictly top to bottom.

   Status: `[ ]` todo · `[~]` in progress · `[x]` archived · `[-]` skipped (reason given)

   ## Milestone 1 - <release goal>

   - [ ] **F01 `capability-path` (new)** - <Increment title>: one-line summary of the user-observable behavior.
     - Scope: what is in; explicitly what is left for later increments.
     - Tests: `test/tests/x.spec.ts` › "test title", "other test title"
     - Sources: `client/src/app/...`, `server/src/main/java/.../XController.java`
     - Notes: Depends on: F00. Data: tables read/written. Open questions.
   ```

   - The item line is exactly: `- [ ] **F<nn> \`<capability-path>\` (new|extend)** - <title>`.
   - Paths under Tests and Sources are relative to `.factory/legacy/`.
   - Add a final `## Coverage` section listing every legacy test file with the item IDs that cover it, so a gap is visible.

6. **Validate your own output**: every legacy test title is covered once; dependencies point upward only; every item line matches the format.

7. Commit `openspec/migration/` on branch `factory/bootstrap-inventory`, push, and open the pull request titled `factory-bootstrap - inventory`. In the body, give the number of milestones and increments, the first ten increments, and anything ambiguous you decided (and why). Then stop.
