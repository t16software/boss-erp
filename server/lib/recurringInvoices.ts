/**
 * Recurring sales invoices (Sales → Invoice → Recurring: weekly / monthly / quarterly / yearly, optional end date).
 *
 * Once the first invoice is posted, every hour each organisation's due schedules make their next invoice — same
 * customer, lines and prices, dated the due date — through the normal invoice code (numbering, GST, ledger, stock):
 *   recurring_mode 'draft'  saved as a Draft for someone to check and post
 *   recurring_mode 'email'  posted and emailed to the customer as a PDF (a standard tax invoice drawn here, since
 *                           no browser is open); if posting is refused (credit limit, locked period …) it is saved
 *                           as a Draft instead and the reason shown on the schedule
 * Missed periods (server down) are caught up, at most 12 per run. Dates count from the first invoice's date
 * (31 Jan → 28 Feb → 31 Mar). A unique index (parent, date) and a row lock keep two servers from doubling up.
 * Disable with RECURRING_INVOICES=off.
 */
import type { PoolClient } from 'pg'
import pool, { runWithTenant, PLATFORM_TENANT_ID } from '../db.js'
import { listTenantIds } from './tenant-db.js'
import { tenantToday } from './tenantTime.js'
import { RuleError } from './sales-rules.js'
import { insertSalesInvoice } from '../routes/sales-flow.js'
import { loadEmail, isMailReady, makeTransport, mailFrom, mailErrorMessage } from './orgMailer.js'
import { htmlToPdf } from './pdf.js'
import { payslipDesign } from './hr/payslipDoc.js'
import { rupeesInWords } from './hr/bankAdvice.js'

type J = Record<string, any>   // eslint-disable-line @typescript-eslint/no-explicit-any
export const FREQUENCIES = ['weekly', 'monthly', 'quarterly', 'yearly'] as const

/** SQL: the n-th date after `anchor` for a frequency (month ends stay month ends) */
const NTH = `(CASE $FREQ WHEN 'weekly' THEN $ANCHOR + ($N * 7) WHEN 'monthly' THEN ($ANCHOR + make_interval(months => $N))::date
  WHEN 'quarterly' THEN ($ANCHOR + make_interval(months => $N * 3))::date WHEN 'yearly' THEN ($ANCHOR + make_interval(years => $N))::date END)`
const nth = (freq: string, anchor: string, n: string) => NTH.replace(/\$FREQ/g, freq).replace(/\$ANCHOR/g, anchor).replace(/\$N/g, n)

/**
 * After an invoice is saved: its next date (or none). Made invoices never repeat themselves.
 * The first one counts from the invoice's own date.
 */
export async function refreshRecurring(db: PoolClient | typeof pool, tenantId: number, invoiceId: number) {
  await db.query(
    `UPDATE sales_invoices SET
       recurring_mode = CASE WHEN recurring_mode IN ('draft','email') THEN recurring_mode ELSE 'draft' END,
       recurring_next_date = CASE WHEN recurring_parent_id IS NULL AND recurring_frequency IN ('weekly','monthly','quarterly','yearly')
         THEN ${nth('recurring_frequency', 'date', '(recurring_count + 1)')} ELSE NULL END
     WHERE tenant_id = $1 AND id = $2`, [tenantId, invoiceId])
}

const money = (n: number) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))
const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })

/** A plain GST tax invoice (A4) for emailing without a browser */
export function invoicePdfHtml(o: { company: J; bank?: J | null; inv: J; customer: J }): string {
  const { company: c, inv, customer: cu } = o
  const items = (Array.isArray(inv.items) ? inv.items : []) as J[]
  const igst = inv.gst_type === 'igst'
  const tax = Number(inv.total_tax)
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 14mm 12mm; } body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 10.5px; color: #0f172a; }
  .top { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 8px; }
  .top h1 { margin: 0; font-size: 16px; } .top p { margin: 1px 0; color: #475569; } .title { text-align: right; }
  .title h2 { margin: 0; font-size: 18px; letter-spacing: .06em; } .grid { display: flex; gap: 16px; margin: 12px 0; }
  .grid > div { flex: 1; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px; } .grid h4 { margin: 0 0 4px; font-size: 9.5px; text-transform: uppercase; color: #64748b; }
  .grid p { margin: 1px 0; } table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #cbd5e1; padding: 4px 5px; }
  th { background: #f1f5f9; font-size: 9px; text-transform: uppercase; text-align: left; } .r { text-align: right; white-space: nowrap; }
  .tot { width: 46%; margin: 10px 0 0 auto; } .tot td { border: 0; padding: 3px 5px; } .tot tr.g td { border-top: 2px solid #0f172a; font-weight: 800; font-size: 12px; }
  .words { margin-top: 8px; font-style: italic; } .foot { display: flex; justify-content: space-between; margin-top: 26px; }
  .sig { text-align: right; } .sig .line { margin-top: 34px; border-top: 1px solid #0f172a; padding-top: 3px; }
  </style></head><body>
  <div class="top"><div><h1>${esc(c.companyName)}</h1>${c.address ? `<p>${esc(c.address)}</p>` : ''}${c.gstNumber ? `<p>GSTIN ${esc(c.gstNumber)}</p>` : ''}${c.email || c.phone ? `<p>${esc([c.phone, c.email].filter(Boolean).join(' · '))}</p>` : ''}</div>
    <div class="title"><h2>TAX INVOICE</h2><p>No. <b>${esc(inv.sinv_no)}</b></p><p>Date ${esc(fmtDay(inv.date))}</p><p>Due ${esc(fmtDay(inv.due_date))}</p></div></div>
  <div class="grid"><div><h4>Bill to</h4><p><b>${esc(cu.name)}</b></p>${inv.bill_to || cu.address ? `<p>${esc(inv.bill_to || cu.address)}</p>` : ''}${cu.gst_no ? `<p>GSTIN ${esc(cu.gst_no)}</p>` : ''}</div>
    ${inv.ship_to ? `<div><h4>Ship to</h4><p>${esc(inv.ship_to)}</p></div>` : ''}</div>
  <table><thead><tr><th>#</th><th>Item</th><th>HSN/SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Disc %</th><th class="r">GST %</th><th class="r">Amount</th></tr></thead>
  <tbody>${items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.productName)}${i.description ? `<div style="color:#64748b">${esc(i.description)}</div>` : ''}</td><td>${esc(i.hsn ?? i.hsnCode ?? '')}</td>
    <td class="r">${esc(i.qty)} ${esc(i.unit ?? '')}</td><td class="r">${money(i.unitPrice)}</td><td class="r">${Number(i.discountPct) ? esc(i.discountPct) : '—'}</td><td class="r">${esc(i.taxPct ?? 0)}</td><td class="r">${money(Number(i.amount) - Number(i.discountAmount || 0))}</td></tr>`).join('')}</tbody></table>
  <table class="tot"><tr><td>Taxable value</td><td class="r">${money(Number(inv.subtotal) - Number(inv.total_discount))}</td></tr>
    ${tax ? (igst ? `<tr><td>IGST</td><td class="r">${money(tax)}</td></tr>` : `<tr><td>CGST</td><td class="r">${money(tax / 2)}</td></tr><tr><td>SGST</td><td class="r">${money(tax / 2)}</td></tr>`) : ''}
    <tr class="g"><td>Total</td><td class="r">₹${money(Number(inv.grand_total))}</td></tr></table>
  <div class="words">${esc(rupeesInWords(Number(inv.grand_total)))}</div>
  <div class="foot"><div>${o.bank ? `<b>Pay to</b><br>${esc(o.bank.bank_name)}${o.bank.branch_name ? `, ${esc(o.bank.branch_name)}` : ''}<br>A/c ${esc(o.bank.account_no)}${o.bank.ifsc ? ` · IFSC ${esc(o.bank.ifsc)}` : ''}${o.bank.upi_id ? `<br>UPI ${esc(o.bank.upi_id)}` : ''}` : ''}${inv.notes ? `<p>${esc(inv.notes)}</p>` : ''}</div>
    <div class="sig">for <b>${esc(c.companyName)}</b><div class="line">Authorised Signatory</div></div></div>
  </body></html>`
}

/** Email a posted invoice to its customer; returns '' or why it was not sent */
async function emailInvoice(tenantId: number, invoiceId: number): Promise<string> {
  const s = await loadEmail(tenantId)
  if (!isMailReady(s)) return 'Not emailed — email is not set up (Business Control → Email).'
  const { rows: [inv] } = await pool.query('SELECT * FROM sales_invoices WHERE tenant_id = $1 AND id = $2', [tenantId, invoiceId])
  const { rows: [cu] } = await pool.query('SELECT name, email, address, gst_no FROM customers WHERE tenant_id = $1 AND id = $2', [tenantId, inv.customer_id])
  if (!cu?.email) return `Not emailed — ${cu?.name ?? 'the customer'} has no email address.`
  const company = await payslipDesign(pool, tenantId)
  const { rows: [bank] } = await pool.query(`SELECT * FROM bank_accounts WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Active' ORDER BY is_default DESC, id LIMIT 1`, [tenantId]).catch(() => ({ rows: [] as J[] }))
  const pdf = await htmlToPdf(invoicePdfHtml({ company, bank, inv: { ...inv, date: sqlDay(inv.date), due_date: sqlDay(inv.due_date) }, customer: cu }))
  const subject = `Invoice ${inv.sinv_no} from ${company.companyName} — ₹${money(Number(inv.grand_total))}`
  const transport = makeTransport(s)
  let error = ''
  try {
    await transport.sendMail({
      from: mailFrom(s), to: cu.email, replyTo: s.fromEmail, subject,
      text: `Dear ${cu.name},\n\nPlease find invoice ${inv.sinv_no} dated ${fmtDay(sqlDay(inv.date))} for ₹${money(Number(inv.grand_total))}, due by ${fmtDay(sqlDay(inv.due_date))}.\n\nRegards,\n${s.fromName || company.companyName}`,
      attachments: [{ filename: `Invoice ${inv.sinv_no}.pdf`, content: pdf, contentType: 'application/pdf' }],
    })
  } catch (err) { error = mailErrorMessage(err) } finally { transport.close() }
  await pool.query(`INSERT INTO mail_log (tenant_id, doc_type, doc_no, to_addrs, cc_addrs, subject, status, error, sent_by) VALUES ($1,'Invoice',$2,$3,'',$4,$5,$6,NULL)`,
    [tenantId, inv.sinv_no, cu.email, subject, error ? 'Failed' : 'Sent', error])
  return error ? `Not emailed — ${error}` : ''
}

const sqlDay = (d: unknown) => d instanceof Date
  ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  : String(d ?? '').slice(0, 10)

export type MadeInvoice = { scheduleNo: string; sinvNo: string; date: string; status: string; note: string }

/** Make every due invoice for one organisation (only `onlyId` when given); returns what was made */
export async function makeDueInvoices(tenantId: number, onlyId?: number): Promise<MadeInvoice[]> {
  return runWithTenant(tenantId, async () => {
    const today = await tenantToday(pool, tenantId)
    const { rows: due } = await pool.query(
      `SELECT id FROM sales_invoices WHERE tenant_id = $1 AND recurring_next_date IS NOT NULL AND recurring_next_date <= $2
         AND recurring_parent_id IS NULL AND NOT recurring_paused AND deleted_at IS NULL AND status NOT IN ('Draft','Cancelled')
         AND recurring_frequency IN ('weekly','monthly','quarterly','yearly') AND ($3::int IS NULL OR id = $3) ORDER BY recurring_next_date, id`,
      [tenantId, today, onlyId ?? null])
    const made: MadeInvoice[] = []
    for (const { id } of due) {
      for (let k = 0; k < 12; k++) {                 // catch up missed periods, a few at a time
        const one = await makeNext(tenantId, id, today)
        if (!one) break
        made.push(one)
      }
    }
    return made
  })
}

/** Make the next invoice of one schedule if it is due; null when nothing is due (or it ended) */
async function makeNext(tenantId: number, scheduleId: number, today: string): Promise<MadeInvoice | null> {
  const client = await pool.connect()
  let result: MadeInvoice | null = null, emailId = 0
  try {
    await client.query('BEGIN')
    const { rows: [t] } = await client.query(
      `SELECT * FROM sales_invoices WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE SKIP LOCKED`, [tenantId, scheduleId])
    const next = t?.recurring_next_date ? sqlDay(t.recurring_next_date) : ''
    if (!t || !next || next > today || t.recurring_paused || t.status === 'Draft' || t.status === 'Cancelled') { await client.query('ROLLBACK'); return null }
    const end = t.recurring_end_date ? sqlDay(t.recurring_end_date) : ''
    if (end && next > end) {
      // Contract over: the schedule ends here
      await client.query(`UPDATE sales_invoices SET recurring_next_date = NULL WHERE id = $1`, [t.id])
      await client.query('COMMIT'); return null
    }
    const gapDays = Math.max(0, Math.round((new Date(`${sqlDay(t.due_date)}T00:00:00Z`).getTime() - new Date(`${sqlDay(t.date)}T00:00:00Z`).getTime()) / 86_400_000))
    const due = new Date(`${next}T00:00:00Z`); due.setUTCDate(due.getUTCDate() + gapDays)
    const body = {
      date: next, dueDate: due.toISOString().slice(0, 10), customerId: t.customer_id, branchCode: t.branch_code,
      items: t.items, notes: t.notes, billTo: t.bill_to, shipTo: t.ship_to, taxMode: t.tax_mode, gstType: t.gst_type,
      updatedBy: 'Recurring', recurringFrequency: 'none',
    }
    let status = t.recurring_mode === 'email' ? 'Posted' : 'Draft', note = ''
    await client.query('SAVEPOINT made')
    let r: { id: number; sinvNo: string }
    try { r = await insertSalesInvoice(client, tenantId, { ...body, status }) }
    catch (err) {
      if (status !== 'Posted' || !(err instanceof RuleError)) throw err
      // Can't post (credit limit, locked period …): keep it as a draft to look at
      await client.query('ROLLBACK TO SAVEPOINT made')
      note = `Saved as a draft — could not post: ${err.message}`
      status = 'Draft'
      r = await insertSalesInvoice(client, tenantId, { ...body, status })
    }
    await client.query('UPDATE sales_invoices SET recurring_parent_id = $2 WHERE id = $1', [r.id, t.id])
    await client.query(
      `UPDATE sales_invoices SET recurring_count = recurring_count + 1, recurring_last_error = $2,
         recurring_next_date = ${nth('recurring_frequency', 'date', '(recurring_count + 2)')} WHERE id = $1`, [t.id, note])
    await client.query('COMMIT')
    result = { scheduleNo: t.sinv_no, sinvNo: r.sinvNo, date: next, status, note }
    if (status === 'Posted') emailId = r.id
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    // Can't be made at all (e.g. a product was deleted): say so on the schedule and try again next hour
    const msg = err instanceof RuleError ? err.message : (err as Error).message
    await pool.query('UPDATE sales_invoices SET recurring_last_error = $2 WHERE id = $1', [scheduleId, `Next invoice not made: ${msg}`.slice(0, 500)]).catch(() => {})
    if (!(err instanceof RuleError)) console.error(`[recurring] t${tenantId} invoice ${scheduleId}:`, msg)
    return null
  } finally { client.release() }
  if (emailId) {
    const why = await emailInvoice(tenantId, emailId).catch(e => `Not emailed — ${(e as Error).message}`)
    if (why && result) {
      result.note = why
      await pool.query('UPDATE sales_invoices SET recurring_last_error = $2 WHERE id = $1', [scheduleId, `${result.sinvNo}: ${why}`.slice(0, 500)])
    }
  }
  return result
}

let busy = false
async function tick() {
  if (busy) return
  busy = true
  try {
    for (const id of [PLATFORM_TENANT_ID, ...await listTenantIds()]) {
      try {
        const made = await makeDueInvoices(id)
        if (made.length) console.info(`[recurring] t${id}: made ${made.map(m => `${m.sinvNo} (${m.status})`).join(', ')}`)
      } catch (e) {
        // Columns not there yet (migration pending) or the database unreachable — next hour
        if (!/recurring_|does not exist/.test((e as Error).message)) console.error(`[recurring] t${id}:`, (e as Error).message)
      }
    }
  } finally { busy = false }
}

export function startRecurringInvoices() {
  if (process.env.RECURRING_INVOICES === 'off' || process.env.NODE_ENV === 'test') return
  const run = () => { tick().catch(e => console.error('[recurring]:', (e as Error).message)) }
  setTimeout(run, 60_000)
  setInterval(run, 60 * 60 * 1000).unref()
}
