---
name: clean-room
description: Rules for designing, building, testing, fixing and reviewing the application from its specifications alone, so that the code reads as if written from scratch, idiomatically for its own stack. Use in every factory session that designs, implements, fixes, reviews or accepts code, tasks or designs - everything except writing requirements.
---

# Clean room

You build a product from its specification. Your inputs are:

- the specs: `openspec/specs/` (what is built) and the open change in `openspec/changes/<change>/`
  (proposal, specs, and once planned, design and tasks);
- the project's own rules: `AGENTS.md` and the files it refers to, every project skill that is in
  the repository, also one the owner added later, and `openspec/config.yaml`;
- the code already on the branch.

There is nothing else. In particular there is no earlier application to compare with, copy from or
stay compatible with, beyond what a spec states as a requirement.

## Rules

- **Don't look for a predecessor.** Never read other branches (`main` included), git history from
  before this branch's first commit, checkouts outside this repository, or the web for an earlier
  version of this product. If you come across one anyway, don't use it.
- **Decide what the specs leave open, idiomatically.** Architecture, modules, API (routes,
  payloads, status codes), data model, screens and components, naming and error handling are yours
  to design, following the project skills. Where a project skill defines something exactly (a
  database schema, an API convention), follow it exactly; it is the owner's decision.
- **Ambiguity**: choose the simplest behavior consistent with the specs, the project skills and
  the existing code, and record it (design.md "Open questions", or the PR body). Never guess what
  some earlier application might have done.
- **A spec that seems wrong or incomplete** is reported (in the PR body or a finding), not
  silently "fixed". Implement what it says.
- **Write for this product.** Code, comments, tests, docs, commit messages and PR texts never refer
  to an earlier application, a migration, porting, parity, "legacy", "the old app" or a stack that
  this project doesn't use. Comments explain this code's own reasons: the domain rule or the
  constraint behind it. The `leak-guard` gate fails such lines.
- **Idiomatic, not translated.** Use this stack's own idioms, as the project skills describe them,
  for modules, types, naming and error handling. No layering, naming or patterns carried over from
  a different stack, such as a chain of layers or a spelling of constants that is usual there and
  not here.
- **Tests come from the scenarios.** Every scenario of the step becomes a test that arranges the
  scenario's GIVEN with its concrete values, performs its WHEN and asserts every THEN. The
  project's rules for tests decide its kind and its tools; where they say nothing, it uses the
  application the way its user does. Never weaken a test to make it pass.
