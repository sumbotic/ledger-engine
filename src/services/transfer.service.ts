import crypto from "crypto";
import { env } from "../config/env";
import { pool, withTransaction } from "../db/pool";
import { AuthUser } from "../middleware/auth";
import {
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
  ValidationError,
} from "../utils/errors";
import { postTransaction } from "./ledger.service";

interface AccountLockRow {
  id: string;
  user_id: string | null;
  balance: string;
  currency: string;
  status: string;
  is_system: boolean;
}

interface IdempotencyRow {
  key: string;
  request_hash: string;
  status: "PROCESSING" | "COMPLETED";
  response_status: number | null;
  response_body: unknown;
}

export interface TransferInput {
  fromAccountId: number;
  toAccountId: number;
  amount: number;
  description?: string;
  idempotencyKey: string;
  actor: AuthUser;
}

function hashTransferRequest(input: {
  fromAccountId: number;
  toAccountId: number;
  amount: number;
  description?: string;
}): string {
  const canonical = JSON.stringify({
    fromAccountId: input.fromAccountId,
    toAccountId: input.toAccountId,
    amount: input.amount,
    description: input.description ?? null,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

async function recordRejectedTransfer(params: {
  amount: number;
  description?: string;
  reason: string;
  initiatedBy: number;
}): Promise<void> {
  await pool.query(
    `INSERT INTO transactions (type, amount, status, description, failure_reason, initiated_by)
     VALUES ('TRANSFER', $1, 'FAILED', $2, $3, $4)`,
    [
      params.amount,
      params.description ?? null,
      params.reason,
      params.initiatedBy,
    ]
  );
}

export async function executeTransfer(input: TransferInput) {
  if (input.fromAccountId === input.toAccountId) {
    throw new ValidationError("Source and destination accounts must differ");
  }

  const requestHash = hashTransferRequest(input);

  return withTransaction(async (client) => {
    // Claim or lock the idempotency key row so simultaneous duplicates serialize safely
    await client.query(
      `INSERT INTO idempotency_keys (key, request_hash, status)
       VALUES ($1, $2, 'PROCESSING')
       ON CONFLICT (key) DO NOTHING`,
      [input.idempotencyKey, requestHash]
    );

    const idemRes = await client.query<IdempotencyRow>(
      `SELECT key, request_hash, status, response_status, response_body
       FROM idempotency_keys
       WHERE key = $1
       FOR UPDATE`,
      [input.idempotencyKey]
    );

    const idemRow = idemRes.rows[0];
    if (!idemRow) {
      throw new Error("Failed to lock idempotency key row");
    }

    if (idemRow.request_hash !== requestHash) {
      throw new UnprocessableEntityError(
        "IDEMPOTENCY_KEY_MISMATCH",
        "Idempotency-Key was already used with a different request payload"
      );
    }

    if (idemRow.status === "COMPLETED") {
      return {
        statusCode: idemRow.response_status || 201,
        body: idemRow.response_body,
        replayed: true,
      };
    }

    // Lock both accounts in deterministic ascending ID order to prevent deadlocks
    const lockOrder = [input.fromAccountId, input.toAccountId].sort(
      (a, b) => a - b
    );
    const accountsRes = await client.query<AccountLockRow>(
      `SELECT id, user_id, balance, currency, status, is_system
       FROM accounts
       WHERE id = ANY($1::bigint[])
       ORDER BY id ASC
       FOR UPDATE`,
      [lockOrder]
    );

    const fromAccount = accountsRes.rows.find(
      (r) => Number(r.id) === input.fromAccountId
    );
    const toAccount = accountsRes.rows.find(
      (r) => Number(r.id) === input.toAccountId
    );

    if (!fromAccount) {
      throw new NotFoundError(`Source account ${input.fromAccountId} not found`);
    }
    if (!toAccount) {
      throw new NotFoundError(
        `Destination account ${input.toAccountId} not found`
      );
    }

    if (fromAccount.is_system || toAccount.is_system) {
      throw new UnprocessableEntityError(
        "SYSTEM_ACCOUNT_TRANSFER_FORBIDDEN",
        "System accounts cannot participate in peer transfers"
      );
    }

    if (
      input.actor.role !== "ADMIN" &&
      Number(fromAccount.user_id) !== input.actor.id
    ) {
      throw new ForbiddenError(
        "You can only transfer funds from your own account"
      );
    }

    if (fromAccount.status !== "ACTIVE" || toAccount.status !== "ACTIVE") {
      throw new UnprocessableEntityError(
        "ACCOUNT_INACTIVE",
        "Both source and destination accounts must be ACTIVE"
      );
    }

    if (fromAccount.currency !== toAccount.currency) {
      throw new UnprocessableEntityError(
        "CURRENCY_MISMATCH",
        `Cannot transfer between ${fromAccount.currency} and ${toAccount.currency}`
      );
    }

    // Enforce daily outgoing transfer limit per account (UTC day)
    const dailyRes = await client.query<{ daily_total: string }>(
      `SELECT COALESCE(SUM(t.amount), 0)::text AS daily_total
       FROM transactions t
       JOIN ledger_entries le ON le.transaction_id = t.id
       WHERE le.account_id = $1
         AND le.entry_type = 'DEBIT'
         AND t.type = 'TRANSFER'
         AND t.status = 'COMPLETED'
         AND t.created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC')`,
      [input.fromAccountId]
    );

    const dailyUsed = BigInt(dailyRes.rows[0]?.daily_total || "0");
    if (dailyUsed + BigInt(input.amount) > env.dailyTransferLimitMinor) {
      await recordRejectedTransfer({
        amount: input.amount,
        description: input.description,
        reason: "DAILY_LIMIT_EXCEEDED",
        initiatedBy: input.actor.id,
      });

      throw new UnprocessableEntityError(
        "DAILY_LIMIT_EXCEEDED",
        `Transfer exceeds daily limit of ${env.dailyTransferLimitMinor.toString()} minor units`
      );
    }

    if (BigInt(fromAccount.balance) < BigInt(input.amount)) {
      throw new UnprocessableEntityError(
        "INSUFFICIENT_FUNDS",
        "Source account has insufficient funds"
      );
    }

    const posted = await postTransaction(client, {
      type: "TRANSFER",
      description:
        input.description ||
        `Transfer from account ${input.fromAccountId} to ${input.toAccountId}`,
      idempotencyKey: input.idempotencyKey,
      initiatedBy: input.actor.id,
      entries: [
        {
          accountId: input.fromAccountId,
          entryType: "DEBIT",
          amount: input.amount,
        },
        {
          accountId: input.toAccountId,
          entryType: "CREDIT",
          amount: input.amount,
        },
      ],
    });

    const responseBody = {
      transaction: posted.transaction,
      entries: posted.entries,
    };

    await client.query(
      `UPDATE idempotency_keys
       SET status = 'COMPLETED', response_status = 201, response_body = $2::jsonb
       WHERE key = $1`,
      [input.idempotencyKey, JSON.stringify(responseBody)]
    );

    return {
      statusCode: 201,
      body: responseBody,
      replayed: false,
    };
  });
}
