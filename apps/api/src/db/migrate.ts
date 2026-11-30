/**
 * Node migration runner (same behaviour as docker/db-init.sh):
 *   npm run db:migrate            apply pending migrations
 *   npm run db:migrate -- --seed  apply, then load database/seed/seed.sql
 * Each migration runs in its own transaction and is recorded in _cs_migrations.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATABASE_DIR = path.resolve(here, "../../../../database");

export async function applyMigrations(connectionString: string, log: (m: string) => void = () => {}): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query("CREATE TABLE IF NOT EXISTS _cs_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())");
    const done = new Set((await client.query<{ name: string }>("SELECT name FROM _cs_migrations")).rows.map((r) => r.name));
    const dir = path.join(DATABASE_DIR, "migrations");
    const names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    for (const name of names) {
      if (done.has(name)) {
        log(`skip   ${name}`);
        continue;
      }
      const sqlText = await readFile(path.join(dir, name, "migration.sql"), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sqlText);
        await client.query("INSERT INTO _cs_migrations(name) VALUES ($1)", [name]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${name} failed: ${(err as Error).message}`);
      }
      applied.push(name);
      log(`apply  ${name}`);
    }
  } finally {
    await client.end();
  }
  return applied;
}

export async function runSqlFile(connectionString: string, file: string): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(await readFile(file, "utf8"));
  } finally {
    await client.end();
  }
}

export const SEED_FILE = path.join(DATABASE_DIR, "seed", "seed.sql");

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    process.stderr.write("DATABASE_URL is not set\n");
    process.exit(1);
  }
  const log = (m: string) => process.stdout.write(m + "\n");
  applyMigrations(url, log)
    .then(async () => {
      if (process.argv.includes("--seed")) {
        await runSqlFile(url, SEED_FILE);
        log("seed   database/seed/seed.sql");
      }
      log("database ready");
    })
    .catch((err: Error) => {
      process.stderr.write(err.message + "\n");
      process.exit(1);
    });
}
