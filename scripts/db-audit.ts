/**
 * Read-only database integrity audit — run before a release and any time the books look off.
 *   npx tsx scripts/db-audit.ts            all organisations
 *   npx tsx scripts/db-audit.ts <tenantId> one organisation
 *
 * Checks (per organisation): every voucher balances; trial balance; ledger lines point at real
 * accounts; booked sales / purchase invoices and credit notes have their ledger voucher (and
 * cancelled ones are reversed); Paid invoices have a receipt; product stock equals its stock
 * movements; a sale's delivery challans and invoices take its goods out once; documents link to
 * customers / vendors / invoices that exist; integration records (e-commerce, travel, WhatsApp,
 * chatbot) point at real documents. Prints problems; changes nothing.
 */
import { listTenantIds } from '../server/lib/tenant-db.js'
import { poolForTenant } from '../server/db.js'
import { saleGroupProblems } from '../server/lib/saleStock.js'

type Finding = { tenant: number; check: string; count: number; sample: string }
const findings: Finding[] = []
const IN_TYPES = ['Purchase Receipt', 'Adjustment In', 'Opening Stock', 'Transfer In', 'Sales Return', 'Production In']
const OUT_TYPES = ['Sales Delivery', 'Adjustment Out', 'Transfer Out', 'Purchase Return', 'Production Out']

async function exists(pool: ReturnType<typeof poolForTenant>, table: string) {
  const { rows } = await pool.query('SELECT to_regclass($1) AS t', [`public.${table}`])
  return !!rows[0].t
}

async function audit(t: number) {
  const pool = poolForTenant(t)
  const check = async (name: string, sql: string, params: unknown[] = [t], need: string[] = []) => {
    for (const tb of need) if (!(await exists(pool, tb))) return
    try {
      const { rows } = await pool.query(sql, params)
      if (rows.length) findings.push({ tenant: t, check: name, count: rows.length, sample: rows.slice(0, 4).map(r => Object.values(r).join(' ')).join(' | ') })
    } catch (e) { findings.push({ tenant: t, check: `${name} (query failed)`, count: 1, sample: (e as Error).message }) }
  }

  // ── Ledger ──────────────────────────────────────────────────────────────────
  await check('Voucher does not balance (debit ≠ credit)',
    `SELECT voucher_no, SUM(debit)::numeric(18,2) AS dr, SUM(credit)::numeric(18,2) AS cr FROM ledger_entries WHERE tenant_id = $1
      GROUP BY voucher_no HAVING ABS(SUM(debit) - SUM(credit)) > 0.01 ORDER BY 1 LIMIT 50`)
  await check('Trial balance out (all debits ≠ all credits)',
    `SELECT SUM(debit)::numeric(18,2) AS dr, SUM(credit)::numeric(18,2) AS cr FROM ledger_entries WHERE tenant_id = $1 HAVING ABS(SUM(debit) - SUM(credit)) > 0.01`)
  await check('Ledger line on an account that is not in the chart of accounts',
    `SELECT DISTINCT l.coa_code, l.voucher_no FROM ledger_entries l LEFT JOIN coa_accounts a ON a.tenant_id = l.tenant_id AND a.code = l.coa_code
      WHERE l.tenant_id = $1 AND a.id IS NULL LIMIT 50`)
  await check('Ledger line with negative or zero amounts on both sides',
    `SELECT voucher_no, coa_code, debit, credit FROM ledger_entries WHERE tenant_id = $1 AND (debit < 0 OR credit < 0 OR (debit = 0 AND credit = 0)) LIMIT 50`)

  // ── Sales ───────────────────────────────────────────────────────────────────
  await check('Booked sales invoice without its ledger voucher',
    `SELECT s.sinv_no, s.status, s.grand_total FROM sales_invoices s
      WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status IN ('Posted','Paid','Overdue') AND ABS(s.grand_total) > 0.005
        AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = s.tenant_id AND l.voucher_no = 'SINV-' || s.sinv_no) LIMIT 50`)
  await check('Sales invoice ledger voucher ≠ invoice total (receivable side)',
    `SELECT s.sinv_no, s.grand_total, SUM(l.debit)::numeric(18,2) AS posted FROM sales_invoices s
       JOIN ledger_entries l ON l.tenant_id = s.tenant_id AND l.voucher_no = 'SINV-' || s.sinv_no AND l.narration ILIKE 'Sales Invoice%'
      WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status IN ('Posted','Paid','Overdue')
      GROUP BY s.sinv_no, s.grand_total HAVING ABS(SUM(l.debit) - s.grand_total) > 0.05 LIMIT 50`)
  await check('Cancelled sales invoice whose ledger voucher was not reversed',
    `SELECT s.sinv_no FROM sales_invoices s WHERE s.tenant_id = $1 AND s.status = 'Cancelled'
        AND EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = s.tenant_id AND l.voucher_no = 'SINV-' || s.sinv_no)
        AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = s.tenant_id AND l.voucher_no = 'REV-SINV-' || s.sinv_no) LIMIT 50`)
  await check('Paid sales invoice without an open receipt voucher',
    `SELECT s.sinv_no FROM sales_invoices s WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status = 'Paid' AND ABS(s.grand_total) > 0.005
        AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = s.tenant_id AND (l.voucher_no = 'RCPT-' || s.sinv_no OR l.voucher_no LIKE 'RCPT-' || s.sinv_no || '-%')
                          AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.tenant_id = l.tenant_id AND r.voucher_no = 'REV-' || l.voucher_no)) LIMIT 50`)
  await check('Unpaid (Posted / Overdue) invoice that still has an open receipt',
    `SELECT s.sinv_no, s.status FROM sales_invoices s WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status IN ('Posted','Overdue')
        AND EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = s.tenant_id AND (l.voucher_no = 'RCPT-' || s.sinv_no OR l.voucher_no LIKE 'RCPT-' || s.sinv_no || '-%')
                      AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.tenant_id = l.tenant_id AND r.voucher_no = 'REV-' || l.voucher_no)) LIMIT 50`)
  await check('Sales invoice for a customer that does not exist',
    `SELECT s.sinv_no, s.customer_id FROM sales_invoices s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.tenant_id = $1 AND s.customer_id IS NOT NULL AND c.id IS NULL LIMIT 50`)
  await check('Posted invoice past its due date but not marked Overdue (informational)',
    `SELECT sinv_no, due_date FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Posted' AND due_date < CURRENT_DATE - 1 LIMIT 20`)
  await check('Credit note (Issued / Settled) without its ledger voucher',
    `SELECT c.cn_no, c.status FROM credit_notes c WHERE c.tenant_id = $1 AND c.deleted_at IS NULL AND c.status IN ('Issued','Settled')
        AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = c.tenant_id AND l.voucher_no = 'CN-' || c.cn_no) LIMIT 50`, [t], ['credit_notes'])
  await check('Credit notes exceed their invoice',
    `SELECT s.sinv_no, s.grand_total, SUM(c.amount)::numeric(18,2) AS credited FROM credit_notes c JOIN sales_invoices s ON s.id = c.sinv_id
      WHERE c.tenant_id = $1 AND c.deleted_at IS NULL AND c.status <> 'Cancelled' GROUP BY s.sinv_no, s.grand_total HAVING SUM(c.amount) > s.grand_total + 0.05 LIMIT 50`, [t], ['credit_notes'])

  // ── Purchases ───────────────────────────────────────────────────────────────
  await check('Booked purchase invoice without its ledger voucher',
    `SELECT p.pinv_no, p.status FROM purchase_invoices p WHERE p.tenant_id = $1 AND p.status IN ('Posted','Paid','Overdue')
        AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = p.tenant_id AND l.voucher_no = 'PINV-' || p.pinv_no) LIMIT 50`)
  await check('Purchase invoice for a vendor that does not exist',
    `SELECT p.pinv_no FROM purchase_invoices p LEFT JOIN vendors v ON v.id = p.vendor_id WHERE p.tenant_id = $1 AND p.vendor_id IS NOT NULL AND v.id IS NULL LIMIT 50`)

  // ── Stock ───────────────────────────────────────────────────────────────────
  await check('Product stock ≠ its stock movements',
    `SELECT p.code, p.stock_qty::numeric(14,3) AS stock, COALESCE(m.net, 0)::numeric(14,3) AS movements FROM products p
       LEFT JOIN (SELECT product_id, SUM(CASE WHEN type = ANY($2) THEN qty WHEN type = ANY($3) THEN -qty ELSE 0 END) AS net FROM stock_movements WHERE tenant_id = $1 GROUP BY product_id) m ON m.product_id = p.id
      WHERE p.tenant_id = $1 AND p.deleted_at IS NULL AND p.type <> 'Service' AND ABS(p.stock_qty - COALESCE(m.net, 0)) > 0.001 ORDER BY p.code LIMIT 50`, [t, IN_TYPES, OUT_TYPES])
  // Every stock is in a bin (migration 0121): each movement names its bin, each product (goods) its home bin
  await check('Stock movement in no bin',
    `SELECT mov_no, type, product_code FROM stock_movements WHERE tenant_id = $1 AND product_id IS NOT NULL AND bin_id IS NULL ORDER BY id LIMIT 50`, [t], ['warehouse_bins'])
  await check('Product (goods) with no home bin',
    `SELECT code FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND COALESCE(type, '') <> 'Service' AND bin_id IS NULL ORDER BY code LIMIT 50`, [t], ['warehouse_bins'])
  await check('Stock movement of an unknown type',
    `SELECT DISTINCT type FROM stock_movements WHERE tenant_id = $1 AND NOT (type = ANY($2) OR type = ANY($3))`, [t, IN_TYPES, OUT_TYPES])
  await check('Booked POS bill with stocked items but no stock movement (goods leave at the counter)',
    `SELECT s.sinv_no FROM sales_invoices s WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status IN ('Posted','Paid','Overdue') AND s.pos_order_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(s.items) it JOIN products p ON p.tenant_id = s.tenant_id AND (p.id = NULLIF(it->>'productId','')::int OR LOWER(p.name) = LOWER(it->>'productName')) AND p.type <> 'Service')
        AND NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.tenant_id = s.tenant_id AND m.reference_no = s.sinv_no) LIMIT 50`)
  // Delivery challans: their goods out of stock once with their invoices, and their cost booked (lib/saleStock.ts)
  try {
    const problems = await saleGroupProblems(pool, t)
    if (problems.length) findings.push({ tenant: t, check: 'Delivered challan whose goods or cost don\'t match (delivered, less what invoices of before 1.7.0 took)', count: problems.length, sample: problems.slice(0, 4).join(' | ') })
  } catch (e) { findings.push({ tenant: t, check: 'Sale stock of challans + invoices (query failed)', count: 1, sample: (e as Error).message }) }

  // ── Extensions ──────────────────────────────────────────────────────────────
  await check('Online order points at an invoice that does not exist',
    `SELECT o.order_no, o.invoice_no FROM ecom_orders o LEFT JOIN sales_invoices s ON s.id = o.invoice_id WHERE o.tenant_id = $1 AND o.invoice_id IS NOT NULL AND s.id IS NULL LIMIT 50`, [t], ['ecom_orders'])
  await check('Online order marked Invoiced but the invoice is cancelled',
    `SELECT o.order_no, s.sinv_no FROM ecom_orders o JOIN sales_invoices s ON s.id = o.invoice_id WHERE o.tenant_id = $1 AND o.status = 'Invoiced' AND s.status = 'Cancelled' LIMIT 50`, [t], ['ecom_orders'])
  await check('Product link to a deleted product',
    `SELECT k.external_sku FROM ecom_product_links k JOIN products p ON p.id = k.product_id WHERE k.tenant_id = $1 AND p.deleted_at IS NOT NULL LIMIT 50`, [t], ['ecom_product_links'])
  await check('Cab booking points at an invoice that does not exist',
    `SELECT b.booking_no, b.invoice_no FROM travel_bookings b LEFT JOIN sales_invoices s ON s.id = b.invoice_id WHERE b.tenant_id = $1 AND b.invoice_id IS NOT NULL AND s.id IS NULL LIMIT 50`, [t], ['travel_bookings'])
  await check('Completed cab booking without a final fare',
    `SELECT booking_no FROM travel_bookings WHERE tenant_id = $1 AND status = 'Completed' AND final_total IS NULL LIMIT 50`, [t], ['travel_bookings'])
  await check('Booking assigned to a vehicle that does not exist',
    `SELECT b.booking_no FROM travel_bookings b LEFT JOIN fleet_vehicles v ON v.id = b.vehicle_id WHERE b.tenant_id = $1 AND b.vehicle_id IS NOT NULL AND v.id IS NULL LIMIT 50`, [t], ['travel_bookings', 'fleet_vehicles'])
  await check('Vehicle shown "On Trip" with no running trip',
    `SELECT v.reg_no FROM fleet_vehicles v WHERE v.tenant_id = $1 AND v.status = 'On Trip' AND NOT EXISTS (SELECT 1 FROM fleet_trips t WHERE t.vehicle_id = v.id AND t.status = 'Started') LIMIT 50`, [t], ['fleet_vehicles'])
  await check('Two running trips on the same vehicle',
    `SELECT v.reg_no, COUNT(*) FROM fleet_trips t JOIN fleet_vehicles v ON v.id = t.vehicle_id WHERE t.tenant_id = $1 AND t.status = 'Started' GROUP BY v.reg_no HAVING COUNT(*) > 1`, [t], ['fleet_trips'])
  await check('Bus seat booked twice on one departure',
    `SELECT bus_trip_id, seat_no, COUNT(*) FROM travel_seat_bookings WHERE tenant_id = $1 AND status = 'Booked' GROUP BY 1, 2 HAVING COUNT(*) > 1`, [t], ['travel_seat_bookings'])
  await check('Coupon used more times than allowed',
    `SELECT code, used_count, max_uses FROM travel_coupons WHERE tenant_id = $1 AND max_uses > 0 AND used_count > max_uses`, [t], ['travel_coupons'])
  await check('WhatsApp campaign counts do not add up',
    `SELECT name, total, sent, failed FROM wa_campaigns WHERE tenant_id = $1 AND status = 'Sent' AND sent + failed < total`, [t], ['wa_campaigns'])
  await check('Chat conversation linked to a lead that does not exist',
    `SELECT c.id, c.lead_id FROM ai_conversations c LEFT JOIN crm_leads l ON l.id = c.lead_id WHERE c.tenant_id = $1 AND c.lead_id IS NOT NULL AND l.id IS NULL LIMIT 50`, [t], ['ai_conversations', 'crm_leads'])
}

const only = Number(process.argv[2]) || null
const ids = only ? [only] : await listTenantIds()
for (const t of ids) await audit(t)
if (!findings.length) console.log(`✓ No problems found in ${ids.length} organisation(s).`)
for (const f of findings) console.log(`✗ [tenant ${f.tenant}] ${f.check} — ${f.count}${f.count >= 50 ? '+' : ''}\n    ${f.sample}`)
process.exit(findings.some(f => !f.check.includes('informational')) ? 1 : 0)
