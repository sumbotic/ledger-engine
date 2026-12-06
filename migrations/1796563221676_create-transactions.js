/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

export const up = (pgm) => {
  pgm.createTable("transactions", {
    id: {
      type: "BIGSERIAL",
      primaryKey: true,
    },

    type: {
      type: "VARCHAR(20)",
      notNull: true,
    },

    amount: {
      type: "BIGINT",
      notNull: true,
    },

    status: {
      type: "VARCHAR(20)",
      notNull: true,
      default: "COMPLETED",
    },

    description: {
      type: "TEXT",
    },

    created_at: {
      type: "TIMESTAMPTZ",
      notNull: true,
      default: pgm.func("CURRENT_TIMESTAMP"),
    },
  });
};

export const down = (pgm) => {
  pgm.dropTable("transactions");
};