# Code review checklist (Assessment 10)

Use this when reviewing a ClientSphere PR. Comment with **must** (blocks merge), **should**
(fix now or open an issue) or **nit** (optional).

## Correctness
- [ ] Does the code do what the PR says? Are edge cases handled (empty, null, very large, duplicate)?
- [ ] Are dates handled as `YYYY-MM-DD` strings / UTC timestamps (no timezone shifts)?
- [ ] Updates use optimistic locking (`version`) where two users could edit at once?

## Security & privacy
- [ ] Every endpoint calls `requirePermission(...)` **and** uses the visibility SQL from `access/policy.ts`.
- [ ] Records the user cannot see return **404**, not 403 (no existence leaks).
- [ ] Every query filters by `organization_id` (tenant isolation) — also inside joins/subqueries.
- [ ] Input validated with Zod/Pydantic; SQL only through Kysely parameters (no string concatenation).
- [ ] No secrets, tokens or personal data in logs, errors, tests or screenshots.
- [ ] Sensitive reads/changes write an audit log row.

## Data & migrations
- [ ] New migration follows [migration-review.md](migration-review.md).
- [ ] Constraints live in the database (FK, CHECK, UNIQUE), not only in code.

## Tests
- [ ] New behaviour has tests; bug fixes have a regression test that failed before the fix.
- [ ] Permission tests cover at least one role that must be **denied**.

## API & docs
- [ ] OpenAPI spec updated; Postman collection regenerated.
- [ ] Error responses use the standard `{error: {code, message, requestId}}` shape.

## UI
- [ ] Loading, empty and error states exist. Keyboard accessible; labels on inputs.
- [ ] Optimistic updates roll back on failure.

## Example review comments
> **must:** `GET /tasks/:id` loads by id without the visibility filter — a rep from another team
> could read it. Please use `visibleTasks(ctx)` like the list endpoint, and add a test.

> **should:** the import error CSV writes values as-is; a cell starting with `=` could run as a
> formula in Excel. Prefix those with `'` (see `lib/csv.ts`).

> **nit:** `getOppty` → `getOpportunity` for consistency.
