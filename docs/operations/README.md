# Operations (Assessment 14 — LOCAL SIMULATION ONLY)

ClientSphere is **not deployed** anywhere. Everything in this folder describes how it *would* be run
in production and is practised on your own computer with Docker Compose.

| Document | What it covers |
|---|---|
| [deployment-checklist.md](deployment-checklist.md) | Step-by-step "production-like" start with HTTPS, and the go-live checklist |
| [secure-configuration.md](secure-configuration.md) | Secrets, cookies, headers, ports, least privilege |
| [private-database.md](private-database.md) | Why and how Postgres/Redis are never reachable from outside |
| [multi-tenancy.md](multi-tenancy.md) | How organizations are kept apart (DB + API + tests) |
| [monitoring.md](monitoring.md) | Health/readiness probes, metrics, logs, alert rules |
| [alert-rules.example.yml](alert-rules.example.yml) | Example Prometheus alert rules for the exposed metrics |
| [disaster-recovery.md](disaster-recovery.md) | Backups, restore drill, RPO/RTO, incident runbooks |
| [release-and-rollback.md](release-and-rollback.md) | Release pipeline (simulated staging) and how to roll back |

Files used: `docker-compose.prod.yml`, `docker/caddy/Caddyfile`, `.env.production.example`,
`scripts/backup-db.{sh,ps1}`, `scripts/restore-db.{sh,ps1}`, `scripts/smoke-test.sh`.
