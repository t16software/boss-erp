/**
 * WhatsApp Business — the organisation's side: contacts, message log, sending with the 24-hour
 * rule, the webhook (incoming messages, delivery status, template approvals), automatic
 * notifications and campaign sending.
 *
 * 24-hour rule: free-form messages (text, documents) only within 24 h of the contact's last
 * message; otherwise an approved template must open the conversation.
 */
import type { Pool, PoolClient } from 'pg'
import { decryptSecret, encryptSecret } from '../secrets.js'
import { tenantTimeZone, dayIn } from '../tenantTime.js'
import { sqlDate } from '../sales-rules.js'
import { WaError, sendDocument, sendTemplate, sendText, toWaId, uploadMedia, type WaCreds } from './cloud.js'

type Q = Pick<Pool | PoolClient, 'query'>
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

// ── Settings ──────────────────────────────────────────────────────────────────
export type Purpose = 'invoice' | 'payment' | 'reminder' | 'dispatch' | 'booking' | 'document' | 'custom'
export type NotifyRule = { on: boolean; templateId: number | null; afterDays?: number; everyDays?: number; max?: number }
export type WaSettings = {
  creds: WaCreds; verifyToken: string; displayPhone: string; verifiedName: string; quality: string; status: string; lastError: string
  countryCode: string; botOn: boolean; notify: Partial<Record<Exclude<Purpose, 'document' | 'custom'>, NotifyRule>>; notifySince: string | null
}
export async function loadWa(db: Q, tenantId: number): Promise<WaSettings> {
  await db.query('INSERT INTO wa_settings (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING', [tenantId])
  const { rows: [r] } = await db.query('SELECT * FROM wa_settings WHERE tenant_id = $1', [tenantId])
  let sec: { accessToken?: string; appSecret?: string } = {}
  try { sec = JSON.parse(decryptSecret(r.secrets) || '{}') } catch { /* re-enter */ }
  return {
    creds: { phoneNumberId: r.phone_number_id, wabaId: r.waba_id, appId: r.app_id, accessToken: sec.accessToken ?? '', appSecret: sec.appSecret ?? '' },
    verifyToken: r.verify_token, displayPhone: r.display_phone, verifiedName: r.verified_name, quality: r.quality, status: r.status, lastError: r.last_error,
    countryCode: r.country_code || '91', botOn: r.bot_on, notify: r.notify ?? {}, notifySince: r.notify_since ? new Date(r.notify_since).toISOString() : null,
  }
}
export const sealSecrets = (accessToken: string, appSecret: string) => encryptSecret(JSON.stringify({ accessToken, appSecret }))
export const connected = (s: WaSettings) => s.status === 'Connected' && !!s.creds.accessToken && !!s.creds.phoneNumberId

// ── Contacts & messages ───────────────────────────────────────────────────────
/** The contact for a number, created on first use and linked to a customer / lead with the same phone */
export async function contactFor(db: Q, tenantId: number, waId: string, name = ''): Promise<J> {
  const { rows: [c] } = await db.query(
    `INSERT INTO wa_contacts (tenant_id, wa_id, name) VALUES ($1,$2,$3)
     ON CONFLICT (tenant_id, wa_id) DO UPDATE SET name = CASE WHEN wa_contacts.name = '' THEN EXCLUDED.name ELSE wa_contacts.name END RETURNING *`, [tenantId, waId, name.slice(0, 160)])
  if (!c.customer_id && !c.lead_id) {
    const last10 = waId.slice(-10)
    const { rows: [cu] } = await db.query(`SELECT id, name FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL AND RIGHT(regexp_replace(phone, '\\D', '', 'g'), 10) = $2 ORDER BY id LIMIT 1`, [tenantId, last10])
    const { rows: [ld] } = cu ? { rows: [] } : await db.query(`SELECT id, name FROM crm_leads WHERE tenant_id = $1 AND RIGHT(regexp_replace(phone, '\\D', '', 'g'), 10) = $2 ORDER BY id DESC LIMIT 1`, [tenantId, last10]).catch(() => ({ rows: [] }))
    if (cu || ld) {
      const { rows: [u] } = await db.query('UPDATE wa_contacts SET customer_id = $2, lead_id = $3, name = CASE WHEN name = \'\' THEN $4 ELSE name END WHERE id = $1 RETURNING *', [c.id, cu?.id ?? null, ld?.id ?? null, (cu ?? ld).name])
      return u
    }
  }
  return c
}

export async function recordMessage(db: Q, tenantId: number, contactId: number, m: {
  direction: 'in' | 'out'; type?: string; body?: string; templateName?: string; fileName?: string; waMessageId?: string | null; status?: string; error?: string
  source?: string; author?: string; ref?: string; campaignId?: number | null
}) {
  const { rows } = await db.query(
    `INSERT INTO wa_messages (tenant_id, contact_id, direction, type, body, template_name, file_name, wa_message_id, status, error, source, author, ref, campaign_id, status_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, NOW())
     ON CONFLICT (wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING RETURNING id`,
    [tenantId, contactId, m.direction, m.type ?? 'text', (m.body ?? '').slice(0, 8000), m.templateName ?? '', m.fileName ?? '', m.waMessageId || null,
      m.status ?? (m.direction === 'in' ? 'received' : 'sent'), (m.error ?? '').slice(0, 500), m.source ?? 'inbox', m.author ?? '', m.ref ?? '', m.campaignId ?? null])
  if (!rows[0]) return null
  const preview = m.type === 'text' || !m.type ? m.body ?? '' : m.type === 'template' ? `Template: ${m.templateName}` : `${m.type}${m.fileName ? `: ${m.fileName}` : ''}`
  await db.query(
    `UPDATE wa_contacts SET last_message_at = NOW(), last_text = LEFT($3, 300),
       last_inbound_at = CASE WHEN $2 = 'in' THEN NOW() ELSE last_inbound_at END, unread = unread + CASE WHEN $2 = 'in' THEN 1 ELSE 0 END WHERE id = $1`,
    [contactId, m.direction, `${m.direction === 'out' ? '↗ ' : ''}${preview}`])
  return Number(rows[0].id)
}

export const within24h = (c: J) => !!c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < 24 * 3600_000 - 60_000

/** Approved template for a purpose (or a given id) */
export async function approvedTemplate(db: Q, tenantId: number, p: { id?: number | null; purpose?: Purpose }) {
  const { rows } = await db.query(
    `SELECT * FROM wa_templates WHERE tenant_id = $1 AND status = 'APPROVED' AND ($2::int IS NULL OR id = $2) AND ($3::text IS NULL OR purpose = $3) ORDER BY updated_at DESC LIMIT 1`,
    [tenantId, p.id ?? null, p.id ? null : p.purpose ?? null])
  return rows[0] ?? null
}
export const varCount = (body: string) => Math.max(0, ...[...body.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1])))

/**
 * Send a free text if the 24-hour window is open, else the given template.
 * Records the message either way (failed ones too, with the reason).
 */
export async function sendToContact(db: Q, tenantId: number, s: WaSettings, contact: J, o: {
  text?: string; template?: { row: J; vars: string[]; document?: { mediaId: string; filename: string } }; document?: { mediaId: string; filename: string; caption: string }
  source: string; author: string; ref?: string; campaignId?: number | null; forceTemplate?: boolean
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  if (contact.opted_out && o.source !== 'inbox') return { ok: false, messageId: null, error: 'The contact opted out of WhatsApp messages (sent STOP).' }
  const open = within24h(contact) && !o.forceTemplate
  try {
    if (open && o.document) {
      const r = await sendDocument(s.creds, contact.wa_id, o.document.mediaId, o.document.filename, o.document.caption)
      return { ok: true, messageId: await recordMessage(db, tenantId, contact.id, { direction: 'out', type: 'document', body: o.document.caption, fileName: o.document.filename, waMessageId: r.messageId, source: o.source, author: o.author, ref: o.ref, campaignId: o.campaignId }) }
    }
    if (open && o.text && !o.template) {
      const r = await sendText(s.creds, contact.wa_id, o.text)
      return { ok: true, messageId: await recordMessage(db, tenantId, contact.id, { direction: 'out', body: o.text, waMessageId: r.messageId, source: o.source, author: o.author, ref: o.ref, campaignId: o.campaignId }) }
    }
    if (!o.template) throw new WaError('More than 24 hours since this contact last wrote — choose an approved template to send.', 400)
    const t = o.template.row
    const n = varCount(t.body)
    const vars = Array.from({ length: n }, (_, i) => o.template!.vars[i] ?? '-')
    const doc = t.header_type === 'DOCUMENT' ? (o.template.document ?? (o.document ? { mediaId: o.document.mediaId, filename: o.document.filename } : undefined)) : undefined
    if (t.header_type === 'DOCUMENT' && !doc) throw new WaError(`Template ${t.name} needs a document.`, 400)
    const r = await sendTemplate(s.creds, contact.wa_id, { name: t.name, language: t.language, vars, document: doc })
    const body = t.body.replace(/\{\{(\d+)\}\}/g, (_: string, k: string) => vars[Number(k) - 1] ?? '')
    return { ok: true, messageId: await recordMessage(db, tenantId, contact.id, { direction: 'out', type: 'template', body, templateName: t.name, fileName: doc?.filename ?? '', waMessageId: r.messageId, source: o.source, author: o.author, ref: o.ref, campaignId: o.campaignId }) }
  } catch (e) {
    const error = (e as Error).message
    const messageId = await recordMessage(db, tenantId, contact.id, { direction: 'out', type: o.template ? 'template' : o.document ? 'document' : 'text', body: o.text ?? o.document?.caption ?? '', templateName: o.template?.row.name ?? '', status: 'failed', error, source: o.source, author: o.author, ref: o.ref, campaignId: o.campaignId })
    return { ok: false, messageId, error }
  }
}

export async function orgName(db: Q, tenantId: number) {
  const { rows } = await db.query('SELECT name FROM tenants WHERE id = $1', [tenantId])
  return String(rows[0]?.name ?? '')
}
const inr = (n: unknown) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** DATE column (a local-midnight Date, or 'YYYY-MM-DD') → DD-MM-YYYY */
const dmy = (d: unknown) => { const s = sqlDate(d ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : s }

/** Variables for the starter templates of each purpose, in {{1}}, {{2}} … order */
export function varsFor(purpose: Purpose, d: J, company: string): string[] {
  switch (purpose) {
    case 'invoice': return [d.customer, d.no, inr(d.amount), dmy(d.date), company, dmy(d.due)]
    case 'payment': return [d.customer, d.no, inr(d.amount), company]
    case 'reminder': return [d.customer, d.no, inr(d.amount), dmy(d.due), company]
    case 'dispatch': return [d.customer, d.no, company]
    case 'booking': return [d.customer, d.no, d.what, d.when, company]
    case 'document': return [d.customer, d.title, company]
    default: return []
  }
}

export const STARTERS: { purpose: Purpose; name: string; category: string; headerType: string; body: string; examples: string[] }[] = [
  { purpose: 'invoice', name: 'invoice_ready', category: 'UTILITY', headerType: 'NONE', body: 'Hi {{1}}, your invoice {{2}} for ₹{{3}} dated {{4}} from {{5}} is ready. Due date: {{6}}. Reply here if you have any questions.', examples: ['Ravi', 'SINV-0012', '12,500.00', '10-12-2026', 'Demo Traders', '25-12-2026'] },
  { purpose: 'payment', name: 'payment_received', category: 'UTILITY', headerType: 'NONE', body: 'Hi {{1}}, we have received your payment for invoice {{2}} (₹{{3}}). Thank you for your business! — {{4}}', examples: ['Ravi', 'SINV-0012', '12,500.00', 'Demo Traders'] },
  { purpose: 'reminder', name: 'payment_reminder', category: 'UTILITY', headerType: 'NONE', body: 'Hi {{1}}, a gentle reminder that invoice {{2}} for ₹{{3}} was due on {{4}}. Please ignore this message if you have already paid. — {{5}}', examples: ['Ravi', 'SINV-0012', '12,500.00', '25-12-2026', 'Demo Traders'] },
  { purpose: 'dispatch', name: 'order_dispatched', category: 'UTILITY', headerType: 'NONE', body: 'Hi {{1}}, your order {{2}} has been dispatched and is on its way. — {{3}}', examples: ['Ravi', 'DV-0007', 'Demo Traders'] },
  { purpose: 'booking', name: 'booking_confirmed', category: 'UTILITY', headerType: 'NONE', body: 'Hi {{1}}, your booking {{2}} for {{3}} on {{4}} is confirmed. We look forward to serving you. — {{5}}', examples: ['Ravi', 'BK-0004', 'Airport transfer', '12-12-2026 09:00', 'Demo Travels'] },
  { purpose: 'document', name: 'document_share', category: 'UTILITY', headerType: 'DOCUMENT', body: 'Hi {{1}}, please find attached {{2}} from {{3}}.', examples: ['Ravi', 'Tax Invoice SINV-0012', 'Demo Traders'] },
]

// ── Documents from the ERP ────────────────────────────────────────────────────
export async function sendDocumentPdf(db: Q, tenantId: number, s: WaSettings, o: { to: string; name: string; pdf: Buffer; filename: string; title: string; message: string; ref: string; author: string; templateId?: number | null }) {
  const waId = toWaId(o.to, s.countryCode)
  if (!waId) throw new WaError('Enter a valid mobile number with country code.', 400)
  const contact = await contactFor(db, tenantId, waId, o.name)
  const mediaId = await uploadMedia(s.creds, o.pdf, 'application/pdf', o.filename)
  const company = await orgName(db, tenantId)
  if (within24h(contact)) return { ...(await sendToContact(db, tenantId, s, contact, { document: { mediaId, filename: o.filename, caption: o.message }, source: 'document', author: o.author, ref: o.ref })), via: 'document' }
  const t = await approvedTemplate(db, tenantId, { id: o.templateId ?? null, purpose: o.templateId ? undefined : 'document' })
  if (!t) throw new WaError('This customer hasn\'t messaged you in the last 24 hours, so WhatsApp needs an approved “document” template first (WhatsApp → Templates → Add starter templates → submit document_share).', 400)
  return { ...(await sendToContact(db, tenantId, s, contact, { template: { row: t, vars: varsFor('document', { customer: o.name || contact.name || 'there', title: o.title }, company), document: { mediaId, filename: o.filename } }, source: 'document', author: o.author, ref: o.ref })), via: 'template' }
}

// ── Webhook ───────────────────────────────────────────────────────────────────
export type IncomingHook = (db: Q, tenantId: number, s: WaSettings, contact: J, text: string, waMessageId: string) => Promise<void>

export async function handleWebhook(db: Q, tenantId: number, s: WaSettings, body: J, onText?: IncomingHook) {
  for (const entry of body.entry ?? []) for (const ch of entry.changes ?? []) {
    const v = ch.value ?? {}
    // Template approved / rejected
    if (ch.field === 'message_template_status_update') {
      await db.query(`UPDATE wa_templates SET status = $3, rejected_reason = $4, updated_at = NOW() WHERE tenant_id = $1 AND (meta_id = $2 OR (name = $5 AND language = $6))`,
        [tenantId, String(v.message_template_id ?? ''), String(v.event ?? 'PENDING').toUpperCase(), String(v.reason ?? '') === 'NONE' ? '' : String(v.reason ?? ''), String(v.message_template_name ?? ''), String(v.message_template_language ?? '')])
      continue
    }
    if (ch.field && ch.field !== 'messages') continue
    if (v.metadata?.phone_number_id && v.metadata.phone_number_id !== s.creds.phoneNumberId) continue
    // Delivery / read receipts
    for (const st of v.statuses ?? []) {
      const status = String(st.status)
      const err = st.errors?.[0] ? `${st.errors[0].title ?? ''}${st.errors[0].error_data?.details ? ` — ${st.errors[0].error_data.details}` : ''}` : ''
      const rank = { sent: 1, delivered: 2, read: 3, failed: 4 } as Record<string, number>
      const { rows: [m] } = await db.query(
        `UPDATE wa_messages SET status = $2, error = CASE WHEN $3 <> '' THEN $3 ELSE error END, status_at = NOW()
          WHERE wa_message_id = $1 AND tenant_id = $4 AND (CASE status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 WHEN 'failed' THEN 4 ELSE 0 END) < $5
          RETURNING campaign_id`, [String(st.id), status, err.slice(0, 500), tenantId, rank[status] ?? 0])
      if (m?.campaign_id && ['delivered', 'read', 'failed'].includes(status)) await refreshCampaign(db, m.campaign_id)
    }
    // Incoming messages
    for (const msg of v.messages ?? []) {
      const name = v.contacts?.find((c: J) => c.wa_id === msg.from)?.profile?.name ?? ''
      const contact = await contactFor(db, tenantId, String(msg.from), name)
      // First message from a new number: the bot answers first when it is available
      if (!contact.last_message_at && s.botOn && onText) { await db.query(`UPDATE wa_contacts SET status = 'Bot' WHERE id = $1`, [contact.id]); contact.status = 'Bot' }
      if (name && contact.profile_name !== name) await db.query('UPDATE wa_contacts SET profile_name = $2 WHERE id = $1', [contact.id, name.slice(0, 160)])
      const text = msg.text?.body ?? msg.button?.text ?? msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? ''
      const media = msg[msg.type] ?? {}
      const saved = await recordMessage(db, tenantId, contact.id, {
        direction: 'in', type: text ? 'text' : String(msg.type), body: text || media.caption || '', fileName: media.filename ?? '', waMessageId: String(msg.id), author: contact.name || name,
      })
      if (!saved) continue // duplicate delivery
      // Opt-out / opt-in keywords
      const word = text.trim().toUpperCase()
      if (['STOP', 'UNSUBSCRIBE', 'STOP ALL'].includes(word)) {
        await db.query('UPDATE wa_contacts SET opted_out = TRUE WHERE id = $1', [contact.id])
        await sendText(s.creds, contact.wa_id, 'You will no longer receive updates from us on WhatsApp. Reply START to subscribe again.').catch(() => {})
        continue
      }
      if (word === 'START' && contact.opted_out) {
        await db.query('UPDATE wa_contacts SET opted_out = FALSE WHERE id = $1', [contact.id])
        await sendText(s.creds, contact.wa_id, 'Welcome back! You will receive our updates on WhatsApp again.').catch(() => {})
        continue
      }
      if (contact.status === 'Closed') await db.query(`UPDATE wa_contacts SET status = $2 WHERE id = $1`, [contact.id, s.botOn && onText ? 'Bot' : 'Open'])
      const fresh = { ...contact, status: contact.status === 'Closed' ? (s.botOn && onText ? 'Bot' : 'Open') : contact.status, last_inbound_at: new Date() }
      if (fresh.status === 'Bot' && s.botOn && onText && text) await onText(db, tenantId, s, fresh, text, String(msg.id)).catch(e => console.error('[wa] bot', (e as Error).message))
    }
  }
}

export async function refreshCampaign(db: Q, campaignId: number) {
  await db.query(
    `UPDATE wa_campaigns c SET
        sent = x.sent, delivered = x.delivered, read = x.read, failed = x.failed
       FROM (SELECT COUNT(*) FILTER (WHERE status IN ('sent','delivered','read'))::int AS sent, COUNT(*) FILTER (WHERE status IN ('delivered','read'))::int AS delivered,
                    COUNT(*) FILTER (WHERE status = 'read')::int AS read, COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
               FROM wa_messages WHERE campaign_id = $1) x
      WHERE c.id = $1`, [campaignId])
}

// ── Automatic notifications ───────────────────────────────────────────────────
type DocRow = { type: string; id: number; status: string; created: Date; phone: string; customer: string; no: string; amount?: number; date?: unknown; due?: unknown; what?: string; when?: string }

async function docRows(db: Q, t: number): Promise<DocRow[]> {
  const out: DocRow[] = []
  const { rows: inv } = await db.query(
    `SELECT s.id, s.status, s.created_at, s.sinv_no, s.grand_total, s.date, s.due_date, c.name, c.phone FROM sales_invoices s JOIN customers c ON c.id = s.customer_id
      WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.date >= CURRENT_DATE - 180 AND s.pos_order_id IS NULL`, [t])
  for (const r of inv) out.push({ type: 'invoice', id: r.id, status: r.status, created: r.created_at, phone: r.phone, customer: r.name, no: r.sinv_no, amount: +r.grand_total, date: r.date, due: r.due_date })
  const { rows: dv } = await db.query(
    `SELECT d.id, d.status, d.created_at, d.dv_no, c.name, c.phone FROM delivery_vouchers d JOIN customers c ON c.id = d.customer_id
      WHERE d.tenant_id = $1 AND d.deleted_at IS NULL AND d.created_at >= NOW() - INTERVAL '90 days'`, [t]).catch(() => ({ rows: [] as J[] }))
  for (const r of dv) out.push({ type: 'dispatch', id: r.id, status: r.status, created: r.created_at, phone: r.phone, customer: r.name, no: r.dv_no })
  const tz = await tenantTimeZone(db, t)
  const { rows: bk } = await db.query(`SELECT id, status, created_at, booking_no, customer_name, customer_phone, tariff_name, start_at, pickup FROM travel_bookings WHERE tenant_id = $1 AND start_at >= NOW() - INTERVAL '30 days'`, [t]).catch(() => ({ rows: [] as J[] }))
  for (const r of bk) out.push({ type: 'cab', id: r.id, status: r.status, created: r.created_at, phone: r.customer_phone, customer: r.customer_name, no: r.booking_no, what: `${r.tariff_name}${r.pickup ? ` from ${r.pickup}` : ''}`,
    when: new Date(r.start_at).toLocaleString('en-IN', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) })
  const { rows: tb } = await db.query(`SELECT id, status, created_at, booking_no, customer_name, customer_phone, package_name, travel_date FROM travel_package_bookings WHERE tenant_id = $1 AND travel_date >= CURRENT_DATE - 30`, [t]).catch(() => ({ rows: [] as J[] }))
  for (const r of tb) out.push({ type: 'tour', id: r.id, status: r.status, created: r.created_at, phone: r.customer_phone, customer: r.customer_name, no: r.booking_no, what: r.package_name, when: dmy(r.travel_date) })
  return out
}

/** Which notification a status change triggers */
function eventFor(d: DocRow, prev: string | null, isNew: boolean): Purpose | null {
  const booked = ['Posted', 'Paid', 'Overdue']
  if (d.type === 'invoice') {
    if (d.status === 'Paid' && prev && prev !== 'Paid' && prev !== 'Draft') return 'payment'
    if (booked.includes(d.status) && (isNew || prev === 'Draft')) return 'invoice'
    return null
  }
  if (d.type === 'dispatch') return (d.status === 'In Transit' || d.status === 'Delivered') && prev !== 'In Transit' && prev !== 'Delivered' && (isNew || prev) ? 'dispatch' : null
  if (d.type === 'cab') return ['Confirmed', 'Assigned'].includes(d.status) && !['Confirmed', 'Assigned', 'Completed'].includes(prev ?? '') ? 'booking' : null
  if (d.type === 'tour') return d.status === 'Confirmed' && prev !== 'Confirmed' && prev !== 'Completed' ? 'booking' : null
  return null
}

async function notifyOne(db: Q, t: number, s: WaSettings, purpose: Purpose, d: DocRow, company: string) {
  const rule = s.notify[purpose as keyof WaSettings['notify']]
  if (!rule?.on) return
  const waId = toWaId(d.phone ?? '', s.countryCode)
  if (!waId) return
  const tpl = await approvedTemplate(db, t, { id: rule.templateId, purpose: rule.templateId ? undefined : purpose })
  if (!tpl || tpl.header_type === 'DOCUMENT') return
  const contact = await contactFor(db, t, waId, d.customer)
  await sendToContact(db, t, s, contact, { template: { row: tpl, vars: varsFor(purpose, d, company) }, forceTemplate: true, source: 'notification', author: 'Automatic', ref: d.no })
}

/** One pass: compare document statuses with the last seen ones, notify on changes, send due reminders */
export async function runNotifications(db: Q, t: number) {
  const s = await loadWa(db, t)
  if (!connected(s) || !Object.values(s.notify).some(r => r?.on)) return
  if (!s.notifySince) {
    // First run after switching on: remember every current status, send nothing for the past
    for (const d of await docRows(db, t)) await db.query(`INSERT INTO wa_doc_state (tenant_id, doc_type, doc_id, status) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [t, d.type, d.id, d.status])
    await db.query('UPDATE wa_settings SET notify_since = NOW() WHERE tenant_id = $1', [t])
    return
  }
  const since = new Date(s.notifySince).getTime(), company = await orgName(db, t)
  const { rows: state } = await db.query('SELECT doc_type, doc_id, status, reminders, last_reminder_at FROM wa_doc_state WHERE tenant_id = $1', [t])
  const seen = new Map(state.map(r => [`${r.doc_type}:${r.doc_id}`, r]))
  let sent = 0
  for (const d of await docRows(db, t)) {
    const prev = seen.get(`${d.type}:${d.id}`)
    if (prev && prev.status === d.status) continue
    const isNew = !prev && new Date(d.created).getTime() >= since
    const ev = eventFor(d, prev?.status ?? null, isNew)
    await db.query(`INSERT INTO wa_doc_state (tenant_id, doc_type, doc_id, status) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, doc_type, doc_id) DO UPDATE SET status = EXCLUDED.status`, [t, d.type, d.id, d.status])
    if (ev && (prev || isNew) && sent < 200) { await notifyOne(db, t, s, ev, d, company).catch(e => console.error('[wa] notify', (e as Error).message)); sent++ }
  }
  // Overdue reminders, 9 am – 8 pm in the organisation's time zone
  const r = s.notify.reminder
  if (r?.on) {
    const tz = await tenantTimeZone(db, t)
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
    if (hour >= 9 && hour < 20) {
      const today = dayIn(new Date(), tz)
      const { rows } = await db.query(
        `SELECT s.id, s.status, s.created_at, s.sinv_no, s.grand_total, s.date, s.due_date, c.name, c.phone, st.reminders, st.last_reminder_at
           FROM sales_invoices s JOIN customers c ON c.id = s.customer_id
           LEFT JOIN wa_doc_state st ON st.tenant_id = s.tenant_id AND st.doc_type = 'invoice' AND st.doc_id = s.id
          WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status IN ('Posted','Overdue') AND s.due_date <= ($2::date - $3::int)
            AND COALESCE(st.reminders, 0) < $4 AND (st.last_reminder_at IS NULL OR st.last_reminder_at <= NOW() - make_interval(days => $5))
          ORDER BY s.due_date LIMIT 100`, [t, today, Math.max(0, r.afterDays ?? 1), Math.max(1, r.max ?? 3), Math.max(1, r.everyDays ?? 3)])
      for (const x of rows) {
        await notifyOne(db, t, s, 'reminder', { type: 'invoice', id: x.id, status: x.status, created: x.created_at, phone: x.phone, customer: x.name, no: x.sinv_no, amount: +x.grand_total, date: x.date, due: x.due_date }, company)
          .catch(e => console.error('[wa] reminder', (e as Error).message))
        await db.query(`INSERT INTO wa_doc_state (tenant_id, doc_type, doc_id, status, reminders, last_reminder_at) VALUES ($1,'invoice',$2,$3,1,NOW())
                        ON CONFLICT (tenant_id, doc_type, doc_id) DO UPDATE SET reminders = wa_doc_state.reminders + 1, last_reminder_at = NOW()`, [t, x.id, x.status])
      }
    }
  }
}

// ── Campaigns ─────────────────────────────────────────────────────────────────
/** Send the next batch of every running campaign (≈ 200 messages per campaign per minute) */
export async function runCampaigns(db: Q, t: number) {
  await db.query(`UPDATE wa_campaigns SET status = 'Sending' WHERE tenant_id = $1 AND status = 'Scheduled' AND scheduled_at <= NOW()`, [t])
  const { rows: camps } = await db.query(`SELECT * FROM wa_campaigns WHERE tenant_id = $1 AND status = 'Sending' ORDER BY id`, [t])
  if (!camps.length) return
  const s = await loadWa(db, t)
  if (!connected(s)) return
  for (const c of camps) {
    const { rows: [tpl] } = await db.query(`SELECT * FROM wa_templates WHERE id = $1 AND status = 'APPROVED'`, [c.template_id])
    if (!tpl) { await db.query(`UPDATE wa_campaigns SET status = 'Failed', finished_at = NOW() WHERE id = $1`, [c.id]); continue }
    const { rows: batch } = await db.query(`SELECT * FROM wa_campaign_recipients WHERE campaign_id = $1 AND status = 'pending' ORDER BY id LIMIT 200`, [c.id])
    for (const r of batch) {
      const contact = await contactFor(db, t, r.wa_id, r.name)
      const res = await sendToContact(db, t, s, contact, { template: { row: tpl, vars: r.vars ?? [] }, forceTemplate: true, source: 'campaign', author: c.created_by, ref: c.name, campaignId: c.id })
      await db.query('UPDATE wa_campaign_recipients SET status = $2, error = $3, message_id = $4 WHERE id = $1', [r.id, res.ok ? 'sent' : 'failed', res.error ?? '', res.messageId])
      if (!res.ok && /rate limit|restricted|token/i.test(res.error ?? '')) break
      await new Promise(x => setTimeout(x, 60))
    }
    await refreshCampaign(db, c.id)
    const { rows: [left] } = await db.query(`SELECT COUNT(*)::int AS n FROM wa_campaign_recipients WHERE campaign_id = $1 AND status = 'pending'`, [c.id])
    if (!left.n) await db.query(`UPDATE wa_campaigns SET status = 'Sent', finished_at = NOW() WHERE id = $1`, [c.id])
  }
}
