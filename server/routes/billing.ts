/**
 * Platform bills (lib/billing.ts) — Business Control → Billing & Plan.
 *
 *   GET /invoices        the organisation's own bills (this month's is made if due)
 *   GET /pay-to          where to pay: the platform's bank accounts / UPI (its Bank Accounts settings)
 *   GET /all             Super Admin: every organisation's bills   ?status=Due|Paid|Cancelled
 *   PUT /:id             Super Admin: { status: 'Paid' | 'Due' | 'Cancelled', reference? } — mark paid / undo / cancel
 *   POST /generate       Super Admin: make this month's bills now
 */
import { Router } from 'express'
// Platform billing is kept in the master DB
import { masterPool as pool, PLATFORM_TENANT_ID } from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { generateBills } from '../lib/billing.js'

const router = Router()
router.use(authenticate)
const superAdmin = requireRole('Super Admin')

router.get('/invoices', async (req, res) => {
  const tenantId = req.user!.tenantId
  await generateBills(tenantId).catch(() => 0)
  const { rows } = await pool.query(
    `SELECT * FROM tenant_billing_invoices WHERE tenant_id = $1 ORDER BY due_date DESC, id DESC`, [tenantId])
  res.json(rows.map(toCamel))
})

router.get('/pay-to', async (_req, res) => {
  const [{ rows: [org] }, { rows: accounts }] = await Promise.all([
    pool.query('SELECT name FROM tenants WHERE id = $1', [PLATFORM_TENANT_ID]),
    pool.query(
      `SELECT bank_name, branch_name, account_name, account_no, ifsc, upi_id FROM bank_accounts
        WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Active' ORDER BY is_default DESC, id`, [PLATFORM_TENANT_ID]).catch(() => ({ rows: [] })),
  ])
  res.json({ payee: org?.name ?? '', accounts: accounts.map(toCamel) })
})

router.get('/all', superAdmin, async (req, res) => {
  await generateBills().catch(() => 0)
  const status = String((req.query as Record<string, unknown>).status ?? '')
  const { rows } = await pool.query(
    `SELECT b.*, t.name AS tenant_name, t.code AS tenant_code FROM tenant_billing_invoices b JOIN tenants t ON t.id = b.tenant_id
      WHERE ($1 = '' OR b.status = $1) ORDER BY b.due_date DESC, t.name LIMIT 500`, [['Due', 'Paid', 'Cancelled'].includes(status) ? status : ''])
  res.json(rows.map(toCamel))
})

router.put('/:id', superAdmin, async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const status = ['Due', 'Paid', 'Cancelled'].includes(String(b.status)) ? String(b.status) : ''
  if (!status) throw new RuleError('Choose Paid, Due or Cancelled.')
  const reference = String(b.reference ?? '').trim().slice(0, 80)
  const by = req.user!.support ? req.user!.support.email : req.user!.email
  const { rows: [r] } = await pool.query(
    `UPDATE tenant_billing_invoices SET status = $2::varchar,
            paid_at = CASE WHEN $2::varchar = 'Paid' THEN COALESCE(paid_at, NOW()) ELSE NULL END,
            reference = CASE WHEN $2::varchar = 'Paid' THEN $3::varchar ELSE '' END, marked_by = $4::varchar
      WHERE id = $1 RETURNING *`, [Number(req.params.id), status, reference, by])
  if (!r) { res.status(404).json({ error: 'Bill not found' }); return }
  res.json(toCamel(r))
})

router.post('/generate', superAdmin, async (_req, res) => {
  res.json({ made: await generateBills() })
})

export default router
