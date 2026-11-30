# Production-like start (local) + go-live checklist

## A. Start the HTTPS simulation on your computer (Windows PowerShell)
```powershell
copy .env.production.example .env.production
notepad .env.production          # replace every CHANGE_ME (see secure-configuration.md for how)
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml ps
```
Open **https://localhost:8443**. The browser warns once because Caddy made its own local
certificate (`tls internal`) — choose *Advanced → Continue*. That warning is expected locally.

Differences from the normal dev stack (`docker compose up`):

| | Dev stack | Production simulation |
|---|---|---|
| Entry point | http://localhost:3100 | https://localhost:8443 (Caddy) |
| Ports published | web, api, intelligence, postgres, redis (127.0.0.1 only) | **only** the proxy (8080/8443, 127.0.0.1) |
| Refresh cookie | `Secure` off | `Secure` on (`COOKIE_SECURE=true`) |
| Demo seed data | loaded | **not** loaded (`SEED=false`) — create the first admin yourself |
| API docs (`/api/docs`) | available | blocked at the proxy |
| Resource limits | none | CPU/memory limits per service |
| Config guard | permissive | API refuses to start with placeholder secrets or insecure cookies |

> Because production mode loads no demo users, the demo logins will not work there. To try it with
> demo data anyway, set `SEED=true` in `.env.production` (synthetic data only).

Stop: `docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml down`

## B. Go-live checklist (what a real team would tick before production)
**Configuration**
- [ ] All secrets random, unique, ≥32 bytes, stored in a secret manager (not in files on servers)
- [ ] `NODE_ENV=production`, `COOKIE_SECURE=true`, `SEED=false`
- [ ] `CORS_ORIGINS` = the real web origin only; `TRUST_PROXY` = only the proxy's network
- [ ] Real TLS certificate (e.g. Let's Encrypt) instead of `tls internal`

**Data**
- [ ] Database not publicly reachable; app user is not a superuser
- [ ] Automated daily backups + a restore drill passed in the last 30 days
- [ ] Migrations applied by the pipeline, not by hand

**Quality gates**
- [ ] CI green on the release commit (lint, types, unit, API, Python, e2e, security, Docker build)
- [ ] Staging simulation smoke test passed (`release.yml`)
- [ ] No high/critical `npm audit` / `pip-audit` findings

**Operations**
- [ ] `/health` and `/ready` wired to the orchestrator; alerts from `alert-rules.example.yml`
- [ ] Logs shipped centrally (JSON, with `requestId`), no personal data in logs
- [ ] On-call person + rollback plan written down (release-and-rollback.md)
