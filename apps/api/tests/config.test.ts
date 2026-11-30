import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const base = {
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  JWT_ACCESS_SECRET: "a".repeat(40),
  INTELLIGENCE_INTERNAL_TOKEN: "b".repeat(40),
};

describe("production configuration guard (A14)", () => {
  it("accepts a safe production config", () => {
    expect(loadConfig({ ...base, NODE_ENV: "production", COOKIE_SECURE: "true" }).COOKIE_SECURE).toBe(true);
  });
  it("refuses insecure cookies in production", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production" })).toThrow(/COOKIE_SECURE/);
  });
  it("refuses placeholder secrets in production", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production", COOKIE_SECURE: "true", INTELLIGENCE_INTERNAL_TOKEN: "CHANGE_ME_random_hex_64_chars_xxxxxxxxxxxx" })).toThrow(/INTELLIGENCE_INTERNAL_TOKEN/);
  });
  it("keeps development permissive", () => {
    expect(() => loadConfig({ ...base })).not.toThrow();
  });
});
