# Session 6 report — API docs, CI/CD, Git process, production-readiness simulation

Date: 2026-11-30. Environment: Linux build sandbox (Node 22, Python 3.12, PostgreSQL + Redis running
locally, Docker CLI present but **no Docker daemon**). No git commands were run in this session —
the learner commits and pushes herself.

## What was built
| Assessment | Added |
|---|---|
| 13 API documentation | `docs/api/openapi.yaml` (OpenAPI 3.0.3: 59 paths, 85 operations, error format, pagination, sorting, permissions per operation, examples); Swagger UI served by the API at `/api/docs`, raw spec at `/api/openapi.json` (`apps/api/src/docs.ts`); `scripts/generate-postman.mjs` → `docs/api/ClientSphere.postman_collection.json` (85 requests, login script stores the token) + environment file; `npm run docs:validate`, `npm run docs:postman` |
| 11 CI/CD | `.github/workflows/ci.yml` — 9 jobs: lint/typecheck/spec, database migrations (+ idempotency) + 39 integrity tests, API tests with Postgres + Redis services, pytest, web unit tests + build, Playwright e2e on the full stack, security (npm audit, pip-audit, gitleaks), CodeQL (JS/TS + Python), Docker image build + compose validation. `.github/workflows/release.yml` — tag-triggered image build (GHCR push only if `PUBLISH_IMAGES=true`), staging **simulation** on the runner with smoke test and backup/restore drill |
| 10 Git collaboration | `CONTRIBUTING.md`, PR template, CODEOWNERS (placeholder teams), issue templates, `docs/git/` branching strategy, code-review checklist (with example comments), branch-protection settings, migration-review process |
| 14 Production readiness (local only) | `docker-compose.prod.yml` (only Caddy publishes ports, limits, Secure cookie, no seed), `docker/caddy/Caddyfile` (`tls internal`, security headers, docs/metrics blocked, body limit), `.env.production.example`, production config guard in `apps/api/src/config.ts` (+4 tests), `scripts/backup-db.{sh,ps1}`, `scripts/restore-db.{sh,ps1}` (checksum + verify-only restore into a scratch DB + replace-live mode), `scripts/smoke-test.sh`, `docs/operations/` (8 documents incl. example alert rules) |

## What was actually verified here
| Check | Result | Evidence |
|---|---|---|
| OpenAPI spec validation (swagger-parser) | ✅ valid | `evidence/session6-api-docs.txt` |
| Swagger UI + JSON spec served by the built API | ✅ HTTP 200 / 200 | same |
| Postman collection generation | ✅ 85 requests, 14 folders | same |
| API test suite (incl. new config tests) | ✅ **229 / 229** | `evidence/session6-api-tests.txt` |
| API typecheck + ESLint | ✅ | — |
| `docker compose config` for dev and dev+prod files | ✅; prod publishes only 8080/8443 on 127.0.0.1 | — |
| Smoke test script against a locally started stack (web, API, Python; no Docker) | ✅ PASSED | `evidence/session6-smoke-test.txt` |
| Backup → verify-restore → row-count compare; corrupted file refused | ✅ (with a test stand-in for `docker`) | `evidence/session6-backup-restore.txt` |
| Monitoring SQL queries in `docs/operations/monitoring.md` | ✅ run against the DB without errors | — |
| Workflow YAML parses (9 + 2 jobs) | ✅ | — |

## NOT verified (honest list)
- The GitHub Actions workflows have **never run on GitHub** — they run on the first push. Expect to fix
  small things (e.g. action versions, timing) after the first run; check the **Actions** tab.
- Docker images were never built and the Caddy HTTPS proxy never started (no Docker daemon).
- The PowerShell scripts (`*.ps1`) were not executed (no Windows/PowerShell here).
- `restore-db.sh --replace-live` was not executed.
- No real code reviews took place; CODEOWNERS uses placeholder team names.
- Web unit, e2e, Python and DB suites were not re-run this session (their code did not change); last
  passing runs are in the session-5 report.

## Suggested checks for the learner (on Windows)
1. `docker compose up -d --build` → http://localhost:3100 and http://localhost:4100/api/docs.
2. Import the Postman collection, run *Auth → login*, then *Leads → GET /leads*.
3. `.\scripts\backup-db.ps1` then `.\scripts\restore-db.ps1 -File <the new file>` → `RESTORE VERIFIED`.
4. Push to GitHub → open the Actions tab → fix anything red.
5. Production simulation: follow `docs/operations/deployment-checklist.md` (https://localhost:8443).
