import { Router } from "express";
import type { Database } from "../db/index.js";
import { currentUser } from "../middleware/core.js";

/** Active colleagues in my organization (for owner/assignee pickers). No sensitive fields. */
export function usersRouter(db: Database): Router {
  const r = Router();
  r.get("/", async (req, res) => {
    const u = currentUser(req);
    const users = await db.selectFrom("users").select(["id", "fullName", "email", "role"])
      .where("organizationId", "=", u.organizationId).where("isActive", "=", true).orderBy("fullName").execute();
    const members = users.length
      ? await db.selectFrom("teamMembers").select(["userId", "teamId"]).where("userId", "in", users.map((x) => x.id)).execute()
      : [];
    res.json({ data: users.map((x) => ({ ...x, teamIds: members.filter((m) => m.userId === x.id).map((m) => m.teamId) })) });
  });
  return r;
}
