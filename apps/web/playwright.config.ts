import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a RUNNING stack (web + api + worker + intelligence + postgres + redis).
 * Locally: `docker compose up -d` then `npm run e2e -w @clientsphere/web`.
 * The database is re-seeded before the run (DATABASE_URL must point at the stack's database).
 */
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  globalSetup: "./tests/e2e/global-setup.ts",
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
