import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Run in a non-UTC timezone (the learner's own, UTC+5:30) so date/timezone bugs cannot hide.
    env: { TZ: "Asia/Calcutta" },
    globalSetup: ["./tests/global-setup.ts"],
    // All API tests share one real PostgreSQL test database, so files run one at a time.
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
