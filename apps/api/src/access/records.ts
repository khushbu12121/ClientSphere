/** Load any shareable / customizable record by type, applying the org boundary and visibility rules. */
import type { AuthUser } from "./context.js";
import { companyVisibility, contactVisibility, leadVisibility, opportunityVisibility } from "./policy.js";
import type { DbOrTx } from "../db/index.js";
import { notFound } from "../lib/errors.js";

export const RECORD_TYPES = ["LEAD", "CONTACT", "COMPANY", "OPPORTUNITY"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export async function loadVisibleRecord(db: DbOrTx, u: AuthUser, type: RecordType, id: string): Promise<{ id: string; ownerId: string | null }> {
  const org = u.organizationId;
  const row =
    type === "LEAD"
      ? await db.selectFrom("leads").select(["id", "ownerId"]).where("id", "=", id).where("organizationId", "=", org).where("deletedAt", "is", null).where(leadVisibility(u)).executeTakeFirst()
      : type === "CONTACT"
        ? await db.selectFrom("contacts").select(["id", "ownerId"]).where("id", "=", id).where("organizationId", "=", org).where("deletedAt", "is", null).where(contactVisibility(u)).executeTakeFirst()
        : type === "COMPANY"
          ? await db.selectFrom("companies").select(["id", "ownerId"]).where("id", "=", id).where("organizationId", "=", org).where("deletedAt", "is", null).where(companyVisibility(u)).executeTakeFirst()
          : await db.selectFrom("opportunities").select(["id", "ownerId"]).where("id", "=", id).where("organizationId", "=", org).where("deletedAt", "is", null).where(opportunityVisibility(u)).executeTakeFirst();
  if (!row) throw notFound(type.charAt(0) + type.slice(1).toLowerCase());
  return row;
}
