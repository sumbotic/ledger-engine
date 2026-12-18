import request from "supertest";
import { app } from "../../src/app";
import { pool, withTransaction } from "../../src/db/pool";
import { postTransaction } from "../../src/services/ledger.service";
import {
  closeTestPool,
  createFundedAccount,
  createTestUser,
  ensureTestDbReady,
  resetDatabase,
} from "./helpers";

describe("Ledger Core, Locking & Concurrency Integration Tests", () => {
  beforeAll(async () => {
    await ensureTestDbReady();
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await closeTestPool();
  });

  test("GET /health verifies Postgres connectivity and returns X-Request-Id", async () => {
    const res = await request(app).get("/health").expect(200);
    expect(res.body.status).toBe("OK");
    expect(res.body.db).toBe("connected");
    expect(res.headers["x-request-id"]).toBeTruthy();
  });

  test("deposit and transfer update balances accurately and reject insufficient funds", async () => {
    const alice = await createTestUser({ email: "alice@test.local" });
    const bob = await createTestUser({ email: "bob@test.local" });

    const aliceAcct = await createFundedAccount({
      token: alice.token,
      ownerName: "Alice",
      initialBalance: 10000,
    });
    const bobAcct = await createFundedAccount({
      token: bob.token,
      ownerName: "Bob",
      initialBalance: 0,
    });

    await request(app)
      .post("/transfers")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "tx-basic-1")
      .send({ fromAccountId: aliceAcct, toAccountId: bobAcct, amount: 3500 })
      .expect(201);

    const aliceGet = await request(app)
      .get(`/accounts/${aliceAcct}`)
      .set("Authorization", `Bearer ${alice.token}`)
      .expect(200);
    expect(aliceGet.body.account.balance).toBe(6500);

    const bobGet = await request(app)
      .get(`/accounts/${bobAcct}`)
      .set("Authorization", `Bearer ${bob.token}`)
      .expect(200);
    expect(bobGet.body.account.balance).toBe(3500);

    const overdrawRes = await request(app)
      .post("/transfers")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "tx-overdraw")
      .send({ fromAccountId: aliceAcct, toAccountId: bobAcct, amount: 9000 })
      .expect(422);
    expect(overdrawRes.body.error.code).toBe("INSUFFICIENT_FUNDS");
  });

  test("mid-transaction failure rolls back completely leaving zero partial entries", async () => {
    const alice = await createTestUser({ email: "rollback@test.local" });
    const acctA = await createFundedAccount({
      token: alice.token,
      ownerName: "Account A",
      initialBalance: 5000,
    });
    const acctB = await createFundedAccount({
      token: alice.token,
      ownerName: "Account B",
      initialBalance: 1000,
    });

    await expect(
      withTransaction(async (client) => {
        await postTransaction(client, {
          type: "TRANSFER",
          description: "Will roll back",
          entries: [
            { accountId: acctA, entryType: "DEBIT", amount: 2000 },
            { accountId: acctB, entryType: "CREDIT", amount: 2000 },
          ],
        });
        throw new Error("Simulated crash after ledger insert");
      })
    ).rejects.toThrow("Simulated crash");

    const balRes = await pool.query<{ id: string; balance: string }>(
      "SELECT id, balance FROM accounts WHERE id IN ($1, $2) ORDER BY id",
      [acctA, acctB]
    );
    expect(Number(balRes.rows[0]!.balance)).toBe(5000);
    expect(Number(balRes.rows[1]!.balance)).toBe(1000);

    const txCount = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM transactions WHERE description = 'Will roll back'"
    );
    expect(Number(txCount.rows[0]!.count)).toBe(0);
  });

  test("50 parallel withdrawals via Promise.all never overdraw an account", async () => {
    const alice = await createTestUser({ email: "race-src@test.local" });
    const bob = await createTestUser({ email: "race-dst@test.local" });

    // Start with 10,000 minor units; 50 parallel transfers of 1,000 => at most 10 succeed
    const srcAcct = await createFundedAccount({
      token: alice.token,
      ownerName: "Source",
      initialBalance: 10000,
    });
    const dstAcct = await createFundedAccount({
      token: bob.token,
      ownerName: "Sink",
      initialBalance: 0,
    });

    const requests = Array.from({ length: 50 }, (_, idx) =>
      request(app)
        .post("/transfers")
        .set("Authorization", `Bearer ${alice.token}`)
        .set("Idempotency-Key", `race-${idx}`)
        .send({ fromAccountId: srcAcct, toAccountId: dstAcct, amount: 1000 })
    );

    const responses = await Promise.all(requests);
    const succeeded = responses.filter((r) => r.status === 201).length;
    const rejected = responses.filter((r) => r.status === 422).length;

    expect(succeeded).toBe(10);
    expect(rejected).toBe(40);

    const srcRes = await pool.query<{ balance: string }>(
      "SELECT balance FROM accounts WHERE id = $1",
      [srcAcct]
    );
    const dstRes = await pool.query<{ balance: string }>(
      "SELECT balance FROM accounts WHERE id = $1",
      [dstAcct]
    );

    expect(Number(srcRes.rows[0]!.balance)).toBe(0);
    expect(Number(dstRes.rows[0]!.balance)).toBe(10000);
  });

  test("opposing A->B and B->A parallel transfers complete with zero deadlocks", async () => {
    const admin = await createTestUser({
      email: "admin-dl@test.local",
      role: "ADMIN",
    });

    const acctA = await createFundedAccount({
      token: admin.token,
      ownerName: "Account A",
      initialBalance: 50000,
    });
    const acctB = await createFundedAccount({
      token: admin.token,
      ownerName: "Account B",
      initialBalance: 50000,
    });

    const ops = Array.from({ length: 20 }, (_, i) => [
      request(app)
        .post("/transfers")
        .set("Authorization", `Bearer ${admin.token}`)
        .set("Idempotency-Key", `dl-ab-${i}`)
        .send({ fromAccountId: acctA, toAccountId: acctB, amount: 500 }),
      request(app)
        .post("/transfers")
        .set("Authorization", `Bearer ${admin.token}`)
        .set("Idempotency-Key", `dl-ba-${i}`)
        .send({ fromAccountId: acctB, toAccountId: acctA, amount: 500 }),
    ]).flat();

    const results = await Promise.all(ops);
    expect(results.every((r) => r.status === 201)).toBe(true);

    const balRes = await pool.query<{ id: string; balance: string }>(
      "SELECT id, balance FROM accounts WHERE id IN ($1, $2) ORDER BY id",
      [acctA, acctB]
    );
    expect(Number(balRes.rows[0]!.balance)).toBe(50000);
    expect(Number(balRes.rows[1]!.balance)).toBe(50000);
  });
});
