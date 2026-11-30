import { Router } from "express";
import { z } from "zod";
import { assertPermission, type AuthUser } from "../access/context.js";
import { resetExecutionForRetry } from "../automation/engine.js";
import { actionSchema, ACTIONS_FOR_ENTITY, ENTITY_FOR_TRIGGER, workflowSchema } from "../automation/schema.js";
import type { Database, DbOrTx } from "../db/index.js";
import { audit, diff } from "../lib/audit.js";
import { AppError, notFound } from "../lib/errors.js";
import { pageMeta, paginationQuery, parse, uuidParam } from "../lib/http.js";
import { currentUser } from "../middleware/core.js";

type WorkflowInput = z.infer<typeof workflowSchema>;

/** Checks Zod cannot do: action fits the trigger's record type; referenced users exist in this org. */
async function assertWorkflowMakesSense(db: DbOrTx, u: AuthUser, wf: Pick<WorkflowInput, "trigger" | "actions">) {
  const entity = ENTITY_FOR_TRIGGER[wf.trigger];
  const allowed = ACTIONS_FOR_ENTITY[entity]!;
  const problems: { field: string; message: string }[] = [];
  wf.actions.forEach((a, i) => {
    if (!allowed.includes(a.type)) problems.push({ field: `actions.${i}.type`, message: `${a.type} cannot run on a ${entity.toLowerCase()} (trigger ${wf.trigger})` });
  });
  const userIds = wf.actions.flatMap((a) => (a.type === "assign_owner" ? [a.userId] : a.type === "create_task" && a.assignTo !== "owner" ? [a.assignTo] : []));
  for (const id of new Set(userIds)) {
    const ok = await db.selectFrom("users").select("role").where("id", "=", id).where("organizationId", "=", u.organizationId).where("isActive", "=", true).executeTakeFirst();
    if (!ok) problems.push({ field: "actions", message: `user ${id} is not an active user in your organization` });
    else if (ok.role !== "SALES_REP" && ok.role !== "SALES_MANAGER") problems.push({ field: "actions", message: `user ${id} is not a sales user` });
  }
  if (problems.length) throw new AppError(400, "VALIDATION_ERROR", "Workflow is not valid", problems);
}

async function loadWorkflow(db: DbOrTx, u: AuthUser, id: string) {
  const wf = await db.selectFrom("workflows").selectAll().where("id", "=", id).where("organizationId", "=", u.organizationId).executeTakeFirst();
  if (!wf) throw notFound("Workflow");
  return wf;
}

export function workflowsRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "workflow:read");
    const rows = await db.selectFrom("workflows").selectAll().where("organizationId", "=", u.organizationId).orderBy("name").execute();
    const stats = rows.length
      ? await db.selectFrom("workflowExecutions").select(["workflowId", "status", (eb) => eb.fn.countAll<string>().as("n")])
          .where("workflowId", "in", rows.map((w) => w.id)).groupBy(["workflowId", "status"]).execute()
      : [];
    res.json({
      data: rows.map((w) => ({
        ...w,
        executionCounts: Object.fromEntries(stats.filter((s) => s.workflowId === w.id).map((s) => [s.status, Number(s.n)])),
      })),
    });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "workflow:read");
    res.json({ data: await loadWorkflow(db, u, parse(uuidParam, req.params.id, "id")) });
  });

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "workflow:write");
    const body = parse(workflowSchema, req.body);
    await assertWorkflowMakesSense(db, u, body);
    const wf = await db.transaction().execute(async (tx) => {
      const row = await tx.insertInto("workflows").values({
        organizationId: u.organizationId, name: body.name, trigger: body.trigger,
        conditions: JSON.stringify(body.conditions), actions: JSON.stringify(body.actions),
        isActive: body.isActive, maxExecutionsPerRecord: body.maxExecutionsPerRecord, createdById: u.id,
      }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "CREATE", entityType: "WORKFLOW", entityId: row.id });
      return row;
    });
    res.status(201).location(`/api/v1/workflows/${wf.id}`).json({ data: wf });
  });

  r.patch("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "workflow:write");
    const id = parse(uuidParam, req.params.id, "id");
    const changes = parse(workflowSchema.partial().strict(), req.body);
    const updated = await db.transaction().execute(async (tx) => {
      const before = await loadWorkflow(tx, u, id);
      // Stored configs may predate today's defaults (seed data, older versions): normalize them first.
      const stored = actionSchema.array().safeParse(before.actions);
      if (!changes.actions && !stored.success) throw new AppError(400, "VALIDATION_ERROR", "Stored actions are invalid; send a corrected `actions` list");
      const merged = { trigger: changes.trigger ?? before.trigger, actions: changes.actions ?? (stored.success ? stored.data : []) };
      await assertWorkflowMakesSense(tx, u, merged);
      const set: Record<string, unknown> = { ...changes, updatedAt: new Date() };
      if (changes.conditions) set.conditions = JSON.stringify(changes.conditions);
      if (changes.actions) set.actions = JSON.stringify(changes.actions);
      const row = await tx.updateTable("workflows").set(set).where("id", "=", id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "UPDATE", entityType: "WORKFLOW", entityId: id, changes: diff(before, changes) });
      return row;
    });
    res.json({ data: updated });
  });

  r.delete("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "workflow:write");
    const id = parse(uuidParam, req.params.id, "id");
    // Workflows with history are deactivated, not deleted, so execution history is preserved.
    await db.transaction().execute(async (tx) => {
      await loadWorkflow(tx, u, id);
      const hasHistory = await tx.selectFrom("workflowExecutions").select("id").where("workflowId", "=", id).executeTakeFirst();
      if (hasHistory) await tx.updateTable("workflows").set({ isActive: false, updatedAt: new Date() }).where("id", "=", id).execute();
      else await tx.deleteFrom("workflows").where("id", "=", id).execute();
      await audit(tx, req, { action: "DELETE", entityType: "WORKFLOW", entityId: id, changes: { deactivatedOnly: Boolean(hasHistory) } });
    });
    res.status(204).end();
  });

  return r;
}

/** Execution history, failure log and manual retry. */
export function executionsRouter(db: Database): Router {
  const r = Router();
  const listQuery = paginationQuery.extend({
    status: z.enum(["PENDING", "RUNNING", "SUCCEEDED", "FAILED", "SKIPPED", "DEAD"]).optional(),
    workflowId: z.string().uuid().optional(),
    entityId: z.string().uuid().optional(),
  });

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "workflow:read");
    const q = parse(listQuery, req.query, "query");
    let b = db.selectFrom("workflowExecutions as e").innerJoin("workflows as w", "w.id", "e.workflowId").where("e.organizationId", "=", u.organizationId);
    if (q.status) b = b.where("e.status", "=", q.status);
    if (q.workflowId) b = b.where("e.workflowId", "=", q.workflowId);
    if (q.entityId) b = b.where("e.entityId", "=", q.entityId);
    const [rows, total] = await Promise.all([
      b.selectAll("e").select("w.name as workflowName").orderBy("e.createdAt", "desc").orderBy("e.id").limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows, meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "workflow:read");
    const id = parse(uuidParam, req.params.id, "id");
    const row = await db.selectFrom("workflowExecutions as e").innerJoin("workflows as w", "w.id", "e.workflowId")
      .innerJoin("domainEvents as ev", "ev.id", "e.eventId")
      .selectAll("e").select(["w.name as workflowName", "ev.trigger", "ev.causationDepth", "ev.payload as eventPayload"])
      .where("e.id", "=", id).where("e.organizationId", "=", u.organizationId).executeTakeFirst();
    if (!row) throw notFound("Execution");
    res.json({ data: row });
  });

  r.post("/:id/retry", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "workflow:write");
    const id = parse(uuidParam, req.params.id, "id");
    const row = await db.transaction().execute(async (tx) => {
      const reset = await resetExecutionForRetry(tx, id, u.organizationId);
      if (!reset) {
        const exists = await tx.selectFrom("workflowExecutions").select("status").where("id", "=", id).where("organizationId", "=", u.organizationId).executeTakeFirst();
        if (!exists) throw notFound("Execution");
        throw new AppError(409, "INVALID_TRANSITION", `Only FAILED or DEAD executions can be retried (this one is ${exists.status})`);
      }
      await audit(tx, req, { action: "UPDATE", entityType: "WORKFLOW_EXECUTION", entityId: id, changes: { manualRetry: true } });
      return reset;
    });
    res.status(202).json({ data: row, message: "Queued for retry; the worker will pick it up within a few seconds." });
  });

  return r;
}
