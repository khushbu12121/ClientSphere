import { execSync } from "node:child_process";
import path from "node:path";

/** Re-seed the demo data so every run starts from the same state. */
export default function globalSetup() {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to the stack's database before running e2e tests");
  const root = path.resolve(__dirname, "../../../..");
  execSync("npm run -s db:migrate -w @clientsphere/api -- --seed", { cwd: root, stdio: "inherit", env: process.env });
}
