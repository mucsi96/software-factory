---
name: target-scaffold
description: Create the migration branch's walking skeleton by copying the template application (.factory/template/, film-tracker) - its stack, project skills, OpenSpec workflow, delivery pipeline and e2e harness - named after the product, with deployment switched off. Use in the factory's scaffold bootstrap stage and when fixing its pull request.
---

# Target scaffold

The branch starts with an empty tree (only `LICENSE` is kept). Give it everything the template
(`.factory/template/`, film-tracker) has *except* film-tracker's features: the same stack,
conventions, skills, OpenSpec workflow, CI and test harness, running a walking skeleton.
**Copy and adapt; don't write from scratch.** The template is the proof that this setup works.

This is a new product, not a port. Its only description is `product` in `.factory/factory.json`
(name, title, summary); follow the `clean-room` skill. After this stage the owner adjusts the
project skills (for example adds the database schema) before any feature is built, so keep them
general and faithful to the template, and invent no product-specific rules.

## What to copy and adapt

| From `.factory/template/` | Into the target | Adapt |
| --- | --- | --- |
| `AGENTS.md.reference` | `AGENTS.md` | The product's name and summary. Add a short "How this repository is built" section: features are specified in `openspec/specs/` and `openspec/changes/`, planned in `openspec/backlog.md`, and delivered one pull request at a time by the software factory, following `openspec/config.yaml`. Drop film-specific parts (extension, NLP, RTL+). |
| `skills.config.yaml`, `skills-lock.json` | same | Drop skills for components the target doesn't have (for example `chrome-extensions`). Then run `npx skills install` and check `.gitignore` keeps them uncommitted, as in the template. |
| `.agents/skills/{architecture,server-stack,testing}` (committed project skills) | same | Replace film-tracker names, the schema `film_tracker` with the product name in snake case, and film examples with neutral ones. Keep every rule. |
| `.agents/skills/openspec*` | same | Copy as is. |
| `.factory/templates/openspec-config.yaml` (from the factory) | `openspec/config.yaml` | Copy as is. Create `openspec/specs/` and `openspec/changes/archive/`. |
| `DESIGN.md`, `design/` | same | As is (the owner's design system). |
| `.github/workflows/pipeline.yml`, `.github/dependabot.yml` | same | Per the `delivery` skill. Remove jobs for components the target lacks (nlp, extension). **Gate every deploy-capable job with `if: vars.DEPLOY_ENABLED == 'true'`** (in addition to its main-branch condition), so merges never reach production until the owner switches it on. |
| `scripts/` | same | The product name where it names Kubernetes releases, images and hosts. |
| `server/` | same | Keep: `main.rs` (`--version`, `--healthcheck`, config, pool, migrations, auth, serve), `lib.rs`, `db.rs`, `error.rs`, `extract.rs`, `auth.rs`, `/healthz`, Dockerfile, toolchain file, `Cargo.toml` (crate renamed). Remove every film feature module and every film migration. The first feature that needs a table adds it. |
| `client/` | same | The app shell (layout, header with profile menu, routing, React Query, shadcn theme, error and not-found pages). Remove film screens. The home page shows the product's title. |
| `test/` | same | The harness: pod, fixtures, auth, `db.ts` (reset only), Traefik, nginx, mock OIDC, config. Remove film mocks and tests. Add one UI test: a signed-in user sees the app shell with the product's title. |
| `.nvmrc`, `.gitignore`, `.editorconfig` | same | As is. |
| License | `LICENSE` | Already there. Keep it, don't copy the template's. |

Also write a short `README.md`: what the product is (from its summary), that it is built from
OpenSpec specifications by the software factory, and how to run the pod and tests.

## Checks before the pull request

- `cargo fmt --check`, `cargo clippy -- -D warnings` and `cargo test` pass in `server/`. The client
  lints and builds. `scripts/pod_up.sh` starts the pod and the e2e suite passes.
- `bash .factory/gates/deploy-guard.sh . origin/<base>` and `bash .factory/gates/leak-guard.sh .
  origin/<base>` pass.
- Nothing under `.factory/` is committed (it is in `.git/info/exclude`).
- `openspec validate --all --strict` passes.

Commit on branch `factory/bootstrap-scaffold`, push, and open the pull request titled
`factory-bootstrap - scaffold`. In the body, list what was copied, what was adapted and what was
removed. Then stop.
