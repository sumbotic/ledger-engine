import bcrypt from "bcrypt";
import request from "supertest";
import { app } from "../../src/app";
import { closePool, pool } from "../../src/db/pool";
import { signAuthToken, UserRole } from "../../src/middleware/auth";

export async function ensureTestDbReady(): Promise<void> {
  try {
    await pool.query("SELECT 1");
  } catch (err) {
    throw new Error(
      `Cannot connect to test PostgreSQL database. Set TEST_DATABASE_URL (or DB_* in .env) and run "npm run migrate:test". Original error: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

export async function resetDatabase(): Promise<void> {
  // TRUNCATE bypasses row-level UPDATE/DELETE triggers cleanly between tests
  await pool.query(
    `TRUNCATE TABLE ledger_entries, transactions, idempotency_keys, accounts, users
     RESTART IDENTITY CASCADE`
  );

  await pool.query(
    `INSERT INTO accounts (account_number, owner_name, balance, currency, status, is_system)
     VALUES ('SYS-CASH-INR', 'System Cash Account', 0, 'INR', 'ACTIVE', true)`
  );
}

export async function closeTestPool(): Promise<void> {
  await closePool();
}

export async function createTestUser(params: {
  email: string;
  password?: string;
  role?: UserRole;
}): Promise<{ id: number; email: string; role: UserRole; token: string }> {
  const passwordHash = await bcrypt.hash(params.password || "TestPass123!", 10);
  const role: UserRole = params.role || "CUSTOMER";

  const res = await pool.query<{ id: string; email: string; role: UserRole }>(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, $3)
     RETURNING id, email, role`,
    [params.email.toLowerCase(), passwordHash, role]
  );

  const row = res.rows[0]!;
  const user = {
    id: Number(row.id),
    email: row.email,
    role: row.role,
  };

  return {
    ...user,
    token: signAuthToken(user),
  };
}

export async function createFundedAccount(params: {
  token: string;
  ownerName: string;
  initialBalance?: number;
}): Promise<number> {
  const acctRes = await request(app)
    .post("/accounts")
    .set("Authorization", `Bearer ${params.token}`)
    .send({ ownerName: params.ownerName, currency: "INR" })
    .expect(201);

  const accountId = acctRes.body.account.id as number;

  if (params.initialBalance && params.initialBalance > 0) {
    await request(app)
      .post(`/accounts/${accountId}/deposit`)
      .set("Authorization", `Bearer ${params.token}`)
      .send({ amount: params.initialBalance, description: "Initial seed deposit" })
      .expect(201);
  }

  return accountId;
}
