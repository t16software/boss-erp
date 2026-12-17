/**
 * Migration 0092 — POS checkout reference (pos_orders.client_ref): the register sends one reference
 * per cart, so a sale sent twice (the reply lost on a weak connection and the cashier charging again)
 * is booked once — the second request gets the first sale back.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query('ALTER TABLE pos_orders ADD COLUMN IF NOT EXISTS client_ref VARCHAR(64)')
  await client.query('CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_orders_client_ref ON pos_orders(tenant_id, client_ref) WHERE client_ref IS NOT NULL')
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP INDEX IF EXISTS uq_pos_orders_client_ref')
  await client.query('ALTER TABLE pos_orders DROP COLUMN IF EXISTS client_ref')
}
