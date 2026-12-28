/**
 * Migration 0118 — delivery challans and invoices of one sale, its goods out of stock once (lib/saleStock.ts).
 *
 *   delivery_vouchers.sinv_id   a challan made against an invoice (several challans can deliver one invoice);
 *                               the other way, an invoice raised from a challan, is sales_invoices.dv_id
 *                               (several invoices can bill one challan).
 *
 * Correction: "Create invoice" on a challan used to lose the link — the invoice was saved as a direct sale (its note
 * "From DC-…") and took the delivered goods out of stock a second time. Such invoices are linked to their challan
 * again (same customer, challan not cancelled), and every linked sale is re-balanced: per product, out of stock =
 * the larger of delivered and billed — the second take-out goes back into stock.
 */
import type pg from 'pg'
import { syncSaleGroup } from '../lib/saleStock.js'

export async function up(client: pg.PoolClient) {
  const has = async (t: string) => !!(await client.query('SELECT to_regclass($1) AS t', [`public.${t}`])).rows[0].t
  if (!(await has('delivery_vouchers')) || !(await has('sales_invoices'))) return
  await client.query(`
    ALTER TABLE delivery_vouchers ADD COLUMN IF NOT EXISTS sinv_id INT;
    CREATE INDEX IF NOT EXISTS delivery_vouchers_sinv ON delivery_vouchers (tenant_id, sinv_id) WHERE sinv_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS sales_invoices_dv ON sales_invoices (tenant_id, dv_id) WHERE dv_id IS NOT NULL;
  `)
  if (!(await has('stock_movements'))) return

  // Invoices made from a challan whose link was lost
  const { rows: lost } = await client.query(`
    UPDATE sales_invoices s SET dv_id = d.id
      FROM delivery_vouchers d
     WHERE s.dv_id IS NULL AND s.deleted_at IS NULL AND s.status <> 'Cancelled'
       AND d.tenant_id = s.tenant_id AND d.deleted_at IS NULL AND d.status <> 'Cancelled'
       AND d.customer_id = s.customer_id AND TRIM(s.notes) = 'From ' || d.dv_no
    RETURNING s.tenant_id, s.sinv_no, d.dv_no`)
  for (const r of lost) console.log(`  tenant ${r.tenant_id}: ${r.sinv_no} linked to ${r.dv_no} again`)

  // Every linked sale: delivered and billed goods out of stock once
  const { rows: groups } = await client.query(
    `SELECT tenant_id, id FROM sales_invoices WHERE dv_id IS NOT NULL AND deleted_at IS NULL AND status <> 'Cancelled' ORDER BY tenant_id, id`)
  for (const g of groups) await syncSaleGroup(client, Number(g.tenant_id), { kind: 'inv', id: Number(g.id) })
}

export async function down(client: pg.PoolClient) {
  const { rows } = await client.query(`SELECT to_regclass('public.delivery_vouchers') AS t`)
  if (rows[0].t) await client.query('ALTER TABLE delivery_vouchers DROP COLUMN IF EXISTS sinv_id')
}
