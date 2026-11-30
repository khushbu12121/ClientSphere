/**
 * Assessment 07: the automation engine really executes workflows.
 * These tests drive the engine functions directly (no Redis needed); worker.test.ts
 * covers the same flow through BullMQ + Redis.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { dispatchEvents, engineTestHooks, evaluateCondition, retryConfig, runExecution, scanOverdueTasks } from "../src/automation/engine.js";
import { LEAD, OPP, setupTestApp, STAGE, U } from "./helpers.js";

const ctx = setupTestApp();
beforeEach(async () => {
  await ctx.reseed();
  retryConfig.baseMs = 5_000;
});
afterEach(() => { engineTestHooks.beforeAction = undefined; });
afterAll(() => ctx.close());

/** Dispatch events and run every due execution until nothing is left (what the worker does). */
async function drain(at?: Date, rounds = 20) {
  for (let i = 0; i < rounds; i++) {
    await dispatchEvents(ctx.db);
    const now = at ?? new Date(); // evaluated per round: executions created just now must count as due
    const due = await ctx.db.selectFrom("workflowExecutions").select("id").where("status", "=", "PENDING").where("runAt", "<=", now).execute();
    const undispatched = await ctx.db.selectFrom("domainEvents").select("id").where("dispatchedAt", "is", null).execute();
    if (!due.length && !undispatched.length) return;
    for (const d of due) await runExecution(ctx.db, d.id, now);
  }
  throw new Error("automation did not settle");
}
const executions = () => ctx.db.selectFrom("workflowExecutions as e").innerJoin("workflows as w", "w.id", "e.workflowId")
  .select(["e.id", "e.status", "e.attempts", "e.lastError", "e.runAt", "e.entityId", "w.name"]).orderBy("e.createdAt").execute();
const tasksTitled = (title: string) => ctx.db.selectFrom("tasks").select(["id", "assigneeId", "leadId", "opportunityId"]).where("title", "=", title).execute();

async function createWorkflow(body: object) {
  const res = await (await ctx.as("admin")).post("/api/v1/workflows", body);
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body.data.id as string;
}

describe("condition evaluation", () => {
  const rec = { ownerId: null, source: "website", amount: 60000, stageName: "Negotiation", jobTitle: "VP Sales" };
  it.each([
    [{ field: "owner_id", op: "is_empty" }, true],
    [{ field: "owner_id", op: "is_not_empty" }, false],
    [{ field: "source", op: "in", value: ["website", "lead_capture"] }, true],
    [{ field: "source", op: "not_in", value: ["website"] }, false],
    [{ field: "amount", op: "gte", value: 50000 }, true],
    [{ field: "amount", op: "lt", value: 50000 }, false],
    [{ field: "stage_name", op: "eq", value: "Negotiation" }, true],
    [{ field: "stageName", op: "neq", value: "Negotiation" }, false],
    [{ field: "job_title", op: "contains", value: "sales" }, true],
    [{ field: "missing_field", op: "gt", value: 1 }, false],
  ] as const)("%j -> %s", (cond, expected) => {
    expect(evaluateCondition(cond as never, rec)).toBe(expected);
  });
});

describe("seeded workflow: route unassigned web leads", () => {
  it("assigns the lead and creates a follow-up task for the new owner, in one execution", async () => {
    const res = await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Web", lastName: "Visitor", email: "web@visitor.example", source: "website" });
    expect(res.body.data.ownerId).toBeNull(); // marketing creates unassigned leads
    await drain();

    const lead = await ctx.db.selectFrom("leads").select(["ownerId", "teamId", "version"]).where("id", "=", res.body.data.id).executeTakeFirstOrThrow();
    expect(lead).toMatchObject({ ownerId: U.rep1.id, teamId: "30000000-0000-4000-8000-000000000001", version: 2 });
    const tasks = await tasksTitled("Contact new web lead");
    expect(tasks).toEqual([expect.objectContaining({ assigneeId: U.rep1.id, leadId: res.body.data.id })]);
    const [ex] = await executions();
    expect(ex).toMatchObject({ name: "Route unassigned web leads to East", status: "SUCCEEDED", attempts: 1 });
    const auditRow = await ctx.db.selectFrom("auditLogs").select(["actorId", "changes"]).where("action", "=", "ASSIGN").where("entityId", "=", res.body.data.id).executeTakeFirstOrThrow();
    expect(auditRow.actorId).toBeNull();
    expect(auditRow.changes).toMatchObject({ by: "automation", ownerId: { from: null, to: U.rep1.id } });
  });

  it("does not run when conditions are false (lead already has an owner, or wrong source)", async () => {
    await (await ctx.as("rep1")).post("/api/v1/leads", { firstName: "Owned", lastName: "Lead", email: "owned@x.example", source: "website" });
    await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Event", lastName: "Lead", email: "event@x.example", source: "event" });
    await drain();
    expect(await executions()).toEqual([]);
  });
});

describe("idempotency and concurrency", () => {
  it("running the same execution twice applies its actions once", async () => {
    await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Twice", lastName: "Run", email: "twice@x.example", source: "website" });
    await dispatchEvents(ctx.db);
    const [ex] = await executions();
    const [a, b] = await Promise.all([runExecution(ctx.db, ex!.id), runExecution(ctx.db, ex!.id)]);
    expect([a.status, b.status].sort()).toEqual(["ALREADY_DONE", "SUCCEEDED"]);
    expect(await runExecution(ctx.db, ex!.id)).toEqual({ status: "ALREADY_DONE" });
    expect(await tasksTitled("Contact new web lead")).toHaveLength(1);
  });

  it("two workers dispatching at the same time never double-plan an event (SKIP LOCKED + unique key)", async () => {
    for (let i = 0; i < 5; i++) {
      await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: `L${i}`, lastName: "Race", email: `race${i}@x.example`, source: "website" });
    }
    const [a, b] = await Promise.all([dispatchEvents(ctx.db), dispatchEvents(ctx.db)]);
    expect(a.length + b.length).toBe(5);
    expect(await executions()).toHaveLength(5);
  });
});

describe("delayed actions and email sandbox", () => {
  it("big deal entering Negotiation: email now (sandbox), follow-up task 48 h later", async () => {
    const rep1 = await ctx.as("rep1");
    const opp = (await rep1.post("/api/v1/opportunities", { name: "Huge deal", amount: 75000, companyId: "50000000-0000-4000-8000-000000000001" })).body.data;
    await rep1.patch(`/api/v1/opportunities/${opp.id}/stage`, { stageId: STAGE.negotiation, version: opp.version });
    await drain();

    const msgs = await ctx.db.selectFrom("sandboxMessages").select(["toAddress", "subject", "kind"]).execute();
    expect(msgs).toEqual([{ toAddress: "manager@clientsphere.local", subject: "Large deal entered negotiation", kind: "EMAIL_SANDBOX" }]);
    const pending = (await executions()).filter((e) => e.status === "PENDING");
    expect(pending).toHaveLength(1);
    const hoursAhead = (pending[0]!.runAt.getTime() - Date.now()) / 3_600_000;
    expect(hoursAhead).toBeGreaterThan(47.9);
    expect(hoursAhead).toBeLessThan(48.1);
    expect(await runExecution(ctx.db, pending[0]!.id)).toMatchObject({ status: "NOT_DUE" });

    await drain(new Date(Date.now() + 49 * 3_600_000)); // time travel
    expect(await tasksTitled("Check negotiation progress")).toEqual([expect.objectContaining({ assigneeId: U.rep1.id, opportunityId: opp.id })]);
  });

  it("smaller deals do not trigger the alert (value threshold)", async () => {
    const rep1 = await ctx.as("rep1");
    await rep1.patch(`/api/v1/opportunities/${OPP.northwindPosRep1}/stage`, { stageId: STAGE.negotiation, version: 1 }); // 48k
    await drain();
    expect(await executions()).toEqual([]);
  });

  it("respects email consent: no message to a lead who opted out", async () => {
    const wf = await createWorkflow({ name: "Welcome email", trigger: "LEAD_STATUS_CHANGED", conditions: [{ field: "toStatus", op: "eq", value: "CONTACTED" }],
      actions: [{ type: "send_sandbox_email", to: "record", subject: "Welcome!" }] });
    await ctx.db.insertInto("consents").values({ organizationId: "a0000000-0000-4000-8000-000000000001", leadId: LEAD.arjunRep1, channel: "EMAIL", granted: false, source: "unsubscribe_link" }).execute();
    await (await ctx.as("rep1")).patch(`/api/v1/leads/${LEAD.arjunRep1}`, { status: "CONTACTED", version: 1 });
    await drain();
    const [ex] = (await executions()).filter((e) => e.name === "Welcome email");
    expect(ex!.status).toBe("SUCCEEDED");
    const full = await ctx.db.selectFrom("workflowExecutions").select("result").where("id", "=", ex!.id).executeTakeFirstOrThrow();
    expect((full.result as { results: { skipped?: string }[] }).results[0]!.skipped).toContain("consent");
    expect(await ctx.db.selectFrom("sandboxMessages").select("id").execute()).toEqual([]);
    expect(wf).toBeTruthy();
  });
});

describe("retries, failures and manual retry", () => {
  it("transient failures retry with backoff, and a failed attempt leaves no partial changes", async () => {
    retryConfig.baseMs = 1;
    let calls = 0;
    engineTestHooks.beforeAction = (a) => {
      if (a.type === "create_task" && ++calls <= 2) throw new Error("simulated network blip");
    };
    const lead = (await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Flaky", lastName: "Lead", email: "flaky@x.example", source: "website" })).body.data;
    await dispatchEvents(ctx.db);
    const [ex] = await executions();

    const first = await runExecution(ctx.db, ex!.id);
    expect(first).toMatchObject({ status: "FAILED", attempts: 1, error: "simulated network blip" });
    // assign_owner ran before create_task failed — it must have been rolled back
    expect((await ctx.db.selectFrom("leads").select("ownerId").where("id", "=", lead.id).executeTakeFirstOrThrow()).ownerId).toBeNull();

    await new Promise((r) => setTimeout(r, 20));
    expect(await runExecution(ctx.db, ex!.id)).toMatchObject({ status: "FAILED", attempts: 2 });
    await new Promise((r) => setTimeout(r, 20));
    expect(await runExecution(ctx.db, ex!.id)).toMatchObject({ status: "SUCCEEDED" });
    const done = await ctx.db.selectFrom("workflowExecutions").select(["status", "attempts", "lastError"]).where("id", "=", ex!.id).executeTakeFirstOrThrow();
    expect(done).toEqual({ status: "SUCCEEDED", attempts: 3, lastError: null });
    expect(await tasksTitled("Contact new web lead")).toHaveLength(1);
  });

  it("backoff grows: next attempt is scheduled base × 4^n later", async () => {
    retryConfig.baseMs = 1000;
    engineTestHooks.beforeAction = () => { throw new Error("down"); };
    await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Back", lastName: "Off", email: "backoff@x.example", source: "website" });
    await dispatchEvents(ctx.db);
    const [ex] = await executions();
    const r1 = await runExecution(ctx.db, ex!.id);
    expect(r1.status).toBe("FAILED");
    const delay1 = (r1 as { retryAt: Date }).retryAt.getTime() - Date.now();
    expect(delay1).toBeGreaterThan(500);
    expect(delay1).toBeLessThan(1500);
    expect(await runExecution(ctx.db, ex!.id)).toMatchObject({ status: "NOT_DUE" }); // too early
  });

  it("after max attempts the execution is DEAD; manual retry via the API brings it back", async () => {
    retryConfig.baseMs = 1;
    engineTestHooks.beforeAction = () => { throw new Error("mail server down"); };
    await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Dead", lastName: "Letter", email: "dead@x.example", source: "website" });
    await dispatchEvents(ctx.db);
    const [ex] = await executions();
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 20));
      await runExecution(ctx.db, ex!.id);
    }
    const dead = await ctx.db.selectFrom("workflowExecutions").select(["status", "attempts", "lastError", "finishedAt"]).where("id", "=", ex!.id).executeTakeFirstOrThrow();
    expect(dead).toMatchObject({ status: "DEAD", attempts: 3, lastError: "mail server down" });
    expect(await runExecution(ctx.db, ex!.id)).toEqual({ status: "ALREADY_DONE" }); // dead jobs stay dead

    // failure log via API
    const admin = await ctx.as("admin");
    const list = await admin.get("/api/v1/automation/executions?status=DEAD");
    expect(list.body.data.map((e: { id: string }) => e.id)).toEqual([ex!.id]);
    expect((await (await ctx.as("rep1")).post(`/api/v1/automation/executions/${ex!.id}/retry`)).status).toBe(403);

    engineTestHooks.beforeAction = undefined; // the outage is over
    const retry = await admin.post(`/api/v1/automation/executions/${ex!.id}/retry`);
    expect(retry.status).toBe(202);
    expect(retry.body.data).toMatchObject({ status: "PENDING", attempts: 0 });
    expect(await runExecution(ctx.db, ex!.id)).toMatchObject({ status: "SUCCEEDED" });
    expect((await admin.post(`/api/v1/automation/executions/${ex!.id}/retry`)).status).toBe(409); // succeeded => not retryable
  });

  it("problems a retry cannot fix go straight to DEAD (no pointless retries)", async () => {
    await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Gone", lastName: "Owner", email: "gone@x.example", source: "website" });
    await dispatchEvents(ctx.db);
    await ctx.db.updateTable("users").set({ isActive: false }).where("id", "=", U.rep1.id).execute(); // target owner left the company
    const [ex] = await executions();
    const out = await runExecution(ctx.db, ex!.id);
    expect(out).toMatchObject({ status: "DEAD", attempts: 1 });
    expect((out as { error: string }).error).toContain("not an active user");
  });
});

describe("loop prevention and execution limits", () => {
  it("two workflows that keep re-triggering each other stop at the depth limit", async () => {
    await createWorkflow({ name: "Ping", trigger: "LEAD_STATUS_CHANGED", maxExecutionsPerRecord: 100,
      conditions: [{ field: "toStatus", op: "eq", value: "CONTACTED" }], actions: [{ type: "change_status", status: "QUALIFIED" }] });
    await createWorkflow({ name: "Pong", trigger: "LEAD_STATUS_CHANGED", maxExecutionsPerRecord: 100,
      conditions: [{ field: "toStatus", op: "eq", value: "QUALIFIED" }], actions: [{ type: "change_status", status: "CONTACTED" }] });
    await (await ctx.as("rep1")).patch(`/api/v1/leads/${LEAD.arjunRep1}`, { status: "CONTACTED", version: 1 });
    await drain();

    const ex = await executions();
    expect(ex.filter((e) => e.status === "SUCCEEDED").map((e) => e.name)).toEqual(["Ping", "Pong", "Ping"]); // depths 0,1,2
    const skipped = ex.filter((e) => e.status === "SKIPPED");
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped[0]!.lastError).toContain("loop prevention");
    const events = await ctx.db.selectFrom("domainEvents").select("causationDepth").where("entityId", "=", LEAD.arjunRep1).execute();
    expect(Math.max(...events.map((e) => e.causationDepth))).toBe(3);
  });

  it("a workflow runs at most maxExecutionsPerRecord times for the same record", async () => {
    await createWorkflow({ name: "Nag", trigger: "LEAD_STATUS_CHANGED", maxExecutionsPerRecord: 2, actions: [{ type: "create_task", title: "Status changed" }] });
    const rep1 = await ctx.as("rep1");
    let version = 1;
    for (const status of ["CONTACTED", "QUALIFIED", "CONTACTED"]) {
      version = (await rep1.patch(`/api/v1/leads/${LEAD.arjunRep1}`, { status, version })).body.data.version;
      await drain();
    }
    const ex = await executions();
    expect(ex.map((e) => e.status)).toEqual(["SUCCEEDED", "SUCCEEDED", "SKIPPED"]);
    expect(ex[2]!.lastError).toContain("max executions per record (2)");
    expect(await tasksTitled("Status changed")).toHaveLength(2);
  });

  it("an inactive workflow does nothing", async () => {
    const admin = await ctx.as("admin");
    const wfs = (await admin.get("/api/v1/workflows")).body.data;
    const route = wfs.find((w: { name: string }) => w.name === "Route unassigned web leads to East");
    const patched = await admin.patch(`/api/v1/workflows/${route.id}`, { isActive: false });
    expect(patched.body).toMatchObject({ data: { isActive: false } });
    await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "No", lastName: "Route", email: "noroute@x.example", source: "website" });
    await drain();
    expect(await executions()).toEqual([]);
  });
});

describe("task overdue trigger", () => {
  it("scan marks overdue tasks once and the TASK_OVERDUE workflow emails the assignee", async () => {
    await createWorkflow({ name: "Overdue reminder", trigger: "TASK_OVERDUE", actions: [{ type: "send_sandbox_email", to: "owner", subject: "A task is overdue" }] });
    expect(await scanOverdueTasks(ctx.db)).toBe(2); // "Call Arjun back", "Qualify Savanna Foods"
    expect(await scanOverdueTasks(ctx.db)).toBe(0); // not notified twice
    await drain();
    const to = (await ctx.db.selectFrom("sandboxMessages").select("toAddress").execute()).map((m) => m.toAddress).sort();
    expect(to).toEqual(["rep1@clientsphere.local", "rep3@clientsphere.local"]);
  });
});

describe("workflows API validation and permissions", () => {
  it.each([
    [{ name: "x", trigger: "TASK_OVERDUE", actions: [{ type: "assign_owner", userId: U.rep1.id }] }, "cannot run on a task"],
    [{ name: "x", trigger: "LEAD_CREATED", actions: [{ type: "assign_owner", userId: U.globexRep.id }] }, "not an active user"],
    [{ name: "x", trigger: "LEAD_CREATED", actions: [{ type: "assign_owner", userId: U.support.id }] }, "not a sales user"],
    [{ name: "x", trigger: "LEAD_CREATED", conditions: [{ field: "amount", op: "gte", value: "lots" }], actions: [{ type: "create_task", title: "t" }] }, "Invalid request body"],
    [{ name: "x", trigger: "LEAD_CREATED", actions: [] }, "Invalid request body"],
    [{ name: "x", trigger: "SOMETHING_ELSE", actions: [{ type: "create_task", title: "t" }] }, "Invalid request body"],
  ])("rejects %j", async (body, msg) => {
    const res = await (await ctx.as("admin")).post("/api/v1/workflows", body);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error)).toContain(msg);
  });

  it("marketing can read workflows but not change them; reps cannot read them", async () => {
    expect((await (await ctx.as("marketing")).get("/api/v1/workflows")).status).toBe(200);
    expect((await (await ctx.as("marketing")).post("/api/v1/workflows", { name: "x", trigger: "LEAD_CREATED", actions: [{ type: "create_task", title: "t" }] })).status).toBe(403);
    expect((await (await ctx.as("rep1")).get("/api/v1/workflows")).status).toBe(403);
  });

  it("deleting a workflow with history only deactivates it (history is kept)", async () => {
    await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Hist", lastName: "Ory", email: "hist@x.example", source: "website" });
    await drain();
    const admin = await ctx.as("admin");
    const route = (await admin.get("/api/v1/workflows")).body.data.find((w: { name: string }) => w.name === "Route unassigned web leads to East");
    expect(route.executionCounts).toEqual({ SUCCEEDED: 1 });
    expect((await admin.delete(`/api/v1/workflows/${route.id}`)).status).toBe(204);
    expect((await admin.get(`/api/v1/workflows/${route.id}`)).body.data.isActive).toBe(false);
  });

  it("execution detail shows trigger, depth and result", async () => {
    await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Detail", lastName: "View", email: "detail@x.example", source: "website" });
    await drain();
    const [ex] = await executions();
    const res = await (await ctx.as("admin")).get(`/api/v1/automation/executions/${ex!.id}`);
    expect(res.body.data).toMatchObject({ trigger: "LEAD_CREATED", causationDepth: 0, status: "SUCCEEDED", workflowName: "Route unassigned web leads to East" });
    expect(res.body.data.result.results.map((r: { type: string }) => r.type)).toEqual(["assign_owner", "create_task"]);
    expect((await (await ctx.as("globexAdmin")).get(`/api/v1/automation/executions/${ex!.id}`)).status).toBe(404);
  });
});
