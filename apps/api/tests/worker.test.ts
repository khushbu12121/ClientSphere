/**
 * End-to-end automation through the real worker: HTTP API -> outbox -> worker loop ->
 * BullMQ (real Redis) -> engine -> database. Skipped only if Redis is unreachable.
 */
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { engineTestHooks, retryConfig } from "../src/automation/engine.js";
import { createLogger } from "../src/lib/logger.js";
import { startWorker } from "../src/worker.js";
import { setupTestApp, U } from "./helpers.js";

const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:56379";
async function redisUp() {
  const r = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, retryStrategy: () => null });
  try { await r.connect(); await r.ping(); return true; } catch { return false; } finally { r.disconnect(); }
}
const up = await redisUp();
if (!up) process.stderr.write(`[worker.test] Redis not reachable at ${REDIS_URL}; worker tests SKIPPED\n`);

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 100));
  }
}

(up ? describe : describe.skip)("automation worker (BullMQ + Redis)", () => {
  const ctx = setupTestApp();
  let worker: Awaited<ReturnType<typeof startWorker>>;

  beforeAll(async () => {
    await ctx.reseed();
    retryConfig.baseMs = 50;
    worker = await startWorker({
      db: ctx.db, redisUrl: REDIS_URL, logger: createLogger("silent"),
      pollMs: 100, sweepMs: 300, overdueMs: 60_000, queueName: `automation-test-${Date.now()}`,
    });
  });
  afterAll(async () => {
    engineTestHooks.beforeAction = undefined;
    retryConfig.baseMs = 5_000;
    await worker.close();
    await worker.queue.obliterate({ force: true }).catch(() => undefined);
    await ctx.close();
  });

  it("a web lead created through the API is routed and gets a task — without anyone calling the engine", async () => {
    const res = await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Live", lastName: "Worker", email: "live@worker.example", source: "website" });
    expect(res.status).toBe(201);
    const task = await waitFor(() => ctx.db.selectFrom("tasks").select(["assigneeId", "leadId"]).where("leadId", "=", res.body.data.id).executeTakeFirst());
    expect(task.assigneeId).toBe(U.rep1.id);
    const lead = await ctx.db.selectFrom("leads").select("ownerId").where("id", "=", res.body.data.id).executeTakeFirstOrThrow();
    expect(lead.ownerId).toBe(U.rep1.id);
    expect(worker.stats.succeeded).toBeGreaterThanOrEqual(1);
  });

  it("a failing action is retried by the worker with backoff until it succeeds", async () => {
    let calls = 0;
    engineTestHooks.beforeAction = (a) => { if (a.type === "create_task" && ++calls <= 2) throw new Error("transient"); };
    const res = await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Retry", lastName: "Worker", email: "retry@worker.example", source: "website" });
    const ex = await waitFor(async () => {
      const row = await ctx.db.selectFrom("workflowExecutions").select(["status", "attempts"]).where("entityId", "=", res.body.data.id).executeTakeFirst();
      return row?.status === "SUCCEEDED" ? row : undefined;
    });
    expect(ex.attempts).toBe(3);
    expect(calls).toBe(3);
    engineTestHooks.beforeAction = undefined;
  });

  it("manual retry through the API is picked up by the worker's sweep", async () => {
    engineTestHooks.beforeAction = () => { throw new Error("hard down"); };
    const res = await (await ctx.as("marketing")).post("/api/v1/leads", { firstName: "Manual", lastName: "Retry", email: "manual@worker.example", source: "website" });
    const dead = await waitFor(async () => {
      const row = await ctx.db.selectFrom("workflowExecutions").select(["id", "status"]).where("entityId", "=", res.body.data.id).executeTakeFirst();
      return row?.status === "DEAD" ? row : undefined;
    });
    engineTestHooks.beforeAction = undefined;
    expect((await (await ctx.as("admin")).post(`/api/v1/automation/executions/${dead.id}/retry`)).status).toBe(202);
    await waitFor(async () => (await ctx.db.selectFrom("workflowExecutions").select("status").where("id", "=", dead.id).executeTakeFirst())?.status === "SUCCEEDED");
  });
});
