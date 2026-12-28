/**
 * Migration 0120 — a delivery challan's goods leave stock when it goes out of the store (In Transit), not only when it
 * is Delivered (lib/saleStock.ts). Challans in transit take their goods out of stock now and book their cost
 * (DLV-<challan no.>) — dated with the challan, or today when that day is locked.
 */
import type pg from 'pg'
import { syncSaleGroup } from '../lib/saleStock.js'

export async function up(client: pg.PoolClient) {
  const has = async (t: string) => !!(await client.query('SELECT to_regclass($1) AS t', [`public.${t}`])).rows[0].t
  if (!(await has('delivery_vouchers')) || !(await has('stock_movements')) || !(await has('ledger_entries'))) return
  const { rows } = await client.query(
    `SELECT tenant_id, id FROM delivery_vouchers WHERE deleted_at IS NULL AND status = 'In Transit' ORDER BY tenant_id, date, id`)
  for (const r of rows) {
    const dc = { kind: 'dc' as const, id: Number(r.id) }
    await syncSaleGroup(client, Number(r.tenant_id), dc, dc, null, true)
  }
  if (rows.length) console.log(`  ${rows.length} challan(s) in transit: their goods are out of stock now`)
}

export async function down() {
  // Nothing to undo: the stock movements and cost vouchers are part of the books
}
