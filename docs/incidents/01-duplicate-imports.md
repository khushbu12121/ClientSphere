# Incident 01 — Duplicate imports (simulated)

| | |
|---|---|
| Type | **Simulated** scenario (Assessment 15). Prevention was designed in; regression tests guard it. |
| Area | `apps/api/src/modules/imports.ts`, `import_jobs` / `leads` unique indexes |

## Scenario
Marketing uploads `leads.csv`, the browser times out, they upload it again and click *Import* twice.
In a naive importer this creates the same leads two or three times, owners get duplicate tasks, and reports double-count.

## Reproduce (on a faulty variant)
1. Remove the `fileSha256` check in `POST /imports` **and** the `import_jobs (organization_id, file_sha256)` unique index.
2. Upload `samples/csv/leads-mixed.csv` twice → two jobs; commit both.
3. Rows *with* email are still protected by `leads_org_email_normalized_live_key`; **phone-only rows (row 5, Lina Haddad) are imported twice.**

## Root cause (in the naive design)
Import identity was the HTTP request, not the file content, and commit was not idempotent.

## Fix (implemented)
| Layer | Guard |
|---|---|
| Upload | SHA-256 of the content; same org + same hash → existing job returned (`reused: true`), even for a renamed file |
| Upload race | `import_jobs (organization_id, file_sha256)` UNIQUE; the losing request returns the winner's job |
| Commit | Job row locked `FOR UPDATE`; already `COMPLETED` → returns the earlier result (`alreadyCommitted: true`) |
| Rows | Insert uses `ON CONFLICT DO NOTHING` on the partial unique email index; rows that became duplicates after preview are marked `SKIPPED` |

## Regression tests (`apps/api/tests/imports.test.ts`)
- `Incident 1: uploading the same file again returns the same job…`
- `commit is idempotent: committing again (e.g. a client retry) does not import twice` (two parallel commits)
- `a lead created between preview and commit is skipped, not duplicated`
- DB: `same file imported twice in one org is rejected (Incident 1)` in `database/tests/integrity.test.sql`

## Prevention
Defence in depth (application check + DB constraint + idempotent commit). Any new bulk-write endpoint must state its idempotency key in the PR template.
