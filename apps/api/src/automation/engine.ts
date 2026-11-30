/**
 * Workflow automation engine (Assessment 07). Plain database logic — no Redis here —
 * so every rule is unit-testable. The worker (src/worker.ts) only schedules these calls.
 *
 * Lifecycle
 *   API change ──(same tx)──▶ domain_events row
 *   dispatchEvents():  event ──▶ workflow_executions rows (PENDING, idempotency key per workflow+event[+action])
 *   runExecution():    lock row ▶ run actions ▶ mark SUCCEEDED — ONE transaction, so a retry can never
 *                      apply the same action twice. On error: attempts+1, FAILED (retry) or DEAD.
 *
 * Safeguards: causation depth limit (loops), per-record execution cap, attempt limit, consent check.
 */
import { sql } from "kysely";
import type { Database, Tx } from "../db/index.js";
import { emitEvent, MAX_CAUSATION_DEPTH, type EventCause } from "./events.js";
import { actionSchema, conditionSchema, ENTITY_FOR_TRIGGER, type Action, type Condition } from "./schema.js";

export class NonRetryableError extends Error {
  override name = "NonRetryableError";
}

/** Retry schedule lives in the database (run_at), so there is one source of truth: base × 4^n → 5 s, 20 s, 80 s, … */
export const retryConfig = { baseMs: Number(process.env.AUTOMATION_RETRY_BASE_MS ?? 5_000) };

/** Test seam: lets tests simulate a transient failure inside an action. Never set in production code. */
export const engineTestHooks: { beforeAction?: (a: Action) => void | Promise<void> } = {};

type Snapshot = Record<string, unknown> & { id: string; organizationId: string; ownerId: string | null };

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** Load the record a workflow is about, with a few derived fields useful in conditions. */
export async function loadSnapshot(db: Database | Tx, entityType: string, id: string): Promise<Snapshot | null> {
  switch (entityType) {
    case "LEAD": {
      const r = await db.selectFrom("leads").leftJoin("users", "users.id", "leads.ownerId")
        .selectAll("leads").select(["users.role as ownerRole", "users.email as ownerEmail"])
        .where("leads.id", "=", id).where("leads.deletedAt", "is", null).executeTakeFirst();
      return r ? { ...r, ownerTeamId: r.teamId } : null;
    }
    case "OPPORTUNITY": {
      const r = await db.selectFrom("opportunities").innerJoin("pipelineStages as st", "st.id", "opportunities.stageId")
        .leftJoin("users", "users.id", "opportunities.ownerId")
        .selectAll("opportunities").select(["st.name as stageName", "st.stageType", "users.email as ownerEmail"])
        .where("opportunities.id", "=", id).where("opportunities.deletedAt", "is", null).executeTakeFirst();
      return r ? { ...r, amount: Number(r.amount), ownerTeamId: r.teamId } : null;
    }
    case "TASK": {
      const r = await db.selectFrom("tasks").leftJoin("users", "users.id", "tasks.assigneeId")
        .selectAll("tasks").select("users.email as ownerEmail").where("tasks.id", "=", id).executeTakeFirst();
      return r ? { ...r, ownerId: r.assigneeId } : null;
    }
    case "ACTIVITY": {
      const r = await db.selectFrom("activities").leftJoin("users", "users.id", "activities.ownerId")
        .selectAll("activities").select("users.email as ownerEmail").where("activities.id", "=", id).executeTakeFirst();
      return r ?? null;
    }
    default:
      return null;
  }
}

/** Evaluate one condition. Field names may be snake_case (stored config) or camelCase. */
export function evaluateCondition(c: Condition, record: Record<string, unknown>): boolean {
  const raw = record[camel(c.field)] ?? record[c.field];
  const v = raw instanceof Date ? raw.toISOString() : raw;
  const empty = v === null || v === undefined || v === "";
  switch (c.op) {
    case "is_empty": return empty;
    case "is_not_empty": return !empty;
    case "eq": return c.value === null ? empty : v === c.value || String(v) === String(c.value);
    case "neq": return c.value === null ? !empty : String(v) !== String(c.value);
    case "gt": return typeof v === "number" && v > c.value;
    case "gte": return typeof v === "number" && v >= c.value;
    case "lt": return typeof v === "number" && v < c.value;
    case "lte": return typeof v === "number" && v <= c.value;
    case "in": return !empty && c.value.map(String).includes(String(v));
    case "not_in": return empty || !c.value.map(String).includes(String(v));
    case "contains": return typeof v === "string" && v.toLowerCase().includes(c.value.toLowerCase());
  }
}

export interface ScheduledExecution { id: string; runAt: Date; }

/**
 * Turn undispatched events into executions. Uses FOR UPDATE SKIP LOCKED so several
 * worker processes can run this at the same time without handling an event twice.
 */
export async function dispatchEvents(db: Database, limit = 100): Promise<ScheduledExecution[]> {
  return db.transaction().execute(async (tx) => {
    const events = await tx.selectFrom("domainEvents").selectAll().where("dispatchedAt", "is", null)
      .orderBy("createdAt").limit(limit).forUpdate().skipLocked().execute();
    const scheduled: ScheduledExecution[] = [];
    for (const event of events) {
      scheduled.push(...(await planEvent(tx, event)));
      await tx.updateTable("domainEvents").set({ dispatchedAt: new Date() }).where("id", "=", event.id).execute();
    }
    return scheduled;
  });
}

type EventRow = Awaited<ReturnType<typeof loadEvent>>;
const loadEvent = (tx: Tx, id: string) => tx.selectFrom("domainEvents").selectAll().where("id", "=", id).executeTakeFirstOrThrow();

async function planEvent(tx: Tx, event: EventRow): Promise<ScheduledExecution[]> {
  const workflows = await tx.selectFrom("workflows").selectAll()
    .where("organizationId", "=", event.organizationId).where("trigger", "=", event.trigger).where("isActive", "=", true)
    .orderBy("createdAt").execute();
  if (!workflows.length) return [];

  const insertSkipped = (workflowId: string, reason: string) =>
    tx.insertInto("workflowExecutions").values({
      organizationId: event.organizationId, workflowId, eventId: event.id, entityId: event.entityId,
      idempotencyKey: `${workflowId}:${event.id}`, status: "SKIPPED", lastError: reason, finishedAt: new Date(),
    }).onConflict((oc) => oc.column("idempotencyKey").doNothing()).execute();

  // Loop prevention: an action-caused event chain may only go MAX_CAUSATION_DEPTH deep.
  if (event.causationDepth >= MAX_CAUSATION_DEPTH) {
    for (const wf of workflows) await insertSkipped(wf.id, `loop prevention: causation depth ${event.causationDepth} reached limit ${MAX_CAUSATION_DEPTH}`);
    return [];
  }

  const record = await loadSnapshot(tx, ENTITY_FOR_TRIGGER[event.trigger], event.entityId);
  if (!record) return [];
  const context = { ...record, ...(event.payload as Record<string, unknown>) };

  const scheduled: ScheduledExecution[] = [];
  for (const wf of workflows) {
    const conditions = conditionSchema.array().safeParse(wf.conditions);
    const actions = actionSchema.array().safeParse(wf.actions);
    if (!conditions.success || !actions.success) {
      await insertSkipped(wf.id, "workflow configuration is invalid; fix and re-save the workflow");
      continue;
    }
    if (!conditions.data.every((c) => evaluateCondition(c, context))) continue;

    // Per-record cap (second loop safeguard + protects against runaway rules).
    const runs = await tx.selectFrom("workflowExecutions").select(sql<string>`count(DISTINCT event_id)`.as("n"))
      .where("workflowId", "=", wf.id).where("entityId", "=", event.entityId).where("status", "!=", "SKIPPED").executeTakeFirstOrThrow();
    if (Number(runs.n) >= wf.maxExecutionsPerRecord) {
      await insertSkipped(wf.id, `max executions per record (${wf.maxExecutionsPerRecord}) reached`);
      continue;
    }

    // Immediate actions run together, in order, in one execution. Delayed actions get their own.
    const immediate = actions.data.filter((a) => !("delayMinutes" in a && a.delayMinutes));
    const delayed = actions.data.map((a, i) => ({ a, i })).filter(({ a }) => "delayMinutes" in a && a.delayMinutes);
    const groups: { key: string; actions: Action[]; runAt: Date }[] = [];
    if (immediate.length) groups.push({ key: `${wf.id}:${event.id}`, actions: immediate, runAt: new Date() });
    for (const { a, i } of delayed) {
      groups.push({ key: `${wf.id}:${event.id}:${i}`, actions: [a], runAt: new Date(Date.now() + (a as { delayMinutes: number }).delayMinutes * 60_000) });
    }
    for (const g of groups) {
      const row = await tx.insertInto("workflowExecutions").values({
        organizationId: event.organizationId, workflowId: wf.id, eventId: event.id, entityId: event.entityId,
        idempotencyKey: g.key, status: "PENDING", runAt: g.runAt, result: JSON.stringify({ actions: g.actions }),
      }).onConflict((oc) => oc.column("idempotencyKey").doNothing()).returning(["id", "runAt"]).executeTakeFirst();
      if (row) scheduled.push({ id: row.id, runAt: row.runAt });
    }
  }
  return scheduled;
}

export type RunOutcome =
  | { status: "SUCCEEDED"; results: unknown[] }
  | { status: "ALREADY_DONE" }
  | { status: "NOT_DUE"; runAt: Date }
  | { status: "FAILED"; error: string; attempts: number; retryAt: Date }
  | { status: "DEAD"; error: string; attempts: number };

/** Run one execution. Safe to call any number of times for the same id. */
export async function runExecution(db: Database, executionId: string, now = new Date()): Promise<RunOutcome> {
  try {
    return await db.transaction().execute(async (tx) => {
      const ex = await tx.selectFrom("workflowExecutions").selectAll().where("id", "=", executionId).forUpdate().executeTakeFirst();
      if (!ex || ex.status === "SUCCEEDED" || ex.status === "SKIPPED" || ex.status === "DEAD") return { status: "ALREADY_DONE" } as const;
      if (ex.runAt > now) return { status: "NOT_DUE", runAt: ex.runAt } as const;

      const event = await loadEvent(tx, ex.eventId);
      const entityType = ENTITY_FOR_TRIGGER[event.trigger];
      const record = await loadSnapshot(tx, entityType, ex.entityId);
      if (!record) throw new NonRetryableError(`${entityType.toLowerCase()} ${ex.entityId} no longer exists`);
      const parsed = actionSchema.array().safeParse((ex.result as { actions?: unknown } | null)?.actions);
      if (!parsed.success) throw new NonRetryableError("stored actions are invalid");

      const cause: EventCause = { causationDepth: event.causationDepth + 1, causedByExecutionId: ex.id };
      const results: unknown[] = [];
      for (const action of parsed.data) {
        await engineTestHooks.beforeAction?.(action);
        results.push(await performAction(tx, { action, record, entityType, executionId: ex.id, workflowId: ex.workflowId, cause, now }));
      }
      await tx.updateTable("workflowExecutions").set({
        status: "SUCCEEDED", attempts: ex.attempts + 1, startedAt: ex.startedAt ?? now, finishedAt: new Date(), lastError: null,
        result: JSON.stringify({ actions: parsed.data, results }),
      }).where("id", "=", ex.id).execute();
      return { status: "SUCCEEDED", results } as const;
    });
  } catch (err) {
    // The action transaction rolled back. Record the failure in a separate, small transaction.
    const message = (err as Error).message.slice(0, 1000);
    const nonRetryable = err instanceof NonRetryableError;
    const row = await db.updateTable("workflowExecutions")
      .set((eb) => ({
        attempts: eb("attempts", "+", 1),
        lastError: message,
        startedAt: eb.fn.coalesce("startedAt", sql<Date>`now()`),
        status: nonRetryable ? "DEAD" : sql`CASE WHEN attempts + 1 >= max_attempts THEN 'DEAD' ELSE 'FAILED' END::"ExecutionStatus"`,
        finishedAt: nonRetryable ? new Date() : sql`CASE WHEN attempts + 1 >= max_attempts THEN now() ELSE NULL END`,
        // next try: base * 4^(attempts) after now  (attempts here is the value BEFORE this failure)
        runAt: sql`now() + (${retryConfig.baseMs}::int * power(4, attempts)) * interval '1 millisecond'`,
      }))
      .where("id", "=", executionId).where("status", "in", ["PENDING", "RUNNING", "FAILED"])
      .returning(["status", "attempts", "runAt"]).executeTakeFirst();
    if (!row) return { status: "ALREADY_DONE" };
    if (row.status === "DEAD") return { status: "DEAD", error: message, attempts: row.attempts };
    return { status: "FAILED", error: message, attempts: row.attempts, retryAt: row.runAt };
  }
}

interface ActionCtx {
  action: Action;
  record: Snapshot;
  entityType: "LEAD" | "OPPORTUNITY" | "TASK" | "ACTIVITY";
  executionId: string;
  workflowId: string;
  cause: EventCause;
  now: Date;
}

async function auditAutomation(tx: Tx, c: ActionCtx, action: string, changes: unknown) {
  await tx.insertInto("auditLogs").values({
    organizationId: c.record.organizationId, actorId: null, action, entityType: c.entityType, entityId: c.record.id,
    changes: JSON.stringify({ by: "automation", workflowId: c.workflowId, executionId: c.executionId, ...((changes as object) ?? {}) }),
  }).execute();
}

async function activeSalesUser(tx: Tx, orgId: string, userId: string) {
  const u = await tx.selectFrom("users").select(["id", "role", "email"]).where("id", "=", userId).where("organizationId", "=", orgId).where("isActive", "=", true).executeTakeFirst();
  if (!u) throw new NonRetryableError(`user ${userId} is not an active user in this organization`);
  return u;
}

async function performAction(tx: Tx, c: ActionCtx): Promise<unknown> {
  const { action: a, record: r } = c;
  const org = r.organizationId;

  const resolveOwner = async (assignTo: "owner" | string) => {
    const id = assignTo === "owner" ? r.ownerId : assignTo;
    if (!id) throw new NonRetryableError("record has no owner to assign the task to");
    await activeSalesUser(tx, org, id);
    return id;
  };
  const linkFor = () => ({
    leadId: c.entityType === "LEAD" ? r.id : ((r.leadId as string | null) ?? null),
    opportunityId: c.entityType === "OPPORTUNITY" ? r.id : ((r.opportunityId as string | null) ?? null),
    contactId: (r.contactId as string | null) ?? null,
  });

  switch (a.type) {
    case "assign_owner": {
      if (c.entityType !== "LEAD" && c.entityType !== "OPPORTUNITY") throw new NonRetryableError(`cannot assign an owner to a ${c.entityType.toLowerCase()}`);
      const user = await activeSalesUser(tx, org, a.userId);
      if (user.role !== "SALES_REP" && user.role !== "SALES_MANAGER") throw new NonRetryableError(`user ${a.userId} is not a sales user`);
      const team = await tx.selectFrom("teamMembers").select("teamId").where("userId", "=", a.userId).orderBy("joinedAt").executeTakeFirst();
      const table = c.entityType === "LEAD" ? "leads" : "opportunities";
      await tx.updateTable(table).set({ ownerId: a.userId, teamId: team?.teamId ?? null, version: sql`version + 1`, updatedAt: c.now }).where("id", "=", r.id).execute();
      await auditAutomation(tx, c, "ASSIGN", { ownerId: { from: r.ownerId, to: a.userId } });
      r.ownerId = a.userId; // later actions in the same execution see the new owner
      r.ownerEmail = user.email;
      return { type: a.type, ownerId: a.userId };
    }
    case "change_status": {
      if (c.entityType !== "LEAD") throw new NonRetryableError("change_status only applies to leads");
      if (r.status === "CONVERTED") throw new NonRetryableError("converted leads cannot change status");
      if (r.status === a.status) return { type: a.type, unchanged: true };
      await tx.updateTable("leads").set({ status: a.status, version: sql`version + 1`, updatedAt: c.now }).where("id", "=", r.id).execute();
      await auditAutomation(tx, c, "UPDATE", { status: { from: r.status, to: a.status } });
      await emitEvent(tx, { organizationId: org, trigger: "LEAD_STATUS_CHANGED", entityType: "LEAD", entityId: r.id, payload: { fromStatus: r.status, toStatus: a.status }, cause: c.cause });
      r.status = a.status;
      return { type: a.type, status: a.status };
    }
    case "create_task":
    case "schedule_follow_up": {
      const assigneeId = await resolveOwner(a.type === "create_task" ? a.assignTo : "owner");
      const t = await tx.insertInto("tasks").values({
        organizationId: org, assigneeId, createdById: null, title: a.title,
        description: `Created by automation (workflow ${c.workflowId})`,
        dueAt: new Date(c.now.getTime() + a.dueInHours * 3_600_000), priority: a.type === "create_task" ? a.priority : "MEDIUM",
        ...linkFor(),
      }).returning("id").executeTakeFirstOrThrow();
      return { type: a.type, taskId: t.id };
    }
    case "create_activity": {
      const ownerId = await resolveOwner("owner");
      const act = await tx.insertInto("activities").values({
        organizationId: org, ownerId, type: a.activityType, subject: a.subject, body: "Logged by automation", ...linkFor(),
      }).returning("id").executeTakeFirstOrThrow();
      await emitEvent(tx, { organizationId: org, trigger: "ACTIVITY_CREATED", entityType: "ACTIVITY", entityId: act.id, payload: { type: a.activityType }, cause: c.cause });
      return { type: a.type, activityId: act.id };
    }
    case "send_sandbox_email": {
      let to: string | null;
      if (a.to === "owner") to = (r.ownerEmail as string | null) ?? null;
      else if (a.to === "record") to = (r.email as string | null) ?? null;
      else to = a.to;
      if (!to) throw new NonRetryableError(`no email address for recipient "${a.to}"`);

      if (a.to === "record" && c.entityType === "LEAD") {
        const consent = await tx.selectFrom("consents").select("granted").where("leadId", "=", r.id).where("channel", "=", "EMAIL")
          .orderBy("recordedAt", "desc").executeTakeFirst();
        if (consent && !consent.granted) return { type: a.type, skipped: "recipient has not consented to email" };
      }
      // Sandbox: recorded, never delivered. Idempotency key = execution id + action, so a retry cannot "send" twice.
      await tx.insertInto("sandboxMessages").values({
        organizationId: org, kind: "EMAIL_SANDBOX", idempotencyKey: `${c.executionId}:${a.type}:${to}`,
        toAddress: to, subject: a.subject, body: a.body ?? null,
      }).onConflict((oc) => oc.column("idempotencyKey").doNothing()).execute();
      await tx.insertInto("integrationLogs").values({
        organizationId: org, kind: "EMAIL_SANDBOX", direction: "OUT", operation: "send_email", success: true, attempt: 1,
      }).execute();
      return { type: a.type, to, sandbox: true };
    }
  }
}

/** Mark overdue tasks once and emit TASK_OVERDUE (same transaction). */
export async function scanOverdueTasks(db: Database, now = new Date()): Promise<number> {
  return db.transaction().execute(async (tx) => {
    const rows = await tx.updateTable("tasks").set({ overdueNotifiedAt: now })
      .where("status", "in", ["OPEN", "IN_PROGRESS"]).where("dueAt", "<", now).where("overdueNotifiedAt", "is", null)
      .returning(["id", "organizationId"]).execute();
    for (const t of rows) await emitEvent(tx, { organizationId: t.organizationId, trigger: "TASK_OVERDUE", entityType: "TASK", entityId: t.id });
    return rows.length;
  });
}

/** PENDING/FAILED executions that are due — used by the worker's recovery sweep (e.g. after a crash). */
export async function dueExecutions(db: Database, now = new Date(), limit = 200): Promise<string[]> {
  const rows = await db.selectFrom("workflowExecutions").select("id").where("status", "in", ["PENDING", "FAILED"])
    .where("runAt", "<=", now).orderBy("runAt").limit(limit).execute();
  return rows.map((r) => r.id);
}

/** Manual retry of a FAILED or DEAD execution (API). The worker's sweep picks it up within seconds. */
export async function resetExecutionForRetry(db: Database | Tx, executionId: string, organizationId: string) {
  return db.updateTable("workflowExecutions")
    .set({ status: "PENDING", attempts: 0, lastError: null, finishedAt: null, runAt: new Date() })
    .where("id", "=", executionId).where("organizationId", "=", organizationId).where("status", "in", ["FAILED", "DEAD"])
    .returningAll().executeTakeFirst();
}
