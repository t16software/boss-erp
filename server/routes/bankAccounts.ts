/**
 * /api/bank-accounts — the organisation's bank accounts (Settings → Finance → Bank Accounts)
 *
 *   GET    /              active and inactive accounts (default first)
 *   POST   /              add          { label, bankName, branchName, accountName, accountNo, ifsc, accountType, upiId, swiftCode, coaCode, isDefault, status }
 *   PUT    /:id           update       (same fields)
 *   PUT    /:id/default   make it the account printed on documents
 *   DELETE /:id           remove (the default can't be removed while other accounts exist — choose another first)
 *
 * Reading is open to signed-in users (documents print the default account); changes are for
 * Admins and Finance Managers. The first account saved becomes the default.
 */
import { Router, type Request } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)
const WRITE = requireRole('Super Admin', 'Admin', 'Finance Manager')
const TYPES = ['Current', 'Savings', 'OD', 'CC', 'Other']
const COLS = 'id, label, bank_name, branch_name, account_name, account_no, ifsc, account_type, upi_id, swift_code, coa_code, is_default, status'

/** Checked and cleaned account fields */
function clean(b: Record<string, unknown>) {
  const s = (k: string, max: number) => {
    const v = String(b[k] ?? '').trim()
    if (v.length > max) throw new RuleError(`${k} is too long (max ${max} characters).`)
    return v
  }
  const bankName = s('bankName', 120)
  const accountNo = s('accountNo', 34).replace(/\s+/g, '').toUpperCase()
  if (!bankName) throw new RuleError('Bank name is required.')
  if (!/^[0-9A-Z]{6,34}$/.test(accountNo)) throw new RuleError('Account number must be 6 to 34 letters or digits.')
  const ifsc = s('ifsc', 11).toUpperCase()
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new RuleError('IFSC must be 11 characters, e.g. HDFC0001234.')
  const swift = s('swiftCode', 11).toUpperCase()
  if (swift && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(swift)) throw new RuleError('SWIFT / BIC must be 8 or 11 characters, e.g. HDFCINBBXXX.')
  const upi = s('upiId', 100)
  if (upi && !/^[\w.-]{2,}@[a-zA-Z][\w.-]*$/.test(upi)) throw new RuleError('UPI ID must look like name@bank.')
  const accountType = TYPES.includes(String(b.accountType)) ? String(b.accountType) : 'Current'
  const status = b.status === 'Inactive' ? 'Inactive' : 'Active'
  return {
    label: s('label', 60), bank_name: bankName, branch_name: s('branchName', 120), account_name: s('accountName', 120),
    account_no: accountNo, ifsc, account_type: accountType, upi_id: upi, swift_code: swift, coa_code: s('coaCode', 20), status,
  }
}

/** A linked ledger account must exist and be a Cash & Bank / asset account */
async function checkLedger(tenantId: number, code: string) {
  if (!code) return
  const { rows: [a] } = await pool.query('SELECT type FROM coa_accounts WHERE tenant_id = $1 AND code = $2', [tenantId, code])
  if (!a) throw new RuleError(`Ledger account ${code} does not exist.`)
  if (a.type !== 'Asset' && a.type !== 'Liability') throw new RuleError(`Ledger account ${code} is not a bank account (Asset or Liability).`)
}

const list = async (tenantId: number) => (await pool.query(
  `SELECT ${COLS} FROM bank_accounts WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY is_default DESC, status, label, bank_name`, [tenantId])).rows.map(toCamel)

const tenantOf = (req: Request) => req.user!.tenantId

router.get('/', async (req, res) => { res.json(await list(tenantOf(req))) })

router.post('/', WRITE, async (req, res) => {
  const t = tenantOf(req), v = clean(req.body ?? {})
  await checkLedger(t, v.coa_code)
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rows: [{ n }] } = await c.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM bank_accounts WHERE tenant_id = $1 AND deleted_at IS NULL AND is_default', [t])
    // The first account (or one asked to be default) becomes the default
    const makeDefault = n === 0 || (req.body?.isDefault === true && v.status === 'Active')
    if (makeDefault) await c.query('UPDATE bank_accounts SET is_default = FALSE WHERE tenant_id = $1 AND is_default', [t])
    const keys = Object.keys(v)
    const { rows: [row] } = await c.query(
      `INSERT INTO bank_accounts (tenant_id, ${keys.join(', ')}, is_default) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}, $${keys.length + 2}) RETURNING ${COLS}`,
      [t, ...Object.values(v), makeDefault && v.status === 'Active'])
    await c.query('COMMIT')
    res.status(201).json(toCamel(row))
  } catch (err) {
    await c.query('ROLLBACK')
    if ((err as { code?: string }).code === '23505') throw new RuleError('This account number is already saved.')
    throw err
  } finally { c.release() }
})

router.put('/:id/default', WRITE, async (req, res) => {
  const t = tenantOf(req), id = Number(req.params.id)
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rows: [a] } = await c.query('SELECT status FROM bank_accounts WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [id, t])
    if (!a) throw new RuleError('Bank account not found.')
    if (a.status !== 'Active') throw new RuleError('An inactive account can\'t be the default — make it Active first.')
    await c.query('UPDATE bank_accounts SET is_default = FALSE WHERE tenant_id = $1 AND is_default', [t])
    await c.query('UPDATE bank_accounts SET is_default = TRUE WHERE id = $1', [id])
    await c.query('COMMIT')
  } catch (err) { await c.query('ROLLBACK'); throw err } finally { c.release() }
  res.json(await list(t))
})

router.put('/:id', WRITE, async (req, res) => {
  const t = tenantOf(req), id = Number(req.params.id), v = clean(req.body ?? {})
  await checkLedger(t, v.coa_code)
  const { rows: [cur] } = await pool.query('SELECT is_default FROM bank_accounts WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [id, t])
  if (!cur) throw new RuleError('Bank account not found.')
  if (cur.is_default && v.status === 'Inactive') throw new RuleError('The default account must stay Active — make another account the default first.')
  const keys = Object.keys(v)
  try {
    const { rows: [row] } = await pool.query(
      `UPDATE bank_accounts SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE id = $1 AND tenant_id = $2 RETURNING ${COLS}`,
      [id, t, ...Object.values(v)])
    res.json(toCamel(row))
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new RuleError('This account number is already saved.')
    throw err
  }
})

router.delete('/:id', WRITE, async (req, res) => {
  const t = tenantOf(req), id = Number(req.params.id)
  const { rows: [cur] } = await pool.query('SELECT is_default FROM bank_accounts WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [id, t])
  if (!cur) throw new RuleError('Bank account not found.')
  const { rows: [{ n }] } = await pool.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM bank_accounts WHERE tenant_id = $1 AND deleted_at IS NULL', [t])
  if (cur.is_default && n > 1) throw new RuleError('This is the default account printed on documents — make another account the default first.')
  await pool.query('UPDATE bank_accounts SET deleted_at = NOW(), is_default = FALSE WHERE id = $1', [id])
  res.json({ ok: true })
})

export default router
