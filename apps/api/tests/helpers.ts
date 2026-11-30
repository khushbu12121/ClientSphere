import request from "supertest";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createDb, type Database } from "../src/db/index.js";
import { runSqlFile, SEED_FILE } from "../src/db/migrate.js";
import { createLogger } from "../src/lib/logger.js";
import type { IntelligenceClient } from "../src/integrations/intelligence.js";
import type { ProviderAdapters } from "../src/integrations/providers.js";
import { TEST_DATABASE_URL } from "./env.js";

export const PASSWORD = "Demo@12345";

export const ORG_A = "a0000000-0000-4000-8000-000000000001";
export const ORG_B = "b0000000-0000-4000-8000-000000000002";
export const U = {
  admin: { id: "10000000-0000-4000-8000-000000000001", email: "admin@clientsphere.local" },
  manager: { id: "10000000-0000-4000-8000-000000000002", email: "manager@clientsphere.local" },
  rep1: { id: "10000000-0000-4000-8000-000000000003", email: "rep1@clientsphere.local" },
  rep2: { id: "10000000-0000-4000-8000-000000000004", email: "rep2@clientsphere.local" },
  rep3: { id: "10000000-0000-4000-8000-000000000005", email: "rep3@clientsphere.local" },
  marketing: { id: "10000000-0000-4000-8000-000000000006", email: "marketing@clientsphere.local" },
  support: { id: "10000000-0000-4000-8000-000000000007", email: "support@clientsphere.local" },
  westManager: { id: "10000000-0000-4000-8000-000000000008", email: "westmanager@clientsphere.local" },
  globexAdmin: { id: "20000000-0000-4000-8000-000000000001", email: "admin@globex.local" },
  globexRep: { id: "20000000-0000-4000-8000-000000000002", email: "rep@globex.local" },
} as const;
export type UserKey = keyof typeof U;

export const LEAD = {
  arjunRep1: "70000000-0000-4000-8000-000000000001",
  kenRep2: "70000000-0000-4000-8000-000000000003",
  oluRep3SharedWithRep1: "70000000-0000-4000-8000-000000000005",
  evaRep3: "70000000-0000-4000-8000-000000000006",
  liamUnassigned: "70000000-0000-4000-8000-000000000007",
  globexSecret: "71000000-0000-4000-8000-000000000001",
};
export const COMPANY = {
  northwindRep1: "50000000-0000-4000-8000-000000000001",
  contosoRep1: "50000000-0000-4000-8000-000000000002",
  fabrikamRep2: "50000000-0000-4000-8000-000000000003",
  tailspinRep3: "50000000-0000-4000-8000-000000000004",
  litwareRep3: "50000000-0000-4000-8000-000000000005",
  globexSecret: "51000000-0000-4000-8000-000000000001",
};
export const CONTACT = {
  priyaRep1: "60000000-0000-4000-8000-000000000001",
  danielRep1: "60000000-0000-4000-8000-000000000002",
  lenaRep2: "60000000-0000-4000-8000-000000000003",
  tomRep3: "60000000-0000-4000-8000-000000000004",
  fatimaRep1: "60000000-0000-4000-8000-000000000007",
  globexHidden: "61000000-0000-4000-8000-000000000001",
};
export const OPP = {
  northwindPosRep1: "80000000-0000-4000-8000-000000000001",
  contosoRep1CollabRep2: "80000000-0000-4000-8000-000000000002",
  fabrikamRep2: "80000000-0000-4000-8000-000000000003",
  adventureWonRep2: "80000000-0000-4000-8000-000000000004",
  tailspinRep3: "80000000-0000-4000-8000-000000000007",
  litwareRep3CollabRep1: "80000000-0000-4000-8000-000000000008",
  globexSecret: "81000000-0000-4000-8000-000000000001",
};
export const STAGE = {
  prospecting: "41000000-0000-4000-8000-000000000001",
  qualification: "41000000-0000-4000-8000-000000000002",
  proposal: "41000000-0000-4000-8000-000000000003",
  negotiation: "41000000-0000-4000-8000-000000000004",
  won: "41000000-0000-4000-8000-000000000005",
  lost: "41000000-0000-4000-8000-000000000006",
  globexOpen: "42000000-0000-4000-8000-000000000001",
};
export const PIPELINE = "40000000-0000-4000-8000-000000000001";

export function testConfig(overrides: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DATABASE_URL,
    JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123456",
    WEBHOOK_SIGNING_SECRET: "test-webhook-master-secret-0123456789abcdef",
    LOG_LEVEL: "silent",
    AUTH_RATE_LIMIT_PER_15_MIN: "10000",
    RATE_LIMIT_PER_MINUTE: "100000",
    ...overrides,
  });
}

/** One app + db per test file. Call `ctx.reseed()` in beforeEach when a file mutates data. */
export function setupTestApp(overrides: Record<string, string> = {}, deps: { intelligence?: IntelligenceClient; adapters?: ProviderAdapters } = {}) {
  const config = testConfig(overrides);
  const db: Database = createDb(TEST_DATABASE_URL, 5);
  const app = createApp({ config, db, logger: createLogger("silent"), intelligence: deps.intelligence, adapters: deps.adapters });
  const tokens = new Map<UserKey, string>();

  return {
    app,
    db,
    config,
    http: () => request(app),
    async reseed() {
      await runSqlFile(TEST_DATABASE_URL, SEED_FILE);
      tokens.clear();
    },
    /** Access token for a seed user (cached per test file until reseed). */
    async token(who: UserKey): Promise<string> {
      const cached = tokens.get(who);
      if (cached) return cached;
      const res = await request(app).post("/api/v1/auth/login").send({ email: U[who].email, password: PASSWORD });
      if (res.status !== 200) throw new Error(`login ${who} failed: ${res.status} ${JSON.stringify(res.body)}`);
      tokens.set(who, res.body.accessToken);
      return res.body.accessToken as string;
    },
    async as(who: UserKey) {
      const t = await this.token(who);
      const r = request(app);
      const h = { authorization: `Bearer ${t}` };
      return {
        get: (url: string) => r.get(url).set(h),
        post: (url: string, body?: object) => r.post(url).set(h).send(body ?? {}),
        patch: (url: string, body?: object) => r.patch(url).set(h).send(body ?? {}),
        put: (url: string, body?: object) => r.put(url).set(h).send(body ?? {}),
        delete: (url: string) => r.delete(url).set(h),
      };
    },
    async close() {
      await db.destroy();
    },
  };
}

export type TestCtx = ReturnType<typeof setupTestApp>;
