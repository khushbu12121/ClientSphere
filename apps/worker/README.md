# worker

The automation worker is a **second entry point of the API codebase**: `apps/api/src/worker.ts`.
It shares the API's database layer, access rules and automation engine (`apps/api/src/automation/`),
so business rules are never duplicated between two services.

- Run locally: `npm run worker -w @clientsphere/api` (needs `DATABASE_URL` and `REDIS_URL`)
- Docker: the `worker` service in `docker-compose.yml` (same image as `api`, different command)
- Health: `http://localhost:4200` inside the container (queue counts + stats)

How it works: `docs/architecture/automation.md`.
