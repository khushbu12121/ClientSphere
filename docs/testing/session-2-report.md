# Session 2 — Build & Verification Report

**Date:** 2026-11-30 · **Environment:** Linux build sandbox, Node 22, Python 3.13, PostgreSQL 16 (local), npm + PyPI available.
**Limitations:** `binaries.prisma.sh` blocked (→ Kysely, ADR-001); no Docker daemon (images not built).

## Verified (command run, output captured in `evidence/`)

| What | Result | Evidence |
|---|---|---|
| API tests (Vitest + Supertest against real PostgreSQL) | ✅ **104 / 104** | `api-tests.txt` |
| API lint (ESLint) + typecheck (`tsc --noEmit`) | ✅ 0 errors | `api-lint-typecheck.txt` |
| API production build (`tsc -p tsconfig.build.json`) | ✅ | — |
| Built server: `/ready`, login, filtered query, SIGTERM graceful shutdown | ✅ (no passwords/tokens in logs) | — |
| API Dockerfile steps simulated (npm ci per stage, build, prod-only deps, healthcheck command) | ✅ runtime deps 18 MB, no dev tools | — |
| `docker compose config` with api service | ✅ valid | — |
| Python tests **including the FastAPI HTTP layer** (skipped in session 1) | ✅ **91 / 91** | `python-tests.txt` |
| Database integrity tests | ✅ **39 / 39** | `db-integrity-tests.txt` |
| **Total automated tests** | **234 passing** | |

### Test quality check (mutation test)

Access-control rules were deliberately broken (reps see all leads; everyone sees all companies).
4 tests failed as they should; with the real rules restored all 31 pass. This shows the tests
actually detect authorization bugs rather than passing trivially.

## What the API tests prove

- **Auth:** login, lockout after N failures, same error for unknown email and wrong password, rejection of tampered / `alg:none` / foreign-secret / expired JWTs, deactivated users locked out immediately, refresh rotation, **refresh-token reuse detection revokes the whole session family**, parallel refresh race (exactly one wins), CSRF header required, only token hashes stored, logout / logout-all, password policy and change.
- **Access control:** organization isolation (404 for other orgs' ids, even for admins), rep / manager / marketing / support visibility, shares (READ is not EDIT), deal-team collaboration, capstone rule (collaborating on a deal reveals its company and contacts), field masking (marketing never gets phone numbers), field write restrictions, reopen permission, SENSITIVE_READ audit rows.
- **CRM:** validation with field-level errors, email/phone/domain dedup (including two simultaneous creates), pagination/filter/sort, SQL-injection attempts via `sort` and `q`, optimistic locking, two users editing at once (no lost update), audit diffs, lead assignment rules, lead conversion (contact reuse, parallel converts, **full rollback when the last step fails**), stage transitions and history, Kanban board totals, many-to-many link/unlink/primary switch, delete protection, database outage → 503 with a safe message.

## Decisions this session

- **ADR-001:** Kysely + `pg` instead of Prisma (learner approved). Types generated from the real DB with `kysely-codegen`.
- Authorization is applied as SQL conditions inside every query (`src/access/policy.ts`), so invisible rows never leave PostgreSQL.
- Invisible records return 404, not 403.

## Bugs found and fixed during the session

1. Generic Kysely sub-query builders did not type-check across tables → policy rewritten as parameterized SQL fragments (`= ANY($1::uuid[])`), which also handles empty team lists safely.
2. Board endpoint fetched one shared batch of cards → a busy stage could starve others; now one bounded query per stage.
3. Rollback test originally failed before any write (proved nothing) → rewritten to fail at the final step.
4. Request-id test used a value the HTTP client refuses to send → fixed test.

## Not built yet (next sessions)

Activities & tasks API · imports API (calls the Python service) · custom fields API · record-sharing API · automation engine + BullMQ worker · integrations (email/calendar sandbox, telephony mock, signed webhooks, lead capture) · analytics API (calls Python) · Next.js web app · OpenAPI/Swagger/Postman · GitHub Actions · Git collaboration docs · Assessment 14 ops simulation · Incidents 01–04 · Playwright E2E.
