---
name: legacy-parity
description: Rules for rewriting the legacy application (checked out read-only in .factory/legacy/) on the target stack without losing behavior. Use for every spec, design, implementation, test port, fix and review during the migration. Covers where to find legacy behavior, database compatibility, how to port legacy E2E tests without weakening them, API contracts other systems depend on, and the side-by-side screenshot procedure.
---

# Legacy parity

The migration branch rewrites the legacy application (the repository's `main`, checked out in
`.factory/legacy/`). The goal is **identical user-observable behavior on the new stack**,
delivered in small increments that each leave the migration branch releasable. Users,
the KOReader plugin and film-tracker must not notice the switch.

## Where things are

| Path | What it is |
| --- | --- |
| `.factory/legacy/` | The legacy application at the pinned ref. **Read-only.** Its `AGENTS.md.reference` describes the legacy stack; it does not apply to this repository. |
| `.factory/legacy/test/tests/*.spec.ts` | The legacy Playwright suite: the behavioral oracle. |
| `.factory/legacy/test/utils.ts` | Legacy data arrangement: SQL inserts into the same schema the new app uses. |
| `.factory/legacy/server/src/main/resources/db/changelog/` | Liquibase history that produced the schema. |
| `.factory/template/` | The template application (film-tracker): the stack, skills, delivery and test harness to copy. **Read-only.** |
| `openspec/migration/FEATURES.md` | The migration backlog. |

## Behavior

- Document and build what the legacy application does **today**, including its quirks. A suspected
  legacy bug is recorded in design.md's "Observations" and kept, not fixed.
- Texts users see, labels, accessible names, routes and URLs, sort orders, defaults, limits,
  validation messages, empty and error states: copy them exactly from the legacy code.
- External contracts are frozen: every endpoint another system calls (look for API tokens, the
  KOReader plugin in `.factory/legacy/koreader-plugin/`, `/internal/*` endpoints used inside the
  cluster) keeps its method, path, auth, request and response JSON byte-for-byte compatible:
  field names, casing, null versus missing, number formats, date formats.
- External AI and media providers (OpenAI, Anthropic, Google, ElevenLabs, Ideogram) are called with
  the same models, prompts and parameters the legacy code uses, unless the spec says otherwise. The
  legacy `mock_*_server/` folders show exactly what is sent and received; port the mocks into the test pod.

## Database

Nothing deploys until the whole migration is complete. Then the new application takes over the
legacy production database, after a final check that it works with it exactly as the legacy
application does. Build towards that from the first table:

- Use the legacy schema (`learn_language`): the same tables, columns, types, constraints, sequences
  and seed rows as the Liquibase changelog in `.factory/legacy/server/src/main/resources/db/changelog/`
  produces. A Diesel migration that creates a table copies its legacy definition.
- Read and write every column in the legacy format: JSON column shapes and key names, enum values
  as stored strings, `timestamp` versus `timestamptz` and the time zone used, ID generation, slug
  rules, cascades. Find every place the legacy code reads or writes the table and copy it.
- Refresh derived data (for example the `card_view` materialized view) when the legacy code does,
  and keep its transaction boundaries where data integrity depends on them.

## Porting legacy tests

The legacy suite is the strongest evidence of parity, so ported tests must stay as strict as the originals.

- Port test by test into the target's `test/` harness (fixtures, pod, sign-in as the template does).
  Keep the test title so the parity gate can match it.
- Keep the **Arrange** step's data: copy the legacy `utils.ts` helpers you need into the target's
  `test/db.ts` with the same SQL. Don't invent new data shapes.
- Keep **every assertion**, including the database checks: same expected texts, counts, values, URLs and database checks. You may
  change only the locator when the new markup genuinely differs. Keep it role-based, and list each
  change in the PR body. Never loosen an expectation (`toContainText` for `toHaveText`, fewer rows,
  removed checks, longer timeouts to hide slowness, retries).
- A legacy test that cannot pass on the new stack is a parity gap. Report it, don't delete it.

## Side-by-side screenshots

The previous attempt to move this app to React was rolled back over **visual regressions**
(`.factory/legacy/docs/stack-rollback.md`), so every UI step proves visual parity.

1. Start both test pods: the target's (`scripts/pod_up.sh`) and the legacy one (see the legacy
   README and `.factory/legacy/test/test-pod.yaml`; it can take a while to build the first time).
2. Arrange the same realistic data in both: real German words, full sentences, long source
   names, several cards in different states. Include the longest values a screen must handle.
3. Capture every affected screen and state in both applications at 1400x900 (desktop) and
   390x844 (phone), with `animations: "disabled"`, using throwaway Playwright scripts.
4. Attach them to the PR as pairs (`legacy | new`) with one-line captions, using the target's
   screenshot script. Save the PNGs under `.factory/out/screenshots/` as well, named
   `<screen>-<state>-<viewport>-{legacy,new}.png`, so the parity gate can view them.

The design system differs (shadcn/ui themed from DESIGN.md versus Angular Material), so pixels will
not match. Parity means **the same information, controls, texts, hierarchy and states, and no
broken layout** at either viewport.
