import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { COMPANY, LEAD, OPP, setupTestApp, U } from "./helpers.js";

const ctx = setupTestApp();
beforeEach(() => ctx.reseed());
afterAll(() => ctx.close());

describe("custom fields", () => {
  it("seeded values appear on record detail responses", async () => {
    const company = (await (await ctx.as("rep1")).get(`/api/v1/companies/${COMPANY.contosoRep1}`)).body.data;
    expect(company.customFields).toEqual({ tier: "Gold" });
    const lead = (await (await ctx.as("rep2")).get(`/api/v1/leads/${LEAD.kenRep2}`)).body.data;
    expect(lead.customFields).toEqual({ budget_confirmed: true });
  });

  it("admin defines typed fields; values are validated against the type", async () => {
    const admin = await ctx.as("admin");
    const def = await admin.post("/api/v1/custom-fields", { entityType: "OPPORTUNITY", key: "contract_term_months", label: "Contract term (months)", fieldType: "NUMBER" });
    expect(def.status).toBe(201);
    await admin.post("/api/v1/custom-fields", { entityType: "OPPORTUNITY", key: "renewal_date", label: "Renewal date", fieldType: "DATE" });

    const rep1 = await ctx.as("rep1");
    const ok = await rep1.put(`/api/v1/custom-fields/values/OPPORTUNITY/${OPP.northwindPosRep1}`, { values: { contract_term_months: 24, renewal_date: "2028-01-31" } });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ contract_term_months: 24, renewal_date: "2028-01-31" });

    const bad = await rep1.put(`/api/v1/custom-fields/values/OPPORTUNITY/${OPP.northwindPosRep1}`, { values: { contract_term_months: "two years" } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0]).toEqual({ field: "contract_term_months", message: "must be a number" });
    expect((await rep1.put(`/api/v1/custom-fields/values/OPPORTUNITY/${OPP.northwindPosRep1}`, { values: { renewal_date: "2028-02-30" } })).status).toBe(400);
    expect((await rep1.put(`/api/v1/custom-fields/values/OPPORTUNITY/${OPP.northwindPosRep1}`, { values: { nonexistent: 1 } })).status).toBe(400);
  });

  it("SELECT values must be one of the options; null clears a value", async () => {
    const rep1 = await ctx.as("rep1");
    expect((await rep1.put(`/api/v1/custom-fields/values/COMPANY/${COMPANY.northwindRep1}`, { values: { tier: "Platinum" } })).status).toBe(400);
    expect((await rep1.put(`/api/v1/custom-fields/values/COMPANY/${COMPANY.northwindRep1}`, { values: { tier: "Silver" } })).body.data).toEqual({ tier: "Silver" });
    expect((await rep1.put(`/api/v1/custom-fields/values/COMPANY/${COMPANY.northwindRep1}`, { values: { tier: null } })).body.data).toEqual({ tier: null });
  });

  it("required fields cannot be cleared; definitions are validated; keys are unique", async () => {
    const admin = await ctx.as("admin");
    await admin.post("/api/v1/custom-fields", { entityType: "LEAD", key: "region", label: "Region", fieldType: "SELECT", options: ["North", "South"], isRequired: true });
    await (await ctx.as("rep1")).put(`/api/v1/custom-fields/values/LEAD/${LEAD.arjunRep1}`, { values: { region: "North" } });
    expect((await (await ctx.as("rep1")).put(`/api/v1/custom-fields/values/LEAD/${LEAD.arjunRep1}`, { values: { region: null } })).status).toBe(400);
    expect((await admin.post("/api/v1/custom-fields", { entityType: "LEAD", key: "region", label: "Again", fieldType: "TEXT" })).status).toBe(409);
    expect((await admin.post("/api/v1/custom-fields", { entityType: "LEAD", key: "Bad Key", label: "x", fieldType: "TEXT" })).status).toBe(400);
    expect((await admin.post("/api/v1/custom-fields", { entityType: "LEAD", key: "one_option", label: "x", fieldType: "SELECT", options: ["Only"] })).status).toBe(400);
  });

  it("only admins define fields; only editors set values; invisible records are 404", async () => {
    expect((await (await ctx.as("manager")).post("/api/v1/custom-fields", { entityType: "LEAD", key: "x_y", label: "x", fieldType: "TEXT" })).status).toBe(403);
    // rep1 can see Litware (deal-team) but not edit it
    expect((await (await ctx.as("rep1")).put(`/api/v1/custom-fields/values/COMPANY/${COMPANY.litwareRep3}`, { values: { tier: "Gold" } })).status).toBe(403);
    expect((await (await ctx.as("rep1")).get(`/api/v1/custom-fields/values/COMPANY/${COMPANY.tailspinRep3}`)).status).toBe(404);
    expect((await (await ctx.as("admin")).get(`/api/v1/custom-fields/values/COMPANY/${COMPANY.globexSecret}`)).status).toBe(404);
  });

  it("deleting a definition removes its values", async () => {
    const admin = await ctx.as("admin");
    const tier = (await admin.get("/api/v1/custom-fields?entityType=COMPANY")).body.data[0];
    expect((await admin.delete(`/api/v1/custom-fields/${tier.id}`)).status).toBe(204);
    expect(await ctx.db.selectFrom("customFieldValues").select("id").where("definitionId", "=", tier.id).execute()).toEqual([]);
  });
});

describe("record sharing", () => {
  it("an owner shares a lead with a colleague, who can then see it; revoking removes access", async () => {
    const rep1 = await ctx.as("rep1");
    const rep3 = await ctx.as("rep3");
    expect((await rep3.get(`/api/v1/leads/${LEAD.arjunRep1}`)).status).toBe(404);
    const share = await rep1.post("/api/v1/shares", { entityType: "LEAD", entityId: LEAD.arjunRep1, userId: U.rep3.id, access: "READ" });
    expect(share.status).toBe(201);
    expect((await rep3.get(`/api/v1/leads/${LEAD.arjunRep1}`)).status).toBe(200);
    expect((await rep3.patch(`/api/v1/leads/${LEAD.arjunRep1}`, { jobTitle: "x", version: 1 })).status).toBe(403);

    // upgrade to EDIT (same share updated, not duplicated)
    const upgraded = await rep1.post("/api/v1/shares", { entityType: "LEAD", entityId: LEAD.arjunRep1, userId: U.rep3.id, access: "EDIT" });
    expect(upgraded.status).toBe(200);
    expect((await rep3.patch(`/api/v1/leads/${LEAD.arjunRep1}`, { jobTitle: "CTO (shared edit)", version: 1 })).status).toBe(200);

    const list = await rep1.get(`/api/v1/shares?entityType=LEAD&entityId=${LEAD.arjunRep1}`);
    expect(list.body.data).toEqual([expect.objectContaining({ userName: "Wes WestRep", access: "EDIT" })]);
    expect((await rep1.delete(`/api/v1/shares/${share.body.data.id}`)).status).toBe(204);
    expect((await rep3.get(`/api/v1/leads/${LEAD.arjunRep1}`)).status).toBe(404);
  });

  it("sharing with a team gives every member access", async () => {
    await (await ctx.as("rep1")).post("/api/v1/shares", { entityType: "OPPORTUNITY", entityId: OPP.northwindPosRep1, teamId: "30000000-0000-4000-8000-000000000002" });
    expect((await (await ctx.as("rep3")).get(`/api/v1/opportunities/${OPP.northwindPosRep1}`)).status).toBe(200);
  });

  it("refuses: non-owners sharing, cross-org targets, sharing with the owner, marketing/support", async () => {
    // rep1 can see the West lead shared with her, but she is not its owner
    expect((await (await ctx.as("rep1")).post("/api/v1/shares", { entityType: "LEAD", entityId: LEAD.oluRep3SharedWithRep1, userId: U.rep2.id })).status).toBe(403);
    expect((await (await ctx.as("rep1")).post("/api/v1/shares", { entityType: "LEAD", entityId: LEAD.arjunRep1, userId: U.globexRep.id })).status).toBe(400);
    expect((await (await ctx.as("rep1")).post("/api/v1/shares", { entityType: "LEAD", entityId: LEAD.arjunRep1, userId: U.rep1.id })).status).toBe(400);
    expect((await (await ctx.as("rep1")).post("/api/v1/shares", { entityType: "LEAD", entityId: LEAD.arjunRep1, teamId: "30000000-0000-4000-8000-000000000003" })).status).toBe(400);
    expect((await (await ctx.as("support")).post("/api/v1/shares", { entityType: "CONTACT", entityId: "60000000-0000-4000-8000-000000000001", userId: U.rep2.id })).status).toBe(403);
    expect((await (await ctx.as("rep1")).post("/api/v1/shares", { entityType: "LEAD", entityId: LEAD.arjunRep1, userId: U.rep2.id, teamId: "30000000-0000-4000-8000-000000000001" })).status).toBe(400);
  });
});

describe("audit log viewer", () => {
  it("admins can filter the trail; viewing it is itself audited; others are refused", async () => {
    await (await ctx.as("rep1")).patch(`/api/v1/leads/${LEAD.arjunRep1}`, { status: "CONTACTED", version: 1 });
    const admin = await ctx.as("admin");
    const res = await admin.get(`/api/v1/audit-logs?entityId=${LEAD.arjunRep1}&action=update`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([expect.objectContaining({ action: "UPDATE", actorName: "Riya Rep", changes: { status: { from: "NEW", to: "CONTACTED" } } })]);
    const meta = await ctx.db.selectFrom("auditLogs").select("actorId").where("entityType", "=", "AUDIT_LOG").execute();
    expect(meta).toEqual([{ actorId: U.admin.id }]);
    expect((await (await ctx.as("manager")).get("/api/v1/audit-logs")).status).toBe(403);
    expect((await (await ctx.as("globexAdmin")).get(`/api/v1/audit-logs?entityId=${LEAD.arjunRep1}`)).body.data).toEqual([]);
  });
});

describe("users directory", () => {
  it("lists active colleagues in my org only, without sensitive fields", async () => {
    await ctx.db.updateTable("users").set({ isActive: false }).where("id", "=", U.rep3.id).execute();
    const res = await (await ctx.as("rep1")).get("/api/v1/users");
    expect(res.status).toBe(200);
    const emails = res.body.data.map((u: { email: string }) => u.email);
    expect(emails).toContain("manager@clientsphere.local");
    expect(emails).not.toContain("rep3@clientsphere.local");
    expect(emails.some((e: string) => e.endsWith("globex.local"))).toBe(false);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|failedLoginCount/);
    expect(res.body.data.find((u: { email: string }) => u.email === "rep1@clientsphere.local").teamIds).toEqual(["30000000-0000-4000-8000-000000000001"]);
  });
});
