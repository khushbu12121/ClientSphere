## What does this PR change?
<!-- One or two sentences. Link the issue: Closes #123 -->

## Type
- [ ] Feature  - [ ] Bug fix  - [ ] Refactor  - [ ] Docs  - [ ] Database migration  - [ ] CI / infra

## How was it tested?
<!-- Paste commands + results. "Not tested" is an allowed, honest answer. -->
- [ ] `npm run api:test`
- [ ] `npm run web:test`
- [ ] `npm run py:test`
- [ ] `npm run e2e` (UI flows)
- [ ] Manual check in the browser (describe)

## Checklist (author)
- [ ] Lint + typecheck pass locally
- [ ] New/changed endpoints are in `docs/api/openapi.yaml` and `npm run docs:postman` was run
- [ ] Permissions: every new endpoint checks a permission AND record visibility (invisible → 404)
- [ ] Tenant isolation: every query filters by `organization_id`
- [ ] No secrets, real personal data or customer data in code, tests, fixtures or screenshots
- [ ] User-facing errors are friendly; internal details are logged, not returned
- [ ] Database change? → follow `docs/git/migration-review.md` and fill the section below

## Database migration (only if this PR adds one)
- Migration folder:
- Backward compatible with the currently running code? yes / no (explain)
- Locks / long-running statements on big tables?
- Rollback plan:

## Screenshots (UI changes)
