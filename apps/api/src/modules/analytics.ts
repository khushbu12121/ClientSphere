/**
 * Dashboard + sales analytics (Assessments 01 dashboard data, 06).
 *
 * - Every number is computed from records the caller can see (same visibility rules as lists).
 * - Simple counts/sums come straight from PostgreSQL.
 * - Forecast, velocity, stage conversion and win/loss come from the Python intelligence
 *   service (one implementation of each formula — see Incident 04). If that service is
 *   unavailable, the dashboard still loads and the forecast section says so; it never
 *   shows made-up numbers.
 */
import { Router } from "express";
import { sql } from "kysely";
import { z } from "zod";
import { assertPermission, hasPermission, type AuthUser } from "../access/context.js";
import { leadVisibility, opportunityVisibility } from "../access/policy.js";
import type { Database } from "../db/index.js";
import type { IntelligenceClient } from "../integrations/intelligence.js";
import { AppError } from "../lib/errors.js";
import { parse, toNumber } from "../lib/http.js";
import { fields } from "../lib/normalize.js";
import { currentUser } from "../middleware/core.js";
import { activityVisibility } from "./activities.js";
import { amountVisible } from "./opportunities.js";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const periodQuery = z.object({
  periodStart: fields.date.optional(),
  periodEnd: fields.date.optional(),
  pipelineId: fields.uuid.optional(),
}).transform((q) => {
  const end = q.periodEnd ?? isoDay(new Date(Date.now() + 90 * 86_400_000));
  const start = q.periodStart ?? isoDay(new Date(Date.now() - 90 * 86_400_000));
  return { ...q, periodStart: start, periodEnd: end };
}).refine((q) => q.periodEnd >= q.periodStart, { message: "periodEnd must be on or after periodStart", path: ["periodEnd"] })
  .refine((q) => Date.parse(q.periodEnd) - Date.parse(q.periodStart) <= 3 * 366 * 86_400_000, { message: "period can be at most 3 years", path: ["periodEnd"] });

async function pipelineFor(db: Database, u: AuthUser, pipelineId?: string) {
  let q = db.selectFrom("pipelines").select(["id", "name"]).where("organizationId", "=", u.organizationId);
  q = pipelineId ? q.where("id", "=", pipelineId) : q.where("isDefault", "=", true);
  const p = await q.executeTakeFirst();
  if (!p) throw new AppError(404, "NOT_FOUND", "Pipeline not found");
  return p;
}

/** Build the request for the Python service from the caller's VISIBLE records only. */
async function analyticsRequest(db: Database, u: AuthUser, period: { periodStart: string; periodEnd: string; pipelineId?: string }) {
  const pipeline = await pipelineFor(db, u, period.pipelineId);
  const stages = await db.selectFrom("pipelineStages").select(["id", "name", "position", "stageType"]).where("pipelineId", "=", pipeline.id).orderBy("position").execute();
  const opps = await db.selectFrom("opportunities")
    .select(["id", "ownerId", "amount", "currency", "probability", "stageId", "createdAt", "closedAt", "expectedCloseDate", "lostReason"])
    .where("organizationId", "=", u.organizationId).where("pipelineId", "=", pipeline.id).where("deletedAt", "is", null)
    .where(opportunityVisibility(u)).limit(500_000).execute();
  const history = new Map<string, { to_stage_id: string; changed_at: string }[]>();
  const ids = opps.map((o) => o.id);
  for (let i = 0; i < ids.length; i += 5_000) {
    const rows = await db.selectFrom("opportunityStageHistory").select(["opportunityId", "toStageId", "changedAt"])
      .where("opportunityId", "in", ids.slice(i, i + 5_000)).orderBy("changedAt").execute();
    for (const h of rows) {
      const list = history.get(h.opportunityId) ?? [];
      list.push({ to_stage_id: h.toStageId, changed_at: h.changedAt.toISOString() });
      history.set(h.opportunityId, list);
    }
  }
  const leads = hasPermission(u, "lead:read")
    ? await db.selectFrom("leads").select(["id", "status", "score", "createdAt", "source", "ownerId", "firstName", "lastName"])
        .where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(leadVisibility(u)).limit(500_000).execute()
    : [];
  return {
    pipeline,
    body: {
      as_of: new Date().toISOString(),
      period_start: period.periodStart,
      period_end: period.periodEnd,
      stages: stages.map((s) => ({ id: s.id, name: s.name, position: s.position, stage_type: s.stageType })),
      opportunities: opps.map((o) => ({
        id: o.id, owner_id: o.ownerId, amount: Number(o.amount), currency: o.currency, probability: o.probability, stage_id: o.stageId,
        created_at: o.createdAt.toISOString(), closed_at: o.closedAt?.toISOString() ?? null, expected_close_date: o.expectedCloseDate,
        lost_reason: o.lostReason, history: history.get(o.id) ?? [],
      })),
      leads: leads.map((l) => ({ id: l.id, status: l.status, score: l.score, created_at: l.createdAt.toISOString(), source: l.source, owner_id: l.ownerId, first_name: l.firstName, last_name: l.lastName })),
    },
  };
}

type Analytics = Record<string, unknown> & { forecast: Record<string, unknown> };

export function analyticsRouter(db: Database, intelligence: IntelligenceClient): Router {
  const r = Router();

  r.get("/analytics/sales", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "analytics:read");
    const period = parse(periodQuery, req.query, "query");
    const { pipeline, body } = await analyticsRequest(db, u, period);
    const { data, durationMs } = await intelligence.post<Analytics>("/v1/analytics/sales", body, req.requestId);
    res.json({ data, meta: { pipeline, scope: "records visible to you", opportunities: body.opportunities.length, leads: body.leads.length, computedBy: "intelligence-service", durationMs } });
  });

  r.get("/dashboard", async (req, res) => {
    const u = currentUser(req);
    const period = parse(periodQuery, req.query, "query");
    const showAmount = amountVisible(u);
    const canLeads = hasPermission(u, "lead:read");
    const canOpps = hasPermission(u, "opportunity:read");
    const from = new Date(`${period.periodStart}T00:00:00Z`);
    const to = new Date(`${period.periodEnd}T23:59:59.999Z`);

    const leadsSection = canLeads ? await (async () => {
      const base = db.selectFrom("leads").where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).where(leadVisibility(u));
      const [byStatus, created, bySource] = await Promise.all([
        base.select(["status", (eb) => eb.fn.countAll<string>().as("n")]).groupBy("status").execute(),
        base.where("createdAt", ">=", from).where("createdAt", "<=", to)
          .select([(eb) => eb.fn.countAll<string>().as("n"), sql<string>`count(*) FILTER (WHERE status = 'CONVERTED')`.as("converted")]).executeTakeFirstOrThrow(),
        base.select(["source", (eb) => eb.fn.countAll<string>().as("n")]).groupBy("source").orderBy(sql`count(*)`, "desc").limit(8).execute(),
      ]);
      const count = (s: string) => Number(byStatus.find((x) => x.status === s)?.n ?? 0);
      const createdN = Number(created.n);
      return {
        total: byStatus.reduce((a, x) => a + Number(x.n), 0),
        new: count("NEW"), contacted: count("CONTACTED"), qualified: count("QUALIFIED"), unqualified: count("UNQUALIFIED"), converted: count("CONVERTED"),
        createdInPeriod: createdN,
        conversionRate: createdN ? Number(created.converted) / createdN : null, // null = no data, not 0%
        bySource: bySource.map((s) => ({ source: s.source, count: Number(s.n) })),
      };
    })() : null;

    let pipelineSection: Record<string, unknown> | null = null;
    let forecast: Record<string, unknown> | null = null;
    if (canOpps) {
      const pipeline = await pipelineFor(db, u, period.pipelineId);
      const base = db.selectFrom("opportunities").innerJoin("pipelineStages as st", "st.id", "opportunities.stageId")
        .where("opportunities.organizationId", "=", u.organizationId).where("opportunities.pipelineId", "=", pipeline.id)
        .where("opportunities.deletedAt", "is", null).where(opportunityVisibility(u));
      const [byStage, closed] = await Promise.all([
        base.select(["st.id", "st.name", "st.position", "st.stageType", (eb) => eb.fn.countAll<string>().as("n"), (eb) => eb.fn.sum<string>("opportunities.amount").as("amount")])
          .groupBy(["st.id", "st.name", "st.position", "st.stageType"]).orderBy("st.position").execute(),
        base.where("st.stageType", "in", ["WON", "LOST"]).where("opportunities.closedAt", ">=", from).where("opportunities.closedAt", "<=", to)
          .select(["st.stageType", (eb) => eb.fn.countAll<string>().as("n"), (eb) => eb.fn.sum<string>("opportunities.amount").as("amount")]).groupBy("st.stageType").execute(),
      ]);
      const open = byStage.filter((s) => s.stageType === "OPEN");
      const won = closed.find((c) => c.stageType === "WON");
      const lost = closed.find((c) => c.stageType === "LOST");
      const wonN = Number(won?.n ?? 0);
      const lostN = Number(lost?.n ?? 0);
      const money = (v: string | null | undefined) => (showAmount ? toNumber(v ?? "0") : undefined);
      pipelineSection = {
        pipeline,
        totalOpportunities: byStage.reduce((a, s) => a + Number(s.n), 0),
        openOpportunities: open.reduce((a, s) => a + Number(s.n), 0),
        pipelineValue: showAmount ? open.reduce((a, s) => a + Number(s.amount ?? 0), 0) : undefined,
        wonInPeriod: { count: wonN, amount: money(won?.amount) },
        lostInPeriod: { count: lostN, amount: money(lost?.amount) },
        winRate: wonN + lostN ? wonN / (wonN + lostN) : null,
        byStage: byStage.map((s) => ({ stageId: s.id, stage: s.name, stageType: s.stageType, count: Number(s.n), amount: money(s.amount) })),
      };

      // Forecast via the intelligence service; degrade gracefully.
      if (showAmount) {
        try {
          const { body } = await analyticsRequest(db, u, period);
          // Fail fast on the dashboard: 3 s, no retries (the full analytics page retries).
          const { data } = await intelligence.post<Analytics>("/v1/analytics/sales", body, req.requestId, { timeoutMs: 3_000, retries: 0 });
          forecast = { available: true, ...data.forecast };
        } catch (err) {
          const reason = err instanceof AppError ? err.message : "forecast could not be computed";
          forecast = { available: false, reason };
        }
      } else {
        forecast = { available: false, reason: "deal amounts are hidden for your role" };
      }
    }

    const recentActivities = hasPermission(u, "activity:read")
      ? await db.selectFrom("activities").leftJoin("users", "users.id", "activities.ownerId")
          .select(["activities.id", "activities.type", "activities.subject", "activities.occurredAt", "users.fullName as ownerName",
            "activities.leadId", "activities.contactId", "activities.companyId", "activities.opportunityId"])
          .where("activities.organizationId", "=", u.organizationId).where(activityVisibility(u))
          .orderBy("activities.occurredAt", "desc").orderBy("activities.id").limit(10).execute()
      : null;

    const tasksDue = hasPermission(u, "task:read")
      ? await db.selectFrom("tasks").select(["id", "title", "dueAt", "priority", "status", sql<boolean>`due_at < now()`.as("isOverdue")])
          .where("organizationId", "=", u.organizationId).where("assigneeId", "=", u.id).where("status", "in", ["OPEN", "IN_PROGRESS"])
          .where("dueAt", "<=", new Date(Date.now() + 7 * 86_400_000)).orderBy("dueAt").limit(10).execute()
      : null;

    res.json({
      data: { period: { start: period.periodStart, end: period.periodEnd }, leads: leadsSection, pipeline: pipelineSection, forecast, recentActivities, tasksDue },
      meta: { scope: "records visible to you", generatedAt: new Date().toISOString() },
    });
  });

  return r;
}
