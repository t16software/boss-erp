/**
 * Migration 0119 — goods leave stock when they are delivered (1.7.0): a delivery challan (Delivered) takes them out
 * and books their cost on its voucher DLV-<challan no.>; a POS bill at the counter, as before. A sales invoice no
 * longer moves stock or books a cost of goods (lib/saleStock.ts).
 *
 * Invoices booked before keep the stock they took and the cost they booked. Every sale with a delivered challan is
 * re-balanced the new way: a challan made for an invoice that already took the goods out takes nothing more, and
 * challan goods no invoice costed (delivered, not invoiced yet) get their cost booked now — dated with the challan,
 * or today when that day is locked.
 */
import type pg from 'pg'
import { syncSaleGroup } from '../lib/saleStock.js'

export async function up(client: pg.PoolClient) {
  const has = async (t: string) => !!(await client.query('SELECT to_regclass($1) AS t', [`public.${t}`])).rows[0].t
  if (!(await has('delivery_vouchers')) || !(await has('stock_movements')) || !(await has('ledger_entries'))) return
  const { rows } = await client.query(
    `SELECT tenant_id, id, dv_no FROM delivery_vouchers WHERE deleted_at IS NULL AND status = 'Delivered' ORDER BY tenant_id, date, id`)
  for (const r of rows) await syncSaleGroup(client, Number(r.tenant_id), { kind: 'dc', id: Number(r.id) }, undefined, null, true)
  if (rows.length) console.log(`  ${rows.length} delivered challan(s) re-balanced: goods and their cost go with the challan`)
}

export async function down() {
  // Nothing to undo: the cost vouchers are part of the books
}
