/**
 * Books audit — the accounts checked against every module that posts to them. Read-only.
 *   npx tsx scripts/books-audit.ts            all organisations
 *   npx tsx scripts/books-audit.ts <tenantId> one organisation
 *
 *   A · Ledger        every voucher balances; trial balance; accounts exist; reversals mirror what they reverse;
 *                     opening balances balance; control accounts on the right side
 *   B · Documents     each booked document has its voucher with the right amounts, on the right accounts —
 *                     sales invoices (incl. POS), receipts, credit notes and refunds, purchase invoices, vendor
 *                     payments, debit notes, payroll runs and salary payments, work orders, stock adjustments,
 *                     expense / accounting vouchers, asset purchase, depreciation and disposal — and documents
 *                     that are not booked have none; no voucher without its document
 *   C · Balances      each control account equals what the documents say: receivables, payables, output and
 *                     input GST, revenue, stock, work in progress, salary and statutory payables, fixed assets,
 *                     accumulated depreciation; money recorded in a module that never reaches the books
 *   D · Statements    profit and loss, balance sheet equation
 * Prints every check with ✓ / ✗ (error) / ! (warning) / i (information). Exit code 1 when an error is found.
 */
import { listTenantIds } from '../server/lib/tenant-db.js'
import { poolForTenant } from '../server/db.js'
import { existingAccountFor, findAccount, type AccountRole } from '../server/lib/sales-effects.js'

type Level = 'ok' | 'error' | 'warn' | 'info'
type Result = { area: string; check: string; level: Level; detail?: string }
const r2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100
const inr = (n: number) => `₹${r2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const near = (a: number, b: number, tol = 0.05) => Math.abs(r2(a) - r2(b)) <= tol
const BOOKED_SALES = ['Posted', 'Paid', 'Overdue']
const BOOKED_PURCH = ['Posted', 'Paid', 'Overdue']

async function audit(t: number): Promise<Result[]> {
  const pool = poolForTenant(t)
  const out: Result[] = []
  const add = (area: string, check: string, problems: string[], level: Exclude<Level, 'ok'> = 'error') =>
    out.push(problems.length ? { area, check, level, detail: `${problems.length} — ${problems.slice(0, 6).join(' | ')}${problems.length > 6 ? ' …' : ''}` } : { area, check, level: 'ok' })
  const info = (area: string, check: string, detail: string) => out.push({ area, check, level: 'info', detail })
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = [t]) => (await pool.query(sql, params)).rows as T[]
  const has = async (table: string) => !!(await q<{ t: string | null }>('SELECT to_regclass($1) AS t', [`public.${table}`]))[0].t

  // ── The ledger, in memory: voucher → account → { dr, cr } ─────────────────────
  const entries = await q<{ voucher_no: string; coa_code: string; debit: string; credit: string; date: string }>(
    `SELECT voucher_no, coa_code, debit, credit, date::text FROM ledger_entries WHERE tenant_id = $1 ORDER BY id`)
  type V = { dr: number; cr: number; date: string; acc: Map<string, { dr: number; cr: number }> }
  const V = new Map<string, V>()
  for (const e of entries) {
    const v = V.get(e.voucher_no) ?? { dr: 0, cr: 0, date: e.date, acc: new Map() }
    const a = v.acc.get(e.coa_code) ?? { dr: 0, cr: 0 }
    a.dr += Number(e.debit); a.cr += Number(e.credit); v.dr += Number(e.debit); v.cr += Number(e.credit)
    v.acc.set(e.coa_code, a); V.set(e.voucher_no, v)
  }
  const open = (no: string) => V.has(no) && !V.has(`REV-${no}`)
  /** Net debit (dr − cr) of the voucher on these accounts */
  const net = (no: string, codes: (string | null)[]) => {
    const v = V.get(no); if (!v) return 0
    return r2(codes.filter(Boolean).reduce((s, c) => s + ((v.acc.get(c!)?.dr ?? 0) - (v.acc.get(c!)?.cr ?? 0)), 0))
  }
  /** The open voucher of a series: RCPT-X, RCPT-X-2 … */
  const openOf = (prefix: string) => [...V.keys()].filter(k => (k === prefix || k.startsWith(`${prefix}-`)) && !k.startsWith('REV-') && open(k) && /^(-\d+)?$/.test(k.slice(prefix.length)))

  const accounts = await q<{ code: string; name: string; type: string; opening_balance: string; active: boolean }>(
    'SELECT code, name, type, opening_balance, active FROM coa_accounts WHERE tenant_id = $1')
  const acctType = new Map(accounts.map(a => [a.code, a.type]))
  const acctName = new Map(accounts.map(a => [a.code, a.name]))
  /** Balance on the account's normal side: opening + postings */
  const balance = (code: string | null) => {
    if (!code) return 0
    const a = accounts.find(x => x.code === code)
    let dr = 0, cr = 0
    for (const v of V.values()) { const x = v.acc.get(code); if (x) { dr += x.dr; cr += x.cr } }
    const debitSide = ['Asset', 'Expense'].includes(a?.type ?? '')
    return r2(Number(a?.opening_balance ?? 0) + (debitSide ? dr - cr : cr - dr))
  }
  const role = async (r: AccountRole) => existingAccountFor(pool, t, r)
  const A = {
    ar: await role('receivable'), revenue: await role('revenue'), cogs: await role('cogs'), inventory: await role('inventory'),
    ap: await role('payable'), cash: await role('cash'), wip: await role('wip'), fixed: await role('fixedAssets'), accumDep: await role('accumDep'),
    salary: await role('salaryExpense'), employer: await role('employerContrib'), salaryPayable: await role('salaryPayable'),
    pf: await role('pfPayable'), esi: await role('esiPayable'), pt: await role('ptPayable'), tds: await role('tdsPayable'),
    advance: await role('employeeAdvance'), otherDed: await role('payrollDeductions'), absorbed: await role('productionAbsorbed'),
    outC: await findAccount(pool as never, t, 'Liability', '%output%cgst%'), outS: await findAccount(pool as never, t, 'Liability', '%output%sgst%'),
    outI: await findAccount(pool as never, t, 'Liability', '%output%igst%'), outAny: await role('tax'),
    inC: await findAccount(pool as never, t, 'Asset', '%input%cgst%'), inS: await findAccount(pool as never, t, 'Asset', '%input%sgst%'),
    inI: await findAccount(pool as never, t, 'Asset', '%input%igst%'), inAny: await role('inputTax'),
  }
  const OUT_GST = [...new Set([A.outC, A.outS, A.outI, A.outAny].filter(Boolean) as string[])]
  const IN_GST = [...new Set([A.inC, A.inS, A.inI, A.inAny].filter(Boolean) as string[])]

  // ═══ A · Ledger ═══
  add('A Ledger', 'Every voucher balances (debits = credits)',
    [...V].filter(([, v]) => !near(v.dr, v.cr, 0.01)).map(([k, v]) => `${k} DR ${inr(v.dr)} CR ${inr(v.cr)}`))
  const tdr = [...V.values()].reduce((s, v) => s + v.dr, 0), tcr = [...V.values()].reduce((s, v) => s + v.cr, 0)
  add('A Ledger', 'Trial balance: all debits = all credits', near(tdr, tcr, 0.01) ? [] : [`DR ${inr(tdr)} CR ${inr(tcr)}`])
  add('A Ledger', 'Every line is on an account in the chart of accounts',
    [...new Set(entries.filter(e => !acctType.has(e.coa_code)).map(e => `${e.coa_code} (${e.voucher_no})`))])
  add('A Ledger', 'No line with a negative amount, or nothing on either side',
    entries.filter(e => Number(e.debit) < 0 || Number(e.credit) < 0 || (Number(e.debit) === 0 && Number(e.credit) === 0)).map(e => `${e.voucher_no} ${e.coa_code}`))
  add('A Ledger', 'Every reversal (REV-…) mirrors the voucher it reverses',
    [...V.keys()].filter(k => k.startsWith('REV-')).flatMap(k => {
      const orig = V.get(k.slice(4)); if (!orig) return [`${k}: nothing to reverse`]
      const rev = V.get(k)!
      return [...new Set([...orig.acc.keys(), ...rev.acc.keys()])]
        .filter(c => !near(orig.acc.get(c)?.dr ?? 0, rev.acc.get(c)?.cr ?? 0, 0.01) || !near(orig.acc.get(c)?.cr ?? 0, rev.acc.get(c)?.dr ?? 0, 0.01))
        .map(c => `${k} on ${c}`)
    }))
  const today = new Date().toISOString().slice(0, 10)
  add('A Ledger', 'No entry dated in the future', [...V].filter(([, v]) => v.date > today).map(([k, v]) => `${k} ${v.date}`), 'warn')
  const openDr = accounts.filter(a => ['Asset', 'Expense'].includes(a.type)).reduce((s, a) => s + Number(a.opening_balance), 0)
  const openCr = accounts.filter(a => !['Asset', 'Expense'].includes(a.type)).reduce((s, a) => s + Number(a.opening_balance), 0)
  add('A Ledger', 'Opening balances balance (debit-side = credit-side)', near(openDr, openCr, 0.01) ? [] : [`debit-side ${inr(openDr)}, credit-side ${inr(openCr)}`])
  add('A Ledger', 'Cash, bank, stock and fixed-asset accounts are not negative',
    accounts.filter(a => a.type === 'Asset' && [A.cash, A.inventory, A.fixed, A.wip].includes(a.code) || (a.type === 'Asset' && /cash|bank/i.test(a.name)))
      .map(a => [a, balance(a.code)] as const).filter(([, b]) => b < -0.01).map(([a, b]) => `${a.code} ${a.name} ${inr(b)}`), 'warn')
  add('A Ledger', 'No posting on an inactive account',
    [...new Set(entries.filter(e => accounts.find(a => a.code === e.coa_code)?.active === false).map(e => `${e.coa_code} ${acctName.get(e.coa_code)}`))], 'warn')

  // ═══ B · Documents ↔ vouchers ═══
  // Sales invoices (POS bills too)
  const sinv = await q<{ id: number; sinv_no: string; status: string; grand_total: string; total_tax: string; gst_type: string | null; deleted: boolean; pos_order_id: number | null }>(
    `SELECT id, sinv_no, status, grand_total, total_tax, gst_type, deleted_at IS NOT NULL AS deleted, pos_order_id FROM sales_invoices WHERE tenant_id = $1`)
  const booked = sinv.filter(s => !s.deleted && BOOKED_SALES.includes(s.status))
  const notBooked = sinv.filter(s => s.deleted || !BOOKED_SALES.includes(s.status))
  add('B Sales', 'Every booked sales invoice has its voucher, not reversed', booked.filter(s => Number(s.grand_total) > 0.005 && !open(`SINV-${s.sinv_no}`)).map(s => `${s.sinv_no} (${s.status})`))
  add('B Sales', 'Draft, cancelled and deleted invoices have no voucher left in the books', notBooked.filter(s => open(`SINV-${s.sinv_no}`)).map(s => `${s.sinv_no} (${s.status}${s.deleted ? ', deleted' : ''})`))
  add('B Sales', 'Invoice voucher: receivable = invoice total', booked.filter(s => open(`SINV-${s.sinv_no}`) && !near(net(`SINV-${s.sinv_no}`, [A.ar]), Number(s.grand_total)))
    .map(s => `${s.sinv_no} ${inr(net(`SINV-${s.sinv_no}`, [A.ar]))} ≠ ${inr(Number(s.grand_total))}`))
  add('B Sales', 'Invoice voucher: revenue = total − GST', booked.filter(s => open(`SINV-${s.sinv_no}`) && !near(-net(`SINV-${s.sinv_no}`, [A.revenue]), Number(s.grand_total) - Number(s.total_tax)))
    .map(s => `${s.sinv_no} ${inr(-net(`SINV-${s.sinv_no}`, [A.revenue]))} ≠ ${inr(Number(s.grand_total) - Number(s.total_tax))}`))
  add('B Sales', 'Invoice voucher: output GST = invoice GST', booked.filter(s => open(`SINV-${s.sinv_no}`) && !near(-net(`SINV-${s.sinv_no}`, OUT_GST), Number(s.total_tax)))
    .map(s => `${s.sinv_no} ${inr(-net(`SINV-${s.sinv_no}`, OUT_GST))} ≠ ${inr(Number(s.total_tax))}`))
  add('B Sales', 'GST on the right heads: IGST for inter-state, CGST + SGST halves within the state', booked.filter(s => open(`SINV-${s.sinv_no}`) && Number(s.total_tax) > 0).filter(s => {
    const no = `SINV-${s.sinv_no}`, tax = Number(s.total_tax)
    return s.gst_type === 'igst' ? (A.outI && !near(-net(no, [A.outI]), tax)) : (A.outC && A.outS && (!near(-net(no, [A.outC]), tax / 2, 0.02) || !near(-net(no, [A.outS]), tax / 2, 0.02)))
  }).map(s => `${s.sinv_no} (${s.gst_type ?? 'cgst_sgst'})`))
  add('B Sales', 'Invoice voucher: cost of goods sold = stock taken out', booked.filter(s => open(`SINV-${s.sinv_no}`) && !near(net(`SINV-${s.sinv_no}`, [A.cogs]), -net(`SINV-${s.sinv_no}`, [A.inventory])))
    .map(s => `${s.sinv_no}`))

  // Receipts
  const advanceOpen = (no: string) => r2(-net(`ADV-${no}`, [A.ar]) * (open(`ADV-${no}`) ? 1 : 0))
  const cns = await q<{ cn_no: string; status: string; amount: string; total_tax: string; gst_type: string | null; deleted: boolean; applied_voucher: string | null; restock: boolean; sinv_no: string | null }>(
    `SELECT n.cn_no, n.status, n.amount, n.total_tax, n.gst_type, n.deleted_at IS NOT NULL AS deleted, n.applied_voucher, COALESCE(n.restock, false) AS restock, s.sinv_no
       FROM credit_notes n LEFT JOIN sales_invoices s ON s.id = n.sinv_id WHERE n.tenant_id = $1`)
  add('B Sales', 'Every Paid invoice has its receipt; unpaid ones have none', [
    ...booked.filter(s => s.status === 'Paid' && !openOf(`RCPT-${s.sinv_no}`).length && r2(Number(s.grand_total) - advanceOpen(s.sinv_no) - cns.filter(n => n.applied_voucher && n.sinv_no === s.sinv_no).reduce((a, n) => a + Number(n.amount), 0)) > 0.01).map(s => `${s.sinv_no} Paid, no receipt`),
    ...booked.filter(s => s.status !== 'Paid' && openOf(`RCPT-${s.sinv_no}`).length).map(s => `${s.sinv_no} ${s.status} but has a receipt`),
    ...notBooked.filter(s => openOf(`RCPT-${s.sinv_no}`).length).map(s => `${s.sinv_no} ${s.status} but has a receipt`),
  ])
  add('B Sales', 'Receipt = invoice total − credit notes used − advance', booked.filter(s => s.status === 'Paid').flatMap(s => {
    const rc = openOf(`RCPT-${s.sinv_no}`); if (!rc.length) return []
    const got = rc.reduce((a, k) => a - net(k, [A.ar]), 0)
    const want = Number(s.grand_total) - advanceOpen(s.sinv_no) - cns.filter(n => n.applied_voucher && rc.includes(n.applied_voucher)).reduce((a, n) => a + Number(n.amount), 0)
    return near(got, want) ? [] : [`${s.sinv_no} received ${inr(got)}, expected ${inr(want)}`]
  }))

  // Credit notes
  const cnBooked = cns.filter(n => !n.deleted && ['Issued', 'Settled'].includes(n.status))
  add('B Sales', 'Every issued credit note has its voucher (and only those)', [
    ...cnBooked.filter(n => !open(`CN-${n.cn_no}`)).map(n => `${n.cn_no} ${n.status}, no voucher`),
    ...cns.filter(n => (n.deleted || !['Issued', 'Settled'].includes(n.status)) && open(`CN-${n.cn_no}`)).map(n => `${n.cn_no} ${n.status} still booked`),
  ])
  add('B Sales', 'Credit note voucher: receivable, revenue and GST = the note', cnBooked.filter(n => open(`CN-${n.cn_no}`)).filter(n => {
    const no = `CN-${n.cn_no}`
    return !near(-net(no, [A.ar]), Number(n.amount)) || !near(net(no, [A.revenue]), Number(n.amount) - Number(n.total_tax)) || !near(net(no, OUT_GST), Number(n.total_tax))
  }).map(n => n.cn_no))
  add('B Sales', 'Settled (refunded) credit notes have their refund', cnBooked.filter(n => n.status === 'Settled' && !n.applied_voucher && !openOf(`RFND-${n.cn_no}`).length).map(n => n.cn_no))

  // POS
  if (await has('pos_orders')) {
    const pos = await q<{ order_no: string; status: string; grand_total: string; inv: string | null; inv_status: string | null; inv_total: string | null }>(
      `SELECT o.order_no, o.status, o.grand_total, s.sinv_no AS inv, s.status AS inv_status, s.grand_total AS inv_total
         FROM pos_orders o LEFT JOIN sales_invoices s ON s.pos_order_id = o.id AND s.tenant_id = o.tenant_id WHERE o.tenant_id = $1`)
    add('B POS', 'Every paid bill has a Paid invoice of the same total, booked with its receipt', pos.filter(o => o.status === 'Paid')
      .filter(o => !o.inv || o.inv_status !== 'Paid' || !near(Number(o.inv_total), Number(o.grand_total)) || (Number(o.grand_total) > 0.005 && (!open(`SINV-${o.inv}`) || !openOf(`RCPT-${o.inv}`).length))).map(o => `${o.order_no} → ${o.inv ?? 'no invoice'} ${o.inv_status ?? ''}`))
    add('B POS', 'Every voided bill is reversed in the books', pos.filter(o => o.status === 'Void')
      .filter(o => o.inv && (open(`SINV-${o.inv}`) || openOf(`RCPT-${o.inv}`).length)).map(o => o.order_no))
  }

  // Purchases
  const pinv = await q<{ pinv_no: string; status: string; grand_total: string; total_tax: string; gst_type: string | null; deleted: boolean }>(
    `SELECT pinv_no, status, grand_total, total_tax, gst_type, deleted_at IS NOT NULL AS deleted FROM purchase_invoices WHERE tenant_id = $1`)
  const pBooked = pinv.filter(p => !p.deleted && BOOKED_PURCH.includes(p.status))
  const dns = await q<{ dn_no: string; status: string; grand_total: string; total_tax: string; deleted: boolean; applied_voucher: string | null; pinv_no: string | null }>(
    `SELECT d.dn_no, d.status, d.grand_total, d.total_tax, d.deleted_at IS NOT NULL AS deleted, d.applied_voucher, p.pinv_no FROM debit_notes d LEFT JOIN purchase_invoices p ON p.id = d.pinv_id WHERE d.tenant_id = $1`)
  add('B Purchases', 'Every booked purchase invoice has its voucher (and only those)', [
    ...pBooked.filter(p => !open(`PINV-${p.pinv_no}`)).map(p => `${p.pinv_no} ${p.status}, no voucher`),
    ...pinv.filter(p => (p.deleted || !BOOKED_PURCH.includes(p.status)) && open(`PINV-${p.pinv_no}`)).map(p => `${p.pinv_no} ${p.status} still booked`),
  ])
  add('B Purchases', 'Purchase voucher: payable = bill total, input GST = bill GST, cost = the rest', pBooked.filter(p => open(`PINV-${p.pinv_no}`)).filter(p => {
    const no = `PINV-${p.pinv_no}`
    return !near(-net(no, [A.ap]), Number(p.grand_total)) || !near(net(no, IN_GST), Number(p.total_tax))
  }).map(p => `${p.pinv_no} AP ${inr(-net(`PINV-${p.pinv_no}`, [A.ap]))}/${inr(Number(p.grand_total))} GST ${inr(net(`PINV-${p.pinv_no}`, IN_GST))}/${inr(Number(p.total_tax))}`))
  add('B Purchases', 'Input GST on the right heads (IGST / CGST + SGST)', pBooked.filter(p => open(`PINV-${p.pinv_no}`) && Number(p.total_tax) > 0).filter(p => {
    const no = `PINV-${p.pinv_no}`, tax = Number(p.total_tax)
    return p.gst_type === 'igst' ? (A.inI && !near(net(no, [A.inI]), tax)) : (A.inC && A.inS && (!near(net(no, [A.inC]), tax / 2, 0.02) || !near(net(no, [A.inS]), tax / 2, 0.02)))
  }).map(p => `${p.pinv_no} (${p.gst_type ?? 'cgst_sgst'})`))
  add('B Purchases', 'Every Paid bill has its payment = total − debit notes used; unpaid ones have none', [
    ...pBooked.filter(p => p.status === 'Paid').flatMap(p => {
      const pv = openOf(`PAY-${p.pinv_no}`)
      const want = Number(p.grand_total) - dns.filter(d => d.applied_voucher && pv.includes(d.applied_voucher)).reduce((a, d) => a + Number(d.grand_total), 0)
      const got = pv.reduce((a, k) => a + net(k, [A.ap]), 0)
      return near(got, want) ? [] : [`${p.pinv_no} paid ${inr(got)}, expected ${inr(want)}`]
    }),
    ...pinv.filter(p => p.status !== 'Paid' && openOf(`PAY-${p.pinv_no}`).length).map(p => `${p.pinv_no} ${p.status} but has a payment`),
  ])
  const dnBooked = dns.filter(d => !d.deleted && ['Issued', 'Settled'].includes(d.status))
  add('B Purchases', 'Every issued debit note has its voucher with the right amounts', [
    ...dnBooked.filter(d => !open(`DN-${d.dn_no}`)).map(d => `${d.dn_no}: no voucher`),
    ...dnBooked.filter(d => open(`DN-${d.dn_no}`) && (!near(net(`DN-${d.dn_no}`, [A.ap]), Number(d.grand_total)) || !near(-net(`DN-${d.dn_no}`, IN_GST), Number(d.total_tax)))).map(d => `${d.dn_no}: amounts`),
    ...dns.filter(d => (d.deleted || !['Issued', 'Settled'].includes(d.status)) && open(`DN-${d.dn_no}`)).map(d => `${d.dn_no} ${d.status} still booked`),
  ])

  // Payroll
  if (await has('pay_runs')) {
    const runs = await q<{ run_no: string; month: string; status: string; gross: string; net: string; employer_cost: string; voucher_no: string | null; payment_voucher_no: string | null; sg: string; sn: string; se: string }>(
      `SELECT r.run_no, r.month, r.status, r.gross, r.net, r.employer_cost, r.voucher_no, r.payment_voucher_no,
              COALESCE(SUM(p.gross), 0) sg, COALESCE(SUM(p.net), 0) sn, COALESCE(SUM(p.employer_cost), 0) se
         FROM pay_runs r LEFT JOIN payslips p ON p.run_id = r.id WHERE r.tenant_id = $1 GROUP BY r.id`)
    const booked = runs.filter(r => ['Finalised', 'Paid'].includes(r.status))
    add('B Payroll', 'Run totals = the sum of their payslips', runs.filter(r => !near(Number(r.gross), Number(r.sg)) || !near(Number(r.net), Number(r.sn)) || !near(Number(r.employer_cost), Number(r.se)))
      .map(r => `${r.run_no} gross ${inr(Number(r.gross))}/${inr(Number(r.sg))} net ${inr(Number(r.net))}/${inr(Number(r.sn))}`))
    add('B Payroll', 'Finalised / paid runs have their salary voucher; drafts have none', [
      ...booked.filter(r => !r.voucher_no || !open(r.voucher_no)).map(r => `${r.run_no} ${r.status}`),
      ...runs.filter(r => r.status === 'Draft' && r.voucher_no && open(r.voucher_no)).map(r => `${r.run_no} Draft but booked`),
    ])
    add('B Payroll', 'Salary voucher: salary expense = gross, employer cost, net = salary payable', booked.filter(r => r.voucher_no && open(r.voucher_no)).filter(r =>
      !near(net(r.voucher_no!, [A.salary]), Number(r.gross)) || !near(net(r.voucher_no!, [A.employer]), Number(r.employer_cost)) || !near(-net(r.voucher_no!, [A.salaryPayable]), Number(r.net)))
      .map(r => `${r.run_no}: salary ${inr(net(r.voucher_no!, [A.salary]))}/${inr(Number(r.gross))}, payable ${inr(-net(r.voucher_no!, [A.salaryPayable]))}/${inr(Number(r.net))}`))
    add('B Payroll', 'Paid runs have their payment = net salary', [
      ...runs.filter(r => r.status === 'Paid' && (!r.payment_voucher_no || !open(r.payment_voucher_no) || !near(net(r.payment_voucher_no, [A.salaryPayable]), Number(r.net)))).map(r => r.run_no),
      ...runs.filter(r => r.status !== 'Paid' && r.payment_voucher_no && open(r.payment_voucher_no)).map(r => `${r.run_no} ${r.status} but paid in the books`),
    ])
  }

  // Manufacturing
  if (await has('work_orders')) {
    const wos = await q<{ wo_no: string; status: string; vouchers: string[] | null; total_cost: string | null }>(
      `SELECT wo_no, status, vouchers, total_cost FROM work_orders WHERE tenant_id = $1`)
    add('B Manufacturing', 'Every voucher a work order lists is in the ledger', wos.flatMap(w => (w.vouchers ?? []).filter(v => !V.has(v)).map(v => `${w.wo_no}: ${v}`)))
    const wipOf = (w: typeof wos[number]) => r2((w.vouchers ?? []).filter(open).reduce((s, v) => s + net(v, [A.wip]), 0))
    add('B Manufacturing', 'Completed / cancelled work orders leave nothing in work in progress', wos.filter(w => ['Completed', 'Cancelled', 'Closed'].includes(w.status) && Math.abs(wipOf(w)) > 0.05).map(w => `${w.wo_no} ${w.status} ${inr(wipOf(w))}`))
    add('B Manufacturing', 'Completed work orders put their total cost into stock', wos.filter(w => w.status === 'Completed' && w.total_cost != null).filter(w => {
      const done = (w.vouchers ?? []).filter(v => v.startsWith('WOC-') && open(v)); return done.length && !near(done.reduce((s, v) => s + net(v, [A.inventory]), 0), Number(w.total_cost))
    }).map(w => w.wo_no))
  }

  // Stock adjustments
  if (await has('stock_adjustments')) {
    const adjs = await q<{ adj_no: string; status: string; total_variance_cost: string | null }>(`SELECT adj_no, status, total_variance_cost FROM stock_adjustments WHERE tenant_id = $1`)
    const done = adjs.filter(a => ['Approved', 'Posted', 'Completed'].includes(a.status))
    add('B Inventory', 'Approved stock adjustments are booked at their variance value', done.filter(a => Math.abs(Number(a.total_variance_cost ?? 0)) > 0.01)
      .filter(a => !open(`ADJ-${a.adj_no}`) || !near(net(`ADJ-${a.adj_no}`, [A.inventory]), Number(a.total_variance_cost))).map(a => `${a.adj_no} ${inr(Number(a.total_variance_cost))} vs ${inr(net(`ADJ-${a.adj_no}`, [A.inventory]))}`))
  }

  // Expense / accounting vouchers
  if (await has('vouchers')) {
    const vs = await q<{ voucher_no: string; type: string; status: string; amount: string; reversal_no: string | null }>(`SELECT voucher_no, type, status, amount, reversal_no FROM vouchers WHERE tenant_id = $1`)
    add('B Vouchers', 'Every voucher / expense is in the ledger at its amount', vs.filter(v => v.status !== 'Cancelled').filter(v => !V.has(v.voucher_no) || !near(V.get(v.voucher_no)!.dr, Number(v.amount))).map(v => `${v.voucher_no} (${v.type}) ${inr(Number(v.amount))}`))
    add('B Vouchers', 'Cancelled vouchers are reversed', vs.filter(v => v.status === 'Cancelled').filter(v => !v.reversal_no || !V.has(v.reversal_no)).map(v => v.voucher_no))
  }

  // Assets
  if (await has('assets')) {
    const assets = await q<{ asset_code: string; status: string; cost: string; accum_dep: string; opening_dep: string; purchase_voucher: string | null; disposal_voucher: string | null; asset_coa_code: string | null }>(
      `SELECT asset_code, status, cost, accum_dep, opening_dep, purchase_voucher, disposal_voucher, asset_coa_code FROM assets WHERE tenant_id = $1`)
    add('B Assets', 'Capitalised assets: purchase voucher in the ledger at cost', assets.filter(a => a.purchase_voucher).filter(a => !V.has(a.purchase_voucher!) || !near(V.get(a.purchase_voucher!)!.dr, Number(a.cost))).map(a => a.asset_code))
    const notIn = assets.filter(a => !a.purchase_voucher && !['Disposed', 'Written Off'].includes(a.status))
    if (notIn.length) info('B Assets', 'Assets in the register but not in the books (added without "paid from")', `${notIn.length} — ${inr(notIn.reduce((s, a) => s + Number(a.cost), 0))} of cost: ${notIn.slice(0, 6).map(a => a.asset_code).join(', ')}`)
    add('B Assets', 'Disposed assets have their disposal voucher', assets.filter(a => ['Disposed', 'Written Off', 'Sold'].includes(a.status) && a.purchase_voucher && (!a.disposal_voucher || !V.has(a.disposal_voucher))).map(a => a.asset_code))
    const runs = await q<{ run_no: string; status: string; total: string; voucher_no: string | null }>(`SELECT run_no, status, total, voucher_no FROM asset_dep_runs WHERE tenant_id = $1`)
    add('B Assets', 'Posted depreciation runs are in the ledger at their total', runs.filter(r => r.status === 'Posted').filter(r => !r.voucher_no || !open(r.voucher_no) || !near(V.get(r.voucher_no)!.dr, Number(r.total))).map(r => r.run_no))
  }

  // Vouchers without their document
  const docNos = {
    SINV: new Set(sinv.map(s => s.sinv_no)), PINV: new Set(pinv.map(p => p.pinv_no)), CN: new Set(cns.map(n => n.cn_no)), DN: new Set(dns.map(d => d.dn_no)),
  }
  const base = (k: string, p: string) => k.slice(p.length + 1).replace(/-\d+$/, '')
  add('B Ledger', 'No voucher whose document is gone', [...V.keys()].filter(k => !k.startsWith('REV-')).filter(k =>
    (k.startsWith('SINV-') && !docNos.SINV.has(k.slice(5))) || (k.startsWith('RCPT-') && !docNos.SINV.has(base(k, 'RCPT')) && !docNos.SINV.has(k.slice(5))) ||
    (k.startsWith('PINV-') && !docNos.PINV.has(k.slice(5))) || (k.startsWith('PAY-') && !docNos.PINV.has(base(k, 'PAY')) && !docNos.PINV.has(k.slice(4))) ||
    (k.startsWith('CN-') && !docNos.CN.has(k.slice(3))) || (k.startsWith('DN-') && !docNos.DN.has(k.slice(3)))))

  // ═══ C · Balances ═══
  const recon = (area: string, what: string, ledger: number, docs: number, explain = '', level: Exclude<Level, 'ok'> = 'error') =>
    add(area, `${what}: books ${inr(ledger)} = documents ${inr(docs)}`, near(ledger, docs, 0.05) ? [] : [`difference ${inr(ledger - docs)}${explain ? ` — ${explain}` : ''}`], level)
  // Entries made by hand (journals, vouchers) on an account the documents also post to: shown, and set aside
  // from the reconciliation — documents can't know about them
  const DOC_VOUCHER = /^(REV-)?((SINV|RCPT|CN|CNR|RFND|PINV|PAY|DN|VRFND|ADV|SAL|SALP|WOI|WOC|WOR|ADJ|OPS|CAP|DSP|TRF|FLX|FLS|DLV)-|DEP)/
  const manualOn = (code: string | null, creditSide = false) => {
    if (!code) return 0
    const v = [...V.keys()].filter(k => !DOC_VOUCHER.test(k) && !/^DEP\d/.test(k)).reduce((s, k) => s + net(k, [code]), 0)
    return r2(creditSide ? -v : v)
  }
  const manualNote = (label: string, code: string | null, creditSide = false) => {
    const m = manualOn(code, creditSide)
    if (Math.abs(m) >= 0.01) info('C Balances', `${label}: entries made by hand (journals / vouchers)`, `${inr(m)} on ${code} ${acctName.get(code!) ?? ''} — set aside in the check above; settle them through documents where you can`)
    return m
  }
  // Receivables: unpaid invoices − open credit notes − open advances
  const advances = [...V.keys()].filter(k => k.startsWith('ADV-') && open(k)).reduce((s, k) => s - net(k, [A.ar]), 0)
  const arDocs = booked.filter(s => s.status !== 'Paid').reduce((s, i) => s + Number(i.grand_total), 0)
    - cnBooked.filter(n => n.status === 'Issued' && !n.applied_voucher).reduce((s, n) => s + Number(n.amount), 0) - advances
  recon('C Balances', `Receivables (${A.ar})`, balance(A.ar) - manualOn(A.ar), arDocs)
  manualNote('Receivables', A.ar)
  const apDocs = pBooked.filter(p => p.status !== 'Paid').reduce((s, p) => s + Number(p.grand_total), 0)
    - dnBooked.filter(d => d.status === 'Issued' && !d.applied_voucher).reduce((s, d) => s + Number(d.grand_total), 0)
  recon('C Balances', `Payables (${A.ap})`, balance(A.ap) - manualOn(A.ap, true), apDocs)
  manualNote('Payables', A.ap, true)
  const outDocs = booked.reduce((s, i) => s + Number(i.total_tax), 0) - cnBooked.reduce((s, n) => s + Number(n.total_tax), 0)
  recon('C Balances', `Output GST (${OUT_GST.join(', ')})`, OUT_GST.reduce((s, c) => s + balance(c), 0), outDocs)
  const inDocs = pBooked.reduce((s, p) => s + Number(p.total_tax), 0) - dnBooked.reduce((s, d) => s + Number(d.total_tax), 0)
  recon('C Balances', `Input GST (${IN_GST.join(', ')})`, IN_GST.reduce((s, c) => s + balance(c), 0), inDocs)
  const revDocs = booked.reduce((s, i) => s + Number(i.grand_total) - Number(i.total_tax), 0) - cnBooked.reduce((s, n) => s + Number(n.amount) - Number(n.total_tax), 0)
  const revManual = [...V.keys()].filter(k => /^(JV|JE|EXP|VCH|PV|RV|CV)-/.test(k)).reduce((s, k) => s - net(k, [A.revenue]), 0)
  recon('C Balances', `Sales revenue (${A.revenue})`, balance(A.revenue) - revManual, revDocs, '', 'error')

  // Stock: the books against the stock on hand at cost
  const stockRows = await q<{ code: string; qty: string; cost: string }>(`SELECT code, stock_qty AS qty, purchase_price AS cost FROM products WHERE tenant_id = $1 AND deleted_at IS NULL AND type <> 'Service'`)
  const stockValue = r2(stockRows.reduce((s, p) => s + Number(p.qty) * Number(p.cost), 0))
  const openingStock = r2(Number((await q<{ v: string }>(`SELECT COALESCE(SUM(qty * COALESCE(NULLIF(unit_cost, 0), p.purchase_price)), 0) AS v FROM stock_movements m LEFT JOIN products p ON p.id = m.product_id WHERE m.tenant_id = $1 AND m.type = 'Opening Stock'`))[0].v))
  const openingPosted = [...V.keys()].filter(k => /^(OPS|OSTK|OPEN)/.test(k)).reduce((s, k) => s + net(k, [A.inventory]), 0)
  recon('C Balances', `Stock in hand (${A.inventory}) against stock on hand × cost`, balance(A.inventory), stockValue,
    openingStock > 0.01 && openingPosted < 0.01 ? `opening stock worth ${inr(openingStock)} was never put into the books` : 'purchase prices differ from the cost on the product')
  // Work in progress
  if (A.wip && await has('work_orders')) {
    const wos = await q<{ status: string; vouchers: string[] | null }>(`SELECT status, vouchers FROM work_orders WHERE tenant_id = $1`)
    const wipDocs = wos.filter(w => !['Completed', 'Cancelled', 'Closed'].includes(w.status)).reduce((s, w) => s + (w.vouchers ?? []).filter(open).reduce((a, v) => a + net(v, [A.wip]), 0), 0)
    recon('C Balances', `Work in progress (${A.wip}) = materials in open work orders`, balance(A.wip), wipDocs)
  }
  // Payroll payables
  if (await has('pay_runs')) {
    const unpaid = (await q<{ net: string }>(`SELECT net FROM pay_runs WHERE tenant_id = $1 AND status = 'Finalised'`)).reduce((s, r) => s + Number(r.net), 0)
    recon('C Balances', `Salary payable (${A.salaryPayable}) = finalised, unpaid runs`, balance(A.salaryPayable), unpaid)
    const slips = await q<{ deductions: { code: string; amount: number }[]; employer: { code: string; amount: number }[] }>(
      `SELECT p.deductions, p.employer FROM payslips p JOIN pay_runs r ON r.id = p.run_id WHERE r.tenant_id = $1 AND r.status IN ('Finalised', 'Paid')`)
    const sum = (k: 'deductions' | 'employer', codes: string[]) => slips.reduce((s, p) => s + (p[k] ?? []).filter(l => codes.includes(l.code)).reduce((a, l) => a + Number(l.amount), 0), 0)
    const statutory: [string, string | null, number][] = [
      ['PF', A.pf, sum('deductions', ['PF']) + sum('employer', ['EPS', 'EPF_ER', 'PF_ADMIN'])], ['ESI', A.esi, sum('deductions', ['ESI']) + sum('employer', ['ESI_ER'])],
      ['Professional tax', A.pt, sum('deductions', ['PT'])], ['TDS', A.tds, sum('deductions', ['TDS'])],
    ]
    for (const [label, code, docs] of statutory) if (code) recon('C Balances', `${label} payable (${code}) = deducted on payslips (none paid over yet)`, balance(code), docs,
      'part of it was paid over to the government — a payment voucher', 'warn')
  }
  // Fixed assets
  if (await has('assets') && A.fixed) {
    const fa = await q<{ cost: string; accum: string }>(`SELECT COALESCE(SUM(cost), 0) cost, COALESCE(SUM(accum_dep - opening_dep), 0) accum FROM assets WHERE tenant_id = $1 AND purchase_voucher IS NOT NULL AND status NOT IN ('Disposed', 'Written Off', 'Sold')`)
    const assetAccts = [...new Set((await q<{ c: string }>(`SELECT DISTINCT asset_coa_code c FROM assets WHERE tenant_id = $1 AND asset_coa_code IS NOT NULL`)).map(x => x.c).concat(A.fixed))]
    recon('C Balances', `Fixed assets (${assetAccts.join(', ')}) = cost of capitalised assets in use`, assetAccts.reduce((s, c) => s + balance(c), 0), Number(fa[0].cost))
    // Accumulated depreciation is a contra-asset: a credit balance (shown here as a positive amount)
    if (A.accumDep) recon('C Balances', `Accumulated depreciation (${A.accumDep}) = depreciation charged in the app`, -balance(A.accumDep), Number(fa[0].accum))
  }
  // Money in a module that never reaches the books
  // Fleet costs: each fuel / repair / toll … expense and each service with a cost has its voucher (FLX- / FLS-)
  for (const [table, prefix, label, amountCol] of [['fleet_expenses', 'FLX', 'Fleet expenses (fuel, repairs, tolls …)', 'amount'], ['fleet_service_records', 'FLS', 'Fleet services with a cost', 'cost']] as const) {
    if (!(await has(table))) continue
    const hasCol = (await q<{ n: string }>(`SELECT COUNT(*) n FROM information_schema.columns WHERE table_name = $1 AND column_name = 'voucher_no'`, [table]))[0].n !== '0'
    const recs = await q<{ id: number; amt: string; voucher_no: string | null }>(
      `SELECT id, ${amountCol} AS amt, ${hasCol ? 'voucher_no' : 'NULL AS voucher_no'} FROM ${table} WHERE tenant_id = $1 AND COALESCE(${amountCol}, 0) > 0`)
    const before = recs.filter(r => !r.voucher_no)
    if (before.length) out.push({ area: 'B Fleet', check: `${label}: recorded before fleet costs were booked`, level: 'warn',
      detail: `${before.length} record(s), ${inr(before.reduce((s, r) => s + Number(r.amt), 0))} not in the books — open and save each one (choosing the account it was paid from) to book it` })
    add('B Fleet', `${label} are in the books at their amount`, recs.filter(r => r.voucher_no).filter(r => {
      const live = openOf(`${prefix}-${r.id}`)
      return live.length !== 1 || !near(V.get(live[0])!.dr, Number(r.amt))
    }).map(r => `${prefix}-${r.id}`))
    const ids = new Set(recs.map(r => r.id))
    add('B Fleet', `No ${prefix} voucher left booked for a deleted record`, [...V.keys()].filter(k => k.startsWith(`${prefix}-`) && open(k)).filter(k => !ids.has(Number(k.split('-')[1]))))
  }
  if (await has('pos_orders') && A.cash) {
    // Each paid bill's open receipt: the cash account takes exactly the cash part; card / UPI goes elsewhere (the bank)
    const bills = await q<{ order_no: string; payment_method: string; split_payment: string | null; grand_total: string; sinv_no: string | null }>(
      `SELECT o.order_no, o.payment_method, o.split_payment, o.grand_total, s.sinv_no FROM pos_orders o
         LEFT JOIN sales_invoices s ON s.pos_order_id = o.id AND s.tenant_id = o.tenant_id WHERE o.tenant_id = $1 AND o.status = 'Paid'`)
    let wrong = 0
    const bad: string[] = []
    for (const b of bills) {
      if (!b.sinv_no) continue
      const m = /^\s*([A-Za-z ]+?)\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/.exec(b.split_payment ?? '')
      const split = m ? Number(m[2].replace(/,/g, '')) : 0
      const cashPart = (b.payment_method === 'Cash' ? Number(b.grand_total) - split : 0) + (m && m[1] === 'Cash' ? split : 0)
      const booked = openOf(`RCPT-${b.sinv_no}`).reduce((s, k) => s + net(k, [A.cash]), 0)
      if (!near(booked, cashPart)) { wrong += booked - cashPart; bad.push(`${b.order_no} cash ${inr(booked)}, should be ${inr(cashPart)}`) }
    }
    add('C Balances', `POS: only the cash part of a bill goes to ${A.cash} ${acctName.get(A.cash)} — card / UPI to the bank`, bad.length ? [`${inr(wrong)} of card / UPI money booked as cash`, ...bad] : [])
  }
  // Stock moved by hand (Production In / Out outside a work order) changes the quantity, not the books
  if (await has('stock_movements')) {
    const manual = await q<{ type: string; n: string; v: string }>(
      `SELECT type, COUNT(*) n, COALESCE(SUM(qty * COALESCE(NULLIF(unit_cost, 0), 0)), 0) v FROM stock_movements
        WHERE tenant_id = $1 AND type IN ('Production In', 'Production Out') AND mov_no LIKE 'MOV-%' GROUP BY type`)
    for (const m of manual) out.push({ area: 'C Balances', check: `Manual "${m.type}" movements are not in the books`, level: 'warn',
      detail: `${m.n} movement(s), about ${inr(Number(m.v))} — use a work order (Manufacturing) so production is costed in the accounts` })
  }

  // ═══ D · Statements ═══
  const sumType = (type: string) => accounts.filter(a => a.type === type).reduce((s, a) => s + balance(a.code), 0)
  const income = sumType('Income'), expense = sumType('Expense'), profit = r2(income - expense)
  const assetsT = sumType('Asset'), liab = sumType('Liability'), equity = sumType('Equity')
  info('D Statements', 'Profit and loss', `income ${inr(income)} − expenses ${inr(expense)} = profit ${inr(profit)}`)
  add('D Statements', `Balance sheet: assets ${inr(assetsT)} = liabilities ${inr(liab)} + equity ${inr(equity)} + profit ${inr(profit)}`,
    near(assetsT, liab + equity + profit, 0.05) ? [] : [`off by ${inr(assetsT - liab - equity - profit)}`])
  return out
}

const only = Number(process.argv[2]) || null
const ids = only ? [only] : [1, ...(await listTenantIds())]
let errors = 0
for (const t of ids) {
  let res: Result[]
  try { res = await audit(t) } catch (e) { console.log(`\n■ Organisation ${t}: audit failed — ${(e as Error).message}`); errors++; continue }
  const sign = { ok: '✓', error: '✗', warn: '!', info: 'i' } as const
  console.log(`\n■ Organisation ${t}`)
  let area = ''
  for (const r of res) {
    if (r.area !== area) { area = r.area; console.log(`  ${area}`) }
    console.log(`    ${sign[r.level]} ${r.check}${r.detail ? `\n        ${r.detail}` : ''}`)
  }
  const e = res.filter(r => r.level === 'error').length, w = res.filter(r => r.level === 'warn').length
  console.log(`  → ${res.filter(r => r.level === 'ok').length} ok, ${e} error(s), ${w} warning(s)`)
  errors += e
}
process.exit(errors ? 1 : 0)
