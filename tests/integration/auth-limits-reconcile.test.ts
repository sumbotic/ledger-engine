import request from "supertest";
import { app } from "../../src/app";
import { env } from "../../src/config/env";
import { pool } from "../../src/db/pool";
import {
  closeTestPool,
  createFundedAccount,
  createTestUser,
  ensureTestDbReady,
  resetDatabase,
} from "./helpers";

describe("Auth, Ownership, Daily Limits, Immutability & Reconciliation Tests", () => {
  beforeAll(async () => {
    await ensureTestDbReady();
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await closeTestPool();
  });

  test("returns 401 without token and 403 for wrong role or cross-customer access", async () => {
    await request(app).get("/accounts/1").expect(401);
    await request(app).get("/admin/reconcile").expect(401);

    const alice = await createTestUser({ email: "alice-auth@test.local" });
    const bob = await createTestUser({ email: "bob-auth@test.local" });

    const aliceAcct = await createFundedAccount({
      token: alice.token,
      ownerName: "Alice",
      initialBalance: 5000,
    });
    const bobAcct = await createFundedAccount({
      token: bob.token,
      ownerName: "Bob",
      initialBalance: 1000,
    });

    // CUSTOMER cannot call ADMIN endpoint
    await request(app)
      .get("/admin/reconcile")
      .set("Authorization", `Bearer ${alice.token}`)
      .expect(403);

    // Bob cannot view Alice's account
    await request(app)
      .get(`/accounts/${aliceAcct}`)
      .set("Authorization", `Bearer ${bob.token}`)
      .expect(403);

    // Bob cannot transfer out of Alice's account
    await request(app)
      .post("/transfers")
      .set("Authorization", `Bearer ${bob.token}`)
      .set("Idempotency-Key", "theft-attempt")
      .send({ fromAccountId: aliceAcct, toAccountId: bobAcct, amount: 1000 })
      .expect(403);
  });

  test("daily transfer limit blocks excess transfers and persists FAILED reason", async () => {
    const user = await createTestUser({ email: "limit@test.local" });
    const limit = Number(env.dailyTransferLimitMinor);

    const acctA = await createFundedAccount({
      token: user.token,
      ownerName: "A",
      initialBalance: limit + 50000,
    });
    const acctB = await createFundedAccount({
      token: user.token,
      ownerName: "B",
      initialBalance: 0,
    });

    await request(app)
      .post("/transfers")
      .set("Authorization", `Bearer ${user.token}`)
      .set("Idempotency-Key", "within-limit")
      .send({ fromAccountId: acctA, toAccountId: acctB, amount: limit })
      .expect(201);

    const blocked = await request(app)
      .post("/transfers")
      .set("Authorization", `Bearer ${user.token}`)
      .set("Idempotency-Key", "over-limit")
      .send({ fromAccountId: acctA, toAccountId: acctB, amount: 100 })
      .expect(422);

    expect(blocked.body.error.code).toBe("DAILY_LIMIT_EXCEEDED");

    const failedTx = await pool.query<{
      status: string;
      failure_reason: string;
    }>(
      `SELECT status, failure_reason
       FROM transactions
       WHERE status = 'FAILED' AND failure_reason = 'DAILY_LIMIT_EXCEEDED'`
    );
    expect(failedTx.rows).toHaveLength(1);
  });

  test("DB trigger blocks UPDATE and DELETE on ledger_entries", async () => {
    const user = await createTestUser({ email: "immut@test.local" });
    await createFundedAccount({
      token: user.token,
      ownerName: "Immutable User",
      initialBalance: 2500,
    });

    await expect(
      pool.query("UPDATE ledger_entries SET amount = 999999")
    ).rejects.toThrow(/immutable/i);

    await expect(pool.query("DELETE FROM ledger_entries")).rejects.toThrow(
      /immutable/i
    );
  });

  test("GET /accounts/:id/transactions supports pagination", async () => {
    const user = await createTestUser({ email: "history@test.local" });
    const acctA = await createFundedAccount({
      token: user.token,
      ownerName: "History A",
      initialBalance: 10000,
    });
    const acctB = await createFundedAccount({
      token: user.token,
      ownerName: "History B",
      initialBalance: 0,
    });

    for (let i = 1; i <= 4; i++) {
      await request(app)
        .post("/transfers")
        .set("Authorization", `Bearer ${user.token}`)
        .set("Idempotency-Key", `hist-${i}`)
        .send({ fromAccountId: acctA, toAccountId: acctB, amount: 500 })
        .expect(201);
    }

    const page1 = await request(app)
      .get(`/accounts/${acctA}/transactions?page=1&limit=2`)
      .set("Authorization", `Bearer ${user.token}`)
      .expect(200);

    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 5, // 1 deposit + 4 transfers
      totalPages: 3,
    });
  });

  test("ADMIN reconciliation passes normally and flags deliberately corrupted balance", async () => {
    const admin = await createTestUser({
      email: "admin-rec@test.local",
      role: "ADMIN",
    });
    const acct = await createFundedAccount({
      token: admin.token,
      ownerName: "Reconcile Target",
      initialBalance: 10000,
    });

    const cleanReport = await request(app)
      .get("/admin/reconcile")
      .set("Authorization", `Bearer ${admin.token}`)
      .expect(200);

    expect(cleanReport.body.balanced).toBe(true);
    expect(cleanReport.body.discrepancies).toHaveLength(0);

    // Deliberately corrupt stored balance to simulate drift
    await pool.query("UPDATE accounts SET balance = balance + 777 WHERE id = $1", [
      acct,
    ]);

    const corruptReport = await request(app)
      .get("/admin/reconcile")
      .set("Authorization", `Bearer ${admin.token}`)
      .expect(200);

    expect(corruptReport.body.balanced).toBe(false);
    expect(corruptReport.body.discrepancies).toHaveLength(1);
    expect(corruptReport.body.discrepancies[0]).toMatchObject({
      accountId: acct,
      storedBalance: 10777,
      computedBalance: 10000,
      drift: 777,
    });
  });
});
