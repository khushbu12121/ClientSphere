# Database migration review process (Assessment 10 / 03)

Migrations live in `database/migrations/NNNN_name/migration.sql`. They are applied in order by
`docker/db-init.sh` (Docker) or `npm run db:migrate`, which records each one in `_cs_migrations`.

## Rules
1. **Never edit a merged migration.** Fix forward with a new numbered folder.
2. One concern per migration; descriptive name (`0003_add_lead_tags`).
3. Must be **backward compatible with the code currently running** (expand → migrate → contract):
   * add a nullable column / new table first; deploy code that writes it; backfill; then add `NOT NULL`.
   * renames = add new column + copy + switch code + drop old column in a later release.
4. Every new table has `organization_id`, a composite FK `(id, organization_id)` pattern for children,
   `created_at`/`updated_at`, and indexes for its main list query.
5. Constraints in SQL (FK, CHECK, partial UNIQUE). Add a test in `database/tests/integrity.test.sql`.
6. Large tables: `CREATE INDEX CONCURRENTLY` (in its own migration — not inside a transaction).
7. Run `npm run db:types -w @clientsphere/api` after the migration and commit the regenerated types.

## Reviewer checklist
- [ ] Applies cleanly to an empty DB **and** to a DB with the seed data (CI `database` job does both).
- [ ] Running the migration twice is a no-op (CI checks this).
- [ ] No long exclusive locks on hot tables (`ALTER TABLE … ADD COLUMN … DEFAULT` with volatile default, full rewrites).
- [ ] Data backfill is batched and idempotent.
- [ ] Written rollback plan in the PR (usually: a follow-up migration, or restore from backup).
- [ ] Backup taken before applying in any shared environment (`scripts/backup-db.sh`).
