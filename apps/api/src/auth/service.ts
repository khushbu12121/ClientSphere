import { createHash, randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import type { Config } from "../config.js";
import type { Database } from "../db/index.js";
import { AppError, unauthorized } from "../lib/errors.js";
import { burnPasswordCheck, hashPassword, passwordProblems, verifyPassword } from "./password.js";

export interface AccessClaims {
  sub: string;
  org: string;
  role: string;
  jti: string;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export class AuthService {
  constructor(
    private readonly db: Database,
    private readonly config: Config,
  ) {}

  signAccessToken(user: { id: string; organizationId: string; role: string }): string {
    const claims: AccessClaims = { sub: user.id, org: user.organizationId, role: user.role, jti: randomUUID() };
    return jwt.sign(claims, this.config.JWT_ACCESS_SECRET, {
      algorithm: "HS256",
      expiresIn: this.config.JWT_ACCESS_TTL_SECONDS,
      issuer: "clientsphere-api",
      audience: "clientsphere",
    });
  }

  verifyAccessToken(token: string): AccessClaims {
    try {
      return jwt.verify(token, this.config.JWT_ACCESS_SECRET, {
        algorithms: ["HS256"], // never accept "none" or a different algorithm
        issuer: "clientsphere-api",
        audience: "clientsphere",
      }) as AccessClaims;
    } catch {
      throw unauthorized("Access token is invalid or expired");
    }
  }

  private async issue(
    user: { id: string; organizationId: string; role: string },
    familyId: string,
    meta: { userAgent?: string; ip?: string },
    db: Pick<Database, "insertInto"> = this.db,
  ): Promise<IssuedTokens & { refreshTokenId: string }> {
    const refreshToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    const row = await db
      .insertInto("refreshTokens")
      .values({
        userId: user.id,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
        ipAddress: meta.ip?.slice(0, 64) ?? null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return {
      accessToken: this.signAccessToken(user),
      accessTokenExpiresIn: this.config.JWT_ACCESS_TTL_SECONDS,
      refreshToken,
      refreshTokenExpiresAt: expiresAt,
      refreshTokenId: row.id,
    };
  }

  async login(email: string, password: string, meta: { userAgent?: string; ip?: string }) {
    const user = await this.db
      .selectFrom("users")
      .select(["id", "organizationId", "role", "email", "fullName", "passwordHash", "isActive", "failedLoginCount", "lockedUntil"])
      .where("email", "=", email.trim().toLowerCase())
      .executeTakeFirst();

    if (!user) {
      await burnPasswordCheck(password);
      throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppError(423, "ACCOUNT_LOCKED", "Too many failed attempts. Try again later.", {
        retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000),
      });
    }
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok || !user.isActive) {
      if (!ok) {
        const failures = user.failedLoginCount + 1;
        const lock = failures >= this.config.LOGIN_MAX_FAILURES;
        await this.db
          .updateTable("users")
          .set({
            failedLoginCount: lock ? 0 : failures,
            lockedUntil: lock ? new Date(Date.now() + this.config.LOGIN_LOCK_MINUTES * 60_000) : null,
          })
          .where("id", "=", user.id)
          .execute();
      }
      // Same message for "wrong password" and "deactivated" — don't reveal account state.
      throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
    }
    await this.db.updateTable("users").set({ failedLoginCount: 0, lockedUntil: null }).where("id", "=", user.id).execute();
    const tokens = await this.issue(user, randomUUID(), meta);
    return {
      tokens,
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, organizationId: user.organizationId },
    };
  }

  /** Rotate a refresh token. Runs in a transaction with a row lock so two parallel refreshes
   *  with the same token cannot both succeed. A token that was already rotated = theft signal. */
  async refresh(presented: string, meta: { userAgent?: string; ip?: string }): Promise<IssuedTokens> {
    const hash = sha256(presented);
    const outcome = await this.db.transaction().execute(async (tx) => {
      const token = await tx
        .selectFrom("refreshTokens")
        .innerJoin("users", "users.id", "refreshTokens.userId")
        .select([
          "refreshTokens.id",
          "refreshTokens.familyId",
          "refreshTokens.expiresAt",
          "refreshTokens.revokedAt",
          "users.id as userId",
          "users.organizationId",
          "users.role",
          "users.isActive",
        ])
        .where("refreshTokens.tokenHash", "=", hash)
        .forUpdate("refreshTokens")
        .executeTakeFirst();

      if (!token) return { kind: "invalid" as const };
      if (token.revokedAt) {
        await tx
          .updateTable("refreshTokens")
          .set({ revokedAt: new Date() })
          .where("familyId", "=", token.familyId)
          .where("revokedAt", "is", null)
          .execute();
        return { kind: "reused" as const };
      }
      if (token.expiresAt <= new Date() || !token.isActive) return { kind: "invalid" as const };

      const user = { id: token.userId, organizationId: token.organizationId, role: token.role };
      const issued = await this.issue(user, token.familyId, meta, tx);
      await tx
        .updateTable("refreshTokens")
        .set({ revokedAt: new Date(), replacedById: issued.refreshTokenId })
        .where("id", "=", token.id)
        .execute();
      return { kind: "ok" as const, issued };
    });

    if (outcome.kind === "reused") {
      throw new AppError(401, "TOKEN_REUSED", "Session was invalidated for security reasons. Please log in again.");
    }
    if (outcome.kind === "invalid") throw unauthorized("Refresh token is invalid or expired");
    return outcome.issued;
  }

  /** Revoke the presented token's whole family (this device/session). Idempotent. */
  async logout(presented: string | undefined): Promise<void> {
    if (!presented) return;
    const token = await this.db
      .selectFrom("refreshTokens")
      .select("familyId")
      .where("tokenHash", "=", sha256(presented))
      .executeTakeFirst();
    if (!token) return;
    await this.db
      .updateTable("refreshTokens")
      .set({ revokedAt: new Date() })
      .where("familyId", "=", token.familyId)
      .where("revokedAt", "is", null)
      .execute();
  }

  async revokeAllForUser(userId: string): Promise<number> {
    const result = await this.db
      .updateTable("refreshTokens")
      .set({ revokedAt: new Date() })
      .where("userId", "=", userId)
      .where("revokedAt", "is", null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const user = await this.db
      .selectFrom("users")
      .select(["passwordHash", "email"])
      .where("id", "=", userId)
      .executeTakeFirstOrThrow();
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Current password is incorrect");
    }
    const problems = passwordProblems(newPassword, user.email);
    if (problems.length) {
      throw new AppError(400, "VALIDATION_ERROR", "New password does not meet the policy", problems.map((m) => ({ field: "newPassword", message: m })));
    }
    await this.db
      .updateTable("users")
      .set({ passwordHash: await hashPassword(newPassword), updatedAt: new Date() })
      .where("id", "=", userId)
      .execute();
    await this.revokeAllForUser(userId); // log out every other session
  }
}
