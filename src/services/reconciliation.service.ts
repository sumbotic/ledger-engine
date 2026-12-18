import { pool } from "../db/pool";

export interface AccountDiscrepancy {
  accountId: number;
  accountNumber: string;
  storedBalance: number;
  computedBalance: number;
  drift: number;
}

export interface ReconciliationReport {
  balanced: boolean;
  checkedAt: string;
  totalDebits: number;
  totalCredits: number;
  ledgerDifference: number;
  totalAccountsChecked: number;
  discrepancies: AccountDiscrepancy[];
}

/**
 * Verifies global double-entry balance (SUM(DEBIT) == SUM(CREDIT)) and checks
 * that every account's stored balance equals the signed sum of its ledger_entries.
 */
export async function runReconciliation(): Promise<ReconciliationReport> {
  const globalRes = await pool.query<{
    total_debits: string;
    total_credits: string;
  }>(
    `SELECT
       COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE 0 END), 0)::text AS total_debits,
       COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END), 0)::text AS total_credits
     FROM ledger_entries`
  );

  const totalDebits = Number(globalRes.rows[0]?.total_debits || "0");
  const totalCredits = Number(globalRes.rows[0]?.total_credits || "0");
  const ledgerDifference = totalDebits - totalCredits;

  const accountRes = await pool.query<{
    id: string;
    account_number: string;
    stored_balance: string;
    computed_balance: string;
  }>(
    `SELECT
       a.id,
       a.account_number,
       a.balance::text AS stored_balance,
       COALESCE(
         SUM(
           CASE
             WHEN le.entry_type = 'CREDIT' THEN le.amount
             WHEN le.entry_type = 'DEBIT' THEN -le.amount
             ELSE 0
           END
         ),
         0
       )::text AS computed_balance
     FROM accounts a
     LEFT JOIN ledger_entries le ON le.account_id = a.id
     GROUP BY a.id, a.account_number, a.balance
     ORDER BY a.id ASC`
  );

  const discrepancies: AccountDiscrepancy[] = [];
  for (const row of accountRes.rows) {
    const storedBalance = Number(row.stored_balance);
    const computedBalance = Number(row.computed_balance);
    if (storedBalance !== computedBalance) {
      discrepancies.push({
        accountId: Number(row.id),
        accountNumber: row.account_number,
        storedBalance,
        computedBalance,
        drift: storedBalance - computedBalance,
      });
    }
  }

  return {
    balanced: ledgerDifference === 0 && discrepancies.length === 0,
    checkedAt: new Date().toISOString(),
    totalDebits,
    totalCredits,
    ledgerDifference,
    totalAccountsChecked: accountRes.rows.length,
    discrepancies,
  };
}
