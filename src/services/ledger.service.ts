import { PoolClient } from "pg";
import { UnprocessableEntityError, ValidationError } from "../utils/errors";

export type EntryType = "DEBIT" | "CREDIT";
export type TransactionType = "DEPOSIT" | "TRANSFER" | "REVERSAL";

export interface LedgerEntryInput {
  accountId: number;
  entryType: EntryType;
  amount: number;
}

export interface PostTransactionInput {
  type: TransactionType;
  description?: string;
  idempotencyKey?: string;
  initiatedBy?: number;
  entries: LedgerEntryInput[];
}

export interface PostedTransactionResult {
  transaction: {
    id: number;
    type: TransactionType;
    amount: number;
    status: string;
    description: string | null;
    idempotencyKey: string | null;
    createdAt: string;
  };
  entries: Array<{
    id: number;
    transactionId: number;
    accountId: number;
    entryType: EntryType;
    amount: number;
    createdAt: string;
  }>;
}

/**
 * Validates double-entry accounting invariants before any database write:
 * - At least 2 entries
 * - Every amount is a positive safe integer (minor units / paise)
 * - Sum of DEBIT amounts strictly equals sum of CREDIT amounts
 */
export function validateBalancedEntries(entries: LedgerEntryInput[]): bigint {
  if (entries.length < 2) {
    throw new ValidationError(
      "A ledger transaction must contain at least 2 entries"
    );
  }

  let totalDebits = 0n;
  let totalCredits = 0n;

  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.amount) || entry.amount <= 0) {
      throw new ValidationError(
        "Entry amount must be a positive integer in minor units"
      );
    }
    const amt = BigInt(entry.amount);
    if (entry.entryType === "DEBIT") {
      totalDebits += amt;
    } else if (entry.entryType === "CREDIT") {
      totalCredits += amt;
    } else {
      throw new ValidationError(`Invalid entry type: ${String(entry.entryType)}`);
    }
  }

  if (totalDebits !== totalCredits) {
    throw new UnprocessableEntityError(
      "UNBALANCED_LEDGER_ENTRY",
      `Total debits (${totalDebits}) do not equal total credits (${totalCredits})`
    );
  }

  return totalDebits;
}

/**
 * Atomically records a balanced double-entry transaction and updates cached
 * account balances using the caller's transactional PoolClient.
 */
export async function postTransaction(
  client: PoolClient,
  input: PostTransactionInput
): Promise<PostedTransactionResult> {
  const totalAmount = validateBalancedEntries(input.entries);
  const txAmount = Number(totalAmount);

  const txResult = await client.query<{
    id: string;
    type: TransactionType;
    amount: string;
    status: string;
    description: string | null;
    idempotency_key: string | null;
    created_at: Date;
  }>(
    `INSERT INTO transactions (type, amount, status, description, idempotency_key, initiated_by)
     VALUES ($1, $2, 'COMPLETED', $3, $4, $5)
     RETURNING id, type, amount, status, description, idempotency_key, created_at`,
    [
      input.type,
      txAmount.toString(),
      input.description ?? null,
      input.idempotencyKey ?? null,
      input.initiatedBy ?? null,
    ]
  );

  const txRow = txResult.rows[0];
  if (!txRow) {
    throw new Error("Failed to insert transaction row");
  }

  const insertedEntries: PostedTransactionResult["entries"] = [];

  for (const entry of input.entries) {
    const entryRes = await client.query<{
      id: string;
      transaction_id: string;
      account_id: string;
      entry_type: EntryType;
      amount: string;
      created_at: Date;
    }>(
      `INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount)
       VALUES ($1, $2, $3, $4)
       RETURNING id, transaction_id, account_id, entry_type, amount, created_at`,
      [txRow.id, entry.accountId, entry.entryType, entry.amount]
    );

    const entryRow = entryRes.rows[0];
    if (!entryRow) {
      throw new Error("Failed to insert ledger entry row");
    }

    const delta = entry.entryType === "CREDIT" ? entry.amount : -entry.amount;
    await client.query(
      `UPDATE accounts
       SET balance = balance + $1
       WHERE id = $2`,
      [delta, entry.accountId]
    );

    insertedEntries.push({
      id: Number(entryRow.id),
      transactionId: Number(entryRow.transaction_id),
      accountId: Number(entryRow.account_id),
      entryType: entryRow.entry_type,
      amount: Number(entryRow.amount),
      createdAt: entryRow.created_at.toISOString(),
    });
  }

  return {
    transaction: {
      id: Number(txRow.id),
      type: txRow.type,
      amount: Number(txRow.amount),
      status: txRow.status,
      description: txRow.description,
      idempotencyKey: txRow.idempotency_key,
      createdAt: txRow.created_at.toISOString(),
    },
    entries: insertedEntries,
  };
}
