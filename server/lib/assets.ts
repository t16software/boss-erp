/**
 * Asset Management engine — depreciation, capitalisation and disposal.
 *
 *   Capitalise   CAP-<code>   Dr asset account (category) / Cr paid-from account (bank, cash, payable)
 *   Depreciate   DEP…         Dr Depreciation / Cr Accumulated Depreciation, one voucher per run, per branch
 *                             SLM: (cost − salvage) ÷ life, pro-rata by days; WDV: book value × rate, pro-rata by days;
 *                             never below salvage value. Each asset continues from the day after depreciated_upto.
 *   Undo run     REV-DEP…     latest run only, while none of its assets moved on (disposed / depreciated again)
 *   Dispose      DSP-<code>   catch-up depreciation to the disposal date, then
 *                             Dr proceeds + Accumulated Depreciation, Cr asset cost, gain / loss to Income / Expense
 */
import type { PoolClient } from 'pg'
import { RuleError, addDays, nextDocNo, sqlDate } from './sales-rules.js'
import { accountFor, findAccount, round2 as r2 } from './sales-effects.js'
import { checkLines, checkPostable, insertLines, voucherNoTaken, type JournalLine } from './journal.js'

type Q = Pick<PoolClient, 'query'>
type J = Record<string, any>   // eslint-disable-line @typescript-eslint/no-explicit-any
const num = (v: unknown) => Number(v) || 0

/** Statuses of an asset still owned (depreciates, can be moved, edited or disposed) */
export const LIVE_STATUSES = ['Active', 'In Maintenance', 'Idle'] as const
export const isLive = (status: unknown) => (LIVE_STATUSES as readonly string[]).includes(String(status))
export const LIVE_SQL = `status IN ('Active','In Maintenance','Idle')`

// ── Dates (YYYY-MM-DD, UTC arithmetic so time zones can't shift a day) ──────────
const toUtc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
export { addDays }
/** A real calendar date in YYYY-MM-DD (rejects 2025-02-30, which Date.parse would roll over) */
export const isRealDate = (v: unknown) => {
  const s = String(v ?? '').trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(toUtc(s)).toISOString().slice(0, 10) === s
}
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000) + 1   // inclusive
/** 31 March that ends the Indian financial year containing d */
export const fyEnd = (d: string) => `${+d.slice(5, 7) >= 4 ? +d.slice(0, 4) + 1 : +d.slice(0, 4)}-03-31`
export const fyStart = (d: string) => `${+fyEnd(d).slice(0, 4) - 1}-04-01`
const fyLabel = (d: string) => { const y = +fyEnd(d).slice(0, 4); return `FY ${y - 1}-${String(y).slice(2)}` }

// ── Categories ──────────────────────────────────────────────────────────────────
/** Companies Act 2013 Schedule II useful lives, with the matching WDV rates (5% residual) */
const DEFAULT_CATEGORIES: { name: string; method: 'SLM' | 'WDV' | 'NONE'; life: number; wdv: number; salvage: number; patterns: string[] }[] = [
  { name: 'Plant & Machinery',    method: 'SLM',  life: 180, wdv: 18.10, salvage: 5, patterns: ['%plant%machinery%', '%machinery%'] },
  { name: 'Computers & IT',       method: 'SLM',  life: 36,  wdv: 63.16, salvage: 5, patterns: ['%computer%', '%office equipment%'] },
  { name: 'Office Equipment',     method: 'SLM',  life: 60,  wdv: 45.07, salvage: 5, patterns: ['%office equipment%'] },
  { name: 'Furniture & Fixtures', method: 'SLM',  life: 120, wdv: 25.89, salvage: 5, patterns: ['%furniture%'] },
  { name: 'Vehicles',             method: 'SLM',  life: 96,  wdv: 31.23, salvage: 5, patterns: ['%vehicle%', '%motor car%'] },
  { name: 'Buildings',            method: 'SLM',  life: 360, wdv: 9.50,  salvage: 5, patterns: ['%building%'] },
  { name: 'Land',                 method: 'NONE', life: 0,   wdv: 0,     salvage: 0, patterns: ['%land%'] },
  { name: 'Other Assets',         method: 'SLM',  life: 60,  wdv: 45.07, salvage: 5, patterns: ['%other fixed asset%'] },
]

/** First use: give the organisation the standard categories, linked to its matching COA accounts */
export async function ensureCategories(db: PoolClient, tenantId: number) {
  const { rowCount } = await db.query('SELECT 1 FROM asset_categories WHERE tenant_id = $1 LIMIT 1', [tenantId])
  if (rowCount) return
  for (const c of DEFAULT_CATEGORIES) {
    let coa = ''
    for (const p of c.patterns) { coa = (await findAccount(db, tenantId, 'Asset', p)) ?? ''; if (coa) break }
    await db.query(
      `INSERT INTO asset_categories (tenant_id, name, method, useful_life_months, wdv_rate_pct, salvage_pct, asset_coa_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant_id, name) DO NOTHING`,
      [tenantId, c.name, c.method, c.life, c.wdv, c.salvage, coa])
  }
}

// ── Depreciation maths ──────────────────────────────────────────────────────────
export type DepAsset = { cost: unknown; salvage_value: unknown; accum_dep: unknown; method: string; useful_life_months: unknown; wdv_rate_pct: unknown; in_use_date: unknown; depreciated_upto: unknown }
export type DepCalc = { from: string; to: string; days: number; opening: number; amount: number; closing: number }

/** Depreciation from the day after the asset was last depreciated up to `upto` (null when nothing is due) */
export function calcDepreciation(a: DepAsset, upto: string, accumOverride?: number): DepCalc | null {
  const last = a.depreciated_upto ? sqlDate(a.depreciated_upto) : ''
  const from = last ? addDays(last, 1) : sqlDate(a.in_use_date)
  if (!from || from > upto) return null
  const cost = num(a.cost), salvage = Math.min(num(a.salvage_value), cost)
  const accum = accumOverride ?? num(a.accum_dep)
  const opening = r2(cost - accum)
  const room = Math.max(0, r2(opening - salvage))
  const days = daysBetween(from, upto)
  let amount = 0
  if (a.method === 'SLM' && num(a.useful_life_months) > 0) amount = (cost - salvage) * 12 / num(a.useful_life_months) * days / 365
  else if (a.method === 'WDV' && num(a.wdv_rate_pct) > 0) amount = opening * num(a.wdv_rate_pct) / 100 * days / 365
  amount = r2(Math.min(Math.max(amount, 0), room))
  return { from, to: upto, days, opening, amount, closing: r2(opening - amount) }
}

/** Depreciation per financial year: what was charged here, then a projection to the end of the asset's life */
export function projectSchedule(a: DepAsset & { opening_dep?: unknown }, history: J[]) {
  const rows: { period: string; from: string; to: string; opening: number; amount: number; closing: number; posted: boolean; voucherNo: string }[] =
    history.map(h => ({ period: fyLabel(sqlDate(h.period_to)), from: sqlDate(h.period_from), to: sqlDate(h.period_to),
      opening: num(h.opening_value), amount: num(h.amount), closing: num(h.closing_value), posted: true, voucherNo: h.voucher_no }))
  if (a.method === 'NONE') return rows
  let sim = { ...a }, accum = num(a.accum_dep)
  for (let i = 0; i < 60; i++) {
    const last = sim.depreciated_upto ? sqlDate(sim.depreciated_upto) : ''
    const from = last ? addDays(last, 1) : sqlDate(sim.in_use_date)
    const to = fyEnd(from)
    const c = calcDepreciation(sim, to, accum)
    if (!c || c.amount <= 0) break
    rows.push({ period: fyLabel(to), from: c.from, to, opening: c.opening, amount: c.amount, closing: c.closing, posted: false, voucherNo: '' })
    accum = r2(accum + c.amount)
    sim = { ...sim, depreciated_upto: to }
  }
  return rows
}


/** What a run up to `upto` would charge, per asset */
export async function previewRun(db: Q, tenantId: number, upto: string) {
  const { rows } = await db.query(
    `SELECT a.*, c.name AS category_name FROM assets a JOIN asset_categories c ON c.id = a.category_id
      WHERE a.tenant_id = $1 AND a.${LIVE_SQL} AND a.method <> 'NONE' ORDER BY a.asset_code`, [tenantId])
  const out = []
  for (const a of rows) {
    const c = calcDepreciation(a, upto)
    if (c && c.amount > 0) out.push({ asset: a, calc: c })
  }
  return out
}

/** `base`, or `base-2`, `base-3`… when an earlier (deleted) asset already used that number in the ledger */
export async function freeVoucherNo(c: Q, tenantId: number, base: string) {
  for (let i = 1; i < 1000; i++) {
    const no = (i === 1 ? base : `${base.slice(0, 36)}-${i}`).slice(0, 40)
    const { rowCount } = await c.query('SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND (voucher_no = $2 OR voucher_no = $3) LIMIT 1', [tenantId, no, `REV-${no}`])
    if (!rowCount) return no
  }
  throw new RuleError(`No free voucher number for ${base}.`)
}

/** Mirror every line of a voucher (debit ↔ credit) under REV-…, keeping each line's branch */
async function reverseKeepingBranch(c: PoolClient, tenantId: number, voucherNo: string, date: string) {
  const { rows } = await c.query('SELECT coa_code, debit, credit, branch_code FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 ORDER BY id', [tenantId, voucherNo])
  if (!rows.length) return
  const lines = rows.map(r => ({ coaCode: r.coa_code, debit: num(r.credit), credit: num(r.debit), branchCode: r.branch_code ?? '', narration: `Reversal of ${voucherNo}` }))
  await checkPostable(tenantId, date, lines, c)
  if (await voucherNoTaken(c, tenantId, `REV-${voucherNo}`)) return
  await insertLines(c, tenantId, `REV-${voucherNo}`, date, lines)
}
export { reverseKeepingBranch }

async function postJournal(c: PoolClient, tenantId: number, voucherNo: string, date: string, raw: JournalLine[]) {
  const lines = checkLines(raw.filter(l => l.debit > 0.004 || l.credit > 0.004))
  await checkPostable(tenantId, date, lines, c)
  if (await voucherNoTaken(c, tenantId, voucherNo)) throw new RuleError(`Voucher ${voucherNo} is already in the ledger.`)
  await insertLines(c, tenantId, voucherNo, date, lines)
}

export async function postRun(c: PoolClient, tenantId: number, upto: string, today: string, who: string) {
  if (upto > today) throw new RuleError('Depreciation can only be charged up to today.')
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`asset_dep:${tenantId}`])
  const items = await previewRun(c, tenantId, upto)
  if (!items.length) throw new RuleError('No depreciation is due up to this date.')
  const runNo = await nextDocNo(c, 'asset_dep_runs', 'run_no', tenantId, '', 'DEP')
  const dep = await accountFor(c, tenantId, 'depExpense'), acc = await accountFor(c, tenantId, 'accumDep')
  const byBranch = new Map<string, number>()
  for (const { asset, calc } of items) byBranch.set(asset.branch_code ?? '', r2((byBranch.get(asset.branch_code ?? '') ?? 0) + calc.amount))
  const lines: JournalLine[] = []
  for (const [branchCode, amt] of byBranch) {
    const narration = `Depreciation up to ${upto}${branchCode ? ` — ${branchCode}` : ''}`
    lines.push({ coaCode: dep, debit: amt, credit: 0, branchCode, narration }, { coaCode: acc, debit: 0, credit: amt, branchCode, narration })
  }
  await postJournal(c, tenantId, runNo, upto, lines)
  const total = r2(items.reduce((s, i) => s + i.calc.amount, 0))
  const { rows: [run] } = await c.query(
    `INSERT INTO asset_dep_runs (tenant_id, run_no, period_to, total, asset_count, voucher_no, created_by) VALUES ($1,$2,$3,$4,$5,$2,$6) RETURNING *`,
    [tenantId, runNo, upto, total, items.length, who])
  for (const { asset, calc } of items) {
    await c.query(
      `INSERT INTO asset_depreciation (tenant_id, asset_id, run_id, period_from, period_to, prev_upto, opening_value, amount, closing_value, voucher_no)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [tenantId, asset.id, run.id, calc.from, calc.to, asset.depreciated_upto, calc.opening, calc.amount, calc.closing, runNo])
    await c.query('UPDATE assets SET accum_dep = accum_dep + $3, depreciated_upto = $4, updated_at = NOW() WHERE tenant_id = $1 AND id = $2', [tenantId, asset.id, calc.amount, upto])
  }
  return run
}

export async function undoRun(c: PoolClient, tenantId: number, runId: number) {
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`asset_dep:${tenantId}`])
  const { rows: [run] } = await c.query(`SELECT * FROM asset_dep_runs WHERE tenant_id = $1 AND id = $2`, [tenantId, runId])
  if (!run || run.status !== 'Posted') throw new RuleError('This run is not posted.')
  const { rows: [latest] } = await c.query(`SELECT id FROM asset_dep_runs WHERE tenant_id = $1 AND status = 'Posted' ORDER BY id DESC LIMIT 1`, [tenantId])
  if (latest?.id !== run.id) throw new RuleError('Only the latest depreciation run can be undone. Undo the later runs first.')
  const { rows: items } = await c.query(
    `SELECT d.*, a.asset_code, a.status, a.depreciated_upto AS asset_upto FROM asset_depreciation d JOIN assets a ON a.id = d.asset_id WHERE d.run_id = $1`, [run.id])
  for (const d of items) {
    if (!isLive(d.status) || sqlDate(d.asset_upto) !== sqlDate(d.period_to))
      throw new RuleError(`${d.asset_code} has been disposed or depreciated again since this run, so the run can't be undone.`)
  }
  await reverseKeepingBranch(c, tenantId, run.voucher_no, sqlDate(run.period_to))
  for (const d of items)
    await c.query('UPDATE assets SET accum_dep = accum_dep - $3, depreciated_upto = $4, updated_at = NOW() WHERE tenant_id = $1 AND id = $2', [tenantId, d.asset_id, num(d.amount), d.prev_upto])
  await c.query('DELETE FROM asset_depreciation WHERE run_id = $1', [run.id])
  await c.query(`UPDATE asset_dep_runs SET status = 'Reversed' WHERE id = $1`, [run.id])
}

// ── Purchase ────────────────────────────────────────────────────────────────────
/** The COA account an asset's cost sits in: its category's, else "Other Fixed Assets" */
export async function assetAccount(c: PoolClient, tenantId: number, categoryId: number) {
  const { rows: [cat] } = await c.query('SELECT asset_coa_code FROM asset_categories WHERE tenant_id = $1 AND id = $2', [tenantId, categoryId])
  if (cat?.asset_coa_code) {
    const { rowCount } = await c.query('SELECT 1 FROM coa_accounts WHERE tenant_id = $1 AND code = $2 AND active', [tenantId, cat.asset_coa_code])
    if (rowCount) return cat.asset_coa_code as string
  }
  return accountFor(c, tenantId, 'fixedAssets')
}

export async function capitalise(c: PoolClient, tenantId: number, a: J, paidFrom: string) {
  const voucherNo = await freeVoucherNo(c, tenantId, `CAP-${a.asset_code}`.slice(0, 40))
  const narration = `Purchase of ${a.name}${a.vendor_name ? ` from ${a.vendor_name}` : ''}${a.invoice_no ? ` (inv ${a.invoice_no})` : ''}`
  await postJournal(c, tenantId, voucherNo, sqlDate(a.purchase_date), [
    { coaCode: a.asset_coa_code, debit: num(a.cost), credit: 0, branchCode: a.branch_code, narration },
    { coaCode: paidFrom, debit: 0, credit: num(a.cost), branchCode: a.branch_code, narration },
  ])
  await c.query('UPDATE assets SET purchase_voucher = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, a.id, voucherNo])
  return voucherNo
}

// ── Disposal ────────────────────────────────────────────────────────────────────
export async function dispose(c: PoolClient, tenantId: number, assetId: number, o: { date: string; amount: number; receivedIn: string; writeOff: boolean; notes: string }, today: string) {
  // Same lock as depreciation runs, so a run and a disposal can't both charge the same period
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`asset_dep:${tenantId}`])
  const { rows: [a] } = await c.query('SELECT * FROM assets WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, assetId])
  if (!a) throw new RuleError('Not found.')
  if (!isLive(a.status)) throw new RuleError('This asset is already disposed.')
  if (o.date > today) throw new RuleError('The disposal date can\'t be in the future.')
  if (o.date < sqlDate(a.purchase_date)) throw new RuleError('The disposal date is before the purchase date.')
  if (a.depreciated_upto && o.date < sqlDate(a.depreciated_upto)) throw new RuleError(`Depreciation is already charged up to ${sqlDate(a.depreciated_upto)} — choose that date or later.`)
  const amount = o.writeOff ? 0 : r2(o.amount)
  if (amount < 0) throw new RuleError('Sale amount can\'t be negative.')
  if (amount > 0 && !o.receivedIn) throw new RuleError('Choose the account the sale money was received in.')

  const voucherNo = await freeVoucherNo(c, tenantId, `DSP-${a.asset_code}`.slice(0, 40))
  const lines: JournalLine[] = []
  const br = a.branch_code ?? ''
  const catchUp = a.method === 'NONE' ? null : calcDepreciation(a, o.date)
  let accum = num(a.accum_dep)
  if (catchUp && catchUp.amount > 0) {
    const n = `Depreciation to disposal — ${a.asset_code}`
    lines.push({ coaCode: await accountFor(c, tenantId, 'depExpense'), debit: catchUp.amount, credit: 0, branchCode: br, narration: n },
               { coaCode: await accountFor(c, tenantId, 'accumDep'), debit: 0, credit: catchUp.amount, branchCode: br, narration: n })
    await c.query(
      `INSERT INTO asset_depreciation (tenant_id, asset_id, run_id, period_from, period_to, prev_upto, opening_value, amount, closing_value, voucher_no)
       VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9)`,
      [tenantId, a.id, catchUp.from, catchUp.to, a.depreciated_upto, catchUp.opening, catchUp.amount, catchUp.closing, voucherNo])
    accum = r2(accum + catchUp.amount)
  }
  const cost = num(a.cost), book = r2(cost - accum), gain = r2(amount - book)
  const n = `${o.writeOff ? 'Write-off' : 'Sale'} of ${a.asset_code} ${a.name}`
  if (amount > 0) lines.push({ coaCode: o.receivedIn, debit: amount, credit: 0, branchCode: br, narration: n })
  if (accum > 0) lines.push({ coaCode: await accountFor(c, tenantId, 'accumDep'), debit: accum, credit: 0, branchCode: br, narration: n })
  if (cost > 0) lines.push({ coaCode: a.asset_coa_code || await accountFor(c, tenantId, 'fixedAssets'), debit: 0, credit: cost, branchCode: br, narration: n })
  if (gain > 0) lines.push({ coaCode: await accountFor(c, tenantId, 'assetGain'), debit: 0, credit: gain, branchCode: br, narration: n })
  if (gain < 0) lines.push({ coaCode: await accountFor(c, tenantId, 'assetLoss'), debit: -gain, credit: 0, branchCode: br, narration: n })
  if (lines.filter(l => l.debit > 0.004 || l.credit > 0.004).length >= 2) await postJournal(c, tenantId, voucherNo, o.date, lines)

  const { rows: [out] } = await c.query(
    `UPDATE assets SET status = $3, accum_dep = $4, depreciated_upto = $5, disposal_date = $5, disposal_amount = $6, disposal_gain = $7,
            disposal_voucher = $8, disposal_notes = $9, updated_at = NOW() WHERE tenant_id = $1 AND id = $2 RETURNING *`,
    [tenantId, a.id, o.writeOff ? 'Written Off' : 'Disposed', accum, o.date, amount, gain, cost > 0 ? voucherNo : '', o.notes])
  return out
}

// ── Transfer ────────────────────────────────────────────────────────────────────
/**
 * Moving an asset to another branch moves its cost and accumulated depreciation with it in the
 * ledger, so branch balance sheets stay right: TRF-… Dr asset (to) / Cr asset (from),
 * Dr Accumulated Depreciation (from) / Cr Accumulated Depreciation (to).
 */
export async function postBranchTransfer(c: PoolClient, tenantId: number, a: J, fromBranch: string, toBranch: string, date: string) {
  if (fromBranch === toBranch) return ''
  const cost = r2(num(a.cost)), accum = r2(num(a.accum_dep))
  if (cost <= 0) return ''
  const n = `Transfer of ${a.asset_code} ${fromBranch || '—'} → ${toBranch || '—'}`
  const assetCoa = a.asset_coa_code || await accountFor(c, tenantId, 'fixedAssets')
  const lines: JournalLine[] = [
    { coaCode: assetCoa, debit: cost, credit: 0, branchCode: toBranch, narration: n },
    { coaCode: assetCoa, debit: 0, credit: cost, branchCode: fromBranch, narration: n },
  ]
  if (accum > 0) {
    const acc = await accountFor(c, tenantId, 'accumDep')
    lines.push({ coaCode: acc, debit: accum, credit: 0, branchCode: fromBranch, narration: n }, { coaCode: acc, debit: 0, credit: accum, branchCode: toBranch, narration: n })
  }
  const voucherNo = await freeVoucherNo(c, tenantId, `TRF-${a.asset_code}`.slice(0, 40))
  await postJournal(c, tenantId, voucherNo, date, lines)
  return voucherNo
}
