# Session 4 — Build & Verification Report

**Date:** 2026-11-30 · **Environment:** Linux sandbox; Node 22, Python 3.13 + FastAPI, PostgreSQL 16, Redis 7 (local). No Docker daemon.
**Note:** the zip attached for this session arrived empty (0 bytes); work continued from the session-3 workspace (same commit, clean tree).

## Verified (command run, output in `evidence/`)

| What | Result | Evidence |
|---|---|---|
| API tests — now run in **Asia/Calcutta** timezone; imports + analytics use the real FastAPI service, worker tests use real Redis | ✅ **222 / 222**, 0 skipped | `api-tests.txt` |
| API lint + typecheck + build | ✅ | `api-lint-typecheck.txt` |
| Python tests | ✅ **91 / 91** | `python-tests.txt` |
| Database integrity tests | ✅ **39 / 39** | `db-integrity-tests.txt` |
| **Total** | **352 passing** | |
| Real processes: built API + uvicorn; mock telephony script → signed webhook → CALL activity on Priya; same event again → `duplicate:true`; wrong secret → 401; dashboard forecast from Python (weighted 145,500) | ✅ | — |
| `docker compose config` | ✅ valid | — |

## Built this session

- **Integrations (Assessment 08)**, every one labelled sandbox/mock: HMAC-signed webhook receiver (telephony `call.completed`), signed website lead-capture endpoint, email sandbox, calendar sandbox, telephony mock dial, consent API, integration status/toggle/logs, admin webhook-secret endpoint, `scripts/mock-telephony.mjs`. Timeouts, transient-only retries, per-attempt logs, inbound and outbound idempotency, replay protection, per-tenant secrets.
- **Dashboard + analytics API (Assessments 01 data, 06):** KPIs from SQL over visible records; forecast/velocity/conversion/win-loss from the Python service; dashboard fails fast and labels the forecast "unavailable" instead of inventing numbers.
- **Custom fields API** (typed validation, required fields, SELECT options; values on record detail), **record sharing API** (user/team, READ/EDIT), **audit-log viewer** (admin; viewing is audited).

## Bugs found and fixed this session

1. **Dates shifted by a day outside UTC.** `pg` parsed SQL `DATE` as local midnight; in IST, `2026-12-15` became `2026-12-14T18:30Z`. Invisible to tests until now because they ran in UTC. Fix: DATE stays a `YYYY-MM-DD` string end to end; strict date validation; **the API test suite now runs in Asia/Calcutta** permanently; regression test `timezone.test.ts`.
2. Dashboard would have waited ~45 s for a down Python service (15 s × 3) → per-call options; dashboard uses 3 s, no retry.
3. Test bug: a "tampered" webhook body was not actually changed (search text absent) → fixed the test.
4. ESLint config syntax error introduced while adding the scripts override → fixed.

## Honest limitations

- Docker images still not built or run here (no daemon).
- Webhook providers other than `telephony-mock` are not implemented (unknown event types are stored and acknowledged).
- Per-tenant webhook secrets are derived from one master secret; rotating it rotates every tenant's secret (a production system would store per-tenant secrets).

## Not built yet

Next.js web app (Assessment 01 UI) · OpenAPI/Swagger/Postman (13) · GitHub Actions (11) · Git collaboration docs (10) · production-readiness simulation: reverse proxy, HTTPS example, backup/restore scripts, DR docs (14) · Playwright E2E (12).
