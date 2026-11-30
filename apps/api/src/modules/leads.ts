import { Router } from "express";
import { sql } from "kysely";
import { z } from "zod";
import { assertPermission, assertWritableFields, maskFields, type AuthUser } from "../access/context.js";
import { canEdit, leadVisibility } from "../access/policy.js";
import type { Database, DbOrTx } from "../db/index.js";
import { audit, diff } from "../lib/audit.js";
import { AppError, forbidden, notFound, versionConflict } from "../lib/errors.js";
import { likeEscape, pageMeta, paginationQuery, parse, parseSort, uuidParam } from "../lib/http.js";
import { fields, normalizeEmail, normalizePhone } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";
import { readCustomValues } from "./record-extras.js";
import { createOpportunityRecord } from "./opportunities.js";
import { emitEvent } from "../automation/events.js";

const STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED", "CONVERTED"] as const;
const EDITABLE_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED"] as const;

const sourceSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9_]{1,60}$/, "lowercase letters, digits and _ only");
const statusSchema = z.enum(EDITABLE_STATUSES);

const leadBody = z.object({
  firstName: fields.name(),
  lastName: fields.name(),
  email: fields.email,
  phone: fields.phone,
  companyName: fields.optionalText(200),
  jobTitle: fields.optionalText(120),
  source: sourceSchema,
  status: statusSchema,
  score: z.number().int().min(0).max(100).optional(),
  ownerId: fields.uuid.nullish(),
});
const createSchema = leadBody.extend({ source: sourceSchema.default("manual"), status: statusSchema.default("NEW") }).refine((b) => b.email || b.phone, { message: "either email or phone is required", path: ["email"] });
const updateSchema = leadBody.partial().extend({ version: fields.version }).strict();

const listQuery = paginationQuery.extend({
  status: z.string().optional(), // comma separated
  source: z.string().max(60).optional(),
  ownerId: z.union([z.literal("me"), z.literal("unassigned"), z.string().uuid()]).optional(),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  createdFrom: z.coerce.date().optional(),
  createdTo: z.coerce.date().optional(),
});

const SORTABLE = ["createdAt", "updatedAt", "score", "lastName", "status"] as const;

export function toLeadDto(u: AuthUser, row: Record<string, unknown>) {
  const { deletedAt: _d, emailNormalized: _e, phoneNormalized: _p, ...rest } = row;
  return maskFields(u, "LEAD", rest);
}

async function loadVisibleLead(db: DbOrTx, u: AuthUser, id: string, forUpdate = false) {
  let q = db
    .selectFrom("leads")
    .selectAll()
    .where("id", "=", id)
    .where("organizationId", "=", u.organizationId)
    .where("deletedAt", "is", null)
    .where(leadVisibility(u));
  if (forUpdate) q = q.forUpdate();
  const lead = await q.executeTakeFirst();
  if (!lead) throw notFound("Lead"); // 404 (not 403) so other orgs' ids are not confirmed to exist
  return lead;
}

/** Owner must be an active sales user in the same organization. */
async function assertAssignableOwner(db: DbOrTx, u: AuthUser, ownerId: string) {
  const owner = await db
    .selectFrom("users")
    .select(["id", "role"])
    .where("id", "=", ownerId)
    .where("organizationId", "=", u.organizationId)
    .where("isActive", "=", true)
    .executeTakeFirst();
  if (!owner) throw new AppError(400, "VALIDATION_ERROR", "Owner must be an active user in your organization", [{ field: "ownerId", message: "unknown user" }]);
  if (owner.role !== "SALES_REP" && owner.role !== "SALES_MANAGER") {
    throw new AppError(400, "VALIDATION_ERROR", "Leads can only be owned by sales users", [{ field: "ownerId", message: `role ${owner.role} cannot own leads` }]);
  }
  const team = await db.selectFrom("teamMembers").select("teamId").where("userId", "=", ownerId).orderBy("joinedAt").executeTakeFirst();
  return { ownerId, teamId: team?.teamId ?? null };
}

async function duplicateLeadId(db: DbOrTx, orgId: string, emailNormalized: string | null, exceptId?: string) {
  if (!emailNormalized) return null;
  let q = db
    .selectFrom("leads")
    .select("id")
    .where("organizationId", "=", orgId)
    .where("emailNormalized", "=", emailNormalized)
    .where("deletedAt", "is", null);
  if (exceptId) q = q.where("id", "!=", exceptId);
  return (await q.executeTakeFirst())?.id ?? null;
}

export function leadsRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:read");
    const q = parse(listQuery, req.query, "query");
    const sort = parseSort(q.sort, SORTABLE, { column: "createdAt", direction: "desc" });

    let base = db
      .selectFrom("leads")
      .where("organizationId", "=", u.organizationId)
      .where("deletedAt", "is", null)
      .where(leadVisibility(u));
    if (q.status) {
      const statuses = q.status.split(",").map((s) => s.trim().toUpperCase());
      const bad = statuses.filter((s) => !(STATUSES as readonly string[]).includes(s));
      if (bad.length) throw new AppError(400, "VALIDATION_ERROR", `Unknown status: ${bad.join(", ")}`);
      base = base.where("status", "in", statuses as (typeof STATUSES)[number][]);
    }
    if (q.source) base = base.where("source", "=", q.source.toLowerCase());
    if (q.ownerId === "me") base = base.where("ownerId", "=", u.id);
    else if (q.ownerId === "unassigned") base = base.where("ownerId", "is", null);
    else if (q.ownerId) base = base.where("ownerId", "=", q.ownerId);
    if (q.minScore !== undefined) base = base.where("score", ">=", q.minScore);
    if (q.createdFrom) base = base.where("createdAt", ">=", q.createdFrom);
    if (q.createdTo) base = base.where("createdAt", "<=", q.createdTo);
    if (q.q) {
      const like = likeEscape(q.q);
      base = base.where((eb) =>
        eb.or([
          eb(sql`first_name || ' ' || last_name`, "ilike", like),
          eb("emailNormalized", "ilike", like),
          eb("companyName", "ilike", like),
        ]),
      );
    }

    const [rows, total] = await Promise.all([
      base
        .selectAll()
        .orderBy(sort.column, sort.direction)
        .orderBy("id")
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize)
        .execute(),
      base.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows.map((l) => toLeadDto(u, l)), meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:read");
    const lead = await loadVisibleLead(db, u, parse(uuidParam, req.params.id, "id"));
    res.json({ data: { ...toLeadDto(u, lead), customFields: await readCustomValues(db, u.organizationId, "LEAD", lead.id) } });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:write");
    const body = parse(createSchema, req.body);
    assertWritableFields(u, "LEAD", Object.keys(req.body ?? {}));

    // Reps create leads for themselves; assigning to others needs lead:assign.
    let ownerId: string | null = body.ownerId === undefined ? (u.role === "SALES_REP" || u.role === "SALES_MANAGER" ? u.id : null) : body.ownerId;
    if (ownerId && ownerId !== u.id) assertPermission(u, "lead:assign");
    const owner = ownerId ? await assertAssignableOwner(db, u, ownerId) : { ownerId: null, teamId: null };
    ownerId = owner.ownerId;

    const emailNormalized = normalizeEmail(body.email);
    const existing = await duplicateLeadId(db, u.organizationId, emailNormalized);
    if (existing) throw new AppError(409, "DUPLICATE", "A lead with this email already exists", { duplicateOf: existing });

    const lead = await db.transaction().execute(async (tx) => {
      const created = await tx
        .insertInto("leads")
        .values({
          organizationId: u.organizationId,
          ownerId,
          teamId: owner.teamId,
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email ?? null,
          emailNormalized,
          phone: body.phone ?? null,
          phoneNormalized: normalizePhone(body.phone),
          companyName: body.companyName ?? null,
          jobTitle: body.jobTitle ?? null,
          source: body.source,
          status: body.status,
          score: body.score ?? 0,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await audit(tx, req, { action: "CREATE", entityType: "LEAD", entityId: created.id });
      await emitEvent(tx, { organizationId: u.organizationId, trigger: "LEAD_CREATED", entityType: "LEAD", entityId: created.id });
      return created;
    });
    res.status(201).location(`/api/v1/leads/${lead.id}`).json({ data: toLeadDto(u, lead) });
  });

  r.patch("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:write");
    const id = parse(uuidParam, req.params.id, "id");
    const body = parse(updateSchema, req.body);
    const { version, ...changes } = body;
    assertWritableFields(u, "LEAD", Object.keys(changes));

    const updated = await db.transaction().execute(async (tx) => {
      const before = await loadVisibleLead(tx, u, id);
      if (!(await canEdit(tx, u, "LEAD", before))) throw forbidden("You can view this lead but not edit it");
      if (before.status === "CONVERTED") throw new AppError(409, "INVALID_TRANSITION", "Converted leads are read-only");

      const set: Record<string, unknown> = { ...changes, updatedAt: new Date(), version: before.version + 1 };
      if (changes.ownerId !== undefined && changes.ownerId !== before.ownerId) {
        assertPermission(u, "lead:assign");
        const owner = changes.ownerId ? await assertAssignableOwner(tx, u, changes.ownerId) : { ownerId: null, teamId: null };
        set.teamId = owner.teamId;
      }
      if ("email" in changes) {
        set.emailNormalized = normalizeEmail(changes.email);
        const dup = await duplicateLeadId(tx, u.organizationId, set.emailNormalized as string | null, id);
        if (dup) throw new AppError(409, "DUPLICATE", "A lead with this email already exists", { duplicateOf: dup });
      }
      if ("phone" in changes) set.phoneNormalized = normalizePhone(changes.phone);

      const after = await tx
        .updateTable("leads")
        .set(set)
        .where("id", "=", id)
        .where("version", "=", version) // optimistic lock
        .returningAll()
        .executeTakeFirst();
      if (!after) throw versionConflict();
      await audit(tx, req, { action: "UPDATE", entityType: "LEAD", entityId: id, changes: diff(before, changes) });
      if (changes.status && changes.status !== before.status) {
        await emitEvent(tx, { organizationId: u.organizationId, trigger: "LEAD_STATUS_CHANGED", entityType: "LEAD", entityId: id,
          payload: { fromStatus: before.status, toStatus: changes.status } });
      }
      return after;
    });
    res.json({ data: toLeadDto(u, updated) });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:delete");
    const id = parse(uuidParam, req.params.id, "id");
    await db.transaction().execute(async (tx) => {
      const lead = await loadVisibleLead(tx, u, id);
      if (!(await canEdit(tx, u, "LEAD", lead))) throw forbidden();
      await tx.updateTable("leads").set({ deletedAt: new Date(), version: lead.version + 1 }).where("id", "=", id).execute();
      await audit(tx, req, { action: "DELETE", entityType: "LEAD", entityId: id });
    });
    res.status(204).end();
  });

  r.post("/:id/assign", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:assign");
    const id = parse(uuidParam, req.params.id, "id");
    const body = parse(z.object({ ownerId: fields.uuid, version: fields.version }), req.body);
    const updated = await db.transaction().execute(async (tx) => {
      const before = await loadVisibleLead(tx, u, id);
      if (before.status === "CONVERTED") throw new AppError(409, "INVALID_TRANSITION", "Converted leads cannot be reassigned");
      const owner = await assertAssignableOwner(tx, u, body.ownerId);
      const after = await tx
        .updateTable("leads")
        .set({ ownerId: owner.ownerId, teamId: owner.teamId, version: before.version + 1, updatedAt: new Date() })
        .where("id", "=", id)
        .where("version", "=", body.version)
        .returningAll()
        .executeTakeFirst();
      if (!after) throw versionConflict();
      await audit(tx, req, { action: "ASSIGN", entityType: "LEAD", entityId: id, changes: { ownerId: { from: before.ownerId, to: owner.ownerId } } });
      return after;
    });
    res.json({ data: toLeadDto(u, updated) });
  });

  // ---------------- conversion: lead -> contact + company (+ opportunity), all-or-nothing ----------------
  const convertBody = z.object({
    companyId: fields.uuid.optional(),
    createOpportunity: z
      .object({
        name: fields.name(200),
        amount: fields.money.default(0),
        expectedCloseDate: fields.date.optional(),
      })
      .optional(),
  });

  r.post("/:id/convert", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:write");
    assertPermission(u, "contact:write");
    const id = parse(uuidParam, req.params.id, "id");
    const body = parse(convertBody, req.body);
    if (body.createOpportunity) assertPermission(u, "opportunity:write");

    const result = await db.transaction().execute(async (tx) => {
      const lead = await loadVisibleLead(tx, u, id, true); // row lock: a parallel convert waits here
      if (!(await canEdit(tx, u, "LEAD", lead))) throw forbidden();
      if (lead.status === "CONVERTED") throw new AppError(409, "INVALID_TRANSITION", "Lead is already converted", { contactId: lead.convertedContactId });
      if (lead.status === "UNQUALIFIED") throw new AppError(409, "INVALID_TRANSITION", "Unqualified leads cannot be converted; requalify first");
      const ownerId = lead.ownerId ?? u.id;

      // Company: explicit id (must be in org), else match by name, else create.
      let companyId: string | null = null;
      if (body.companyId) {
        const c = await tx.selectFrom("companies").select("id").where("id", "=", body.companyId)
          .where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).executeTakeFirst();
        if (!c) throw new AppError(400, "VALIDATION_ERROR", "Company not found", [{ field: "companyId", message: "unknown company" }]);
        companyId = c.id;
      } else if (lead.companyName) {
        const match = await tx.selectFrom("companies").select("id").where("organizationId", "=", u.organizationId)
          .where("deletedAt", "is", null).where(sql`lower(name)`, "=", lead.companyName.toLowerCase()).executeTakeFirst();
        companyId = match?.id ?? (
          await tx.insertInto("companies").values({ organizationId: u.organizationId, ownerId, teamId: lead.teamId, name: lead.companyName })
            .returning("id").executeTakeFirstOrThrow()
        ).id;
      }

      // Contact: reuse an existing contact with the same email (deduplication), else create.
      let contactId = lead.emailNormalized
        ? (await tx.selectFrom("contacts").select("id").where("organizationId", "=", u.organizationId)
            .where("emailNormalized", "=", lead.emailNormalized).where("deletedAt", "is", null).executeTakeFirst())?.id
        : undefined;
      const reusedContact = Boolean(contactId);
      if (!contactId) {
        contactId = (
          await tx.insertInto("contacts").values({
            organizationId: u.organizationId, ownerId, teamId: lead.teamId,
            firstName: lead.firstName, lastName: lead.lastName,
            email: lead.email, emailNormalized: lead.emailNormalized,
            phone: lead.phone, phoneNormalized: lead.phoneNormalized, jobTitle: lead.jobTitle,
          }).returning("id").executeTakeFirstOrThrow()
        ).id;
      }

      if (companyId) {
        const hasPrimary = await tx.selectFrom("contactCompanies").select("companyId")
          .where("contactId", "=", contactId).where("isPrimary", "=", true).executeTakeFirst();
        await tx.insertInto("contactCompanies")
          .values({ contactId, companyId, organizationId: u.organizationId, jobTitle: lead.jobTitle, isPrimary: !hasPrimary })
          .onConflict((oc) => oc.columns(["contactId", "companyId"]).doNothing())
          .execute();
      }

      let opportunityId: string | null = null;
      if (body.createOpportunity) {
        const opp = await createOpportunityRecord(tx, u, req, {
          name: body.createOpportunity.name,
          amount: body.createOpportunity.amount,
          expectedCloseDate: body.createOpportunity.expectedCloseDate ?? null,
          companyId,
          ownerId,
          teamId: lead.teamId,
          sourceLeadId: lead.id,
          contactIds: [contactId],
        });
        opportunityId = opp.id;
      }

      const converted = await tx.updateTable("leads").set({
        status: "CONVERTED", convertedAt: new Date(), convertedContactId: contactId,
        convertedCompanyId: companyId, convertedOpportunityId: opportunityId,
        version: lead.version + 1, updatedAt: new Date(),
      }).where("id", "=", id).returningAll().executeTakeFirstOrThrow();

      await audit(tx, req, { action: "CONVERT", entityType: "LEAD", entityId: id, changes: { contactId, companyId, opportunityId, reusedContact } });
      return { lead: converted, contactId, companyId, opportunityId, reusedContact };
    });

    res.json({ data: { ...result, lead: toLeadDto(u, result.lead) } });
  });

  return r;
}
