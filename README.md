# ClientSphere — Enterprise CRM (learner project, runs locally only)

ClientSphere is a CRM where sales teams manage leads, contacts, companies, opportunities,
pipelines, activities and tasks, with imports, deduplication, workflow automation,
forecasting and sandbox integrations. It is built for the *ClientSphere Project Assessment
Handbook* (15 assessments). **It is never deployed** — everything runs on `localhost`.

> **Build status: session 1 of several.** See [`docs/testing/session-1-report.md`](docs/testing/session-1-report.md)
> for exactly what exists, what is verified, and what is not built yet.
> Short version: database ✅ and Python intelligence service ✅ are built and tested;
> the Express API, worker and Next.js web app are **not built yet**.

## Architecture

| Service | Tech | Local URL | Status |
|---|---|---|---|
| web | Next.js, React, TS, Tailwind, TanStack Query | http://localhost:3100 | ⬜ next session |
| api | Express, TS, Kysely, Zod, JWT | http://localhost:4100 | ⬜ next session |
| worker | Node, BullMQ | — | ⬜ next session |
| intelligence | Python, FastAPI, Pydantic | http://localhost:8100/docs | ✅ logic tested, HTTP layer written |
| postgres | PostgreSQL 16 | localhost:55432 | ✅ |
| redis | Redis 7 | localhost:56379 | ✅ (configured) |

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

# 5. Check health
docker compose ps
curl http://localhost:8100/health
```

Open **http://localhost:8100/docs** for the intelligence service Swagger UI (calls need the
`x-internal-token` header from your `.env`).

## Tests

```powershell
# Database integrity tests (39 tests, runs inside Docker)
docker compose run --rm --entrypoint sh db-init /dbtests/run.sh

# Python tests (needs Python 3.12+)
cd apps/intelligence
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements-dev.txt
python -m pytest -v
```

Or simply: `npm run db:test`

## Demo credentials (synthetic seed data)

Password for every user: **`Demo@12345`**. Login itself arrives with the API in the next session.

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

- API, worker and web UI not built yet (next session).
- Phone normalization covers common countries without `libphonenumber`; others need a `+` prefix.
- Database layer uses Kysely instead of Prisma (see docs/architecture/adr-001-kysely-instead-of-prisma.md).
- Assessment 14 is a **local simulation**; no hosting, domain or public HTTPS (learner's explicit constraint — needs evaluator approval per Handbook §13).
