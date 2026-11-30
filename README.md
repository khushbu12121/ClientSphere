# ClientSphere — Enterprise CRM (learner project, runs locally only)

ClientSphere is a CRM where sales teams manage leads, contacts, companies, opportunities,
pipelines, activities and tasks, with imports, deduplication, workflow automation,
forecasting and sandbox integrations. It is built for the *ClientSphere Project Assessment
Handbook* (15 assessments). **It is never deployed** — everything runs on `localhost`.

> **Build status: session 5 of several.** See [`docs/testing/session-5-report.md`](docs/testing/session-5-report.md).
> The full application now runs: web app, API, automation worker, Python service, PostgreSQL, Redis —
> **382 automated tests** (225 API, 17 web unit, 10 browser end-to-end, 91 Python, 39 database).
> Remaining: OpenAPI/Swagger/Postman, GitHub Actions, Git collaboration docs, production-readiness simulation.

![Dashboard](docs/screenshots/01-dashboard.png)

## Architecture

| Service | Tech | Local URL | Status |
|---|---|---|---|
| web | Next.js, React, TS, Tailwind, TanStack Query, RHF + Zod | **http://localhost:3100** | ✅ 17 unit + 10 e2e tests |
| api | Express, TS, Kysely, Zod, JWT | http://localhost:4100 | ✅ 222 tests |
| worker | Node, BullMQ (same codebase as api) | health on :4200 inside Docker | ✅ engine + real-Redis tests |
| intelligence | Python, FastAPI, Pydantic | http://localhost:8100/docs | ✅ 91 tests incl. HTTP layer |
| postgres | PostgreSQL 16 | localhost:55432 | ✅ |
| redis | Redis 7 | localhost:56379 | ✅ used by the worker |

Details: [`docs/architecture/architecture.md`](docs/architecture/architecture.md) ·
database & ER diagram: [`docs/architecture/database.md`](docs/architecture/database.md) ·
assessment checklist: [`docs/assessments/requirements-checklist.md`](docs/assessments/requirements-checklist.md)

## Prerequisites (Windows)

- **Docker Desktop** (with WSL 2 backend) — running
- **Node.js 20 LTS or 22** and **Git**
- **Python 3.12+** (only to run Python tests outside Docker)
- VS Code

## First run (PowerShell, from the project folder)

```powershell
# 1. Check the ports are free (no output = free)
netstat -ano | findstr ":3100 :4100 :8100 :55432 :56379"

# 2. Create your local config and set real random secrets in it
copy .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
#    paste the output into INTELLIGENCE_INTERNAL_TOKEN in .env (repeat for other secrets)

# 3. Start the stack (first time takes a few minutes)
docker compose up -d --build

# 4. Watch the database get migrated and seeded — should end with "database ready"
docker compose logs db-init

# 5. Open the app: http://localhost:3100  (log in with a demo account below)
# 6. Check health
docker compose ps
curl http://localhost:4100/ready
curl http://localhost:8100/health
```

### Try the API (PowerShell)

```powershell
$login = Invoke-RestMethod -Method Post -Uri http://localhost:4100/api/v1/auth/login `
  -ContentType "application/json" -Body '{"email":"manager@clientsphere.local","password":"Demo@12345"}'
$h = @{ Authorization = "Bearer $($login.accessToken)" }
Invoke-RestMethod -Uri "http://localhost:4100/api/v1/opportunities?status=open&sort=amount:desc" -Headers $h |
  Select-Object -ExpandProperty data | Format-Table name, amount, stageName
```

Log in as `rep1@…` instead and you will see fewer deals: that is the access-control rules working.
To simulate a phone call arriving from the (mock) telephony provider, see `docs/architecture/integrations.md`.
All endpoints: [`docs/api/endpoints.md`](docs/api/endpoints.md).

### Run the API without Docker (for development)

```powershell
npm install
# database still from Docker:  docker compose up -d postgres
$env:DATABASE_URL = "postgresql://clientsphere:<POSTGRES_PASSWORD>@localhost:55432/clientsphere"
npm run db:migrate            # applies migrations + seed
$env:JWT_ACCESS_SECRET = "<64 random hex chars>"
npm run api:dev               # http://localhost:4100, restarts on file changes
```

Open **http://localhost:8100/docs** for the intelligence service Swagger UI (calls need the
`x-internal-token` header from your `.env`).

## Tests

```powershell
# Database integrity tests (39 tests, runs inside Docker)
docker compose run --rm --entrypoint sh db-init /dbtests/run.sh

# API tests (222 tests, run in the Asia/Calcutta timezone; need the Docker postgres + redis running — they create their own clientsphere_test database).
# The import tests start the real Python service if Python + FastAPI are installed (pip install -r apps/intelligence/requirements-dev.txt);
# otherwise those 15 tests (imports + analytics) are reported as skipped.
npm install
npm run api:test
npm run api:lint
npm run api:typecheck

# Web unit tests
npm run web:test

# Browser end-to-end tests (Playwright) against the running Docker stack.
# One-time: npx playwright install chromium
$env:DATABASE_URL = "postgresql://clientsphere:<POSTGRES_PASSWORD>@localhost:55432/clientsphere"   # re-seeded before the run!
npm run e2e

# Python tests (needs Python 3.12+)
cd apps/intelligence
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements-dev.txt
python -m pytest -v
```

Or simply: `npm run db:test`

## A 5-minute demo

1. Log in as **manager@clientsphere.local** → dashboard (KPIs, pipeline chart, forecast from the Python service).
2. **Pipeline** → move “Northwind POS rollout” to Negotiation (drag, or the card's “Move to” menu).
3. **Leads** → open Ken Watanabe → see score, custom field, activity timeline; Assign / Convert.
4. Log out, log in as **marketing@clientsphere.local** → **Imports** → upload `samples/csv/leads-mixed.csv` → see invalid/duplicate rows → import.
5. **Leads** → New lead with source *Website* → a few seconds later it belongs to Riya (automation worker) → **Automation** shows the execution.
6. Log in as **support@clientsphere.local** → no Leads/Pipeline in the menu; opening `/leads` shows the API's permission error.

Screenshots of every main screen: [`docs/screenshots/`](docs/screenshots/).

## Demo credentials (synthetic seed data)

Password for every user: **`Demo@12345`**. Five wrong passwords lock an account for 15 minutes.

| Email | Role | Notes |
|---|---|---|
| admin@clientsphere.local | CRM Administrator | sees everything in Acme org |
| manager@clientsphere.local | Sales Manager | manages **East Sales** |
| westmanager@clientsphere.local | Sales Manager | manages **West Sales** |
| rep1@clientsphere.local | Sales Rep (East) | owns Northwind, Contoso; a West lead is shared with her |
| rep2@clientsphere.local | Sales Rep (East) | collaborator on the Contoso deal |
| rep3@clientsphere.local | Sales Rep (West) | |
| marketing@clientsphere.local | Marketing | cannot read contact phone numbers |
| support@clientsphere.local | Support | cannot read opportunity amounts |
| admin@globex.local / rep@globex.local | second organization | used to prove tenant isolation |

## Useful commands

| Task | Command |
|---|---|
| Stop | `docker compose down` |
| Wipe all data and start fresh | `docker compose down -v` then `docker compose up -d --build` |
| Re-seed demo data | `docker compose run --rm db-init` |
| Open a SQL prompt | `docker compose exec postgres psql -U clientsphere -d clientsphere` |

## Troubleshooting

| Problem | Fix |
|---|---|
| `port is already allocated` | Another program uses that port. Change it in `.env` (e.g. `POSTGRES_PORT=55433`) |
| `set POSTGRES_PASSWORD in .env` | You skipped step 2 — create `.env` |
| `db-init` exits with an error | `docker compose logs db-init` and send me the last 30 lines |
| Scripts fail with `\r` errors | Git converted line endings. Run `git config core.autocrlf false`, delete the folder, clone again (`.gitattributes` keeps `.sh` files LF) |
| Docker very slow on Windows | Keep the project inside the WSL filesystem or give Docker Desktop more RAM |

## Known limitations (current)

- Kanban drag-and-drop uses the browser's native drag API (mouse); keyboard and screen-reader users move cards with each card's “Move to” menu.
- The e2e tests re-seed the database they point at — don't point them at data you want to keep.
- All integrations are sandbox/mock (nothing is really emailed, invited or called) — see `docs/architecture/integrations.md`.
- Single-record API writes need phones in international format (`+91 …`); CSV imports accept national numbers.
- Phone normalization covers common countries without `libphonenumber`; others need a `+` prefix.
- Database layer uses Kysely instead of Prisma (see docs/architecture/adr-001-kysely-instead-of-prisma.md).
- Assessment 14 is a **local simulation**; no hosting, domain or public HTTPS (learner's explicit constraint — needs evaluator approval per Handbook §13).
