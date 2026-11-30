#!/usr/bin/env node
/**
 * MOCK telephony provider: sends a signed `call.completed` webhook to ClientSphere,
 * exactly as a real provider would after a call ends.
 *
 *   node scripts/mock-telephony.mjs <phone> [minutes] [inbound|outbound]
 *
 * Env: API_URL (default http://localhost:4100), ORG_SLUG (default acme),
 *      WEBHOOK_SECRET  = the org secret from GET /api/v1/integrations/webhook-secret (admin)
 * Run it twice with the same EVENT_ID to see duplicate delivery being ignored.
 */
import { createHmac, randomUUID } from "node:crypto";

const [phone, minutes = "5", direction = "outbound"] = process.argv.slice(2);
const { API_URL = "http://localhost:4100", ORG_SLUG = "acme", WEBHOOK_SECRET, EVENT_ID } = process.env;
if (!phone || !WEBHOOK_SECRET) {
  console.error("usage: WEBHOOK_SECRET=<org secret> node scripts/mock-telephony.mjs <phone> [minutes] [inbound|outbound]");
  process.exit(1);
}
const event = {
  id: EVENT_ID ?? `evt_${randomUUID()}`,
  type: "call.completed",
  data: { callId: `call_${randomUUID()}`, direction, from: direction === "outbound" ? "+10000000000" : phone, to: direction === "outbound" ? phone : "+10000000000",
          durationSeconds: Math.round(Number(minutes) * 60), notes: "Mock call from scripts/mock-telephony.mjs" },
};
const raw = JSON.stringify(event);
const t = Math.floor(Date.now() / 1000);
const v1 = createHmac("sha256", WEBHOOK_SECRET).update(`${t}.`).update(raw).digest("hex");
const res = await fetch(`${API_URL}/api/v1/webhooks/${ORG_SLUG}/telephony-mock`, {
  method: "POST", headers: { "content-type": "application/json", "x-cs-signature": `t=${t},v1=${v1}` }, body: raw,
});
console.log(res.status, await res.text());
