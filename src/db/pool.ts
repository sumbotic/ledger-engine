import { Pool, PoolClient, PoolConfig } from "pg";
import { env } from "../config/env";

function buildPoolConfig(): PoolConfig {
  const connectionString =
    env.nodeEnv === "test"
      ? env.testDatabaseUrl || env.databaseUrl
      : env.databaseUrl;

  if (connectionString) {
    const isProduction = env.nodeEnv === "production";
    return {
      connectionString,
      ssl: isProduction ? { rejectUnauthorized: false } : undefined,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    };
  }

  const database =
    env.nodeEnv === "test" && !env.db.database.endsWith("_test")
      ? `${env.db.database}_test`
      : env.db.database;

  return {
    host: env.db.host,
    port: env.db.port,
    database,
    user: env.db.user,
    password: env.db.password,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  };
}

export const pool = new Pool(buildPoolConfig());

/**
 * Executes a callback inside a single PostgreSQL transaction using one client
 * from the pool, rolling back automatically on any error.
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve the original error if rollback itself fails
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
