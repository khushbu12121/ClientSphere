/**
 * Webhook signatures (Stripe-style):
 *   header  x-cs-signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 * - signed over the EXACT raw bytes received (not re-serialized JSON)
 * - timestamp must be within ±5 minutes (replay protection)
 * - compared in constant time
 * Each organization has its own secret derived from the master secret, so a sender
 * configured for one tenant cannot post events into another tenant.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_HEADER = "x-cs-signature";
export const TOLERANCE_SECONDS = 300;

export function orgWebhookSecret(masterSecret: string, organizationId: string): string {
  return createHmac("sha256", masterSecret).update(`webhook:${organizationId}`).digest("hex");
}

export function sign(secret: string, timestamp: number, rawBody: Buffer | string): string {
  const mac = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export function verify(header: string | undefined, secret: string, rawBody: Buffer, nowSeconds = Math.floor(Date.now() / 1000)): VerifyResult {
  if (!header) return { ok: false, reason: "missing signature header" };
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=") as [string, string]));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1) return { ok: false, reason: "malformed signature header" };
  if (Math.abs(nowSeconds - t) > TOLERANCE_SECONDS) return { ok: false, reason: "timestamp outside tolerance (possible replay)" };
  const expected = Buffer.from(sign(secret, t, rawBody).split("v1=")[1]!, "hex");
  const given = Buffer.from(parts.v1, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "signature mismatch" };
  return { ok: true };
}
