import { Router } from "express";
import { z } from "zod";
import { assertPermission, assertWritableFields, maskFields, type AuthUser } from "../access/context.js";
import { canEdit, companyVisibility, contactVisibility, opportunityVisibility } from "../access/policy.js";
import type { Database, DbOrTx } from "../db/index.js";
import { audit, diff } from "../lib/audit.js";
import { AppError, forbidden, notFound, versionConflict } from "../lib/errors.js";
import { likeEscape, pageMeta, paginationQuery, parse, parseSort, toNumber, uuidParam } from "../lib/http.js";
import { fields, normalizeDomain } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";
import { readCustomValues } from "./record-extras.js";

export function toCompanyDto(u: AuthUser, row: Record<string, unknown>) {
  const { deletedAt: _d, domainNormalized: _n, ...rest } = row;
  if ("annualRevenue" in rest) rest.annualRevenue = toNumber(rest.annualRevenue as string | null);
  return maskFields(u, "COMPANY", rest);
}

async function loadVisibleCompany(db: DbOrTx, u: AuthUser, id: string) {
  const c = await db.selectFrom("companies").selectAll().where("id", "=", id).where("organizationId", "=", u.organizationId)
    .where("deletedAt", "is", null).where(companyVisibility(u)).executeTakeFirst();
  if (!c) throw notFound("Company");
  return c;
}

const base = z.object({
  name: fields.name(200),
  domain: z.string().trim().max(253).nullish().refine((v) => !v || normalizeDomain(v) !== null, "must be a valid domain like example.com"),
  industry: fields.optionalText(100),
  employeeCount: z.number().int().min(0).max(10_000_000).nullish(),
  annualRevenue: fields.money.nullish(),
  phone: fields.optionalText(40),
  website: fields.optionalText(300),
  address: fields.optionalText(400),
  ownerId: fields.uuid.optional(),
});
const updateSchema = base.partial().extend({ version: fields.version }).strict();
const listQuery = paginationQuery.extend({ industry: z.string().max(100).optional(), ownerId: z.union([z.literal("me"), z.string().uuid()]).optional() });
const SORTABLE = ["name", "createdAt", "updatedAt", "employeeCount", "annualRevenue"] as const;

async function duplicateDomain(db: DbOrTx, orgId: string, domain: string | null, exceptId?: string) {
  if (!domain) return null;
  let q = db.selectFrom("companies").select("id").where("organizationId", "=", orgId).where("domainNormalized", "=", domain).where("deletedAt", "is", null);
  if (exceptId) q = q.where("id", "!=", exceptId);
  return (await q.executeTakeFirst())?.id ?? null;
}

export function companiesRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "company:read");
    const q = parse(listQuery, req.query, "query");
    const sort = parseSort(q.sort, SORTABLE, { column: "name", direction: "asc" });
    let b = db.selectFrom("companies").where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(companyVisibility(u));
    if (q.industry) b = b.where("industry", "=", q.industry);
    if (q.ownerId) b = b.where("ownerId", "=", q.ownerId === "me" ? u.id : q.ownerId);
    if (q.q) {
      const like = likeEscape(q.q);
      b = b.where((eb) => eb.or([eb("name", "ilike", like), eb("domainNormalized", "ilike", like)]));
    }
    const [rows, total] = await Promise.all([
      b.selectAll().orderBy(sort.column, sort.direction).orderBy("id").limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows.map((c) => toCompanyDto(u, c)), meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "company:read");
    const company = await loadVisibleCompany(db, u, parse(uuidParam, req.params.id, "id"));
    const [contacts, opportunities] = await Promise.all([
      db.selectFrom("contactCompanies as cc").innerJoin("contacts", "contacts.id", "cc.contactId")
        .select(["contacts.id", "contacts.firstName", "contacts.lastName", "cc.jobTitle", "cc.isPrimary", "cc.endedAt"])
        .where("cc.companyId", "=", company.id).where("contacts.deletedAt", "is", null).where(contactVisibility(u))
        .orderBy("contacts.lastName").execute(),
      u.permissions.has("*") || u.permissions.has("opportunity:read")
        ? db.selectFrom("opportunities").innerJoin("pipelineStages as st", "st.id", "opportunities.stageId")
            .select(["opportunities.id", "opportunities.name", "opportunities.amount", "opportunities.expectedCloseDate", "st.name as stageName", "st.stageType"])
            .where("opportunities.companyId", "=", company.id).where("opportunities.deletedAt", "is", null).where(opportunityVisibility(u))
            .orderBy("opportunities.createdAt", "desc").execute()
        : Promise.resolve([]),
    ]);
    res.json({
      data: {
        ...toCompanyDto(u, company),
        customFields: await readCustomValues(db, u.organizationId, "COMPANY", company.id),
        contacts,
        opportunities: opportunities.map((o) => maskFields(u, "OPPORTUNITY", { ...o, amount: toNumber(o.amount) })),
      },
    });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "company:write");
    const body = parse(base, req.body);
    assertWritableFields(u, "COMPANY", Object.keys(req.body ?? {}));
    const ownerId = body.ownerId ?? u.id;
    if (ownerId !== u.id && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only managers can create companies for someone else");
    const domainNormalized = normalizeDomain(body.domain);
    const company = await db.transaction().execute(async (tx) => {
      const dup = await duplicateDomain(tx, u.organizationId, domainNormalized);
      if (dup) throw new AppError(409, "DUPLICATE", "A company with this domain already exists", { duplicateOf: dup });
      const team = await tx.selectFrom("teamMembers").select("teamId").where("userId", "=", ownerId).orderBy("joinedAt").executeTakeFirst();
      const c = await tx.insertInto("companies").values({
        organizationId: u.organizationId, ownerId, teamId: team?.teamId ?? null, name: body.name,
        domain: body.domain ?? null, domainNormalized, industry: body.industry ?? null, employeeCount: body.employeeCount ?? null,
        annualRevenue: body.annualRevenue ?? null, phone: body.phone ?? null, website: body.website ?? null, address: body.address ?? null,
      }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "CREATE", entityType: "COMPANY", entityId: c.id });
      return c;
    });
    res.status(201).location(`/api/v1/companies/${company.id}`).json({ data: toCompanyDto(u, company) });
  });

  r.patch("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "company:write");
    const id = parse(uuidParam, req.params.id, "id");
    const { version, ...changes } = parse(updateSchema, req.body);
    assertWritableFields(u, "COMPANY", Object.keys(changes));
    const updated = await db.transaction().execute(async (tx) => {
      const before = await loadVisibleCompany(tx, u, id);
      if (!(await canEdit(tx, u, "COMPANY", before))) throw forbidden("You can view this company but not edit it");
      const set: Record<string, unknown> = { ...changes, version: before.version + 1, updatedAt: new Date() };
      if ("domain" in changes) {
        set.domainNormalized = normalizeDomain(changes.domain);
        const dup = await duplicateDomain(tx, u.organizationId, set.domainNormalized as string | null, id);
        if (dup) throw new AppError(409, "DUPLICATE", "A company with this domain already exists", { duplicateOf: dup });
      }
      if (changes.ownerId && changes.ownerId !== before.ownerId && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only managers can reassign companies");
      const after = await tx.updateTable("companies").set(set).where("id", "=", id).where("version", "=", version).returningAll().executeTakeFirst();
      if (!after) throw versionConflict();
      await audit(tx, req, { action: "UPDATE", entityType: "COMPANY", entityId: id, changes: diff(before, changes) });
      return after;
    });
    res.json({ data: toCompanyDto(u, updated) });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "company:delete");
    const id = parse(uuidParam, req.params.id, "id");
    await db.transaction().execute(async (tx) => {
      const c = await loadVisibleCompany(tx, u, id);
      const open = await tx.selectFrom("opportunities").innerJoin("pipelineStages as st", "st.id", "opportunities.stageId")
        .select("opportunities.id").where("opportunities.companyId", "=", id).where("opportunities.deletedAt", "is", null)
        .where("st.stageType", "=", "OPEN").executeTakeFirst();
      if (open) throw new AppError(409, "CONFLICT", "Company has open opportunities; close or move them first", { opportunityId: open.id });
      await tx.updateTable("companies").set({ deletedAt: new Date(), version: c.version + 1 }).where("id", "=", id).execute();
      await audit(tx, req, { action: "DELETE", entityType: "COMPANY", entityId: id });
    });
    res.status(204).end();
  });

  return r;
}
