import type { Database } from "../db/index.js";
import type { Entitytype as EntityType, Userrole as UserRole } from "../db/types.js";
import { AppError, forbidden } from "../lib/errors.js";

export interface FieldRule {
  canRead: boolean;
  canWrite: boolean;
}

/** Everything the API needs to make authorization decisions for one request.
 *  Loaded fresh from the database on every request (not trusted from the JWT), so a
 *  deactivated user, a role change or a team change takes effect immediately. */
export interface AuthUser {
  id: string;
  organizationId: string;
  role: UserRole;
  email: string;
  fullName: string;
  teamIds: string[];
  managedTeamIds: string[];
  permissions: Set<string>;
  fieldRules: Map<EntityType, Map<string, FieldRule>>;
}

export async function loadAuthUser(db: Database, userId: string, organizationId: string): Promise<AuthUser | null> {
  const user = await db
    .selectFrom("users")
    .select(["id", "organizationId", "role", "email", "fullName"])
    .where("id", "=", userId)
    .where("organizationId", "=", organizationId)
    .where("isActive", "=", true)
    .executeTakeFirst();
  if (!user) return null;

  const [teams, managed, perms, rules] = await Promise.all([
    db.selectFrom("teamMembers").select("teamId").where("userId", "=", user.id).execute(),
    db.selectFrom("teams").select("id").where("managerId", "=", user.id).execute(),
    db.selectFrom("rolePermissions").select("permission").where("role", "=", user.role).execute(),
    db
      .selectFrom("fieldRestrictions")
      .select(["entityType", "fieldName", "canRead", "canWrite"])
      .where("organizationId", "=", user.organizationId)
      .where("role", "=", user.role)
      .execute(),
  ]);

  const fieldRules = new Map<EntityType, Map<string, FieldRule>>();
  for (const r of rules) {
    const byField = fieldRules.get(r.entityType) ?? new Map<string, FieldRule>();
    byField.set(snakeToCamel(r.fieldName), { canRead: r.canRead, canWrite: r.canWrite });
    fieldRules.set(r.entityType, byField);
  }

  return {
    ...user,
    teamIds: teams.map((t) => t.teamId),
    managedTeamIds: managed.map((t) => t.id),
    permissions: new Set(perms.map((p) => p.permission)),
    fieldRules,
  };
}

const snakeToCamel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

export function hasPermission(user: AuthUser, permission: string): boolean {
  return user.permissions.has("*") || user.permissions.has(permission);
}

export function assertPermission(user: AuthUser, permission: string): void {
  if (!hasPermission(user, permission)) throw forbidden(`Missing permission: ${permission}`);
}

/** Remove fields this role may not read. Returns a new object; never mutates the input. */
export function maskFields<T extends Record<string, unknown>>(user: AuthUser, entity: EntityType, record: T): T {
  const rules = user.fieldRules.get(entity);
  if (!rules) return record;
  const copy: Record<string, unknown> = { ...record };
  for (const [field, rule] of rules) if (!rule.canRead) delete copy[field];
  return copy as T;
}

/** Throw 403 FIELD_RESTRICTED if the request tries to write a field this role may not write. */
export function assertWritableFields(user: AuthUser, entity: EntityType, fields: string[]): void {
  const rules = user.fieldRules.get(entity);
  if (!rules) return;
  const blocked = fields.filter((f) => rules.get(f) && !rules.get(f)!.canWrite);
  if (blocked.length) {
    throw new AppError(403, "FIELD_RESTRICTED", `You may not change: ${blocked.join(", ")}`, { fields: blocked });
  }
}

export function canReadField(user: AuthUser, entity: EntityType, field: string): boolean {
  return user.fieldRules.get(entity)?.get(field)?.canRead !== false;
}
