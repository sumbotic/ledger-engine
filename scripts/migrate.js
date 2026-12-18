const { execSync } = require("child_process");
const path = require("path");
require("dotenv").config({ path: path.resolve(process.cwd(), ".env") });

const args = process.argv.slice(2);
const direction = args[0] === "down" ? "down" : "up";
const isTest = args.includes("--test");

let databaseUrl = isTest
  ? process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
  : process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

if (!databaseUrl && process.env.DB_HOST && process.env.DB_NAME) {
  const user = encodeURIComponent(process.env.DB_USER || "postgres");
  const password = encodeURIComponent(process.env.DB_PASSWORD || "");
  const host = process.env.DB_HOST;
  const port = process.env.DB_PORT || "5432";
  const dbName = isTest ? `${process.env.DB_NAME}_test` : process.env.DB_NAME;
  databaseUrl = `postgres://${user}:${password}@${host}:${port}/${dbName}`;
}

if (!databaseUrl) {
  console.error(
    "Missing database configuration. Set DATABASE_URL (or DB_HOST/DB_NAME/DB_USER/DB_PASSWORD) in environment or .env."
  );
  process.exit(1);
}

const env = { ...process.env, DATABASE_URL: databaseUrl };
const cmd = `npx --no-install node-pg-migrate ${direction} -m migrations --migrations-table schema_migrations`;

execSync(cmd, { stdio: "inherit", env });
