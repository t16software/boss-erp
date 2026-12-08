import { Router } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, sqlDate, todayStr } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)

/** GET /api/ledger?coaCode=1000&from=2026-01-01&to=2026-12-31 */
router.get('/', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { coaCode, from, to, voucherNo } = req.query as Record<string, string>

  let sql = 'SELECT * FROM ledger_entries WHERE tenant_id = $1'
  const params: unknown[] = [tenantId]
  let idx = 2

  if (coaCode)   { sql += ` AND coa_code = $${idx++}`;   params.push(coaCode) }
  if (voucherNo) { sql += ` AND voucher_no = $${idx++}`; params.push(voucherNo) }
  if (from)      { sql += ` AND date >= $${idx++}`;      params.push(from) }
  if (to)        { sql += ` AND date <= $${idx++}`;      params.push(to) }

  sql += ' ORDER BY date DESC, voucher_no, id'
  const { rows } = await pool.query(sql, params)
  res.json(rows.map(toCamel))
})

type LedgerLine = {
  voucherNo?: string; date: string; coaCode: string
  debit?: number; credit?: number; branchCode?: string; narration?: string
}

/** Voucher prefixes the system writes itself (sales, purchases, payments, reversals …) */
const SYSTEM_PREFIXES = ['SINV-', 'PINV-', 'RCPT-', 'PAY-', 'CN-', 'DN-', 'RFND-', 'VRFND-', 'REV-', 'ADJ-']

/**
 * POST /api/ledger — a manual journal voucher: an array of 2+ lines, debits = credits.
 * All lines share one voucher number and date; the number is generated (JV-0001…) when blank.
 * Accounts must exist and be active; the posting lock date and back-dating setting apply.
 */
router.post('/', async (req, res) => {
  const tenantId = req.user!.tenantId
  const body = req.body as LedgerLine | LedgerLine[]
  if (!Array.isArray(body)) throw new RuleError('Post a full voucher: at least one debit line and one credit line.')
  const lines = body.map(l => ({ ...l, debit: Math.round((Number(l.debit) || 0) * 100) / 100, credit: Math.round((Number(l.credit) || 0) * 100) / 100 }))
  if (lines.length < 2) throw new RuleError('A voucher needs at least two lines (a debit and a credit).')

  const date = sqlDate(lines[0].date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RuleError('Voucher date is missing or not valid.')
  if (lines.some(l => sqlDate(l.date) !== date)) throw new RuleError('All lines of a voucher must have the same date.')
  const requested = String(lines[0].voucherNo ?? '').trim()
  if (lines.some(l => String(l.voucherNo ?? '').trim() !== requested)) throw new RuleError('All lines of a voucher must have the same voucher number.')
  if (SYSTEM_PREFIXES.some(p => requested.toUpperCase().startsWith(p))) {
    throw new RuleError(`Voucher numbers starting with ${requested.split('-')[0]}- are used by the system. Leave it blank for an automatic JV number.`)
  }
  lines.forEach((l, i) => {
    if (l.debit < 0 || l.credit < 0) throw new RuleError(`Line ${i + 1}: amounts can't be negative.`)
    if ((l.debit > 0) === (l.credit > 0)) throw new RuleError(`Line ${i + 1}: enter either a debit or a credit amount.`)
  })
  const dr = lines.reduce((s, l) => s + l.debit, 0), cr = lines.reduce((s, l) => s + l.credit, 0)
  if (Math.abs(dr - cr) > 0.005) throw new RuleError(`Voucher doesn't balance: debits ₹${dr.toFixed(2)} ≠ credits ₹${cr.toFixed(2)}.`)

  const codes = [...new Set(lines.map(l => String(l.coaCode ?? '')))]
  const { rows: accts } = await pool.query('SELECT code FROM coa_accounts WHERE tenant_id = $1 AND active AND code = ANY($2)', [tenantId, codes])
  const missing = codes.filter(c => !accts.some(a => a.code === c))
  if (missing.length) throw new RuleError(`Unknown or inactive account: ${missing.join(', ')}.`)

  const { rows: cfg } = await pool.query('SELECT posting_lock_date, back_dated_entries FROM system_config WHERE tenant_id = $1', [tenantId])
  const lock = cfg[0]?.posting_lock_date ? sqlDate(cfg[0].posting_lock_date) : ''
  if (lock && date <= lock) throw new RuleError(`Books are locked up to ${lock}. Choose a later date.`)
  if (cfg[0]?.back_dated_entries === false && date < todayStr()) throw new RuleError('Back-dated entries are switched off in Settings.')

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    let voucherNo = requested
    if (voucherNo) {
      const { rowCount } = await client.query('SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [tenantId, voucherNo])
      if (rowCount) throw new RuleError(`Voucher ${voucherNo} already exists. Use another number or leave it blank.`)
    } else {
      voucherNo = await nextDocNo(client, 'ledger_entries', 'voucher_no', tenantId, null, 'JV-')
    }
    const inserted = []
    for (const l of lines) {
      const { rows } = await client.query(
        `INSERT INTO ledger_entries (tenant_id, voucher_no, date, coa_code, debit, credit, branch_code, narration)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [tenantId, voucherNo, date, l.coaCode, l.debit, l.credit, l.branchCode ?? '', l.narration ?? ''])
      inserted.push(rows[0])
    }
    await client.query('COMMIT')
    res.status(201).json(inserted.map(toCamel))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
})

export default router
