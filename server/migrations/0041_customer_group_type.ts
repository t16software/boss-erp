/**
 * Migration 0041 — Customer Groups: add group_type + min_purchase_value columns
 */
export async function up(pool: import('pg').Pool): Promise<void> {
  await pool.query(`
    ALTER TABLE customer_groups
      ADD COLUMN IF NOT EXISTS group_type       VARCHAR(20)    NOT NULL DEFAULT 'normal',
      ADD COLUMN IF NOT EXISTS min_purchase_value NUMERIC(18,2) NOT NULL DEFAULT 0;
  `)
}

export async function down(pool: import('pg').Pool): Promise<void> {
  await pool.query(`
    ALTER TABLE customer_groups
      DROP COLUMN IF EXISTS group_type,
      DROP COLUMN IF EXISTS min_purchase_value;
  `)
}
