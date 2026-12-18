import bcrypt from "bcrypt";
import { closePool, pool } from "./pool";

async function seed() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL || "admin@ledger.local";
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || "AdminPass123!";
  const customerEmail =
    process.env.SEED_CUSTOMER_EMAIL || "alice@ledger.local";
  const customerPassword =
    process.env.SEED_CUSTOMER_PASSWORD || "CustomerPass123!";

  const adminHash = await bcrypt.hash(adminPassword, 10);
  const customerHash = await bcrypt.hash(customerPassword, 10);

  await pool.query(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, 'ADMIN')
     ON CONFLICT (email) DO NOTHING`,
    [adminEmail, adminHash]
  );

  const custRes = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, 'CUSTOMER')
     ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
     RETURNING id`,
    [customerEmail, customerHash]
  );

  const customerId = Number(custRes.rows[0]!.id);

  await pool.query(
    `INSERT INTO accounts (account_number, owner_name, balance, currency, status, is_system)
     VALUES ('SYS-CASH-INR', 'System Cash Account', 0, 'INR', 'ACTIVE', true)
     ON CONFLICT (account_number) DO NOTHING`
  );

  await pool.query(
    `INSERT INTO accounts (account_number, user_id, owner_name, balance, currency, status, is_system)
     VALUES ('ACCT-ALICE-01', $1, 'Alice Demo', 0, 'INR', 'ACTIVE', false)
     ON CONFLICT (account_number) DO NOTHING`,
    [customerId]
  );

  console.log("Seed completed:", { adminEmail, customerEmail });
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
