---
name: migration-spec
description: Turn one backlog item of openspec/migration/FEATURES.md into an OpenSpec change for the target stack - a stack-agnostic spec reverse engineered from the legacy application, a design that maps it onto the target stack and the legacy database schema, and small mergeable implementation tasks that port the item's legacy tests. Adapted from learn-language's reverse-engineer-feature skill. Use in the factory's spec stage and when fixing a plan pull request.
---

# Migration spec

Specify **one** backlog item as an OpenSpec change named `migrate-<id lowercased>-<capability path
with / replaced by ->` (for example F07 on `identity/user-auth` gives
`migrate-f07-identity-user-auth`). Create it with the `openspec-propose` workflow; the project's
lifecycle (`plan-review-pr`) puts it on its own branch and opens the `<change> - plan` pull request.

**Incremental**: describe only the slice this item adds on top of the items above it (already
archived into `openspec/specs/`). Behavior of later items stays out even if it lives in the same
legacy code. When this item refines an earlier requirement, use a MODIFIED requirement.

**Faithful**: document what the legacy application does **today**. No new features, no fixes.

## Steps

1. **Read the item** in `openspec/migration/FEATURES.md`: Scope, Tests, Sources, Notes. Mark it
   `[~]` in the same plan branch.
2. **Read what exists**: `openspec list --specs`, the current spec of this capability (if
   `extend`) and related specs, so you only add what is new.
3. **Research the legacy behavior** (read, don't guess), starting from the item's Sources and Tests
   in `.factory/legacy/` and following the code: UI (routes, components, templates, validation,
   texts, empty, loading and error states), API (endpoints, payloads, status codes, auth), persistence
   (tables, columns, **stored formats**, defaults, constraints), background jobs, external calls,
   configuration. Read every listed legacy test in full.
   - If the item is too large for a few small PRs, narrow it and split the rest into new items
     (next free IDs, placed right after it) in FEATURES.md.
4. **Write the artifacts** (`openspec instructions <artifact> --change <name>` for each):
   - **proposal.md**: Why ("Migrate <item> from the legacy application, keeping its behavior"),
     What Changes, Capabilities (`new` gives New, `extend` gives Modified), Impact (the legacy
     files and tests it derives from, and the target areas it touches).
   - **specs/<capability-path>/spec.md**: the stack-agnostic behavior contract. Use SHALL/MUST.
     Every requirement has at least one `#### Scenario:` with WHEN/THEN, using concrete values
     from the legacy tests. **Every legacy test listed in the item appears as a scenario.** Include
     API contracts that other systems depend on, at the JSON field level.
   - **design.md**: how to build this slice on the target stack, following the template's
     `architecture`, `server-stack` and `testing` skills and the `legacy-parity` skill:
     - *Legacy reference*: legacy files, endpoints, tables and columns with their stored formats.
     - *Target design*: modules and files, endpoints, React screens and components, queries
       (tables and columns exactly as in the legacy schema), external calls and their pod mocks.
     - *Test port plan*: each legacy test, the target test file it goes to, and the data helpers it needs.
     - *Observations*: untested legacy behavior, suspected legacy bugs kept as-is, open questions
       resolved by choosing legacy behavior, and what is left to later items (with IDs).
   - **tasks.md**: small, mergeable vertical slices as the project's `rules.tasks` say. Each
     checkbox names the legacy tests it ports. No checkbox changes the schema.
5. **Validate**: `openspec validate "<change>" --strict`, and fix everything it reports.
6. Let the lifecycle open the `<change> - plan` pull request, then stop.
