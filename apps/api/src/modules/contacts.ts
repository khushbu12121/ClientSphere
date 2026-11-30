import { Router } from "express";
import { sql } from "kysely";
import { z } from "zod";
import { assertPermission, assertWritableFields, canReadField, maskFields, type AuthUser } from "../access/context.js";
import { canEdit, companyVisibility, contactVisibility, opportunityVisibility } from "../access/policy.js";
import type { Database, DbOrTx } from "../db/index.js";
import { audit, diff } from "../lib/audit.js";
import { AppError, forbidden, notFound, versionConflict } from "../lib/errors.js";
import { likeEscape, pageMeta, paginationQuery, parse, parseSort, toNumber, uuidParam } from "../lib/http.js";
import { fields, normalizeEmail, normalizePhone } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";
import { readCustomValues } from "./record-extras.js";

export function toContactDto(u: AuthUser, row: Record<string, unknown>) {
  const { deletedAt: _d, emailNormalized: _e, phoneNormalized: _p, ...rest } = row;
  return maskFields(u, "CONTACT", rest);
}

export async function loadVisibleContact(db: DbOrTx, u: AuthUser, id: string) {
  const c = await db.selectFrom("contacts").selectAll().where("id", "=", id).where("organizationId", "=", u.organizationId)
    .where("deletedAt", "is", null).where(contactVisibility(u)).executeTakeFirst();
  if (!c) throw notFound("Contact");
  return c;
}

const base = z.object({
  firstName: fields.name(),
  lastName: fields.name(),
  email: fields.email,
  phone: fields.phone,
  jobTitle: fields.optionalText(120),
  ownerId: fields.uuid.optional(),
});
const createSchema = base.extend({
  companies: z.array(z.object({ companyId: fields.uuid, isPrimary: z.boolean().default(false), jobTitle: fields.optionalText(120) })).max(20).default([]),
}).refine((b) => b.companies.filter((c) => c.isPrimary).length <= 1, { message: "only one primary company allowed", path: ["companies"] });
const updateSchema = base.partial().extend({ version: fields.version }).strict();
const linkSchema = z.object({
  companyId: fields.uuid,
  isPrimary: z.boolean().default(false),
  jobTitle: fields.optionalText(120),
  startedAt: fields.date.nullish(),
  endedAt: fields.date.nullish(),
}).refine((b) => !b.startedAt || !b.endedAt || b.endedAt >= b.startedAt, { message: "endedAt must be after startedAt", path: ["endedAt"] });

const listQuery = paginationQuery.extend({
  companyId: z.string().uuid().optional(),
  ownerId: z.union([z.literal("me"), z.string().uuid()]).optional(),
});
const SORTABLE = ["createdAt", "updatedAt", "lastName", "firstName"] as const;

async function duplicateContactId(db: DbOrTx, orgId: string, email: string | null, exceptId?: string) {
  if (!email) return null;
  let q = db.selectFrom("contacts").select("id").where("organizationId", "=", orgId).where("emailNormalized", "=", email).where("deletedAt", "is", null);
  if (exceptId) q = q.where("id", "!=", exceptId);
  return (await q.executeTakeFirst())?.id ?? null;
}

async function assertCompanyVisible(db: DbOrTx, u: AuthUser, companyId: string) {
  const c = await db.selectFrom("companies").select("id").where("id", "=", companyId).where("organizationId", "=", u.organizationId)
    .where("deletedAt", "is", null).where(companyVisibility(u)).executeTakeFirst();
  if (!c) throw new AppError(400, "VALIDATION_ERROR", "Company not found", [{ field: "companyId", message: "unknown or not visible" }]);
}

export function contactsRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "contact:read");
    const q = parse(listQuery, req.query, "query");
    const sort = parseSort(q.sort, SORTABLE, { column: "lastName", direction: "asc" });
    let b = db.selectFrom("contacts").where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(contactVisibility(u));
    if (q.ownerId) b = b.where("ownerId", "=", q.ownerId === "me" ? u.id : q.ownerId);
    if (q.companyId) {
      const companyId = q.companyId;
      b = b.where((eb) => eb.exists(eb.selectFrom("contactCompanies").select("contactId").whereRef("contactCompanies.contactId", "=", "contacts.id").where("contactCompanies.companyId", "=", companyId)));
    }
    if (q.q) {
      const like = likeEscape(q.q);
      b = b.where((eb) => eb.or([eb(sql`first_name || ' ' || last_name`, "ilike", like), eb("emailNormalized", "ilike", like)]));
    }
    const [rows, total] = await Promise.all([
      b.selectAll().orderBy(sort.column, sort.direction).orderBy("id").limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows.map((c) => toContactDto(u, c)), meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "contact:read");
    const contact = await loadVisibleContact(db, u, parse(uuidParam, req.params.id, "id"));
    const [companies, opportunities, activities] = await Promise.all([
      db.selectFrom("contactCompanies as cc").innerJoin("companies", "companies.id", "cc.companyId")
        .select(["companies.id", "companies.name", "cc.jobTitle", "cc.isPrimary", "cc.startedAt", "cc.endedAt"])
        .where("cc.contactId", "=", contact.id).where("companies.deletedAt", "is", null).where(companyVisibility(u))
        .orderBy("cc.isPrimary", "desc").orderBy("companies.name").execute(),
      u.permissions.has("*") || u.permissions.has("opportunity:read")
        ? db.selectFrom("opportunityContacts as ocx").innerJoin("opportunities", "opportunities.id", "ocx.opportunityId")
            .innerJoin("pipelineStages as st", "st.id", "opportunities.stageId")
            .select(["opportunities.id", "opportunities.name", "opportunities.amount", "st.name as stageName", "ocx.role"])
            .where("ocx.contactId", "=", contact.id).where("opportunities.deletedAt", "is", null).where(opportunityVisibility(u)).execute()
        : Promise.resolve([]),
      db.selectFrom("activities").select(["id", "type", "subject", "occurredAt", "ownerId"])
        .where("contactId", "=", contact.id).where("organizationId", "=", u.organizationId).orderBy("occurredAt", "desc").limit(20).execute(),
    ]);

    // Assessment 04: viewing a contact's personal data is audited.
    const sensitive = (["email", "phone"] as const).filter((f) => contact[f] && canReadField(u, "CONTACT", f));
    if (sensitive.length) await audit(db, req, { action: "SENSITIVE_READ", entityType: "CONTACT", entityId: contact.id, changes: { fields: sensitive } });

    res.json({
      data: {
        ...toContactDto(u, contact),
        customFields: await readCustomValues(db, u.organizationId, "CONTACT", contact.id),
        companies,
        opportunities: opportunities.map((o) => maskFields(u, "OPPORTUNITY", { ...o, amount: toNumber(o.amount) })),
        activities,
      },
    });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "contact:write");
    const body = parse(createSchema, req.body);
    assertWritableFields(u, "CONTACT", Object.keys(req.body ?? {}));
    const ownerId = body.ownerId ?? u.id;
    if (ownerId !== u.id && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only managers can create contacts for someone else");
    const emailNormalized = normalizeEmail(body.email);

    const contact = await db.transaction().execute(async (tx) => {
      const dup = await duplicateContactId(tx, u.organizationId, emailNormalized);
      if (dup) throw new AppError(409, "DUPLICATE", "A contact with this email already exists", { duplicateOf: dup });
      const team = await tx.selectFrom("teamMembers").select("teamId").where("userId", "=", ownerId).orderBy("joinedAt").executeTakeFirst();
      const c = await tx.insertInto("contacts").values({
        organizationId: u.organizationId, ownerId, teamId: team?.teamId ?? null,
        firstName: body.firstName, lastName: body.lastName, email: body.email ?? null, emailNormalized,
        phone: body.phone ?? null, phoneNormalized: normalizePhone(body.phone), jobTitle: body.jobTitle ?? null,
      }).returningAll().executeTakeFirstOrThrow();
      for (const link of body.companies) {
        await assertCompanyVisible(tx, u, link.companyId);
        await tx.insertInto("contactCompanies").values({ contactId: c.id, companyId: link.companyId, organizationId: u.organizationId, isPrimary: link.isPrimary, jobTitle: link.jobTitle ?? null }).execute();
      }
      await audit(tx, req, { action: "CREATE", entityType: "CONTACT", entityId: c.id });
      return c;
    });
    res.status(201).location(`/api/v1/contacts/${contact.id}`).json({ data: toContactDto(u, contact) });
  });

  r.patch("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "contact:write");
    const id = parse(uuidParam, req.params.id, "id");
    const { version, ...changes } = parse(updateSchema, req.body);
    assertWritableFields(u, "CONTACT", Object.keys(changes));
    const updated = await db.transaction().execute(async (tx) => {
      const before = await loadVisibleContact(tx, u, id);
      if (!(await canEdit(tx, u, "CONTACT", before))) throw forbidden("You can view this contact but not edit it");
      const set: Record<string, unknown> = { ...changes, version: before.version + 1, updatedAt: new Date() };
      if ("email" in changes) {
        set.emailNormalized = normalizeEmail(changes.email);
        const dup = await duplicateContactId(tx, u.organizationId, set.emailNormalized as string | null, id);
        if (dup) throw new AppError(409, "DUPLICATE", "A contact with this email already exists", { duplicateOf: dup });
      }
      if ("phone" in changes) set.phoneNormalized = normalizePhone(changes.phone);
      if (changes.ownerId && changes.ownerId !== before.ownerId && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only managers can reassign contacts");
      const after = await tx.updateTable("contacts").set(set).where("id", "=", id).where("version", "=", version).returningAll().executeTakeFirst();
      if (!after) throw versionConflict();
      await audit(tx, req, { action: "UPDATE", entityType: "CONTACT", entityId: id, changes: diff(before, changes) });
      return after;
    });
    res.json({ data: toContactDto(u, updated) });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "contact:delete");
    const id = parse(uuidParam, req.params.id, "id");
    await db.transaction().execute(async (tx) => {
      const c = await loadVisibleContact(tx, u, id);
      await tx.updateTable("contacts").set({ deletedAt: new Date(), version: c.version + 1 }).where("id", "=", id).execute();
      await audit(tx, req, { action: "DELETE", entityType: "CONTACT", entityId: id });
    });
    res.status(204).end();
  });

  // ---------------- many-to-many: contact <-> companies ----------------
  r.post("/:id/companies", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "contact:write");
    const id = parse(uuidParam, req.params.id, "id");
    const body = parse(linkSchema, req.body);
    const link = await db.transaction().execute(async (tx) => {
      const contact = await loadVisibleContact(tx, u, id);
      if (!(await canEdit(tx, u, "CONTACT", contact))) throw forbidden();
      await assertCompanyVisible(tx, u, body.companyId);
      if (body.isPrimary) {
        await tx.updateTable("contactCompanies").set({ isPrimary: false }).where("contactId", "=", id).where("isPrimary", "=", true).execute();
      }
      const inserted = await tx.insertInto("contactCompanies").values({
        contactId: id, companyId: body.companyId, organizationId: u.organizationId, isPrimary: body.isPrimary,
        jobTitle: body.jobTitle ?? null, startedAt: body.startedAt ?? null, endedAt: body.endedAt ?? null,
      }).onConflict((oc) => oc.columns(["contactId", "companyId"]).doNothing()).returningAll().executeTakeFirst();
      if (!inserted) throw new AppError(409, "DUPLICATE", "Contact is already linked to this company");
      await audit(tx, req, { action: "LINK", entityType: "CONTACT", entityId: id, changes: { companyId: body.companyId, isPrimary: body.isPrimary } });
      return inserted;
    });
    res.status(201).json({ data: link });
  });

  r.delete("/:id/companies/:companyId", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "contact:write");
    const id = parse(uuidParam, req.params.id, "id");
    const companyId = parse(uuidParam, req.params.companyId, "companyId");
    await db.transaction().execute(async (tx) => {
      const contact = await loadVisibleContact(tx, u, id);
      if (!(await canEdit(tx, u, "CONTACT", contact))) throw forbidden();
      const del = await tx.deleteFrom("contactCompanies").where("contactId", "=", id).where("companyId", "=", companyId).executeTakeFirst();
      if (!Number(del.numDeletedRows)) throw notFound("Company link");
      await audit(tx, req, { action: "UNLINK", entityType: "CONTACT", entityId: id, changes: { companyId } });
    });
    res.status(204).end();
  });

  return r;
}
