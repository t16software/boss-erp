/**
 * Platform bills: each active organisation on a paid plan gets one bill a month for its plan's monthly price,
 * due on the 10th (7 days after it is made, if later). Bills are made on the first check of the month (server start, every few hours, and when an
 * organisation opens Billing & Plan); a month already billed is never billed again. Paid by bank transfer / UPI
 * to the platform's own bank account, and marked paid by the Super Admin (routes/billing.ts).
 */
import { masterPool, PLATFORM_TENANT_ID } from '../db.js'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const BILL_DUE_DAY = 10

/** This month in India (YYYY-MM) */
export function billingMonth(now = new Date()) {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return ymd.slice(0, 7)
}

/** Make this month's bills (all organisations, or one) — returns how many were made */
export async function generateBills(onlyTenantId?: number): Promise<number> {
  const month = billingMonth()
  const [y, m] = month.split('-').map(Number)
  const { rowCount } = await masterPool.query(
    `INSERT INTO tenant_billing_invoices (tenant_id, invoice_no, period, period_key, due_date, amount, currency, status, plan_name)
     SELECT t.id, 'BOSS-' || $1 || '-' || lpad(t.id::text, 4, '0'), $2, $3, GREATEST($4::date, CURRENT_DATE + 7), p.monthly_price, COALESCE(NULLIF(p.currency, ''), 'INR'), 'Due', p.name
       FROM tenants t JOIN plans p ON p.id = t.plan_id
      WHERE t.status = 'Active' AND t.id <> $5 AND p.monthly_price > 0 AND ($6::int IS NULL OR t.id = $6)
     ON CONFLICT (tenant_id, period_key) WHERE period_key IS NOT NULL DO NOTHING`,
    [month.replace('-', ''), `${MONTHS[m - 1]} ${y}`, month, `${month}-${String(BILL_DUE_DAY).padStart(2, '0')}`, PLATFORM_TENANT_ID, onlyTenantId ?? null])
  return rowCount ?? 0
}

/** Check for new bills now and every 6 hours (a new month starts its bills within hours) */
export function startBilling() {
  const run = () => { generateBills().catch(err => console.error('[billing]', err instanceof Error ? err.message : err)) }
  run()
  setInterval(run, 6 * 60 * 60 * 1000).unref()
}
