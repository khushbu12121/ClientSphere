import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { dispatchEvents, runExecution } from "../src/automation/engine.js";
import { ProviderTransientError, sandboxAdapters, type ProviderAdapters } from "../src/integrations/providers.js";
import { orgWebhookSecret, sign, verify } from "../src/integrations/signature.js";
import { CONTACT, LEAD, ORG_A, ORG_B, OPP, setupTestApp, U } from "./helpers.js";

// Adapters we can make fail on demand
const behaviour = { emailFailures: 0, emailHang: false, emailPermanent: false };
let emailCalls = 0;
const adapters: ProviderAdapters = {
  ...sandboxAdapters,
  email: {
    send: async (m) => {
      emailCalls++;
      if (behaviour.emailHang) return new Promise(() => {});
      if (behaviour.emailPermanent) throw new Error("550 mailbox does not exist");
      if (behaviour.emailFailures > 0) { behaviour.emailFailures--; throw new ProviderTransientError("421 try again later"); }
      return sandboxAdapters.email.send(m);
    },
  },
};

const ctx = setupTestApp({}, { adapters });
const MASTER = ctx.config.WEBHOOK_SIGNING_SECRET!;
beforeEach(async () => {
  await ctx.reseed();
  Object.assign(behaviour, { emailFailures: 0, emailHang: false, emailPermanent: false });
  emailCalls = 0;
});
afterAll(() => ctx.close());

const now = () => Math.floor(Date.now() / 1000);
function signed(path: string, body: object, opts: { orgId?: string; t?: number; secret?: string; tamper?: boolean } = {}) {
  const raw = JSON.stringify(body);
  const secret = opts.secret ?? orgWebhookSecret(MASTER, opts.orgId ?? ORG_A);
  const header = sign(secret, opts.t ?? now(), raw);
  return ctx.http().post(path).set("content-type", "application/json").set("x-cs-signature", header).send(opts.tamper ? raw.replace("420", "999") : raw);
}
const callEvent = (id: string, over: object = {}) => ({
  id, type: "call.completed",
  data: { callId: `call_${id}`, direction: "outbound", from: "+10000000000", to: "+91 98765 43210", durationSeconds: 420, notes: "Discussed renewal", ...over },
});

describe("signature verification (unit)", () => {
  const body = Buffer.from('{"a":1}');
  it("accepts a valid signature and rejects tampering, wrong secret, replays and junk", () => {
    const h = sign("s3cret", 1_000_000, body);
    expect(verify(h, "s3cret", body, 1_000_000)).toEqual({ ok: true });
    expect(verify(h, "s3cret", Buffer.from('{"a":2}'), 1_000_000)).toMatchObject({ ok: false, reason: "signature mismatch" });
    expect(verify(h, "other", body, 1_000_000)).toMatchObject({ ok: false });
    expect(verify(h, "s3cret", body, 1_000_000 + 301)).toMatchObject({ ok: false, reason: expect.stringContaining("replay") });
    expect(verify(undefined, "s3cret", body)).toMatchObject({ ok: false, reason: "missing signature header" });
    expect(verify("garbage", "s3cret", body)).toMatchObject({ ok: false, reason: "malformed signature header" });
    expect(verify("t=1000000,v1=zz", "s3cret", body, 1_000_000)).toMatchObject({ ok: false });
  });
  it("each organization has a different derived secret", () => {
    expect(orgWebhookSecret(MASTER, ORG_A)).not.toEqual(orgWebhookSecret(MASTER, ORG_B));
  });
});

describe("telephony webhook (call.completed)", () => {
  const url = "/api/v1/webhooks/acme/telephony-mock";

  it("logs the call on the contact with that phone number and triggers automation", async () => {
    const res = await signed(url, callEvent("evt_0001"));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ received: true, duplicate: false, matched: true, recordType: "CONTACT", recordId: CONTACT.priyaRep1 });
    const act = await ctx.db.selectFrom("activities").selectAll().where("id", "=", res.body.activityId).executeTakeFirstOrThrow();
    expect(act).toMatchObject({ type: "CALL", ownerId: U.rep1.id, contactId: CONTACT.priyaRep1, durationMinutes: 7, externalRef: "call_evt_0001", subject: "Outbound call (7 min)" });
    const evt = await ctx.db.selectFrom("domainEvents").select("trigger").where("entityId", "=", act.id).executeTakeFirstOrThrow();
    expect(evt.trigger).toBe("ACTIVITY_CREATED");
  });

  it("duplicate delivery of the same event is acknowledged but processed only once", async () => {
    const [a, b] = await Promise.all([signed(url, callEvent("evt_dup")), signed(url, callEvent("evt_dup"))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.duplicate, b.body.duplicate].sort()).toEqual([false, true]);
    const calls = await ctx.db.selectFrom("activities").select("id").where("externalRef", "=", "call_evt_dup").execute();
    expect(calls).toHaveLength(1);
  });

  it("rejects bad signatures with 401 and stores nothing (event ids cannot be pre-claimed)", async () => {
    expect((await signed(url, callEvent("evt_bad"), { tamper: true })).status).toBe(401);
    expect((await signed(url, callEvent("evt_bad"), { secret: "attacker-guess" })).status).toBe(401);
    expect((await signed(url, callEvent("evt_bad"), { t: now() - 3600 })).status).toBe(401); // replay
    expect((await ctx.http().post(url).send(callEvent("evt_bad"))).status).toBe(401); // unsigned
    expect(await ctx.db.selectFrom("webhookEvents").select("id").execute()).toEqual([]);
    const logs = await ctx.db.selectFrom("integrationLogs").select(["success", "error"]).where("operation", "=", "verify_signature").execute();
    expect(logs.length).toBe(4);
    expect(logs.every((l) => !l.success)).toBe(true);
  });

  it("a sender with another tenant's secret cannot post into this tenant", async () => {
    const res = await signed(url, callEvent("evt_x"), { orgId: ORG_B });
    expect(res.status).toBe(401);
  });

  it("unknown org or provider is 404; invalid payload is 400 and is NOT marked processed (provider can resend)", async () => {
    expect((await signed("/api/v1/webhooks/nope/telephony-mock", callEvent("e1"))).status).toBe(404);
    expect((await signed("/api/v1/webhooks/acme/fax-machine", callEvent("e1"))).status).toBe(404);
    const bad = await signed(url, { id: "evt_badpayload", type: "call.completed", data: { callId: "x" } });
    expect(bad.status).toBe(400);
    expect(await ctx.db.selectFrom("webhookEvents").select("id").where("externalEventId", "=", "evt_badpayload").execute()).toEqual([]);
  });

  it("matches a lead when no contact has the number; reports unmatched numbers without failing", async () => {
    const lead = await signed(url, callEvent("evt_lead", { to: "+919812345670" })); // Arjun (lead)
    expect(lead.body).toMatchObject({ matched: true, recordType: "LEAD", recordId: LEAD.arjunRep1 });
    const none = await signed(url, callEvent("evt_none", { to: "+15550009999" }));
    expect(none.body).toMatchObject({ matched: false, reason: "no contact or lead with this phone number" });
  });

  it("unsupported event types are stored and acknowledged", async () => {
    const res = await signed(url, { id: "evt_ring", type: "call.ringing", data: {} });
    expect(res.body).toMatchObject({ received: true, ignored: "unsupported event type call.ringing" });
  });

  it("a disconnected webhook integration refuses events", async () => {
    await (await ctx.as("admin")).patch("/api/v1/integrations/WEBHOOK_INBOUND", { status: "DISCONNECTED" });
    expect((await signed(url, callEvent("evt_off"))).status).toBe(409);
  });
});

describe("website lead capture", () => {
  const url = "/api/v1/public/lead-capture/acme";
  const form = (over: object = {}) => ({ submissionId: "sub_00000001", firstName: "Web", lastName: "Form", email: "form@prospect.example", company: "Prospect Co", marketingConsent: true, ...over });

  it("creates an unassigned lead with consent; the routing workflow assigns it", async () => {
    const res = await signed(url, form());
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ accepted: true });
    const lead = await ctx.db.selectFrom("leads").select(["id", "source", "ownerId"]).where("emailNormalized", "=", "form@prospect.example").executeTakeFirstOrThrow();
    expect(lead).toMatchObject({ source: "lead_capture", ownerId: null });
    const consent = await ctx.db.selectFrom("consents").select(["granted", "source"]).where("leadId", "=", lead.id).executeTakeFirstOrThrow();
    expect(consent).toEqual({ granted: true, source: "lead_capture_form" });

    await dispatchEvents(ctx.db);
    const ex = await ctx.db.selectFrom("workflowExecutions").select("id").where("entityId", "=", lead.id).executeTakeFirstOrThrow();
    expect((await runExecution(ctx.db, ex.id)).status).toBe("SUCCEEDED");
    expect((await ctx.db.selectFrom("leads").select("ownerId").where("id", "=", lead.id).executeTakeFirstOrThrow()).ownerId).toBe(U.rep1.id);
  });

  it("the same submission retried creates one lead", async () => {
    await signed(url, form());
    await signed(url, form());
    const n = await ctx.db.selectFrom("leads").select("id").where("emailNormalized", "=", "form@prospect.example").execute();
    expect(n).toHaveLength(1);
  });

  it("an existing email gets a note (not a duplicate lead) and the same public answer", async () => {
    const res = await signed(url, form({ submissionId: "sub_00000002", email: "ARJUN@bluesky.example", page: "/pricing" }));
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ accepted: true }); // does not reveal the email is known
    const notes = await ctx.db.selectFrom("activities").select(["subject", "body"]).where("leadId", "=", LEAD.arjunRep1).where("type", "=", "NOTE").execute();
    expect(notes).toContainEqual({ subject: "Submitted the website form again", body: "Page: /pricing" });
    expect((await ctx.db.selectFrom("leads").select("id").where("emailNormalized", "=", "arjun@bluesky.example").execute())).toHaveLength(1);
  });

  it("validates the form and requires a signature", async () => {
    expect((await signed(url, form({ email: "nope", phone: undefined }))).status).toBe(400);
    expect((await signed(url, form({ email: undefined, phone: "98765" }))).status).toBe(400);
    expect((await ctx.http().post(url).send(form())).status).toBe(401);
  });
});

describe("email sandbox", () => {
  it("sends (records) an email to a contact, logs an EMAIL activity and an integration log", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/integrations/email/send", { contactId: CONTACT.priyaRep1, subject: "Proposal", body: "Attached.", opportunityId: OPP.northwindPosRep1 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ sandbox: true, data: { toAddress: "Priya.Sharma@northwind.example", subject: "Proposal", kind: "EMAIL_SANDBOX" } });
    const act = await ctx.db.selectFrom("activities").selectAll().where("id", "=", res.body.data.activityId).executeTakeFirstOrThrow();
    expect(act).toMatchObject({ type: "EMAIL", contactId: CONTACT.priyaRep1, opportunityId: OPP.northwindPosRep1, ownerId: U.rep1.id });
    const outbox = await (await ctx.as("rep1")).get("/api/v1/integrations/email/outbox");
    expect(outbox.body.data).toHaveLength(1);
    const status = (await (await ctx.as("rep1")).get("/api/v1/integrations")).body.data.find((i: { kind: string }) => i.kind === "EMAIL_SANDBOX");
    expect(status).toMatchObject({ status: "CONNECTED", isSandbox: true, last24h: { succeeded: 1, failed: 0 }, lastError: null });
    expect(status.lastSuccessAt).not.toBeNull();
  });

  it("refuses to email a contact who opted out (consent)", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/integrations/email/send", { contactId: CONTACT.danielRep1, subject: "Hi", body: "" });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain("opted out");
    expect(emailCalls).toBe(0);
  });

  it("Idempotency-Key: a retried request sends once", async () => {
    const rep1 = await ctx.as("rep1");
    const a = await rep1.post("/api/v1/integrations/email/send", { contactId: CONTACT.priyaRep1, subject: "Once", body: "" }).set("idempotency-key", "send-once-123");
    const b = await rep1.post("/api/v1/integrations/email/send", { contactId: CONTACT.priyaRep1, subject: "Once", body: "" }).set("idempotency-key", "send-once-123");
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body).toMatchObject({ duplicate: true, data: { id: a.body.data.id } });
    expect(emailCalls).toBe(1);
  });

  it("retries transient provider errors, then succeeds; each attempt is logged", async () => {
    behaviour.emailFailures = 2;
    const res = await (await ctx.as("rep1")).post("/api/v1/integrations/email/send", { contactId: CONTACT.priyaRep1, subject: "Flaky", body: "" });
    expect(res.status).toBe(201);
    expect(emailCalls).toBe(3);
    const logs = await ctx.db.selectFrom("integrationLogs").select(["attempt", "success"]).where("operation", "=", "send_email").orderBy("id").execute();
    expect(logs).toEqual([{ attempt: 1, success: false }, { attempt: 2, success: false }, { attempt: 3, success: true }]);
  });

  it("does not retry permanent errors; returns 503 and records nothing", async () => {
    behaviour.emailPermanent = true;
    const res = await (await ctx.as("rep1")).post("/api/v1/integrations/email/send", { contactId: CONTACT.priyaRep1, subject: "Bounce", body: "" });
    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain("550");
    expect(emailCalls).toBe(1);
    expect(await ctx.db.selectFrom("sandboxMessages").select("id").execute()).toEqual([]);
    const status = (await (await ctx.as("admin")).get("/api/v1/integrations")).body.data.find((i: { kind: string }) => i.kind === "EMAIL_SANDBOX");
    expect(status.lastError).toContain("550");
  });

  it("times out a hanging provider", async () => {
    behaviour.emailHang = true;
    const started = Date.now();
    const res = await (await ctx.as("rep1")).post("/api/v1/integrations/email/send", { contactId: CONTACT.priyaRep1, subject: "Slow", body: "" });
    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain("timeout");
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 25_000);

  it("cannot email records you cannot see; disconnected integration refuses", async () => {
    expect((await (await ctx.as("rep3")).post("/api/v1/integrations/email/send", { contactId: CONTACT.priyaRep1, subject: "x", body: "" })).status).toBe(404);
    await (await ctx.as("admin")).patch("/api/v1/integrations/EMAIL_SANDBOX", { status: "DISCONNECTED" });
    expect((await (await ctx.as("rep1")).post("/api/v1/integrations/email/send", { contactId: CONTACT.priyaRep1, subject: "x", body: "" })).status).toBe(409);
  });
});

describe("calendar sandbox and telephony mock", () => {
  it("creates a calendar event with attendees and a MEETING activity", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/integrations/calendar/events", {
      title: "Contract review", startsAt: "2026-12-03T10:00:00Z", endsAt: "2026-12-03T11:30:00Z", contactIds: [CONTACT.priyaRep1, CONTACT.fatimaRep1], opportunityId: OPP.northwindPosRep1,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.attendees).toEqual(["Priya.Sharma@northwind.example", "fatima.khan@consultant.example"]);
    const act = await ctx.db.selectFrom("activities").selectAll().where("id", "=", res.body.data.activityId).executeTakeFirstOrThrow();
    expect(act).toMatchObject({ type: "MEETING", durationMinutes: 90 });
  });

  it("validates times", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/integrations/calendar/events", { title: "x", startsAt: "2026-12-03T10:00:00Z", endsAt: "2026-12-03T09:00:00Z", contactIds: [CONTACT.priyaRep1] });
    expect(res.status).toBe(400);
  });

  it("mock dial needs a valid number and phone consent", async () => {
    const rep1 = await ctx.as("rep1");
    const ok = await rep1.post("/api/v1/integrations/telephony/calls", { contactId: CONTACT.priyaRep1 });
    expect(ok.status).toBe(202);
    expect(ok.body.data).toMatchObject({ status: "ringing", mock: true, to: "+919876543210" });
    expect((await rep1.post("/api/v1/integrations/telephony/calls", { contactId: CONTACT.fatimaRep1 })).status).toBe(400); // no phone
    await rep1.post("/api/v1/integrations/consents", { contactId: CONTACT.priyaRep1, channel: "PHONE", granted: false, source: "asked on call" });
    expect((await rep1.post("/api/v1/integrations/telephony/calls", { contactId: CONTACT.priyaRep1 })).status).toBe(409);
  });
});

describe("consent records", () => {
  it("latest record wins and history is kept", async () => {
    const rep1 = await ctx.as("rep1");
    await rep1.post("/api/v1/integrations/consents", { leadId: LEAD.arjunRep1, channel: "EMAIL", granted: false, source: "unsubscribed" });
    await rep1.post("/api/v1/integrations/consents", { leadId: LEAD.arjunRep1, channel: "EMAIL", granted: true, source: "re-subscribed at event" });
    const res = await rep1.get(`/api/v1/integrations/consents?leadId=${LEAD.arjunRep1}`);
    expect(res.body.data.current).toEqual({ EMAIL: true, PHONE: null, SMS: null });
    expect(res.body.data.history).toHaveLength(2);
  });
});

describe("integration admin endpoints", () => {
  it("only admins toggle integrations, view logs or read the webhook secret (audited)", async () => {
    expect((await (await ctx.as("manager")).patch("/api/v1/integrations/EMAIL_SANDBOX", { status: "DISCONNECTED" })).status).toBe(403);
    expect((await (await ctx.as("manager")).get("/api/v1/integrations/logs")).status).toBe(403);
    expect((await (await ctx.as("manager")).get("/api/v1/integrations/webhook-secret")).status).toBe(403);
    const res = await (await ctx.as("admin")).get("/api/v1/integrations/webhook-secret");
    expect(res.body.data.secret).toBe(orgWebhookSecret(MASTER, ORG_A));
    expect(res.body.data.webhookUrl).toBe("/api/v1/webhooks/acme/telephony-mock");
    const audited = await ctx.db.selectFrom("auditLogs").select("actorId").where("action", "=", "SENSITIVE_READ").where("entityType", "=", "INTEGRATION").execute();
    expect(audited).toEqual([{ actorId: U.admin.id }]);
  });
});
