/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.createTable("idempotency_keys", {
    key: { type: "VARCHAR(255)", primaryKey: true },
    request_hash: { type: "VARCHAR(64)", notNull: true },
    status: { type: "VARCHAR(20)", notNull: true, default: "PROCESSING" },
    response_status: { type: "INTEGER" },
    response_body: { type: "JSONB" },
    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("CURRENT_TIMESTAMP"),
    },
  });

  pgm.addConstraint("idempotency_keys", "idempotency_keys_status_check", {
    check: "status IN ('PROCESSING', 'COMPLETED')",
  });

  pgm.addColumns("transactions", {
    idempotency_key: {
      type: "VARCHAR(255)",
      unique: true,
    },
    failure_reason: {
      type: "TEXT",
    },
    initiated_by: {
      type: "BIGINT",
      references: "users",
      onDelete: "SET NULL",
    },
  });

  pgm.addConstraint("transactions", "transactions_type_check", {
    check: "type IN ('DEPOSIT', 'TRANSFER', 'REVERSAL')",
  });

  pgm.addConstraint("transactions", "transactions_status_check", {
    check: "status IN ('COMPLETED', 'FAILED')",
  });

  pgm.createIndex("ledger_entries", ["account_id", "created_at", "id"], {
    name: "idx_ledger_entries_account_created",
  });

  pgm.createIndex("ledger_entries", "transaction_id", {
    name: "idx_ledger_entries_transaction_id",
  });

  pgm.createIndex("transactions", "created_at", {
    name: "idx_transactions_created_at",
  });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.dropIndex("transactions", "created_at", {
    name: "idx_transactions_created_at",
    ifExists: true,
  });
  pgm.dropIndex("ledger_entries", "transaction_id", {
    name: "idx_ledger_entries_transaction_id",
    ifExists: true,
  });
  pgm.dropIndex("ledger_entries", ["account_id", "created_at", "id"], {
    name: "idx_ledger_entries_account_created",
    ifExists: true,
  });
  pgm.dropConstraint("transactions", "transactions_status_check", {
    ifExists: true,
  });
  pgm.dropConstraint("transactions", "transactions_type_check", {
    ifExists: true,
  });
  pgm.dropColumns("transactions", [
    "idempotency_key",
    "failure_reason",
    "initiated_by",
  ]);
  pgm.dropTable("idempotency_keys");
};
