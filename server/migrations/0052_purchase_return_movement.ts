/**
 * Migration 0052 — 'Purchase Return' stock movement type (goods sent back on a debit note).
 */
import type pg from 'pg'

const BASE = ['Purchase Receipt', 'Sales Delivery', 'Transfer In', 'Transfer Out', 'Opening Stock',
              'Adjustment In', 'Adjustment Out', 'Production In', 'Production Out']

async function setTypes(client: pg.PoolClient, types: string[]) {
  await client.query('ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_type_check')
  await client.query(`ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_type_check
                      CHECK (type IN (${types.map(t => `'${t}'`).join(', ')}))`)
}

export async function up(client: pg.PoolClient) {
  await setTypes(client, [...BASE, 'Purchase Return'])
}

export async function down(client: pg.PoolClient) {
  await client.query(`DELETE FROM stock_movements WHERE type = 'Purchase Return'`)
  await setTypes(client, BASE)
}
