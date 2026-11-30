import { z } from "zod";

/** Dedup keys. Must agree with the DB CHECK constraints in 0002_integrity_rules:
 *  email_normalized = lower(email);  phone_normalized ~ '^\+[1-9][0-9]{6,14}$'
 *  Bulk imports use the richer Python normalizer (national numbers, country defaults);
 *  single-record API writes require international format to avoid guessing a country. */
export const normalizeEmail = (email: string | null | undefined) => (email ? email.trim().toLowerCase() : null);

export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[\s().-]/g, "");
  const intl = cleaned.startsWith("00") ? `+${cleaned.slice(2)}` : cleaned;
  return /^\+[1-9][0-9]{6,14}$/.test(intl) ? intl : null;
}

export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  const host = input.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[/?#:]/)[0]!.replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null;
}

// ---- reusable Zod field schemas ----
const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullish();

export const fields = {
  name: (max = 100) => z.string().trim().min(1, "is required").max(max),
  optionalText: optionalTrimmed,
  email: z
    .string()
    .trim()
    .max(254)
    .transform((v) => (v === "" ? null : v))
    .nullish()
    .refine((v) => v == null || z.string().email().safeParse(v).success, "must be a valid email"),
  phone: z
    .string()
    .trim()
    .max(40)
    .transform((v) => (v === "" ? null : v))
    .nullish()
    .refine((v) => v == null || normalizePhone(v) !== null, "must be in international format, e.g. +91 98765 43210"),
  uuid: z.string().uuid(),
  /** Calendar date without time: "2026-12-15". Kept as a string so no timezone can shift it. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date like 2026-12-15").refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "is not a real calendar date"),
  version: z.number().int().min(1, "version is required for updates (optimistic locking)"),
  money: z.number().min(0).max(999_999_999_999.99).multipleOf(0.01, "max 2 decimal places"),
  probability: z.number().int().min(0).max(100),
};
