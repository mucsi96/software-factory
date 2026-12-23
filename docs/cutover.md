# Cutover runbook

The factory never touches production. It builds the new application in a separate repository
whose deploy jobs are switched off (`DEPLOY_ENABLED` unset, enforced by the `deploy-guard` gate).
Switching production over is a short, deliberate, **human** procedure. It is cheap to roll back
because the database schema has not changed: both applications run on the same schema.

## 0. Preconditions

- `npm run factory -- status` shows every backlog item done and nothing blocked.
- The target's whole e2e suite passes on `main`, and it contains every legacy test (the
  inventory's `## Coverage` section maps each one).
- `parity/legacy-schema.sql` still matches the legacy `main`: rerun
  `gates/capture-legacy-schema.sh` on the current legacy repository and diff. If the legacy app
  gained migrations while the factory ran, add backlog items for them first.

## 1. Rehearse on a copy of production data (no production access needed)

1. Restore the latest production backup (made by `postgres-azure-backup`) into a **local**
   throwaway PostgreSQL container. Never point anything at the production server.
2. Snapshot it: `pg_dump --schema-only` plus a per-table row count and checksum
   (`SELECT md5(string_agg(t::text, '' ORDER BY t::text)) FROM learn_language.<table> t`).
3. Start the new server image against the copy. It runs its migrations: the baseline must be a
   no-op here (`databasechangelog` exists).
4. Snapshot again. The schema and every checksum must be **identical**. Only Diesel's own
   `__diesel_schema_migrations` table in `public` may be new.
5. Start the legacy server against a second copy. For every read endpoint, compare JSON responses
   from both servers on the same data (sources, cards, due cards, settings, statistics). Differences
   are bugs to fix before cutover.
6. Click through the main flows on the copy with real data at phone and desktop size.

## 2. Switch

1. Announce a short maintenance window and stop the legacy writers (scale the legacy API
   deployment to 0).
2. Take a fresh backup and verify it restores.
3. Stop the factory: disable its timer (`systemctl --user disable --now software-factory.timer`).
4. Set the target repository variable `DEPLOY_ENABLED=true` and rerun its pipeline on `main`. The
   deploy uses the same Helm release names and hostname as the legacy app (scaffold stage), so it
   replaces the legacy API and SPA in place.
5. Smoke test: sign-in, study session, card creation, KOReader sync, film-tracker's internal
   endpoints. Compare row counts with the backup.

## 3. Roll back (if needed)

The schema is unchanged, so rollback is a redeploy: rerun the legacy repository's last
successful deploy (or `helm rollback` the API and client releases). Data written by the new app
during the window is in the legacy format (the parity tests prove it), so the legacy app reads
it. Restore the backup from step 2.2 only if data was damaged.

## 4. After cutover

- Keep the schema frozen for a few weeks, so rollback stays a redeploy.
- Archive the legacy repository. Remove `openspec/migration/`, the factory's `.factory`
  references and the `legacy-parity` wording from the target's `openspec/config.yaml`, and switch
  its lifecycle back to human-merged PRs (film-tracker's config) for normal development.
- Only then allow schema-changing migrations again: remove `schema-diff` from the gates (or the
  factory altogether) and drop the baseline's legacy guard from the rules.
