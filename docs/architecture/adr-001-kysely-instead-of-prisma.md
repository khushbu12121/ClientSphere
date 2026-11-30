# ADR-001: Kysely + pg instead of Prisma

- **Status:** Accepted (2026-11-30), approved by the learner
- **Handbook basis:** §4 says the ORM/query layer is "selected and justified by the learner"; §13 allows equivalent technology with a written explanation.

## Context

The original brief listed Prisma. In the build environment, every Prisma CLI command (`generate`, `validate`, `db pull`, `migrate`) must first download a native engine from `binaries.prisma.sh`, and that host is blocked by the build environment's network policy. Prisma code written there could not be run or tested, which conflicts with the project's main rule: nothing is called done without test evidence.

## Decision

- **Migrations:** plain SQL files (`database/migrations/NNNN_name/migration.sql`), already verified by 39 integrity tests, applied in order by `docker/db-init.sh`.
- **Query layer:** [Kysely](https://kysely.dev), a type-safe SQL query builder, on the `pg` driver.
- **Types:** generated from the live, migrated database by `kysely-codegen` (`npm run db:types`), so TypeScript types always match the real schema.
- `CamelCasePlugin`: code uses `firstName`, the database keeps `first_name`.

## Consequences

| | Prisma | Kysely (chosen) |
|---|---|---|
| Type safety | ✅ generated client | ✅ generated from the DB |
| Can be verified in the build environment | ❌ | ✅ |
| Partial indexes, CHECKs, triggers, composite FKs | needs raw SQL anyway | native: migrations are SQL |
| Transactions, `SELECT … FOR UPDATE`, optimistic locking | ✅ | ✅ (explicit and readable) |
| SQL injection | parameterized | parameterized; raw SQL only through `sql` template tags |
| Beginner learning curve | lower for simple CRUD | you see the SQL being built, which helps explain queries in the live review |
| Native binaries on Windows | downloads an engine | none (pure JS) |

**Trade-off:** no Prisma Studio and no auto-generated migrations. Every migration is hand-written SQL, so it gets reviewed via the migration-review checklist (Assessment 10).
