import crypto from "crypto";
import { pool, withTransaction } from "../db/pool";
import { AuthUser } from "../middleware/auth";
import {
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from "../utils/errors";
import { postTransaction } from "./ledger.service";

export interface AccountDto {
  id: number;
  accountNumber: string;
  userId: number | null;
  ownerName: string;
  balance: number;
  currency: string;
  status: string;
  isSystem: boolean;
  createdAt: string;
}

interface AccountRow {
  id: string;
  account_number: string;
  user_id: string | null;
  owner_name: string;
  balance: string;
  currency: string;
  status: string;
  is_system: boolean;
  created_at: Date;
}

function mapAccount(row: AccountRow): AccountDto {
  return {
    id: Number(row.id),
    accountNumber: row.account_number,
    userId: row.user_id !== null ? Number(row.user_id) : null,
    ownerName: row.owner_name,
    balance: Number(row.balance),
    currency: row.currency,
    status: row.status,
    isSystem: row.is_system,
    createdAt: row.created_at.toISOString(),
  };
}

function generateAccountNumber(): string {
  const randomDigits = crypto.randomInt(10000000, 99999999);
  return `ACCT-${randomDigits}`;
}

export async function createAccount(params: {
  userId: number;
  ownerName: string;
  currency: string;
  accountNumber?: string;
}): Promise<AccountDto> {
  const accountNumber = params.accountNumber || generateAccountNumber();
  const result = await pool.query<AccountRow>(
    `INSERT INTO accounts (account_number, user_id, owner_name, balance, currency, status, is_system)
     VALUES ($1, $2, $3, 0, $4, 'ACTIVE', false)
     RETURNING id, account_number, user_id, owner_name, balance, currency, status, is_system, created_at`,
    [accountNumber, params.userId, params.ownerName, params.currency.toUpperCase()]
  );

  return mapAccount(result.rows[0]!);
}

export async function getAccountById(
  accountId: number,
  actor: AuthUser
): Promise<AccountDto> {
  const result = await pool.query<AccountRow>(
    `SELECT id, account_number, user_id, owner_name, balance, currency, status, is_system, created_at
     FROM accounts
     WHERE id = $1`,
    [accountId]
  );

  const row = result.rows[0];
  if (!row) {
    throw new NotFoundError(`Account ${accountId} not found`);
  }

  if (actor.role !== "ADMIN" && Number(row.user_id) !== actor.id) {
    throw new ForbiddenError("You can only access your own accounts");
  }

  return mapAccount(row);
}

export async function depositToAccount(params: {
  accountId: number;
  amount: number;
  description?: string;
  actor: AuthUser;
}) {
  return withTransaction(async (client) => {
    const cashLookup = await client.query<{ id: string }>(
      `SELECT id FROM accounts WHERE account_number = 'SYS-CASH-INR' AND is_system = true`
    );
    const cashRow = cashLookup.rows[0];
    if (!cashRow) {
      throw new Error("System cash account (SYS-CASH-INR) is not seeded");
    }

    const cashId = Number(cashRow.id);
    if (cashId === params.accountId) {
      throw new UnprocessableEntityError(
        "INVALID_ACCOUNT",
        "Cannot deposit directly into the system cash account"
      );
    }

    // Lock cash account and target account in deterministic ascending ID order
    const lockOrder = [cashId, params.accountId].sort((a, b) => a - b);
    const lockedRes = await client.query<AccountRow>(
      `SELECT id, account_number, user_id, owner_name, balance, currency, status, is_system, created_at
       FROM accounts
       WHERE id = ANY($1::bigint[])
       ORDER BY id ASC
       FOR UPDATE`,
      [lockOrder]
    );

    const targetRow = lockedRes.rows.find(
      (row) => Number(row.id) === params.accountId
    );
    if (!targetRow) {
      throw new NotFoundError(`Account ${params.accountId} not found`);
    }

    if (
      params.actor.role !== "ADMIN" &&
      Number(targetRow.user_id) !== params.actor.id
    ) {
      throw new ForbiddenError("You can only deposit to your own accounts");
    }

    if (targetRow.status !== "ACTIVE") {
      throw new UnprocessableEntityError(
        "ACCOUNT_INACTIVE",
        `Account ${params.accountId} is ${targetRow.status}`
      );
    }

    const posted = await postTransaction(client, {
      type: "DEPOSIT",
      description: params.description || `Deposit to account ${params.accountId}`,
      initiatedBy: params.actor.id,
      entries: [
        { accountId: cashId, entryType: "DEBIT", amount: params.amount },
        {
          accountId: params.accountId,
          entryType: "CREDIT",
          amount: params.amount,
        },
      ],
    });

    const updatedAccountRes = await client.query<AccountRow>(
      `SELECT id, account_number, user_id, owner_name, balance, currency, status, is_system, created_at
       FROM accounts
       WHERE id = $1`,
      [params.accountId]
    );

    return {
      account: mapAccount(updatedAccountRes.rows[0]!),
      transaction: posted.transaction,
      entries: posted.entries,
    };
  });
}

export async function getAccountTransactions(params: {
  accountId: number;
  actor: AuthUser;
  page: number;
  limit: number;
}) {
  // Ownership check via getAccountById
  await getAccountById(params.accountId, params.actor);

  const offset = (params.page - 1) * params.limit;

  const countRes = await pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total
     FROM ledger_entries
     WHERE account_id = $1`,
    [params.accountId]
  );
  const total = Number(countRes.rows[0]?.total || "0");

  const rowsRes = await pool.query<{
    entry_id: string;
    transaction_id: string;
    entry_type: string;
    entry_amount: string;
    entry_created_at: Date;
    tx_type: string;
    tx_status: string;
    tx_description: string | null;
    tx_idempotency_key: string | null;
  }>(
    `SELECT
       le.id AS entry_id,
       le.transaction_id,
       le.entry_type,
       le.amount AS entry_amount,
       le.created_at AS entry_created_at,
       t.type AS tx_type,
       t.status AS tx_status,
       t.description AS tx_description,
       t.idempotency_key AS tx_idempotency_key
     FROM ledger_entries le
     JOIN transactions t ON t.id = le.transaction_id
     WHERE le.account_id = $1
     ORDER BY le.created_at DESC, le.id DESC
     LIMIT $2 OFFSET $3`,
    [params.accountId, params.limit, offset]
  );

  return {
    items: rowsRes.rows.map((r) => ({
      entryId: Number(r.entry_id),
      transactionId: Number(r.transaction_id),
      entryType: r.entry_type,
      amount: Number(r.entry_amount),
      transactionType: r.tx_type,
      status: r.tx_status,
      description: r.tx_description,
      idempotencyKey: r.tx_idempotency_key,
      createdAt: r.entry_created_at.toISOString(),
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}
