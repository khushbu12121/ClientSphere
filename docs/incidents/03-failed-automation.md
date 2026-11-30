# Incident 03 — Failed automation (simulated)

| | |
|---|---|
| Type | **Simulated** (Assessment 15) using the engine's test hook to inject failures |
| Area | `apps/api/src/automation/engine.ts`, `src/worker.ts` |

## Scenario
The (sandbox) mail service was down for 20 minutes. In a naive system: jobs fail silently, or are retried by the queue *and* re-applied, so the lead is assigned twice and two tasks are created.

## Reproduce
`engineTestHooks.beforeAction = () => { throw new Error("mail server down") }`, then create a web lead (see `automation.test.ts` → *after max attempts the execution is DEAD…*).

## Root causes this design avoids
1. Action side effects committed separately from the job's success mark → double effects on retry.
2. Two retry mechanisms (queue backoff + sweeper) racing.
3. No record of failures → nobody notices.

## Fix (implemented)
- Actions and `status = SUCCEEDED` commit in **one transaction**; on error everything rolls back, then a separate update records `attempts`, `last_error`, and the next `run_at` (5 s, 20 s, 80 s…).
- One retry source of truth: `run_at` in PostgreSQL. BullMQ jobs use `attempts: 1`; the worker reschedules.
- After `max_attempts` → `DEAD`. Errors a retry cannot fix (deleted record, deactivated user) → `DEAD` immediately.
- Failure log: `GET /api/v1/automation/executions?status=DEAD`; manual retry: `POST …/{id}/retry` (the worker's 15 s sweep picks it up).
- Crash safety: the sweep re-queues due PENDING/FAILED executions after a worker restart.

## Regression tests
`automation.test.ts`: transient failures retry with backoff and leave no partial changes; backoff grows; DEAD + manual retry; non-retryable → DEAD. `worker.test.ts`: the same through real Redis/BullMQ.

## Prevention / monitoring
Worker logs `automation execution is DEAD` at `error` level; the worker health endpoint reports `dead` count (to be shown on the admin dashboard).
