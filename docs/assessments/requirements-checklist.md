# ClientSphere — Requirements Checklist & Assessment Mapping

Source: *ClientSphere Project Assessment Handbook v1.0* (12 pages) plus the learner's build brief.

Status legend:

| Mark | Meaning |
|------|---------|
| ✅ Verified | Implemented **and** an automated check was run with passing output saved in `docs/testing/` |
| 🟡 Written, unverified | Code/config exists but could not be executed in the build environment yet |
| ⬜ Not started | Planned, no code yet |

> Honesty rule (Handbook §6, §11): mocks, stubs and simulations are labelled as such. Nothing is marked ✅ without test evidence.

## Cross-cutting requirements (Handbook §5 and §8)

| Requirement | Where it lives | Status |
|---|---|---|
| Service boundaries + data ownership documented | `docs/architecture/architecture.md` | ✅ (document) |
| Server-side validation of all untrusted input | API Zod schemas, Pydantic models, DB constraints | ✅ DB, Python, API |
| Transactions for all-or-nothing operations | Lead conversion, stage move, import commit, every write + its audit row | ✅ (rollback tested) |
| Consistent response/error format, pagination, request IDs, `/api/v1` versioning | `docs/api/endpoints.md` | ✅ API + Python |
| Secrets out of source control, `.env.example` only | `.env.example`, `.gitignore` | ✅ |
| Retry-safe, idempotent jobs; failed-job recovery | Worker + `workflow_executions` | ✅ (engine + real-Redis tests) |
| Health/readiness endpoints, structured logs, metrics, graceful shutdown | Every service | ✅ API, worker, Python (API + worker SIGTERM shutdown verified) |
| Accessibility (semantic controls, keyboard, visible validation, states) | Web app | ✅ labels, aria-invalid + messages, skip link, native dialogs, keyboard Kanban, aria-sort, reduced motion; no automated a11y audit yet |
| Performance (pagination, indexes, no N+1) | DB indexes, Python benchmark, API pagination | ✅ |
| Data integrity (constraints, explicit state transitions, audit history, backup/restore) | `database/`, API, `scripts/backup-db.*`, `scripts/restore-db.*` | ✅ constraints, optimistic locking, stage rules, audit; backup/restore 🟡 (logic verified with a docker stand-in, not yet against real containers) |

## The 15 mandatory assessments

| # | Assessment | Key features | Main location | Status |
|---|---|---|---|---|
| 01 | CRM frontend | Lead/contact/company profiles, relationship views, pipeline Kanban (drag & drop), opportunity detail, activity timeline, import wizard, dashboards | `apps/web` | ✅ 16 routes; 17 unit + 10 Playwright e2e tests; screenshots in `docs/screenshots` |
| 02 | CRM backend APIs | CRUD + workflow APIs for leads, contacts, companies, opportunities, activities, tasks, pipelines, imports, automation rules | `apps/api` | ✅ all listed modules (229 API tests) |
| 03 | Relational model | M:N contacts↔companies, opportunity teams, ownership, activities, custom fields, dedup keys, audit history | `database/`, custom-fields API | ✅ 39 DB tests + typed custom-field API |
| 04 | Access control | Org/team roles, ownership, sharing rules, field restrictions, audited sensitive access | `apps/api/src/access`, `database/` | ✅ 31 access tests (mutation-checked) + sharing API + audit-log viewer |
| 05 | Python lead processing | CSV parse, normalize (email/phone), validation report, duplicate candidates, configurable explainable scoring, benchmark | `apps/intelligence` | ✅ incl. API import flow against the real service |
| 06 | FastAPI sales intelligence | Conversion, velocity, forecast, lead priority, stage conversion, win/loss; documented formulas | `apps/intelligence` | ✅ incl. `/analytics/sales` + dashboard forecast (7 tests vs real service) |
| 07 | Workflow automation | Triggers, conditions, actions, delays, retries, history, loop prevention, max executions, manual retry, idempotency | `apps/api/src/automation`, `src/worker.ts` | ✅ 34 engine + 3 worker tests |
| 08 | External integrations (sandbox) | Email + calendar sandbox, telephony mock, HMAC-signed webhooks, lead-capture endpoint, consent, logs | `apps/api/src/modules/integrations.ts`, `webhooks.ts`, `src/integrations/` | ✅ 26 tests (all clearly labelled sandbox/mock) |
| 09 | Docker stack | Dockerfiles for web/api/intelligence/worker + Postgres + Redis, health checks, volumes, depends_on | `docker-compose.yml`, `docker/` | 🟡 all 7 services written, compose validated, API + web Dockerfile steps simulated (no Docker daemon to build images) |
| 10 | Git collaboration | Branch model, PR template, review checklist, CODEOWNERS, branch-protection + migration-review docs | `CONTRIBUTING.md`, `.github/pull_request_template.md`, `.github/CODEOWNERS`, `.github/ISSUE_TEMPLATE/`, `docs/git/` | ✅ (documents) — process is documented; **no real peer reviews have happened** (single author). Branch protection must be switched on by the repo owner in GitHub settings |
| 11 | CI/CD | Lint, typecheck, Node + Python tests, build, security scan, Docker build; staging/rollback **simulation** | `.github/workflows/ci.yml` (9 jobs), `.github/workflows/release.yml`, `docs/operations/release-and-rollback.md` | 🟡 workflows written and YAML-checked; every command they call was run locally, but the workflows themselves have **not run on GitHub yet** (they run on the first push) |
| 12 | Test strategy | Duplicates, relationship integrity, team access, pipeline transitions, automation retries, concurrent edits, import failures | all `tests/` | ✅ all listed areas incl. automation retries, import failures, webhook-style duplicate events (outbox/executions); webhook duplicates ✅ |
| 13 | API documentation | OpenAPI + Swagger UI + Postman collection | `docs/api/openapi.yaml`, Swagger UI at http://localhost:4100/api/docs, `docs/api/ClientSphere.postman_collection.json` | ✅ spec validated (59 paths, 85 operations); Swagger UI served (HTTP 200 checked); Postman collection generated from the spec (login saves the token) |
| 14 | Production readiness — **local simulation only, no deployment** | Multi-tenancy, HTTPS + reverse-proxy examples, private DB network, backup/restore, logs, metrics, checklist, DR | `docs/operations/`, `docker-compose.prod.yml`, `docker/caddy/Caddyfile`, `.env.production.example`, `scripts/` | 🟡 prod compose validated (only the proxy publishes ports); production config guard ✅ 4 tests; smoke test ✅ passed against a locally started stack; backup/restore logic ✅ with a docker stand-in; HTTPS proxy **not run** (no Docker daemon) |
| 15 | Incident simulation | Duplicate imports, wrong lead assignment, failed automation, inaccurate forecast, slow reporting — reproduce, RCA, fix, regression test | `docs/incidents` | ✅ 05 real; 01–04 simulated with regression tests (02 and 04 mutation-verified) |

## Per-assessment acceptance criteria (same for all 15, Handbook §6)

For every assessment the submission must show:

1. It runs from the documented setup instructions.
2. Business behaviour is enforced by backend/service, not only the UI.
3. Automated tests pass; test output is captured.
4. Invalid input and foreseeable failures return useful, **safe** errors (no stack traces/secrets).
5. The learner can explain it and make a small change live.

Evidence: commits, assessment README, test files + captured run, screenshots / Postman / logs.

## Deliberate deviation from the handbook

| Handbook item | What we do instead | Why |
|---|---|---|
| A14 "Deploy… secure domains, HTTPS" and §9 "live URL" | Local production-like simulation: Caddy/Nginx reverse-proxy example with local TLS, private Docker network for DB, backup/restore scripts, deployment checklist | Learner instruction: **no deployment**. Requires evaluator approval per Handbook §13 — mention this in the submission. |
