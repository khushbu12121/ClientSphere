# ClientSphere API v1 — endpoint reference

Base URL (local): `http://localhost:4100/api/v1`. The full OpenAPI/Swagger spec and Postman
collection (Assessment 13) are generated in a later session from this contract.

## Conventions

| Topic | Rule |
|---|---|
| Auth | `Authorization: Bearer <accessToken>` on every route except `/auth/login`, `/auth/refresh`, `/auth/logout`, `/health`, `/ready`, `/metrics` |
| Access token | JWT HS256, 15 min, issuer `clientsphere-api`, audience `clientsphere` |
| Refresh token | httpOnly cookie `cs_refresh`, `SameSite=Strict`, path `/api/v1/auth`, rotated on every use |
| CSRF | `/auth/refresh` and `/auth/logout` require header `x-requested-with: ClientSphere` |
| Request id | Send `x-request-id` (8–64 chars of `A-Za-z0-9._-`) or one is generated; echoed in the response header and in every error body |
| Pagination | `?page=1&pageSize=25` (max 100) → `{ data: [...], meta: { page, pageSize, total, totalPages } }` |
| Sorting | `?sort=<field>:asc\|desc` — only the fields listed per endpoint (others → 400) |
| Search | `?q=` — case-insensitive, parameterized, `%` and `_` are literal |
| Updates | `PATCH` bodies must include the record's current `version` (optimistic locking). Stale version → `409 VERSION_CONFLICT` |
| Deletes | Soft delete (`deletedAt`), `204 No Content` |
| Invisible records | `404` (not `403`), so ids from other teams/orgs are not confirmed to exist |
| Rate limits | 300 req/min per IP on `/api/v1`; 20 per 15 min on auth endpoints → `429` + `Retry-After` |

## Error format

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid request body", "requestId": "4f1c…",
             "details": [{ "field": "email", "message": "must be a valid email" }] } }
```

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | bad body/query/params, DB CHECK rule broken |
| 400 | `INVALID_TRANSITION` | stage not in pipeline, same stage, new deal in closed stage |
| 401 | `UNAUTHORIZED` / `INVALID_CREDENTIALS` / `TOKEN_REUSED` | no/invalid token, wrong login, replayed refresh token |
| 403 | `FORBIDDEN` / `FIELD_RESTRICTED` | missing permission, can view but not edit, writing a restricted field |
| 404 | `NOT_FOUND` | unknown or not visible |
| 409 | `DUPLICATE` | same email/domain/link exists (`details.duplicateOf` gives the existing id) |
| 409 | `VERSION_CONFLICT` | someone else saved first |
| 409 | `INVALID_TRANSITION` / `CONFLICT` | converted lead edited, company with open deals deleted |
| 423 | `ACCOUNT_LOCKED` | 5 failed logins → locked 15 min |
| 429 | `RATE_LIMITED` | too many requests |
| 503 | `DEPENDENCY_UNAVAILABLE` | database down |
| 500 | `INTERNAL_ERROR` | anything unexpected — message is generic, details only in server logs |

## Endpoints

### Auth
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` | `{email, password}` → `{accessToken, tokenType, expiresIn, user}` + cookie |
| POST | `/auth/refresh` | cookie → new access token + rotated cookie |
| POST | `/auth/logout` | revokes this session (idempotent) |
| POST | `/auth/logout-all` | revokes every session of the user |
| GET | `/auth/me` | user, teams, managed teams, permissions |
| POST | `/auth/change-password` | `{currentPassword, newPassword}` — policy enforced, other sessions revoked |

### Leads — permissions `lead:read|write|delete|assign`
| Method | Path | Notes |
|---|---|---|
| GET | `/leads` | filters `status` (comma list), `source`, `ownerId` (`me`/`unassigned`/uuid), `minScore`, `createdFrom`, `createdTo`, `q`; sort `createdAt, updatedAt, score, lastName, status` |
| POST | `/leads` | email **or** phone required; phone in international format; duplicate email → 409 |
| GET | `/leads/:id` | |
| PATCH | `/leads/:id` | partial + `version`; converted leads are read-only |
| DELETE | `/leads/:id` | soft delete |
| POST | `/leads/:id/assign` | `{ownerId, version}` — owner must be an active sales user in the same org |
| POST | `/leads/:id/convert` | `{companyId?, createOpportunity?: {name, amount, expectedCloseDate?}}` — one transaction; reuses a contact with the same email |

### Contacts — `contact:read|write|delete`
| Method | Path | Notes |
|---|---|---|
| GET | `/contacts` | filters `companyId`, `ownerId`, `q`; sort `lastName, firstName, createdAt, updatedAt` |
| POST | `/contacts` | optional `companies: [{companyId, isPrimary, jobTitle}]` (max one primary) |
| GET | `/contacts/:id` | includes companies, opportunities, recent activities; **writes a SENSITIVE_READ audit row** |
| PATCH / DELETE | `/contacts/:id` | |
| POST | `/contacts/:id/companies` | link `{companyId, isPrimary, jobTitle, startedAt, endedAt}`; `isPrimary` moves the primary flag |
| DELETE | `/contacts/:id/companies/:companyId` | unlink |

### Companies — `company:read|write|delete`
| Method | Path | Notes |
|---|---|---|
| GET | `/companies` | filters `industry`, `ownerId`, `q` (name/domain); sort `name, createdAt, updatedAt, employeeCount, annualRevenue` |
| POST | `/companies` | domain normalized (`https://www.X.com/a` → `x.com`); duplicate domain → 409 |
| GET | `/companies/:id` | includes contacts and opportunities |
| PATCH | `/companies/:id` | |
| DELETE | `/companies/:id` | 409 while it has open opportunities |

### Opportunities & pipelines — `opportunity:read|write|delete|reopen`
| Method | Path | Notes |
|---|---|---|
| GET | `/opportunities` | filters `pipelineId, stageId, ownerId, companyId, status (open/won/lost), closingFrom, closingTo, minAmount, q`; sort `createdAt, updatedAt, amount, expectedCloseDate, name, probability` |
| POST | `/opportunities` | starts in the first open stage unless `stageId` (open) given |
| GET | `/opportunities/:id` | includes stage, company, collaborators, contacts, stage history |
| PATCH | `/opportunities/:id` | reassigning requires manager/admin |
| PATCH | `/opportunities/:id/stage` | `{stageId, version, lostReason?}` — same pipeline only; lost needs a reason; won/lost sets `closedAt` and probability 100/0; reopening needs `opportunity:reopen` |
| DELETE | `/opportunities/:id` | |
| POST / DELETE | `/opportunities/:id/collaborators[/:userId]` | owner or manager; sales users only; splits ≤ 100% (DB trigger) |
| POST | `/opportunities/:id/contacts` | |
| GET | `/pipelines` | pipelines with ordered stages |
| GET | `/pipelines/:id/board` | Kanban columns: `count`, `totalAmount`, up to `perStage` cards (default 50) |

### Activities — `activity:read|write`
| Method | Path | Notes |
|---|---|---|
| GET | `/activities` | **timeline**: filter by `leadId`, `contactId`, `companyId`, `opportunityId`, `type`, `ownerId`, `from`, `to`; newest first |
| POST | `/activities` | `{type: CALL\|MEETING\|EMAIL\|NOTE\|FOLLOW_UP, subject, body?, occurredAt?, durationMinutes?, leadId?/contactId?/companyId?/opportunityId?}` — at least one link, all links must be visible |
| GET / PATCH / DELETE | `/activities/:id` | edit: author or manager; delete: author or admin |

### Tasks — `task:read|write`
| Method | Path | Notes |
|---|---|---|
| GET | `/tasks` | filters `status` (comma list), `priority`, `assigneeId` (`me`/uuid), `overdue=true`, `dueBefore`, `leadId`, `opportunityId`; each row has `isOverdue` |
| POST | `/tasks` | reps assign to themselves, managers to their team, admins to anyone; `remindAt` ≤ `dueAt` |
| GET | `/tasks/reminders/due` | my tasks whose reminder time has passed |
| GET / PATCH / DELETE | `/tasks/:id` | `status: DONE` sets `completedAt`; reopening clears it |

### Imports — `lead:import`
| Method | Path | Notes |
|---|---|---|
| POST | `/imports` | `{fileName (.csv), csvText (≤ 5 MB), columnMapping: {"CSV header": "first_name"…}, defaultCountry}` → analyzed preview (201). **Same content again → 200 `reused: true`** with the existing job |
| GET | `/imports` | history (own; admins see all) |
| GET | `/imports/:id` | summary counts and status |
| GET | `/imports/:id/rows?status=VALID\|INVALID\|DUPLICATE\|IMPORTED\|SKIPPED` | preview / results with errors and duplicate candidates |
| POST | `/imports/:id/commit` | one transaction; idempotent (`alreadyCommitted: true` on repeat); returns `imported`, `skippedAsDuplicate` |
| GET | `/imports/:id/errors.csv` | invalid / duplicate / skipped rows with reasons (formula-safe CSV) |

Mappable fields: `first_name, last_name, email, phone, company_name, job_title, source, website, employee_count, country`.
If the Python service is down or slow (15 s timeout, 2 retries) → `503 DEPENDENCY_UNAVAILABLE`, nothing stored.

### Automation — `workflow:read|write`
| Method | Path | Notes |
|---|---|---|
| GET | `/workflows` | with `executionCounts` per status |
| POST | `/workflows` | `{name, trigger, conditions[], actions[], isActive, maxExecutionsPerRecord}` — see `docs/architecture/automation.md` |
| GET / PATCH | `/workflows/:id` | |
| DELETE | `/workflows/:id` | deactivates if it has history, otherwise deletes |
| GET | `/automation/executions` | filters `status`, `workflowId`, `entityId` (failure log: `?status=DEAD`) |
| GET | `/automation/executions/:id` | with trigger, causation depth, results / last error |
| POST | `/automation/executions/:id/retry` | FAILED or DEAD → PENDING (202) |

### Dashboard & analytics
| Method | Path | Notes |
|---|---|---|
| GET | `/dashboard` | `?periodStart&periodEnd` (default ±90 days). Sections by role: `leads`, `pipeline`, `forecast`, `recentActivities`, `tasksDue` (null when your role has no access). Forecast comes from the Python service; if it is down → `{available:false, reason}` (never invented numbers) |
| GET | `/analytics/sales` | `analytics:read`. Win/loss, velocity, stage conversion, forecast, lead priority, assumptions — over records visible to you. 503 if the Python service is down |

### Integrations (all sandbox / mock) — see `docs/architecture/integrations.md`
| Method | Path | Notes |
|---|---|---|
| GET | `/integrations` | status per integration (`CONNECTED`/`DISCONNECTED`, last success, last error, last-24 h counts) |
| PATCH | `/integrations/:kind` | admin: `{status}` |
| GET | `/integrations/logs` | admin: per-attempt log (`?kind&success`) |
| GET | `/integrations/webhook-secret` | admin: this org's signing secret + URLs (audited) |
| POST | `/integrations/email/send` | `{leadId\|contactId, subject, body, opportunityId?}`; consent checked; optional `Idempotency-Key` header; creates EMAIL activity |
| GET | `/integrations/email/outbox` | sandbox outbox |
| POST | `/integrations/calendar/events` | `{title, startsAt, endsAt, contactIds[], leadId?, opportunityId?}`; creates MEETING activity |
| POST | `/integrations/telephony/calls` | mock dial `{leadId\|contactId}` → 202 `{callId, status:"ringing"}`; phone consent checked |
| POST / GET | `/integrations/consents` | record / read consent (latest wins, history kept) |

### Public, HMAC-signed (no JWT)
| Method | Path | Notes |
|---|---|---|
| POST | `/webhooks/:orgSlug/telephony-mock` | header `x-cs-signature: t=…,v1=…`; body `{id, type, data}`; `call.completed` → CALL activity on the contact/lead with that number; duplicate `id` → `200 {duplicate:true}` |
| POST | `/public/lead-capture/:orgSlug` | signed form post `{submissionId, firstName, lastName, email?, phone?, company?, jobTitle?, marketingConsent}` → always `202 {accepted:true}` |

### Custom fields, sharing, audit
| Method | Path | Notes |
|---|---|---|
| GET | `/custom-fields?entityType=` | definitions |
| POST / DELETE | `/custom-fields[/:id]` | admin; types `TEXT, NUMBER, DATE, BOOLEAN, SELECT` |
| GET / PUT | `/custom-fields/values/:entityType/:entityId` | `PUT {values:{key: value\|null}}` — typed validation; requires edit rights. Also returned as `customFields` on record detail |
| GET | `/shares?entityType&entityId` | who a record is shared with |
| POST | `/shares` | `{entityType, entityId, userId\|teamId, access: READ\|EDIT}` — owner, manager or admin; re-sharing updates access |
| DELETE | `/shares/:id` | |
| GET | `/audit-logs` | admin; filters `entityType, entityId, actorId, action, from, to`; viewing is itself audited |

### Probes (no auth)
`GET /health` (liveness) · `GET /ready` (checks the database; 503 when it is down) · `GET /metrics` (Prometheus text)
