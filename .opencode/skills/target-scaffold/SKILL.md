---
name: target-scaffold
description: Create the migration branch's walking skeleton by copying the template application (.factory/template/, film-tracker) - its stack, project skills, OpenSpec workflow, delivery pipeline and e2e harness - adapted to the legacy application's name, with deployment switched off. Use in the factory's scaffold bootstrap stage and when fixing its pull request.
---

# Target scaffold

The migration branch starts from the legacy `main` with an empty tree (only `LICENSE` is kept).
Give it everything the template (`.factory/template/`,
film-tracker) has *except* film-tracker's features: the same stack, conventions, skills, OpenSpec
workflow, CI and test harness, running a walking skeleton. **Copy and adapt; don't write from scratch.**
The template is the proof that this setup works.

Values: read `.factory/factory.json`. The app keeps the legacy name `learn-language` everywhere
(UI title, page titles, images, Helm releases) and the database schema stays `learn_language`,
because the new app replaces the old one in place.

## What to copy and adapt

| From `.factory/template/` | Into the target | Adapt |
| --- | --- | --- |
| `AGENTS.md.reference` | `AGENTS.md` | Learn Language values; add a "Migration" section pointing to the `legacy-parity` rules summarized in `openspec/config.yaml` and `openspec/migration/FEATURES.md`. Drop film-specific parts (extension, NLP, RTL+). |
| `skills.config.yaml`, `skills-lock.json` | same | Drop skills for components the target doesn't have (for example `chrome-extensions`). Then run `npx skills install` and check `.gitignore` keeps them uncommitted, as in the template. |
| `.agents/skills/{architecture,server-stack,testing}` (committed project skills) | same | Replace film-tracker names, the schema `film_tracker` with `learn_language`, and film examples with neutral ones. Keep every rule. |
| `.agents/skills/openspec*` | same | Copy as is. |
| `.factory/templates/openspec-config.yaml` (from the factory) | `openspec/config.yaml` | Copy as is. Create `openspec/specs/` and `openspec/changes/archive/`. |
| `DESIGN.md`, `design/` | same | As is (same personal design system). |
| `.github/workflows/pipeline.yml`, `.github/dependabot.yml` | same | Per the `delivery` skill. Remove jobs for components the target lacks (nlp, extension). **Gate every deploy-capable job with `if: vars.DEPLOY_ENABLED == 'true'`** (in addition to its main-branch condition), so merges never reach production until the owner switches it on at cutover. |
| `scripts/` | same | App name `learn-language` where it names Kubernetes releases, images and hosts, exactly as the legacy deployment does (read `.factory/legacy/scripts/` and `.factory/legacy/.github/workflows/`) so cutover replaces the legacy release in place. |
| `server/` | same | Keep: `main.rs` (`--version`, `--healthcheck`, config, pool, migrations, auth, serve), `lib.rs`, `db.rs`, `error.rs`, `extract.rs`, `auth.rs`, `/healthz`, Dockerfile, toolchain file, `Cargo.toml` (crate renamed). Remove every film feature module and every film migration. Set the Diesel schema to `learn_language`. The first feature that needs a table adds it. |
| `client/` | same | The app shell (layout, header with profile menu, routing, React Query, shadcn theme, error and not-found pages). Remove film screens. The home page shows the legacy app's title. |
| `test/` | same | The harness: pod, fixtures, auth, `db.ts` (reset only), Traefik, nginx, mock OIDC, config. Remove film mocks and tests. Add one UI test: a signed-in user sees the app shell with the legacy app's title. |
| `.nvmrc`, `.gitignore`, `.editorconfig` | same | As is. |
| License | `LICENSE` | Already there (the legacy license). Keep it, don't copy the template's. |

Also write a short `README.md`: what the app is (from the legacy README), that it is being migrated
by the software factory, and how to run the pod and tests.

## Checks before the pull request

- `cargo fmt --check`, `cargo clippy -- -D warnings` and `cargo test` pass in `server/`. The client
  lints and builds. `scripts/pod_up.sh` starts the pod and the e2e suite passes.
- `bash .factory/gates/deploy-guard.sh . origin/main` passes.
- Nothing under `.factory/` is committed (it is in `.git/info/exclude`).
- `openspec validate --all --strict` passes.

Commit on branch `factory/bootstrap-scaffold`, push, and open the pull request titled
`factory-bootstrap - scaffold`. In the body, list what was copied, what was adapted and what was
removed. Then stop.
