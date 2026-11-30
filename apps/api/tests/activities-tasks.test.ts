import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { CONTACT, LEAD, OPP, setupTestApp, STAGE, U } from "./helpers.js";

const ctx = setupTestApp();
beforeEach(() => ctx.reseed());
afterAll(() => ctx.close());

const events = (trigger: string) =>
  ctx.db.selectFrom("domainEvents").selectAll().where("trigger", "=", trigger as never).orderBy("createdAt").execute();

describe("activities and timeline", () => {
  it("logs a call on a contact and it appears first on that contact's timeline", async () => {
    const rep1 = await ctx.as("rep1");
    const res = await rep1.post("/api/v1/activities", { type: "CALL", subject: "Pricing follow-up", durationMinutes: 20, contactId: CONTACT.priyaRep1, opportunityId: OPP.northwindPosRep1 });
    expect(res.status).toBe(201);
    const timeline = await rep1.get(`/api/v1/activities?contactId=${CONTACT.priyaRep1}`);
    expect(timeline.body.data[0]).toMatchObject({ id: res.body.data.id, ownerName: "Riya Rep", type: "CALL" });
    expect(timeline.body.data.length).toBeGreaterThanOrEqual(2);
    // newest first
    const times = timeline.body.data.map((a: { occurredAt: string }) => Date.parse(a.occurredAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it("must be attached to at least one record, and only to records you can see", async () => {
    const rep1 = await ctx.as("rep1");
    expect((await rep1.post("/api/v1/activities", { type: "NOTE", subject: "Orphan" })).status).toBe(400);
    const hidden = await rep1.post("/api/v1/activities", { type: "NOTE", subject: "Sneaky", leadId: LEAD.kenRep2 });
    expect(hidden.status).toBe(400);
    expect(hidden.body.error.details[0].field).toBe("leadId");
    expect((await rep1.post("/api/v1/activities", { type: "NOTE", subject: "Cross-tenant", contactId: CONTACT.globexHidden })).status).toBe(400);
  });

  it("activities on records you cannot see are hidden from you", async () => {
    // rep3 sees nothing about rep1's Northwind deal
    const res = await (await ctx.as("rep3")).get(`/api/v1/activities?opportunityId=${OPP.northwindPosRep1}`);
    expect(res.body.data).toEqual([]);
    const mgr = await (await ctx.as("manager")).get(`/api/v1/activities?opportunityId=${OPP.northwindPosRep1}`);
    expect(mgr.body.data.length).toBeGreaterThan(0);
  });

  it("support can log a note on a contact (activity:write) but cannot edit a rep's activity", async () => {
    const support = await ctx.as("support");
    expect((await support.post("/api/v1/activities", { type: "NOTE", subject: "Customer called support", contactId: CONTACT.danielRep1 })).status).toBe(201);
    const repAct = (await (await ctx.as("rep1")).post("/api/v1/activities", { type: "EMAIL", subject: "Sent deck", contactId: CONTACT.danielRep1 })).body.data;
    expect((await support.patch(`/api/v1/activities/${repAct.id}`, { subject: "Changed" })).status).toBe(403);
  });

  it("creating an activity emits an ACTIVITY_CREATED event in the same transaction", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/activities", { type: "MEETING", subject: "Demo", contactId: CONTACT.priyaRep1 });
    const evts = await events("ACTIVITY_CREATED");
    expect(evts.map((e) => e.entityId)).toContain(res.body.data.id);
    expect(evts[0]!.dispatchedAt).toBeNull();
  });

  it("validates type and duration", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/activities", { type: "SMOKE_SIGNAL", subject: "x", durationMinutes: -5, contactId: CONTACT.priyaRep1 });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { field: string }) => d.field).sort()).toEqual(["durationMinutes", "type"]);
  });
});

describe("tasks", () => {
  it("rep creates a task for herself linked to her deal; completing it sets completedAt; reopening clears it", async () => {
    const rep1 = await ctx.as("rep1");
    const created = await rep1.post("/api/v1/tasks", { title: "Send contract", priority: "HIGH", dueAt: new Date(Date.now() + 86_400_000).toISOString(), opportunityId: OPP.northwindPosRep1 });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ assigneeId: U.rep1.id, createdById: U.rep1.id, status: "OPEN", completedAt: null });
    const done = await rep1.patch(`/api/v1/tasks/${created.body.data.id}`, { status: "DONE" });
    expect(done.body.data.completedAt).not.toBeNull();
    const reopened = await rep1.patch(`/api/v1/tasks/${created.body.data.id}`, { status: "OPEN" });
    expect(reopened.body.data.completedAt).toBeNull();
  });

  it("assignment rules: reps only to themselves, managers to their team, never across teams", async () => {
    const t = { title: "Call back" };
    expect((await (await ctx.as("rep1")).post("/api/v1/tasks", { ...t, assigneeId: U.rep2.id })).status).toBe(403);
    expect((await (await ctx.as("manager")).post("/api/v1/tasks", { ...t, assigneeId: U.rep2.id })).status).toBe(201);
    expect((await (await ctx.as("manager")).post("/api/v1/tasks", { ...t, assigneeId: U.rep3.id })).status).toBe(403); // West team
    expect((await (await ctx.as("admin")).post("/api/v1/tasks", { ...t, assigneeId: U.globexRep.id })).status).toBe(400);
  });

  it("overdue filter and isOverdue flag", async () => {
    const res = await (await ctx.as("rep1")).get("/api/v1/tasks?overdue=true");
    expect(res.status).toBe(200);
    expect(res.body.data.map((t: { title: string }) => t.title)).toEqual(["Call Arjun back"]);
    expect(res.body.data[0].isOverdue).toBe(true);
  });

  it("visibility: rep sees own tasks; manager sees the team's; rep3 sees none of East's", async () => {
    const titles = async (who: "rep1" | "manager" | "rep3") => (await (await ctx.as(who)).get("/api/v1/tasks?pageSize=100")).body.data.map((t: { title: string }) => t.title).sort();
    expect(await titles("rep1")).toEqual(["Call Arjun back", "Log Northwind kickoff notes", "Send revised Contoso pricing"]);
    expect(await titles("manager")).toEqual(expect.arrayContaining(["Prepare Fabrikam demo", "Send revised Contoso pricing"]));
    expect(await titles("manager")).not.toContain("Qualify Savanna Foods");
    expect(await titles("rep3")).toEqual(["Qualify Savanna Foods"]);
  });

  it("reminders endpoint returns tasks whose remindAt has passed", async () => {
    const rep1 = await ctx.as("rep1");
    await rep1.post("/api/v1/tasks", { title: "Remind me", remindAt: new Date(Date.now() - 60_000).toISOString(), dueAt: new Date(Date.now() + 3_600_000).toISOString() });
    await rep1.post("/api/v1/tasks", { title: "Later", remindAt: new Date(Date.now() + 3_600_000).toISOString() });
    const res = await rep1.get("/api/v1/tasks/reminders/due");
    expect(res.body.data.map((t: { title: string }) => t.title)).toEqual(["Remind me"]);
  });

  it("rejects a reminder after the due date and links to invisible records", async () => {
    const rep1 = await ctx.as("rep1");
    expect((await rep1.post("/api/v1/tasks", { title: "x", dueAt: "2026-12-01T10:00:00Z", remindAt: "2026-12-02T10:00:00Z" })).status).toBe(400);
    expect((await rep1.post("/api/v1/tasks", { title: "x", opportunityId: OPP.tailspinRep3 })).status).toBe(400);
  });

  it("marketing has no task permission", async () => {
    expect((await (await ctx.as("marketing")).get("/api/v1/tasks")).status).toBe(403);
  });
});

describe("domain events (transactional outbox)", () => {
  it("lead create and status change emit events", async () => {
    const rep1 = await ctx.as("rep1");
    const lead = (await rep1.post("/api/v1/leads", { firstName: "Event", lastName: "Test", email: "event@test.example" })).body.data;
    await rep1.patch(`/api/v1/leads/${lead.id}`, { status: "CONTACTED", version: 1 });
    await rep1.patch(`/api/v1/leads/${lead.id}`, { jobTitle: "CTO", version: 2 }); // no status change => no event
    expect((await events("LEAD_CREATED")).map((e) => e.entityId)).toContain(lead.id);
    const changed = (await events("LEAD_STATUS_CHANGED")).filter((e) => e.entityId === lead.id);
    expect(changed).toHaveLength(1);
    expect(changed[0]!.payload).toEqual({ fromStatus: "NEW", toStatus: "CONTACTED" });
  });

  it("stage change emits an event with from/to stage names", async () => {
    const rep1 = await ctx.as("rep1");
    await rep1.patch(`/api/v1/opportunities/${OPP.northwindPosRep1}/stage`, { stageId: STAGE.negotiation, version: 1 });
    const [e] = await events("OPPORTUNITY_STAGE_CHANGED");
    expect(e).toMatchObject({ entityId: OPP.northwindPosRep1, causationDepth: 0 });
    expect(e!.payload).toMatchObject({ fromStage: "Proposal", toStage: "Negotiation" });
  });

  it("a rejected change leaves no event behind", async () => {
    const rep1 = await ctx.as("rep1");
    await rep1.patch(`/api/v1/opportunities/${OPP.northwindPosRep1}/stage`, { stageId: STAGE.lost, version: 1 }); // missing lostReason => 400
    expect(await events("OPPORTUNITY_STAGE_CHANGED")).toEqual([]);
  });
});
