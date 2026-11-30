/**
 * Record-level visibility rules (Assessment 04 + capstone challenge).
 *
 * Each function returns a SQL condition that is AND-ed into every query, so the
 * database only ever returns rows the caller may see. The organization boundary is
 * applied separately (and always) by every query.
 *
 * Conditions are parameterized SQL fragments: user ids/team ids are bound values
 * (`$1`), never concatenated text, so they cannot cause SQL injection. Column names
 * inside the fragments are the real snake_case database names.
 *
 * | Role          | Leads                                       | Contacts / Companies                              | Opportunities                               |
 * |---------------|---------------------------------------------|---------------------------------------------------|---------------------------------------------|
 * | ADMIN         | all                                         | all                                               | all                                         |
 * | SALES_MANAGER | own + managed teams + unassigned + shared   | own + managed teams + shared + via visible deals  | own + managed teams + collaborated + shared |
 * | SALES_REP     | own + shared                                | own + shared + via deals they work on             | own + collaborator + shared                 |
 * | MARKETING     | all                                         | all (read; phone hidden by field rule)            | none (no permission)                        |
 * | SUPPORT       | none (no permission)                        | all (read)                                        | none (no permission)                        |
 */
import { sql, type Expression, type SqlBool } from "kysely";
import type { DbOrTx } from "../db/index.js";
import type { Entitytype } from "../db/types.js";
import type { AuthUser } from "./context.js";

type Cond = Expression<SqlBool>;

const TRUE: Cond = sql<SqlBool>`true`;
const FALSE: Cond = sql<SqlBool>`false`;
const or = (parts: Cond[]): Cond => sql<SqlBool>`(${sql.join(parts, sql` OR `)})`;
const ids = (list: string[]) => sql`${list}::uuid[]`;

const seesWholeOrg = (u: AuthUser, entity: Entitytype) =>
  u.role === "ADMIN" ||
  (u.role === "MARKETING" && (entity === "LEAD" || entity === "CONTACT" || entity === "COMPANY")) ||
  (u.role === "SUPPORT" && (entity === "CONTACT" || entity === "COMPANY"));

const isSales = (u: AuthUser) => u.role === "SALES_REP" || u.role === "SALES_MANAGER";
const isManager = (u: AuthUser) => u.role === "SALES_MANAGER" && u.managedTeamIds.length > 0;

function sharedWith(u: AuthUser, entity: Entitytype, alias: string): Cond {
  return sql<SqlBool>`EXISTS (
    SELECT 1 FROM record_shares rs
    WHERE rs.entity_type = ${entity}::"EntityType"
      AND rs.entity_id = ${sql.raw(alias)}.id
      AND (rs.shared_with_user_id = ${u.id}::uuid OR rs.shared_with_team_id = ANY(${ids(u.teamIds)})))`;
}

function inManagedTeams(u: AuthUser, alias: string): Cond {
  return sql<SqlBool>`(${sql.raw(alias)}.team_id = ANY(${ids(u.managedTeamIds)})
    OR ${sql.raw(alias)}.owner_id IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id = ANY(${ids(u.managedTeamIds)})))`;
}

/** Visibility of an opportunity row aliased as `alias` (usable in sub-queries). */
function opportunityCond(u: AuthUser, alias: string): Cond {
  if (u.role === "ADMIN") return TRUE;
  if (!isSales(u)) return FALSE;
  const parts: Cond[] = [
    sql<SqlBool>`${sql.raw(alias)}.owner_id = ${u.id}::uuid`,
    sql<SqlBool>`EXISTS (SELECT 1 FROM opportunity_collaborators oc WHERE oc.opportunity_id = ${sql.raw(alias)}.id AND oc.user_id = ${u.id}::uuid)`,
    sharedWith(u, "OPPORTUNITY", alias),
  ];
  if (isManager(u)) parts.push(inManagedTeams(u, alias));
  return or(parts);
}

export function leadVisibility(u: AuthUser, alias = "leads"): Cond {
  if (seesWholeOrg(u, "LEAD")) return TRUE;
  if (!isSales(u)) return FALSE;
  const parts: Cond[] = [sql<SqlBool>`${sql.raw(alias)}.owner_id = ${u.id}::uuid`, sharedWith(u, "LEAD", alias)];
  if (isManager(u)) parts.push(inManagedTeams(u, alias), sql<SqlBool>`${sql.raw(alias)}.owner_id IS NULL`);
  return or(parts);
}

export function opportunityVisibility(u: AuthUser, alias = "opportunities"): Cond {
  return opportunityCond(u, alias);
}

export function companyVisibility(u: AuthUser, alias = "companies"): Cond {
  if (seesWholeOrg(u, "COMPANY")) return TRUE;
  if (!isSales(u)) return FALSE;
  const parts: Cond[] = [
    sql<SqlBool>`${sql.raw(alias)}.owner_id = ${u.id}::uuid`,
    sharedWith(u, "COMPANY", alias),
    // Capstone: working on a deal with this company makes the company visible.
    sql<SqlBool>`EXISTS (SELECT 1 FROM opportunities vo
      WHERE vo.company_id = ${sql.raw(alias)}.id AND vo.deleted_at IS NULL AND ${opportunityCond(u, "vo")})`,
  ];
  if (isManager(u)) parts.push(inManagedTeams(u, alias));
  return or(parts);
}

export function contactVisibility(u: AuthUser, alias = "contacts"): Cond {
  if (seesWholeOrg(u, "CONTACT")) return TRUE;
  if (!isSales(u)) return FALSE;
  const parts: Cond[] = [
    sql<SqlBool>`${sql.raw(alias)}.owner_id = ${u.id}::uuid`,
    sharedWith(u, "CONTACT", alias),
    // On a deal I can see.
    sql<SqlBool>`EXISTS (SELECT 1 FROM opportunity_contacts ocx JOIN opportunities vo ON vo.id = ocx.opportunity_id
      WHERE ocx.contact_id = ${sql.raw(alias)}.id AND vo.deleted_at IS NULL AND ${opportunityCond(u, "vo")})`,
    // Works at a company I own.
    sql<SqlBool>`EXISTS (SELECT 1 FROM contact_companies cc JOIN companies oc2 ON oc2.id = cc.company_id
      WHERE cc.contact_id = ${sql.raw(alias)}.id AND oc2.owner_id = ${u.id}::uuid)`,
  ];
  if (isManager(u)) parts.push(inManagedTeams(u, alias));
  return or(parts);
}

/**
 * Write rule on a record the user can already see:
 *  - ADMIN, and managers (who only see their teams' records): yes
 *  - MARKETING: leads only
 *  - SALES_REP: own records, opportunities they collaborate on, or an EDIT share
 */
export async function canEdit(
  db: DbOrTx,
  u: AuthUser,
  entity: Entitytype,
  record: { id: string; ownerId: string | null },
): Promise<boolean> {
  if (u.role === "ADMIN" || u.role === "SALES_MANAGER") return true;
  if (u.role === "MARKETING") return entity === "LEAD";
  if (u.role !== "SALES_REP") return false;
  if (record.ownerId === u.id) return true;
  if (entity === "OPPORTUNITY") {
    const collab = await db
      .selectFrom("opportunityCollaborators")
      .select("userId")
      .where("opportunityId", "=", record.id)
      .where("userId", "=", u.id)
      .executeTakeFirst();
    if (collab) return true;
  }
  const share = await db
    .selectFrom("recordShares")
    .select("id")
    .where("entityType", "=", entity)
    .where("entityId", "=", record.id)
    .where("access", "=", "EDIT")
    .where((eb) =>
      eb.or([
        eb("sharedWithUserId", "=", u.id),
        ...(u.teamIds.length ? [eb("sharedWithTeamId", "in", u.teamIds)] : []),
      ]),
    )
    .executeTakeFirst();
  return Boolean(share);
}
