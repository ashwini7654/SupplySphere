import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { loadConfig } from "../config/env";

let poolInstance: Pool | null = null;

export function getPool(connectionString?: string): Pool {
  if (!poolInstance) {
    const config = loadConfig();
    const connStr = connectionString ?? config.databaseUrl;
    if (!connStr) {
      throw new Error("DATABASE_URL is not configured");
    }
    const useSsl =
      connStr.includes("sslmode=require") || connStr.includes("rds.amazonaws.com");
    const sanitizedConnStr = useSsl
      ? connStr.replace(/([?&])sslmode=[^&]*&?/g, "$1").replace(/[?&]$/, "")
      : connStr;
    poolInstance = new Pool({
      connectionString: sanitizedConnStr,
      max: Number.parseInt(process.env.PG_POOL_MAX ?? "10", 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
  }
  return poolInstance;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
  pool: Pool = getPool(),
): Promise<T[]> {
  const result = await pool.query<T>(text, params);
  return result.rows;
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  pool: Pool = getPool(),
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}
