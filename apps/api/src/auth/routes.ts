import { Router, type CookieOptions, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Database } from "../db/index.js";
import { audit } from "../lib/audit.js";
import { AppError } from "../lib/errors.js";
import { parse } from "../lib/http.js";
import { authenticate, currentUser, requireCsrfHeader } from "../middleware/core.js";
import type { AuthService, IssuedTokens } from "./service.js";

export const REFRESH_COOKIE = "cs_refresh";

const loginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});
const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
});

export function authRouter(db: Database, auth: AuthService, config: Config): Router {
  const r = Router();

  const cookieOpts: CookieOptions = {
    httpOnly: true, // JavaScript in the browser can never read the refresh token
    secure: config.COOKIE_SECURE, // true behind HTTPS (production simulation)
    sameSite: "strict",
    path: "/api/v1/auth",
  };
  const sendTokens = (res: Response, t: IssuedTokens) => {
    res.cookie(REFRESH_COOKIE, t.refreshToken, { ...cookieOpts, expires: t.refreshTokenExpiresAt });
    return { accessToken: t.accessToken, tokenType: "Bearer", expiresIn: t.accessTokenExpiresIn };
  };

  const limited = (message: string) => () => {
    throw new AppError(429, "RATE_LIMITED", message, { retryAfterSeconds: 900 });
  };
  // Password guessing: strict, per IP + email, so attacks on one account don't lock out
  // colleagues behind the same office network.
  const authLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.AUTH_RATE_LIMIT_PER_15_MIN,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => `${req.ip}|${typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : ""}`,
    handler: limited("Too many authentication attempts. Wait a few minutes."),
  });
  // Session refresh happens on every page load: generous limit (found by the e2e tests —
  // sharing the login limit logged users out after ~20 reloads).
  const refreshLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.REFRESH_RATE_LIMIT_PER_15_MIN,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: limited("Too many session refreshes. Wait a few minutes."),
  });

  r.post("/login", authLimiter, async (req, res) => {
    const body = parse(loginBody, req.body);
    const meta = { userAgent: req.header("user-agent"), ip: req.ip };
    try {
      const { tokens, user } = await auth.login(body.email, body.password, meta);
      await audit(db, req, { action: "LOGIN", entityType: "USER", entityId: user.id, organizationId: user.organizationId, actorId: user.id });
      res.json({ ...sendTokens(res, tokens), user });
    } catch (err) {
      if (err instanceof AppError && (err.code === "INVALID_CREDENTIALS" || err.code === "ACCOUNT_LOCKED")) {
        const known = await db.selectFrom("users").select(["id", "organizationId"]).where("email", "=", body.email).executeTakeFirst();
        if (known) {
          await audit(db, req, {
            action: "LOGIN_FAILED", entityType: "USER", entityId: known.id,
            organizationId: known.organizationId, actorId: null, changes: { reason: err.code },
          });
        }
      }
      throw err;
    }
  });

  r.post("/refresh", refreshLimiter, requireCsrfHeader, async (req, res) => {
    const presented: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof presented !== "string" || !presented) throw new AppError(401, "UNAUTHORIZED", "No refresh token");
    try {
      const tokens = await auth.refresh(presented, { userAgent: req.header("user-agent"), ip: req.ip });
      res.json(sendTokens(res, tokens));
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE, cookieOpts);
      throw err;
    }
  });

  r.post("/logout", requireCsrfHeader, async (req, res) => {
    const presented: unknown = req.cookies?.[REFRESH_COOKIE];
    await auth.logout(typeof presented === "string" ? presented : undefined);
    res.clearCookie(REFRESH_COOKIE, cookieOpts);
    res.status(204).end();
  });

  const authed = authenticate(db, auth);

  r.get("/me", authed, (req, res) => {
    const u = currentUser(req);
    res.json({
      id: u.id, email: u.email, fullName: u.fullName, role: u.role, organizationId: u.organizationId,
      teamIds: u.teamIds, managedTeamIds: u.managedTeamIds, permissions: [...u.permissions].sort(),
    });
  });

  r.post("/logout-all", authed, async (req, res) => {
    const u = currentUser(req);
    const revoked = await auth.revokeAllForUser(u.id);
    await audit(db, req, { action: "LOGOUT", entityType: "USER", entityId: u.id, changes: { allSessions: true, revoked } });
    res.clearCookie(REFRESH_COOKIE, cookieOpts);
    res.json({ revokedSessions: revoked });
  });

  r.post("/change-password", authLimiter, authed, async (req, res) => {
    const u = currentUser(req);
    const body = parse(changePasswordBody, req.body);
    await auth.changePassword(u.id, body.currentPassword, body.newPassword);
    await audit(db, req, { action: "PASSWORD_CHANGED", entityType: "USER", entityId: u.id });
    res.clearCookie(REFRESH_COOKIE, cookieOpts);
    res.status(204).end();
  });

  return r;
}
