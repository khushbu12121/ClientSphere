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
import { docsRouter } from "./docs.js";
import { IntelligenceClient } from "./integrations/intelligence.js";
import { sandboxAdapters, type ProviderAdapters } from "./integrations/providers.js";
import { publicRouter } from "./modules/webhooks.js";

export interface AppDeps {
  config: Config;
  db: Database;
  logger: Logger;
  /** Injected in tests; built from config otherwise. */
  intelligence?: IntelligenceClient;
  /** Provider adapters (sandbox by default; tests inject failing/slow ones). */
  adapters?: ProviderAdapters;
}

export function createApp({ config, db, logger, intelligence, adapters = sandboxAdapters }: AppDeps) {
  const app = express();
  const auth = new AuthService(db, config);
  const metrics = new Metrics();
  const intel =
    intelligence ??
    new IntelligenceClient({ baseUrl: config.INTELLIGENCE_URL, token: config.INTELLIGENCE_INTERNAL_TOKEN, timeoutMs: config.INTELLIGENCE_TIMEOUT_MS });

  app.disable("x-powered-by");
  // Only trusted proxies (the Next.js proxy, Docker's private network) may set X-Forwarded-For;
  // without this every user behind the proxy would share one rate-limit bucket.
  app.set("trust proxy", config.TRUST_PROXY.split(",").map((s) => s.trim()));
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
  // CSV imports may be up to 5 MB of text; every other route is limited to 1 MB.
  const keepRaw = (req: express.Request, _res: unknown, buf: Buffer) => { req.rawBody = buf; };
  const smallJson = express.json({ limit: "1mb", verify: keepRaw });
  const importJson = express.json({ limit: "6mb" });
  app.use((req, res, next) => (req.path.startsWith("/api/v1/imports") ? importJson : smallJson)(req, res, next));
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

  // ---- API documentation (Swagger UI at /api/docs, raw spec at /api/openapi.json) ----
  app.use("/api", docsRouter());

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
  v1.use(publicRouter(db, config)); // HMAC-authenticated webhooks + lead capture (no JWT)
  v1.use(authenticate(db, auth), crmRouter(db, { intelligence: intel, config, adapters }));
  app.use("/api/v1", v1);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
