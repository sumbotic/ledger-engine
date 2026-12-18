/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.createTable("users", {
    id: { type: "BIGSERIAL", primaryKey: true },
    email: { type: "VARCHAR(255)", notNull: true, unique: true },
    password_hash: { type: "VARCHAR(255)", notNull: true },
    role: { type: "VARCHAR(20)", notNull: true, default: "CUSTOMER" },
    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("CURRENT_TIMESTAMP"),
    },
  });

  pgm.addConstraint("users", "users_role_check", {
    check: "role IN ('CUSTOMER', 'ADMIN')",
  });

  pgm.addColumns("accounts", {
    user_id: {
      type: "BIGINT",
      references: "users",
      onDelete: "RESTRICT",
    },
    currency: {
      type: "VARCHAR(3)",
      notNull: true,
      default: "INR",
    },
    status: {
      type: "VARCHAR(20)",
      notNull: true,
      default: "ACTIVE",
    },
    is_system: {
      type: "BOOLEAN",
      notNull: true,
      default: false,
    },
  });

  pgm.addConstraint("accounts", "accounts_status_check", {
    check: "status IN ('ACTIVE', 'FROZEN', 'CLOSED')",
  });

  // Replace the global balance >= 0 constraint so the system cash account can fund deposits
  pgm.dropConstraint("accounts", "accounts_balance_check", { ifExists: true });
  pgm.addConstraint("accounts", "accounts_balance_check", {
    check: "is_system = true OR balance >= 0",
  });

  pgm.createIndex("accounts", "user_id", { name: "idx_accounts_user_id" });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.dropIndex("accounts", "user_id", {
    name: "idx_accounts_user_id",
    ifExists: true,
  });
  pgm.dropConstraint("accounts", "accounts_balance_check", { ifExists: true });
  pgm.addConstraint("accounts", "accounts_balance_check", {
    check: "balance >= 0",
  });
  pgm.dropConstraint("accounts", "accounts_status_check", { ifExists: true });
  pgm.dropColumns("accounts", ["user_id", "currency", "status", "is_system"]);
  pgm.dropTable("users");
};
