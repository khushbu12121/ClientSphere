# Incident 02 — Incorrect lead assignment (simulated)

| | |
|---|---|
| Type | **Simulated** (Assessment 15). Faulty variant reproduced by mutation; regression test fails on it. |
| Area | `assertAssignableOwner` in `apps/api/src/modules/leads.ts`, `assign_owner` action in the automation engine |

## Scenario
Leads were assigned to a **support user** (who has no `lead:read` permission). The leads vanished from every sales list: the owner couldn't see them and no rep owned them.

## Reproduce
Faulty variant: remove the role check in `assertAssignableOwner`, then
`POST /api/v1/leads/{id}/assign {"ownerId": "<support user id>"}` → 200, and the lead is now invisible to sales.
Verified on 2026-11-30: with the check removed, `refuses to assign a lead to a support user` **fails**; restored, it passes.

## Root cause
Assignment validated only "user exists in org", not "user can work leads". The database can't catch this: a FK only proves the user exists.

## Fix (implemented)
Owner must be: same organization, `is_active = true`, role `SALES_REP` or `SALES_MANAGER`. The team is derived from the new owner so manager visibility follows the lead. The same rules apply to automation (`assign_owner` → non-retryable failure, recorded as DEAD with a clear reason) and are checked when a workflow is saved.

## Regression tests
- `apps/api/tests/crm.test.ts` → *lead assignment (Incident 2 prevention)*: support user, other org, non-existent, deactivated rep
- `apps/api/tests/automation.test.ts` → *problems a retry cannot fix go straight to DEAD*; workflow API rejects `assign_owner` to a support user

## Prevention
Ownership rules live in one helper; manager dashboards (web, later) will show "unowned/unreachable leads" as a health check.
