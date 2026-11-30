/**
 * PUBLIC (no JWT) endpoints, authenticated by HMAC signature instead (Assessment 08):
 *   POST /api/v1/webhooks/:orgSlug/:provider      inbound provider events (telephony mock)
 *   POST /api/v1/public/lead-capture/:orgSlug      website form submissions
 *
 * Delivery semantics: providers retry until they get a 2xx. So:
 *  - signature invalid -> 401, nothing stored (an attacker cannot "claim" event ids)
 *  - same event id again -> 200 { duplicate: true }, processed only once (unique index)
 *  - processing error -> whole transaction rolls back -> 500 -> provider retries safely
 */
import { Router, type Request } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { emitEvent } from "../automation/events.js";
import type { Config } from "../config.js";
import type { Database, Tx } from "../db/index.js";
import { AppError, notFound } from "../lib/errors.js";
import { fields, normalizeEmail, normalizePhone } from "../lib/normalize.js";
import { assertConnected, logIntegration } from "../integrations/providers.js";
import { orgWebhookSecret, SIGNATURE_HEADER, verify } from "../integrations/signature.js";

const PROVIDERS = ["telephony-mock"] as const;

const envelope = z.object({
  id: z.string().min(1).max(120),
  type: z.string().min(1).max(80),
  data: z.record(z.string(), z.unknown()).default({}),
});
const callCompleted = z.object({
  callId: z.string().min(1).max(120),
  direction: z.enum(["inbound", "outbound"]),
  from: z.string().min(3).max(40),
  to: z.string().min(3).max(40),
  durationSeconds: z.number().int().min(0).max(24 * 3600),
  startedAt: z.coerce.date().optional(),
  notes: z.string().max(2000).optional(),
});
const leadCaptureBody = z.object({
  submissionId: z.string().min(8).max(120),
  firstName: fields.name(),
  lastName: fields.name(),
  email: fields.email,
  phone: z.string().trim().max(40).optional(),
  company: fields.optionalText(200),
  jobTitle: fields.optionalText(120),
  marketingConsent: z.boolean(),
  page: z.string().max(300).optional(),
}).refine((b) => b.email || b.phone, { message: "either email or phone is required", path: ["email"] });

async function resolveOrg(db: Database, slug: string) {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw notFound("Organization");
  const org = await db.selectFrom("organizations").select(["id", "slug"]).where("slug", "=", slug).executeTakeFirst();
  if (!org) throw notFound("Organization");
  return org;
}

/** Verify the HMAC signature over the raw body with the org's derived secret. Logs failures. */
async function authenticateSignature(db: Database, config: Config, req: Request, orgId: string, kind: "WEBHOOK_INBOUND" | "LEAD_CAPTURE") {
  if (!config.WEBHOOK_SIGNING_SECRET) throw new AppError(503, "DEPENDENCY_UNAVAILABLE", "Webhooks are not configured on this server");
  const result = verify(req.header(SIGNATURE_HEADER), orgWebhookSecret(config.WEBHOOK_SIGNING_SECRET, orgId), req.rawBody ?? Buffer.alloc(0));
  if (!result.ok) {
    await logIntegration(db, { organizationId: orgId, kind, direction: "IN", operation: "verify_signature", success: false, attempt: 1, durationMs: 0, error: result.reason, requestId: req.requestId, httpStatus: 401 });
    throw new AppError(401, "UNAUTHORIZED", `Invalid webhook signature: ${result.reason}`);
  }
}

/** Store the event once. Returns null if this (provider, id) was already received. */
async function claimEvent(tx: Tx, orgId: string, provider: string, externalId: string, type: string, payload: unknown) {
  return tx.insertInto("webhookEvents").values({
    organizationId: orgId, provider, externalEventId: externalId, eventType: type, payload: JSON.stringify(payload), signatureValid: true,
  }).onConflict((oc) => oc.columns(["provider", "externalEventId"]).doNothing()).returning("id").executeTakeFirst();
}

export function publicRouter(db: Database, config: Config): Router {
  const r = Router();
  const limiter = rateLimit({
    windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false,
    handler: () => { throw new AppError(429, "RATE_LIMITED", "Too many requests", { retryAfterSeconds: 60 }); },
  });
  r.use(limiter);

  r.post("/webhooks/:orgSlug/:provider", async (req, res) => {
    const org = await resolveOrg(db, String(req.params.orgSlug));
    const provider = String(req.params.provider);
    if (!(PROVIDERS as readonly string[]).includes(provider)) throw notFound("Webhook provider");
    await authenticateSignature(db, config, req, org.id, "WEBHOOK_INBOUND");
    await assertConnected(db, org.id, "WEBHOOK_INBOUND");
    const event = envelope.safeParse(req.body);
    if (!event.success) throw new AppError(400, "VALIDATION_ERROR", "Webhook body must be { id, type, data }");
    const started = Date.now();

    const outcome = await db.transaction().execute(async (tx) => {
      const claimed = await claimEvent(tx, org.id, provider, event.data.id, event.data.type, event.data);
      if (!claimed) return { duplicate: true as const };
      let result: Record<string, unknown> = { ignored: `unsupported event type ${event.data.type}` };
      if (event.data.type === "call.completed") result = await handleCallCompleted(tx, org.id, event.data.data);
      await tx.updateTable("webhookEvents").set({ processedAt: new Date() }).where("id", "=", claimed.id).execute();
      return { duplicate: false as const, ...result };
    });
    await logIntegration(db, { organizationId: org.id, kind: "WEBHOOK_INBOUND", direction: "IN", operation: event.data.type, success: true, attempt: 1, durationMs: Date.now() - started, requestId: req.requestId, httpStatus: 200 });
    res.status(200).json({ received: true, ...outcome });
  });

  r.post("/public/lead-capture/:orgSlug", async (req, res) => {
    const org = await resolveOrg(db, String(req.params.orgSlug));
    await authenticateSignature(db, config, req, org.id, "LEAD_CAPTURE");
    await assertConnected(db, org.id, "LEAD_CAPTURE");
    const parsed = leadCaptureBody.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid form submission", parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
    }
    const b = parsed.data;
    const phoneNormalized = normalizePhone(b.phone);
    if (b.phone && !phoneNormalized) throw new AppError(400, "VALIDATION_ERROR", "Invalid form submission", [{ field: "phone", message: "must be in international format" }]);
    if (!b.email && !phoneNormalized) throw new AppError(400, "VALIDATION_ERROR", "Invalid form submission", [{ field: "email", message: "either email or phone is required" }]);
    const emailNormalized = normalizeEmail(b.email);

    await db.transaction().execute(async (tx) => {
      const claimed = await claimEvent(tx, org.id, "lead-capture", b.submissionId, "form.submitted", { ...b, email: b.email ? "[stored on lead]" : null });
      if (!claimed) return; // same submission retried by the form backend
      const existing = emailNormalized
        ? await tx.selectFrom("leads").select(["id", "ownerId"]).where("organizationId", "=", org.id).where("emailNormalized", "=", emailNormalized).where("deletedAt", "is", null).executeTakeFirst()
        : undefined;
      let leadId: string;
      if (existing) {
        leadId = existing.id;
        if (existing.ownerId) {
          await tx.insertInto("activities").values({
            organizationId: org.id, ownerId: existing.ownerId, type: "NOTE", subject: "Submitted the website form again", body: b.page ? `Page: ${b.page}` : null, leadId,
          }).execute();
        }
      } else {
        leadId = (await tx.insertInto("leads").values({
          organizationId: org.id, ownerId: null, firstName: b.firstName, lastName: b.lastName,
          email: b.email ?? null, emailNormalized, phone: b.phone ?? null, phoneNormalized,
          companyName: b.company ?? null, jobTitle: b.jobTitle ?? null, source: "lead_capture", status: "NEW",
        }).returning("id").executeTakeFirstOrThrow()).id;
        await emitEvent(tx, { organizationId: org.id, trigger: "LEAD_CREATED", entityType: "LEAD", entityId: leadId, payload: { via: "lead_capture" } });
      }
      await tx.insertInto("consents").values({ organizationId: org.id, leadId, channel: "EMAIL", granted: b.marketingConsent, source: "lead_capture_form" }).execute();
      await tx.updateTable("webhookEvents").set({ processedAt: new Date() }).where("id", "=", claimed.id).execute();
    });
    await logIntegration(db, { organizationId: org.id, kind: "LEAD_CAPTURE", direction: "IN", operation: "form.submitted", success: true, attempt: 1, durationMs: 0, requestId: req.requestId, httpStatus: 202 });
    // Always the same answer: a public endpoint must not reveal whether an email is already in the CRM.
    res.status(202).json({ accepted: true });
  });

  return r;
}

/** call.completed -> CALL activity on the contact (preferred) or lead with that phone number. */
async function handleCallCompleted(tx: Tx, orgId: string, data: unknown): Promise<Record<string, unknown>> {
  const call = callCompleted.safeParse(data);
  if (!call.success) throw new AppError(400, "VALIDATION_ERROR", "call.completed data is invalid", call.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
  const c = call.data;
  const customer = normalizePhone(c.direction === "outbound" ? c.to : c.from);
  if (!customer) return { matched: false, reason: "customer phone number is not in international format" };

  const contact = await tx.selectFrom("contacts").select(["id", "ownerId"]).where("organizationId", "=", orgId).where("phoneNormalized", "=", customer).where("deletedAt", "is", null).executeTakeFirst();
  const lead = contact ? undefined : await tx.selectFrom("leads").select(["id", "ownerId"]).where("organizationId", "=", orgId).where("phoneNormalized", "=", customer).where("deletedAt", "is", null).executeTakeFirst();
  const target = contact ?? lead;
  if (!target || !target.ownerId) return { matched: false, reason: target ? "record has no owner" : "no contact or lead with this phone number" };

  const act = await tx.insertInto("activities").values({
    organizationId: orgId, ownerId: target.ownerId, type: "CALL",
    subject: `${c.direction === "inbound" ? "Inbound" : "Outbound"} call (${Math.round(c.durationSeconds / 60)} min)`,
    body: c.notes ?? null, occurredAt: c.startedAt ?? new Date(), durationMinutes: Math.round(c.durationSeconds / 60),
    contactId: contact?.id ?? null, leadId: lead?.id ?? null, externalRef: c.callId,
  }).returning("id").executeTakeFirstOrThrow();
  await emitEvent(tx, { organizationId: orgId, trigger: "ACTIVITY_CREATED", entityType: "ACTIVITY", entityId: act.id, payload: { type: "CALL", via: "telephony-mock" } });
  return { matched: true, activityId: act.id, recordType: contact ? "CONTACT" : "LEAD", recordId: target.id };
}
