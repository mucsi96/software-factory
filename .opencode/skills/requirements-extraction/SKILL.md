---
name: requirements-extraction
description: How to turn the legacy application (read-only in .factory/legacy/) into business-logic-only requirements that carry everything the product does and nothing of how the legacy code does it. Use in the factory's legacy-aware sessions only - inventory, requirements, the requirements gate and their fixes. Covers the information firewall, what a spec may and may never contain, turning legacy tests into scenarios, and the self-checks.
---

# Requirements extraction

You are on the legacy-aware side of an **information firewall**. You can read the legacy
application in `.factory/legacy/`. Everyone who designs, builds and reviews the new application
cannot: they get the specs you write and the project skills, nothing else. The new code must look
as if it had been written from scratch, idiomatically for its own stack, by someone who never saw
the legacy code.

So the specs are the only thing that crosses, and they must be:

- **complete** in business logic. Whatever the product does that the specs don't say is lost.
- **free of implementation**. Whatever of the legacy implementation the specs mention leaks
  across and drags the old design (its classes, enums, tables, endpoints, framework habits) into
  the new code. That is the failure this skill exists to prevent.

## Where things are

| Path | What it is |
| --- | --- |
| `.factory/legacy/` | The legacy application. **Read-only.** Its `AGENTS.md.reference` describes the legacy stack; it doesn't apply to this repository. |
| The tests in `.factory/legacy/` | The best catalogue of observable behavior. Find out from the repository where they are and how they are named: each part of it can have its own. |
| `.factory/legacy/BACKLOG-SOURCES.md` | The inventory's private map from backlog items to the legacy tests and code they come from (if present). It stays behind the firewall, never commit it. |
| `openspec/backlog.md` | The backlog: business-level increments, top to bottom. |
| `openspec/specs/` | The requirements already delivered. |

## What a spec contains: business logic

Write as a product owner who knows the product thoroughly, not as an engineer who read its code.

- **What users can do and see.** Capabilities and workflows, the information and the controls each
  screen offers in user terms ("next to the rating stars, a menu offers Hide"), the texts users
  read (labels, messages, empty and error states) exactly where users rely on them, and what users
  see in each state (loading, empty, failure, success).
- **Rules.** Calculations, scheduling (a public algorithm by its public name and the parameters that
  matter, for example "the Luhn check of a card number"), validation and limits, ordering,
  defaults, how "today" is decided (the user's time zone), states and transitions of domain things
  in domain words, who may do what in business terms.
- **What the product remembers.** The domain information that must be kept and survive, in domain
  words: "every cooked meal records the recipe, the day and the number of portions". Never how it
  is stored.
- **Responsive behavior** in user terms: "on a phone-sized screen the recipe's photo and title fit
  without scrolling; a long list of ingredients scrolls inside itself".
- **External services** in business terms: what is generated from what, which choices the user
  has (models a user can pick are user-visible), what users see when it fails. Not requests,
  prompts or provider APIs.
- **Odd behavior worth keeping.** If the legacy app does something surprising that users rely on,
  state it plainly as a requirement. Never call it a quirk, a bug kept as-is, or legacy behavior.

## What a spec never contains

- **Any trace of the legacy implementation**: class, component, service, module, file, function
  and variable names; framework, library and language names; "legacy", "old", "original",
  "currently", "as before", "migrate", "port", "parity". The `leak-guard` gate fails such lines.
- **Data model**: tables, columns, types, IDs and their formats, stored representations, enum
  constants (`IN_REVIEW`: write "a recipe that is still in review"), JSON shapes, materialized views.
  The data model belongs to the design and the project skills, which the owner defines.
- **API**: endpoints, methods, payloads, field names, status codes, headers. The design decides them.
- **UI technology and structure**: components, routes, CSS, animation timings, library widgets
  (the library's name for a menu or a message). Describe what the user sees and can do.
- **Test mechanics**: SQL arrangements, locators, test file names and test titles as references.

**The one exception: external interfaces.** A system outside this product that calls it (for
example a plugin in another program, or another application that reads this one's data) can't change
with the rewrite. Find the caller's code as evidence, then state that interface exactly (method, path,
authentication, fields, formats) in a requirement named `External interface - <caller>`. Nothing
else qualifies; the product's own client is not external.

## Legacy tests become scenarios

Each legacy test in the item's scope becomes at least one scenario, rewritten as observed behavior:

- **GIVEN**: the domain situation, with the test's concrete values ("a recipe Lentil soup for
  4 portions with 300 g of lentils, planned for tomorrow"), not how the test creates it.
- **WHEN**: what the user (or the external caller) does.
- **THEN**: what is observable afterwards: what the user sees, or what the product remembers
  ("the shopping list has 150 g of lentils"), never a table row.

Keep every check the legacy test makes; a check that you drop is behavior that will silently go
missing. Then read the legacy code behind the scope for behavior no test covers (validation, empty
and error states, limits, ordering) and add scenarios for it.

## The requirements pull request

For the requirements of one backlog item. These rules win over the repository's OpenSpec rules and
lifecycle where they differ; follow those in everything else.

1. **Branch**: `git fetch origin && git switch <base> && git pull --ff-only`, then
   `git switch -c openspec/<change>/requirements`.
2. **Only the proposal and the specs.** Write no design and no tasks, also if the repository's workflow
   asks for all artifacts at once: a later session, which can't see the legacy application, writes them.
3. **The proposal** names the backlog item (ID and capability) from `openspec/backlog.md` that the
   change delivers, and says why in product terms.
4. **The specs** have business logic only, as above. Every scenario has concrete example values (names,
   words, numbers, dates relative to today) and observable outcomes, so that a test can be written from
   it alone.
5. Run `openspec validate "<change>" --strict` and the self-checks below.
6. Commit only `openspec/changes/<change>/` and `openspec/backlog.md`, push, and open the pull request
   with `gh pr create --base <base>`, titled `<change> - requirements`. In the body, summarize the
   proposal in two or three sentences, and list the capabilities and the requirements with their
   numbers of scenarios. Then stop.

## Self-checks before you open the pull request

1. Would your text be the same if the legacy application had been written in another language
   with another database and another UI framework? If a sentence would change, it describes the
   implementation: rewrite it as behavior.
2. Could someone who has never seen the legacy code build exactly this behavior from your text and
   the project skills alone? If they'd need to look something up, add it.
3. Search your own files for the terms in `.factory/gates/leak-terms.txt` and, if it is there,
   `.factory/leak-terms.txt` (this project's own), and for legacy class, enum and table names. Run `bash .factory/gates/leak-guard.sh . origin/<base branch>
   .factory/legacy` after committing.
