import { Router } from "express";
import type { Database } from "../db/index.js";
import { companiesRouter } from "./companies.js";
import { contactsRouter } from "./contacts.js";
import { leadsRouter } from "./leads.js";
import { opportunitiesRouter } from "./opportunities.js";
import { pipelinesRouter } from "./pipelines.js";

/** All authenticated CRM routes. `req.user` is always set inside. */
export function crmRouter(db: Database): Router {
  const r = Router();
  r.use("/leads", leadsRouter(db));
  r.use("/contacts", contactsRouter(db));
  r.use("/companies", companiesRouter(db));
  r.use("/opportunities", opportunitiesRouter(db));
  r.use("/pipelines", pipelinesRouter(db));
  return r;
}
