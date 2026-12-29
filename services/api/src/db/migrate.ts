import fs from "node:fs";
import path from "node:path";
import type { Pool } from "pg";
import { logger } from "../lib/logger";
import { closePool, getPool, withTransaction } from "./pool";

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export async function runMigrations(pool: Pool = getPool()): Promise<MigrationResult> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      version    VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const migrationsDir = path.resolve(__dirname, "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const existing = await pool.query<{ version: string }>(
    "SELECT version FROM public.schema_migrations",
  );
  const appliedSet = new Set(existing.rows.map((r) => r.version));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    if (appliedSet.has(file)) {
      skipped.push(file);
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        "INSERT INTO public.schema_migrations (version) VALUES ($1)",
        [file],
      );
    }, pool);

    applied.push(file);
    logger.info("migration_applied", { version: file });
  }

  return { applied, skipped };
}

if (require.main === module) {
  runMigrations()
    .then((res) => {
      logger.info("migrations_completed", {
        appliedCount: res.applied.length,
        skippedCount: res.skipped.length,
      });
      return closePool();
    })
    .catch((err) => {
      logger.error("migrations_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    });
}
