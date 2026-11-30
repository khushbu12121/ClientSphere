import type { Request } from "express";
import type { DbOrTx } from "../db/index.js";

export type AuditAction =
  | "CREATE"
  | "UPDATE"
  | "DELETE"
  | "ASSIGN"
  | "CONVERT"
  | "STAGE_CHANGE"
  | "SENSITIVE_READ"
  | "LOGIN"
  | "LOGIN_FAILED"
  | "LOGOUT"
  | "TOKEN_REUSE_DETECTED"
  | "PASSWORD_CHANGED"
  | "LINK"
  | "UNLINK";

/** Write an audit row. Pass the transaction `tx` so the audit row commits or rolls back with the change. */
export async function audit(
  db: DbOrTx,
  req: Pick<Request, "requestId" | "ip"> & { user?: { id: string; organizationId: string } },
  entry: {
    action: AuditAction;
    entityType: string;
    entityId?: string | null;
    changes?: unknown;
    organizationId?: string;
    actorId?: string | null;
  },
): Promise<void> {
  const organizationId = entry.organizationId ?? req.user?.organizationId;
  if (!organizationId) return;
  await db
    .insertInto("auditLogs")
    .values({
      organizationId,
      actorId: entry.actorId !== undefined ? entry.actorId : (req.user?.id ?? null),
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      changes: entry.changes === undefined ? null : JSON.stringify(entry.changes),
      requestId: req.requestId?.slice(0, 64) ?? null,
      ipAddress: req.ip?.slice(0, 64) ?? null,
    })
    .execute();
}

/** Only the fields that actually changed: { field: { from, to } } */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(after)) {
    const a = before[key] instanceof Date ? (before[key] as Date).toISOString() : before[key];
    const b = after[key] instanceof Date ? (after[key] as Date).toISOString() : after[key];
    if (JSON.stringify(a) !== JSON.stringify(b)) out[key] = { from: a ?? null, to: b ?? null };
  }
  return out;
}
