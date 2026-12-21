/**
 * Platform bills (lib/billing.ts) — Business Control → Billing & Plan.
 *
 *   GET  /invoices          the organisation's own bills (this month's is made if due)
 *   GET  /pay-to            where to pay BOSS: the platform's own payment details (UPI, bank) — never an organisation's
 *   GET/PUT /pay-to/settings Super Admin (platform): those details { payee, upiId, bankName, branchName, accountName, accountNo, ifsc, note }
 *   POST /invoices/:id/paid the organisation reports paying a bill: { method, reference, paidOn, amount?, note?, proof? }
 *                           → 'Submitted' until the platform confirms it (the platform is told in-app)
 *   GET  /invoices/:id/proof the payment screenshot (the organisation's own bill, or the Super Admin)
 *   GET  /all               Super Admin: every organisation's bills   ?status=Due|Submitted|Paid|Cancelled
 *   PUT  /:id               Super Admin: { status: 'Paid' | 'Due' | 'Cancelled', reference?, rejectReason? } — confirm a
 *                           payment / mark paid, undo, cancel; 'Due' on a submitted payment rejects it (with the reason)
 *   POST /generate          Super Admin: make this month's bills now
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
/** Who in an organisation may report a payment */
const payer = requireRole('Super Admin', 'Admin', 'Finance Manager')

const STATUSES = ['Due', 'Submitted', 'Paid', 'Cancelled']
export const PAY_METHODS = ['UPI', 'Bank transfer', 'Cheque', 'Cash', 'Other']
const MAX_PROOF = 1_500_000   // characters of a data: URL (≈ 1.1 MB image)
const PROOF_RE = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/

/** A bill for the screen: the screenshot itself is fetched on its own (it can be large) */
const out = (r: Record<string, unknown>) => {
  const { claim_proof, ...rest } = r
  return { ...toCamel(rest), hasProof: !!claim_proof }
}
const by = (req: Parameters<Parameters<typeof router.get>[1]>[0]) => req.user!.support ? req.user!.support.email : req.user!.email

router.get('/invoices', async (req, res) => {
  const tenantId = req.user!.tenantId
  await generateBills(tenantId).catch(() => 0)
  const { rows } = await pool.query(
    `SELECT * FROM tenant_billing_invoices WHERE tenant_id = $1 ORDER BY due_date DESC, id DESC`, [tenantId])
  res.json(rows.map(out))
})

/**
 * Where organisations pay BOSS — set by the platform's Super Admin in Billing & Plan (platform_settings 'billingPayTo').
 * Kept apart from every organisation's own Bank Accounts (those print on that organisation's invoices).
 */
type PayToSettings = { payee: string; upiId: string; bankName: string; branchName: string; accountName: string; accountNo: string; ifsc: string; note: string }
const PAY_TO_KEY = 'billingPayTo'
const PAY_TO_EMPTY: PayToSettings = { payee: 'BOSS Cloud', upiId: '', bankName: '', branchName: '', accountName: '', accountNo: '', ifsc: '', note: '' }
async function loadPayTo(): Promise<PayToSettings> {
  const { rows: [r] } = await pool.query('SELECT value FROM platform_settings WHERE key = $1', [PAY_TO_KEY]).catch(() => ({ rows: [] as { value: PayToSettings }[] }))
  return { ...PAY_TO_EMPTY, ...(r?.value ?? {}) }
}
const platformAdmin = (req: Parameters<Parameters<typeof router.get>[1]>[0]) =>
  req.user!.role === 'Super Admin' && req.user!.tenantId === PLATFORM_TENANT_ID && !req.user!.support

router.get('/pay-to', async (_req, res) => {
  const s = await loadPayTo()
  const has = !!(s.upiId || s.accountNo)
  res.json({
    payee: s.payee || 'BOSS Cloud', note: s.note,
    accounts: has ? [{ bankName: s.bankName, branchName: s.branchName, accountName: s.accountName || s.payee, accountNo: s.accountNo, ifsc: s.ifsc, upiId: s.upiId }] : [],
  })
})

router.get('/pay-to/settings', async (req, res) => {
  if (!platformAdmin(req)) { res.status(403).json({ error: `Only the platform's Super Admin can see the payment details.` }); return }
  res.json(await loadPayTo())
})

router.put('/pay-to/settings', async (req, res) => {
  if (!platformAdmin(req)) { res.status(403).json({ error: `Only the platform's Super Admin can change the payment details.` }); return }
  const b = (req.body ?? {}) as Record<string, unknown>
  const str = (k: string, max: number) => String(b[k] ?? '').trim().slice(0, max)
  const s: PayToSettings = {
    payee: str('payee', 120) || 'BOSS Cloud', upiId: str('upiId', 80).toLowerCase(), bankName: str('bankName', 120), branchName: str('branchName', 120),
    accountName: str('accountName', 120), accountNo: str('accountNo', 30).replace(/\s+/g, ''), ifsc: str('ifsc', 11).toUpperCase(), note: str('note', 300),
  }
  if (s.upiId && !/^[a-z0-9._-]{2,}@[a-z][a-z0-9.-]{1,}$/i.test(s.upiId)) throw new RuleError('The UPI ID looks wrong — it is like name@bank (e.g. bosscloud@hdfcbank).')
  if (s.accountNo && !/^[0-9]{6,18}$/.test(s.accountNo)) throw new RuleError('An account number has 6–18 digits.')
  if (s.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(s.ifsc)) throw new RuleError('The IFSC looks wrong — 11 characters like HDFC0001234.')
  if (s.accountNo && (!s.bankName || !s.ifsc)) throw new RuleError('Give the bank name and IFSC with the account number.')
  if (s.accountNo && !s.accountName) throw new RuleError("Enter the account holder's name with the account number.")
  if (!s.upiId && !s.accountNo) throw new RuleError('Enter a UPI ID or a bank account — organisations need one to pay.')
  await pool.query(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [PAY_TO_KEY, JSON.stringify(s), by(req)])
  res.json(s)
})

router.post('/invoices/:id/paid', payer, async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = (req.body ?? {}) as Record<string, unknown>
  const method = PAY_METHODS.includes(String(b.method)) ? String(b.method) : ''
  const reference = String(b.reference ?? '').trim()
  const paidOn = String(b.paidOn ?? '').slice(0, 10)
  const note = String(b.note ?? '').trim().slice(0, 500)
  const proof = typeof b.proof === 'string' ? b.proof : ''
  if (!method) throw new RuleError('Choose how you paid.')
  if (method !== 'Cash' && reference.length < 4) throw new RuleError('Enter the payment reference — the UTR / transaction ID from your bank or UPI app.')
  if (reference.length > 60) throw new RuleError('The reference is too long (60 characters at most).')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(paidOn))) throw new RuleError('Enter the date you paid.')
  if (paidOn > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) throw new RuleError('The payment date can\'t be in the future.')
  if (proof && (proof.length > MAX_PROOF || !PROOF_RE.test(proof))) throw new RuleError('The screenshot must be a PNG, JPG or WebP image under 1 MB.')

  const { rows: [bill] } = await pool.query('SELECT * FROM tenant_billing_invoices WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), tenantId])
  if (!bill) { res.status(404).json({ error: 'Bill not found' }); return }
  if (bill.status === 'Paid') throw new RuleError('This bill is already paid.')
  if (bill.status === 'Cancelled') throw new RuleError('This bill was cancelled — there is nothing to pay.')
  const amount = b.amount === undefined || b.amount === '' ? Number(bill.amount) : Number(b.amount)
  if (!(amount > 0)) throw new RuleError('Enter the amount you paid.')

  const { rows: [r] } = await pool.query(
    `UPDATE tenant_billing_invoices SET status = 'Submitted', claim_method = $2, claim_ref = $3, claim_date = $4::date, claim_amount = $5,
            claim_note = $6, claim_proof = $7, claimed_by = $8, claimed_at = NOW(), reject_reason = ''
      WHERE id = $1 RETURNING *`, [bill.id, method, reference.slice(0, 60), paidOn, amount, note, proof, by(req)])
  // Tell the platform team (in-app, on the platform's own notifications)
  const { rows: [org] } = await pool.query('SELECT name FROM tenants WHERE id = $1', [tenantId])
  await pool.query(
    `INSERT INTO notifications (tenant_id, channel, subject, status, recipient) VALUES ($1, 'In-App', $2, 'Sent', 'Billing')`,
    [PLATFORM_TENANT_ID, `Payment to verify: ${org?.name ?? 'An organisation'} paid ₹${amount.toLocaleString('en-IN')} for ${bill.invoice_no} (${method}${reference ? ` · ${reference}` : ''})`.slice(0, 200)],
  ).catch(() => undefined)
  res.json(out(r))
})

router.get('/invoices/:id/proof', async (req, res) => {
  const platform = req.user!.role === 'Super Admin' && req.user!.tenantId === PLATFORM_TENANT_ID && !req.user!.support
  const { rows: [r] } = await pool.query(
    `SELECT claim_proof FROM tenant_billing_invoices WHERE id = $1 AND ($2 OR tenant_id = $3)`, [Number(req.params.id), platform, req.user!.tenantId])
  if (!r) { res.status(404).json({ error: 'Bill not found' }); return }
  res.json({ proof: r.claim_proof })
})

router.get('/all', superAdmin, async (req, res) => {
  await generateBills().catch(() => 0)
  const status = String((req.query as Record<string, unknown>).status ?? '')
  const { rows } = await pool.query(
    `SELECT b.*, t.name AS tenant_name, t.code AS tenant_code FROM tenant_billing_invoices b JOIN tenants t ON t.id = b.tenant_id
      WHERE ($1 = '' OR b.status = $1)
      ORDER BY (b.status = 'Submitted') DESC, b.due_date DESC, t.name LIMIT 500`, [STATUSES.includes(status) ? status : ''])
  res.json(rows.map(out))
})

router.put('/:id', superAdmin, async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const status = ['Due', 'Paid', 'Cancelled'].includes(String(b.status)) ? String(b.status) : ''
  if (!status) throw new RuleError('Choose Paid, Due or Cancelled.')
  const { rows: [bill] } = await pool.query('SELECT * FROM tenant_billing_invoices WHERE id = $1', [Number(req.params.id)])
  if (!bill) { res.status(404).json({ error: 'Bill not found' }); return }
  // Confirming a reported payment keeps its reference; rejecting one needs a reason the organisation will see
  const reference = (String(b.reference ?? '').trim() || (status === 'Paid' ? bill.claim_ref : '')).slice(0, 80)
  const rejecting = status === 'Due' && bill.status === 'Submitted'
  const rejectReason = String(b.rejectReason ?? '').trim().slice(0, 300)
  if (rejecting && !rejectReason) throw new RuleError('Say why the payment is not accepted — the organisation sees this.')
  const { rows: [r] } = await pool.query(
    `UPDATE tenant_billing_invoices SET status = $2::varchar,
            paid_at = CASE WHEN $2::varchar = 'Paid' THEN COALESCE(paid_at, claim_date::timestamptz, NOW()) ELSE NULL END,
            reference = CASE WHEN $2::varchar = 'Paid' THEN $3::varchar ELSE '' END, marked_by = $4::varchar,
            reject_reason = CASE WHEN $5 THEN $6::varchar ELSE '' END
      WHERE id = $1 RETURNING *`, [bill.id, status, reference, by(req), rejecting, rejectReason])
  res.json(out(r))
})

router.post('/generate', superAdmin, async (_req, res) => {
  res.json({ made: await generateBills() })
})

export default router
