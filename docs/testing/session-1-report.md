# Session 1 — Build & Verification Report

**Date:** 2026-11-30 · **Environment:** Linux build sandbox, Node 22, Python 3.13, PostgreSQL 16, Redis 7 binaries.
**Blocking limitation:** the sandbox had **no access to the npm or PyPI registries**, so Express, Next.js,
Prisma, BullMQ, FastAPI, Vitest/Jest, Supertest, ESLint could not be installed. Docker CLI was present but
no Docker daemon. Work was limited to what could be genuinely executed and verified.

## Verified (command was run, output captured)

| What | Command | Result | Evidence |
|---|---|---|---|
| Migrations apply on clean PostgreSQL 16 | `psql -f 0001_init`, `0002_integrity_rules` | ✅ 33 tables, no errors | — |
| Seed loads and is re-runnable | `psql -f seed.sql` ×2 | ✅ | — |
| Migration runner used by Docker (`docker/db-init.sh`) | run twice against local PG | ✅ applies, then skips; seeds | — |
| Database integrity tests | `database/tests/integrity.test.sql` | ✅ **39 / 39 passed** | `evidence/db-integrity-tests.txt` |
| Python lead processing + analytics | `pytest -v` | ✅ **83 passed, 1 skipped** | `evidence/python-tests.txt` |
| Performance benchmark | `pytest tests/test_benchmark.py -s` | ✅ 10k-row import 1.31 s; 50k-opp analytics 0.18 s | same |
| `docker-compose.yml` syntax | `docker compose config -q` | ✅ valid | — |
| Shell script syntax | `sh -n docker/db-init.sh` | ✅ | — |

## Written but NOT verified here

| What | Why | How it gets verified |
|---|---|---|
| FastAPI HTTP layer (`app/main.py`, `app/api/routes.py`) + `tests/test_api.py` (8 tests) | FastAPI not installable | `pip install -r requirements-dev.txt && pytest` — the skipped test file then runs |
| `apps/intelligence/Dockerfile` | no Docker daemon | `docker compose up -d --build` |
| Full compose stack starting | no Docker daemon | same |

## Not built yet

Express API (auth, RBAC, all CRUD/workflow endpoints), worker (BullMQ automation engine),
Next.js web app, Prisma model generation, OpenAPI/Swagger/Postman, GitHub Actions, Git
collaboration docs, Assessment 14 ops docs/scripts, Incidents 1–4, Playwright E2E.

## Bugs found and fixed during the session

1. **Real performance bug (Incident 05):** fuzzy dedupe bucketed on 3 company characters → O(n²);
   10k-row import > 120 s. Fixed → 1.31 s. Regression tests added. See `docs/incidents/05-slow-reporting.md`.
2. Index name exceeded PostgreSQL's 63-character limit (silently truncated) → renamed `field_restrictions_scope_key`.
3. Test-harness bug: `expect_ok` helper discarded its own PASS rows on rollback → rewritten; 4 previously invisible tests now reported.
4. Two DB tests had setup errors (missing `::uuid` cast; depended on rolled-back data) → fixed.
5. Scoring test expectation omitted the documented `clamp` factor → test corrected (code was right).
