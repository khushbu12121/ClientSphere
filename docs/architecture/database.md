# Database Design (Assessment 03)

PostgreSQL 16 is the single system of record. 33 tables, 16 enum types, 2 migrations.

## ER diagram (core entities)

```mermaid
erDiagram
  organizations ||--o{ users : has
  organizations ||--o{ teams : has
  teams ||--o{ team_members : includes
  users ||--o{ team_members : joins
  users ||--o{ refresh_tokens : owns

  companies ||--o{ contact_companies : ""
  contacts  ||--o{ contact_companies : "M:N"
  companies ||--o{ opportunities : ""
  opportunities ||--o{ opportunity_collaborators : "team selling"
  users ||--o{ opportunity_collaborators : ""
  opportunities ||--o{ opportunity_contacts : ""
  contacts ||--o{ opportunity_contacts : ""
  pipelines ||--o{ pipeline_stages : ""
  pipeline_stages ||--o{ opportunities : "current stage"
  opportunities ||--o{ opportunity_stage_history : ""

  leads }o--|| users : "owner (optional)"
  leads |o--o| contacts : "converted to"
  leads |o--o| opportunities : "converted to"

  activities }o--o| leads : ""
  activities }o--o| contacts : ""
  activities }o--o| companies : ""
  activities }o--o| opportunities : ""
  tasks }o--|| users : assignee

  custom_field_definitions ||--o{ custom_field_values : ""
  import_jobs ||--o{ import_rows : ""
  workflows ||--o{ workflow_executions : ""
  domain_events ||--o{ workflow_executions : triggers
```

Supporting tables not drawn: `role_permissions`, `field_restrictions`, `record_shares`, `audit_logs`, `integration_connections`, `integration_logs`, `webhook_events`, `sandbox_messages`, `consents`.

## How each requirement is met

| Requirement | Mechanism |
|---|---|
| Contacts ↔ many companies | `contact_companies` join table, PK `(contact_id, company_id)` stops duplicate links; partial unique index: one primary company per contact; date-range CHECK |
| Multiple reps per opportunity | `opportunity_collaborators` PK `(opportunity_id, user_id)`; trigger caps revenue split at 100% |
| Ownership | `owner_id` on leads/contacts/companies/opportunities/activities |
| Teams | `teams`, `team_members`, `team_id` on owned records |
| **Organization boundaries enforced by the DB** | Every parent table has `UNIQUE (id, organization_id)`; every child FK is composite `(x_id, organization_id)`. A row physically cannot point at another tenant's record. |
| Custom fields | `custom_field_definitions` (per org + entity type, unique key) + `custom_field_values` with **typed** columns and "exactly one value" CHECK |
| Dedup keys | `email_normalized`, `phone_normalized` (E.164 CHECK), `domain_normalized`; partial unique indexes ignore soft-deleted rows; `import_jobs (organization_id, file_sha256)` |
| Audit history | `audit_logs` append-only (trigger blocks UPDATE/DELETE unless an explicit purge flag is set); `opportunity_stage_history` |
| Optimistic concurrency | `version` column on editable entities; API updates with `WHERE version = $expected` |
| Automation safety | `workflow_executions.idempotency_key` unique; `attempts <= max_attempts`; `domain_events.causation_depth <= 10` as DB backstop (engine limit is 3) |
| Webhook idempotency | `webhook_events (provider, external_event_id)` unique |

## Where JSON *is* used, and why

- `leads.score_factors` — an explanation snapshot from the scoring service (read-only, display only).
- `workflows.conditions / actions` — rule configuration, validated by Zod before saving.
- `audit_logs.changes`, `import_rows.raw/normalized`, `webhook_events.payload` — immutable records of what was received/changed.

Relationships are **never** stored in JSON.

## Polymorphic references

`record_shares.entity_id` and `custom_field_values.entity_id` point to different tables depending on `entity_type`, so they cannot have a single FK. The API validates the target exists in the caller's org before writing, and deletes the rows in the same transaction as the parent soft-delete.

## Tests

`database/tests/integrity.test.sql` — 39 tests, each attempting an operation the database must refuse (or allow). Latest run: `docs/testing/evidence/db-integrity-tests.txt` (39 passed, 0 failed).

## Query layer

Migrations in `database/migrations/*` are plain SQL, applied in order by `docker/db-init.sh`
(tracked in `_cs_migrations`). The API uses **Kysely**; its TypeScript types in
`apps/api/src/db/types.ts` are generated from the migrated database with `npm run db:types`,
so types cannot drift from the schema. Why not Prisma: `adr-001-kysely-instead-of-prisma.md`.
