/**
 * Books of account — Accounts → Trial Balance, Day Book, Cash Flow, Bank Reconciliation (/api/books/…).
 *
 *   GET /trial-balance?from&to&branch        every account: opening, period debit / credit, closing (Dr / Cr)
 *   GET /day-book?from&to&branch&type&q&page  every voucher of the period with its lines
 *   GET /cash-flow?from&to&branch            cash & bank in / out by operating, investing and financing activity
 *   GET /bank-reco/accounts                  the bank / cash ledgers that can be reconciled
 *   GET /bank-reco?account&from&to           book vs bank: postings with their bank date, the reconciliation statement
 *   PUT /bank-reco/clear                     { entryIds, clearedOn | null } — set / remove the bank date
 *   POST /bank-reco/import                   { account, lines: [{ date, description, ref, withdrawal, deposit }] }
 *                                            — matches statement lines to uncleared postings (same amount and side,
 *                                            within 10 days); the rest come back unmatched
 * Amounts in a trial balance are "debit positive": an account with a credit balance shows on the Cr side.
 */
import { Router, type Request } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { RuleError } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)

type Row = Record<string, unknown>
const num = (v: unknown) => Number(v) || 0
const r2 = (n: number) => Math.round(n * 100) / 100
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const BR = (n: number, col = 'e.branch_code') => `($${n} = '' OR ${col} = $${n})`

/** from / to (default: this financial year to today), branch */
function range(req: Request) {
  const qs = req.query as Record<string, unknown>
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7))
  const fyStart = `${m >= 4 ? y : y - 1}-04-01`
  const from = DATE_RE.test(String(qs.from)) ? String(qs.from) : fyStart
  const to = DATE_RE.test(String(qs.to)) ? String(qs.to) : today
  if (from > to) throw new RuleError('The From date is after the To date.')
  return { from, to, branch: String(qs.branch ?? '').trim().slice(0, 20), tenant: req.user!.tenantId }
}

/** What kind of voucher a number is (from its prefix) */
const KINDS: [RegExp, string][] = [
  [/^SINV/i, 'Sales'], [/^PINV/i, 'Purchase'], [/^CN/i, 'Credit Note'], [/^DN/i, 'Debit Note'], [/^GRN/i, 'Receipt Note'], [/^DLV/i, 'Delivery Note'],
  [/^POS/i, 'POS Sale'], [/^PV/i, 'Payment'], [/^RV/i, 'Receipt'], [/^CV/i, 'Contra'], [/^JV/i, 'Journal'],
  [/^(DEP|AST)/i, 'Asset'], [/^(PAY|SAL)/i, 'Payroll'],
]
const kindOf = (no: string) => KINDS.find(([re]) => re.test(no))?.[1] ?? 'Journal'

/** Cash and bank ledgers: the "Cash & Bank" group and every ledger a bank account is linked to */
async function cashCodes(tenant: number): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT code FROM coa_accounts WHERE tenant_id = $1 AND (account_group ILIKE 'cash%bank%' OR account_group ILIKE 'cash' OR account_group ILIKE 'bank accounts')
     UNION SELECT coa_code FROM bank_accounts WHERE tenant_id = $1 AND deleted_at IS NULL AND COALESCE(coa_code, '') <> ''`, [tenant]).catch(() => ({ rows: [] as Row[] }))
  return rows.map(r => String(r.code)).filter(Boolean)
}

// ── Trial balance ──────────────────────────────────────────────────────────────
router.get('/trial-balance', async (req, res) => {
  const p = range(req)
  // Income and expense accounts start every financial year (1 April) at nil: the profit or loss of earlier
  // years opens in Retained Earnings instead — the trial balance still balances, and a year's P&L is that year's
  const fyStart = `${Number(p.from.slice(5, 7)) >= 4 ? p.from.slice(0, 4) : Number(p.from.slice(0, 4)) - 1}-04-01`
  // Opening balances are organisation-wide: a branch's trial balance starts from its own postings only
  const { rows } = await pool.query(`
    SELECT a.code, a.name, a.type, a.account_group, a.normal_balance, a.parent_code, a.active,
           CASE WHEN $4 = '' THEN COALESCE(a.opening_balance, 0) * CASE WHEN a.normal_balance = 'Credit' THEN -1 ELSE 1 END ELSE 0 END ob,
           COALESCE(SUM(e.debit - e.credit) FILTER (WHERE e.date < $2 AND (a.type NOT IN ('Income', 'Expense') OR e.date >= $5)), 0) before,
           COALESCE(SUM(e.debit - e.credit) FILTER (WHERE e.date < $5 AND a.type IN ('Income', 'Expense')), 0) earlier_pl,
           COALESCE(SUM(e.debit) FILTER (WHERE e.date BETWEEN $2 AND $3), 0) dr,
           COALESCE(SUM(e.credit) FILTER (WHERE e.date BETWEEN $2 AND $3), 0) cr
      FROM coa_accounts a
      LEFT JOIN ledger_entries e ON e.tenant_id = a.tenant_id AND e.coa_code = a.code AND e.date <= $3 AND ${BR(4)}
     WHERE a.tenant_id = $1
     GROUP BY a.code, a.name, a.type, a.account_group, a.normal_balance, a.parent_code, a.active, a.opening_balance
     ORDER BY a.code`, [p.tenant, p.from, p.to, p.branch, fyStart])
  // Earlier years' profit (credit) / loss (debit) → the retained earnings account (else the first equity account)
  const earlierPl = r2(rows.reduce((s, r) => s + num(r.earlier_pl), 0))
  if (Math.abs(earlierPl) >= 0.005) {
    const leafEquity = rows.filter(r => r.type === 'Equity' && !rows.some(c => c.parent_code === r.code))
    const target = leafEquity.find(r => /retained|reserves? *& *surplus|profit *& *loss/i.test(String(r.name))) ?? leafEquity[0]
    if (target) target.before = num(target.before) + earlierPl
  }
  const accounts = rows.map(r => {
    const opening = r2(num(r.ob) + num(r.before))
    const debit = r2(num(r.dr)), credit = r2(num(r.cr))
    const closing = r2(opening + debit - credit)
    return { code: r.code, name: r.name, type: r.type, group: r.account_group, parentCode: r.parent_code, active: r.active, opening, debit, credit, closing }
  }).filter(a => a.opening || a.debit || a.credit || a.closing)
  const sum = (f: (a: typeof accounts[number]) => number) => r2(accounts.reduce((s, a) => s + f(a), 0))
  const totals = {
    openingDr: sum(a => Math.max(a.opening, 0)), openingCr: sum(a => Math.max(-a.opening, 0)),
    debit: sum(a => a.debit), credit: sum(a => a.credit),
    closingDr: sum(a => Math.max(a.closing, 0)), closingCr: sum(a => Math.max(-a.closing, 0)),
  }
  res.json({ period: p, accounts, totals, difference: r2(totals.closingDr - totals.closingCr), openingDifference: r2(totals.openingDr - totals.openingCr) })
})

// ── Day book ───────────────────────────────────────────────────────────────────
router.get('/day-book', async (req, res) => {
  const p = range(req)
  const qs = req.query as Record<string, unknown>
  const search = String(qs.q ?? '').trim().slice(0, 80)
  const kind = String(qs.type ?? '').trim()
  const page = Math.max(1, Number(qs.page) || 1), size = Math.min(200, Math.max(10, Number(qs.size) || 50))
  const { rows } = await pool.query(`
    SELECT e.id, e.voucher_no, e.date, e.coa_code, a.name AS account, e.debit, e.credit, e.narration, e.branch_code
      FROM ledger_entries e LEFT JOIN coa_accounts a ON a.tenant_id = e.tenant_id AND a.code = e.coa_code
     WHERE e.tenant_id = $1 AND e.date BETWEEN $2 AND $3 AND ${BR(4)}
       -- A search finds whole vouchers: any line matching brings all the voucher's lines
       AND ($5 = '' OR (e.voucher_no, e.date) IN (
             SELECT x.voucher_no, x.date FROM ledger_entries x LEFT JOIN coa_accounts xa ON xa.tenant_id = x.tenant_id AND xa.code = x.coa_code
              WHERE x.tenant_id = $1 AND x.date BETWEEN $2 AND $3
                AND (x.voucher_no ILIKE '%' || $5 || '%' OR x.narration ILIKE '%' || $5 || '%' OR xa.name ILIKE '%' || $5 || '%')))
     ORDER BY e.date, e.voucher_no, e.id`, [p.tenant, p.from, p.to, p.branch, search])
  const map = new Map<string, { voucherNo: string; date: string; kind: string; narration: string; branch: string; amount: number; lines: Row[] }>()
  for (const r of rows) {
    const key = `${String(r.date instanceof Date ? r.date.toISOString().slice(0, 10) : r.date)}|${r.voucher_no}`
    let v = map.get(key)
    if (!v) {
      v = { voucherNo: String(r.voucher_no), date: key.split('|')[0], kind: kindOf(String(r.voucher_no)), narration: String(r.narration ?? ''), branch: String(r.branch_code ?? ''), amount: 0, lines: [] }
      map.set(key, v)
    }
    if (!v.narration && r.narration) v.narration = String(r.narration)
    v.amount = r2(v.amount + num(r.debit))
    v.lines.push({ code: r.coa_code, account: r.account ?? r.coa_code, debit: num(r.debit), credit: num(r.credit) })
  }
  let vouchers = [...map.values()]
  const kinds = [...new Set(vouchers.map(v => v.kind))].sort()
  if (kind) vouchers = vouchers.filter(v => v.kind === kind)
  const total = vouchers.length
  const totals = { debit: r2(vouchers.reduce((s, v) => s + v.amount, 0)) }
  res.json({ period: p, kinds, total, totals, page, size, vouchers: vouchers.slice((page - 1) * size, page * size) })
})

// ── Cash flow (direct method) ──────────────────────────────────────────────────
router.get('/cash-flow', async (req, res) => {
  const p = range(req)
  const cash = await cashCodes(p.tenant)
  if (!cash.length) { res.json({ period: p, cashAccounts: [], opening: 0, closing: 0, sections: [], net: 0 }); return }
  const [{ rows: [ob] }, { rows }] = await Promise.all([
    pool.query(`
      SELECT COALESCE((SELECT SUM(COALESCE(opening_balance, 0)) FROM coa_accounts WHERE tenant_id = $1 AND code = ANY($2) AND $4 = ''), 0)
           + COALESCE((SELECT SUM(debit - credit) FROM ledger_entries e WHERE e.tenant_id = $1 AND e.coa_code = ANY($2) AND e.date < $3 AND ${BR(4)}), 0) AS v`,
      [p.tenant, cash, p.from, p.branch]),
    pool.query(`
      SELECT e.voucher_no, e.date, e.coa_code, e.debit, e.credit, a.name, a.type, a.account_group
        FROM ledger_entries e LEFT JOIN coa_accounts a ON a.tenant_id = e.tenant_id AND a.code = e.coa_code
       WHERE e.tenant_id = $1 AND e.date BETWEEN $2 AND $3 AND ${BR(4)}
         AND (e.voucher_no, e.date) IN (SELECT voucher_no, date FROM ledger_entries x WHERE x.tenant_id = $1 AND x.coa_code = ANY($5) AND x.date BETWEEN $2 AND $3)
       ORDER BY e.date, e.voucher_no`, [p.tenant, p.from, p.to, p.branch, cash]),
  ])
  const activity = (r: Row): 'operating' | 'investing' | 'financing' => {
    const g = String(r.account_group ?? '').toLowerCase(), t = String(r.type ?? '')
    if (/fixed/.test(g)) return 'investing'
    if (t === 'Equity' || (t === 'Liability' && /loan|bank|borrow|overdraft/.test(g))) return 'financing'
    return 'operating'
  }
  // Per voucher: its cash movement, shared among its other lines by their size
  const byVoucher = new Map<string, Row[]>()
  for (const r of rows) { const k = `${r.voucher_no}|${String(r.date)}`; (byVoucher.get(k) ?? byVoucher.set(k, []).get(k)!).push(r) }
  const buckets = new Map<string, { activity: string; name: string; inflow: number; outflow: number }>()
  for (const lines of byVoucher.values()) {
    const cashLines = lines.filter(l => cash.includes(String(l.coa_code)))
    const others = lines.filter(l => !cash.includes(String(l.coa_code)))
    const move = cashLines.reduce((s, l) => s + num(l.debit) - num(l.credit), 0)
    if (!others.length || Math.abs(move) < 0.005) continue   // contra: money moved between cash and bank
    const weight = others.reduce((s, l) => s + Math.abs(num(l.debit) - num(l.credit)), 0) || 1
    for (const l of others) {
      const share = move * Math.abs(num(l.debit) - num(l.credit)) / weight
      const act = activity(l)
      const key = `${act}|${l.coa_code}`
      const b = buckets.get(key) ?? { activity: act, name: String(l.name ?? l.coa_code), inflow: 0, outflow: 0 }
      if (share >= 0) b.inflow += share; else b.outflow += -share
      buckets.set(key, b)
    }
  }
  const LABEL = { operating: 'Operating activities', investing: 'Investing activities', financing: 'Financing activities' }
  const sections = (['operating', 'investing', 'financing'] as const).map(act => {
    const items = [...buckets.values()].filter(b => b.activity === act)
      .map(b => ({ name: b.name, inflow: r2(b.inflow), outflow: r2(b.outflow), net: r2(b.inflow - b.outflow) }))
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
    return { key: act, label: LABEL[act], items, inflow: r2(items.reduce((s, i) => s + i.inflow, 0)), outflow: r2(items.reduce((s, i) => s + i.outflow, 0)), net: r2(items.reduce((s, i) => s + i.net, 0)) }
  })
  const opening = r2(num(ob?.v))
  const net = r2(sections.reduce((s, x) => s + x.net, 0))
  // Closing straight from the books, to show the statement ties up
  const { rows: [cl] } = await pool.query(
    `SELECT COALESCE(SUM(debit - credit), 0) v FROM ledger_entries e WHERE e.tenant_id = $1 AND e.coa_code = ANY($2) AND e.date BETWEEN $3 AND $4 AND ${BR(5)}`,
    [p.tenant, cash, p.from, p.to, p.branch])
  res.json({ period: p, cashAccounts: cash, opening, net, closing: r2(opening + num(cl?.v)), sections })
})

// ── Bank reconciliation ────────────────────────────────────────────────────────
router.get('/bank-reco/accounts', async (req, res) => {
  const tenant = req.user!.tenantId
  const cash = await cashCodes(tenant)
  const { rows } = await pool.query(
    `SELECT a.code, a.name, b.bank_name, b.account_no
       FROM coa_accounts a LEFT JOIN bank_accounts b ON b.tenant_id = a.tenant_id AND b.coa_code = a.code AND b.deleted_at IS NULL
      WHERE a.tenant_id = $1 AND a.code = ANY($2) ORDER BY (b.id IS NULL), a.code`, [tenant, cash])
  const seen = new Set<string>()
  res.json(rows.filter(r => !seen.has(String(r.code)) && seen.add(String(r.code))).map(r => ({
    code: r.code, name: r.name, bank: r.bank_name ? `${r.bank_name}${r.account_no ? ` ·${String(r.account_no).slice(-4)}` : ''}` : '',
  })))
})

router.get('/bank-reco', async (req, res) => {
  const p = range(req)
  const account = String((req.query as Record<string, unknown>).account ?? '')
  if (!(await cashCodes(p.tenant)).includes(account)) throw new RuleError('Choose a bank account to reconcile.')
  const [{ rows: [acc] }, { rows }] = await Promise.all([
    pool.query('SELECT code, name, COALESCE(opening_balance, 0) ob FROM coa_accounts WHERE tenant_id = $1 AND code = $2', [p.tenant, account]),
    // The period's postings, and older ones that have not cleared yet (they still matter to the bank balance)
    pool.query(`
      SELECT e.id, e.voucher_no, e.date, e.debit, e.credit, e.narration, c.cleared_on, c.source, c.statement_ref,
             (SELECT string_agg(DISTINCT COALESCE(a2.name, o.coa_code), ', ') FROM ledger_entries o LEFT JOIN coa_accounts a2 ON a2.tenant_id = o.tenant_id AND a2.code = o.coa_code
               WHERE o.tenant_id = e.tenant_id AND o.voucher_no = e.voucher_no AND o.date = e.date AND o.id <> e.id AND o.coa_code <> e.coa_code) AS party
        FROM ledger_entries e LEFT JOIN bank_clearances c ON c.ledger_entry_id = e.id
       WHERE e.tenant_id = $1 AND e.coa_code = $2 AND e.date <= $4 AND (e.date >= $3 OR c.cleared_on IS NULL OR c.cleared_on > $4)
       ORDER BY e.date, e.id`, [p.tenant, account, p.from, p.to]),
  ])
  // Balance as per books on the To date
  const { rows: [bk] } = await pool.query(`SELECT COALESCE(SUM(debit - credit), 0) v FROM ledger_entries WHERE tenant_id = $1 AND coa_code = $2 AND date <= $3`, [p.tenant, account, p.to])
  const book = r2(num(acc?.ob) + num(bk?.v))
  const entries = rows.map(r => ({
    id: r.id, voucherNo: r.voucher_no, date: r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10),
    deposit: r2(num(r.debit)), withdrawal: r2(num(r.credit)), narration: r.narration ?? '', party: r.party ?? '',
    clearedOn: r.cleared_on ? (r.cleared_on instanceof Date ? r.cleared_on.toISOString().slice(0, 10) : String(r.cleared_on).slice(0, 10)) : null,
    source: r.source ?? '', statementRef: r.statement_ref ?? '',
  }))
  // Not reflected in the bank by the To date
  const pending = entries.filter(e => !e.clearedOn || e.clearedOn > p.to)
  const notCredited = r2(pending.reduce((s, e) => s + e.deposit, 0))      // deposited, not yet credited by the bank
  const notDebited = r2(pending.reduce((s, e) => s + e.withdrawal, 0))    // cheques issued, not yet presented
  res.json({
    period: p, account: { code: acc?.code, name: acc?.name }, entries,
    statement: { book, notCredited, notDebited, bank: r2(book - notCredited + notDebited) },
  })
})

router.put('/bank-reco/clear', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const ids = (Array.isArray(b.entryIds) ? b.entryIds : []).map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 500)
  if (!ids.length) throw new RuleError('Choose the entries.')
  const clearedOn = b.clearedOn === null ? null : String(b.clearedOn ?? '')
  if (clearedOn !== null && !DATE_RE.test(clearedOn)) throw new RuleError('Enter the bank date.')
  const tenant = req.user!.tenantId
  const cash = await cashCodes(tenant)
  const { rows: own } = await pool.query(`SELECT id, date FROM ledger_entries WHERE tenant_id = $1 AND id = ANY($2) AND coa_code = ANY($3)`, [tenant, ids, cash])
  if (own.length !== ids.length) throw new RuleError('Some of these entries are not bank postings of this organisation.')
  if (clearedOn !== null) {
    const early = own.find(r => String(r.date instanceof Date ? r.date.toISOString().slice(0, 10) : r.date) > clearedOn)
    if (early) throw new RuleError('The bank date can’t be before the entry’s own date.')
    await pool.query(
      `INSERT INTO bank_clearances (ledger_entry_id, tenant_id, cleared_on, source, cleared_by)
       SELECT unnest($1::int[]), $2, $3::date, 'manual', $4
       ON CONFLICT (ledger_entry_id) DO UPDATE SET cleared_on = EXCLUDED.cleared_on, source = 'manual', statement_ref = '', cleared_by = EXCLUDED.cleared_by, cleared_at = NOW()`,
      [ids, tenant, clearedOn, req.user!.email ?? ''])
  } else {
    await pool.query('DELETE FROM bank_clearances WHERE tenant_id = $1 AND ledger_entry_id = ANY($2)', [tenant, ids])
  }
  res.json({ updated: ids.length })
})

router.post('/bank-reco/import', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const tenant = req.user!.tenantId
  const account = String(b.account ?? '')
  if (!(await cashCodes(tenant)).includes(account)) throw new RuleError('Choose a bank account to reconcile.')
  const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 5000).map((l, i) => {
    const x = l as Record<string, unknown>
    return { row: i + 1, date: String(x.date ?? ''), description: String(x.description ?? '').slice(0, 200), ref: String(x.ref ?? '').slice(0, 120),
      withdrawal: r2(Math.abs(num(x.withdrawal))), deposit: r2(Math.abs(num(x.deposit))) }
  }).filter(l => DATE_RE.test(l.date) && (l.withdrawal > 0 || l.deposit > 0))
  if (!lines.length) throw new RuleError('No statement lines with a date and an amount were found.')
  const minDate = lines.reduce((m, l) => l.date < m ? l.date : m, lines[0].date)
  const { rows: open } = await pool.query(`
    SELECT e.id, e.date, e.debit, e.credit, e.voucher_no FROM ledger_entries e LEFT JOIN bank_clearances c ON c.ledger_entry_id = e.id
     WHERE e.tenant_id = $1 AND e.coa_code = $2 AND c.ledger_entry_id IS NULL AND e.date >= ($3::date - 45)
     ORDER BY e.date, e.id`, [tenant, account, minDate])
  const used = new Set<number>()
  const matched: { row: number; entryId: number; voucherNo: string; date: string }[] = []
  const unmatched: typeof lines = []
  const day = (s: unknown) => Date.parse(`${s instanceof Date ? s.toISOString().slice(0, 10) : String(s).slice(0, 10)}T00:00:00Z`)
  for (const l of lines) {
    const deposit = l.deposit > 0
    const amount = deposit ? l.deposit : l.withdrawal
    // Same amount, same side; the posting no later than 3 days after the bank line and at most 10 days before it — closest first
    const best = open
      .filter(e => !used.has(e.id) && Math.abs((deposit ? num(e.debit) : num(e.credit)) - amount) < 0.005)
      .map(e => ({ e, gap: (day(l.date) - day(e.date)) / 86_400_000 }))
      .filter(x => x.gap >= -3 && x.gap <= 10)
      .sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap))[0]
    if (!best) { unmatched.push(l); continue }
    used.add(best.e.id)
    matched.push({ row: l.row, entryId: best.e.id, voucherNo: String(best.e.voucher_no), date: l.date })
  }
  if (matched.length) {
    // The bank date is the statement's date (never before the posting's own date)
    await pool.query(
      `INSERT INTO bank_clearances (ledger_entry_id, tenant_id, cleared_on, source, statement_ref, cleared_by)
       SELECT m.id, $1, GREATEST(m.d::date, e.date), 'statement', m.ref, $2
         FROM jsonb_to_recordset($3::jsonb) AS m(id int, d text, ref text) JOIN ledger_entries e ON e.id = m.id
       ON CONFLICT (ledger_entry_id) DO NOTHING`,
      [tenant, req.user!.email ?? '', JSON.stringify(matched.map(m => ({ id: m.entryId, d: m.date, ref: lines.find(l => l.row === m.row)?.ref || lines.find(l => l.row === m.row)?.description || '' })))])
  }
  res.json({ total: lines.length, matched, unmatched })
})

export default router
