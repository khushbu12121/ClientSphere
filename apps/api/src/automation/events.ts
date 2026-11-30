import type { DbOrTx } from "../db/index.js";
import type { Entitytype, Workflowtrigger } from "../db/types.js";

/** Maximum chain length: a workflow action may trigger another workflow at most this deep. */
export const MAX_CAUSATION_DEPTH = 3;

export interface EventCause {
  causationDepth: number;
  causedByExecutionId: string;
}

/**
 * Transactional outbox: call with the SAME transaction that changes the record, so the
 * event exists if and only if the change committed. The worker dispatches it later.
 */
export async function emitEvent(
  tx: DbOrTx,
  e: {
    organizationId: string;
    trigger: Workflowtrigger;
    entityType: Entitytype;
    entityId: string;
    payload?: Record<string, unknown>;
    cause?: EventCause;
  },
): Promise<string> {
  const row = await tx
    .insertInto("domainEvents")
    .values({
      organizationId: e.organizationId,
      trigger: e.trigger,
      entityType: e.entityType,
      entityId: e.entityId,
      payload: JSON.stringify(e.payload ?? {}),
      causationDepth: e.cause?.causationDepth ?? 0,
      causedByExecutionId: e.cause?.causedByExecutionId ?? null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}
