import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Router } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { sql } from "kysely";
import { pinoHttp } from "pino-http";
import { AuthService } from "./auth/service.js";
import { authRouter } from "./auth/routes.js";
import type { Config } from "./config.js";
import type { Database } from "./db/index.js";
import { AppError } from "./lib/errors.js";
import type { Logger } from "./lib/logger.js";
import { authenticate, errorHandler, notFoundHandler, requestId } from "./middleware/core.js";
import { Metrics } from "./lib/metrics.js";
import { crmRouter } from "./modules/index.js";

export interface AppDeps {
  config: Config;
  db: Database;
  logger: Logger;
}

export function createApp({ config, db, logger }: AppDeps) {
  const app = express();
  const auth = new AuthService(db, config);
  const metrics = new Metrics();

  app.disable("x-powered-by");
  app.set("trust proxy", "loopback"); // only trust X-Forwarded-For from a local reverse proxy
  app.use(requestId);
  app.use(pinoHttp({ logger, genReqId: (req) => (req as express.Request).requestId, autoLogging: { ignore: (req) => req.url === "/health" } }));
  app.use(metrics.middleware());
  app.use(helmet());
  app.use(
    cors({
      origin: config.CORS_ORIGINS.split(",").map((o) => o.trim()),
      credentials: true,
      allowedHeaders: ["authorization", "content-type", "x-request-id", "x-requested-with", "if-match"],
      exposedHeaders: ["x-request-id", "retry-after"],
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  // ---- probes (no auth) ----
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "api" });
  });
  app.get("/ready", async (_req, res) => {
    try {
      await sql`select 1`.execute(db);
      res.json({ status: "ready", checks: { database: "ok" } });
    } catch {
      res.status(503).json({ status: "not_ready", checks: { database: "unavailable" } });
    }
  });
  app.get("/metrics", (_req, res) => {
    res.type("text/plain").send(metrics.render());
  });

  // ---- API v1 ----
  const v1 = Router();
  v1.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.RATE_LIMIT_PER_MINUTE,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      handler: () => {
        throw new AppError(429, "RATE_LIMITED", "Too many requests. Slow down.", { retryAfterSeconds: 60 });
      },
    }),
  );
  v1.use("/auth", authRouter(db, auth, config));
  v1.use(authenticate(db, auth), crmRouter(db));
  app.use("/api/v1", v1);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
