/**
 * Authenticated integration endpoints (Assessment 08). Every provider is a SANDBOX or MOCK:
 * emails and calendar invites are recorded in `sandbox_messages`, calls are simulated.
 */
import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { assertPermission, type AuthUser } from "../access/context.js";
import { contactVisibility, leadVisibility, opportunityVisibility } from "../access/policy.js";
import { emitEvent } from "../automation/events.js";
import type { Config } from "../config.js";
import type { Database, DbOrTx } from "../db/index.js";
import type { Consentchannel, Integrationkind } from "../db/types.js";
import { audit } from "../lib/audit.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { pageMeta, paginationQuery, parse } from "../lib/http.js";
import { fields } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";
import { assertConnected, callProvider, type ProviderAdapters } from "../integrations/providers.js";
import { orgWebhookSecret } from "../integrations/signature.js";

const KINDS = ["EMAIL_SANDBOX", "CALENDAR_SANDBOX", "TELEPHONY_MOCK", "WEBHOOK_INBOUND", "LEAD_CAPTURE"] as const;
const LABELS: Record<Integrationkind, string> = {
  EMAIL_SANDBOX: "Email (sandbox — messages are stored, never delivered)",
  CALENDAR_SANDBOX: "Calendar (sandbox — events are stored, no invites sent)",
  TELEPHONY_MOCK: "Telephony (mock — calls are simulated)",
  WEBHOOK_INBOUND: "Inbound webhooks (HMAC-signed)",
  LEAD_CAPTURE: "Website lead capture (HMAC-signed form posts)",
};

export async function latestConsent(db: DbOrTx, subject: { leadId?: string | null; contactId?: string | null }, channel: Consentchannel) {
  let q = db.selectFrom("consents").select(["granted", "source", "recordedAt"]).where("channel", "=", channel);
  q = subject.contactId ? q.where("contactId", "=", subject.contactId) : q.where("leadId", "=", subject.leadId!);
  return q.orderBy("recordedAt", "desc").orderBy("id", "desc").executeTakeFirst();
}

/** Resolve the lead or contact a message/call is about; must be visible to the caller. */
async function loadRecipient(db: DbOrTx, u: AuthUser, ref: { leadId?: string | null; contactId?: string | null }) {
  if (ref.contactId) {
    const c = await db.selectFrom("contacts").select(["id", "email", "phone", "phoneNormalized", "ownerId", "firstName", "lastName"])
      .where("id", "=", ref.contactId).where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(contactVisibility(u)).executeTakeFirst();
    if (!c) throw notFound("Contact");
    return { kind: "contact" as const, ...c };
  }
  const l = await db.selectFrom("leads").select(["id", "email", "phone", "phoneNormalized", "ownerId", "firstName", "lastName"])
    .where("id", "=", ref.leadId!).where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(leadVisibility(u)).executeTakeFirst();
  if (!l) throw notFound("Lead");
  return { kind: "lead" as const, ...l };
}

const oneRecipient = <T extends { leadId?: string | null; contactId?: string | null }>(b: T) => Boolean(b.leadId) !== Boolean(b.contactId);

/** Optional Idempotency-Key header → the same request twice returns the first result. */
function idempotencyKey(req: Request, orgId: string, scope: string) {
  const key = req.header("idempotency-key");
  if (key && !/^[A-Za-z0-9._:-]{8,100}$/.test(key)) throw new AppError(400, "VALIDATION_ERROR", "Idempotency-Key must be 8-100 characters of A-Z a-z 0-9 . _ : -");
  return `${orgId}:${scope}:${key ?? randomUUID()}`;
}

export function integrationsRouter(db: Database, config: Config, adapters: ProviderAdapters): Router {
  const r = Router();

  // ---------------- status ----------------
  r.get("/", async (req, res) => {
    const u = currentUser(req);
    const rows = await db.selectFrom("integrationConnections").selectAll().where("organizationId", "=", u.organizationId).execute();
    const since = new Date(Date.now() - 24 * 3_600_000);
    const stats = await db.selectFrom("integrationLogs").select(["kind", "success", (eb) => eb.fn.countAll<string>().as("n")])
      .where("organizationId", "=", u.organizationId).where("createdAt", ">=", since).groupBy(["kind", "success"]).execute();
    res.json({
      data: KINDS.map((kind) => {
        const c = rows.find((x) => x.kind === kind);
        const ok = Number(stats.find((s) => s.kind === kind && s.success)?.n ?? 0);
        const failed = Number(stats.find((s) => s.kind === kind && !s.success)?.n ?? 0);
        return {
          kind, label: LABELS[kind], isSandbox: true,
          status: c?.status ?? "DISCONNECTED", lastSuccessAt: c?.lastSuccessAt ?? null, lastError: c?.lastError ?? null,
          last24h: { succeeded: ok, failed },
        };
      }),
    });
  });

  r.patch("/:kind", async (req, res) => {
    const u = currentUser(req);
    if (u.role !== "ADMIN") throw forbidden("Only administrators can connect or disconnect integrations");
    const kind = parse(z.enum(KINDS), req.params.kind, "kind");
    const { status } = parse(z.object({ status: z.enum(["CONNECTED", "DISCONNECTED"]) }), req.body);
    const row = await db.transaction().execute(async (tx) => {
      const out = await tx.insertInto("integrationConnections").values({ organizationId: u.organizationId, kind, status, isSandbox: true })
        .onConflict((oc) => oc.columns(["organizationId", "kind"]).doUpdateSet({ status, updatedAt: new Date() })).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "UPDATE", entityType: "INTEGRATION", changes: { kind, status } });
      return out;
    });
    res.json({ data: row });
  });

  r.get("/logs", async (req, res) => {
    const u = currentUser(req);
    if (u.role !== "ADMIN") throw forbidden("Only administrators can view integration logs");
    const q = parse(paginationQuery.extend({ kind: z.enum(KINDS).optional(), success: z.enum(["true", "false"]).optional() }), req.query, "query");
    let b = db.selectFrom("integrationLogs").where("organizationId", "=", u.organizationId);
    if (q.kind) b = b.where("kind", "=", q.kind);
    if (q.success) b = b.where("success", "=", q.success === "true");
    const [rows, total] = await Promise.all([
      b.selectAll().orderBy("createdAt", "desc").orderBy("id", "desc").limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows, meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  /** Admins fetch their org's webhook signing secret to configure the sender. Audited. */
  r.get("/webhook-secret", async (req, res) => {
    const u = currentUser(req);
    if (u.role !== "ADMIN") throw forbidden("Only administrators can view the webhook secret");
    if (!config.WEBHOOK_SIGNING_SECRET) throw new AppError(503, "DEPENDENCY_UNAVAILABLE", "WEBHOOK_SIGNING_SECRET is not configured on the server");
    const org = await db.selectFrom("organizations").select("slug").where("id", "=", u.organizationId).executeTakeFirstOrThrow();
    await audit(db, req, { action: "SENSITIVE_READ", entityType: "INTEGRATION", changes: { secret: "webhook" } });
    res.json({
      data: {
        secret: orgWebhookSecret(config.WEBHOOK_SIGNING_SECRET, u.organizationId),
        webhookUrl: `/api/v1/webhooks/${org.slug}/telephony-mock`,
        leadCaptureUrl: `/api/v1/public/lead-capture/${org.slug}`,
        signatureHeader: "x-cs-signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, '<t>.<raw body>')>",
      },
    });
  });

  // ---------------- email (sandbox) ----------------
  const emailBody = z.object({
    leadId: fields.uuid.optional(),
    contactId: fields.uuid.optional(),
    subject: fields.name(200),
    body: z.string().max(20_000).default(""),
    opportunityId: fields.uuid.optional(),
  }).refine(oneRecipient, { message: "give exactly one of leadId or contactId", path: ["leadId"] });

  r.post("/email/send", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:write");
    const body = parse(emailBody, req.body);
    const key = idempotencyKey(req, u.organizationId, "email");
    await assertConnected(db, u.organizationId, "EMAIL_SANDBOX");

    const existing = await db.selectFrom("sandboxMessages").selectAll().where("idempotencyKey", "=", key).executeTakeFirst();
    if (existing) {
      res.status(200).json({ data: existing, duplicate: true });
      return;
    }
    const to = await loadRecipient(db, u, body);
    if (!to.email) throw new AppError(400, "VALIDATION_ERROR", `This ${to.kind} has no email address`);
    const consent = await latestConsent(db, { leadId: to.kind === "lead" ? to.id : null, contactId: to.kind === "contact" ? to.id : null }, "EMAIL");
    if (consent && !consent.granted) throw new AppError(409, "CONFLICT", `${to.firstName} ${to.lastName} has opted out of email (${consent.source})`);
    if (body.opportunityId) {
      const ok = await db.selectFrom("opportunities").select("id").where("id", "=", body.opportunityId).where("organizationId", "=", u.organizationId).where(opportunityVisibility(u)).executeTakeFirst();
      if (!ok) throw new AppError(400, "VALIDATION_ERROR", "Opportunity not found", [{ field: "opportunityId", message: "unknown or not visible" }]);
    }

    const sent = await callProvider(db, u.organizationId, "EMAIL_SANDBOX", "send_email",
      () => adapters.email.send({ to: to.email!, subject: body.subject, body: body.body }), { requestId: req.requestId });

    const message = await db.transaction().execute(async (tx) => {
      const m = await tx.insertInto("sandboxMessages").values({
        organizationId: u.organizationId, kind: "EMAIL_SANDBOX", idempotencyKey: key, toAddress: to.email, subject: body.subject, body: body.body,
      }).returningAll().executeTakeFirstOrThrow();
      const act = await tx.insertInto("activities").values({
        organizationId: u.organizationId, ownerId: u.id, type: "EMAIL", subject: body.subject, body: body.body,
        leadId: to.kind === "lead" ? to.id : null, contactId: to.kind === "contact" ? to.id : null, opportunityId: body.opportunityId ?? null,
        externalRef: sent.providerMessageId,
      }).returning("id").executeTakeFirstOrThrow();
      await emitEvent(tx, { organizationId: u.organizationId, trigger: "ACTIVITY_CREATED", entityType: "ACTIVITY", entityId: act.id, payload: { type: "EMAIL" } });
      await audit(tx, req, { action: "CREATE", entityType: "EMAIL", entityId: m.id, changes: { to: to.email, sandbox: true } });
      return { ...m, activityId: act.id, providerMessageId: sent.providerMessageId };
    });
    res.status(201).json({ data: message, sandbox: true });
  });

  r.get("/email/outbox", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:read");
    const q = parse(paginationQuery, req.query, "query");
    const b = db.selectFrom("sandboxMessages").where("organizationId", "=", u.organizationId).where("kind", "=", "EMAIL_SANDBOX");
    const [rows, total] = await Promise.all([
      b.selectAll().orderBy("createdAt", "desc").orderBy("id").limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows, meta: pageMeta(q.page, q.pageSize, Number(total.n)), sandbox: true });
  });

  // ---------------- calendar (sandbox) ----------------
  const calendarBody = z.object({
    title: fields.name(200),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    contactIds: z.array(fields.uuid).max(20).default([]),
    leadId: fields.uuid.optional(),
    opportunityId: fields.uuid.optional(),
  }).refine((b) => b.endsAt > b.startsAt, { message: "endsAt must be after startsAt", path: ["endsAt"] })
    .refine((b) => b.endsAt.getTime() - b.startsAt.getTime() <= 12 * 3_600_000, { message: "meetings can be at most 12 hours", path: ["endsAt"] })
    .refine((b) => b.contactIds.length || b.leadId || b.opportunityId, { message: "link the meeting to a contact, lead or opportunity", path: ["contactIds"] });

  r.post("/calendar/events", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:write");
    const body = parse(calendarBody, req.body);
    const key = idempotencyKey(req, u.organizationId, "calendar");
    await assertConnected(db, u.organizationId, "CALENDAR_SANDBOX");
    const existing = await db.selectFrom("sandboxMessages").selectAll().where("idempotencyKey", "=", key).executeTakeFirst();
    if (existing) {
      res.status(200).json({ data: existing, duplicate: true });
      return;
    }
    const attendees: string[] = [];
    for (const contactId of body.contactIds) {
      const c = await loadRecipient(db, u, { contactId });
      if (c.email) attendees.push(c.email);
    }
    if (body.leadId) {
      const l = await loadRecipient(db, u, { leadId: body.leadId });
      if (l.email) attendees.push(l.email);
    }
    if (body.opportunityId) {
      const ok = await db.selectFrom("opportunities").select("id").where("id", "=", body.opportunityId).where("organizationId", "=", u.organizationId).where(opportunityVisibility(u)).executeTakeFirst();
      if (!ok) throw new AppError(400, "VALIDATION_ERROR", "Opportunity not found", [{ field: "opportunityId", message: "unknown or not visible" }]);
    }
    const created = await callProvider(db, u.organizationId, "CALENDAR_SANDBOX", "create_event",
      () => adapters.calendar.createEvent({ title: body.title, startsAt: body.startsAt, endsAt: body.endsAt, attendees }), { requestId: req.requestId });

    const result = await db.transaction().execute(async (tx) => {
      const m = await tx.insertInto("sandboxMessages").values({
        organizationId: u.organizationId, kind: "CALENDAR_SANDBOX", idempotencyKey: key, toAddress: attendees.join(", ").slice(0, 254) || null,
        subject: body.title, startsAt: body.startsAt, endsAt: body.endsAt,
      }).returningAll().executeTakeFirstOrThrow();
      const act = await tx.insertInto("activities").values({
        organizationId: u.organizationId, ownerId: u.id, type: "MEETING", subject: body.title, occurredAt: body.startsAt,
        durationMinutes: Math.round((body.endsAt.getTime() - body.startsAt.getTime()) / 60_000),
        contactId: body.contactIds[0] ?? null, leadId: body.leadId ?? null, opportunityId: body.opportunityId ?? null, externalRef: created.providerEventId,
      }).returning("id").executeTakeFirstOrThrow();
      await emitEvent(tx, { organizationId: u.organizationId, trigger: "ACTIVITY_CREATED", entityType: "ACTIVITY", entityId: act.id, payload: { type: "MEETING" } });
      return { ...m, attendees, activityId: act.id, providerEventId: created.providerEventId };
    });
    res.status(201).json({ data: result, sandbox: true });
  });

  // ---------------- telephony (mock) ----------------
  r.post("/telephony/calls", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:write");
    const body = parse(z.object({ leadId: fields.uuid.optional(), contactId: fields.uuid.optional() }).refine(oneRecipient, { message: "give exactly one of leadId or contactId", path: ["leadId"] }), req.body);
    await assertConnected(db, u.organizationId, "TELEPHONY_MOCK");
    const to = await loadRecipient(db, u, body);
    if (!to.phoneNormalized) throw new AppError(400, "VALIDATION_ERROR", `This ${to.kind} has no valid phone number`);
    const consent = await latestConsent(db, { leadId: to.kind === "lead" ? to.id : null, contactId: to.kind === "contact" ? to.id : null }, "PHONE");
    if (consent && !consent.granted) throw new AppError(409, "CONFLICT", `${to.firstName} ${to.lastName} has opted out of phone calls`);
    const call = await callProvider(db, u.organizationId, "TELEPHONY_MOCK", "dial", () => adapters.telephony.dial({ to: to.phoneNormalized!, from: "+10000000000" }), { requestId: req.requestId });
    res.status(202).json({
      data: { ...call, to: to.phoneNormalized, mock: true },
      message: "Mock call started. When it ends, the (mock) telephony provider sends a signed call.completed webhook, which logs the call on the record.",
    });
  });

  // ---------------- consent ----------------
  const consentBody = z.object({
    leadId: fields.uuid.optional(), contactId: fields.uuid.optional(),
    channel: z.enum(["EMAIL", "PHONE", "SMS"]), granted: z.boolean(), source: z.string().trim().min(2).max(80),
  }).refine(oneRecipient, { message: "give exactly one of leadId or contactId", path: ["leadId"] });

  r.post("/consents", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:write");
    const body = parse(consentBody, req.body);
    const subject = await loadRecipient(db, u, body);
    const row = await db.transaction().execute(async (tx) => {
      const c = await tx.insertInto("consents").values({
        organizationId: u.organizationId, leadId: subject.kind === "lead" ? subject.id : null, contactId: subject.kind === "contact" ? subject.id : null,
        channel: body.channel, granted: body.granted, source: body.source,
      }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "CREATE", entityType: "CONSENT", entityId: c.id, changes: { channel: body.channel, granted: body.granted } });
      return c;
    });
    res.status(201).json({ data: row });
  });

  r.get("/consents", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:read");
    const q = parse(z.object({ leadId: fields.uuid.optional(), contactId: fields.uuid.optional() }).refine(oneRecipient, { message: "give exactly one of leadId or contactId", path: ["leadId"] }), req.query, "query");
    const subject = await loadRecipient(db, u, q);
    const history = await db.selectFrom("consents").selectAll()
      .where(subject.kind === "lead" ? "leadId" : "contactId", "=", subject.id).orderBy("recordedAt", "desc").orderBy("id", "desc").execute();
    const current = Object.fromEntries((["EMAIL", "PHONE", "SMS"] as const).map((ch) => {
      const latest = history.find((h) => h.channel === ch);
      return [ch, latest ? latest.granted : null];
    }));
    res.json({ data: { current, history } });
  });

  return r;
}
