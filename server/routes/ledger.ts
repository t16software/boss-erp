import { Router } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, sqlDate } from '../lib/sales-rules.js'
import { checkLines, checkPostable, insertLines, voucherNoTaken } from '../lib/journal.js'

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
const SYSTEM_PREFIXES = ['SINV-', 'PINV-', 'RCPT-', 'PAY-', 'CN-', 'DN-', 'RFND-', 'VRFND-', 'REV-', 'ADJ-',
  // Cost of goods delivered on a delivery challan (lib/saleStock.ts)
  'DLV-',
  // Accounting Vouchers extension (/api/vouchers)
  'PV-', 'RV-', 'CV-', 'CRN-', 'DBN-',
  // Tours & Travel — advance received against a booking invoice (lib/travelBilling.ts)
  'ADV-',
  // Payroll — salary posting and salary payment (lib/hr/payroll.ts)
  'SAL-', 'SALP-',
  // Manufacturing — materials issued, returned, production completed (lib/mfg/production.ts)
  'WOI-', 'WOR-', 'WOC-']

/**
 * POST /api/ledger — a manual journal voucher: an array of 2+ lines, debits = credits.
 * All lines share one voucher number and date; the number is generated (JV-0001…) when blank.
 * Accounts must exist and be active; the posting lock date and back-dating setting apply.
 */
router.post('/', async (req, res) => {
  const tenantId = req.user!.tenantId
  const body = req.body as LedgerLine | LedgerLine[]
  if (!Array.isArray(body)) throw new RuleError('Post a full voucher: at least one debit line and one credit line.')
  if (body.length < 2) throw new RuleError('A voucher needs at least two lines (a debit and a credit).')

  const date = sqlDate(body[0].date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RuleError('Voucher date is missing or not valid.')
  if (body.some(l => sqlDate(l.date) !== date)) throw new RuleError('All lines of a voucher must have the same date.')
  const requested = String(body[0].voucherNo ?? '').trim()
  if (body.some(l => String(l.voucherNo ?? '').trim() !== requested)) throw new RuleError('All lines of a voucher must have the same voucher number.')
  if (SYSTEM_PREFIXES.some(p => requested.toUpperCase().startsWith(p))) {
    throw new RuleError(`Voucher numbers starting with ${requested.split('-')[0]}- are used by the system. Leave it blank for an automatic JV number.`)
  }
  const lines = checkLines(body)
  await checkPostable(tenantId, date, lines)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    let voucherNo = requested
    if (voucherNo) {
      if (await voucherNoTaken(client, tenantId, voucherNo)) throw new RuleError(`Voucher ${voucherNo} already exists. Use another number or leave it blank.`)
    } else {
      voucherNo = await nextDocNo(client, 'ledger_entries', 'voucher_no', tenantId, null, 'JV-')
    }
    const inserted = await insertLines(client, tenantId, voucherNo, date, lines)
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
