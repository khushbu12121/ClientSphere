import { z } from "zod";

/** All configuration comes from environment variables, validated once at startup.
 *  A missing or weak secret stops the server with a clear message instead of failing later. */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  CORS_ORIGINS: z.string().default("http://localhost:3100"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  LOGIN_MAX_FAILURES: z.coerce.number().int().min(1).default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).default(15),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(300),
  AUTH_RATE_LIMIT_PER_15_MIN: z.coerce.number().int().min(1).default(20),
  REFRESH_RATE_LIMIT_PER_15_MIN: z.coerce.number().int().min(1).default(600),
  /** Which proxies may set X-Forwarded-For (Express "trust proxy" value): the web app's proxy, Docker's network. */
  TRUST_PROXY: z.string().default("loopback"),
  INTELLIGENCE_URL: z.string().url().default("http://localhost:8100"),
  INTELLIGENCE_INTERNAL_TOKEN: z.string().min(16, "INTELLIGENCE_INTERNAL_TOKEN must be at least 16 characters").optional(),
  INTELLIGENCE_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(15_000),
  WEBHOOK_SIGNING_SECRET: z.string().min(32, "WEBHOOK_SIGNING_SECRET must be at least 32 characters").optional(),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid configuration:\n${problems}`);
  }
  if (parsed.data.WEBHOOK_SIGNING_SECRET?.includes("replace-with")) parsed.data.WEBHOOK_SIGNING_SECRET = undefined; // placeholder = not configured
  if (parsed.data.JWT_ACCESS_SECRET.includes("replace-with")) {
    throw new Error("Invalid configuration:\n  - JWT_ACCESS_SECRET still has the placeholder value from .env.example");
  }
  if (parsed.data.NODE_ENV === "production") {
    // Production mode refuses unsafe settings instead of silently running with them.
    const problems: string[] = [];
    const secrets = { JWT_ACCESS_SECRET: parsed.data.JWT_ACCESS_SECRET, INTELLIGENCE_INTERNAL_TOKEN: parsed.data.INTELLIGENCE_INTERNAL_TOKEN };
    for (const [key, value] of Object.entries(secrets)) {
      if (!value || value.length < 32 || /change_me|change-me|replace-with/i.test(value)) problems.push(`${key} must be a real random value (32+ chars) in production`);
    }
    if (!parsed.data.COOKIE_SECURE) problems.push("COOKIE_SECURE must be true in production (HTTPS only)");
    if (problems.length) throw new Error(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return parsed.data;
}
