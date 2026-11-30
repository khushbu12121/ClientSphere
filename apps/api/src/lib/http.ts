import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z, type ZodTypeAny } from "zod";
import { badRequest } from "./errors.js";

/** Parse untrusted input with a Zod schema; on failure throw a 400 with field-level details. */
export function parse<S extends ZodTypeAny>(schema: S, input: unknown, where = "body"): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw badRequest(
      `Invalid request ${where}`,
      result.error.issues.map((i) => ({ field: i.path.join(".") || where, message: i.message })),
    );
  }
  return result.data;
}

/** Express 5 already forwards rejected promises; this keeps handler signatures typed and tidy. */
export const handler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown): RequestHandler =>
  async (req, res, next) => {
    await fn(req, res, next);
  };

export const uuidParam = z.string().uuid("must be a valid id");

// ---------------- pagination / sorting ----------------
export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.string().max(40).optional(),
  q: z.string().trim().max(100).optional(),
});

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function pageMeta(page: number, pageSize: number, total: number): PageMeta {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

/** "createdAt:desc" -> { column, direction } — only whitelisted columns are accepted (no SQL injection via sort). */
export function parseSort<C extends string>(
  sort: string | undefined,
  allowed: readonly C[],
  fallback: { column: C; direction: "asc" | "desc" },
): { column: C; direction: "asc" | "desc" } {
  if (!sort) return fallback;
  const [column, dir = "asc"] = sort.split(":");
  if (!allowed.includes(column as C) || (dir !== "asc" && dir !== "desc")) {
    throw badRequest(`Invalid sort. Use one of: ${allowed.map((a) => `${a}:asc|desc`).join(", ")}`);
  }
  return { column: column as C, direction: dir };
}

/** Escape LIKE wildcards so a search for "50%" is literal. */
export const likeEscape = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export const toNumber = (v: string | number | null | undefined): number | null =>
  v === null || v === undefined ? null : Number(v);
