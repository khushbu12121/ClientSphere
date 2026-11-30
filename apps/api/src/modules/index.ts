import { Router } from "express";
import type { Database } from "../db/index.js";
import type { IntelligenceClient } from "../integrations/intelligence.js";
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
export function crmRouter(db: Database, deps: { intelligence: IntelligenceClient }): Router {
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
  r.use("/automation/executions", executionsRouter(db));
  return r;
}
