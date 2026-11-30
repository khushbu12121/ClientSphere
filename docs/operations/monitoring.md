# Monitoring, metrics and alerts

## Probes
| Service | Liveness | Readiness | Used by |
|---|---|---|---|
| api | `GET /health` | `GET /ready` (checks the DB; 503 when down) | Docker healthcheck, smoke test |
| worker | `GET :4200/` | — | Docker healthcheck |
| intelligence | `GET /health` | `GET /ready` | api client (graceful degradation) |
| postgres / redis | `pg_isready` / `redis-cli ping` | | Docker healthcheck |

## Metrics (Prometheus text format)
* api `GET /metrics`: `api_http_requests_total{method,route,status}`, `api_http_request_duration_seconds` histogram, `process_resident_memory_bytes`.
* intelligence `GET /metrics`: `intelligence_*` request/error counters.
* Business health (SQL, e.g. from a scheduled check):
  ```sql
  SELECT status, count(*) FROM workflow_executions GROUP BY status;         -- DEAD > 0 → alert
  SELECT count(*) FROM domain_events WHERE dispatched_at IS NULL
         AND created_at < now() - interval '5 minutes';                      -- outbox backlog
  SELECT kind, success, count(*) FROM integration_logs WHERE created_at > now() - interval '1 hour' GROUP BY kind, success;
  ```
  In the UI: **Automation → Execution history** (filter Failed/Dead) and **Integrations → Logs**.

Try it: `curl http://localhost:4100/metrics` (dev stack). Through the HTTPS proxy `/metrics` is blocked
on purpose; a real Prometheus would scrape it on the private network.

## Logs
* Structured JSON logs from the API/worker (pino) and plain message logs from the intelligence service, all to stdout → `docker compose logs -f api worker`.
* Every request has an `x-request-id`; it is in the log line **and** in error responses, so a user's
  error message can be matched to the exact log entry.
* Passwords, tokens, cookies and authorization headers are redacted.

## Alerts
See [alert-rules.example.yml](alert-rules.example.yml). Summary:

| Alert | Condition | First action |
|---|---|---|
| ApiDown | `/ready` failing 2 min | `docker compose ps`, check postgres health → disaster-recovery.md |
| HighErrorRate | 5xx > 5 % for 5 min | look up recent `requestId`s in logs; consider rollback |
| SlowRequests | p95 > 1 s for 10 min | check DB load / slow queries |
| AutomationDead | any execution in DEAD | Automation page → fix cause → **Retry** |
| OutboxBacklog | unprocessed events > 5 min old | worker logs / restart worker |
| IntelligenceDown | dashboard forecast unavailable | `docker compose restart intelligence` |
| BackupMissing | no backup file < 26 h old | run `scripts/backup-db.sh`, check the scheduler |
