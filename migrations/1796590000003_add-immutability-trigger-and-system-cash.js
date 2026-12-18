/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  // Enforce append-only immutability on ledger_entries at the database layer
  pgm.sql(`
    CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'ledger_entries rows are immutable and cannot be updated or deleted';
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER ledger_entries_immutable
    BEFORE UPDATE OR DELETE ON ledger_entries
    FOR EACH ROW
    EXECUTE FUNCTION prevent_ledger_mutation();
  `);

  // Seed the system cash account used to fund customer deposits
  pgm.sql(`
    INSERT INTO accounts (account_number, owner_name, balance, currency, status, is_system)
    VALUES ('SYS-CASH-INR', 'System Cash Account', 0, 'INR', 'ACTIVE', true)
    ON CONFLICT (account_number) DO NOTHING;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS ledger_entries_immutable ON ledger_entries;
    DROP FUNCTION IF EXISTS prevent_ledger_mutation();
    DELETE FROM accounts WHERE account_number = 'SYS-CASH-INR' AND is_system = true;
  `);
};
