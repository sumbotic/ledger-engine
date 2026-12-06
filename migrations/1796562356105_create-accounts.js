/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
    pgm.createTable("accounts", {
        id:{type:"BIGSERIAL", primaryKey:true,},
        account_number:{type:"VARCHAR(20)",notNull:true, unique:true,},
        owner_name:{type:"VARCHAR(100)", notNull:true,},
        balance:{type:"BIGINT", notNull:true, default:0,},
        created_at:{type:"TIMESTAMPTZ", notNull:true, default:pgm.func("CURRENT_TIMESTAMP"),},
    });
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
    pgm.dropTable("accounts");
};
