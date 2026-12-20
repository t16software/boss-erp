/**
 * /api/mail — email documents to customers / vendors through the organisation's own SMTP server
 * (Business Control → Email).
 *
 *   GET  /status            is email set up? (and the From address)
 *   POST /send              { to, cc?, subject, message, docType?, docNo?, attachment?: { filename, html } }
 *   GET  /log?docType&docNo  emails already sent for a document
 *
 * The attachment is the printed document as a self-contained HTML page (opens in any browser,
 * prints exactly like the app's A4 sheet).
 */
import { Router } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { EMAIL_RE, loadEmail, isMailReady, makeTransport, mailFrom, mailErrorMessage } from '../lib/orgMailer.js'
import { platformMailStatus, sendPlatformTestEmail } from '../lib/mailer.js'
import { htmlToPdf } from '../lib/pdf.js'

const router = Router()
router.use(authenticate)

const SENDERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')
const MAX_ATTACHMENT = 6 * 1024 * 1024

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/** "a@x.com, b@y.com; c@z.com" or an array → clean, de-duplicated list */
function addresses(v: unknown, label: string, required: boolean): string[] {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)).map(x => String(x).trim()).filter(Boolean)
  const unique = [...new Set(list.map(x => x.toLowerCase()))]
  if (required && unique.length === 0) throw new RuleError(`Enter at least one ${label} email address.`)
  if (unique.length > 10) throw new RuleError(`Up to 10 ${label} addresses at a time.`)
  const bad = unique.find(x => !EMAIL_RE.test(x) || x.length > 200)
  if (bad) throw new RuleError(`"${bad}" is not a valid email address.`)
  return unique
}

// ── Platform email (server SMTP_* settings: welcome and password-reset emails) — Super Admin only ──
router.get('/platform-status', requireRole('Super Admin'), (_req, res) => {
  res.json(platformMailStatus())
})

router.post('/platform-test', requireRole('Super Admin'), async (req, res) => {
  const [to] = addresses((req.body as { to?: unknown }).to, 'recipient', true)
  try {
    await sendPlatformTestEmail(to)
    res.json({ message: `Test email sent to ${to}` })
  } catch (err) {
    const e = err as { status?: number }
    res.status(e.status ?? 502).json({ error: e.status === 400 ? (err as Error).message : mailErrorMessage(err) })
  }
})

router.get('/status', async (req, res) => {
  const s = await loadEmail(req.user!.tenantId)
  res.json({ ready: isMailReady(s), fromEmail: s.fromEmail, fromName: s.fromName })
})

router.get('/log', async (req, res) => {
  const { docType = '', docNo = '' } = req.query as Record<string, string>
  const { rows } = await pool.query(
    `SELECT id, doc_type, doc_no, to_addrs, cc_addrs, subject, status, error, sent_at FROM mail_log
      WHERE tenant_id = $1 AND ($2 = '' OR doc_type = $2) AND ($3 = '' OR doc_no = $3)
      ORDER BY sent_at DESC LIMIT 50`,
    [req.user!.tenantId, String(docType), String(docNo)])
  res.json(rows.map(toCamel))
})

router.post('/send', SENDERS, async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body as Record<string, unknown>
  const to = addresses(b.to, 'recipient', true)
  const cc = addresses(b.cc, 'CC', false).filter(x => !to.includes(x))
  const subject = String(b.subject ?? '').trim()
  const message = String(b.message ?? '').trim()
  const docType = String(b.docType ?? '').trim().slice(0, 40)
  const docNo = String(b.docNo ?? '').trim().slice(0, 60)
  if (!subject) throw new RuleError('Subject is required.')
  if (subject.length > 200) throw new RuleError('Subject is too long (200 characters max).')
  if (message.length > 5000) throw new RuleError('Message is too long (5000 characters max).')

  const att = b.attachment as { filename?: unknown; html?: unknown } | undefined
  let attachmentHtml: { filename: string; html: string } | undefined
  if (att) {
    const filename = String(att.filename ?? '').trim()
    const html = String(att.html ?? '')
    if (!/^[\w .()&-]{1,100}\.html$/.test(filename)) throw new RuleError('Attachment name is not valid.')
    if (!html.startsWith('<!DOCTYPE html>')) throw new RuleError('Attachment must be an HTML document.')
    if (Buffer.byteLength(html) > MAX_ATTACHMENT) throw new RuleError('The document is too large to email (6 MB max) — try smaller logo / seal images.')
    attachmentHtml = { filename, html }
  }

  const s = await loadEmail(tenantId)
  if (!isMailReady(s)) throw new RuleError('Email is not set up yet — an Admin can set it up in Business Control → Email.')

  // The document goes out as a PDF (exactly the printed A4 sheet). HTML only if PDFs can't be made here.
  let attachment: { filename: string; content: Buffer | string; contentType: string } | undefined
  let pdfWarning = ''
  if (attachmentHtml) {
    try {
      attachment = { filename: attachmentHtml.filename.replace(/\.html$/, '.pdf'), content: await htmlToPdf(attachmentHtml.html), contentType: 'application/pdf' }
    } catch (err) {
      console.error('[mail] PDF conversion failed, sending HTML instead:', (err as Error).message)
      attachment = { filename: attachmentHtml.filename, content: attachmentHtml.html, contentType: 'text/html; charset=utf-8' }
      pdfWarning = ' — attached as a web page because PDFs could not be made on the server'
    }
  }
  const isPdf = attachment?.contentType === 'application/pdf'

  // Branded, mail-client-safe body (inline styles only)
  const { rows: cfg } = await pool.query(`SELECT doc_templates->'brand'->>'primaryColor' AS colour FROM system_config WHERE tenant_id = $1`, [tenantId])
  const colour = /^#[0-9a-f]{6}$/i.test(cfg[0]?.colour ?? '') ? cfg[0].colour : '#2545d3'
  const org = s.fromName || s.fromEmail
  const paragraphs = (message || 'Please find the document attached.').split(/\n{2,}/)
    .map(p => `<p style="margin:0 0 12px;line-height:1.55">${esc(p).replace(/\n/g, '<br>')}</p>`).join('')
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0">
    <tr><td style="background:${colour};padding:16px 24px;color:#ffffff;font-size:17px;font-weight:700">${esc(org)}</td></tr>
    <tr><td style="padding:22px 24px;font-size:14px">${paragraphs}
      ${attachment ? `<p style="margin:16px 0 0;padding:10px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;color:#475569">📎 <b>${esc(attachment.filename)}</b> — ${isPdf ? 'PDF attached' : 'open it in your browser to view or print'}.</p>` : ''}
    </td></tr>
    <tr><td style="padding:12px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8">Sent by ${esc(org)} using BOSS Cloud</td></tr>
  </table></body></html>`

  const transport = makeTransport(s)
  let status: 'Sent' | 'Failed' = 'Sent', error = ''
  try {
    await transport.sendMail({
      from: mailFrom(s), to, cc: cc.length ? cc : undefined, replyTo: s.fromEmail, subject,
      text: message || 'Please find the document attached.', html,
      attachments: attachment ? [attachment] : undefined,
    })
  } catch (err) {
    status = 'Failed'; error = mailErrorMessage(err)
  } finally { transport.close() }

  await pool.query(
    `INSERT INTO mail_log (tenant_id, doc_type, doc_no, to_addrs, cc_addrs, subject, status, error, sent_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [tenantId, docType, docNo, to.join(', '), cc.join(', '), subject, status, error, req.user!.userId ?? null])
  if (status === 'Failed') { res.status(400).json({ error }); return }
  res.json({ ok: true, message: `Sent to ${to.join(', ')}${cc.length ? ` (cc ${cc.join(', ')})` : ''}${pdfWarning}` })
})

export default router
