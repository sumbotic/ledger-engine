/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

export const up = (pgm) => {
    pgm.addConstraint("accounts", "accounts_balance_check", {
        check:"balance>=0",
    });
    pgm.addConstraint("transactions", "transactions_amount_check", {
        check:"amount>0",
    });
    pgm.addConstraint("ledger_entries", "ledger_entries_amount_check", {
    check: "amount > 0",
    });

    pgm.addConstraint("ledger_entries", "ledger_entries_type_check", {
    check: "entry_type IN ('DEBIT', 'CREDIT')",
    });
};

export const down = (pgm) => {
    pgm.dropConstraint("ledger_entries", "ledger_entries_type_check");
    pgm.dropConstraint("ledger_entries", "ledger_entries_amount_check");
    pgm.dropConstraint("transactions", "transactions_amount_check");
    pgm.dropConstraint("accounts", "accounts_balance_check");
};
