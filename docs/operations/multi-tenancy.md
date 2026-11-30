# Multi-tenancy (organizations)

ClientSphere is a **shared database, shared schema** multi-tenant app: every business row carries
`organization_id`. The seed has two organizations (`acme`, `globex`) to prove isolation.

| Layer | How tenants are kept apart | Evidence |
|---|---|---|
| Database | Composite FKs `(child.x_id, organization_id) → parent(id, organization_id)` make cross-org links impossible; unique keys are per org (partial unique indexes) | `database/migrations/0001_init`, `database/tests/integrity.test.sql` |
| API | The org comes from the JWT, never from the request body; every query goes through `access/policy.ts` visibility SQL, which always adds `organization_id = :org` | `apps/api/src/access/` |
| API responses | Another org's record id → **404** (indistinguishable from "does not exist") | `apps/api/tests/access-control.test.ts` |
| Webhooks | URL contains the org slug; each org has its own derived HMAC secret, so a signature for org A is rejected for org B | `apps/api/tests/integrations.test.ts` |
| Background jobs | Automation events carry `organization_id`; workflows only match events of their own org | `apps/api/src/automation/engine.ts` |
| Analytics | Python service only receives rows the API already filtered for the caller | `apps/api/src/modules/analytics.ts` |

**Scaling options later** (documented, not implemented): PostgreSQL Row-Level Security as a second
safety net (`SET app.org_id` per request), or schema/database-per-tenant for very large customers.
