/**
 * Automation worker (separate process, same codebase as the API so business rules are
 * never duplicated). Start: `npm run worker` (or the `worker` service in docker compose).
 *
 * Loops (each guarded so it never overlaps itself):
 *   every 1 s   dispatchEvents  -> new executions -> BullMQ jobs (delayed until run_at)
 *   every 15 s  recovery sweep  -> re-queue due PENDING/FAILED executions (crash/restart safety, manual retries)
 *   every 60 s  overdue scan    -> TASK_OVERDUE events
 * BullMQ is only transport: correctness (idempotency, attempts, DEAD state) lives in PostgreSQL.
 */
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Queue, Worker, type ConnectionOptions } from "bullmq";
import { z } from "zod";
import { createDb, type Database } from "./db/index.js";
import { dispatchEvents, dueExecutions, runExecution, scanOverdueTasks } from "./automation/engine.js";
import { createLogger, type Logger } from "./lib/logger.js";

export const QUEUE_NAME = "automation";

export interface WorkerOptions {
  db: Database;
  redisUrl: string;
  logger: Logger;
  pollMs?: number;
  sweepMs?: number;
  overdueMs?: number;
  concurrency?: number;
  queueName?: string;
}

function redisConnection(url: string): ConnectionOptions {
  const u = new URL(url);
  return { host: u.hostname, port: Number(u.port || 6379), password: u.password || undefined, db: Number(u.pathname.slice(1) || 0), maxRetriesPerRequest: null };
}

export async function startWorker(opts: WorkerOptions) {
  const { db, logger } = opts;
  const connection = redisConnection(opts.redisUrl);
  const queueName = opts.queueName ?? QUEUE_NAME;
  const queue = new Queue(queueName, { connection });
  const stats = { dispatched: 0, succeeded: 0, failed: 0, dead: 0, overdue: 0, lastLoopAt: null as Date | null };

  /** jobId includes run_at, so re-scheduling the same execution for the same time is a no-op. */
  const schedule = (executionId: string, runAt: Date) =>
    queue.add("run", { executionId }, {
      jobId: `${executionId}-${runAt.getTime()}`,
      delay: Math.max(0, runAt.getTime() - Date.now()),
      attempts: 1, // retries are scheduled from the database (run_at), not by BullMQ
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });

  const worker = new Worker(
    queueName,
    async (job) => {
      const executionId = String(job.data.executionId);
      const outcome = await runExecution(db, executionId);
      const log = { executionId, outcome: outcome.status };
      switch (outcome.status) {
        case "SUCCEEDED": stats.succeeded++; logger.info(log, "automation execution succeeded"); break;
        case "NOT_DUE": await schedule(executionId, outcome.runAt); break;
        case "FAILED": stats.failed++; logger.warn({ ...log, error: outcome.error, attempts: outcome.attempts }, "automation execution failed; retry scheduled"); await schedule(executionId, outcome.retryAt); break;
        case "DEAD": stats.dead++; logger.error({ ...log, error: outcome.error, attempts: outcome.attempts }, "automation execution is DEAD (needs manual retry)"); break;
        case "ALREADY_DONE": break;
      }
      return outcome.status;
    },
    { connection, concurrency: opts.concurrency ?? 5 },
  );
  worker.on("error", (err) => logger.error({ err }, "worker error"));

  const loop = (name: string, ms: number, fn: () => Promise<void>) => {
    let running = false;
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await fn();
        stats.lastLoopAt = new Date();
      } catch (err) {
        logger.error({ err, loop: name }, "worker loop failed; will retry next tick");
      } finally {
        running = false;
      }
    }, ms);
    return timer;
  };

  const timers = [
    loop("dispatch", opts.pollMs ?? 1000, async () => {
      const scheduled = await dispatchEvents(db);
      stats.dispatched += scheduled.length;
      for (const s of scheduled) await schedule(s.id, s.runAt);
    }),
    loop("sweep", opts.sweepMs ?? 15_000, async () => {
      for (const id of await dueExecutions(db)) {
        const row = await db.selectFrom("workflowExecutions").select("runAt").where("id", "=", id).executeTakeFirst();
        if (row) await schedule(id, row.runAt);
      }
    }),
    loop("overdue", opts.overdueMs ?? 60_000, async () => {
      stats.overdue += await scanOverdueTasks(db);
    }),
  ];

  await worker.waitUntilReady();
  logger.info({ queue: queueName }, "automation worker started");

  return {
    stats,
    queue,
    async close() {
      timers.forEach(clearInterval);
      await worker.close(); // waits for in-flight jobs to finish
      await queue.close();
    },
  };
}

// ---------------- process entry point ----------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const env = z.object({
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url().default("redis://localhost:56379"),
    LOG_LEVEL: z.string().default("info"),
    WORKER_HEALTH_PORT: z.coerce.number().int().default(4200),
  }).parse(process.env);
  const logger = createLogger(env.LOG_LEVEL).child({ service: "worker" });
  const db = createDb(env.DATABASE_URL, 5);
  const w = await startWorker({ db, redisUrl: env.REDIS_URL, logger });

  // Small health endpoint for the Docker healthcheck.
  const health: Server = createServer(async (_req, res) => {
    const counts = await w.queue.getJobCounts("waiting", "delayed", "active", "failed").catch(() => null);
    res.writeHead(counts ? 200 : 503, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: counts ? "ok" : "redis_unavailable", queue: counts, stats: w.stats }));
  }).listen(env.WORKER_HEALTH_PORT);

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "worker shutting down");
    health.close();
    await w.close();
    await db.destroy();
    logger.info("worker shutdown complete");
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}
