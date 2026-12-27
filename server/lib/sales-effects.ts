/**
 * sales-effects.ts
 * Side effects of sales document status changes:
 *
 * Stock (goods only — Service products never move stock)
 *   Delivery Voucher → Delivered          : stock out (one movement per product)
 *   Invoice without a delivery → booked   : stock out (direct / POS sales)
 *   … → Cancelled                         : stock returned
 *
 * Ledger (accounts resolved from the tenant's own chart of accounts)
 *   Invoice → Posted/Overdue/Paid : DR Receivable   CR Sales Revenue + GST Payable
 *                                   DR COGS         CR Inventory
 *   Invoice → Paid                : DR Cash         CR Receivable      (receipt)
 *   Credit Note → Issued/Settled  : DR Sales Revenue + GST Payable   CR Receivable
 *   Credit Note → Settled         : DR Receivable   CR Cash           (refund)
 *   … → Cancelled / un-paid       : mirror-image reversal of the voucher
 */

import type { PoolClient } from 'pg'
import { RuleError, isVoucherOpen, reverseVoucher, sqlDate, todayStr } from './sales-rules.js'
import { platformDateRules } from './tenantPolicy.js'

// ── Chart of accounts ─────────────────────────────────────────────────────────

export type AccountRole = 'cash' | 'receivable' | 'inventory' | 'tax' | 'revenue' | 'cogs' | 'payable' | 'inputTax' | 'purchases' | 'stockAdjust'
  | 'bank' | 'salaryExpense' | 'employerContrib' | 'salaryPayable' | 'pfPayable' | 'esiPayable' | 'ptPayable' | 'tdsPayable' | 'payrollDeductions' | 'employeeAdvance'
  | 'wip' | 'productionAbsorbed'
  | 'fixedAssets' | 'accumDep' | 'depExpense' | 'assetGain' | 'assetLoss'
  | 'openingEquity'
  | 'vehicleFuel' | 'vehicleRepairs' | 'insurance' | 'finesPenalties' | 'vehicleRunning'

/**
 * How each role is found in a tenant's COA (name patterns, most specific first),
 * and what is created when nothing matches.
 */
const ACCOUNT_ROLES: Record<AccountRole, {
  type: 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense'
  patterns: string[]
  create: { code: string; name: string; group: string; normal: 'Debit' | 'Credit' }
}> = {
  cash:       { type: 'Asset',     patterns: ['%cash in hand%', '%cash%', '%bank%'],
                create: { code: '1001', name: 'Cash in Hand', group: 'Cash & Bank', normal: 'Debit' } },
  receivable: { type: 'Asset',     patterns: ['%trade debtor%', '%accounts receivable%', '%debtor%', '%receivable%'],
                create: { code: '1200', name: 'Accounts Receivable', group: 'Receivables', normal: 'Debit' } },
  inventory:  { type: 'Asset',     patterns: ['%stock in hand%', '%inventory%', '%stock%'],
                create: { code: '1300', name: 'Inventory', group: 'Current Assets', normal: 'Debit' } },
  tax:        { type: 'Liability', patterns: ['%gst%payable%', '%output%gst%', '%gst%', '%tax%payable%'],
                create: { code: '2200', name: 'GST Payable', group: 'Duties & Taxes', normal: 'Credit' } },
  revenue:    { type: 'Income',    patterns: ['%sales%', '%revenue%'],
                create: { code: '4000', name: 'Sales Revenue', group: 'Direct Income', normal: 'Credit' } },
  cogs:       { type: 'Expense',   patterns: ['%cogs%', '%cost of goods%', '%cost of sales%'],
                create: { code: '5000', name: 'Cost of Goods Sold', group: 'Direct Expense', normal: 'Debit' } },
  // Purchase side (purchase-effects.ts)
  payable:    { type: 'Liability', patterns: ['%accounts payable%', '%trade creditor%', '%sundry creditor%', '%creditor%'],
                create: { code: '2001', name: 'Accounts Payable', group: 'Payables', normal: 'Credit' } },
  inputTax:   { type: 'Asset',     patterns: ['%input%gst%', '%input%tax%', '%gst%receivable%'],
                create: { code: '1310', name: 'Input GST', group: 'Other Current', normal: 'Debit' } },
  purchases:  { type: 'Expense',   patterns: ['%purchase%', '%cogs%', '%cost of goods%'],
                create: { code: '5001', name: 'Purchases', group: 'Direct Expense', normal: 'Debit' } },
  // Stock count gains / losses (inventory adjustments)
  stockAdjust: { type: 'Expense',  patterns: ['%inventory adjustment%', '%stock adjustment%', '%shrinkage%', '%stock loss%'],
                create: { code: '5020', name: 'Inventory Adjustments', group: 'Direct Expense', normal: 'Debit' } },
  // Payroll (lib/hr/payroll.ts)
  bank:              { type: 'Asset',     patterns: ['%bank%', '%current account%'],
                       create: { code: '1010', name: 'Bank Account', group: 'Cash & Bank', normal: 'Debit' } },
  salaryExpense:     { type: 'Expense',   patterns: ['%salaries%wages%', '%salaries%', '%salary%', '%wages%'],
                       create: { code: '6100', name: 'Salaries & Wages', group: 'Indirect Expense', normal: 'Debit' } },
  employerContrib:   { type: 'Expense',   patterns: ['%employer%contribution%', '%contribution to pf%', '%pf%esi%contribution%', '%staff welfare%'],
                       create: { code: '6110', name: 'Employer PF & ESI Contribution', group: 'Indirect Expense', normal: 'Debit' } },
  salaryPayable:     { type: 'Liability', patterns: ['%salar%payable%', '%wages payable%', '%salary%due%'],
                       create: { code: '2300', name: 'Salaries Payable', group: 'Current Liabilities', normal: 'Credit' } },
  pfPayable:         { type: 'Liability', patterns: ['%pf payable%', '%provident fund%'],
                       create: { code: '2310', name: 'PF Payable', group: 'Duties & Taxes', normal: 'Credit' } },
  esiPayable:        { type: 'Liability', patterns: ['%esi payable%', '%esic%', '%employee state insurance%'],
                       create: { code: '2320', name: 'ESI Payable', group: 'Duties & Taxes', normal: 'Credit' } },
  ptPayable:         { type: 'Liability', patterns: ['%professional tax%'],
                       create: { code: '2330', name: 'Professional Tax Payable', group: 'Duties & Taxes', normal: 'Credit' } },
  tdsPayable:        { type: 'Liability', patterns: ['%tds%salar%', '%tds payable%', '%tds%'],
                       create: { code: '2340', name: 'TDS Payable (Salary)', group: 'Duties & Taxes', normal: 'Credit' } },
  payrollDeductions: { type: 'Liability', patterns: ['%payroll deduction%', '%salary deduction%'],
                       create: { code: '2350', name: 'Payroll Deductions Payable', group: 'Current Liabilities', normal: 'Credit' } },
  employeeAdvance:   { type: 'Asset',     patterns: ['%employee%advance%', '%salary advance%', '%staff advance%', '%advance to staff%'],
                       create: { code: '1450', name: 'Employee Advances', group: 'Current Assets', normal: 'Debit' } },
  // Manufacturing (lib/mfg/production.ts)
  wip:               { type: 'Asset',     patterns: ['%work in progress%', '%work-in-progress%', '%wip%'],
                       create: { code: '1320', name: 'Work in Progress', group: 'Current Assets', normal: 'Debit' } },
  // Labour and overhead put into product cost — a credit here offsets the wages / overheads already expensed
  productionAbsorbed: { type: 'Expense',  patterns: ['%overhead%absorbed%', '%production%absorbed%', '%labour%absorbed%'],
                       create: { code: '5030', name: 'Production Overheads Absorbed', group: 'Direct Expense', normal: 'Debit' } },
  // Asset Management (lib/assets.ts) — the standard COA has 1400 Fixed Assets, 1404 Accumulated Depreciation, 5110 Depreciation
  fixedAssets:       { type: 'Asset',     patterns: ['%other fixed asset%', '%other asset%'],
                       create: { code: '1405', name: 'Other Fixed Assets', group: 'Fixed Assets', normal: 'Debit' } },
  accumDep:          { type: 'Asset',     patterns: ['%accumulated dep%', '%provision for dep%', '%depreciation%'],
                       create: { code: '1404', name: 'Accumulated Depreciation', group: 'Fixed Assets', normal: 'Credit' } },
  depExpense:        { type: 'Expense',   patterns: ['%depreciation%', '%amortisation%', '%amortization%'],
                       create: { code: '5110', name: 'Depreciation', group: 'Non-Cash', normal: 'Debit' } },
  assetGain:         { type: 'Income',    patterns: ['%gain on%asset%', '%profit on%asset%', '%gain on sale%', '%profit on sale%'],
                       create: { code: '4910', name: 'Gain on Sale of Assets', group: 'Indirect Income', normal: 'Credit' } },
  assetLoss:         { type: 'Expense',   patterns: ['%loss on%asset%', '%loss on sale%', '%asset%written off%'],
                       create: { code: '5120', name: 'Loss on Sale of Assets', group: 'Non-Cash', normal: 'Debit' } },
  // Opening stock brought into the books (postOpeningStock) — what the business started with, on the equity side
  openingEquity:     { type: 'Equity',    patterns: ['%opening balance%', '%opening stock%'],
                       create: { code: '3900', name: 'Opening Balance Equity', group: 'Capital', normal: 'Credit' } },
  // Fleet costs (lib/fleetBooks.ts) — fuel, repairs, insurance, fines, and tolls / parking / other running costs
  vehicleFuel:       { type: 'Expense',   patterns: ['%vehicle%fuel%', '%fuel%', '%petrol%', '%diesel%'],
                       create: { code: '5130', name: 'Vehicle Fuel', group: 'Operating', normal: 'Debit' } },
  vehicleRepairs:    { type: 'Expense',   patterns: ['%vehicle%repair%', '%repairs%maint%', '%repair%', '%maintenance%'],
                       create: { code: '5108', name: 'Repairs & Maintenance', group: 'Operating', normal: 'Debit' } },
  insurance:         { type: 'Expense',   patterns: ['%vehicle%insurance%', '%insurance%'],
                       create: { code: '5109', name: 'Insurance', group: 'Operating', normal: 'Debit' } },
  finesPenalties:    { type: 'Expense',   patterns: ['%fines%', '%penalt%'],
                       create: { code: '5132', name: 'Fines & Penalties', group: 'Operating', normal: 'Debit' } },
  vehicleRunning:    { type: 'Expense',   patterns: ['%vehicle%running%', '%vehicle%expense%', '%toll%'],
                       create: { code: '5131', name: 'Vehicle Running Expenses', group: 'Operating', normal: 'Debit' } },
}

/** First active account of a type whose name matches, preferring posting (leaf) accounts over group headings. */
export async function findAccount(client: PoolClient, tenantId: number, type: string, pattern: string): Promise<string | null> {
  const { rows } = await client.query<{ code: string }>(
    `SELECT a.code FROM coa_accounts a
      WHERE a.tenant_id = $1 AND a.active AND a.type = $2 AND a.name ILIKE $3
      ORDER BY EXISTS (SELECT 1 FROM coa_accounts c WHERE c.tenant_id = a.tenant_id AND c.parent_code = a.code), a.code
      LIMIT 1`,
    [tenantId, type, pattern])
  return rows[0]?.code ?? null
}

/** COA code for a role as the postings would pick it — or null when the COA has none yet (never creates one) */
export async function existingAccountFor(client: Pick<PoolClient, 'query'>, tenantId: number, role: AccountRole): Promise<string | null> {
  const def = ACCOUNT_ROLES[role]
  for (const pattern of def.patterns) {
    const code = await findAccount(client as PoolClient, tenantId, def.type, pattern)
    if (code) return code
  }
  return null
}

/** COA code for a role — matched by name within the right account type, created if missing. */
export async function accountFor(client: PoolClient, tenantId: number, role: AccountRole): Promise<string> {
  const def = ACCOUNT_ROLES[role]
  const found = await existingAccountFor(client, tenantId, role)
  if (found) return found
  // Not in the COA yet — create it on the first free code at or after the default
  const base = Number(def.create.code)
  for (let n = base; n < base + 100; n++) {
    const { rowCount } = await client.query(
      `INSERT INTO coa_accounts (tenant_id, code, name, type, account_group, normal_balance, description)
       VALUES ($1, $2, $3, $4, $5, $6, 'Created automatically for sales / purchase postings')
       ON CONFLICT (tenant_id, code) DO NOTHING`,
      [tenantId, String(n), def.create.name, def.type, def.create.group, def.create.normal])
    if (rowCount) return String(n)
  }
  throw new Error(`No free COA code for ${def.create.name}`)
}

export type Line = { coaCode: string; debit: number; credit: number; narration: string }

export const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Output GST split the Indian way when the COA has the accounts:
 * IGST (inter-state) to Output IGST, else half CGST / half SGST. Falls back to one GST account.
 */
async function gstLines(
  client: PoolClient, tenantId: number, totalTax: number, gstType: unknown, side: 'debit' | 'credit', narration: string,
): Promise<Line[]> {
  if (totalTax <= 0.001) return []
  const line = (coaCode: string, amount: number, label: string): Line =>
    ({ coaCode, debit: side === 'debit' ? amount : 0, credit: side === 'credit' ? amount : 0, narration: `${label} ${narration}` })
  if (gstType === 'igst') {
    const igst = await findAccount(client, tenantId, 'Liability', '%output%igst%')
    if (igst) return [line(igst, totalTax, 'IGST')]
  } else {
    const [cgst, sgst] = [
      await findAccount(client, tenantId, 'Liability', '%output%cgst%'),
      await findAccount(client, tenantId, 'Liability', '%output%sgst%'),
    ]
    if (cgst && sgst) {
      const half = round2(totalTax / 2)
      return [line(cgst, half, 'CGST'), line(sgst, round2(totalTax - half), 'SGST')]
    }
  }
  return [line(await accountFor(client, tenantId, 'tax'), totalTax, 'GST')]
}

/**
 * Books are closed up to the posting lock date (Settings): nothing may be posted on or before it —
 * the same rule manual journals follow (lib/journal.ts checkPostable).
 */
export async function assertBooksOpen(client: Pick<PoolClient, 'query'>, tenantId: number, date: string, what: string) {
  const { rows } = await client.query('SELECT posting_lock_date FROM system_config WHERE tenant_id = $1', [tenantId])
  const lock = rows[0]?.posting_lock_date ? sqlDate(rows[0].posting_lock_date) : ''
  if (lock && String(date).slice(0, 10) <= lock) {
    what = what.replace(/^([A-Z]+)-\1-/, '$1-')   // voucher SINV-SINV-0019 → document SINV-0019
    throw new RuleError(`Books are locked up to ${lock} — ${what} is dated ${String(date).slice(0, 10)}. Use a later date or change the lock date in Settings.`)
  }
  // The platform's rules for this organisation (Tenant Management → Access & flow)
  const platform = await platformDateRules(tenantId)
  const d = String(date).slice(0, 10)
  if (platform.lockDate && d <= platform.lockDate) throw new RuleError(`Books are locked up to ${platform.lockDate} for your organisation — ${what} is dated ${d}. Use a later date.`)
  if (!platform.backDated && d < todayStr()) throw new RuleError(`Back-dated entries are not allowed for your organisation — ${what} is dated ${d}.`)
}

export async function postVoucher(
  client: PoolClient, tenantId: number, voucherNo: string, date: string, branchCode: string, lines: Line[],
) {
  await assertBooksOpen(client, tenantId, date, voucherNo)
  const live = lines
    .map(l => ({ ...l, debit: round2(l.debit), credit: round2(l.credit) }))
    .filter(l => l.debit > 0 || l.credit > 0)
  const dr = live.reduce((s, l) => s + l.debit, 0)
  const cr = live.reduce((s, l) => s + l.credit, 0)
  if (Math.abs(dr - cr) > 0.01) throw new Error(`Ledger imbalance on ${voucherNo}: DR ${dr} ≠ CR ${cr}`)
  for (const l of live) {
    await client.query(
      `INSERT INTO ledger_entries (tenant_id, voucher_no, date, coa_code, debit, credit, branch_code, narration)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tenantId, voucherNo, date, l.coaCode, l.debit, l.credit, branchCode ?? '', l.narration])
  }
}

/**
 * Opening stock (a product added with stock, an "Opening Stock" movement, a config import) in the books:
 *   DR Stock in Hand   CR Opening Balance Equity     at quantity × cost — voucher OPS-<movement no>.
 * Without it the stock is in the store but not in the accounts, and every sale of it takes the
 * stock account below zero.
 */
export async function postOpeningStock(
  client: PoolClient, tenantId: number, movNo: string, date: string, branchCode: string, value: number, label: string,
) {
  const v = round2(value)
  if (v <= 0.005) return
  const voucherNo = `OPS-${movNo}`.slice(0, 40)
  const { rowCount } = await client.query('SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [tenantId, voucherNo])
  if (rowCount) return
  await postVoucher(client, tenantId, voucherNo, date, branchCode, [
    { coaCode: await accountFor(client, tenantId, 'inventory'),     debit: v, credit: 0, narration: `Opening stock — ${label}` },
    { coaCode: await accountFor(client, tenantId, 'openingEquity'), debit: 0, credit: v, narration: `Opening stock — ${label}` },
  ])
}

/**
 * The cash and bank accounts money can come in through or go out from: active asset accounts in a cash / bank
 * group (as Accounts → Cash Flow) or behind a bank account in Settings → Bank Accounts; headings left out.
 */
export async function cashBankAccounts(client: Pick<PoolClient, 'query'>, tenantId: number) {
  const { rows } = await client.query<{ code: string; name: string; bank: string | null; is_default: boolean | null }>(
    `SELECT a.code, a.name, b.label AS bank, b.is_default FROM coa_accounts a
       LEFT JOIN bank_accounts b ON b.tenant_id = a.tenant_id AND b.coa_code = a.code AND b.deleted_at IS NULL AND b.status = 'Active'
      WHERE a.tenant_id = $1 AND a.active AND a.type = 'Asset'
        AND (a.account_group ILIKE 'cash%bank%' OR a.account_group ILIKE 'cash' OR a.account_group ILIKE 'bank accounts' OR b.id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM coa_accounts c WHERE c.tenant_id = a.tenant_id AND c.parent_code = a.code AND c.active)
      ORDER BY a.code`, [tenantId])
  const seen = new Set<string>()
  return rows.filter(r => !seen.has(r.code) && seen.add(r.code))
    .map(r => ({ code: r.code, name: r.bank && r.bank !== r.name ? `${r.name} — ${r.bank}` : r.name, isDefault: !!r.is_default, cash: /cash/i.test(r.name) }))
}

/** The account a payment / receipt / refund goes through, as chosen — a cash or bank account; none chosen = cash */
export async function moneyAccount(client: PoolClient, tenantId: number, chosen: unknown): Promise<string> {
  const code = String(chosen ?? '').trim()
  if (!code) return accountFor(client, tenantId, 'cash')
  if (!(await cashBankAccounts(client, tenantId)).some(a => a.code === code)) throw new RuleError('Choose a cash or bank account for the payment.')
  return code
}

/** The date money moved: as given (not before the document, not in the future), else the fallback */
export function paymentDate(raw: unknown, fallback: string, docDate: string): string {
  const d = String(raw ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return fallback
  if (d > todayStr()) throw new RuleError('The payment date can\'t be in the future.')
  if (docDate && d < String(docDate).slice(0, 10)) throw new RuleError(`The payment date can't be before the document date (${String(docDate).slice(0, 10)}).`)
  return d
}

/**
 * Where money paid by a method lands: Cash → the cash account; Card / UPI / bank transfer → the default bank
 * account (Settings → Bank Accounts), else the bank account in the chart of accounts.
 */
export async function receiptAccount(client: PoolClient, tenantId: number, method: string): Promise<string> {
  if (/^cash$/i.test(method.trim())) return accountFor(client, tenantId, 'cash')
  const { rows: [b] } = await client.query<{ coa_code: string }>(
    `SELECT b.coa_code FROM bank_accounts b JOIN coa_accounts a ON a.tenant_id = b.tenant_id AND a.code = b.coa_code AND a.active
      WHERE b.tenant_id = $1 AND b.deleted_at IS NULL AND b.status = 'Active' AND COALESCE(b.coa_code, '') <> ''
      ORDER BY b.is_default DESC, b.id LIMIT 1`, [tenantId])
  return b?.coa_code ?? accountFor(client, tenantId, 'bank')
}

// ── Products & stock ──────────────────────────────────────────────────────────

export type StockLine = { productId?: number | null; productName: string; qty: number; unit?: string }

type ResolvedProduct = { id: number; code: string; name: string; type: string; purchasePrice: number; stockQty: number }

/** Match a line to a product by id, else by exact name (case-insensitive). */
async function resolveProduct(client: PoolClient, tenantId: number, line: StockLine): Promise<ResolvedProduct | null> {
  const select = `SELECT id, code, name, type, purchase_price, stock_qty FROM products WHERE tenant_id = $1 AND `
  const { rows } = line.productId
    ? await client.query(`${select} id = $2`, [tenantId, line.productId])
    : await client.query(`${select} LOWER(name) = LOWER($2) AND deleted_at IS NULL ORDER BY id LIMIT 1`,
        [tenantId, line.productName.trim()])
  const r = rows[0]
  return r ? { id: r.id, code: r.code, name: r.name, type: r.type,
               purchasePrice: Number(r.purchase_price), stockQty: Number(r.stock_qty) } : null
}

/** Stocked products on the document with their total quantity (one entry per product). */
export async function stockedProducts(client: PoolClient, tenantId: number, lines: StockLine[]) {
  const byId = new Map<number, { product: ResolvedProduct; qty: number; unit: string }>()
  for (const line of lines) {
    const qty = Math.abs(Number(line.qty) || 0)
    if (!qty) continue
    const product = await resolveProduct(client, tenantId, line)
    if (!product || product.type === 'Service') continue
    const entry = byId.get(product.id) ?? { product, qty: 0, unit: line.unit ?? 'Nos' }
    entry.qty += qty
    byId.set(product.id, entry)
  }
  return [...byId.values()]
}

/**
 * Move stock out for a delivery or a direct invoice. Idempotent per document.
 * Stock may go negative — that is reported on the inventory page rather than
 * hidden, so a later cancellation always returns exactly what was taken.
 */
export async function postStockOut(
  client: PoolClient, tenantId: number, refNo: string, date: string, branchCode: string,
  lines: StockLine[], fromLocationId?: number | null,
) {
  const { rowCount: done } = await client.query(
    `SELECT 1 FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2 AND type = 'Sales Delivery' LIMIT 1`,
    [tenantId, refNo])
  if (done) return

  for (const { product, qty, unit } of await stockedProducts(client, tenantId, lines)) {
    await client.query(
      `INSERT INTO stock_movements
         (tenant_id, mov_no, date, type, product_id, product_code, product_name,
          unit, qty, unit_cost, total_cost, from_location_id, reference_no, branch_code)
       VALUES ($1,$2,$3,'Sales Delivery',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [tenantId, `SM-${refNo}-${product.id}`.slice(0, 40), date, product.id, product.code, product.name,
       unit, qty, product.purchasePrice, round2(product.purchasePrice * qty),
       fromLocationId ?? null, refNo, branchCode ?? ''])
    await client.query(
      `UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2 AND tenant_id = $3`,
      [qty, product.id, tenantId])
  }
}

/** Return the stock taken by a delivery / direct invoice (on cancellation). */
export async function reverseStockOut(client: PoolClient, tenantId: number, refNo: string) {
  const { rows } = await client.query(
    `DELETE FROM stock_movements
      WHERE tenant_id = $1 AND reference_no = $2 AND type = 'Sales Delivery'
      RETURNING product_id, qty`,
    [tenantId, refNo])
  for (const row of rows) {
    if (!row.product_id) continue
    await client.query(
      `UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3`,
      [Number(row.qty), row.product_id, tenantId])
  }
}

/**
 * Goods returned by the customer on a credit note: 'Sales Return' stock in, valued at what the sale
 * took out (the invoice's / delivery's own movements, `saleRefs`), else the current purchase price.
 * The cost goes back from COGS to Inventory on its own voucher CNR-<cnNo>. Idempotent per credit note.
 */
export async function postSalesReturn(
  client: PoolClient, tenantId: number, cnNo: string, date: string, branchCode: string,
  lines: StockLine[], saleRefs: string[],
) {
  const { rowCount: done } = await client.query(
    `SELECT 1 FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2 AND type = 'Sales Return' LIMIT 1`,
    [tenantId, cnNo])
  if (done) return
  const { rows: sold } = saleRefs.length ? await client.query<{ product_id: number; cost: number }>(
    `SELECT product_id, (SUM(total_cost) / NULLIF(SUM(qty), 0))::float AS cost FROM stock_movements
      WHERE tenant_id = $1 AND reference_no = ANY($2) AND type = 'Sales Delivery' GROUP BY product_id`,
    [tenantId, saleRefs]) : { rows: [] }
  const saleCost = new Map(sold.map(r => [Number(r.product_id), Number(r.cost) || 0]))
  let value = 0
  for (const { product, qty, unit } of await stockedProducts(client, tenantId, lines)) {
    const cost = round2(saleCost.get(product.id) ?? product.purchasePrice)
    await client.query(
      `INSERT INTO stock_movements
         (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost, reference_no, branch_code)
       VALUES ($1,$2,$3,'Sales Return',$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [tenantId, `SR-${cnNo}-${product.id}`.slice(0, 40), date, product.id, product.code, product.name,
       unit, qty, cost, round2(cost * qty), cnNo, branchCode ?? ''])
    await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3', [qty, product.id, tenantId])
    value += cost * qty
  }
  value = round2(value)
  if (value <= 0.001) return
  await postVoucher(client, tenantId, `CNR-${cnNo}`, date, branchCode, [
    { coaCode: await accountFor(client, tenantId, 'inventory'), debit: value, credit: 0, narration: `Goods returned — ${cnNo}` },
    { coaCode: await accountFor(client, tenantId, 'cogs'),      debit: 0, credit: value, narration: `COGS reversed — ${cnNo}` },
  ])
}

/** Take back a credit note's returned goods (credit note cancelled), with their COGS voucher */
export async function reverseSalesReturn(client: PoolClient, tenantId: number, cnNo: string, date: string, branchCode: string) {
  const { rows } = await client.query(
    `DELETE FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2 AND type = 'Sales Return' RETURNING product_id, qty`,
    [tenantId, cnNo])
  for (const row of rows) {
    if (row.product_id) await client.query('UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2 AND tenant_id = $3', [Number(row.qty), row.product_id, tenantId])
  }
  if (await isVoucherOpen(client, tenantId, `CNR-${cnNo}`)) await reverseVoucher(client, tenantId, `CNR-${cnNo}`, date, branchCode)
}

export async function hasStockOut(client: PoolClient, tenantId: number, refNo: string) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM stock_movements WHERE tenant_id = $1 AND reference_no = $2 AND type = 'Sales Delivery' LIMIT 1`,
    [tenantId, refNo])
  return !!rowCount
}

// ── Invoice ledger ────────────────────────────────────────────────────────────

/**
 * Book a sales invoice:
 *   DR Receivable  grandTotal
 *   CR Revenue     grandTotal − tax   (net of discounts, any tax mode)
 *   CR GST Payable tax
 *   DR COGS / CR Inventory at purchase cost of stocked goods
 */
export async function postInvoiceLedger(
  client: PoolClient, tenantId: number, invoiceNo: string, date: string, branchCode: string,
  grandTotal: number, totalTax: number, lines: StockLine[], gstType?: unknown,
) {
  const cogs = (await stockedProducts(client, tenantId, lines))
    .reduce((s, { product, qty }) => s + product.purchasePrice * qty, 0)

  const [ar, revenue] = [await accountFor(client, tenantId, 'receivable'), await accountFor(client, tenantId, 'revenue')]
  const out: Line[] = [
    { coaCode: ar,      debit: grandTotal, credit: 0, narration: `Sales Invoice ${invoiceNo}` },
    { coaCode: revenue, debit: 0, credit: grandTotal - totalTax, narration: `Sales Revenue ${invoiceNo}` },
  ]
  out.push(...await gstLines(client, tenantId, totalTax, gstType, 'credit', invoiceNo))
  if (cogs > 0.001) {
    out.push({ coaCode: await accountFor(client, tenantId, 'cogs'),      debit: cogs, credit: 0, narration: `COGS ${invoiceNo}` })
    out.push({ coaCode: await accountFor(client, tenantId, 'inventory'), debit: 0, credit: cogs, narration: `Inventory reduction ${invoiceNo}` })
  }
  await postVoucher(client, tenantId, `SINV-${invoiceNo}`, date, branchCode, out)
}

// ── Payments: invoice receipts & credit note refunds ──────────────────────────

/**
 * Receipt / refund vouchers are numbered RCPT-<doc>, RCPT-<doc>-2, … so an
 * invoice can be paid, un-paid (reversed) and paid again.
 */
export async function openPaymentVoucher(client: PoolClient, tenantId: number, prefix: string) {
  const { rows } = await client.query<{ voucher_no: string }>(
    `SELECT DISTINCT voucher_no FROM ledger_entries
      WHERE tenant_id = $1 AND (voucher_no = $2 OR voucher_no LIKE $2 || '-%')`,
    [tenantId, prefix])
  for (const { voucher_no } of rows) {
    if (await isVoucherOpen(client, tenantId, voucher_no)) return { open: voucher_no, next: '' }
  }
  return { open: null, next: rows.length ? `${prefix}-${rows.length + 1}` : prefix }
}

/** What was already received against the invoice before it is marked Paid: advances (ADV-<no>) still in the books */
async function advancesOn(client: PoolClient, tenantId: number, invoiceNo: string): Promise<number> {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(e.credit - e.debit), 0)::float AS amt FROM ledger_entries e
      WHERE e.tenant_id = $1 AND e.voucher_no = 'ADV-' || $2 AND e.coa_code = $3
        AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.tenant_id = e.tenant_id AND r.voucher_no = 'REV-' || e.voucher_no)`,
    [tenantId, invoiceNo, await accountFor(client, tenantId, 'receivable')])
  return round2(Math.max(0, Number(rows[0]?.amt ?? 0)))
}

/**
 * Customer paid what is left on the invoice: DR Cash, CR Receivable.
 * Left = invoice total − advances already booked − credit notes still open (Issued) against it.
 * Those credit notes are marked as used by this receipt (applied_voucher), so the same credit
 * can't later be refunded in cash as well.
 */
export async function postInvoiceReceipt(
  client: PoolClient, tenantId: number, invoiceNo: string, date: string, branchCode: string, grandTotal: number,
  /** How it was paid (a POS bill: { Cash: 680, UPI: 500 }) — each part to its own account; none = all to cash */
  paidWith?: { method: string; amount: number }[],
  /** The cash / bank account it came into (Record payment) — used when not paid by POS methods */
  into?: string,
) {
  const { open, next } = await openPaymentVoucher(client, tenantId, `RCPT-${invoiceNo}`)
  if (open) return
  const advance = await advancesOn(client, tenantId, invoiceNo)
  const { rows: notes } = await client.query<{ id: number; cn_no: string; amount: string }>(
    `SELECT n.id, n.cn_no, n.amount FROM credit_notes n JOIN sales_invoices s ON s.id = n.sinv_id AND s.tenant_id = n.tenant_id
      WHERE n.tenant_id = $1 AND s.sinv_no = $2 AND n.deleted_at IS NULL AND n.status = 'Issued' AND n.applied_voucher IS NULL
      ORDER BY n.id FOR UPDATE OF n`, [tenantId, invoiceNo])
  const credit = round2(notes.reduce((s, n) => s + Number(n.amount), 0))
  const amount = round2(Math.max(0, grandTotal - advance - credit))
  if (notes.length) await client.query('UPDATE credit_notes SET applied_voucher = $2 WHERE id = ANY($1)', [notes.map(n => n.id), next])
  if (amount <= 0) return
  const less = [credit > 0 && `less ${notes.map(n => n.cn_no).join(', ')} ₹${credit}`, advance > 0 && `less advance ₹${advance}`].filter(Boolean).join(', ')
  const narration = `Payment received — ${invoiceNo}${less ? ` (${less})` : ''}`
  // The money side: cash for cash, the bank for card / UPI — split in proportion when the receipt is less than the bill
  const parts = (paidWith ?? []).filter(p => p.amount > 0)
  const paid = parts.reduce((s, p) => s + p.amount, 0)
  const debit = new Map<string, number>()
  if (paid > 0) {
    let left = amount
    for (const [i, p] of parts.entries()) {
      const share = i === parts.length - 1 ? round2(left) : round2(amount * p.amount / paid)
      left = round2(left - share)
      const code = await receiptAccount(client, tenantId, p.method)
      debit.set(code, round2((debit.get(code) ?? 0) + share))
    }
  } else debit.set(into || await accountFor(client, tenantId, 'cash'), amount)
  await postVoucher(client, tenantId, next, date, branchCode, [
    ...[...debit].map(([coaCode, v]) => ({ coaCode, debit: v, credit: 0, narration })),
    { coaCode: await accountFor(client, tenantId, 'receivable'), debit: 0, credit: amount, narration },
  ])
}

/** Undo the invoice's open receipt (invoice moved back from Paid); its credit notes are free again. */
export async function reverseInvoiceReceipt(client: PoolClient, tenantId: number, invoiceNo: string, date: string, branchCode: string) {
  const { open } = await openPaymentVoucher(client, tenantId, `RCPT-${invoiceNo}`)
  if (open) await reverseVoucher(client, tenantId, open, date, branchCode)
  await client.query(
    `UPDATE credit_notes SET applied_voucher = NULL
      WHERE tenant_id = $1 AND (applied_voucher = 'RCPT-' || $2 OR applied_voucher LIKE 'RCPT-' || $2 || '-%')`,
    [tenantId, invoiceNo])
}

// ── Credit notes ──────────────────────────────────────────────────────────────

/** Credit note issued: DR Revenue (net) + DR GST Payable, CR Receivable. */
export async function postCreditNoteLedger(
  client: PoolClient, tenantId: number, cnNo: string, date: string, branchCode: string,
  grandTotal: number, totalTax: number, gstType?: unknown,
) {
  const out: Line[] = [
    { coaCode: await accountFor(client, tenantId, 'revenue'),    debit: grandTotal - totalTax, credit: 0, narration: `Credit Note ${cnNo} — revenue reversal` },
    { coaCode: await accountFor(client, tenantId, 'receivable'), debit: 0, credit: grandTotal, narration: `Credit Note ${cnNo} — receivable reduction` },
    ...await gstLines(client, tenantId, totalTax, gstType, 'debit', `reversal — Credit Note ${cnNo}`),
  ]
  await postVoucher(client, tenantId, `CN-${cnNo}`, date, branchCode, out)
}

/** Credit refunded to the customer: DR Receivable, CR Cash / Bank (the account it was paid from). */
export async function postCreditNoteRefund(
  client: PoolClient, tenantId: number, cnNo: string, date: string, branchCode: string, amount: number, from?: string,
) {
  if (amount <= 0) return
  const { open, next } = await openPaymentVoucher(client, tenantId, `RFND-${cnNo}`)
  if (open) return
  await postVoucher(client, tenantId, next, date, branchCode, [
    { coaCode: await accountFor(client, tenantId, 'receivable'), debit: amount, credit: 0, narration: `Refund paid — ${cnNo}` },
    { coaCode: from || await accountFor(client, tenantId, 'cash'), debit: 0, credit: amount, narration: `Refund paid — ${cnNo}` },
  ])
}

export async function reverseCreditNoteRefund(client: PoolClient, tenantId: number, cnNo: string, date: string, branchCode: string) {
  const { open } = await openPaymentVoucher(client, tenantId, `RFND-${cnNo}`)
  if (open) await reverseVoucher(client, tenantId, open, date, branchCode)
}

// ── Customer credit ───────────────────────────────────────────────────────────

/**
 * Block booking an unpaid invoice that would take the customer over their
 * credit limit (0 = no limit). Outstanding = booked unpaid invoices − open credit notes.
 */
export async function assertWithinCreditLimit(
  client: PoolClient, tenantId: number, customerId: unknown, amount: number, excludeInvoiceId: number | null,
) {
  if (!customerId || amount <= 0) return
  const { rows } = await client.query(
    `SELECT c.name, c.credit_limit,
            COALESCE((SELECT SUM(i.grand_total) FROM sales_invoices i
                       WHERE i.tenant_id = c.tenant_id AND i.customer_id = c.id AND i.deleted_at IS NULL
                         AND i.status IN ('Posted','Overdue') AND ($3::int IS NULL OR i.id <> $3)), 0)
          - COALESCE((SELECT SUM(n.amount) FROM credit_notes n
                       WHERE n.tenant_id = c.tenant_id AND n.customer_id = c.id AND n.deleted_at IS NULL
                         AND n.status = 'Issued'), 0) AS outstanding
       FROM customers c WHERE c.id = $1 AND c.tenant_id = $2`,
    [customerId, tenantId, excludeInvoiceId])
  const c = rows[0]
  const limit = Number(c?.credit_limit ?? 0)
  if (!c || limit <= 0) return
  const outstanding = Math.max(0, Number(c.outstanding))
  if (outstanding + amount > limit + 0.01) {
    const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    throw new RuleError(
      `${c.name} would exceed their credit limit of ${inr(limit)}: ${inr(outstanding)} already outstanding + ${inr(amount)} on this invoice. ` +
      `Collect payment, raise the limit, or mark this invoice Paid.`)
  }
}
