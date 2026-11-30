# Session 3 — Build & Verification Report

**Date:** 2026-11-30 · **Environment:** Linux sandbox, Node 22, Python 3.13 + FastAPI, PostgreSQL 16, Redis 7 (all local). No Docker daemon.

## Verified (command run, output in `evidence/`)

| What | Result | Evidence |
|---|---|---|
| API tests (Vitest + Supertest, real PostgreSQL; import tests use the **real FastAPI service**; worker tests use **real Redis + BullMQ**) | ✅ **173 / 173**, 0 skipped | `api-tests.txt` |
| API lint + typecheck + build | ✅ | `api-lint-typecheck.txt` |
| Python tests | ✅ **91 / 91** | `python-tests.txt` |
| Database integrity tests | ✅ **39 / 39** | `db-integrity-tests.txt` |
| **Total** | **303 passing** | |
| Built API + built worker as real processes: lead created over HTTP → routed to Riya + task created by the worker within 2 s; worker health endpoint; SIGTERM shutdown of both | ✅ | — |
| `docker compose config` with `worker` service | ✅ valid | — |
| Mutation checks: Incident 2 (owner role check removed) and Incident 4 (overdue deals counted) | ✅ regression tests fail on the faulty code, pass on the fix | — |

## Built this session

- **Activities** (timeline, visibility through linked records) and **tasks** (assignment rules, overdue flag, reminders).
- **Transactional outbox**: every triggering change writes a `domain_events` row in the same transaction.
- **CSV imports** (Assessments 02 + 05): upload → Python analysis (timeout, retries on 502/503/504/timeouts, no retry on plain 500) → stored preview → idempotent transactional commit → invalid-row CSV report → history. Same file twice → same job.
- **Automation engine + worker** (Assessment 07): six triggers, eleven condition operators, six actions, delayed actions, DB-scheduled retries with exponential backoff, DEAD state, manual retry, idempotency, loop prevention by causation depth, per-record execution cap, consent check, overdue scan, crash-recovery sweep. Workflows API + execution history API.
- **Incident reports 01–04** (simulated, clearly labelled) alongside the real Incident 05.

## Bugs found and fixed this session

1. **JSON keys inside `jsonb` were being camelCased** by Kysely's plugin (import rows read `undefined`) → `maintainNestedObjectKeys: true`; protects audit diffs and event payloads too.
2. **`jsonb` does not keep key order** → the error report had scrambled columns → raw rows stored as ordered `{column, value}` pairs.
3. Pydantic validation errors reached users as "Request validation failed" → the client now passes the specific reasons through; the API validates the mapping before calling the service.
4. **Two competing retry timers** (BullMQ backoff vs. sweep) in the first engine draft → single source of truth: `run_at` in PostgreSQL.
5. Wrong "from" owner recorded in automation audit rows → fixed.
6. Stored workflow configs without newer defaults (e.g. `assignTo`) were mis-validated as "user undefined" → stored actions are normalized through the schema first.
7. Test-helper bug: `drain()` captured "now" before executions were created, so nothing ran → evaluated per round.

## Honest limitations

- Docker images still not built or run here (no daemon). Compose file validated; API Dockerfile steps simulated in session 2.
- Email is a **sandbox**: messages are recorded in `sandbox_messages`, never delivered.
- Import tests need Python + FastAPI on the machine running them; without them those 10 tests report as skipped (the run above had them).

## Not built yet

Integrations (calendar sandbox, telephony mock, HMAC webhooks, lead-capture endpoint, consent API, integration status) · analytics API (calls Python) · custom fields + sharing APIs · Next.js web app · OpenAPI/Swagger/Postman · GitHub Actions · Git collaboration docs · Assessment 14 ops simulation (backup/restore, reverse proxy, HTTPS example) · Playwright E2E.
