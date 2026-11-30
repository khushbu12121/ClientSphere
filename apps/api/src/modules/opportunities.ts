import { Router, type Request } from "express";
import { z } from "zod";
import { assertPermission, assertWritableFields, hasPermission, maskFields, type AuthUser } from "../access/context.js";
import { canEdit, companyVisibility, contactVisibility, opportunityVisibility } from "../access/policy.js";
import type { Database, DbOrTx } from "../db/index.js";
import { audit, diff } from "../lib/audit.js";
import { AppError, forbidden, notFound, versionConflict } from "../lib/errors.js";
import { likeEscape, pageMeta, paginationQuery, parse, parseSort, toNumber, uuidParam } from "../lib/http.js";
import { fields } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";
import { readCustomValues } from "./record-extras.js";
import { emitEvent } from "../automation/events.js";

export function toOpportunityDto(u: AuthUser, row: Record<string, unknown>) {
  const { deletedAt: _d, ...rest } = row;
  if ("amount" in rest) rest.amount = toNumber(rest.amount as string);
  return maskFields(u, "OPPORTUNITY", rest);
}

export async function loadVisibleOpportunity(db: DbOrTx, u: AuthUser, id: string, forUpdate = false) {
  let q = db
    .selectFrom("opportunities")
    .selectAll()
    .where("id", "=", id)
    .where("organizationId", "=", u.organizationId)
    .where("deletedAt", "is", null)
    .where(opportunityVisibility(u));
  if (forUpdate) q = q.forUpdate();
  const opp = await q.executeTakeFirst();
  if (!opp) throw notFound("Opportunity");
  return opp;
}

async function loadStage(db: DbOrTx, stageId: string) {
  return db.selectFrom("pipelineStages").selectAll().where("id", "=", stageId).executeTakeFirst();
}

async function defaultPipeline(db: DbOrTx, orgId: string) {
  const p = await db.selectFrom("pipelines").select("id").where("organizationId", "=", orgId).where("isDefault", "=", true).executeTakeFirst();
  if (!p) throw new AppError(409, "CONFLICT", "Organization has no default pipeline");
  return p.id;
}

async function assertCompanyVisible(db: DbOrTx, u: AuthUser, companyId: string) {
  const c = await db.selectFrom("companies").select("id").where("id", "=", companyId)
    .where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(companyVisibility(u)).executeTakeFirst();
  if (!c) throw new AppError(400, "VALIDATION_ERROR", "Company not found", [{ field: "companyId", message: "unknown or not visible" }]);
}

/** Shared by POST /opportunities and lead conversion. Caller owns the transaction. */
export async function createOpportunityRecord(
  tx: DbOrTx,
  u: AuthUser,
  req: Request,
  input: {
    name: string; amount: number; expectedCloseDate: string | null; companyId: string | null;
    ownerId: string; teamId: string | null; sourceLeadId?: string | null; contactIds?: string[];
    pipelineId?: string; stageId?: string; probability?: number; currency?: string;
  },
) {
  const pipelineId = input.pipelineId ?? (await defaultPipeline(tx, u.organizationId));
  const pipeline = await tx.selectFrom("pipelines").select("id").where("id", "=", pipelineId).where("organizationId", "=", u.organizationId).executeTakeFirst();
  if (!pipeline) throw new AppError(400, "VALIDATION_ERROR", "Pipeline not found", [{ field: "pipelineId", message: "unknown pipeline" }]);

  const stage = input.stageId
    ? await loadStage(tx, input.stageId)
    : await tx.selectFrom("pipelineStages").selectAll().where("pipelineId", "=", pipelineId).where("stageType", "=", "OPEN").orderBy("position").executeTakeFirst();
  if (!stage || stage.pipelineId !== pipelineId) {
    throw new AppError(400, "INVALID_TRANSITION", "Stage does not belong to this pipeline", [{ field: "stageId", message: "wrong pipeline" }]);
  }
  if (stage.stageType !== "OPEN") throw new AppError(400, "INVALID_TRANSITION", "New opportunities must start in an open stage");

  const opp = await tx.insertInto("opportunities").values({
    organizationId: u.organizationId, ownerId: input.ownerId, teamId: input.teamId, companyId: input.companyId,
    pipelineId, stageId: stage.id, name: input.name, amount: input.amount, currency: input.currency ?? "USD",
    probability: input.probability ?? stage.defaultProbability,
    expectedCloseDate: input.expectedCloseDate, sourceLeadId: input.sourceLeadId ?? null,
  }).returningAll().executeTakeFirstOrThrow();

  await tx.insertInto("opportunityStageHistory").values({
    opportunityId: opp.id, fromStageId: null, toStageId: stage.id, changedById: u.id, amountAtChange: opp.amount,
  }).execute();
  for (const contactId of input.contactIds ?? []) {
    await tx.insertInto("opportunityContacts").values({ opportunityId: opp.id, contactId, organizationId: u.organizationId }).execute();
  }
  await audit(tx, req, { action: "CREATE", entityType: "OPPORTUNITY", entityId: opp.id });
  await emitEvent(tx, { organizationId: u.organizationId, trigger: "OPPORTUNITY_CREATED", entityType: "OPPORTUNITY", entityId: opp.id });
  return opp;
}

const createSchema = z.object({
  name: fields.name(200),
  amount: fields.money,
  currency: z.string().regex(/^[A-Z]{3}$/).default("USD"),
  probability: fields.probability.optional(),
  expectedCloseDate: fields.date.optional(),
  companyId: fields.uuid.nullish(),
  pipelineId: fields.uuid.optional(),
  stageId: fields.uuid.optional(),
  ownerId: fields.uuid.optional(),
  contactIds: z.array(fields.uuid).max(50).default([]),
});
const updateSchema = z.object({
  name: fields.name(200).optional(),
  amount: fields.money.optional(),
  probability: fields.probability.optional(),
  expectedCloseDate: fields.date.nullable().optional(),
  companyId: fields.uuid.nullable().optional(),
  ownerId: fields.uuid.optional(),
  version: fields.version,
}).strict();
const stageSchema = z.object({
  stageId: fields.uuid,
  version: fields.version,
  lostReason: z.string().trim().min(3).max(300).optional(),
});

const listQuery = paginationQuery.extend({
  pipelineId: z.string().uuid().optional(),
  stageId: z.string().uuid().optional(),
  ownerId: z.union([z.literal("me"), z.string().uuid()]).optional(),
  companyId: z.string().uuid().optional(),
  status: z.enum(["open", "won", "lost"]).optional(),
  closingFrom: fields.date.optional(),
  closingTo: fields.date.optional(),
  minAmount: z.coerce.number().min(0).optional(),
});
const SORTABLE = ["createdAt", "updatedAt", "amount", "expectedCloseDate", "name", "probability"] as const;

export function opportunitiesRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:read");
    const q = parse(listQuery, req.query, "query");
    const sort = parseSort(q.sort, SORTABLE, { column: "createdAt", direction: "desc" });
    let base = db.selectFrom("opportunities")
      .innerJoin("pipelineStages as st", "st.id", "opportunities.stageId")
      .where("opportunities.organizationId", "=", u.organizationId)
      .where("opportunities.deletedAt", "is", null)
      .where(opportunityVisibility(u));
    if (q.pipelineId) base = base.where("opportunities.pipelineId", "=", q.pipelineId);
    if (q.stageId) base = base.where("opportunities.stageId", "=", q.stageId);
    if (q.ownerId) base = base.where("opportunities.ownerId", "=", q.ownerId === "me" ? u.id : q.ownerId);
    if (q.companyId) base = base.where("opportunities.companyId", "=", q.companyId);
    if (q.status) base = base.where("st.stageType", "=", q.status.toUpperCase() as "OPEN" | "WON" | "LOST");
    if (q.closingFrom) base = base.where("opportunities.expectedCloseDate", ">=", q.closingFrom);
    if (q.closingTo) base = base.where("opportunities.expectedCloseDate", "<=", q.closingTo);
    if (q.minAmount !== undefined) base = base.where("opportunities.amount", ">=", String(q.minAmount));
    if (q.q) base = base.where("opportunities.name", "ilike", likeEscape(q.q));

    const [rows, total] = await Promise.all([
      base.selectAll("opportunities").select(["st.name as stageName", "st.stageType"])
        .orderBy(`opportunities.${sort.column}`, sort.direction).orderBy("opportunities.id")
        .limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      base.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows.map((o) => toOpportunityDto(u, o)), meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:read");
    const opp = await loadVisibleOpportunity(db, u, parse(uuidParam, req.params.id, "id"));
    const [stage, history, collaborators, contacts, company] = await Promise.all([
      loadStage(db, opp.stageId),
      db.selectFrom("opportunityStageHistory as h")
        .leftJoin("pipelineStages as f", "f.id", "h.fromStageId")
        .innerJoin("pipelineStages as t", "t.id", "h.toStageId")
        .leftJoin("users as by", "by.id", "h.changedById")
        .select(["h.id", "h.changedAt", "h.amountAtChange", "f.name as fromStage", "t.name as toStage", "by.fullName as changedBy"])
        .where("h.opportunityId", "=", opp.id).orderBy("h.changedAt").orderBy("h.id").execute(),
      db.selectFrom("opportunityCollaborators as oc").innerJoin("users", "users.id", "oc.userId")
        .select(["users.id", "users.fullName", "oc.role", "oc.splitPercent"]).where("oc.opportunityId", "=", opp.id).orderBy("users.fullName").execute(),
      db.selectFrom("opportunityContacts as ocx").innerJoin("contacts", "contacts.id", "ocx.contactId")
        .select(["contacts.id", "contacts.firstName", "contacts.lastName", "ocx.role"])
        .where("ocx.opportunityId", "=", opp.id).where("contacts.deletedAt", "is", null).where(contactVisibility(u)).execute(),
      opp.companyId
        ? db.selectFrom("companies").select(["id", "name"]).where("id", "=", opp.companyId).where(companyVisibility(u)).executeTakeFirst()
        : Promise.resolve(undefined),
    ]);
    const canSeeAmount = amountVisible(u);
    res.json({
      data: {
        ...toOpportunityDto(u, opp),
        customFields: await readCustomValues(db, u.organizationId, "OPPORTUNITY", opp.id),
        stage: stage && { id: stage.id, name: stage.name, stageType: stage.stageType },
        company: company ?? null,
        collaborators,
        contacts,
        history: history.map((h) => ({ ...h, amountAtChange: canSeeAmount ? toNumber(h.amountAtChange) : undefined })),
      },
    });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:write");
    const body = parse(createSchema, req.body);
    assertWritableFields(u, "OPPORTUNITY", Object.keys(req.body ?? {}));
    const ownerId = body.ownerId ?? u.id;
    if (ownerId !== u.id && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only managers can create deals for someone else");

    const opp = await db.transaction().execute(async (tx) => {
      if (body.companyId) await assertCompanyVisible(tx, u, body.companyId);
      const owner = await tx.selectFrom("users").select("id").where("id", "=", ownerId).where("organizationId", "=", u.organizationId).where("isActive", "=", true).executeTakeFirst();
      if (!owner) throw new AppError(400, "VALIDATION_ERROR", "Owner must be an active user in your organization");
      const team = await tx.selectFrom("teamMembers").select("teamId").where("userId", "=", ownerId).orderBy("joinedAt").executeTakeFirst();
      for (const cid of body.contactIds) {
        const ok = await tx.selectFrom("contacts").select("id").where("id", "=", cid).where("organizationId", "=", u.organizationId).where(contactVisibility(u)).executeTakeFirst();
        if (!ok) throw new AppError(400, "VALIDATION_ERROR", "Contact not found", [{ field: "contactIds", message: `unknown contact ${cid}` }]);
      }
      return createOpportunityRecord(tx, u, req, {
        name: body.name, amount: body.amount, currency: body.currency, probability: body.probability,
        expectedCloseDate: body.expectedCloseDate ?? null, companyId: body.companyId ?? null,
        ownerId, teamId: team?.teamId ?? null, pipelineId: body.pipelineId, stageId: body.stageId, contactIds: body.contactIds,
      });
    });
    res.status(201).location(`/api/v1/opportunities/${opp.id}`).json({ data: toOpportunityDto(u, opp) });
  });

  r.patch("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:write");
    const id = parse(uuidParam, req.params.id, "id");
    const { version, ...changes } = parse(updateSchema, req.body);
    assertWritableFields(u, "OPPORTUNITY", Object.keys(changes));
    const updated = await db.transaction().execute(async (tx) => {
      const before = await loadVisibleOpportunity(tx, u, id);
      if (!(await canEdit(tx, u, "OPPORTUNITY", before))) throw forbidden("You can view this deal but not edit it");
      const set: Record<string, unknown> = { ...changes, version: before.version + 1, updatedAt: new Date() };
      if (changes.ownerId && changes.ownerId !== before.ownerId) {
        if (u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only managers can reassign deals");
        const owner = await tx.selectFrom("users").select("id").where("id", "=", changes.ownerId).where("organizationId", "=", u.organizationId).where("isActive", "=", true).executeTakeFirst();
        if (!owner) throw new AppError(400, "VALIDATION_ERROR", "Owner must be an active user in your organization");
        set.teamId = (await tx.selectFrom("teamMembers").select("teamId").where("userId", "=", changes.ownerId).orderBy("joinedAt").executeTakeFirst())?.teamId ?? null;
      }
      if (changes.companyId) await assertCompanyVisible(tx, u, changes.companyId);
      const after = await tx.updateTable("opportunities").set(set).where("id", "=", id).where("version", "=", version).returningAll().executeTakeFirst();
      if (!after) throw versionConflict();
      await audit(tx, req, { action: "UPDATE", entityType: "OPPORTUNITY", entityId: id, changes: diff(before, changes) });
      return after;
    });
    res.json({ data: toOpportunityDto(u, updated) });
  });

  /** Kanban drag-and-drop lands here. */
  r.patch("/:id/stage", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:write");
    const id = parse(uuidParam, req.params.id, "id");
    const body = parse(stageSchema, req.body);

    const updated = await db.transaction().execute(async (tx) => {
      const opp = await loadVisibleOpportunity(tx, u, id, true);
      if (!(await canEdit(tx, u, "OPPORTUNITY", opp))) throw forbidden("You can view this deal but not move it");
      if (opp.version !== body.version) throw versionConflict();
      const [from, to] = await Promise.all([loadStage(tx, opp.stageId), loadStage(tx, body.stageId)]);
      if (!to || to.pipelineId !== opp.pipelineId) {
        throw new AppError(400, "INVALID_TRANSITION", "Target stage is not in this deal's pipeline");
      }
      if (to.id === from!.id) throw new AppError(400, "INVALID_TRANSITION", "Deal is already in this stage");
      if (from!.stageType !== "OPEN" && !hasPermission(u, "opportunity:reopen")) {
        throw new AppError(403, "FORBIDDEN", `Deal is ${from!.stageType === "WON" ? "won" : "lost"}; only managers can reopen it`);
      }
      if (to.stageType === "LOST" && !body.lostReason) {
        throw new AppError(400, "VALIDATION_ERROR", "A lost reason is required", [{ field: "lostReason", message: "is required when moving to a lost stage" }]);
      }
      const now = new Date();
      const after = await tx.updateTable("opportunities").set({
        stageId: to.id,
        probability: to.stageType === "WON" ? 100 : to.stageType === "LOST" ? 0 : to.defaultProbability,
        closedAt: to.stageType === "OPEN" ? null : now,
        lostReason: to.stageType === "LOST" ? body.lostReason! : null,
        version: opp.version + 1,
        updatedAt: now,
      }).where("id", "=", id).returningAll().executeTakeFirstOrThrow();
      await tx.insertInto("opportunityStageHistory").values({
        opportunityId: id, fromStageId: from!.id, toStageId: to.id, changedById: u.id, amountAtChange: opp.amount,
      }).execute();
      await audit(tx, req, { action: "STAGE_CHANGE", entityType: "OPPORTUNITY", entityId: id, changes: { stage: { from: from!.name, to: to.name } } });
      await emitEvent(tx, { organizationId: u.organizationId, trigger: "OPPORTUNITY_STAGE_CHANGED", entityType: "OPPORTUNITY", entityId: id,
        payload: { fromStageId: from!.id, fromStage: from!.name, toStageId: to.id, toStage: to.name } });
      return { ...after, stageName: to.name, stageType: to.stageType };
    });
    res.json({ data: toOpportunityDto(u, updated) });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:delete");
    const id = parse(uuidParam, req.params.id, "id");
    await db.transaction().execute(async (tx) => {
      const opp = await loadVisibleOpportunity(tx, u, id);
      await tx.updateTable("opportunities").set({ deletedAt: new Date(), version: opp.version + 1 }).where("id", "=", id).execute();
      await audit(tx, req, { action: "DELETE", entityType: "OPPORTUNITY", entityId: id });
    });
    res.status(204).end();
  });

  // ---------------- collaborators (several reps on one deal) ----------------
  const collabBody = z.object({ userId: fields.uuid, role: z.string().trim().min(1).max(60).default("collaborator"), splitPercent: z.number().int().min(0).max(100).default(0) });

  r.post("/:id/collaborators", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:write");
    const id = parse(uuidParam, req.params.id, "id");
    const body = parse(collabBody, req.body);
    await db.transaction().execute(async (tx) => {
      const opp = await loadVisibleOpportunity(tx, u, id, true);
      if (opp.ownerId !== u.id && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only the owner or a manager can change the deal team");
      const target = await tx.selectFrom("users").select(["id", "role"]).where("id", "=", body.userId).where("organizationId", "=", u.organizationId).where("isActive", "=", true).executeTakeFirst();
      if (!target) throw new AppError(400, "VALIDATION_ERROR", "User not found", [{ field: "userId", message: "unknown user" }]);
      if (target.role !== "SALES_REP" && target.role !== "SALES_MANAGER") throw new AppError(400, "VALIDATION_ERROR", "Only sales users can collaborate on deals");
      const exists = await tx.selectFrom("opportunityCollaborators").select("userId").where("opportunityId", "=", id).where("userId", "=", body.userId).executeTakeFirst();
      if (exists) throw new AppError(409, "DUPLICATE", "User is already on this deal");
      await tx.insertInto("opportunityCollaborators").values({ opportunityId: id, userId: body.userId, organizationId: u.organizationId, role: body.role, splitPercent: body.splitPercent }).execute();
      await audit(tx, req, { action: "LINK", entityType: "OPPORTUNITY", entityId: id, changes: { collaborator: body.userId } });
    });
    res.status(201).json({ data: { opportunityId: id, ...body } });
  });

  r.delete("/:id/collaborators/:userId", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:write");
    const id = parse(uuidParam, req.params.id, "id");
    const userId = parse(uuidParam, req.params.userId, "userId");
    await db.transaction().execute(async (tx) => {
      const opp = await loadVisibleOpportunity(tx, u, id, true);
      if (opp.ownerId !== u.id && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden("Only the owner or a manager can change the deal team");
      const del = await tx.deleteFrom("opportunityCollaborators").where("opportunityId", "=", id).where("userId", "=", userId).executeTakeFirst();
      if (!Number(del.numDeletedRows)) throw notFound("Collaborator");
      await audit(tx, req, { action: "UNLINK", entityType: "OPPORTUNITY", entityId: id, changes: { collaborator: userId } });
    });
    res.status(204).end();
  });

  r.post("/:id/contacts", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:write");
    const id = parse(uuidParam, req.params.id, "id");
    const body = parse(z.object({ contactId: fields.uuid, role: fields.optionalText(60) }), req.body);
    await db.transaction().execute(async (tx) => {
      const opp = await loadVisibleOpportunity(tx, u, id);
      if (!(await canEdit(tx, u, "OPPORTUNITY", opp))) throw forbidden();
      const c = await tx.selectFrom("contacts").select("id").where("id", "=", body.contactId).where("organizationId", "=", u.organizationId)
        .where("deletedAt", "is", null).where(contactVisibility(u)).executeTakeFirst();
      if (!c) throw new AppError(400, "VALIDATION_ERROR", "Contact not found");
      const res2 = await tx.insertInto("opportunityContacts").values({ opportunityId: id, contactId: body.contactId, organizationId: u.organizationId, role: body.role ?? null })
        .onConflict((oc) => oc.columns(["opportunityId", "contactId"]).doNothing()).executeTakeFirst();
      if (!Number(res2.numInsertedOrUpdatedRows)) throw new AppError(409, "DUPLICATE", "Contact is already on this deal");
      await audit(tx, req, { action: "LINK", entityType: "OPPORTUNITY", entityId: id, changes: { contact: body.contactId } });
    });
    res.status(201).json({ data: { opportunityId: id, contactId: body.contactId } });
  });

  return r;
}

/** Amount visible for this user? Used by the board/pipeline totals. */
export const amountVisible = (u: AuthUser) => "amount" in maskFields(u, "OPPORTUNITY", { amount: 0 });
