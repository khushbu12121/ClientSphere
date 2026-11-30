import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import type { Database } from "../db/index.js";
import { PgCode, pgConstraint, pgErrorCode } from "../db/index.js";
import type { AuthService } from "../auth/service.js";
import { loadAuthUser, type AuthUser } from "../access/context.js";
import { AppError, unauthorized } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

/** Accept a caller's request id only if it looks safe (prevents log injection), else make one. */
export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header("x-request-id");
  req.requestId = incoming && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
  res.setHeader("x-request-id", req.requestId);
  next();
};

export function authenticate(db: Database, auth: AuthService): RequestHandler {
  return async (req, _res, next) => {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer ")) throw unauthorized();
    const claims = auth.verifyAccessToken(header.slice("Bearer ".length).trim());
    const user = await loadAuthUser(db, claims.sub, claims.org);
    if (!user) throw unauthorized("Account is inactive or no longer exists");
    req.user = user;
    next();
  };
}

/** Narrow `req.user` for handlers that run after `authenticate`. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

/** Refresh/logout use a cookie, so they require a custom header that a cross-site form cannot send (CSRF defence, together with SameSite=Strict). */
export const requireCsrfHeader: RequestHandler = (req, _res, next) => {
  if (req.header("x-requested-with") !== "ClientSphere") {
    throw new AppError(403, "FORBIDDEN", "Missing x-requested-with header");
  }
  next();
};

export const notFoundHandler: RequestHandler = (req) => {
  throw new AppError(404, "NOT_FOUND", `No route for ${req.method} ${req.path}`);
};

/** Converts every error into the standard JSON shape. Never sends stack traces or SQL. */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    let appErr: AppError;
    const code = pgErrorCode(err);

    if (err instanceof AppError) {
      appErr = err;
    } else if (typeof err === "object" && err !== null && "type" in err && (err as { type: string }).type === "entity.parse.failed") {
      appErr = new AppError(400, "VALIDATION_ERROR", "Request body is not valid JSON");
    } else if (typeof err === "object" && err !== null && "type" in err && (err as { type: string }).type === "entity.too.large") {
      appErr = new AppError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    } else if (code === PgCode.uniqueViolation) {
      appErr = new AppError(409, "DUPLICATE", "A record with the same unique value already exists", { constraint: pgConstraint(err) });
    } else if (code === PgCode.foreignKeyViolation) {
      appErr = new AppError(409, "CONFLICT", "Referenced record does not exist, is in another organization, or is still in use", {
        constraint: pgConstraint(err),
      });
    } else if (code === PgCode.checkViolation) {
      appErr = new AppError(400, "VALIDATION_ERROR", "Value breaks a data rule", { constraint: pgConstraint(err) });
    } else if (code === PgCode.invalidText) {
      appErr = new AppError(400, "VALIDATION_ERROR", "A value has an invalid format");
    } else if (code === "ECONNREFUSED" || code === "57P01" || code === "53300") {
      appErr = new AppError(503, "DEPENDENCY_UNAVAILABLE", "Database is temporarily unavailable. Try again shortly.");
    } else {
      appErr = new AppError(500, "INTERNAL_ERROR", "Something went wrong. Quote the request id if you contact support.");
    }

    const log = { requestId: req.requestId, code: appErr.code, status: appErr.status, path: req.path, method: req.method };
    if (appErr.status >= 500) logger.error({ ...log, err }, "request failed");
    else logger.warn(log, appErr.message);

    if (appErr.code === "ACCOUNT_LOCKED" || appErr.code === "RATE_LIMITED") {
      const retry = (appErr.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
      if (retry) res.setHeader("retry-after", String(retry));
    }
    res.status(appErr.status).json({
      error: {
        code: appErr.code,
        message: appErr.message,
        requestId: req.requestId,
        ...(appErr.details !== undefined ? { details: appErr.details } : {}),
      },
    });
  };
}
