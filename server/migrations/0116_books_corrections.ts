/**
 * Migration 0116 — two corrections to the books, for data booked before the fixes (lib/sales-effects.ts):
 *
 *   1. Opening stock in the books. Products added with stock (and "Opening Stock" movements) were in the store but
 *      never in the accounts — Stock in Hand went below zero as that stock sold. Each such movement now gets its
 *      voucher OPS-<movement no>: DR Stock in Hand, CR Opening Balance Equity, at quantity × cost, on its date.
 *      Skipped for an organisation whose Stock in Hand already has an opening balance typed in (that would count
 *      the stock twice).
 *   2. POS card / UPI money in the bank. Every POS receipt went to Cash in Hand, whatever the bill was paid with.
 *      A receipt that took card / UPI money is reversed (REV-…) and booked again (RCPT-…-2): cash to the cash
 *      account, card / UPI to the bank — so the history stays visible. Same date as the original.
 * Nothing is changed or deleted, only added; vouchers in a locked period (Settings → posting lock date) are left alone.
 */
import type pg from 'pg'
import { accountFor, receiptAccount } from '../lib/sales-effects.js'

const r2 = (n: number) => Math.round(n * 100) / 100
const ymd = (d: unknown) => d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10)
const nextDay = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10) }

export async function up(client: pg.PoolClient) {
  const has = async (t: string) => !!(await client.query('SELECT to_regclass($1) AS t', [`public.${t}`])).rows[0].t
  if (!(await has('ledger_entries')) || !(await has('coa_accounts'))) return
  const line = (t: number, v: string, date: string, code: string, dr: number, cr: number, branch: string, narration: string) => client.query(
    `INSERT INTO ledger_entries (tenant_id, voucher_no, date, coa_code, debit, credit, branch_code, narration) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [t, v, date, code, r2(dr), r2(cr), branch ?? '', narration])
  const lockOf = async (t: number) => {
    const { rows } = await client.query('SELECT posting_lock_date FROM system_config WHERE tenant_id = $1', [t])
    return rows[0]?.posting_lock_date ? ymd(rows[0].posting_lock_date) : ''
  }

  // ── 1 · Opening stock ──
  if (await has('stock_movements')) {
    const { rows: tenants } = await client.query(`SELECT DISTINCT tenant_id FROM stock_movements WHERE type = 'Opening Stock'`)
    for (const { tenant_id: t } of tenants) {
      const { rows: moves } = await client.query(
        `SELECT m.mov_no, m.date, COALESCE(m.branch_code, '') AS branch_code, m.product_code, m.product_name, m.qty::float AS qty,
                COALESCE(NULLIF(m.unit_cost, 0), p.purchase_price, 0)::float AS cost
           FROM stock_movements m LEFT JOIN products p ON p.id = m.product_id
          WHERE m.tenant_id = $1 AND m.type = 'Opening Stock'
            AND NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = m.tenant_id AND l.voucher_no = LEFT('OPS-' || m.mov_no, 40))`, [t])
      if (!moves.length) continue
      const inv = await accountFor(client, t, 'inventory')
      const { rows: [acct] } = await client.query('SELECT COALESCE(opening_balance, 0)::float AS ob FROM coa_accounts WHERE tenant_id = $1 AND code = $2', [t, inv])
      if (Math.abs(acct?.ob ?? 0) > 0.005) { console.log(`  tenant ${t}: Stock in Hand has an opening balance — opening stock movements not posted again`); continue }
      let eq = ''   // found / created only when there is something to post
      const lock = await lockOf(t)
      let n = 0, total = 0
      for (const m of moves) {
        const value = r2(m.qty * m.cost)
        if (value <= 0.005) continue
        eq ||= await accountFor(client, t, 'openingEquity')
        let date = ymd(m.date)
        if (lock && date <= lock) date = nextDay(lock)
        const v = `OPS-${m.mov_no}`.slice(0, 40), label = `Opening stock — ${m.product_code} ${m.product_name}`.slice(0, 200)
        await line(t, v, date, inv, value, 0, m.branch_code, label)
        await line(t, v, date, eq, 0, value, m.branch_code, label)
        n++; total += value
      }
      if (n) console.log(`  tenant ${t}: opening stock in the books — ${n} movement(s), ₹${r2(total).toFixed(2)}`)
    }
  }

  // ── 2 · POS receipts: card / UPI to the bank ──
  if (await has('pos_orders') && await has('sales_invoices')) {
    const { rows: bills } = await client.query(
      `SELECT o.tenant_id, o.payment_method, o.split_payment, o.grand_total::float AS g, s.sinv_no
         FROM pos_orders o JOIN sales_invoices s ON s.pos_order_id = o.id AND s.tenant_id = o.tenant_id
        WHERE o.status = 'Paid' AND s.status = 'Paid' AND (o.payment_method <> 'Cash' OR o.split_payment IS NOT NULL)
        ORDER BY o.tenant_id, o.id`)
    const fixed = new Map<number, number>()
    for (const b of bills) {
      const t = Number(b.tenant_id)
      const prefix = `RCPT-${b.sinv_no}`
      const { rows: series } = await client.query(
        `SELECT DISTINCT voucher_no FROM ledger_entries WHERE tenant_id = $1 AND (voucher_no = $2 OR voucher_no LIKE $2 || '-%')`, [t, prefix])
      const openNos = []
      for (const { voucher_no } of series) {
        const { rowCount } = await client.query('SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [t, `REV-${voucher_no}`])
        if (!rowCount) openNos.push(voucher_no as string)
      }
      if (openNos.length !== 1) continue
      const rcpt = openNos[0]
      const { rows: lines } = await client.query('SELECT coa_code, debit::float AS dr, credit::float AS cr, date, branch_code FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2', [t, rcpt])
      const date = ymd(lines[0].date), branch = String(lines[0].branch_code ?? '')
      const lock = await lockOf(t)
      if (lock && date <= lock) continue
      // What the bill was paid with: the split part off the main method (as server/lib/posSession.ts reads it)
      const m = /^\s*([A-Za-z ]+?)\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/.exec(String(b.split_payment ?? ''))
      const split = m ? Math.min(b.g, r2(Number(m[2].replace(/,/g, '')))) : 0
      const all: [string, number][] = [[String(b.payment_method), r2(b.g - split)]]
      if (m && split) all.push([m[1], split])
      const parts = all.filter(([, v]) => v > 0)
      const received = r2(lines.reduce((s, l) => s + l.dr, 0))
      const want = new Map<string, number>()
      let left = received
      for (const [i, [method, v]] of parts.entries()) {
        const share = i === parts.length - 1 ? r2(left) : r2(received * v / b.g)
        left = r2(left - share)
        const code = await receiptAccount(client, t, method)
        want.set(code, r2((want.get(code) ?? 0) + share))
      }
      const have = new Map<string, number>()
      for (const l of lines) if (l.dr > 0) have.set(l.coa_code, r2((have.get(l.coa_code) ?? 0) + l.dr))
      if ([...want].every(([c, v]) => Math.abs((have.get(c) ?? 0) - v) < 0.01) && have.size === want.size) continue
      // Reverse the receipt as booked, then book it again on the right accounts
      for (const l of lines) await line(t, `REV-${rcpt}`, date, l.coa_code, l.cr, l.dr, branch, `Reversal of ${rcpt} — card / UPI money belongs in the bank`)
      const next = `${prefix}-${series.length + 1}`
      const narration = `Payment received — ${b.sinv_no} (rebooked: cash to cash, card / UPI to the bank)`
      for (const [code, v] of want) await line(t, next, date, code, v, 0, branch, narration)
      for (const l of lines) if (l.cr > 0) await line(t, next, date, l.coa_code, 0, l.cr, branch, narration)
      fixed.set(t, (fixed.get(t) ?? 0) + 1)
    }
    for (const [t, n] of fixed) console.log(`  tenant ${t}: ${n} POS receipt(s) rebooked — card / UPI to the bank`)
  }
}

export async function down() {
  // Corrections to the books stay: they are ordinary vouchers, reversible from the Accounts screens if ever needed
}
