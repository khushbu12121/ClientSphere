# Implementation Plan

Work is split into stages that each end with a passing check, so errors are caught early.

| Stage | Scope | Done when |
|---|---|---|
| 1 Planning | Checklist, architecture, ports, data model | Docs reviewed ✅ |
| 2 Database | SQL migrations, seed, SQL integrity tests | Migration applies on clean PG16; integrity tests pass ✅ |
| 3 Python service | Normalization, validation, dedupe, scoring, analytics + FastAPI routes | `pytest` green ✅ (pure logic) — route tests need FastAPI installed |
| 4 API foundation | Express app, error format, request IDs, logging, health, auth (login/refresh rotation/logout), RBAC + resource policies | Supertest: auth + unauthorized-access suites green |
| 5 Core CRM APIs | Leads, contacts, companies, opportunities, pipelines, activities, tasks | Supertest per module |
| 6 Advanced | Imports (via intelligence), lead conversion txn, custom fields, automation engine + worker, integrations + webhooks, analytics proxy | Integration tests incl. retries, duplicates |
| 7 Web | Layout, auth, dashboard, tables, Kanban, wizards | RTL tests + `next build` |
| 8 Infra | Dockerfiles, compose, CI workflows, OpenAPI/Swagger/Postman, ops docs, Git docs | `docker compose up` healthy; CI green |
| 9 Incidents + E2E | 5 incident reproductions with regression tests, Playwright journeys | All suites green, reports captured |

## Session log

- **Session 1 (build sandbox without package-registry access):** stages 1–3 done and verified where tooling existed. Express/Next/Prisma/FastAPI/BullMQ could not be installed, so stages 4+ start next session. See `docs/testing/session-1-report.md`.
- **Session 2:** package registries available, but Prisma's engine host blocked → switched to Kysely (ADR-001, approved by learner). Stage 4 (API foundation, auth, RBAC + resource policies) and most of stage 5 (leads, contacts, companies, opportunities, pipelines) done and verified. See `docs/testing/session-2-report.md`.
- **Session 3:** activities, tasks, outbox events, CSV imports through the Python service, automation engine + BullMQ worker, workflows API, incident reports 01–04. See `docs/testing/session-3-report.md`.
- **Session 4:** integrations (signed webhooks, lead capture, email/calendar sandbox, telephony mock, consent), dashboard + analytics API, custom fields, sharing, audit-log API; fixed a timezone date-shift bug. See `docs/testing/session-4-report.md`.
- **Session 5:** Next.js web app (all CRM screens), Playwright e2e, screenshots; fixed refresh rate-limit logout bug, duplicate React copies, proxy IP trust. See `docs/testing/session-5-report.md`.
