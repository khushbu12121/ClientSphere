# Workflow Automation (Assessment 07)

## Flow

```mermaid
sequenceDiagram
  participant API
  participant PG as PostgreSQL
  participant W as Worker loops
  participant Q as BullMQ (Redis)
  API->>PG: BEGIN; change record; INSERT domain_events; COMMIT
  loop every 1 s
    W->>PG: SELECT … FOR UPDATE SKIP LOCKED (undispatched events)
    W->>PG: evaluate workflows → INSERT workflow_executions (PENDING, unique idempotency_key)
    W->>Q: add job (jobId = execution id + run_at, delay until run_at)
  end
  Q->>W: job
  W->>PG: BEGIN; lock execution; run actions; status=SUCCEEDED; COMMIT
  Note over W,PG: on error: ROLLBACK, then attempts+1, last_error, run_at = now + 5s·4ⁿ (or DEAD)
```

## Building blocks

| Concept | Where | Notes |
|---|---|---|
| Triggers | `LEAD_CREATED`, `LEAD_STATUS_CHANGED`, `OPPORTUNITY_CREATED`, `OPPORTUNITY_STAGE_CHANGED`, `TASK_OVERDUE` (60 s scan), `ACTIVITY_CREATED` | emitted in the same transaction as the change |
| Conditions | `eq, neq, gt, gte, lt, lte, in, not_in, contains, is_empty, is_not_empty` on record fields (`owner_id`, `source`, `amount`, `stage_name`, `owner_team_id`, …) and event payload (`toStatus`, `toStage`) | all conditions must match (AND) |
| Actions | `assign_owner`, `change_status`, `create_task`, `send_sandbox_email`, `schedule_follow_up`, `create_activity` | validated by Zod on save; action must fit the trigger's record type |
| Delayed actions | any action with `delayMinutes`, and `schedule_follow_up` | own execution with future `run_at` |
| Execution history | `GET /api/v1/automation/executions` (+ `/:id`) | status, attempts, last error, results |
| Retry | automatic: 3 attempts, 5 s / 20 s / 80 s; manual: `POST …/:id/retry` for FAILED/DEAD | |
| Idempotency | `workflow_executions.idempotency_key` (`workflow:event[:action]`), actions + success in one transaction, sandbox emails keyed by execution | |
| Loop prevention | event `causation_depth`; events caused by an action are depth+1; at depth 3 workflows are SKIPPED and logged (DB CHECK caps at 10) | |
| Max executions | `workflows.max_executions_per_record` (default 5) | further runs SKIPPED with reason |
| Consent | `send_sandbox_email` to `record` checks the latest EMAIL consent | |

## Example workflow (seeded)

```json
{
  "name": "Route unassigned web leads to East",
  "trigger": "LEAD_CREATED",
  "conditions": [
    { "field": "owner_id", "op": "is_empty" },
    { "field": "source", "op": "in", "value": ["website", "lead_capture"] }
  ],
  "actions": [
    { "type": "assign_owner", "userId": "10000000-0000-4000-8000-000000000003" },
    { "type": "create_task", "title": "Contact new web lead", "dueInHours": 24 }
  ]
}
```

Immediate actions in one workflow run **together and in order** in one execution, so the task is assigned to the owner the first action just set.

## Why the worker is part of the API codebase
The engine changes CRM records, so it must use the same validation, ownership and audit rules as the API. Running it as a second process from the same codebase (`src/worker.ts`) gives separate scaling and failure isolation without duplicating any business rule.
