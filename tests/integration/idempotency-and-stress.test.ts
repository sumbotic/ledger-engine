import request from "supertest";
import { app } from "../../src/app";
import { pool } from "../../src/db/pool";
import { runReconciliation } from "../../src/services/reconciliation.service";
import {
  closeTestPool,
  createFundedAccount,
  createTestUser,
  ensureTestDbReady,
  resetDatabase,
} from "./helpers";

describe("Idempotency & 100-Transfer Stress Integration Tests", () => {
  beforeAll(async () => {
    await ensureTestDbReady();
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await closeTestPool();
  });

  test("retrying the same Idempotency-Key 10 times executes exactly one transfer", async () => {
    const user = await createTestUser({ email: "idem-retry@test.local" });
    const acctA = await createFundedAccount({
      token: user.token,
      ownerName: "A",
      initialBalance: 10000,
    });
    const acctB = await createFundedAccount({
      token: user.token,
      ownerName: "B",
      initialBalance: 0,
    });

    const payload = { fromAccountId: acctA, toAccountId: acctB, amount: 2500 };

    const responses = [];
    for (let i = 0; i < 10; i++) {
      const res = await request(app)
        .post("/transfers")
        .set("Authorization", `Bearer ${user.token}`)
        .set("Idempotency-Key", "retry-key-10x")
        .send(payload)
        .expect(201);
      responses.push(res);
    }

    const firstTxId = responses[0]!.body.transaction.id;
    for (let i = 1; i < 10; i++) {
      expect(responses[i]!.body.transaction.id).toBe(firstTxId);
      expect(responses[i]!.headers["x-idempotent-replay"]).toBe("true");
    }

    const countRes = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM transactions WHERE type = 'TRANSFER'"
    );
    expect(Number(countRes.rows[0]!.count)).toBe(1);

    const balA = await pool.query<{ balance: string }>(
      "SELECT balance FROM accounts WHERE id = $1",
      [acctA]
    );
    expect(Number(balA.rows[0]!.balance)).toBe(7500);
  });

  test("reusing an Idempotency-Key with a different payload returns 422", async () => {
    const user = await createTestUser({ email: "idem-mismatch@test.local" });
    const acctA = await createFundedAccount({
      token: user.token,
      ownerName: "A",
      initialBalance: 10000,
    });
    const acctB = await createFundedAccount({
      token: user.token,
      ownerName: "B",
      initialBalance: 0,
    });

    await request(app)
      .post("/transfers")
      .set("Authorization", `Bearer ${user.token}`)
      .set("Idempotency-Key", "shared-key-mismatch")
      .send({ fromAccountId: acctA, toAccountId: acctB, amount: 1000 })
      .expect(201);

    const mismatchRes = await request(app)
      .post("/transfers")
      .set("Authorization", `Bearer ${user.token}`)
      .set("Idempotency-Key", "shared-key-mismatch")
      .send({ fromAccountId: acctA, toAccountId: acctB, amount: 2000 })
      .expect(422);

    expect(mismatchRes.body.error.code).toBe("IDEMPOTENCY_KEY_MISMATCH");
  });

  test("two simultaneous requests with the same Idempotency-Key execute only once", async () => {
    const user = await createTestUser({ email: "idem-simul@test.local" });
    const acctA = await createFundedAccount({
      token: user.token,
      ownerName: "A",
      initialBalance: 10000,
    });
    const acctB = await createFundedAccount({
      token: user.token,
      ownerName: "B",
      initialBalance: 0,
    });

    const payload = { fromAccountId: acctA, toAccountId: acctB, amount: 4000 };
    const [r1, r2] = await Promise.all([
      request(app)
        .post("/transfers")
        .set("Authorization", `Bearer ${user.token}`)
        .set("Idempotency-Key", "simultaneous-key")
        .send(payload),
      request(app)
        .post("/transfers")
        .set("Authorization", `Bearer ${user.token}`)
        .set("Idempotency-Key", "simultaneous-key")
        .send(payload),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.transaction.id).toBe(r2.body.transaction.id);

    const balA = await pool.query<{ balance: string }>(
      "SELECT balance FROM accounts WHERE id = $1",
      [acctA]
    );
    expect(Number(balA.rows[0]!.balance)).toBe(6000);
  });

  test("100 parallel transfers across 10 accounts keep total system money invariant and zero negative balances", async () => {
    const admin = await createTestUser({
      email: "stress-admin@test.local",
      role: "ADMIN",
    });

    const accountIds: number[] = [];
    const initialPerAccount = 100000;
    for (let i = 0; i < 10; i++) {
      const id = await createFundedAccount({
        token: admin.token,
        ownerName: `User ${i}`,
        initialBalance: initialPerAccount,
      });
      accountIds.push(id);
    }

    const expectedTotalCustomerBalance = 10 * initialPerAccount;

    const transfers = Array.from({ length: 100 }, (_, idx) => {
      const fromAccountId = accountIds[idx % 10]!;
      const toAccountId = accountIds[(idx * 3 + 1) % 10 === idx % 10 ? (idx + 1) % 10 : (idx * 3 + 1) % 10]!;
      const amount = ((idx % 5) + 1) * 500;

      return request(app)
        .post("/transfers")
        .set("Authorization", `Bearer ${admin.token}`)
        .set("Idempotency-Key", `stress-100-${idx}`)
        .send({ fromAccountId, toAccountId, amount });
    });

    const results = await Promise.all(transfers);
    const unexpectedErrors = results.filter(
      (r) => r.status !== 201 && r.status !== 422
    );
    expect(unexpectedErrors).toHaveLength(0);

    const balRes = await pool.query<{
      id: string;
      balance: string;
    }>(
      `SELECT id, balance FROM accounts WHERE is_system = false ORDER BY id`
    );

    let actualTotal = 0;
    for (const row of balRes.rows) {
      const bal = Number(row.balance);
      expect(bal).toBeGreaterThanOrEqual(0);
      actualTotal += bal;
    }
    expect(actualTotal).toBe(expectedTotalCustomerBalance);

    const report = await runReconciliation();
    expect(report.balanced).toBe(true);
    expect(report.discrepancies).toHaveLength(0);
  });
});
