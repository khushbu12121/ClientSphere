import { Router } from "express";
import { sql, type Expression, type SqlBool } from "kysely";
import { z } from "zod";
import { assertPermission, type AuthUser } from "../access/context.js";
import { companyVisibility, contactVisibility, leadVisibility, opportunityVisibility } from "../access/policy.js";
import { emitEvent } from "../automation/events.js";
import type { Database, DbOrTx } from "../db/index.js";
import { audit, diff } from "../lib/audit.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { pageMeta, paginationQuery, parse, uuidParam } from "../lib/http.js";
import { fields } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";

const TYPES = ["CALL", "MEETING", "EMAIL", "NOTE", "FOLLOW_UP"] as const;
const PARENTS = ["leadId", "contactId", "companyId", "opportunityId"] as const;

/** An activity is visible if you own it or can see at least one record it is attached to. */
export function activityVisibility(u: AuthUser, alias = "activities"): Expression<SqlBool> {
  if (u.role === "ADMIN") return sql<SqlBool>`true`;
  const a = sql.raw(alias);
  return sql<SqlBool>`(${a}.owner_id = ${u.id}::uuid
    OR EXISTS (SELECT 1 FROM leads WHERE leads.id = ${a}.lead_id AND leads.deleted_at IS NULL AND ${leadVisibility(u, "leads")})
    OR EXISTS (SELECT 1 FROM contacts WHERE contacts.id = ${a}.contact_id AND contacts.deleted_at IS NULL AND ${contactVisibility(u, "contacts")})
    OR EXISTS (SELECT 1 FROM companies WHERE companies.id = ${a}.company_id AND companies.deleted_at IS NULL AND ${companyVisibility(u, "companies")})
    OR EXISTS (SELECT 1 FROM opportunities WHERE opportunities.id = ${a}.opportunity_id AND opportunities.deleted_at IS NULL AND ${opportunityVisibility(u, "opportunities")}))`;
}

/** Every parent id given must exist in the caller's org AND be visible to the caller. */
async function assertParentsVisible(db: DbOrTx, u: AuthUser, p: Partial<Record<(typeof PARENTS)[number], string | null>>) {
  const checks: [string | null | undefined, string, () => Promise<unknown>][] = [
    [p.leadId, "leadId", () => db.selectFrom("leads").select("id").where("id", "=", p.leadId!).where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(leadVisibility(u)).executeTakeFirst()],
    [p.contactId, "contactId", () => db.selectFrom("contacts").select("id").where("id", "=", p.contactId!).where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(contactVisibility(u)).executeTakeFirst()],
    [p.companyId, "companyId", () => db.selectFrom("companies").select("id").where("id", "=", p.companyId!).where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(companyVisibility(u)).executeTakeFirst()],
    [p.opportunityId, "opportunityId", () => db.selectFrom("opportunities").select("id").where("id", "=", p.opportunityId!).where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(opportunityVisibility(u)).executeTakeFirst()],
  ];
  for (const [id, field, load] of checks) {
    if (id && !(await load())) throw new AppError(400, "VALIDATION_ERROR", "Linked record not found", [{ field, message: "unknown or not visible" }]);
  }
}

const parentFields = {
  leadId: fields.uuid.nullish(),
  contactId: fields.uuid.nullish(),
  companyId: fields.uuid.nullish(),
  opportunityId: fields.uuid.nullish(),
};
const createSchema = z
  .object({
    type: z.enum(TYPES),
    subject: fields.name(200),
    body: z.string().max(10_000).nullish(),
    occurredAt: z.coerce.date().optional(),
    durationMinutes: z.number().int().min(0).max(24 * 60).nullish(),
    ...parentFields,
  })
  .refine((b) => PARENTS.some((k) => b[k]), { message: "attach the activity to at least one lead, contact, company or opportunity", path: ["leadId"] });
const updateSchema = z.object({
  subject: fields.name(200).optional(),
  body: z.string().max(10_000).nullish(),
  occurredAt: z.coerce.date().optional(),
  durationMinutes: z.number().int().min(0).max(24 * 60).nullish(),
}).strict();
const listQuery = paginationQuery.extend({
  type: z.enum(TYPES).optional(),
  leadId: z.string().uuid().optional(),
  contactId: z.string().uuid().optional(),
  companyId: z.string().uuid().optional(),
  opportunityId: z.string().uuid().optional(),
  ownerId: z.union([z.literal("me"), z.string().uuid()]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

async function loadVisibleActivity(db: DbOrTx, u: AuthUser, id: string) {
  const a = await db.selectFrom("activities").selectAll().where("id", "=", id).where("organizationId", "=", u.organizationId)
    .where(activityVisibility(u)).executeTakeFirst();
  if (!a) throw notFound("Activity");
  return a;
}

export function activitiesRouter(db: Database): Router {
  const r = Router();

  /** Also the activity timeline: GET /activities?contactId=…  (newest first). */
  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:read");
    const q = parse(listQuery, req.query, "query");
    let b = db.selectFrom("activities").where("activities.organizationId", "=", u.organizationId).where(activityVisibility(u));
    if (q.type) b = b.where("activities.type", "=", q.type);
    for (const k of PARENTS) if (q[k]) b = b.where(`activities.${k}`, "=", q[k]!);
    if (q.ownerId) b = b.where("activities.ownerId", "=", q.ownerId === "me" ? u.id : q.ownerId);
    if (q.from) b = b.where("activities.occurredAt", ">=", q.from);
    if (q.to) b = b.where("activities.occurredAt", "<=", q.to);
    const [rows, total] = await Promise.all([
      b.leftJoin("users", "users.id", "activities.ownerId").selectAll("activities").select("users.fullName as ownerName")
        .orderBy("activities.occurredAt", "desc").orderBy("activities.id").limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows, meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:read");
    res.json({ data: await loadVisibleActivity(db, u, parse(uuidParam, req.params.id, "id")) });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:write");
    const body = parse(createSchema, req.body);
    const activity = await db.transaction().execute(async (tx) => {
      await assertParentsVisible(tx, u, body);
      const a = await tx.insertInto("activities").values({
        organizationId: u.organizationId, ownerId: u.id, type: body.type, subject: body.subject, body: body.body ?? null,
        occurredAt: body.occurredAt ?? new Date(), durationMinutes: body.durationMinutes ?? null,
        leadId: body.leadId ?? null, contactId: body.contactId ?? null, companyId: body.companyId ?? null, opportunityId: body.opportunityId ?? null,
      }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "CREATE", entityType: "ACTIVITY", entityId: a.id });
      await emitEvent(tx, { organizationId: u.organizationId, trigger: "ACTIVITY_CREATED", entityType: "ACTIVITY", entityId: a.id, payload: { type: a.type } });
      return a;
    });
    res.status(201).location(`/api/v1/activities/${activity.id}`).json({ data: activity });
  });

  r.patch("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:write");
    const id = parse(uuidParam, req.params.id, "id");
    const changes = parse(updateSchema, req.body);
    const updated = await db.transaction().execute(async (tx) => {
      const before = await loadVisibleActivity(tx, u, id);
      if (before.ownerId !== u.id && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only the author or a manager can edit an activity");
      const after = await tx.updateTable("activities").set(changes).where("id", "=", id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "UPDATE", entityType: "ACTIVITY", entityId: id, changes: diff(before, changes) });
      return after;
    });
    res.json({ data: updated });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "activity:write");
    const id = parse(uuidParam, req.params.id, "id");
    await db.transaction().execute(async (tx) => {
      const a = await loadVisibleActivity(tx, u, id);
      if (a.ownerId !== u.id && u.role !== "ADMIN") throw forbidden("Only the author or an admin can delete an activity");
      await tx.deleteFrom("activities").where("id", "=", id).execute();
      await audit(tx, req, { action: "DELETE", entityType: "ACTIVITY", entityId: id, changes: { subject: a.subject, type: a.type } });
    });
    res.status(204).end();
  });

  return r;
}
