/**
 * Outbound provider adapters (Assessment 08). All providers here are SANDBOX / MOCK:
 * nothing leaves the machine. They sit behind a small interface so a real provider
 * (SMTP, Google Calendar, Twilio…) could be plugged in without touching business code.
 *
 * `callProvider` adds what every real integration needs: a timeout, retries for transient
 * errors only, and one integration_logs row per attempt (operation, success, duration, error).
 */
import type { DbOrTx } from "../db/index.js";
import type { Integrationkind } from "../db/types.js";
import { AppError } from "../lib/errors.js";

export class ProviderTransientError extends Error {
  override name = "ProviderTransientError";
}

export interface EmailMessage { to: string; subject: string; body: string | null }
export interface CalendarEvent { title: string; startsAt: Date; endsAt: Date; attendees: string[] }
export interface CallRequest { to: string; from: string }

export interface ProviderAdapters {
  email: { send(m: EmailMessage): Promise<{ providerMessageId: string }> };
  calendar: { createEvent(e: CalendarEvent): Promise<{ providerEventId: string }> };
  telephony: { dial(c: CallRequest): Promise<{ callId: string; status: "ringing" }> };
}

let counter = 0;
const mockId = (prefix: string) => `${prefix}_sandbox_${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Default adapters: in-process sandboxes that always succeed (the message is stored by the caller). */
export const sandboxAdapters: ProviderAdapters = {
  email: { send: async () => ({ providerMessageId: mockId("msg") }) },
  calendar: { createEvent: async () => ({ providerEventId: mockId("evt") }) },
  telephony: { dial: async () => ({ callId: mockId("call"), status: "ringing" }) },
};

export interface CallOptions { timeoutMs?: number; retries?: number; backoffMs?: number; requestId?: string }

export async function callProvider<T>(
  db: DbOrTx,
  organizationId: string,
  kind: Integrationkind,
  operation: string,
  fn: () => Promise<T>,
  opts: CallOptions = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const retries = opts.retries ?? 2;
  const backoffMs = opts.backoffMs ?? 200;
  let lastError = "unknown";
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ProviderTransientError(`timeout after ${timeoutMs} ms`)), timeoutMs); }),
      ]);
      await log(db, { organizationId, kind, operation, success: true, attempt, durationMs: Date.now() - started, requestId: opts.requestId });
      await markConnection(db, organizationId, kind, null);
      return result;
    } catch (err) {
      lastError = (err as Error).message.slice(0, 500);
      await log(db, { organizationId, kind, operation, success: false, attempt, durationMs: Date.now() - started, error: lastError, requestId: opts.requestId });
      if (!(err instanceof ProviderTransientError) || attempt > retries) break;
      await new Promise((r) => setTimeout(r, backoffMs * 2 ** (attempt - 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  await markConnection(db, organizationId, kind, lastError);
  throw new AppError(503, "DEPENDENCY_UNAVAILABLE", `${kind.replace(/_/g, " ").toLowerCase()} provider failed: ${lastError}`);
}

async function log(db: DbOrTx, e: { organizationId: string; kind: Integrationkind; operation: string; success: boolean; attempt: number; durationMs: number; error?: string; requestId?: string; direction?: "IN" | "OUT"; httpStatus?: number }) {
  await db.insertInto("integrationLogs").values({
    organizationId: e.organizationId, kind: e.kind, direction: e.direction ?? "OUT", operation: e.operation, success: e.success,
    attempt: e.attempt, durationMs: e.durationMs, error: e.error ?? null, requestId: e.requestId?.slice(0, 64) ?? null, httpStatus: e.httpStatus ?? null,
  }).execute();
}
export const logIntegration = log;

async function markConnection(db: DbOrTx, organizationId: string, kind: Integrationkind, error: string | null) {
  await db.updateTable("integrationConnections")
    .set(error ? { lastError: error, updatedAt: new Date() } : { lastSuccessAt: new Date(), lastError: null, updatedAt: new Date() })
    .where("organizationId", "=", organizationId).where("kind", "=", kind).where("status", "!=", "DISCONNECTED").execute();
}

/** Disconnected integrations refuse to work (admins toggle them in /integrations). */
export async function assertConnected(db: DbOrTx, organizationId: string, kind: Integrationkind) {
  const c = await db.selectFrom("integrationConnections").select("status").where("organizationId", "=", organizationId).where("kind", "=", kind).executeTakeFirst();
  if (!c || c.status === "DISCONNECTED") {
    throw new AppError(409, "CONFLICT", `The ${kind.replace(/_/g, " ").toLowerCase()} integration is disconnected. An admin can connect it under Integrations.`);
  }
}
