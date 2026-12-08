/**
 * Migration 0042 — POS: add counters JSONB to pos_config; add counter fields + updated_by to pos_cash_sessions
 */
export async function up(pool: import('pg').Pool): Promise<void> {
  await pool.query(`
    ALTER TABLE pos_config
      ADD COLUMN IF NOT EXISTS counters JSONB NOT NULL DEFAULT '[]';

    ALTER TABLE pos_cash_sessions
      ADD COLUMN IF NOT EXISTS counter_id   INT,
      ADD COLUMN IF NOT EXISTS counter_name VARCHAR(80);
  `)
}

export async function down(pool: import('pg').Pool): Promise<void> {
  await pool.query(`
    ALTER TABLE pos_config DROP COLUMN IF EXISTS counters;
    ALTER TABLE pos_cash_sessions
      DROP COLUMN IF EXISTS counter_id,
      DROP COLUMN IF EXISTS counter_name;
  `)
}
