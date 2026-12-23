# Verification and cutover

The factory never deploys. Every deploy job in the target repository waits for the
`DEPLOY_ENABLED` repository variable (enforced by the `deploy-guard` gate), and agents can't set
variables. When the migration is complete, you verify by hand that the new application works with
the legacy database exactly as the legacy application does, and only then switch production over.

## 1. Complete

- `npm run factory -- status` shows every backlog item done and nothing blocked.
- The target's e2e suite passes on `main` and contains every legacy test (the backlog's
  `## Coverage` section maps each one).
- If the legacy app changed while the factory ran, add backlog items for those changes first.

## 2. Verify against the legacy database (local copy, no production access)

1. Restore the latest production backup (made by `postgres-azure-backup`) into a local throwaway
   PostgreSQL container, plus a second copy for the legacy server.
2. Snapshot it: `pg_dump --schema-only --schema=learn_language`, plus per-table row counts and
   checksums (`SELECT md5(string_agg(t::text, '' ORDER BY t::text)) FROM learn_language.<table> t`).
3. Start the new server image against the copy. It runs its Diesel migrations on startup. The
   tables already exist there (Liquibase created them), so the migrations must recognize the
   legacy schema and leave it alone, and the server must start and report healthy.
4. Snapshot again. Schema and checksums must be identical. Only Diesel's
   `__diesel_schema_migrations` table may be new.
5. Compare the schemas the two applications build from scratch: `pg_dump --schema-only` of an
   empty database after the legacy Liquibase changelog versus after the new Diesel migrations.
   Any difference in tables, columns, types, constraints, indexes, views, sequences or seed rows
   is a bug to fix (as a normal backlog item) before cutover.
6. Run the legacy server against its copy. For every read endpoint, compare the JSON responses of
   both servers on the same data (sources, cards, due cards, settings, statistics).
7. Write data with the new app (create cards, study, change settings). Then point the legacy server
   at that copy and check that it reads everything correctly. This proves rollback is safe.
8. Click through the main flows on the copy with real data at phone and desktop size.

## 3. Switch

1. Stop the factory: `systemctl --user disable --now software-factory.timer`.
2. Stop the legacy writers (scale the legacy API deployment to 0) and take a fresh backup.
3. Set `DEPLOY_ENABLED=true` on the target repository and rerun its pipeline on `main`. The
   deployment uses the legacy Helm release names and hostname (scaffold stage), so it replaces the
   legacy API and SPA in place.
4. Smoke test: sign-in, a study session, card creation, KOReader sync, film-tracker's internal
   endpoints. Compare row counts with the backup.

## 4. Roll back (if needed)

Redeploy the legacy release (`helm rollback`, or rerun the legacy repository's last deploy). Step
2.7 showed the legacy app reads what the new one wrote. Restore the backup from step 3.2 only if
data was damaged.

## 5. After cutover

Archive the legacy repository. In the target, remove `openspec/migration/` and the migration
wording from `openspec/config.yaml`, and switch its lifecycle back to human-merged PRs
(film-tracker's config) for normal development.
