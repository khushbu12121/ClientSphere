/**
 * Dashboard + analytics. Expected numbers are worked out by hand from database/seed/seed.sql
 * (dates there are relative to now(), so these stay valid). Uses the REAL Python service.
 */
import { afterAll, describe, expect, it } from "vitest";
import { IntelligenceClient } from "../src/integrations/intelligence.js";
import { setupTestApp } from "./helpers.js";
import { INTEL_TOKEN, startRealIntelligence } from "./intelligence-server.js";

const real = await startRealIntelligence(18101);
if (!real) process.stderr.write("[analytics.test] Python intelligence service could not start; real-service analytics tests SKIPPED\n");

(real ? describe : describe.skip)("dashboard and analytics (real intelligence service)", () => {
  const ctx = setupTestApp({}, { intelligence: new IntelligenceClient({ baseUrl: real?.url ?? "", token: INTEL_TOKEN }) });
  afterAll(async () => {
    await ctx.close();
    await real?.stop();
  });

  it("admin dashboard: KPIs from the database, forecast from the intelligence service", async () => {
    await ctx.reseed();
    const res = await (await ctx.as("admin")).get("/api/v1/dashboard");
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.leads).toMatchObject({ total: 10, new: 4, contacted: 2, qualified: 3, unqualified: 1, converted: 0, createdInPeriod: 10, conversionRate: 0 });
    // Open: Northwind POS 48k, Contoso 120k, Fabrikam fleet 36k, Tailspin e-com 15k, Litware tooling 42k
    expect(d.pipeline).toMatchObject({ totalOpportunities: 10, openOpportunities: 5, pipelineValue: 261000, wonInPeriod: { count: 3, amount: 102000 }, lostInPeriod: { count: 2, amount: 48000 }, winRate: 0.6 });
    // Weighted: 48k×.5 + 120k×.75 + 36k×.25 + 15k×.1 + 42k×.5
    expect(d.forecast).toMatchObject({ available: true, closed_won_in_period: 102000, totals: { weighted: 145500, pipeline_amount: 261000 } });
    expect(d.recentActivities.length).toBeGreaterThan(0);
    expect(d.pipeline.byStage.map((s: { stage: string }) => s.stage)).toEqual(["Prospecting", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"]);
  });

  it("a rep's dashboard only counts deals the rep can see", async () => {
    const d = (await (await ctx.as("rep1")).get("/api/v1/dashboard")).body.data;
    // rep1: Northwind POS 48k, Contoso 120k, Litware tooling 42k (collaborator) open; Northwind loyalty 22k won
    expect(d.pipeline).toMatchObject({ openOpportunities: 3, pipelineValue: 210000, wonInPeriod: { count: 1, amount: 22000 }, lostInPeriod: { count: 0 }, winRate: 1 });
    expect(d.tasksDue.map((t: { title: string }) => t.title)).toEqual(expect.arrayContaining(["Call Arjun back", "Send revised Contoso pricing"]));
  });

  it("support and marketing see only the sections their role allows", async () => {
    const support = (await (await ctx.as("support")).get("/api/v1/dashboard")).body.data;
    expect(support.leads).toBeNull();
    expect(support.pipeline).toBeNull();
    expect(support.forecast).toBeNull();
    const mkt = (await (await ctx.as("marketing")).get("/api/v1/dashboard")).body.data;
    expect(mkt.leads.total).toBe(10);
    expect(mkt.pipeline).toBeNull();
  });

  it("sales analytics for a manager are scoped to the manager's teams", async () => {
    const res = await (await ctx.as("manager")).get("/api/v1/analytics/sales");
    expect(res.status).toBe(200);
    expect(res.body.meta).toMatchObject({ scope: "records visible to you", opportunities: 6, computedBy: "intelligence-service" });
    const wl = res.body.data.win_loss;
    expect(wl).toMatchObject({ won_count: 2, lost_count: 1, won_amount: 76000, win_rate: 0.6667, lost_reasons: { "Budget frozen": 1 } });
    expect(res.body.data.velocity.open_deals).toBe(3);
    expect(res.body.data.stage_conversion[0]).toMatchObject({ stage: "Prospecting", reached: 6 });
    expect(res.body.data.assumptions.length).toBeGreaterThan(3);
  });

  it("reps have no analytics permission; periods are validated", async () => {
    expect((await (await ctx.as("rep1")).get("/api/v1/analytics/sales")).status).toBe(403);
    const admin = await ctx.as("admin");
    expect((await admin.get("/api/v1/analytics/sales?periodStart=2026-12-01&periodEnd=2026-11-01")).status).toBe(400);
    expect((await admin.get("/api/v1/analytics/sales?periodStart=yesterday")).status).toBe(400);
  });
});

describe("dashboard when the intelligence service is down", () => {
  const ctx = setupTestApp({}, { intelligence: new IntelligenceClient({ baseUrl: "http://127.0.0.1:1", token: INTEL_TOKEN, retries: 2, backoffMs: 500 }) });
  afterAll(() => ctx.close());

  it("still loads quickly; forecast says unavailable instead of inventing numbers", async () => {
    await ctx.reseed();
    const started = Date.now();
    const res = await (await ctx.as("admin")).get("/api/v1/dashboard");
    expect(Date.now() - started).toBeLessThan(4000); // dashboard does not wait for retries
    expect(res.status).toBe(200);
    expect(res.body.data.pipeline.pipelineValue).toBe(261000);
    expect(res.body.data.forecast).toEqual({ available: false, reason: "Intelligence service is unavailable. Try again shortly." });
  });

  it("the analytics page itself returns 503", async () => {
    const res = await (await ctx.as("admin")).get("/api/v1/analytics/sales");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("DEPENDENCY_UNAVAILABLE");
  });
});
