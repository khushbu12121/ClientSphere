import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { passwordProblems } from "../src/auth/password.js";
import { PASSWORD, setupTestApp, U } from "./helpers.js";

const ctx = setupTestApp({ LOGIN_MAX_FAILURES: "3", LOGIN_LOCK_MINUTES: "15" });
afterAll(() => ctx.close());
beforeEach(() => ctx.reseed());

const login = (email: string, password = PASSWORD) => ctx.http().post("/api/v1/auth/login").send({ email, password });
const refreshCookie = (res: request.Response) =>
  ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("cs_refresh="));
const refresh = (cookie: string, csrf = true) => {
  const r = ctx.http().post("/api/v1/auth/refresh").set("cookie", cookie.split(";")[0]!);
  return csrf ? r.set("x-requested-with", "ClientSphere") : r;
};

describe("probes and error format", () => {
  it("health and readiness respond", async () => {
    expect((await ctx.http().get("/health")).body).toEqual({ status: "ok", service: "api" });
    const ready = await ctx.http().get("/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.checks.database).toBe("ok");
  });

  it("unknown route returns JSON 404 with request id, no stack trace", async () => {
    const res = await ctx.http().get("/api/v1/nope");
    expect(res.status).toBe(401); // everything under /api/v1 needs auth first
    const res2 = await ctx.http().get("/totally-unknown");
    expect(res2.status).toBe(404);
    expect(res2.body.error).toMatchObject({ code: "NOT_FOUND", requestId: expect.any(String) });
    expect(JSON.stringify(res2.body)).not.toMatch(/at .*\.ts:\d+/);
  });

  it("malformed JSON is a 400, not a 500", async () => {
    const res = await ctx.http().post("/api/v1/auth/login").set("content-type", "application/json").send("{bad json");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("echoes a safe x-request-id and replaces an unsafe one", async () => {
    expect((await ctx.http().get("/health").set("x-request-id", "abc-12345678")).headers["x-request-id"]).toBe("abc-12345678");
    const bad = await ctx.http().get("/health").set("x-request-id", "evil <script>alert(1)</script>");
    expect(bad.headers["x-request-id"]).not.toContain("evil");
  });

  it("sets security headers and hides the framework", async () => {
    const res = await ctx.http().get("/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toBeDefined();
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("CORS allows the web origin only", async () => {
    const ok = await ctx.http().options("/api/v1/auth/login").set("origin", "http://localhost:3100").set("access-control-request-method", "POST");
    expect(ok.headers["access-control-allow-origin"]).toBe("http://localhost:3100");
    const evil = await ctx.http().options("/api/v1/auth/login").set("origin", "http://evil.example").set("access-control-request-method", "POST");
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("metrics endpoint exposes request counters", async () => {
    await ctx.http().get("/health");
    expect((await ctx.http().get("/metrics")).text).toContain("api_http_requests_total");
  });
});

describe("login", () => {
  it("returns an access token, user info and an httpOnly SameSite=Strict refresh cookie", async () => {
    const res = await login(U.rep1.email);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tokenType: "Bearer", expiresIn: 900, user: { email: U.rep1.email, role: "SALES_REP" } });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.refreshToken).toBeUndefined(); // only in the cookie
    const cookie = refreshCookie(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
  });

  it("is case-insensitive on email", async () => {
    expect((await login("REP1@ClientSphere.local")).status).toBe(200);
  });

  it("gives the same answer for wrong password and unknown email", async () => {
    const wrong = await login(U.rep1.email, "Wrong@12345");
    const unknown = await login("nobody@clientsphere.local", "Wrong@12345");
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it("validates the body", async () => {
    const res = await ctx.http().post("/api/v1/auth/login").send({ email: "not-an-email" });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toEqual(expect.arrayContaining(["email", "password"]));
  });

  it("locks the account after repeated failures, even for the right password", async () => {
    for (let i = 0; i < 3; i++) expect((await login(U.rep2.email, "Wrong@12345")).status).toBe(401);
    const locked = await login(U.rep2.email);
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe("ACCOUNT_LOCKED");
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);

    await ctx.db.updateTable("users").set({ lockedUntil: new Date(Date.now() - 1000) }).where("id", "=", U.rep2.id).execute();
    expect((await login(U.rep2.email)).status).toBe(200);
  });

  it("records failed logins in the audit log", async () => {
    await login(U.rep1.email, "Wrong@12345");
    const rows = await ctx.db.selectFrom("auditLogs").select(["action", "actorId"]).where("entityId", "=", U.rep1.id).execute();
    expect(rows).toContainEqual({ action: "LOGIN_FAILED", actorId: null });
  });

  it("rejects a deactivated user", async () => {
    await ctx.db.updateTable("users").set({ isActive: false }).where("id", "=", U.rep3.id).execute();
    expect((await login(U.rep3.email)).status).toBe(401);
  });
});

describe("access tokens", () => {
  const me = (token?: string) => {
    const r = ctx.http().get("/api/v1/auth/me");
    return token ? r.set("authorization", `Bearer ${token}`) : r;
  };

  it("/me returns role, teams and permissions", async () => {
    const res = await me(await ctx.token("manager"));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ role: "SALES_MANAGER", managedTeamIds: ["30000000-0000-4000-8000-000000000001"] });
    expect(res.body.permissions).toContain("lead:assign");
  });

  it("rejects missing, tampered, wrong-algorithm and expired tokens", async () => {
    expect((await me()).status).toBe(401);
    const good = await ctx.token("rep1");
    expect((await me(good.slice(0, -2) + "xx")).status).toBe(401);

    const payload = { sub: U.admin.id, org: "a0000000-0000-4000-8000-000000000001", role: "ADMIN", jti: "x" };
    const none = jwt.sign(payload, "", { algorithm: "none", issuer: "clientsphere-api", audience: "clientsphere" });
    expect((await me(none)).status).toBe(401);

    const otherSecret = jwt.sign(payload, "attacker-secret-attacker-secret-1234", { issuer: "clientsphere-api", audience: "clientsphere" });
    expect((await me(otherSecret)).status).toBe(401);

    const expired = jwt.sign(payload, ctx.config.JWT_ACCESS_SECRET, { expiresIn: -10, issuer: "clientsphere-api", audience: "clientsphere" });
    expect((await me(expired)).status).toBe(401);
  });

  it("an existing token stops working the moment the user is deactivated", async () => {
    const token = await ctx.token("rep3");
    expect((await me(token)).status).toBe(200);
    await ctx.db.updateTable("users").set({ isActive: false }).where("id", "=", U.rep3.id).execute();
    expect((await me(token)).status).toBe(401);
  });
});

describe("refresh token rotation and revocation", () => {
  it("rotates: each refresh returns a new access token and a new refresh cookie", async () => {
    const first = refreshCookie(await login(U.rep1.email))!;
    const r1 = await refresh(first);
    expect(r1.status).toBe(200);
    expect(r1.body.accessToken).toEqual(expect.any(String));
    const second = refreshCookie(r1)!;
    expect(second).not.toEqual(first);
    expect((await refresh(second)).status).toBe(200);
  });

  it("detects reuse of a rotated token and revokes the whole session family", async () => {
    const first = refreshCookie(await login(U.rep1.email))!;
    const second = refreshCookie(await refresh(first))!;
    const reuse = await refresh(first); // attacker replays the stolen old token
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe("TOKEN_REUSED");
    expect((await refresh(second)).status).toBe(401); // legitimate user is logged out too
  });

  it("two parallel refreshes with the same token: exactly one succeeds", async () => {
    const cookie = refreshCookie(await login(U.rep1.email))!;
    const results = await Promise.all([refresh(cookie), refresh(cookie)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it("requires the CSRF header", async () => {
    const cookie = refreshCookie(await login(U.rep1.email))!;
    expect((await refresh(cookie, false)).status).toBe(403);
  });

  it("stores only a hash of the refresh token", async () => {
    const cookie = refreshCookie(await login(U.rep1.email))!;
    const raw = cookie.split(";")[0]!.split("=")[1]!;
    const rows = await ctx.db.selectFrom("refreshTokens").select("tokenHash").where("userId", "=", U.rep1.id).execute();
    expect(rows.some((r) => r.tokenHash === raw)).toBe(false);
    expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rejects expired refresh tokens", async () => {
    const cookie = refreshCookie(await login(U.rep1.email))!;
    await ctx.db.updateTable("refreshTokens").set({ expiresAt: new Date(Date.now() - 1000) }).where("userId", "=", U.rep1.id).execute();
    expect((await refresh(cookie)).status).toBe(401);
  });

  it("logout revokes the session; logout is idempotent", async () => {
    const cookie = refreshCookie(await login(U.rep1.email))!;
    const out = await ctx.http().post("/api/v1/auth/logout").set("cookie", cookie.split(";")[0]!).set("x-requested-with", "ClientSphere");
    expect(out.status).toBe(204);
    expect((await refresh(cookie)).status).toBe(401);
    const again = await ctx.http().post("/api/v1/auth/logout").set("x-requested-with", "ClientSphere");
    expect(again.status).toBe(204);
  });

  it("logout-all revokes every session of the user", async () => {
    const a = refreshCookie(await login(U.rep1.email))!;
    const b = refreshCookie(await login(U.rep1.email))!;
    const res = await (await ctx.as("rep1")).post("/api/v1/auth/logout-all");
    expect(res.status).toBe(200);
    expect(res.body.revokedSessions).toBeGreaterThanOrEqual(2);
    expect((await refresh(a)).status).toBe(401);
    expect((await refresh(b)).status).toBe(401);
  });
});

describe("change password", () => {
  it("rejects a weak password with the policy problems", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/auth/change-password", { currentPassword: PASSWORD, newPassword: "short" });
    expect(res.status).toBe(400);
    expect(res.body.error.details.length).toBeGreaterThan(1);
  });

  it("rejects a wrong current password", async () => {
    const res = await (await ctx.as("rep1")).post("/api/v1/auth/change-password", { currentPassword: "Nope@12345", newPassword: "Brand-New#Pass42" });
    expect(res.status).toBe(401);
  });

  it("changes the password and logs out other sessions", async () => {
    const cookie = refreshCookie(await login(U.rep1.email))!;
    const res = await (await ctx.as("rep1")).post("/api/v1/auth/change-password", { currentPassword: PASSWORD, newPassword: "Brand-New#Pass42" });
    expect(res.status).toBe(204);
    expect((await refresh(cookie)).status).toBe(401);
    expect((await login(U.rep1.email)).status).toBe(401);
    expect((await login(U.rep1.email, "Brand-New#Pass42")).status).toBe(200);
  });
});

describe("password policy", () => {
  it.each([
    ["Abcdefgh1!", []],
    ["short1!A", ["must be at least 10 characters"]],
    ["alllowercase1!", ["must contain an uppercase letter"]],
    ["NoDigitsHere!", ["must contain a digit"]],
    ["NoSymbols123", ["must contain a symbol"]],
    ["Password123!", ["is too common"]],
  ])("%s", (pw, problems) => {
    expect(passwordProblems(pw)).toEqual(problems);
  });

  it("rejects passwords containing the email name", () => {
    expect(passwordProblems("Rep1-Secret!99", "rep1@clientsphere.local")).toContain("must not contain your email name");
  });
});

describe("rate limits (found by e2e: refresh must not share the login limit)", () => {
  const strict = setupTestApp({ AUTH_RATE_LIMIT_PER_15_MIN: "3" });
  afterAll(() => strict.close());

  it("many page reloads (refreshes) are not rate limited like logins", async () => {
    const codes = new Set<number>();
    for (let i = 0; i < 10; i++) codes.add((await strict.http().post("/api/v1/auth/refresh").set("x-requested-with", "ClientSphere")).status);
    expect([...codes]).toEqual([401]); // no cookie -> 401, but never 429
  });

  it("login attempts are limited per email, so other accounts still work", async () => {
    for (let i = 0; i < 3; i++) await strict.http().post("/api/v1/auth/login").send({ email: U.rep2.email, password: "Wrong@12345" });
    expect((await strict.http().post("/api/v1/auth/login").send({ email: U.rep2.email, password: PASSWORD })).status).toBe(429);
    expect((await strict.http().post("/api/v1/auth/login").send({ email: U.rep1.email, password: PASSWORD })).status).toBe(200);
  });
});
