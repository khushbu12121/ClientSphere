# Session 5 — Build & Verification Report

**Date:** 2026-11-30 · Linux sandbox; Node 22, Python 3.13 + FastAPI, PostgreSQL 16, Redis 7, Chromium (Playwright 1.63). No Docker daemon.

## Verified (output in `evidence/`)

| Suite | Result | Evidence |
|---|---|---|
| API (Vitest + Supertest, real PostgreSQL/Redis/FastAPI, Asia/Calcutta TZ) | ✅ **225 / 225** | `api-tests.txt` |
| Web unit (Vitest + React Testing Library) | ✅ **17 / 17** | `web-unit-tests.txt` |
| **Browser end-to-end (Playwright, Chromium) against the full running stack** | ✅ **10 / 10** | `e2e-tests.txt` |
| Python | ✅ **91 / 91** | `python-tests.txt` |
| Database integrity | ✅ **39 / 39** | `db-integrity-tests.txt` |
| **Total** | **382 passing** | |
| Lint + typecheck (api, web); `next build` (16 routes) | ✅ | `web-lint-typecheck.txt`, `api-lint-typecheck.txt` |
| Web Dockerfile runtime layout simulated (standalone server: pages, static CSS, security headers) | ✅ | — |
| `docker compose config` (7 services) | ✅ | — |

## Built this session

Next.js App Router web app: login; role-aware sidebar + top bar; light/dark mode; dashboard (KPI cards, pipeline and forecast charts, recent activity, tasks due); leads list (search, filters, sort, pagination in the URL) and detail (status, assign, convert, score factors, custom fields, timeline, delete with confirmation); contacts and companies (many-to-many links, primary company, masked fields shown as "hidden"); opportunity detail (stage, deal team, contacts, stage history, edit with optimistic locking); Kanban (drag & drop + keyboard "Move to" menu, optimistic update with rollback, lost-reason dialog); tasks (views, completion, create with assignment rules); CSV import wizard (upload → map → preview with problems → import → history, problem-row download); automation (workflow descriptions, execution history, manual retry); integrations status (sandbox labels, admin connect/disconnect); admin audit log. Loading skeletons, empty states, error states with request id, toasts, confirmation dialogs, field-level validation on every form. Screenshots: `docs/screenshots/`.

## Bugs found and fixed this session

1. **Users would be logged out after ~20 page reloads** (found by e2e): `/auth/refresh` shared the strict login rate limit. Now refresh has its own generous limit; login is limited per IP + email. Regression tests added.
2. **Behind a proxy every user shared one rate-limit bucket**: the API saw the proxy's IP. `TRUST_PROXY` is configurable; compose trusts the private network.
3. **Two copies of React** made `next build` fail (`useContext` of null): pinned a single version via npm `overrides` and corrected the stale lockfile entries.
4. Refresh single-flight cleared its shared promise one tick late → could reuse a stale result (caught by a unit test).
5. Dashboard charts captured mid-animation looked broken → animations off (also better for reduced-motion users), subtle hover cursor.
6. The e2e helper script left the Next.js server running (npx child) → cleanup now stops child processes.
7. Smaller: `window.prompt` for lost reason replaced by an accessible dialog; a page file exported a helper (Next.js build error); a literal BOM character in source; a render-time state update replaced by an effect.

## Honest limitations

- Docker images still not built here (no daemon). Run `docker compose up -d --build` on Windows and send me any errors.
- No automated accessibility audit (axe) yet; accessibility was built in manually (labels, keyboard paths, focus, dialogs).
- Kanban shows up to 50 cards per stage (count shows the rest).

## Remaining (next session)

OpenAPI + Swagger UI + Postman (A13) · GitHub Actions CI with staging/rollback simulation (A11) · Git collaboration docs: PR template, CODEOWNERS, branch protection, migration review (A10) · production-readiness simulation: reverse proxy + HTTPS example, backup/restore scripts, monitoring, DR, deployment checklist (A14) · final assessment checklist.
