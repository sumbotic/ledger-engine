import { PoolClient } from "pg";
import {
  postTransaction,
  validateBalancedEntries,
} from "../../src/services/ledger.service";
import {
  UnprocessableEntityError,
  ValidationError,
} from "../../src/utils/errors";

describe("Ledger Double-Entry Unit Tests", () => {
  test("accepts balanced two-leg entries", () => {
    const total = validateBalancedEntries([
      { accountId: 1, entryType: "DEBIT", amount: 5000 },
      { accountId: 2, entryType: "CREDIT", amount: 5000 },
    ]);
    expect(total).toBe(5000n);
  });

  test("accepts balanced multi-leg split entries", () => {
    const total = validateBalancedEntries([
      { accountId: 1, entryType: "DEBIT", amount: 10000 },
      { accountId: 2, entryType: "CREDIT", amount: 7500 },
      { accountId: 3, entryType: "CREDIT", amount: 2500 },
    ]);
    expect(total).toBe(10000n);
  });

  test("rejects unbalanced entries where debits != credits", () => {
    expect(() =>
      validateBalancedEntries([
        { accountId: 1, entryType: "DEBIT", amount: 5000 },
        { accountId: 2, entryType: "CREDIT", amount: 4999 },
      ])
    ).toThrow(UnprocessableEntityError);
  });

  test("rejects non-positive, fractional, or single-entry sets", () => {
    expect(() =>
      validateBalancedEntries([
        { accountId: 1, entryType: "DEBIT", amount: 100 },
      ])
    ).toThrow(ValidationError);

    expect(() =>
      validateBalancedEntries([
        { accountId: 1, entryType: "DEBIT", amount: 0 },
        { accountId: 2, entryType: "CREDIT", amount: 0 },
      ])
    ).toThrow(ValidationError);

    expect(() =>
      validateBalancedEntries([
        { accountId: 1, entryType: "DEBIT", amount: 10.5 },
        { accountId: 2, entryType: "CREDIT", amount: 10.5 },
      ])
    ).toThrow(ValidationError);
  });

  test("postTransaction rejects unbalanced entries before running SQL", async () => {
    const mockClient = {
      query: jest.fn(),
    } as unknown as PoolClient;

    await expect(
      postTransaction(mockClient, {
        type: "TRANSFER",
        entries: [
          { accountId: 1, entryType: "DEBIT", amount: 500 },
          { accountId: 2, entryType: "CREDIT", amount: 400 },
        ],
      })
    ).rejects.toThrow(UnprocessableEntityError);

    expect(mockClient.query).not.toHaveBeenCalled();
  });

  test("postTransaction inserts transaction, entries, and updates balances", async () => {
    const now = new Date("2026-12-18T10:00:00.000Z");
    const mockQuery = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: "10",
            type: "TRANSFER",
            amount: "1500",
            status: "COMPLETED",
            description: "Test transfer",
            idempotency_key: "key-1",
            created_at: now,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "101",
            transaction_id: "10",
            account_id: "1",
            entry_type: "DEBIT",
            amount: "1500",
            created_at: now,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "102",
            transaction_id: "10",
            account_id: "2",
            entry_type: "CREDIT",
            amount: "1500",
            created_at: now,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    const mockClient = { query: mockQuery } as unknown as PoolClient;

    const result = await postTransaction(mockClient, {
      type: "TRANSFER",
      description: "Test transfer",
      idempotencyKey: "key-1",
      entries: [
        { accountId: 1, entryType: "DEBIT", amount: 1500 },
        { accountId: 2, entryType: "CREDIT", amount: 1500 },
      ],
    });

    expect(result.transaction.id).toBe(10);
    expect(result.transaction.amount).toBe(1500);
    expect(result.entries).toHaveLength(2);
    expect(mockQuery).toHaveBeenCalledTimes(5);
    expect(mockQuery).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining("UPDATE accounts"),
      [-1500, 1]
    );
    expect(mockQuery).toHaveBeenNthCalledWith(
      5,
      expect.stringContaining("UPDATE accounts"),
      [1500, 2]
    );
  });
});
