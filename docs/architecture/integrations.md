# Integrations (Assessment 08) — all SANDBOX or MOCK

Nothing leaves the machine. No paid APIs are required.

| Integration | Label in the app | What really happens |
|---|---|---|
| Email | Email (sandbox) | message stored in `sandbox_messages`, EMAIL activity logged; never delivered |
| Calendar | Calendar (sandbox) | event stored, MEETING activity logged; no invites sent |
| Telephony | Telephony (mock) | "dial" returns a fake call id; the mock provider later sends a signed `call.completed` webhook |
| Inbound webhooks | HMAC-signed | real verification code; events stored once in `webhook_events` |
| Lead capture | HMAC-signed form posts | creates unassigned leads + consent; routing workflow assigns them |

## Reliability features (real code, tested)

| Requirement | Implementation | Test |
|---|---|---|
| Signature verification | HMAC-SHA256 over `"<t>.<raw body>"`, constant-time compare | `integrations.test.ts` › signature verification |
| Replay protection | timestamp must be within ±300 s | › rejects bad signatures |
| Tenant isolation | per-org secret = HMAC(master, org id) | › another tenant's secret |
| Idempotency (inbound) | `webhook_events (provider, external_event_id)` UNIQUE; duplicates → 200 `{duplicate:true}` | › duplicate delivery (parallel) |
| Retry-safe processing | processing runs in the same transaction as the event insert; failure → rollback → 5xx → provider retries | › invalid payload is NOT marked processed |
| Idempotency (outbound) | `Idempotency-Key` header → `sandbox_messages.idempotency_key` UNIQUE | › Idempotency-Key |
| Timeouts | every provider call raced against a timeout (5 s) | › times out a hanging provider |
| Retries | transient errors only (`ProviderTransientError`), backoff 200/400 ms; permanent errors fail fast | › retries transient… / does not retry permanent… |
| Error handling | provider failure → `503 DEPENDENCY_UNAVAILABLE`, nothing half-stored; `lastError` shown on status | › permanent errors |
| Integration logs | one `integration_logs` row per attempt (operation, success, duration, error, request id) | › each attempt is logged |
| Integration status | `GET /integrations`; admins connect/disconnect; disconnected integrations refuse work | › disconnected |
| Consent | latest consent per channel; email/phone actions refuse opted-out records; lead capture records form consent | › consent records, opted out |

## Try it locally

```powershell
# 1. As admin, get your org's webhook secret
$login = Invoke-RestMethod -Method Post -Uri http://localhost:4100/api/v1/auth/login -ContentType "application/json" -Body '{"email":"admin@clientsphere.local","password":"Demo@12345"}'
$h = @{ Authorization = "Bearer $($login.accessToken)" }
$secret = (Invoke-RestMethod -Uri http://localhost:4100/api/v1/integrations/webhook-secret -Headers $h).data.secret

# 2. Pretend to be the telephony provider (Priya's number) — run twice with the same EVENT_ID to see dedup
cd apps/api
$env:WEBHOOK_SECRET = $secret; $env:EVENT_ID = "evt_demo_1"
node scripts/mock-telephony.mjs "+91 98765 43210" 6
node scripts/mock-telephony.mjs "+91 98765 43210" 6   # -> {"duplicate":true}
```

`WEBHOOK_SIGNING_SECRET` must be set in `.env` (any random 64-hex string) for webhooks to be enabled.
