import { Router } from "express";
import { z } from "zod";
import { assertPermission } from "../access/context.js";
import { opportunityVisibility } from "../access/policy.js";
import type { Database } from "../db/index.js";
import { notFound } from "../lib/errors.js";
import { parse, toNumber, uuidParam } from "../lib/http.js";
import { currentUser } from "../middleware/core.js";
import { amountVisible } from "./opportunities.js";

export function pipelinesRouter(db: Database): Router {
  const r = Router();

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:read");
    const pipelines = await db.selectFrom("pipelines").select(["id", "name", "isDefault"]).where("organizationId", "=", u.organizationId).orderBy("name").execute();
    const stages = pipelines.length
      ? await db.selectFrom("pipelineStages").selectAll().where("pipelineId", "in", pipelines.map((p) => p.id)).orderBy("position").execute()
      : [];
    res.json({ data: pipelines.map((p) => ({ ...p, stages: stages.filter((s) => s.pipelineId === p.id) })) });
  });

  /** Kanban board: visible deals grouped by stage, with per-stage count and value (one query for totals, one for cards). */
  r.get("/:id/board", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "opportunity:read");
    const id = parse(uuidParam, req.params.id, "id");
    const { perStage } = parse(z.object({ perStage: z.coerce.number().int().min(1).max(200).default(50) }), req.query, "query");
    const pipeline = await db.selectFrom("pipelines").select(["id", "name"]).where("id", "=", id).where("organizationId", "=", u.organizationId).executeTakeFirst();
    if (!pipeline) throw notFound("Pipeline");
    const showAmount = amountVisible(u);

    const visible = db.selectFrom("opportunities")
      .where("opportunities.pipelineId", "=", id)
      .where("opportunities.organizationId", "=", u.organizationId)
      .where("opportunities.deletedAt", "is", null)
      .where(opportunityVisibility(u));

    const stages = await db.selectFrom("pipelineStages").selectAll().where("pipelineId", "=", id).orderBy("position").execute();
    // One bounded query per stage (stages are few) so a busy stage never crowds out the others.
    const [totals, cardsByStage] = await Promise.all([
      visible.select(["opportunities.stageId", (eb) => eb.fn.countAll<string>().as("count"), (eb) => eb.fn.sum<string>("opportunities.amount").as("amount")])
        .groupBy("opportunities.stageId").execute(),
      Promise.all(stages.map((s) =>
        visible.where("opportunities.stageId", "=", s.id)
          .leftJoin("companies", "companies.id", "opportunities.companyId").leftJoin("users", "users.id", "opportunities.ownerId")
          .select(["opportunities.id", "opportunities.name", "opportunities.amount", "opportunities.probability", "opportunities.expectedCloseDate",
            "opportunities.stageId", "opportunities.version", "opportunities.ownerId", "users.fullName as ownerName", "companies.name as companyName"])
          .orderBy("opportunities.expectedCloseDate", (ob) => ob.asc().nullsLast()).orderBy("opportunities.id")
          .limit(perStage).execute())),
    ]);

    res.json({
      data: {
        pipeline,
        columns: stages.map((s, i) => {
          const t = totals.find((x) => x.stageId === s.id);
          return {
            stage: s,
            count: Number(t?.count ?? 0),
            totalAmount: showAmount ? toNumber(t?.amount ?? "0") : undefined,
            cards: cardsByStage[i]!
              .map(({ amount, ...c }) => (showAmount ? { ...c, amount: toNumber(amount) } : c)),
          };
        }),
      },
    });
  });

  return r;
}
