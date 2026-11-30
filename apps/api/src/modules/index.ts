import { Router } from "express";
import type { Database } from "../db/index.js";

/** All authenticated CRM routes. `req.user` is always set inside. */
export function crmRouter(_db: Database): Router {
  const r = Router();
  return r;
}
