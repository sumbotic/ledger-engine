/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */

export const shorthands = undefined;

export const up = (pgm) => {
  pgm.createTable("ledger_entries", {
    id: {
      type: "BIGSERIAL",
      primaryKey: true,
    },

    transaction_id: {
      type: "BIGINT",
      notNull: true,
      references: "transactions",
      onDelete: "RESTRICT",
    },

    account_id: {
      type: "BIGINT",
      notNull: true,
      references: "accounts",
      onDelete: "RESTRICT",
    },

    entry_type: {
      type: "VARCHAR(10)",
      notNull: true,
    },

    amount: {
      type: "BIGINT",
      notNull: true,
    },

    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("CURRENT_TIMESTAMP"),
    },
  });
};

export const down = (pgm) => {
  pgm.dropTable("ledger_entries");
};

