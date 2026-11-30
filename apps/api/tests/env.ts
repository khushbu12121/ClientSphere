/** Test database. Override with TEST_DATABASE_URL; the name must end in `_test` (safety check). */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://clientsphere:change-me-local-only@localhost:55432/clientsphere_test";
