# Verification and cutover

The factory never deploys. The new app lives on the `rewrite` branch, whose pipeline publishes and
deploys only from `main`. Its deploy jobs also wait for the `DEPLOY_ENABLED` repository variable
(enforced by the `deploy-guard` gate), and agents can't set variables. When the migration is
complete, you verify by hand that the new application can take over the production data, and only
then switch production over by merging `rewrite` into `main`.

## 1. Complete

- `npm run factory -- status` shows every backlog item done and nothing blocked.
- The target's e2e suite passes on `rewrite`. Every legacy test is covered by a scenario: the
  inventory's private map (`work/projects/learn-language/.legacy-sealed/BACKLOG-SOURCES.md`, `## Coverage`) lists which
  item covers each one, and the requirements gate checked each item's scenarios against it.
- If `main` changed while the factory ran (`git log <rewrite's first commit>..main`), add backlog
  items for those changes first. The factory always reads the current `main`, so new items pick
  them up.

## 2. Verify against production data (local copy, no production access)

The specs say what the product remembers, not how. The data model is what the project skills (the
database schema you defined at the scaffold checkpoint, if you did) and the designs made of it.
Which verification applies depends on that:

- **The new app uses the legacy schema** (your skill prescribes it): it must start on the legacy
  database and leave it alone.
  1. Restore the latest production backup into a local throwaway PostgreSQL container.
  2. Snapshot it: `pg_dump --schema-only`, plus per-table row counts and checksums
     (`SELECT md5(string_agg(t::text, '' ORDER BY t::text)) FROM <schema>.<table> t`).
  3. Start the new server image against the copy. It runs its migrations on startup; they must
     recognize the existing tables, and the server must start and report healthy.
  4. Snapshot again. Schema and checksums must be identical, apart from the migration tool's own
     bookkeeping table.
- **The new app has its own schema**: write a one-off data migration from the legacy schema to the
  new one (by hand, or as a final backlog item whose requirements describe the mapping; it is the
  only place where both models meet), run it on the copy, and check row counts and a sample of
  records per domain object.

Then, in both cases:

5. Click through the main flows on the copy with real data at phone and desktop size: sign-in, a
   study session, card creation, settings, statistics.
6. Call the external interfaces (KOReader, film-tracker's internal endpoints) against the copy and
   compare the responses with the legacy server's on the same data.
7. Decide the rollback path: with the legacy schema, check that the legacy server reads what the
   new one wrote; with a new schema, rollback means restoring the backup from step 3.2 below.

## 3. Switch

1. Stop the factory: `tmux attach -t factory`, then `Ctrl+C`.
2. Tag the last legacy commit (`git tag legacy-final main`), stop the legacy writers (scale the
   legacy API deployment to 0) and take a fresh backup.
3. Set `DEPLOY_ENABLED=true` on the repository, then merge `rewrite` into `main` with a merge commit
   (a pull request from `rewrite` to `main`; resolve conflicts in favor of `rewrite`). The pipeline
   on `main` is now the new one. Check that the deployment uses the legacy Helm release names and
   hostname (the scaffold names them after the product), so it replaces the legacy API and SPA in
   place.
4. Smoke test: sign-in, a study session, card creation, KOReader sync, film-tracker's internal
   endpoints. Compare row counts with the backup.

## 4. Roll back (if needed)

Redeploy the legacy release (`helm rollback`, or rerun the last legacy deploy from the
`legacy-final` tag). With the legacy schema, step 2.7 showed the legacy app reads what the new one
wrote; restore the backup from step 3.2 only if data was damaged. With a new schema, restore it.

## 5. After cutover

Delete the `rewrite` branch, and keep or drop `openspec/backlog.md` as your roadmap. `openspec/config.yaml`
already has the workflow of the template, with pull requests that people merge. Only if an earlier version of
the factory wrote it, its lifecycle still names the `rewrite` branch and the factory: replace it with the template's.
