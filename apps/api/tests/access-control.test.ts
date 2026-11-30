/**
 * Assessment 04 + capstone: authorization is enforced by the API/database, not the UI.
 * Every test calls the real HTTP API as a seed user and checks what comes back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COMPANY, CONTACT, LEAD, OPP, setupTestApp, STAGE, U, type UserKey } from "./helpers.js";

const ctx = setupTestApp();
beforeAll(() => ctx.reseed());
afterAll(() => ctx.close());

const ids = (body: { data: { id: string }[] }) => body.data.map((r) => r.id).sort();
const list = async (who: UserKey, path: string) => (await ctx.as(who)).get(`/api/v1/${path}?pageSize=100`);

describe("organization boundary (multi-tenancy)", () => {
  it("never lists another organization's records, even for admins", async () => {
    for (const path of ["leads", "contacts", "companies", "opportunities"]) {
      const res = await list("admin", path);
      expect(res.status).toBe(200);
      const all = JSON.stringify(res.body);
      expect(all).not.toContain("Globex");
      expect(all).not.toContain("secret");
    }
  });

  it.each([
    ["leads", LEAD.globexSecret],
    ["contacts", CONTACT.globexHidden],
    ["companies", COMPANY.globexSecret],
    ["opportunities", OPP.globexSecret],
  ])("GET/PATCH/DELETE another org's %s returns 404 (existence not revealed)", async (path, id) => {
    const admin = await ctx.as("admin");
    expect((await admin.get(`/api/v1/${path}/${id}`)).status).toBe(404);
    expect((await admin.patch(`/api/v1/${path}/${id}`, { version: 1 })).status).toBe(404);
    expect((await admin.delete(`/api/v1/${path}/${id}`)).status).toBe(404);
  });

  it("cannot attach another org's company to own records", async () => {
    const res = await (await ctx.as("admin")).post(`/api/v1/contacts/${CONTACT.priyaRep1}/companies`, { companyId: COMPANY.globexSecret });
    expect(res.status).toBe(400);
  });

  it("cannot move a deal into another org's pipeline stage", async () => {
    const opp = (await (await ctx.as("admin")).get(`/api/v1/opportunities/${OPP.northwindPosRep1}`)).body.data;
    const res = await (await ctx.as("admin")).patch(`/api/v1/opportunities/${OPP.northwindPosRep1}/stage`, { stageId: STAGE.globexOpen, version: opp.version });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_TRANSITION");
  });

  it("the Globex user sees only Globex data", async () => {
    const res = await list("globexRep", "leads");
    expect(ids(res.body)).toEqual([LEAD.globexSecret]);
  });
});

describe("sales rep visibility: own + shared + deal team", () => {
  it("rep1 sees own leads plus the West lead shared with her, not other reps' leads", async () => {
    const got = ids((await list("rep1", "leads")).body);
    expect(got).toContain(LEAD.arjunRep1);
    expect(got).toContain(LEAD.oluRep3SharedWithRep1); // record_shares READ
    expect(got).not.toContain(LEAD.kenRep2);
    expect(got).not.toContain(LEAD.evaRep3);
    expect(got).not.toContain(LEAD.liamUnassigned);
  });

  it("a READ share allows viewing but not editing", async () => {
    const rep1 = await ctx.as("rep1");
    const lead = (await rep1.get(`/api/v1/leads/${LEAD.oluRep3SharedWithRep1}`)).body.data;
    const res = await rep1.patch(`/api/v1/leads/${LEAD.oluRep3SharedWithRep1}`, { jobTitle: "Hijacked", version: lead.version });
    expect(res.status).toBe(403);
  });

  it("direct GET of an invisible record is 404, not 403", async () => {
    expect((await (await ctx.as("rep1")).get(`/api/v1/leads/${LEAD.kenRep2}`)).status).toBe(404);
  });

  it("collaborators see and can edit the deal; non-team reps cannot see it", async () => {
    const rep2 = await ctx.as("rep2"); // collaborator on Contoso
    const res = await rep2.get(`/api/v1/opportunities/${OPP.contosoRep1CollabRep2}`);
    expect(res.status).toBe(200);
    expect(res.body.data.collaborators.map((c: { id: string }) => c.id).sort()).toEqual([U.rep1.id, U.rep2.id].sort());
    expect((await rep2.patch(`/api/v1/opportunities/${OPP.contosoRep1CollabRep2}`, { name: "Contoso analytics suite v2", version: res.body.data.version })).status).toBe(200);
    expect((await (await ctx.as("rep3")).get(`/api/v1/opportunities/${OPP.contosoRep1CollabRep2}`)).status).toBe(404);
  });

  it("capstone: collaborating on a deal makes its company visible to a rep from another team", async () => {
    // rep1 (East) collaborates on Litware dev tooling, owned by rep3 (West)
    const companies = ids((await list("rep1", "companies")).body);
    expect(companies).toContain(COMPANY.litwareRep3);
    expect(companies).not.toContain(COMPANY.tailspinRep3); // no deal with Tailspin
    // but rep1 cannot edit rep3's company
    const c = (await (await ctx.as("rep1")).get(`/api/v1/companies/${COMPANY.litwareRep3}`)).body.data;
    expect((await (await ctx.as("rep1")).patch(`/api/v1/companies/${COMPANY.litwareRep3}`, { industry: "x", version: c.version })).status).toBe(403);
  });

  it("contacts on a visible deal are visible; contact at an owned company is visible", async () => {
    const got = ids((await list("rep1", "contacts")).body);
    expect(got).toEqual(expect.arrayContaining([CONTACT.priyaRep1, CONTACT.danielRep1, CONTACT.fatimaRep1]));
    expect(got).not.toContain(CONTACT.tomRep3);
  });
});

describe("manager visibility: managed teams only", () => {
  it("East manager sees East reps' deals but not West's", async () => {
    const got = ids((await list("manager", "opportunities")).body);
    expect(got).toEqual(expect.arrayContaining([OPP.northwindPosRep1, OPP.fabrikamRep2, OPP.adventureWonRep2]));
    expect(got).not.toContain(OPP.tailspinRep3);
  });

  it("West manager sees West deals, not East deals", async () => {
    const got = ids((await list("westManager", "opportunities")).body);
    expect(got).toContain(OPP.tailspinRep3);
    expect(got).not.toContain(OPP.northwindPosRep1);
  });

  it("managers see unassigned leads (to route them); reps do not", async () => {
    expect(ids((await list("manager", "leads")).body)).toContain(LEAD.liamUnassigned);
    expect(ids((await list("rep2", "leads")).body)).not.toContain(LEAD.liamUnassigned);
  });
});

describe("role permissions", () => {
  it.each([
    ["support", "leads", 403],
    ["support", "opportunities", 403],
    ["support", "contacts", 200],
    ["marketing", "opportunities", 403],
    ["marketing", "leads", 200],
  ] as const)("%s GET /%s -> %i", async (who, path, status) => {
    expect((await list(who, path)).status).toBe(status);
  });

  it("support can read contacts but not create them", async () => {
    const res = await (await ctx.as("support")).post("/api/v1/contacts", { firstName: "A", lastName: "B" });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain("contact:write");
  });

  it("reps cannot delete leads or assign them", async () => {
    const rep1 = await ctx.as("rep1");
    expect((await rep1.delete(`/api/v1/leads/${LEAD.arjunRep1}`)).status).toBe(403);
    expect((await rep1.post(`/api/v1/leads/${LEAD.arjunRep1}/assign`, { ownerId: U.rep2.id, version: 1 })).status).toBe(403);
  });

  it("reps cannot reopen a won deal; managers can", async () => {
    // rep2 owns the won Adventure Works deal
    const deal = (await (await ctx.as("rep2")).get(`/api/v1/opportunities/${OPP.adventureWonRep2}`)).body.data;
    const asRep = await (await ctx.as("rep2")).patch(`/api/v1/opportunities/${OPP.adventureWonRep2}/stage`, { stageId: STAGE.negotiation, version: deal.version });
    expect(asRep.status).toBe(403);
    const asMgr = await (await ctx.as("manager")).patch(`/api/v1/opportunities/${OPP.adventureWonRep2}/stage`, { stageId: STAGE.negotiation, version: deal.version });
    expect(asMgr.status).toBe(200);
    expect(asMgr.body.data.closedAt).toBeNull();
  });
});

describe("field restrictions", () => {
  it("marketing never receives contact phone numbers (list and detail)", async () => {
    const mkt = await ctx.as("marketing");
    const listRes = await mkt.get("/api/v1/contacts?pageSize=100");
    expect(listRes.body.data.length).toBeGreaterThan(0);
    expect(listRes.body.data.every((c: object) => !("phone" in c))).toBe(true);
    const detail = await mkt.get(`/api/v1/contacts/${CONTACT.priyaRep1}`);
    expect(detail.body.data.phone).toBeUndefined();
    expect(detail.body.data.email).toBe("Priya.Sharma@northwind.example");
  });

  it("admins do receive phone numbers", async () => {
    expect((await (await ctx.as("admin")).get(`/api/v1/contacts/${CONTACT.priyaRep1}`)).body.data.phone).toBe("+91 98765 43210");
  });

  it("support sees companies but not deal amounts on them", async () => {
    const res = await (await ctx.as("support")).get(`/api/v1/companies/${COMPANY.contosoRep1}`);
    expect(res.status).toBe(200);
    expect(res.body.data.opportunities).toEqual([]); // no opportunity:read
  });

  it("reps can read but not write company annual revenue", async () => {
    const rep1 = await ctx.as("rep1");
    const c = (await rep1.get(`/api/v1/companies/${COMPANY.northwindRep1}`)).body.data;
    expect(c.annualRevenue).toBe(52000000);
    const res = await rep1.patch(`/api/v1/companies/${COMPANY.northwindRep1}`, { annualRevenue: 1, version: c.version });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FIELD_RESTRICTED");
    expect((await rep1.patch(`/api/v1/companies/${COMPANY.northwindRep1}`, { industry: "Retail & POS", version: c.version })).status).toBe(200);
  });
});

describe("sensitive data access is audited", () => {
  it("viewing a contact's email/phone writes a SENSITIVE_READ audit row with actor and request id", async () => {
    const res = await (await ctx.as("rep1")).get(`/api/v1/contacts/${CONTACT.danielRep1}`).set("x-request-id", "audit-test-0001");
    expect(res.status).toBe(200);
    const row = await ctx.db.selectFrom("auditLogs").selectAll().where("action", "=", "SENSITIVE_READ")
      .where("entityId", "=", CONTACT.danielRep1).where("requestId", "=", "audit-test-0001").executeTakeFirst();
    expect(row).toMatchObject({ actorId: U.rep1.id, entityType: "CONTACT" });
    expect(row!.changes).toEqual({ fields: ["email", "phone"] });
  });

  it("marketing's audit row records only the fields actually shown", async () => {
    await (await ctx.as("marketing")).get(`/api/v1/contacts/${CONTACT.danielRep1}`).set("x-request-id", "audit-test-0002");
    const row = await ctx.db.selectFrom("auditLogs").select("changes").where("requestId", "=", "audit-test-0002").executeTakeFirst();
    expect(row!.changes).toEqual({ fields: ["email"] });
  });
});
