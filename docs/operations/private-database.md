# Private database architecture

```
            Internet / your browser
                     │  HTTPS :8443 (127.0.0.1 only)
               ┌─────▼─────┐
  network app  │   Caddy   │
               └─────┬─────┘
               ┌─────▼─────┐        ┌──────────────┐
               │  web      │──/api──►  api         │──► intelligence (app)
               └───────────┘        └──────┬───────┘
                                    network│data
                         ┌─────────────────┼──────────────┐
                         │ postgres        │ redis    worker│
                         └─────────────────────────────────┘
```

* **Two Docker networks.** `data` holds Postgres, Redis and the worker; `app` holds proxy, web and
  intelligence. Only the **api** is attached to both. The internet-facing containers have no route to
  the database at all.
* **No published DB ports in production mode.** `docker-compose.prod.yml` resets `ports` for postgres
  and redis to `[]`. In dev mode they are published on `127.0.0.1` only (never `0.0.0.0`), so other
  devices on your Wi-Fi cannot reach them.
* **Backups without opening ports.** `scripts/backup-db.sh` runs `pg_dump` *inside* the postgres
  container through `docker compose exec`.
* **Admin access** (production): through a bastion / SSH tunnel or `docker compose exec postgres psql`,
  never by publishing 5432.
* **Data in the database is constrained** (tenant composite FKs, CHECKs, append-only audit trigger), so
  even a buggy API cannot write cross-tenant rows.

Check it yourself (production mode):
```powershell
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml ps   # only "proxy" shows ports
Test-NetConnection localhost -Port 55432        # TcpTestSucceeded : False
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml exec web node -e "require('net').connect(5432,'postgres').on('error',e=>console.log('blocked:',e.code))"
```
The last command should print `blocked: ENOTFOUND` — the web container cannot even resolve `postgres`.
