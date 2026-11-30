import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import swaggerUi from "swagger-ui-express";
import { parse } from "yaml";

/** Serves the OpenAPI spec (docs/api/openapi.yaml — the single source for Swagger and Postman). */
export function docsRouter(): Router {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = process.env.OPENAPI_PATH ?? path.resolve(here, "../../../docs/api/openapi.yaml");
  const r = Router();
  if (!existsSync(file)) return r; // docs are optional at runtime
  let spec: Record<string, unknown>;
  try {
    spec = parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch (err) {
    // A broken docs file must never take the API down — only /api/docs is disabled.
    process.stderr.write(`[docs] could not load ${file}: ${(err as Error).message}\n`);
    return r;
  }
  r.get("/openapi.json", (_req, res) => { res.json(spec); });
  r.use("/docs", swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: "ClientSphere API docs", swaggerOptions: { persistAuthorization: true } }));
  return r;
}
