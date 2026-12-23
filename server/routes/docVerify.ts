/**
 * Document verification — public, no sign-in (/api/public/verify/:org). The page is /verify/<org code>.
 * Works for every document the organisation hands out: letters, invoices, proforma invoices,
 * quotations, sales orders, delivery challans, packing lists, credit / debit notes, purchase orders
 * and POS receipts (DOCS below).
 *
 *   GET  /:org                  the organisation's name, logo and colour, for the page header
 *   POST /:org/lookup           { docNo }                                       → the documents with that number
 *   POST /:org/start            { docNo, docType, name, email, phone, purpose } → emails a 6-digit code; { requestId, emailHint }
 *   POST /:org/confirm          { requestId, code }                             → the document's public details
 *
 * Only what proves a document is genuine is shown: number, type, date, status, value, the party's
 * name masked (D**** K*******), who signed a letter and the issuing company. Line items, addresses,
 * notes and the text of a letter are never returned.
 * Every request (who, why, confirmed or not) is kept in document_verifications.
 */
import crypto from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import pool, { masterPool, runWithTenant } from '../db.js'
import { RuleError } from '../lib/sales-rules.js'
import { platformMailer } from '../lib/mailer.js'
import { EMAIL_RE, loadEmail, isMailReady, makeTransport, mailFrom } from '../lib/orgMailer.js'

export const docVerifyRouter = Router()

const OTP_MINUTES = 10
const MAX_ATTEMPTS = 5
const SENDS_PER_IP_HOUR = 10       // codes one address on the internet may ask for in an hour
const SENDS_PER_EMAIL_HOUR = 5     // codes one email may receive in an hour
const LOOKUPS_PER_IP_MIN = 30      // document number checks a minute

const ip = (req: Request) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim().slice(0, 64)
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex')

/**
 * Documents that can be verified. `no` is the number column; `party` the customer / vendor join;
 * `amount` the document value (omitted where there is none, e.g. a packing list).
 * Keys match the app's document types (SalesPdfViewer / PurchasePdfViewer), so a QR can name the type.
 */
type DocDef = {
  label: string; table: string; no: string; date: string
  party?: 'customer' | 'vendor' | 'inline'; partyLabel: string
  amount?: string; softDelete?: boolean
}
const DOCS: Record<string, DocDef> = {
  'invoice':        { label: 'Tax Invoice',       table: 'sales_invoices',    no: 'sinv_no',  date: 'date', party: 'customer', partyLabel: 'Billed to',   amount: 'grand_total', softDelete: true },
  'proforma':       { label: 'Proforma Invoice',  table: 'proforma_invoices', no: 'pi_no',    date: 'date', party: 'customer', partyLabel: 'Billed to',   amount: 'grand_total', softDelete: true },
  'proposal':       { label: 'Quotation',         table: 'proposals',         no: 'prop_no',  date: 'date', party: 'customer', partyLabel: 'Prepared for', amount: 'grand_total', softDelete: true },
  'sales-order':    { label: 'Sales Order',       table: 'sales_orders',      no: 'so_no',    date: 'date', party: 'customer', partyLabel: 'Customer',    amount: 'grand_total' },
  'delivery':       { label: 'Delivery Challan',  table: 'delivery_vouchers', no: 'dv_no',    date: 'date', party: 'customer', partyLabel: 'Delivered to', softDelete: true },
  'packing-list':   { label: 'Packing List',      table: 'packing_lists',     no: 'pl_no',    date: 'date', party: 'customer', partyLabel: 'Customer',    softDelete: true },
  'credit-note':    { label: 'Credit Note',       table: 'credit_notes',      no: 'cn_no',    date: 'date', party: 'customer', partyLabel: 'Issued to',   amount: 'amount',      softDelete: true },
  'debit-note':     { label: 'Debit Note',        table: 'debit_notes',       no: 'dn_no',    date: 'date', party: 'vendor',   partyLabel: 'Issued to',   amount: 'grand_total', softDelete: true },
  'purchase-order': { label: 'Purchase Order',    table: 'purchase_orders',   no: 'po_no',    date: 'date', party: 'vendor',   partyLabel: 'Supplier',    amount: 'grand_total' },
  'pos-receipt':    { label: 'Sales Receipt',     table: 'pos_orders',        no: 'order_no', date: 'date', party: 'inline',   partyLabel: 'Customer',    amount: 'grand_total' },
  'letter':         { label: 'Letter',            table: 'letters',           no: 'ref_no',   date: 'letter_date', partyLabel: 'Issued to' },
}
const LETTER_KIND: Record<string, string> = { plain: 'Letter', formal: 'Letter', memo: 'Memorandum', certificate: 'Certificate' }
/** Statuses that mean the document no longer stands */
const VOID = /^(cancel|void|reject|withdraw)/i

/** Lookups are cheap but would let someone walk through numbers — a small in-memory window per IP */
const lookupHits = new Map<string, number[]>()
function tooManyLookups(addr: string) {
  const now = Date.now(), list = (lookupHits.get(addr) ?? []).filter(t => now - t < 60_000)
  list.push(now); lookupHits.set(addr, list)
  if (lookupHits.size > 5000) lookupHits.clear()
  return list.length > LOOKUPS_PER_IP_MIN
}

/** "Ms. Divya Krishnan" → "Ms. D**** K*******" — enough to match the paper, not to read the name */
export function maskName(name: string): string {
  return name.split(/\s+/).filter(Boolean).map(w =>
    /^(mr|mrs|ms|miss|dr|prof|shri|smt|m\/s)\.?$/i.test(w) || w.length <= 1 || /^(pvt|ltd|llp|inc|co|&)\.?$/i.test(w) ? w : w[0] + '*'.repeat(Math.min(w.length - 1, 8))).join(' ')
}
const maskEmail = (e: string) => e.replace(/^(.)(.*)(@.*)$/, (_m, a: string, b: string, c: string) => a + '*'.repeat(Math.min(Math.max(b.length, 2), 6)) + c)

type Org = { id: number; code: string; name: string; tagline: string; address: string; phone: string; email: string; website: string; gstNo: string; logoUrl: string; color: string }

async function findOrg(code: string): Promise<Org | null> {
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(code)) return null
  const { rows: [t] } = await masterPool.query(
    `SELECT id, code, name, tagline, address, phone, email, website, gst_no, status, theme FROM tenants WHERE upper(code) = upper($1) OR lower(subdomain) = lower($1) LIMIT 1`, [code])
  if (!t || t.status !== 'Active') return null
  return { id: t.id, code: t.code, name: t.name ?? '', tagline: t.tagline ?? '', address: t.address ?? '', phone: t.phone ?? '', email: t.email ?? '',
           website: t.website ?? '', gstNo: t.gst_no ?? '', logoUrl: t.theme?.logoUrl ?? '', color: '' }
}

/** The document colour from Templates → Brand Kit (else the app colour), so the page looks like the paper */
async function orgColor(tenantId: number, fallback = ''): Promise<string> {
  const { rows: [c] } = await pool.query(`SELECT doc_templates->'brand'->>'primaryColor' AS c, theme->>'primaryColor' AS t FROM system_config WHERE tenant_id = $1`, [tenantId]).catch(() => ({ rows: [] as { c?: string; t?: string }[] }))
  const v = c?.c || c?.t || fallback
  return /^#[0-9a-f]{6}$/i.test(v ?? '') ? v! : ''
}

/** Resolve :org, run inside its database; unknown / inactive organisations are a plain 404 */
async function withOrg(req: Request, res: Response, fn: (org: Org) => Promise<void>) {
  const org = await findOrg(String(req.params.org ?? ''))
  if (!org) { res.status(404).json({ error: 'This verification link is not valid.' }); return }
  await runWithTenant(org.id, async () => {
    try { await fn(org) } catch (err) {
      if (err instanceof RuleError) { res.status(400).json({ error: err.message }); return }
      throw err
    }
  })
}

type Found = { type: string; id: number; docNo: string; label: string }
/** Every document of the organisation numbered docNo (normally one; two types may share a number) */
async function findDocs(tenantId: number, docNo: string, only?: string): Promise<Found[]> {
  const out: Found[] = []
  for (const [type, d] of Object.entries(DOCS)) {
    if (only && type !== only) continue
    const { rows } = await pool.query(
      `SELECT id, ${d.no} AS no${type === 'letter' ? ', format' : ''} FROM ${d.table}
        WHERE tenant_id = $1 AND upper(${d.no}) = upper($2)${d.softDelete ? ' AND deleted_at IS NULL' : ''} LIMIT 3`, [tenantId, docNo])
      .catch(() => ({ rows: [] as Record<string, unknown>[] }))   // a module whose tables this organisation lacks
    for (const r of rows) out.push({ type, id: Number(r.id), docNo: String(r.no), label: type === 'letter' ? LETTER_KIND[String(r.format)] ?? 'Letter' : d.label })
  }
  return out
}

/** The public face of one document */
async function docDetails(tenantId: number, type: string, id: number) {
  const d = DOCS[type]
  if (!d) return null
  if (type === 'letter') {
    const { rows: [l] } = await pool.query('SELECT ref_no, format, letter_date, to_name, subject, data FROM letters WHERE id = $1 AND tenant_id = $2', [id, tenantId])
    if (!l) return null
    const data = (l.data ?? {}) as Record<string, unknown>
    return {
      docNo: l.ref_no, type: LETTER_KIND[l.format] ?? 'Letter', date: l.letter_date, status: 'Issued', valid: true,
      subject: l.subject, partyLabel: d.partyLabel, party: maskName(l.to_name),
      signedBy: str(data.signatoryName, 120), signedByTitle: str(data.signatoryTitle, 120),
    }
  }
  const party = d.party === 'customer' ? `(SELECT name FROM customers WHERE id = x.customer_id)`
              : d.party === 'vendor' ? `(SELECT name FROM vendors WHERE id = x.vendor_id)`
              : d.party === 'inline' ? 'x.customer_name' : `''`
  const { rows: [r] } = await pool.query(
    `SELECT x.${d.no} AS no, x.${d.date} AS date, x.status, ${d.amount ? `x.${d.amount}` : 'NULL'} AS amount, ${party} AS party,
            CASE WHEN jsonb_typeof(to_jsonb(x)->'items') = 'array' THEN jsonb_array_length(to_jsonb(x)->'items') END AS items
       FROM ${d.table} x WHERE x.id = $1 AND x.tenant_id = $2${d.softDelete ? ' AND x.deleted_at IS NULL' : ''}`, [id, tenantId])
  if (!r) return null
  const status = str(r.status, 40) || 'Issued'
  return {
    docNo: r.no, type: d.label, date: r.date instanceof Date ? r.date.toISOString() : r.date, status, valid: !VOID.test(status),
    partyLabel: d.partyLabel, party: maskName(str(r.party, 200)),
    amount: r.amount == null ? null : Number(r.amount), items: r.items == null ? null : Number(r.items),
  }
}

const docNoOf = (v: unknown) => {
  const s = str(v, 60)
  if (!s) throw new RuleError('Enter the document number printed on the document.')
  return s
}

async function sendCode(tenantId: number, org: Org, to: string, name: string, doc: Found, code: string) {
  const subject = `${code} is your code to verify ${doc.label} ${doc.docNo}`
  const color = org.color || '#1d4ed8'
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#0f172a">
    <div style="height:4px;background:${color};border-radius:2px"></div>
    <p style="margin-top:18px">Hi ${escapeHtml(name || 'there')},</p>
    <p>Use this code to see the details of <b>${escapeHtml(doc.label)} ${escapeHtml(doc.docNo)}</b> issued by <b>${escapeHtml(org.name)}</b>:</p>
    <p style="font-size:30px;font-weight:800;letter-spacing:8px;margin:18px 0;color:${color}">${code}</p>
    <p style="color:#64748b;font-size:13px">The code works for ${OTP_MINUTES} minutes. If you did not ask for it, ignore this email.</p>
  </div>`
  const text = `Your code to verify ${doc.label} ${doc.docNo} issued by ${org.name}: ${code}\nIt works for ${OTP_MINUTES} minutes.`
  // The organisation's own mail server when it is set up, else the platform's
  const s = await loadEmail(tenantId)
  if (isMailReady(s)) { await makeTransport(s).sendMail({ from: mailFrom(s), to, subject, html, text }); return }
  const p = platformMailer()
  if (p) { await p.transport.sendMail({ from: p.from, to, subject, html, text }); return }
  console.log(`\n[verify] code for ${to} (${doc.label} ${doc.docNo}, ${org.name}): ${code}\n`)   // development: no SMTP set
}
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

docVerifyRouter.get('/:org', (req, res) => withOrg(req, res, async org => {
  res.json({ code: org.code, name: org.name, tagline: org.tagline, logoUrl: org.logoUrl, color: await orgColor(org.id),
             types: [...new Set(Object.values(DOCS).map(d => d.label))] })
}))

docVerifyRouter.post('/:org/lookup', (req, res) => withOrg(req, res, async org => {
  if (tooManyLookups(ip(req))) { res.status(429).json({ error: 'Too many checks. Please wait a minute and try again.' }); return }
  const docNo = docNoOf(req.body?.docNo)
  const found = await findDocs(org.id, docNo)
  if (!found.length) { res.status(404).json({ error: `No document numbered "${docNo}" was issued by ${org.name}. Check the number printed on the document.` }); return }
  res.json({ found: found.map(f => ({ type: f.type, label: f.label, docNo: f.docNo })) })
}))

docVerifyRouter.post('/:org/start', (req, res) => withOrg(req, res, async org => {
  const b = req.body ?? {}
  const docNo = docNoOf(b.docNo), docType = str(b.docType, 20)
  const name = str(b.name, 120), email = str(b.email, 200).toLowerCase(), phone = str(b.phone, 30), purpose = str(b.purpose, 300)
  if (!name) throw new RuleError('Enter your name.')
  if (!EMAIL_RE.test(email)) throw new RuleError('Enter a valid email address — the code is sent there.')
  if (!/^\+?[0-9][0-9 -]{6,18}[0-9]$/.test(phone)) throw new RuleError('Enter a valid phone number.')
  if (purpose.length < 3) throw new RuleError('Tell us why you are verifying this document (e.g. employment background check).')
  if (docType && !DOCS[docType]) throw new RuleError('Unknown document type.')
  const found = await findDocs(org.id, docNo, docType || undefined)
  if (!found.length) { res.status(404).json({ error: `No document numbered "${docNo}" was issued by ${org.name}.` }); return }
  if (found.length > 1 && !docType) throw new RuleError('More than one document has this number — choose which one.')
  const doc = found[0]

  const addr = ip(req)
  const { rows: [lim] } = await pool.query(
    `SELECT count(*) FILTER (WHERE ip = $1)::int AS by_ip, count(*) FILTER (WHERE verifier_email = $2)::int AS by_email
       FROM document_verifications WHERE created_at > NOW() - INTERVAL '1 hour'`, [addr, email])
  if (lim.by_ip >= SENDS_PER_IP_HOUR || lim.by_email >= SENDS_PER_EMAIL_HOUR) {
    res.status(429).json({ error: 'Too many codes were requested. Please try again in an hour.' }); return
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  const token = crypto.randomBytes(24).toString('hex')
  await pool.query(
    `INSERT INTO document_verifications (tenant_id, token, doc_type, doc_id, doc_no, verifier_name, verifier_email, verifier_phone, purpose, otp_hash, otp_expires_at, ip, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, NOW() + make_interval(mins => $11), $12, $13)`,
    [org.id, token, doc.type, doc.id, doc.docNo, name, email, phone, purpose, hash(`${token}:${code}`), OTP_MINUTES, addr, str(req.headers['user-agent'], 300)])
  try {
    org.color = await orgColor(org.id)
    await sendCode(org.id, org, email, name, doc, code)
  } catch (err) {
    console.error('[verify] could not send the code:', err)
    await pool.query('DELETE FROM document_verifications WHERE token = $1', [token])
    res.status(502).json({ error: 'The code could not be emailed just now. Please try again in a few minutes.' }); return
  }
  res.json({ requestId: token, emailHint: maskEmail(email), minutes: OTP_MINUTES })
}))

docVerifyRouter.post('/:org/confirm', (req, res) => withOrg(req, res, async org => {
  const token = str(req.body?.requestId, 64), code = str(req.body?.code, 10).replace(/\s/g, '')
  if (!/^[a-f0-9]{48}$/.test(token)) { res.status(400).json({ error: 'Start again — this request is not valid.' }); return }
  const { rows: [v] } = await pool.query(
    'SELECT id, doc_type, doc_id, otp_hash, otp_expires_at < NOW() AS expired, attempts, verified_at FROM document_verifications WHERE tenant_id = $1 AND token = $2', [org.id, token])
  if (!v) { res.status(400).json({ error: 'Start again — this request is not valid.' }); return }
  if (v.expired && !v.verified_at) { res.status(400).json({ error: 'The code has expired. Ask for a new one.', expired: true }); return }
  if (v.attempts >= MAX_ATTEMPTS && !v.verified_at) { res.status(400).json({ error: 'Too many wrong codes. Ask for a new one.', expired: true }); return }
  const ok = /^\d{6}$/.test(code) && crypto.timingSafeEqual(Buffer.from(hash(`${token}:${code}`)), Buffer.from(v.otp_hash))
  if (!ok) {
    await pool.query('UPDATE document_verifications SET attempts = attempts + 1 WHERE id = $1', [v.id])
    const left = MAX_ATTEMPTS - v.attempts - 1
    res.status(400).json({ error: left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Ask for a new one.', expired: left <= 0 }); return
  }
  const { rows: [done] } = await pool.query('UPDATE document_verifications SET verified_at = COALESCE(verified_at, NOW()) WHERE id = $1 RETURNING verified_at', [v.id])
  const document = await docDetails(org.id, v.doc_type, v.doc_id)
  if (!document) { res.status(404).json({ error: 'This document has been withdrawn by the organisation.' }); return }
  res.json({
    status: document.valid ? 'valid' : 'void',
    verificationId: `VR-${String(v.id).padStart(6, '0')}`,
    verifiedAt: done.verified_at,
    document,
    company: { name: org.name, tagline: org.tagline, address: org.address, phone: org.phone, email: org.email, website: org.website, gstNo: org.gstNo, logoUrl: org.logoUrl },
  })
}))
