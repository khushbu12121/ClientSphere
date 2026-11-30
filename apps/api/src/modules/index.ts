import { Router } from "express";
import type { Database } from "../db/index.js";
import type { IntelligenceClient } from "../integrations/intelligence.js";
import type { ProviderAdapters } from "../integrations/providers.js";
import type { Config } from "../config.js";
import { integrationsRouter } from "./integrations.js";
import { analyticsRouter } from "./analytics.js";
import { auditLogRouter, customFieldsRouter, sharesRouter } from "./record-extras.js";
import { usersRouter } from "./users.js";
import { importsRouter } from "./imports.js";
import { activitiesRouter } from "./activities.js";
import { companiesRouter } from "./companies.js";
import { contactsRouter } from "./contacts.js";
import { leadsRouter } from "./leads.js";
import { opportunitiesRouter } from "./opportunities.js";
import { pipelinesRouter } from "./pipelines.js";
import { tasksRouter } from "./tasks.js";
import { executionsRouter, workflowsRouter } from "./workflows.js";

/** All authenticated CRM routes. `req.user` is always set inside. */
export function crmRouter(db: Database, deps: { intelligence: IntelligenceClient; config: Config; adapters: ProviderAdapters }): Router {
  const r = Router();
  r.use("/leads", leadsRouter(db));
  r.use("/contacts", contactsRouter(db));
  r.use("/companies", companiesRouter(db));
  r.use("/opportunities", opportunitiesRouter(db));
  r.use("/pipelines", pipelinesRouter(db));
  r.use("/activities", activitiesRouter(db));
  r.use("/tasks", tasksRouter(db));
  r.use("/imports", importsRouter(db, deps.intelligence));
  r.use("/workflows", workflowsRouter(db));
  r.use("/integrations", integrationsRouter(db, deps.config, deps.adapters));
  r.use("/users", usersRouter(db));
  r.use("/custom-fields", customFieldsRouter(db));
  r.use("/shares", sharesRouter(db));
  r.use("/audit-logs", auditLogRouter(db));
  r.use(analyticsRouter(db, deps.intelligence)); // /dashboard, /analytics/sales
  r.use("/automation/executions", executionsRouter(db));
  return r;
}
