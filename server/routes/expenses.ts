/**
 * Expense vouchers  (/api/expenses) — topbar Quick Access → Record Expense
 *
 *   GET  /accounts       expense accounts (what it was for) and cash / bank accounts (paid from)
 *   GET  /               recent expense vouchers (?q= search, ?mine=1 only mine)
 *   POST /               { date, expenseAccount, paidFrom, amount, paidTo?, billNo?, notes }
 *   POST /:id/cancel     { reason } — reversing entry, nothing is deleted
 *
 * An expense is a voucher of type "expense" (EXP-0001): Dr the expense account, Cr the cash / bank
 * account — the same ledger entries a payment voucher makes, so the books, Day Book and P&L show it.
 * Core feature: it doesn't need the Accounting Vouchers extension. Roles: Quick access → Record expense.
 */
import { Router } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, sqlDate, todayStr } from '../lib/sales-rules.js'
import { checkLines, checkPostable, insertLines } from '../lib/journal.js'
import { cancelVoucher } from '../lib/voucherCancel.js'

const router = Router()
router.use(authenticate)

const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')
const CASH_BANK_GROUPS = ['Cash & Bank', 'Bank']
const PREFIX = 'EXP-'
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const round2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100

/** Active expense accounts that can take an entry (heading accounts with sub-accounts are left out) and cash / bank.
 *  Everyday expenses come first; direct costs (purchases, freight inward) after them. */
router.get('/accounts', async (req, res) => {
  const t = req.user!.tenantId
  const { rows } = await pool.query(
    `SELECT a.code, a.name, a.type, a.account_group AS "group",
            EXISTS (SELECT 1 FROM coa_accounts c WHERE c.tenant_id = a.tenant_id AND c.parent_code = a.code AND c.active) AS has_children
       FROM coa_accounts a WHERE a.tenant_id = $1 AND a.active AND (a.type = 'Expense' OR a.account_group = ANY($2))
      ORDER BY a.account_group ILIKE 'Direct%', a.code`, [t, CASH_BANK_GROUPS])   // everyday (operating / indirect) expenses before direct costs
  res.json({
    expense: rows.filter(r => r.type === 'Expense' && !r.has_children).map(r => ({ code: r.code, name: r.name, group: r.group })),
    paidFrom: rows.filter(r => CASH_BANK_GROUPS.includes(r.group) && !r.has_children).map(r => ({ code: r.code, name: r.name, group: r.group })),
  })
})

router.get('/', async (req, res) => {
  const u = req.user!, q = str(req.query.q, 80)
  const params: unknown[] = [u.tenantId]
  let where = `v.tenant_id = $1 AND v.type = 'expense'`
  if (q) { params.push(`%${q}%`); where += ` AND (v.voucher_no ILIKE $${params.length} OR v.party_name ILIKE $${params.length} OR v.reference ILIKE $${params.length} OR v.narration ILIKE $${params.length})` }
  if (req.query.mine === '1') { params.push(u.userId); where += ` AND v.created_by_id = $${params.length}` }
  const { rows } = await pool.query(
    `SELECT v.*,
            (SELECT a.name FROM ledger_entries l JOIN coa_accounts a ON a.tenant_id = l.tenant_id AND a.code = l.coa_code
              WHERE l.tenant_id = v.tenant_id AND l.voucher_no = v.voucher_no AND l.debit > 0 ORDER BY l.id LIMIT 1) AS expense_account,
            (SELECT a.name FROM ledger_entries l JOIN coa_accounts a ON a.tenant_id = l.tenant_id AND a.code = l.coa_code
              WHERE l.tenant_id = v.tenant_id AND l.voucher_no = v.voucher_no AND l.credit > 0 ORDER BY l.id LIMIT 1) AS paid_from
       FROM vouchers v WHERE ${where} ORDER BY v.date DESC, v.id DESC LIMIT 200`, params)
  res.json(rows.map(toCamel))
})

router.post('/', WRITERS, async (req, res) => {
  const u = req.user!, b = (req.body ?? {}) as Record<string, unknown>
  const date = sqlDate(String(b.date ?? '')) || todayStr()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RuleError('The date is not valid.')
  if (date > todayStr()) throw new RuleError('An expense can\'t be dated in the future.')
  const expense = str(b.expenseAccount, 20), paidFrom = str(b.paidFrom, 20)
  const amount = round2(b.amount)
  const notes = str(b.notes, 500), paidTo = str(b.paidTo, 160), billNo = str(b.billNo, 80)
  if (!expense) throw new RuleError('Choose what the expense was for.')
  if (!paidFrom) throw new RuleError('Choose the cash or bank account it was paid from.')
  if (!(amount > 0)) throw new RuleError('Enter the amount paid.')
  if (amount > 1e10) throw new RuleError('The amount is too large.')
  if (!notes) throw new RuleError('Add a short note — what was this expense?')

  const { rows: accts } = await pool.query<{ code: string; type: string; group: string }>(
    `SELECT code, type, account_group AS "group" FROM coa_accounts WHERE tenant_id = $1 AND active AND code = ANY($2)`, [u.tenantId, [expense, paidFrom]])
  if (accts.find(a => a.code === expense)?.type !== 'Expense') throw new RuleError('Choose an expense account for what it was for.')
  if (!CASH_BANK_GROUPS.includes(accts.find(a => a.code === paidFrom)?.group ?? '')) throw new RuleError('"Paid from" must be a cash or bank account.')

  const narration = [notes, paidTo && `Paid to ${paidTo}`, billNo && `Bill ${billNo}`].filter(Boolean).join(' · ').slice(0, 500)
  const lines = checkLines([
    { coaCode: expense, debit: amount, credit: 0, narration },
    { coaCode: paidFrom, debit: 0, credit: amount, narration },
  ])
  await checkPostable(u.tenantId, date, lines)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const voucherNo = await nextDocNo(client, 'ledger_entries', 'voucher_no', u.tenantId, null, PREFIX)
    await insertLines(client, u.tenantId, voucherNo, date, lines)
    const { rows } = await client.query(
      `INSERT INTO vouchers (tenant_id, voucher_no, type, date, party_name, reference, narration, amount, created_by_id, created_by)
       VALUES ($1,$2,'expense',$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [u.tenantId, voucherNo, date, paidTo, billNo, notes, amount, u.userId, u.name ?? u.email])
    await client.query('COMMIT')
    res.status(201).json(toCamel(rows[0]))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
})

router.post('/:id/cancel', WRITERS, async (req, res) => {
  const v = await cancelVoucher(req.user!, Number(req.params.id), (req.body as { reason?: unknown })?.reason, 'expense')
  if (!v) { res.status(404).json({ error: 'Expense not found' }); return }
  res.json(toCamel(v))
})

export default router
