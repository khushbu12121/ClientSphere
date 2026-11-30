/**
 * Custom fields (Assessment 03), record sharing (Assessment 04), audit log viewer (Assessment 04).
 */
import { Router } from "express";
import { z } from "zod";
import { assertPermission, type AuthUser } from "../access/context.js";
import { canEdit } from "../access/policy.js";
import { loadVisibleRecord, RECORD_TYPES, type RecordType } from "../access/records.js";
import type { Database, DbOrTx } from "../db/index.js";
import { audit } from "../lib/audit.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { pageMeta, paginationQuery, parse, uuidParam } from "../lib/http.js";
import { fields } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";

const readPermission: Record<RecordType, string> = { LEAD: "lead:read", CONTACT: "contact:read", COMPANY: "company:read", OPPORTUNITY: "opportunity:read" };
const writePermission: Record<RecordType, string> = { LEAD: "lead:write", CONTACT: "contact:write", COMPANY: "company:write", OPPORTUNITY: "opportunity:write" };

// =============================================================== custom fields
const definitionSchema = z.object({
  entityType: z.enum(RECORD_TYPES),
  key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/, "lowercase letters, digits and _ ; must start with a letter"),
  label: fields.name(120),
  fieldType: z.enum(["TEXT", "NUMBER", "DATE", "BOOLEAN", "SELECT"]),
  options: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
  isRequired: z.boolean().default(false),
}).refine((d) => (d.fieldType === "SELECT" ? d.options.length >= 2 : d.options.length === 0), {
  message: "SELECT fields need at least 2 options; other types take none", path: ["options"],
}).refine((d) => new Set(d.options).size === d.options.length, { message: "options must be unique", path: ["options"] });

type Definition = { id: string; key: string; label: string; fieldType: "TEXT" | "NUMBER" | "DATE" | "BOOLEAN" | "SELECT"; options: string[]; isRequired: boolean };

/** Validate one value against its definition and return the typed column to write. */
function typedValue(def: Definition, value: unknown) {
  const bad = (msg: string) => new AppError(400, "VALIDATION_ERROR", "Invalid custom field value", [{ field: def.key, message: msg }]);
  switch (def.fieldType) {
    case "TEXT":
      if (typeof value !== "string" || value.length > 1000) throw bad("must be text up to 1000 characters");
      return { valueText: value };
    case "NUMBER":
      if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) >= 1e14) throw bad("must be a number");
      return { valueNumber: String(value) };
    case "DATE":
      if (!fields.date.safeParse(value).success) throw bad("must be a date like 2026-12-15");
      return { valueDate: value as string };
    case "BOOLEAN":
      if (typeof value !== "boolean") throw bad("must be true or false");
      return { valueBoolean: value };
    case "SELECT":
      if (typeof value !== "string" || !def.options.includes(value)) throw bad(`must be one of: ${def.options.join(", ")}`);
      return { valueText: value };
  }
}

export async function readCustomValues(db: DbOrTx, orgId: string, type: RecordType, entityId: string) {
  const rows = await db.selectFrom("customFieldDefinitions as d")
    .leftJoin("customFieldValues as v", (j) => j.onRef("v.definitionId", "=", "d.id").on("v.entityId", "=", entityId))
    .select(["d.key", "d.fieldType", "v.valueText", "v.valueNumber", "v.valueDate", "v.valueBoolean"])
    .where("d.organizationId", "=", orgId).where("d.entityType", "=", type).orderBy("d.key").execute();
  return Object.fromEntries(rows.map((r) => [r.key,
    r.fieldType === "NUMBER" ? (r.valueNumber === null ? null : Number(r.valueNumber))
    : r.fieldType === "DATE" ? r.valueDate
    : r.fieldType === "BOOLEAN" ? r.valueBoolean
    : r.valueText]));
}

export function customFieldsRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    const { entityType } = parse(z.object({ entityType: z.enum(RECORD_TYPES).optional() }), req.query, "query");
    let q = db.selectFrom("customFieldDefinitions").selectAll().where("organizationId", "=", u.organizationId);
    if (entityType) q = q.where("entityType", "=", entityType);
    res.json({ data: await q.orderBy("entityType").orderBy("label").execute() });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    if (u.role !== "ADMIN") throw forbidden("Only administrators can define custom fields");
    const body = parse(definitionSchema, req.body);
    const exists = await db.selectFrom("customFieldDefinitions").select("id").where("organizationId", "=", u.organizationId)
      .where("entityType", "=", body.entityType).where("key", "=", body.key).executeTakeFirst();
    if (exists) throw new AppError(409, "DUPLICATE", `A ${body.entityType.toLowerCase()} field with key "${body.key}" already exists`, { duplicateOf: exists.id });
    const def = await db.transaction().execute(async (tx) => {
      const d = await tx.insertInto("customFieldDefinitions").values({ organizationId: u.organizationId, ...body }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "CREATE", entityType: "CUSTOM_FIELD", entityId: d.id, changes: { key: d.key, entityType: d.entityType } });
      return d;
    });
    res.status(201).json({ data: def });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    if (u.role !== "ADMIN") throw forbidden("Only administrators can delete custom fields");
    const id = parse(uuidParam, req.params.id, "id");
    await db.transaction().execute(async (tx) => {
      const d = await tx.deleteFrom("customFieldDefinitions").where("id", "=", id).where("organizationId", "=", u.organizationId).returning(["key", "entityType"]).executeTakeFirst();
      if (!d) throw notFound("Custom field");
      await audit(tx, req, { action: "DELETE", entityType: "CUSTOM_FIELD", entityId: id, changes: d }); // values cascade
    });
    res.status(204).end();
  });

  r.get("/values/:entityType/:entityId", async (req, res) => {
    const u = currentUser(req);
    const type = parse(z.enum(RECORD_TYPES), req.params.entityType, "entityType");
    assertPermission(u, readPermission[type]);
    const record = await loadVisibleRecord(db, u, type, parse(uuidParam, req.params.entityId, "entityId"));
    res.json({ data: await readCustomValues(db, u.organizationId, type, record.id) });
  });

  r.put("/values/:entityType/:entityId", async (req, res) => {
    const u = currentUser(req);
    const type = parse(z.enum(RECORD_TYPES), req.params.entityType, "entityType");
    assertPermission(u, writePermission[type]);
    const entityId = parse(uuidParam, req.params.entityId, "entityId");
    const { values } = parse(z.object({ values: z.record(z.string().max(60), z.unknown()).refine((v) => Object.keys(v).length > 0, "give at least one value") }), req.body);

    await db.transaction().execute(async (tx) => {
      const record = await loadVisibleRecord(tx, u, type, entityId);
      if (!(await canEdit(tx, u, type, record))) throw forbidden("You can view this record but not edit it");
      const defs = (await tx.selectFrom("customFieldDefinitions").select(["id", "key", "label", "fieldType", "options", "isRequired"])
        .where("organizationId", "=", u.organizationId).where("entityType", "=", type).execute()) as Definition[];
      const unknown = Object.keys(values).filter((k) => !defs.some((d) => d.key === k));
      if (unknown.length) throw new AppError(400, "VALIDATION_ERROR", `Unknown custom field(s): ${unknown.join(", ")}`);
      for (const [key, value] of Object.entries(values)) {
        const def = defs.find((d) => d.key === key)!;
        if (value === null) {
          if (def.isRequired) throw new AppError(400, "VALIDATION_ERROR", "Invalid custom field value", [{ field: key, message: "is required" }]);
          await tx.deleteFrom("customFieldValues").where("definitionId", "=", def.id).where("entityId", "=", entityId).execute();
          continue;
        }
        const typed = typedValue(def, value);
        const cleared = { valueText: null, valueNumber: null, valueDate: null, valueBoolean: null, ...typed, updatedAt: new Date() };
        await tx.insertInto("customFieldValues").values({ definitionId: def.id, entityId, ...cleared })
          .onConflict((oc) => oc.columns(["definitionId", "entityId"]).doUpdateSet(cleared)).execute();
      }
      await audit(tx, req, { action: "UPDATE", entityType: type, entityId, changes: { customFields: values } });
    });
    res.json({ data: await readCustomValues(db, u.organizationId, type, entityId) });
  });

  return r;
}

// =============================================================== sharing
const shareSchema = z.object({
  entityType: z.enum(RECORD_TYPES),
  entityId: fields.uuid,
  userId: fields.uuid.optional(),
  teamId: fields.uuid.optional(),
  access: z.enum(["READ", "EDIT"]).default("READ"),
}).refine((s) => Boolean(s.userId) !== Boolean(s.teamId), { message: "share with exactly one of userId or teamId", path: ["userId"] });

/** Only someone who may edit the record (owner, manager, admin, EDIT-share holder) may share it. */
function assertCanShare(u: AuthUser, record: { ownerId: string | null }) {
  assertPermission(u, "share:write");
  if (u.role === "ADMIN" || u.role === "SALES_MANAGER" || record.ownerId === u.id) return;
  throw forbidden("Only the record owner, a manager or an admin can share this record");
}

export function sharesRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    const q = parse(z.object({ entityType: z.enum(RECORD_TYPES), entityId: fields.uuid }), req.query, "query");
    assertPermission(u, readPermission[q.entityType]);
    await loadVisibleRecord(db, u, q.entityType, q.entityId);
    const rows = await db.selectFrom("recordShares as s").leftJoin("users", "users.id", "s.sharedWithUserId").leftJoin("teams", "teams.id", "s.sharedWithTeamId")
      .selectAll("s").select(["users.fullName as userName", "teams.name as teamName"])
      .where("s.organizationId", "=", u.organizationId).where("s.entityType", "=", q.entityType).where("s.entityId", "=", q.entityId).orderBy("s.createdAt").execute();
    res.json({ data: rows });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    const body = parse(shareSchema, req.body);
    const share = await db.transaction().execute(async (tx) => {
      const record = await loadVisibleRecord(tx, u, body.entityType, body.entityId);
      assertCanShare(u, record);
      if (body.userId) {
        if (body.userId === record.ownerId) throw new AppError(400, "VALIDATION_ERROR", "The owner already has access");
        const target = await tx.selectFrom("users").select("id").where("id", "=", body.userId).where("organizationId", "=", u.organizationId).where("isActive", "=", true).executeTakeFirst();
        if (!target) throw new AppError(400, "VALIDATION_ERROR", "User not found", [{ field: "userId", message: "unknown user in your organization" }]);
      } else {
        const team = await tx.selectFrom("teams").select("id").where("id", "=", body.teamId!).where("organizationId", "=", u.organizationId).executeTakeFirst();
        if (!team) throw new AppError(400, "VALIDATION_ERROR", "Team not found", [{ field: "teamId", message: "unknown team in your organization" }]);
      }
      const existing = await tx.selectFrom("recordShares").select("id").where("entityType", "=", body.entityType).where("entityId", "=", body.entityId)
        .where(body.userId ? "sharedWithUserId" : "sharedWithTeamId", "=", (body.userId ?? body.teamId)!).executeTakeFirst();
      const row = existing
        ? await tx.updateTable("recordShares").set({ access: body.access }).where("id", "=", existing.id).returningAll().executeTakeFirstOrThrow()
        : await tx.insertInto("recordShares").values({
            organizationId: u.organizationId, entityType: body.entityType, entityId: body.entityId,
            sharedWithUserId: body.userId ?? null, sharedWithTeamId: body.teamId ?? null, access: body.access, createdById: u.id,
          }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "LINK", entityType: body.entityType, entityId: body.entityId, changes: { share: { userId: body.userId, teamId: body.teamId, access: body.access, updated: Boolean(existing) } } });
      return { row, updated: Boolean(existing) };
    });
    res.status(share.updated ? 200 : 201).json({ data: share.row });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    const id = parse(uuidParam, req.params.id, "id");
    await db.transaction().execute(async (tx) => {
      const share = await tx.selectFrom("recordShares").selectAll().where("id", "=", id).where("organizationId", "=", u.organizationId).executeTakeFirst();
      if (!share || !(RECORD_TYPES as readonly string[]).includes(share.entityType)) throw notFound("Share");
      const record = await loadVisibleRecord(tx, u, share.entityType as RecordType, share.entityId);
      if (share.createdById !== u.id) assertCanShare(u, record);
      await tx.deleteFrom("recordShares").where("id", "=", id).execute();
      await audit(tx, req, { action: "UNLINK", entityType: share.entityType, entityId: share.entityId, changes: { shareId: id } });
    });
    res.status(204).end();
  });

  return r;
}

// =============================================================== audit log viewer
export function auditLogRouter(db: Database): Router {
  const r = Router();
  const q = paginationQuery.extend({
    entityType: z.string().max(40).optional(),
    entityId: fields.uuid.optional(),
    actorId: fields.uuid.optional(),
    action: z.string().max(60).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  });
  r.get("/", async (req, res) => {
    const u = currentUser(req);
    if (u.role !== "ADMIN") throw forbidden("Only administrators can view the audit log");
    const p = parse(q, req.query, "query");
    let b = db.selectFrom("auditLogs as a").where("a.organizationId", "=", u.organizationId);
    if (p.entityType) b = b.where("a.entityType", "=", p.entityType.toUpperCase());
    if (p.entityId) b = b.where("a.entityId", "=", p.entityId);
    if (p.actorId) b = b.where("a.actorId", "=", p.actorId);
    if (p.action) b = b.where("a.action", "=", p.action.toUpperCase());
    if (p.from) b = b.where("a.createdAt", ">=", p.from);
    if (p.to) b = b.where("a.createdAt", "<=", p.to);
    const [rows, total] = await Promise.all([
      b.leftJoin("users", "users.id", "a.actorId").selectAll("a").select("users.fullName as actorName")
        .orderBy("a.createdAt", "desc").orderBy("a.id", "desc").limit(p.pageSize).offset((p.page - 1) * p.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    // Viewing the audit trail is itself audited.
    await audit(db, req, { action: "SENSITIVE_READ", entityType: "AUDIT_LOG", changes: { filters: { ...p, page: undefined, pageSize: undefined } } });
    res.json({ data: rows, meta: pageMeta(p.page, p.pageSize, Number(total.n)) });
  });
  return r;
}
