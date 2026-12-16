/**
 * Migration 0085 — each POS bill remembers the cash session (register shift) it was rung up in,
 * so the closing summary lists exactly that shift's bills. Older bills have no session; they are
 * matched by cashier and time.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS session_id INT;
    CREATE INDEX IF NOT EXISTS idx_pos_orders_session ON pos_orders (tenant_id, session_id);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP INDEX IF EXISTS idx_pos_orders_session;
    ALTER TABLE pos_orders DROP COLUMN IF EXISTS session_id;
  `)
}
