import { Router } from "express";
import { sql, type Expression, type SqlBool } from "kysely";
import { z } from "zod";
import { assertPermission, type AuthUser } from "../access/context.js";
import { contactVisibility, leadVisibility, opportunityVisibility } from "../access/policy.js";
import type { Database, DbOrTx } from "../db/index.js";
import { audit, diff } from "../lib/audit.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { pageMeta, paginationQuery, parse, parseSort, uuidParam } from "../lib/http.js";
import { fields } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";

const STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"] as const;
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

/** Assignee, creator, managers of the assignee's team, and admins can see a task. */
export function taskVisibility(u: AuthUser, alias = "tasks"): Expression<SqlBool> {
  if (u.role === "ADMIN") return sql<SqlBool>`true`;
  const t = sql.raw(alias);
  const parts = [sql<SqlBool>`${t}.assignee_id = ${u.id}::uuid`, sql<SqlBool>`${t}.created_by_id = ${u.id}::uuid`];
  if (u.managedTeamIds.length) {
    parts.push(sql<SqlBool>`${t}.assignee_id IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id = ANY(${u.managedTeamIds}::uuid[]))`);
  }
  return sql<SqlBool>`(${sql.join(parts, sql` OR `)})`;
}

async function loadVisibleTask(db: DbOrTx, u: AuthUser, id: string) {
  const t = await db.selectFrom("tasks").selectAll().where("id", "=", id).where("organizationId", "=", u.organizationId).where(taskVisibility(u)).executeTakeFirst();
  if (!t) throw notFound("Task");
  return t;
}

/** Reps assign only to themselves; managers to members of their teams; admins to anyone in the org. */
async function assertAssignee(db: DbOrTx, u: AuthUser, assigneeId: string) {
  const a = await db.selectFrom("users").select(["id", "role"]).where("id", "=", assigneeId).where("organizationId", "=", u.organizationId).where("isActive", "=", true).executeTakeFirst();
  if (!a) throw new AppError(400, "VALIDATION_ERROR", "Assignee must be an active user in your organization", [{ field: "assigneeId", message: "unknown user" }]);
  if (assigneeId === u.id || u.role === "ADMIN") return;
  if (u.role === "SALES_MANAGER" && u.managedTeamIds.length) {
    const inTeam = await db.selectFrom("teamMembers").select("userId").where("userId", "=", assigneeId).where("teamId", "in", u.managedTeamIds).executeTakeFirst();
    if (inTeam) return;
  }
  throw forbidden("You can only assign tasks to yourself (managers: to their team)");
}

async function assertLinksVisible(db: DbOrTx, u: AuthUser, b: { leadId?: string | null; contactId?: string | null; opportunityId?: string | null }) {
  if (b.leadId && !(await db.selectFrom("leads").select("id").where("id", "=", b.leadId).where("organizationId", "=", u.organizationId).where(leadVisibility(u)).executeTakeFirst()))
    throw new AppError(400, "VALIDATION_ERROR", "Lead not found", [{ field: "leadId", message: "unknown or not visible" }]);
  if (b.contactId && !(await db.selectFrom("contacts").select("id").where("id", "=", b.contactId).where("organizationId", "=", u.organizationId).where(contactVisibility(u)).executeTakeFirst()))
    throw new AppError(400, "VALIDATION_ERROR", "Contact not found", [{ field: "contactId", message: "unknown or not visible" }]);
  if (b.opportunityId && !(await db.selectFrom("opportunities").select("id").where("id", "=", b.opportunityId).where("organizationId", "=", u.organizationId).where(opportunityVisibility(u)).executeTakeFirst()))
    throw new AppError(400, "VALIDATION_ERROR", "Opportunity not found", [{ field: "opportunityId", message: "unknown or not visible" }]);
}

const base = z.object({
  title: fields.name(200),
  description: z.string().max(5000).nullish(),
  dueAt: z.coerce.date().nullish(),
  remindAt: z.coerce.date().nullish(),
  priority: z.enum(PRIORITIES).default("MEDIUM"),
  assigneeId: fields.uuid.optional(),
  leadId: fields.uuid.nullish(),
  contactId: fields.uuid.nullish(),
  opportunityId: fields.uuid.nullish(),
});
const remindBeforeDue = (b: { remindAt?: Date | null; dueAt?: Date | null }) => !b.remindAt || !b.dueAt || b.remindAt <= b.dueAt;
const createSchema = base.refine(remindBeforeDue, { message: "remindAt must be before dueAt", path: ["remindAt"] });
const updateSchema = base.partial().extend({ status: z.enum(STATUSES).optional() }).strict().refine(remindBeforeDue, { message: "remindAt must be before dueAt", path: ["remindAt"] });
const listQuery = paginationQuery.extend({
  status: z.string().optional(),
  priority: z.enum(PRIORITIES).optional(),
  assigneeId: z.union([z.literal("me"), z.string().uuid()]).optional(),
  overdue: z.enum(["true", "false"]).optional(),
  dueBefore: z.coerce.date().optional(),
  opportunityId: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
});
const SORTABLE = ["dueAt", "createdAt", "priority", "title"] as const;
const OPEN_STATES = ["OPEN", "IN_PROGRESS"] as const;

export function tasksRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "task:read");
    const q = parse(listQuery, req.query, "query");
    const sort = parseSort(q.sort, SORTABLE, { column: "dueAt", direction: "asc" });
    let b = db.selectFrom("tasks").where("tasks.organizationId", "=", u.organizationId).where(taskVisibility(u));
    if (q.status) {
      const s = q.status.split(",").map((x) => x.trim().toUpperCase());
      const bad = s.filter((x) => !(STATUSES as readonly string[]).includes(x));
      if (bad.length) throw new AppError(400, "VALIDATION_ERROR", `Unknown status: ${bad.join(", ")}`);
      b = b.where("tasks.status", "in", s as (typeof STATUSES)[number][]);
    }
    if (q.priority) b = b.where("tasks.priority", "=", q.priority);
    if (q.assigneeId) b = b.where("tasks.assigneeId", "=", q.assigneeId === "me" ? u.id : q.assigneeId);
    if (q.overdue === "true") b = b.where("tasks.status", "in", [...OPEN_STATES]).where("tasks.dueAt", "<", new Date());
    if (q.dueBefore) b = b.where("tasks.dueAt", "<=", q.dueBefore);
    if (q.opportunityId) b = b.where("tasks.opportunityId", "=", q.opportunityId);
    if (q.leadId) b = b.where("tasks.leadId", "=", q.leadId);
    const [rows, total] = await Promise.all([
      b.leftJoin("users", "users.id", "tasks.assigneeId").selectAll("tasks").select("users.fullName as assigneeName")
        .select(sql<boolean>`tasks.status IN ('OPEN','IN_PROGRESS') AND tasks.due_at < now()`.as("isOverdue"))
        .orderBy(`tasks.${sort.column}`, (ob) => (sort.direction === "asc" ? ob.asc() : ob.desc()).nullsLast()).orderBy("tasks.id")
        .limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows, meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  /** Reminders due now for the current user (the web app polls this; the worker also emails them). */
  r.get("/reminders/due", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "task:read");
    const rows = await db.selectFrom("tasks").selectAll().where("organizationId", "=", u.organizationId).where("assigneeId", "=", u.id)
      .where("status", "in", [...OPEN_STATES]).where("remindAt", "<=", new Date()).orderBy("remindAt").limit(50).execute();
    res.json({ data: rows });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "task:read");
    res.json({ data: await loadVisibleTask(db, u, parse(uuidParam, req.params.id, "id")) });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "task:write");
    const body = parse(createSchema, req.body);
    const assigneeId = body.assigneeId ?? u.id;
    const task = await db.transaction().execute(async (tx) => {
      await assertAssignee(tx, u, assigneeId);
      await assertLinksVisible(tx, u, body);
      const t = await tx.insertInto("tasks").values({
        organizationId: u.organizationId, assigneeId, createdById: u.id, title: body.title, description: body.description ?? null,
        dueAt: body.dueAt ?? null, remindAt: body.remindAt ?? null, priority: body.priority,
        leadId: body.leadId ?? null, contactId: body.contactId ?? null, opportunityId: body.opportunityId ?? null,
      }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "CREATE", entityType: "TASK", entityId: t.id });
      return t;
    });
    res.status(201).location(`/api/v1/tasks/${task.id}`).json({ data: task });
  });

  r.patch("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "task:write");
    const id = parse(uuidParam, req.params.id, "id");
    const changes = parse(updateSchema, req.body);
    const updated = await db.transaction().execute(async (tx) => {
      const before = await loadVisibleTask(tx, u, id);
      const set: Record<string, unknown> = { ...changes, updatedAt: new Date() };
      if (changes.assigneeId && changes.assigneeId !== before.assigneeId) await assertAssignee(tx, u, changes.assigneeId);
      await assertLinksVisible(tx, u, changes);
      if (changes.status && changes.status !== before.status) {
        set.completedAt = changes.status === "DONE" ? new Date() : null; // reopening clears completion
        if (changes.status === "OPEN" || changes.status === "IN_PROGRESS") set.overdueNotifiedAt = null;
      }
      if (changes.dueAt !== undefined) set.overdueNotifiedAt = null; // a new due date can become overdue again
      const after = await tx.updateTable("tasks").set(set).where("id", "=", id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "UPDATE", entityType: "TASK", entityId: id, changes: diff(before, changes) });
      return after;
    });
    res.json({ data: updated });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "task:write");
    const id = parse(uuidParam, req.params.id, "id");
    await db.transaction().execute(async (tx) => {
      const t = await loadVisibleTask(tx, u, id);
      if (t.createdById !== u.id && t.assigneeId !== u.id && u.role !== "ADMIN" && u.role !== "SALES_MANAGER") throw forbidden();
      await tx.deleteFrom("tasks").where("id", "=", id).execute();
      await audit(tx, req, { action: "DELETE", entityType: "TASK", entityId: id, changes: { title: t.title } });
    });
    res.status(204).end();
  });

  return r;
}
