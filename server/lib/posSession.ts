/**
 * POS cash sessions (register shifts): the shift's bills and totals, and the emails to the
 * organisation's Admins when a register is opened and when it is closed.
 *
 *   opened → who, which counter / branch, when, opening cash
 *   closed → the same plus sales by payment method, expected vs counted cash, and a PDF with
 *            every bill (number, time, customer, payment, amount) and the voided ones
 *
 * Sent through the organisation's own email (Business Control → Email) to its active Admin users
 * (the company email when there are none). Logged in mail_log. Never blocks the register: when email
 * isn't set up, or sending fails, the shift opens / closes as normal.
 */
import type { PoolClient } from 'pg'
import pool, { masterPool } from '../db.js'
import { loadEmail, isMailReady, makeTransport, mailFrom, mailErrorMessage, EMAIL_RE } from './orgMailer.js'
import { htmlToPdf } from './pdf.js'
import { loadPosSettings } from './posSettings.js'
import { platformMailer } from './mailer.js'

type Queryable = Pick<PoolClient, 'query'>

export type SessionRow = {
  id: number; cashier_id: number | null; cashier_name: string | null; counter_name: string | null; branch_code: string | null
  opened_at: string; closed_at: string | null; opening_balance: number; closing_balance: number | null
  expected_balance: number | null; difference: number | null; notes: string | null; status: string
  /** Closed by the auto-close job — the cash was not counted */
  auto_closed?: boolean
}
export type SessionBill = {
  order_no: string; date: string; customer_name: string | null; payment_method: string
  split_payment: string | null; grand_total: number; status: string
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

/** The shift's bills: stamped with the session, or (older bills) same cashier within the shift's hours */
export async function sessionBills(db: Queryable, tenantId: number, s: SessionRow): Promise<SessionBill[]> {
  const { rows } = await db.query(
    `SELECT order_no, date, customer_name, payment_method, split_payment, grand_total::float AS grand_total, status
       FROM pos_orders
      WHERE tenant_id = $1
        AND (session_id = $2 OR (session_id IS NULL AND cashier_id = $3 AND date >= $4 AND date <= COALESCE($5, NOW())))
      ORDER BY date, id`,
    [tenantId, s.id, s.cashier_id, s.opened_at, s.closed_at])
  return rows as SessionBill[]
}

/** What a bill was paid with: { Cash: 700, UPI: 500 } — a split ("UPI: ₹500.00") comes off the main method */
export function paymentsOf(b: Pick<SessionBill, 'payment_method' | 'split_payment' | 'grand_total'>): Record<string, number> {
  const total = r2(b.grand_total)
  const m = /^\s*([A-Za-z ]+?)\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/.exec(b.split_payment ?? '')
  const split = m ? Math.min(total, r2(Number(m[2].replace(/,/g, '')))) : 0
  if (!m || !split) return { [b.payment_method || 'Other']: total }
  const out: Record<string, number> = {}
  out[b.payment_method || 'Other'] = r2(total - split)
  out[m[1]] = r2((out[m[1]] ?? 0) + split)
  return out
}

export function summarise(s: SessionRow, bills: SessionBill[]) {
  const paid = bills.filter(b => b.status !== 'Void')
  const voided = bills.filter(b => b.status === 'Void')
  const byMethod: Record<string, number> = {}
  for (const b of paid) for (const [k, v] of Object.entries(paymentsOf(b))) byMethod[k] = r2((byMethod[k] ?? 0) + v)
  const total = r2(paid.reduce((t, b) => t + Number(b.grand_total), 0))
  const expected = r2(Number(s.opening_balance) + (byMethod.Cash ?? 0))
  return { paid, voided, byMethod, total, expected, voidTotal: r2(voided.reduce((t, b) => t + Number(b.grand_total), 0)) }
}

// ── Email ─────────────────────────────────────────────────────────────────────

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const inr = (n: number | null | undefined) => `₹ ${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

async function recipients(tenantId: number, companyEmail: string, extra: string[] = []): Promise<string[]> {
  const { rows } = await pool.query(`SELECT DISTINCT lower(email) AS email FROM app_users WHERE tenant_id = $1 AND role = 'Admin' AND status = 'Active'`, [tenantId])
  const list = rows.map(r => String(r.email)).filter(e => EMAIL_RE.test(e))
  if (!list.length && EMAIL_RE.test(companyEmail)) list.push(companyEmail.toLowerCase())
  // POS → Config → Alerts: extra addresses (e.g. the store manager)
  for (const e of extra) if (EMAIL_RE.test(e) && !list.includes(e)) list.push(e)
  return list.slice(0, 15)
}

export type PosMailPlan = { send: boolean; to: number; via?: 'organisation' | 'platform'; reason?: string }

/**
 * Whether a shift email goes out, to how many, and through which mailer: the organisation's own
 * email (Business Control → Email), else the platform's SMTP — so Admins are told even before the
 * organisation has set up its own. Returned to the register so the cashier sees what happened.
 */
export async function posMailPlan(tenantId: number, kind: 'opened' | 'closed'): Promise<PosMailPlan> {
  const settings = await loadPosSettings(tenantId)
  if (kind === 'opened' ? !settings.emailOnOpen : !settings.emailOnClose) return { send: false, to: 0, reason: 'turned off in POS → Config → Email alerts' }
  const { rows: [t] } = await masterPool.query('SELECT email FROM tenants WHERE id = $1', [tenantId])
  const to = await recipients(tenantId, String(t?.email ?? ''), settings.extraEmails)
  if (!to.length) return { send: false, to: 0, reason: 'no Admin has an email address' }
  if (isMailReady(await loadEmail(tenantId))) return { send: true, to: to.length, via: 'organisation' }
  if (process.env.SMTP_HOST) return { send: true, to: to.length, via: 'platform' }
  return { send: false, to: 0, reason: 'email is not set up (Business Control → Email)' }
}

/** Email the Admins about a shift that was just opened or closed (runs after the response; never throws) */
export async function notifyPosSession(tenantId: number, sessionId: number, kind: 'opened' | 'closed'): Promise<void> {
  let to: string[] = [], subject = ''
  try {
    // POS → Config → Alerts can turn either email off
    const settings = await loadPosSettings(tenantId)
    if (kind === 'opened' ? !settings.emailOnOpen : !settings.emailOnClose) return
    const mail = await loadEmail(tenantId)
    // The organisation's own email, else the platform's (system notification to its own Admins)
    const own = isMailReady(mail)
    const platform = own ? null : platformMailer()
    if (!own && !platform) { console.log(`[pos] t${tenantId} session ${sessionId} ${kind}: no email set up (organisation or platform) — no notification`); return }
    const { rows: [s] } = await pool.query<SessionRow>('SELECT * FROM pos_cash_sessions WHERE id = $1 AND tenant_id = $2', [sessionId, tenantId])
    if (!s) { platform?.transport.close(); return }
    const { rows: [t] } = await masterPool.query('SELECT name, email, timezone FROM tenants WHERE id = $1', [tenantId])
    const org = String(t?.name ?? mail.fromName ?? 'BOSS Cloud')
    const tz = String(t?.timezone || 'Asia/Kolkata')
    const when = (d: string | null) => d ? new Date(d).toLocaleString('en-IN', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
    const time = (d: string) => new Date(d).toLocaleTimeString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit' })
    to = await recipients(tenantId, String(t?.email ?? ''), settings.extraEmails)
    if (!to.length) { console.log(`[pos] t${tenantId}: no Admin email to notify`); platform?.transport.close(); return }

    const counter = s.counter_name || 'POS'
    const { rows: [cfg] } = await pool.query(`SELECT doc_templates->'brand'->>'primaryColor' AS colour FROM system_config WHERE tenant_id = $1`, [tenantId])
    const colour = /^#[0-9a-f]{6}$/i.test(cfg?.colour ?? '') ? cfg.colour : '#2545d3'
    const row = (k: string, v: string, strong = false) =>
      `<tr><td style="padding:5px 0;color:#64748b">${esc(k)}</td><td style="padding:5px 0;text-align:right;${strong ? 'font-weight:700;color:#0f172a' : 'color:#0f172a'}">${v}</td></tr>`
    const details = [
      row('Counter', esc(counter)), row('Branch', esc(s.branch_code || '—')), row('Cashier', esc(s.cashier_name || '—')),
      row('Opened', esc(when(s.opened_at))), row('Opening cash', esc(inr(s.opening_balance))),
    ]
    let attachment: { filename: string; content: Buffer | string; contentType: string } | undefined
    let headline: string

    if (kind === 'opened') {
      subject = `POS register opened — ${counter} · ${s.cashier_name ?? ''}`.trim()
      headline = `<b>${esc(s.cashier_name || 'A cashier')}</b> opened the <b>${esc(counter)}</b> register.`
    } else {
      const bills = await sessionBills(pool, tenantId, s)
      const sum = summarise(s, bills)
      // Auto-closed (POS → Config → Shift & cash): nobody counted the drawer — no difference to show
      const counted = s.closing_balance !== null && s.closing_balance !== undefined
      const diff = counted ? r2(Number(s.closing_balance) - sum.expected) : null
      subject = `POS register ${s.auto_closed ? 'closed automatically' : 'closed'} — ${counter} · ${sum.paid.length} bill${sum.paid.length === 1 ? '' : 's'} · ${inr(sum.total)}`
      headline = s.auto_closed
        ? `The <b>${esc(counter)}</b> register (${esc(s.cashier_name || 'cashier')}) was still open and was <b>closed automatically</b> at ${esc(time(s.closed_at ?? new Date().toISOString()))}. <b>The cash was not counted</b> — count the drawer and note it. The full summary with every bill is attached.`
        : `<b>${esc(s.cashier_name || 'The cashier')}</b> closed the <b>${esc(counter)}</b> register. The full summary with every bill is attached.`
      details.push(
        row('Closed', esc(when(s.closed_at))),
        row('Bills', String(sum.paid.length) + (sum.voided.length ? ` (+ ${sum.voided.length} voided)` : '')),
        ...Object.entries(sum.byMethod).map(([k, v]) => row(`${k} sales`, esc(inr(v)))),
        row('Total sales', esc(inr(sum.total)), true),
        row('Expected cash', esc(inr(sum.expected))),
        row('Counted cash', diff === null ? '<span style="color:#b45309;font-weight:700">Not counted</span>' : esc(inr(s.closing_balance)), true),
        ...(diff === null ? [] : [row('Difference', `<span style="color:${diff < 0 ? '#dc2626' : diff > 0 ? '#d97706' : '#16a34a'};font-weight:700">${diff > 0 ? '+' : diff < 0 ? '−' : ''}${esc(inr(Math.abs(diff)))} ${diff < 0 ? 'short' : diff > 0 ? 'over' : 'exact'}</span>`)]),
      )
      if (s.notes) details.push(row('Notes', esc(s.notes)))
      const html = closingReportHtml({ org, colour, counter, s, sum, diff, when, time })
      const base = `POS ${counter} ${new Date(s.closed_at ?? Date.now()).toISOString().slice(0, 10)}`.replace(/[^\w .()&-]+/g, '-')
      try { attachment = { filename: `${base}.pdf`, content: await htmlToPdf(html), contentType: 'application/pdf' } }
      catch (err) {
        console.error('[pos] PDF failed, attaching HTML:', (err as Error).message)
        attachment = { filename: `${base}.html`, content: html, contentType: 'text/html; charset=utf-8' }
      }
    }

    const body = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0">
    <tr><td style="background:${colour};padding:14px 22px;color:#fff;font-size:16px;font-weight:700">${esc(org)} · POS</td></tr>
    <tr><td style="padding:20px 22px;font-size:14px">
      <p style="margin:0 0 14px;line-height:1.5">${headline}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;border-top:1px solid #e2e8f0">${details.join('')}</table>
    </td></tr>
    <tr><td style="padding:10px 22px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8">Automatic notification from BOSS Cloud — sent to the organisation's Admins</td></tr>
  </table></body></html>`

    const transport = platform?.transport ?? makeTransport(mail)
    const from = platform ? platform.from : mailFrom(mail)
    const replyTo = platform ? (EMAIL_RE.test(String(t?.email ?? '')) ? String(t.email) : undefined) : mail.fromEmail
    let status: 'Sent' | 'Failed' = 'Sent', error = ''
    try {
      await transport.sendMail({ from, to, replyTo, subject, html: body,
        text: subject, attachments: attachment ? [attachment] : undefined })
    } catch (err) { status = 'Failed'; error = mailErrorMessage(err) + (platform ? ' (platform email)' : '') }
    finally { transport.close() }
    await pool.query(
      `INSERT INTO mail_log (tenant_id, doc_type, doc_no, to_addrs, cc_addrs, subject, status, error, sent_by) VALUES ($1,'pos-session',$2,$3,'',$4,$5,$6,NULL)`,
      [tenantId, `SESSION-${sessionId}`, to.join(', '), subject.slice(0, 200), status, error])
    if (status === 'Failed') console.error(`[pos] t${tenantId} session ${sessionId} ${kind} email failed: ${error}`)
  } catch (err) {
    console.error(`[pos] t${tenantId} session ${sessionId} ${kind} notification:`, (err as Error).message)
  }
}

/** The closing report (A4): shift details, sales by payment method, cash count, every bill */
export function closingReportHtml(o: {
  org: string; colour: string; counter: string; s: SessionRow; sum: ReturnType<typeof summarise>; diff: number | null
  when: (d: string | null) => string; time: (d: string) => string
}): string {
  const { s, sum } = o
  const billRows = (list: SessionBill[]) => list.map((b, i) => {
    const pays = Object.entries(paymentsOf(b)).map(([k, v]) => Object.keys(paymentsOf(b)).length > 1 ? `${k} ${inr(v)}` : k).join(' + ')
    return `<tr><td class="c">${i + 1}</td><td><b>${esc(b.order_no)}</b></td><td>${esc(o.time(b.date))}</td><td>${esc(b.customer_name || 'Walk-in Customer')}</td><td>${esc(pays)}</td><td class="r">${esc(inr(b.grand_total))}</td></tr>`
  }).join('')
  const kv = (k: string, v: string, cls = '') => `<tr class="${cls}"><th>${esc(k)}</th><td>${v}</td></tr>`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>POS closing — ${esc(o.counter)}</title><style>
  @page { size: A4; margin: 14mm 12mm; }
  body { font-family: 'Noto Sans', 'Segoe UI', Arial, sans-serif; color: #0f172a; font-size: 11px; margin: 0; }
  h1 { margin: 0; font-size: 18px; } .sub { color: #64748b; margin-top: 2px; }
  .head { border-bottom: 3px solid ${o.colour}; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
  .head .t { font-size: 14px; font-weight: 700; color: ${o.colour}; text-transform: uppercase; letter-spacing: .04em; }
  .grid { display: flex; gap: 12px; margin-bottom: 12px; } .box { flex: 1; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; }
  .box h3 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #64748b; }
  .kv { width: 100%; border-collapse: collapse; } .kv th { text-align: left; font-weight: 400; color: #475569; padding: 2px 0; } .kv td { text-align: right; padding: 2px 0; }
  .kv tr.b td, .kv tr.b th { font-weight: 700; color: #0f172a; border-top: 1px solid #e2e8f0; padding-top: 4px; }
  table.bills { width: 100%; border-collapse: collapse; margin-top: 4px; table-layout: fixed; }
  .bills th:nth-child(1) { width: 5%; } .bills th:nth-child(2) { width: 14%; } .bills th:nth-child(3) { width: 11%; }
  .bills th:nth-child(4) { width: 34%; } .bills th:nth-child(5) { width: 22%; } .bills th:nth-child(6) { width: 14%; }
  .bills td { overflow-wrap: anywhere; } .bills th { background: #f1f5f9; text-align: left; padding: 5px 6px; font-size: 10px; text-transform: uppercase; color: #475569; }
  .bills td { padding: 4px 6px; border-bottom: 1px solid #eef2f6; } .bills tfoot td { font-weight: 700; border-top: 2px solid #cbd5e1; border-bottom: 0; }
  .r { text-align: right; } .c { text-align: center; color: #94a3b8; } h2 { font-size: 12px; margin: 14px 0 4px; }
  .void td { color: #94a3b8; text-decoration: line-through; } .foot { margin-top: 16px; color: #94a3b8; font-size: 9px; }
</style></head><body>
  <div class="head"><div><h1>${esc(o.org)}</h1><div class="sub">${esc(o.counter)} · Branch ${esc(s.branch_code || '—')}</div></div><div class="t">POS Closing Summary</div></div>
  <div class="grid">
    <div class="box"><h3>Shift</h3><table class="kv">
      ${kv('Cashier', esc(s.cashier_name || '—'))}${kv('Opened', esc(o.when(s.opened_at)))}${kv('Closed', esc(o.when(s.closed_at)))}
      ${kv('Bills', String(sum.paid.length))}${sum.voided.length ? kv('Voided bills', `${sum.voided.length} (${esc(inr(sum.voidTotal))})`) : ''}
    </table></div>
    <div class="box"><h3>Sales</h3><table class="kv">
      ${Object.entries(sum.byMethod).map(([k, v]) => kv(k, esc(inr(v)))).join('') || kv('No sales', esc(inr(0)))}
      ${kv('Total sales', esc(inr(sum.total)), 'b')}
    </table></div>
    <div class="box"><h3>Cash count</h3><table class="kv">
      ${kv('Opening cash', esc(inr(s.opening_balance)))}${kv('Cash sales', esc(inr(sum.byMethod.Cash ?? 0)))}${kv('Expected', esc(inr(sum.expected)))}
      ${o.diff === null
        ? kv('Counted', 'Not counted (closed automatically)', 'b')
        : kv('Counted', esc(inr(s.closing_balance)), 'b') + kv('Difference', `${o.diff > 0 ? '+' : o.diff < 0 ? '−' : ''}${esc(inr(Math.abs(o.diff)))} ${o.diff < 0 ? 'short' : o.diff > 0 ? 'over' : 'exact'}`)}
    </table></div>
  </div>
  ${s.notes ? `<p><b>Notes:</b> ${esc(s.notes)}</p>` : ''}
  <h2>Bills (${sum.paid.length})</h2>
  <table class="bills"><thead><tr><th class="c">#</th><th>Bill No</th><th>Time</th><th>Customer</th><th>Payment</th><th class="r">Amount</th></tr></thead>
    <tbody>${billRows(sum.paid) || '<tr><td colspan="6" class="c">No bills in this shift</td></tr>'}</tbody>
    <tfoot><tr><td></td><td colspan="4">Total</td><td class="r">${esc(inr(sum.total))}</td></tr></tfoot></table>
  ${sum.voided.length ? `<h2>Voided bills (${sum.voided.length})</h2><table class="bills"><thead><tr><th class="c">#</th><th>Bill No</th><th>Time</th><th>Customer</th><th>Payment</th><th class="r">Amount</th></tr></thead><tbody>${billRows(sum.voided).replace(/<tr>/g, '<tr class="void">')}</tbody></table>` : ''}
  <div class="foot">Generated by BOSS Cloud on ${esc(o.when(new Date().toISOString()))}</div>
</body></html>`
}
