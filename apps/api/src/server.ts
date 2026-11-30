import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/index.js";
import { createLogger } from "./lib/logger.js";

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const db = createDb(config.DATABASE_URL);
const app = createApp({ config, db, logger });

const server = app.listen(config.API_PORT, () => {
  logger.info({ port: config.API_PORT }, `ClientSphere API listening on http://localhost:${config.API_PORT}`);
});

// Graceful shutdown: stop accepting connections, let in-flight requests finish, then close the DB pool.
let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "shutting down");
  const force = setTimeout(() => {
    logger.error("forced exit after 10s");
    process.exit(1);
  }, 10_000);
  force.unref();
  server.close(async () => {
    await db.destroy();
    logger.info("shutdown complete");
    process.exit(0);
  });
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => logger.error({ reason }, "unhandled promise rejection"));
