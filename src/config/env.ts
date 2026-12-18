import dotenv from "dotenv";

dotenv.config({ quiet: true });

const nodeEnv = process.env.NODE_ENV || "development";

if (nodeEnv === "production" && !process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET must be set in production");
}

export const env = {
  port: Number(process.env.PORT || 3000),
  nodeEnv,
  databaseUrl: process.env.DATABASE_URL,
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  db: {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || "ledger_engine",
    user: process.env.DB_USER || "postgres",
    password: process.env.DB_PASSWORD || "",
  },
  jwtSecret:
    process.env.JWT_SECRET || "dev-super-secret-change-me-in-production-32chars",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "15m",
  dailyTransferLimitMinor: BigInt(
    process.env.DAILY_TRANSFER_LIMIT_MINOR || "10000000"
  ),
};
