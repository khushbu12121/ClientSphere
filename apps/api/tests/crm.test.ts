import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { COMPANY, CONTACT, LEAD, OPP, PIPELINE, setupTestApp, STAGE, U } from "./helpers.js";

const ctx = setupTestApp();
beforeEach(() => ctx.reseed());
afterAll(() => ctx.close());

const newLead = (over: object = {}) => ({ firstName: "Test", lastName: "Lead", email: "test.lead@newco.example", companyName: "NewCo", ...over });

describe("leads: create, validate, deduplicate", () => {
  it("creates a lead owned by the rep, normalizing email and phone for dedup", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/leads", newLead({ email: "  Test.Lead@NewCo.EXAMPLE ", phone: "+91 98765-00000" }));
    expect(res.status).toBe(201);
    expect(res.headers.location).toBe(`/api/v1/leads/${res.body.data.id}`);
    expect(res.body.data).toMatchObject({ ownerId: U.rep1.id, status: "NEW", version: 1, source: "manual" });
    const row = await ctx.db.selectFrom("leads").select(["emailNormalized", "phoneNormalized", "teamId"]).where("id", "=", res.body.data.id).executeTakeFirstOrThrow();
    expect(row).toEqual({ emailNormalized: "test.lead@newco.example", phoneNormalized: "+919876500000", teamId: "30000000-0000-4000-8000-000000000001" });
    expect(res.body.data.emailNormalized).toBeUndefined(); // internal key not exposed
  });

  it("returns field-level validation errors", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/leads", { firstName: "", lastName: "X", email: "nope", phone: "12345", source: "Bad Source!" });
    expect(res.status).toBe(400);
    const fields = res.body.error.details.map((d: { field: string }) => d.field).sort();
    expect(fields).toEqual(["email", "firstName", "phone", "source"]);
  });

  it("requires email or phone", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/leads", { firstName: "A", lastName: "B" });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toBe("either email or phone is required");
  });

  it("rejects a duplicate email (any case) with 409 and points at the existing lead", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/leads", newLead({ email: "ARJUN@BlueSky.example" }));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: "DUPLICATE", details: { duplicateOf: LEAD.arjunRep1 } });
  });

  it("two simultaneous creates with the same email: one 201, one 409 (DB unique index is the backstop)", async () => {
    const rep1 = await ctx.as("rep1");
    const [a, b] = await Promise.all([rep1.post("/api/v1/leads", newLead()), rep1.post("/api/v1/leads", newLead())]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const count = await ctx.db.selectFrom("leads").select((eb) => eb.fn.countAll().as("n")).where("emailNormalized", "=", "test.lead@newco.example").executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(1);
  });

  it("cannot create a CONVERTED lead directly", async () => {
    expect((await (await ctx.as("rep1")).post("/api/v1/leads", newLead({ status: "CONVERTED" }))).status).toBe(400);
  });

  it("rejects unknown fields on update (strict schemas)", async () => {
    const res = await (await ctx.as("rep1")).patch(`/api/v1/leads/${LEAD.arjunRep1}`, { version: 1, organizationId: "b0000000-0000-4000-8000-000000000002" });
    expect(res.status).toBe(400);
  });
});

describe("leads: list, filter, sort, paginate", () => {
  it("paginates with metadata", async () => {
    const res = await (await ctx.as("admin")).get("/api/v1/leads?pageSize=3&page=2&sort=lastName:asc");
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 2, pageSize: 3, total: 10, totalPages: 4 });
    expect(res.body.data).toHaveLength(3);
  });

  it("filters by status, owner and score; searches by name", async () => {
    const admin = await ctx.as("admin");
    const q = await admin.get("/api/v1/leads?status=QUALIFIED&minScore=85");
    expect(q.body.data.map((l: { lastName: string }) => l.lastName).sort()).toEqual(["Verma", "Watanabe"]);
    expect((await admin.get("/api/v1/leads?ownerId=unassigned")).body.data.map((l: { id: string }) => l.id)).toEqual([LEAD.liamUnassigned]);
    expect((await admin.get("/api/v1/leads?q=ishaan ver")).body.data).toHaveLength(1);
  });

  it("sorting is whitelisted (SQL injection via sort is rejected)", async () => {
    const res = await (await ctx.as("admin")).get("/api/v1/leads?sort=" + encodeURIComponent("score;DROP TABLE leads"));
    expect(res.status).toBe(400);
  });

  it("search text is parameterized and LIKE wildcards are literal", async () => {
    const admin = await ctx.as("admin");
    expect((await admin.get("/api/v1/leads?q=" + encodeURIComponent("' OR 1=1 --"))).body.data).toEqual([]);
    expect((await admin.get("/api/v1/leads?q=%25")).body.data).toEqual([]); // "%" matches nothing, not everything
  });

  it("rejects pageSize over 100 and unknown status", async () => {
    const admin = await ctx.as("admin");
    expect((await admin.get("/api/v1/leads?pageSize=1000")).status).toBe(400);
    expect((await admin.get("/api/v1/leads?status=WINNING")).status).toBe(400);
  });
});

describe("optimistic locking and concurrent edits", () => {
  it("a stale version gets 409 VERSION_CONFLICT", async () => {
    const rep1 = await ctx.as("rep1");
    expect((await rep1.patch(`/api/v1/leads/${LEAD.arjunRep1}`, { jobTitle: "CTO & Co-founder", version: 1 })).status).toBe(200);
    const stale = await rep1.patch(`/api/v1/leads/${LEAD.arjunRep1}`, { jobTitle: "Overwrites!", version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("VERSION_CONFLICT");
  });

  it("two users editing the same deal at once: one wins, the other is told to reload (no lost update)", async () => {
    const [rep1, rep2] = [await ctx.as("rep1"), await ctx.as("rep2")];
    const [a, b] = await Promise.all([
      rep1.patch(`/api/v1/opportunities/${OPP.contosoRep1CollabRep2}`, { amount: 125000, version: 1 }),
      rep2.patch(`/api/v1/opportunities/${OPP.contosoRep1CollabRep2}`, { amount: 99000, version: 1 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const row = await ctx.db.selectFrom("opportunities").select(["amount", "version"]).where("id", "=", OPP.contosoRep1CollabRep2).executeTakeFirstOrThrow();
    expect(row.version).toBe(2);
    expect(Number(row.amount)).toBe(a.status === 200 ? 125000 : 99000);
  });

  it("every successful update is audited with a field diff", async () => {
    await (await ctx.as("rep1")).patch(`/api/v1/leads/${LEAD.arjunRep1}`, { status: "CONTACTED", version: 1 });
    const row = await ctx.db.selectFrom("auditLogs").select("changes").where("action", "=", "UPDATE").where("entityId", "=", LEAD.arjunRep1).executeTakeFirstOrThrow();
    expect(row.changes).toEqual({ status: { from: "NEW", to: "CONTACTED" } });
  });
});

describe("lead assignment (Incident 2 prevention)", () => {
  it("manager assigns a lead; team follows the new owner", async () => {
    const res = await (await ctx.as("manager")).post(`/api/v1/leads/${LEAD.liamUnassigned}/assign`, { ownerId: U.rep2.id, version: 1 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ ownerId: U.rep2.id, teamId: "30000000-0000-4000-8000-000000000001", version: 2 });
  });

  it.each([
    ["a support user", U.support.id],
    ["a user from another org", U.globexRep.id],
    ["a non-existent user", "10000000-0000-4000-8000-000000000999"],
  ])("refuses to assign a lead to %s", async (_label, ownerId) => {
    const res = await (await ctx.as("admin")).post(`/api/v1/leads/${LEAD.liamUnassigned}/assign`, { ownerId, version: 1 });
    expect(res.status).toBe(400);
  });

  it("refuses to assign to a deactivated rep", async () => {
    await ctx.db.updateTable("users").set({ isActive: false }).where("id", "=", U.rep3.id).execute();
    expect((await (await ctx.as("admin")).post(`/api/v1/leads/${LEAD.liamUnassigned}/assign`, { ownerId: U.rep3.id, version: 1 })).status).toBe(400);
  });
});

describe("lead conversion (one transaction)", () => {
  it("creates contact + company + opportunity and marks the lead converted", async () => {
    const res = await (await ctx.as("rep1")).post(`/api/v1/leads/${LEAD.arjunRep1}/convert`, { createOpportunity: { name: "BlueSky POS", amount: 25000 } });
    expect(res.status).toBe(200);
    const { contactId, companyId, opportunityId, reusedContact, lead } = res.body.data;
    expect(reusedContact).toBe(false);
    expect(lead).toMatchObject({ status: "CONVERTED", convertedContactId: contactId, convertedCompanyId: companyId, convertedOpportunityId: opportunityId });

    const rep1 = await ctx.as("rep1");
    const opp = (await rep1.get(`/api/v1/opportunities/${opportunityId}`)).body.data;
    expect(opp).toMatchObject({ amount: 25000, stageId: STAGE.prospecting, probability: 10, sourceLeadId: LEAD.arjunRep1, ownerId: U.rep1.id });
    expect(opp.contacts.map((c: { id: string }) => c.id)).toEqual([contactId]);
    expect(opp.history).toHaveLength(1);
    const contact = (await rep1.get(`/api/v1/contacts/${contactId}`)).body.data;
    expect(contact.companies).toEqual([expect.objectContaining({ id: companyId, name: "BlueSky Retail", isPrimary: true })]);
  });

  it("reuses an existing contact with the same email instead of creating a duplicate", async () => {
    const lead = await (await ctx.as("admin")).post("/api/v1/leads", { firstName: "Priya", lastName: "S", email: "priya.sharma@northwind.example", companyName: "Northwind Traders", ownerId: U.rep1.id });
    expect(lead.status).toBe(201);
    const res = await (await ctx.as("rep1")).post(`/api/v1/leads/${lead.body.data.id}/convert`, {});
    expect(res.body.data).toMatchObject({ reusedContact: true, contactId: CONTACT.priyaRep1, companyId: COMPANY.northwindRep1 });
  });

  it("converting twice is rejected; two parallel converts produce exactly one contact", async () => {
    const rep1 = await ctx.as("rep1");
    const [a, b] = await Promise.all([rep1.post(`/api/v1/leads/${LEAD.arjunRep1}/convert`, {}), rep1.post(`/api/v1/leads/${LEAD.arjunRep1}/convert`, {})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const contacts = await ctx.db.selectFrom("contacts").select("id").where("emailNormalized", "=", "arjun@bluesky.example").execute();
    expect(contacts).toHaveLength(1);
    const lead = (await rep1.get(`/api/v1/leads/${LEAD.arjunRep1}`)).body.data;
    expect((await rep1.patch(`/api/v1/leads/${LEAD.arjunRep1}`, { jobTitle: "x", version: lead.version })).status).toBe(409);
  });

  it("rolls back completely if the LAST step fails (no orphan contact or company)", async () => {
    const count = async (t: "contacts" | "companies") =>
      Number((await ctx.db.selectFrom(t).select((eb) => eb.fn.countAll().as("n")).executeTakeFirstOrThrow()).n);
    const [contactsBefore, companiesBefore] = [await count("contacts"), await count("companies")];
    // Company + contact are inserted first; the opportunity step then fails because there is no default pipeline.
    await ctx.db.updateTable("pipelines").set({ isDefault: false }).where("id", "=", PIPELINE).execute();
    const res = await (await ctx.as("rep1")).post(`/api/v1/leads/${LEAD.arjunRep1}/convert`, { createOpportunity: { name: "BlueSky POS", amount: 1000 } });
    expect(res.status).toBe(409);
    expect(await count("contacts")).toBe(contactsBefore);
    expect(await count("companies")).toBe(companiesBefore); // "BlueSky Retail" was created then rolled back
    const lead = await ctx.db.selectFrom("leads").select("status").where("id", "=", LEAD.arjunRep1).executeTakeFirstOrThrow();
    expect(lead.status).toBe("NEW");
  });

  it("unqualified leads cannot be converted", async () => {
    const res = await (await ctx.as("rep2")).post("/api/v1/leads/70000000-0000-4000-8000-000000000004/convert", {});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("INVALID_TRANSITION");
  });
});

describe("pipeline stage transitions (Kanban moves)", () => {
  const move = async (stageId: string, extra: object = {}, id = OPP.northwindPosRep1) => {
    const rep1 = await ctx.as("rep1");
    const opp = (await rep1.get(`/api/v1/opportunities/${id}`)).body.data;
    return rep1.patch(`/api/v1/opportunities/${id}/stage`, { stageId, version: opp.version, ...extra });
  };

  it("moving forward updates probability and appends history", async () => {
    const res = await move(STAGE.negotiation);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ stageId: STAGE.negotiation, probability: 75, stageName: "Negotiation", closedAt: null });
    const detail = (await (await ctx.as("rep1")).get(`/api/v1/opportunities/${OPP.northwindPosRep1}`)).body.data;
    expect(detail.history.at(-1)).toMatchObject({ fromStage: "Proposal", toStage: "Negotiation", changedBy: "Riya Rep" });
  });

  it("winning sets probability 100 and closedAt; losing requires a reason", async () => {
    expect((await move(STAGE.lost)).status).toBe(400);
    const lost = await move(STAGE.lost, { lostReason: "Went with a competitor" });
    expect(lost.body.data).toMatchObject({ probability: 0, lostReason: "Went with a competitor" });
    expect(lost.body.data.closedAt).not.toBeNull();
  });

  it("closing as won", async () => {
    const won = await move(STAGE.won);
    expect(won.body.data).toMatchObject({ probability: 100, lostReason: null });
  });

  it("rejects moving to the same stage and stale versions", async () => {
    expect((await move(STAGE.proposal)).status).toBe(400);
    const res = await (await ctx.as("rep1")).patch(`/api/v1/opportunities/${OPP.northwindPosRep1}/stage`, { stageId: STAGE.won, version: 99 });
    expect(res.status).toBe(409);
  });

  it("board groups visible deals by stage with totals", async () => {
    const res = await (await ctx.as("rep1")).get(`/api/v1/pipelines/${PIPELINE}/board`);
    expect(res.status).toBe(200);
    const cols = Object.fromEntries(res.body.data.columns.map((c: { stage: { name: string }; count: number; totalAmount: number }) => [c.stage.name, [c.count, c.totalAmount]]));
    // rep1 owns Northwind POS (Proposal 48k), Contoso (Negotiation 120k), Northwind loyalty (Won 22k) and collaborates on Litware (Proposal 42k)
    expect(cols).toMatchObject({ Proposal: [2, 90000], Negotiation: [1, 120000], "Closed Won": [1, 22000], Prospecting: [0, 0] });
  });
});

describe("contacts and companies: many-to-many integrity", () => {
  it("links a contact to an extra company and switches the primary safely", async () => {
    const rep1 = await ctx.as("rep1");
    const link = await rep1.post(`/api/v1/contacts/${CONTACT.priyaRep1}/companies`, { companyId: COMPANY.contosoRep1, isPrimary: true, jobTitle: "Board advisor" });
    expect(link.status).toBe(201);
    const companies = (await rep1.get(`/api/v1/contacts/${CONTACT.priyaRep1}`)).body.data.companies;
    expect(companies.filter((c: { isPrimary: boolean }) => c.isPrimary).map((c: { id: string }) => c.id)).toEqual([COMPANY.contosoRep1]);
    expect(companies).toHaveLength(2);
  });

  it("rejects a duplicate link and an invalid date range", async () => {
    const rep1 = await ctx.as("rep1");
    expect((await rep1.post(`/api/v1/contacts/${CONTACT.priyaRep1}/companies`, { companyId: COMPANY.northwindRep1 })).status).toBe(409);
    expect((await rep1.post(`/api/v1/contacts/${CONTACT.priyaRep1}/companies`, { companyId: COMPANY.contosoRep1, startedAt: "2025-01-01", endedAt: "2024-01-01" })).status).toBe(400);
  });

  it("company profile lists all its contacts (Fatima advises three companies)", async () => {
    const res = await (await ctx.as("rep1")).get(`/api/v1/companies/${COMPANY.northwindRep1}`);
    expect(res.body.data.contacts.map((c: { firstName: string }) => c.firstName).sort()).toEqual(["Daniel", "Fatima", "Priya"]);
    expect(res.body.data.opportunities.length).toBe(2);
  });

  it("unlinks a company", async () => {
    const rep1 = await ctx.as("rep1");
    expect((await rep1.delete(`/api/v1/contacts/${CONTACT.fatimaRep1}/companies/${COMPANY.contosoRep1}`)).status).toBe(204);
    expect((await rep1.delete(`/api/v1/contacts/${CONTACT.fatimaRep1}/companies/${COMPANY.contosoRep1}`)).status).toBe(404);
  });

  it("duplicate contact email and duplicate company domain are rejected", async () => {
    const rep1 = await ctx.as("rep1");
    expect((await rep1.post("/api/v1/contacts", { firstName: "P", lastName: "S", email: "PRIYA.SHARMA@northwind.example" })).status).toBe(409);
    const dupCo = await rep1.post("/api/v1/companies", { name: "Northwind Again", domain: "https://www.Northwind.example/home" });
    expect(dupCo.status).toBe(409);
    expect(dupCo.body.error.details.duplicateOf).toBe(COMPANY.northwindRep1);
  });

  it("a company with open deals cannot be deleted", async () => {
    const res = await (await ctx.as("manager")).delete(`/api/v1/companies/${COMPANY.contosoRep1}`);
    expect(res.status).toBe(409);
  });

  it("creating a contact with companies in one request", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/contacts", {
      firstName: "Nina", lastName: "Patel", email: "nina@contoso.example", phone: "+1 415 555 0199",
      companies: [{ companyId: COMPANY.contosoRep1, isPrimary: true }, { companyId: COMPANY.northwindRep1 }],
    });
    expect(res.status).toBe(201);
    const detail = (await (await ctx.as("rep1")).get(`/api/v1/contacts/${res.body.data.id}`)).body.data;
    expect(detail.companies).toHaveLength(2);
  });
});

describe("dependency failures", () => {
  it("database outage returns 503 with a safe message, and /ready reports not ready", async () => {
    const { createApp } = await import("../src/app.js");
    const { createDb } = await import("../src/db/index.js");
    const { createLogger } = await import("../src/lib/logger.js");
    const request = (await import("supertest")).default;
    const deadDb = createDb("postgresql://nobody:x@127.0.0.1:1/none", 1);
    const app = createApp({ config: ctx.config, db: deadDb, logger: createLogger("silent") });
    const token = await ctx.token("rep1");

    const ready = await request(app).get("/ready");
    expect(ready.status).toBe(503);
    const res = await request(app).get("/api/v1/leads").set("authorization", `Bearer ${token}`);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("DEPENDENCY_UNAVAILABLE");
    expect(JSON.stringify(res.body)).not.toMatch(/127\.0\.0\.1|nobody|ECONNREFUSED/);
    await deadDb.destroy();
  });
});
