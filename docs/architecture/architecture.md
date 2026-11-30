# ClientSphere Architecture

## 1. Services and responsibilities

| Service | Tech | Owns | Does NOT own |
|---|---|---|---|
| `web` | Next.js (App Router), React, TS, Tailwind, TanStack Query, React Hook Form, Zod | UI state only | Any business data |
| `api` | Node.js, Express, TS, Kysely, Zod, JWT | **All authoritative CRM data** (system of record via PostgreSQL), authZ, audit | Heavy CSV processing, analytics maths |
| `intelligence` | Python 3, FastAPI, Pydantic | Stateless computation: CSV parsing/normalization/scoring, analytics formulas | Nothing persisted. Receives data from `api`, returns results |
| `worker` | Node.js, BullMQ | Executes automation jobs, delayed actions, retries | Writes go through the same Kysely repositories + rules as `api` |
| `postgres` | PostgreSQL 16 | System of record | — |
| `redis` | Redis 7 | BullMQ queues, short-lived cache, rate-limit counters | Never authoritative data |

**Why the intelligence service is stateless:** the handbook says not to duplicate authoritative data. The API sends rows to FastAPI, FastAPI returns a report, and the API decides what to commit inside a transaction. If FastAPI is down, the API returns a safe `503 DEPENDENCY_UNAVAILABLE` and nothing half-written exists.

## 2. System diagram

```mermaid
flowchart LR
  B[Browser] -->|HTTPS in prod-sim / HTTP local| W[web :3100]
  W -->|REST /api/v1 + JWT| A[api :4100]
  A -->|Kysely + pg| P[(PostgreSQL :55432)]
  A -->|HTTP, internal token, 5s timeout| I[intelligence :8100]
  A -->|enqueue| R[(Redis :56379)]
  K[worker] -->|consume| R
  K -->|Kysely + pg| P
  X[External sandbox senders] -->|HMAC-signed webhook| A
```

## 3. Key user journey (for the live review, Handbook §11)

"Move an opportunity to *Negotiation* on the Kanban board":

1. Browser drag-drop → `PATCH /api/v1/opportunities/:id/stage` with `{stageId, version}`.
2. API: auth middleware verifies JWT → loads user, org, team, role.
3. Resource check: user is owner, a collaborator, same-team manager, or admin; record shares the user's `organization_id`.
4. Stage validation: target stage belongs to the same pipeline; transition allowed (e.g. cannot leave `WON`/`LOST` without reopen permission).
5. Transaction: `UPDATE opportunities … WHERE id=$1 AND version=$2` (optimistic lock; 0 rows → `409 CONFLICT`), insert `opportunity_stage_history`, insert `audit_logs`, insert `domain_events` row.
6. After commit: enqueue `automation:evaluate` job with idempotency key `event:<id>`.
7. Worker evaluates matching workflows, records `automation_executions`.
8. API responds `200` with new opportunity; TanStack Query invalidates board query.

## 4. Local ports (chosen to avoid common conflicts)

| Service | Host port | Container port | Avoids |
|---|---|---|---|
| web | **3100** | 3000 | 3000 (other React/Next apps) |
| api | **4100** | 4000 | 4000/5000 (other dev servers, macOS AirPlay) |
| intelligence | **8100** | 8000 | 8000/8080 (Django, Jupyter, proxies) |
| postgres | **55432** | 5432 | 5432 (a locally installed PostgreSQL) |
| redis | **56379** | 6379 | 6379 (a locally installed Redis/Memurai) |

Check on Windows before first run (PowerShell):

```powershell
netstat -ano | findstr ":3100 :4100 :8100 :55432 :56379"
```

No output = all free. All ports are overridable in `.env`.

## 5. Multi-tenancy model

Single database, shared schema, every tenant-owned row has `organization_id` (NOT NULL, FK, indexed, part of composite unique keys). Every API query is scoped by the caller's `organization_id` in a central repository helper, so a missing filter is a code-review failure rather than a silent leak. Tests attempt cross-org reads and expect `404` (not `403`, to avoid confirming existence).

## 6. Access-control model (Assessment 04)

Evaluated server-side in this order:

1. **Organization boundary** — record.org ≠ user.org → 404.
2. **Role permission** — e.g. `lead:delete` (from `role_permissions`).
3. **Record visibility**:
   - Admin: all records in org.
   - Sales manager: records owned by members of teams they manage.
   - Sales rep: own records, records where they are an opportunity collaborator, records shared via `record_shares`.
   - Marketing: leads + read-only campaign-relevant fields.
   - Support: contacts/companies/activities read; no opportunity values.
4. **Field restrictions** — `field_restrictions` table removes fields (e.g. `opportunity.amount` for Support) from responses and rejects writes to them.
5. **Sensitive-access audit** — reading contact phone/email in bulk export, or viewing restricted fields, writes `audit_logs` with action `SENSITIVE_READ`.

## 7. Concurrency decisions

| Case | Decision |
|---|---|
| Two users edit same record | Optimistic locking with `version` column → `409` |
| Same import submitted twice | `import_jobs (organization_id, file_sha256)` unique → second returns existing job |
| Same webhook delivered twice | `webhook_events (provider, external_event_id)` unique |
| Automation re-triggered by its own action | `causation_depth` on events, max depth 3; per-rule-per-record cap |
| Duplicate contact by two concurrent inserts | Unique partial index on `(organization_id, email_normalized)` |
