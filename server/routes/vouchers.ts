/**
 * Accounting Vouchers extension  (/api/vouchers)
 *
 *   payment      money paid out      Cr cash/bank (total)   Dr each line
 *   receipt      money received      Dr cash/bank (total)   Cr each line
 *   contra       cash ↔ bank         Cr from account        Dr to account (both cash/bank)
 *   journal      any adjustment      lines with their own debit / credit
 *   credit-note  credit to a party   Cr party account       Dr each line (e.g. sales returns)
 *   debit-note   debit to a party    Dr party account       Cr each line (e.g. purchase returns)
 *
 * Posting writes the lines to ledger_entries (same rules as manual journals) and a vouchers row
 * with who / when. Cancelling never deletes: it posts a reversing entry REV-<no> and records why.
 * Only for organisations that installed the extension (feature flag "accounting-vouchers").
 */
import { Router } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, sqlDate, todayStr } from '../lib/sales-rules.js'
import { checkLines, checkPostable, insertLines, voucherNoTaken, type JournalLine } from '../lib/journal.js'

const router = Router()
router.use(authenticate)

export const VOUCHER_TYPES = {
  'payment':     { prefix: 'PV-',  label: 'Payment',     main: 'credit', cashBank: true },
  'receipt':     { prefix: 'RV-',  label: 'Receipt',     main: 'debit',  cashBank: true },
  'contra':      { prefix: 'CV-',  label: 'Contra',      main: 'credit', cashBank: true },
  'journal':     { prefix: 'JV-',  label: 'Journal',     main: null,     cashBank: false },
  'credit-note': { prefix: 'CRN-', label: 'Credit Note', main: 'credit', cashBank: false },
  'debit-note':  { prefix: 'DBN-', label: 'Debit Note',  main: 'debit',  cashBank: false },
} as const
type VoucherType = keyof typeof VOUCHER_TYPES

const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')
const CASH_BANK_GROUPS = ['Cash & Bank', 'Bank']
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const round2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100

// The organisation must have installed the extension
router.use(async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'accounting-vouchers'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'Install Accounting Vouchers from the Extensions marketplace to use vouchers.' }); return }
  next()
})

async function cashBankCodes(tenantId: number, codes: string[]) {
  const { rows } = await pool.query<{ code: string }>(
    'SELECT code FROM coa_accounts WHERE tenant_id = $1 AND code = ANY($2) AND account_group = ANY($3)', [tenantId, codes, CASH_BANK_GROUPS])
  return new Set(rows.map(r => r.code))
}

type LineIn = { coaCode?: string; amount?: number; debit?: number; credit?: number; narration?: string }

/** Request → ledger lines for this voucher type */
async function buildLines(tenantId: number, type: VoucherType, b: Record<string, unknown>): Promise<JournalLine[]> {
  const t = VOUCHER_TYPES[type]
  const narration = str(b.narration, 500)
  const raw = (Array.isArray(b.lines) ? b.lines : []) as LineIn[]
  if (raw.length > 100) throw new RuleError('Up to 100 lines per voucher.')

  if (t.main === null) {
    // Journal: each line carries its own side
    return checkLines(raw.map(l => ({ coaCode: str(l.coaCode, 20), debit: l.debit, credit: l.credit, narration: str(l.narration, 300) || narration })))
  }

  const main = str(b.mainAccount, 20)
  if (!main) throw new RuleError(t.cashBank ? 'Choose the cash or bank account.' : 'Choose the party account.')
  const items = raw.map((l, i) => {
    const amount = round2(l.amount)
    if (!str(l.coaCode, 20)) throw new RuleError(`Line ${i + 1}: choose an account.`)
    if (!(amount > 0)) throw new RuleError(`Line ${i + 1}: enter an amount above zero.`)
    return { coaCode: str(l.coaCode, 20), amount, narration: str(l.narration, 300) || narration }
  })
  if (items.length === 0) throw new RuleError('Add at least one line.')
  if (items.some(l => l.coaCode === main)) throw new RuleError('A line can\'t use the same account as the voucher\'s main account.')

  if (t.cashBank) {
    const cb = await cashBankCodes(tenantId, [main, ...items.map(l => l.coaCode)])
    if (!cb.has(main)) throw new RuleError('The main account must be a cash or bank account.')
    if (type === 'contra') {
      if (items.length !== 1) throw new RuleError('A contra voucher moves money between two accounts — use exactly one line.')
      if (!cb.has(items[0].coaCode)) throw new RuleError('Contra is only between cash and bank accounts.')
    }
  }

  const total = round2(items.reduce((s, l) => s + l.amount, 0))
  const lineSide = t.main === 'credit' ? 'debit' : 'credit'
  return checkLines([
    { coaCode: main, debit: t.main === 'debit' ? total : 0, credit: t.main === 'credit' ? total : 0, narration },
    ...items.map(l => ({ coaCode: l.coaCode, debit: lineSide === 'debit' ? l.amount : 0, credit: lineSide === 'credit' ? l.amount : 0, narration: l.narration })),
  ])
}

/** GET /api/vouchers?type=&status=&from=&to=&q= */
router.get('/', async (req, res) => {
  const q = req.query as Record<string, string>
  const where = ['tenant_id = $1'], params: unknown[] = [req.user!.tenantId]
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)) }
  if (q.type && Object.hasOwn(VOUCHER_TYPES, q.type)) add('type = ?', q.type)
  if (q.status === 'Posted' || q.status === 'Cancelled') add('status = ?', q.status)
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '')) add('date >= ?', q.from)
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '')) add('date <= ?', q.to)
  if (q.q?.trim()) {
    params.push(`%${q.q.trim().slice(0, 80)}%`)
    const p = `$${params.length}`
    where.push(`(voucher_no ILIKE ${p} OR party_name ILIKE ${p} OR reference ILIKE ${p} OR narration ILIKE ${p})`)
  }
  const { rows } = await pool.query(`SELECT * FROM vouchers WHERE ${where.join(' AND ')} ORDER BY date DESC, id DESC LIMIT 1000`, params)
  res.json(rows.map(toCamel))
})

/** GET /api/vouchers/:id — the voucher with its ledger lines (and the reversal's, if cancelled) */
router.get('/:id', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query('SELECT * FROM vouchers WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), tenantId])
  if (!rows[0]) { res.status(404).json({ error: 'Voucher not found' }); return }
  const v = rows[0]
  const { rows: lines } = await pool.query(
    `SELECT l.voucher_no, l.coa_code, a.name AS account_name, l.debit::float, l.credit::float, l.narration
       FROM ledger_entries l LEFT JOIN coa_accounts a ON a.tenant_id = l.tenant_id AND a.code = l.coa_code
      WHERE l.tenant_id = $1 AND l.voucher_no = ANY($2) ORDER BY l.voucher_no, l.id`,
    [tenantId, [v.voucher_no, v.reversal_no].filter(Boolean)])
  res.json({ ...toCamel(v), lines: lines.filter(l => l.voucher_no === v.voucher_no).map(toCamel), reversalLines: lines.filter(l => l.voucher_no === v.reversal_no).map(toCamel) })
})

/** POST /api/vouchers — { type, date, mainAccount?, lines, partyName?, reference?, narration?, voucherNo? } */
router.post('/', WRITERS, async (req, res) => {
  const u = req.user!, b = req.body as Record<string, unknown>
  const type = String(b.type ?? '') as VoucherType
  if (!Object.hasOwn(VOUCHER_TYPES, type)) throw new RuleError('Choose a voucher type.')
  const date = sqlDate(String(b.date ?? ''))
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RuleError('Voucher date is missing or not valid.')
  const prefix = VOUCHER_TYPES[type].prefix
  const requested = str(b.voucherNo, 40).toUpperCase()
  if (requested && !requested.startsWith(prefix)) throw new RuleError(`${VOUCHER_TYPES[type].label} voucher numbers start with ${prefix} — or leave it blank for the next number.`)

  const lines = await buildLines(u.tenantId, type, b)
  await checkPostable(u.tenantId, date, lines)
  const amount = round2(lines.reduce((s, l) => s + l.debit, 0))

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    let voucherNo = requested
    if (voucherNo) {
      if (await voucherNoTaken(client, u.tenantId, voucherNo)) throw new RuleError(`Voucher ${voucherNo} already exists. Use another number or leave it blank.`)
    } else {
      voucherNo = await nextDocNo(client, 'ledger_entries', 'voucher_no', u.tenantId, null, prefix)
    }
    await insertLines(client, u.tenantId, voucherNo, date, lines)
    const { rows } = await client.query(
      `INSERT INTO vouchers (tenant_id, voucher_no, type, date, party_name, reference, narration, amount, created_by_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [u.tenantId, voucherNo, type, date, str(b.partyName, 160), str(b.reference, 80), str(b.narration, 500), amount, u.userId, u.name ?? u.email])
    await client.query('COMMIT')
    res.status(201).json(toCamel(rows[0]))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
})

/** POST /api/vouchers/:id/cancel — { reason } — posts the reversing entry REV-<no> dated today */
router.post('/:id/cancel', WRITERS, async (req, res) => {
  const u = req.user!
  const reason = str((req.body as { reason?: unknown }).reason, 300)
  if (!reason) throw new RuleError('Give a reason for cancelling the voucher.')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM vouchers WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [Number(req.params.id), u.tenantId])
    const v = rows[0]
    if (!v) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Voucher not found' }); return }
    if (v.status === 'Cancelled') throw new RuleError(`Voucher ${v.voucher_no} is already cancelled.`)

    const { rows: orig } = await client.query('SELECT coa_code, debit, credit, branch_code FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2', [u.tenantId, v.voucher_no])
    const reversal: JournalLine[] = orig.map(l => ({ coaCode: l.coa_code, debit: Number(l.credit), credit: Number(l.debit), branchCode: l.branch_code, narration: `Cancelled ${v.voucher_no}: ${reason}` }))
    const today = todayStr()
    await checkPostable(u.tenantId, today, reversal)
    const reversalNo = `REV-${v.voucher_no}`.slice(0, 40)
    await insertLines(client, u.tenantId, reversalNo, today, reversal)
    const { rows: upd } = await client.query(
      `UPDATE vouchers SET status = 'Cancelled', reversal_no = $3, cancel_reason = $4, cancelled_by = $5, cancelled_at = NOW()
        WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [v.id, u.tenantId, reversalNo, reason, u.name ?? u.email])
    await client.query('COMMIT')
    res.json(toCamel(upd[0]))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
})

export default router
