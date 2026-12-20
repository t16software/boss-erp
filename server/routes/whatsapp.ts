/**
 * WhatsApp Business extension  (/api/whatsapp)  — module key "whatsapp", Meta WhatsApp Cloud API
 *
 *   /settings        connect the number (phone number ID, WABA ID, app ID, token, app secret), test
 *   /notify          automatic notifications: invoice, payment received, overdue reminder, dispatch, booking
 *   /templates       create, submit to Meta, sync approval status, starter templates
 *   /contacts        shared inbox: chats, send text / template / file, take over from the AI bot, close
 *   /send-document   a printed ERP document (HTML) → PDF → WhatsApp
 *   /campaigns       broadcasts of an approved template to customers, a group, leads or a pasted list
 * Public webhook: routes/waWebhook.ts. Logic: lib/whatsapp/service.ts, Meta API: lib/whatsapp/cloud.ts.
 */
import crypto from 'node:crypto'
import { Router, type Request, type RequestHandler } from 'express'
import pool, { masterPool } from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { htmlToPdf } from '../lib/pdf.js'
import { userPermissions } from '../lib/ai/assistant.js'
import { assertSafeUpload, assertNotProgram, CHECKABLE } from '../lib/fileCheck.js'
import { WaError, createTemplate, deleteTemplate, listTemplates, phoneInfo, sendTemplate, subscribeApp, toWaId, uploadMedia } from '../lib/whatsapp/cloud.js'
import {
  STARTERS, approvedTemplate, connected, contactFor, loadWa, recordMessage, sealSecrets, sendDocumentPdf, sendToContact, varCount, within24h, type Purpose,
} from '../lib/whatsapp/service.js'

const router = Router()
router.use(authenticate)
const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'whatsapp'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'WhatsApp Business is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
const ADMINS = requireRole('Super Admin', 'Admin')
const can = (perm: string): RequestHandler => async (req, res, next) => {
  const p = await userPermissions(pool, req.user!.tenantId, req.user!.role)
  if (p === 'all' || p.has(perm) || (perm === 'whatsapp:read' && p.has('whatsapp:write'))) { next(); return }
  res.status(403).json({ error: 'You do not have access to WhatsApp.' })
}
const READ = can('whatsapp:read'), WRITE = can('whatsapp:write')
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
/** Meta errors → 400 with the message (so the screen shows it) */
const wa = async <T>(fn: () => Promise<T>) => { try { return await fn() } catch (e) { if (e instanceof WaError) throw new RuleError(e.message); throw e } }
const me = (req: Request) => req.user!.name ?? req.user!.email

function publicBase(req: Request) {
  const origin = (process.env.PUBLIC_API_URL ?? '').replace(/\/+$/, '').replace(/\/api$/, '')
  if (origin) return origin
  const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol).split(',')[0]
  return `${proto}://${req.headers['x-forwarded-host'] ?? req.get('host')}`
}
async function webhookToken(t: number) {
  const { rows } = await masterPool.query('SELECT token FROM wa_webhook_keys WHERE tenant_id = $1', [t])
  if (rows[0]) return rows[0].token as string
  const token = crypto.randomBytes(24).toString('base64url')
  await masterPool.query('INSERT INTO wa_webhook_keys (token, tenant_id) VALUES ($1,$2) ON CONFLICT (tenant_id) DO NOTHING', [token, t])
  return (await masterPool.query('SELECT token FROM wa_webhook_keys WHERE tenant_id = $1', [t])).rows[0].token as string
}

// ── Settings ──────────────────────────────────────────────────────────────────
async function settingsView(req: Request) {
  const t = req.user!.tenantId, s = await loadWa(pool, t)
  let verify = s.verifyToken
  if (!verify) { verify = crypto.randomBytes(12).toString('hex'); await pool.query('UPDATE wa_settings SET verify_token = $2 WHERE tenant_id = $1', [t, verify]) }
  const { rows: [chatbot] } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'chatbot'`, [t])
  return {
    phoneNumberId: s.creds.phoneNumberId, wabaId: s.creds.wabaId, appId: s.creds.appId, accessTokenSet: !!s.creds.accessToken, appSecretSet: !!s.creds.appSecret,
    verifyToken: verify, webhookUrl: `${publicBase(req)}/api/public/whatsapp/${await webhookToken(t)}`,
    displayPhone: s.displayPhone, verifiedName: s.verifiedName, quality: s.quality, status: s.status, lastError: s.lastError,
    countryCode: s.countryCode, botOn: s.botOn, chatbotInstalled: !!chatbot?.enabled, notify: s.notify, notifySince: s.notifySince,
  }
}
router.get('/settings', READ, async (req, res) => { res.json(await settingsView(req)) })

router.put('/settings', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as Record<string, unknown>, old = await loadWa(pool, t)
  const digits = (v: unknown, d: string) => (v === undefined ? d : str(v, 40).replace(/\D/g, ''))
  const creds = {
    phoneNumberId: digits(b.phoneNumberId, old.creds.phoneNumberId), wabaId: digits(b.wabaId, old.creds.wabaId), appId: digits(b.appId, old.creds.appId),
    accessToken: str(b.accessToken, 2000) || old.creds.accessToken, appSecret: str(b.appSecret, 200) || old.creds.appSecret,
  }
  const cc = b.countryCode === undefined ? old.countryCode : str(b.countryCode, 4).replace(/\D/g, '') || '91'
  await pool.query(
    `UPDATE wa_settings SET phone_number_id=$2, waba_id=$3, app_id=$4, secrets=$5, verify_token=COALESCE(NULLIF($6,''), verify_token), country_code=$7, bot_on=$8, updated_at=NOW() WHERE tenant_id=$1`,
    [t, creds.phoneNumberId, creds.wabaId, creds.appId, sealSecrets(creds.accessToken, creds.appSecret), str(b.verifyToken, 80), cc, b.botOn === undefined ? old.botOn : !!b.botOn])
  // Credentials given → check them with Meta and subscribe the app to the account's webhooks
  if (creds.phoneNumberId && creds.accessToken) {
    try {
      const info = await phoneInfo(creds)
      await subscribeApp(creds).catch(e => { throw new WaError(`Connected, but webhooks could not be switched on: ${(e as Error).message}`) })
      await pool.query(`UPDATE wa_settings SET status = 'Connected', last_error = '', display_phone = $2, verified_name = $3, quality = $4, connected_at = COALESCE(connected_at, NOW()) WHERE tenant_id = $1`,
        [t, info.displayPhone, info.verifiedName, info.quality])
    } catch (e) {
      await pool.query(`UPDATE wa_settings SET status = 'Error', last_error = $2 WHERE tenant_id = $1`, [t, (e as Error).message.slice(0, 500)])
    }
  }
  res.json(await settingsView(req))
})

router.post('/settings/disconnect', ADMINS, async (req, res) => {
  await pool.query(`UPDATE wa_settings SET secrets = '', status = 'New', last_error = '', display_phone = '', verified_name = '', quality = '' WHERE tenant_id = $1`, [req.user!.tenantId])
  res.json(await settingsView(req))
})

/** Test: a text when the number wrote in the last 24 h, else Meta's built-in hello_world template */
router.post('/settings/test', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t)
  if (!connected(s)) throw new RuleError('Connect WhatsApp first.')
  const waId = toWaId(str((req.body as { to?: unknown }).to, 20), s.countryCode)
  if (!waId) throw new RuleError('Enter a mobile number, e.g. 98400 12345 or +971 50 123 4567.')
  const contact = await contactFor(pool, t, waId)
  if (within24h(contact)) {
    const r = await sendToContact(pool, t, s, contact, { text: `Test message from ${s.verifiedName || 'us'} — WhatsApp is connected to BOSS Cloud. ✅`, source: 'inbox', author: me(req) })
    if (!r.ok) throw new RuleError(r.error ?? 'Could not send')
  } else {
    const r = await wa(() => sendTemplate(s.creds, waId, { name: 'hello_world', language: 'en_US', vars: [] }))
    await recordMessage(pool, t, contact.id, { direction: 'out', type: 'template', templateName: 'hello_world', body: 'Hello World (Meta test template)', waMessageId: r.messageId, source: 'inbox', author: me(req) })
  }
  res.json({ ok: true })
})

router.put('/notify', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, b = (req.body ?? {}) as Record<string, Record<string, unknown>>, old = await loadWa(pool, t)
  const rules: Record<string, unknown> = {}
  for (const k of ['invoice', 'payment', 'reminder', 'dispatch', 'booking']) {
    const r = b[k] ?? {}
    rules[k] = { on: !!r.on, templateId: Number(r.templateId) || null, ...(k === 'reminder' ? { afterDays: Math.max(0, Math.min(60, Number(r.afterDays) || 1)), everyDays: Math.max(1, Math.min(30, Number(r.everyDays) || 3)), max: Math.max(1, Math.min(10, Number(r.max) || 3)) } : {}) }
  }
  const anyOn = Object.values(rules).some(r => (r as { on: boolean }).on)
  // Switching on for the first time: start from now (past documents are not messaged)
  await pool.query(`UPDATE wa_settings SET notify = $2, notify_since = CASE WHEN $3 THEN notify_since ELSE NULL END WHERE tenant_id = $1`, [t, JSON.stringify(rules), anyOn])
  if (!anyOn) await pool.query('DELETE FROM wa_doc_state WHERE tenant_id = $1', [t])
  void old
  res.json(await settingsView(req))
})

// ── Templates ─────────────────────────────────────────────────────────────────
router.get('/templates', READ, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM wa_templates WHERE tenant_id = $1 ORDER BY status = \'APPROVED\' DESC, name', [req.user!.tenantId])
  res.json(rows.map(r => ({ ...toCamel(r), vars: varCount(r.body) })))
})

const NAME_RE = /^[a-z0-9_]{1,512}$/
function cleanTemplate(b: Record<string, unknown>) {
  const name = str(b.name, 512).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  if (!NAME_RE.test(name)) throw new RuleError('Template name: lowercase letters, numbers and underscores, e.g. invoice_ready.')
  const body = str(b.body, 1024)
  if (!body) throw new RuleError('Write the message text.')
  const nums = [...body.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1]))
  if (nums.some((n, i) => n !== i + 1)) throw new RuleError('Variables must be {{1}}, {{2}}, {{3}} … in order.')
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(body)) throw new RuleError('Meta does not allow a variable at the very start or end of the message — add a word before / after it.')
  const category = ['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(String(b.category)) ? String(b.category) : 'UTILITY'
  const headerType = ['NONE', 'TEXT', 'DOCUMENT'].includes(String(b.headerType)) ? String(b.headerType) : 'NONE'
  const examples = (Array.isArray(b.examples) ? b.examples : []).map(x => str(x, 200))
  if (examples.slice(0, nums.length).some(x => !x) || examples.length < nums.length) throw new RuleError('Give an example value for every variable — Meta reviews them.')
  return { name, language: str(b.language, 10) || 'en', category, headerType, headerText: headerType === 'TEXT' ? str(b.headerText, 60) : '', body, footer: str(b.footer, 60), examples: examples.slice(0, nums.length),
    purpose: (['invoice', 'payment', 'reminder', 'dispatch', 'booking', 'document', 'custom'].includes(String(b.purpose)) ? String(b.purpose) : 'custom') as Purpose }
}
router.post('/templates', ADMINS, async (req, res) => {
  const x = cleanTemplate(req.body)
  const { rows } = await pool.query(
    `INSERT INTO wa_templates (tenant_id, name, language, category, header_type, header_text, body, footer, examples, purpose) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [req.user!.tenantId, x.name, x.language, x.category, x.headerType, x.headerText, x.body, x.footer, JSON.stringify(x.examples), x.purpose])
    .catch(e => { if ((e as { code?: string }).code === '23505') throw new RuleError(`A template named ${x.name} (${x.language}) already exists.`); throw e })
  res.status(201).json(toCamel(rows[0]))
})
router.put('/templates/:id', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: [old] } = await pool.query('SELECT * FROM wa_templates WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!old) { res.status(404).json({ error: 'Not found' }); return }
  // Approved / pending templates only change their purpose here (content changes go through Meta)
  if (!['DRAFT', 'REJECTED'].includes(old.status)) {
    const purpose = str(req.body.purpose, 20) || old.purpose
    const { rows } = await pool.query('UPDATE wa_templates SET purpose = $3, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *', [id, t, purpose])
    res.json(toCamel(rows[0])); return
  }
  const x = cleanTemplate({ ...req.body, name: old.status === 'REJECTED' ? old.name : req.body.name })
  const { rows } = await pool.query(
    `UPDATE wa_templates SET name=$3, language=$4, category=$5, header_type=$6, header_text=$7, body=$8, footer=$9, examples=$10, purpose=$11, status='DRAFT', rejected_reason='', updated_at=NOW()
      WHERE id = $1 AND tenant_id = $2 RETURNING *`, [id, t, x.name, x.language, x.category, x.headerType, x.headerText, x.body, x.footer, JSON.stringify(x.examples), x.purpose])
  res.json(toCamel(rows[0]))
})
router.post('/templates/:id/submit', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t)
  if (!connected(s)) throw new RuleError('Connect WhatsApp first.')
  const { rows: [tp] } = await pool.query('SELECT * FROM wa_templates WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), t])
  if (!tp) { res.status(404).json({ error: 'Not found' }); return }
  if (!['DRAFT', 'REJECTED'].includes(tp.status)) throw new RuleError(`This template is already ${tp.status.toLowerCase()}.`)
  // Document headers need a sample file for Meta's review
  const sample = tp.header_type === 'DOCUMENT' ? await htmlToPdf(`<!DOCTYPE html><html><body style="font-family:Arial;padding:40px"><h1>Sample document</h1><p>Invoice / quotation / receipt shared from BOSS Cloud.</p></body></html>`).catch(() => undefined) : undefined
  const r = await wa(() => createTemplate(s.creds, { name: tp.name, language: tp.language, category: tp.category, headerType: tp.header_type, headerText: tp.header_text, body: tp.body, footer: tp.footer, examples: tp.examples ?? [] }, sample))
  const { rows } = await pool.query(`UPDATE wa_templates SET status = $3, meta_id = $4, rejected_reason = '', updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *`, [tp.id, t, r.status.toUpperCase(), r.id])
  res.json(toCamel(rows[0]))
})
router.delete('/templates/:id', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t)
  const { rows: [tp] } = await pool.query('SELECT * FROM wa_templates WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), t])
  if (!tp) { res.status(404).json({ error: 'Not found' }); return }
  if (tp.meta_id && connected(s)) await wa(() => deleteTemplate(s.creds, tp.name)).catch(e => { if (!/does not exist|not found/i.test((e as Error).message)) throw e })
  await pool.query('DELETE FROM wa_templates WHERE id = $1', [tp.id])
  res.json({ ok: true })
})
/** Pull templates and their approval status from Meta (also brings in ones made in WhatsApp Manager) */
router.post('/templates/sync', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t)
  if (!connected(s)) throw new RuleError('Connect WhatsApp first.')
  const list = await wa(() => listTemplates(s.creds))
  let added = 0
  for (const m of list) {
    const comp = (k: string) => (m.components ?? []).find((c: { type: string }) => c.type === k) ?? {}
    const header = comp('HEADER'), bodyC = comp('BODY'), footer = comp('FOOTER')
    const headerType = header.format === 'DOCUMENT' ? 'DOCUMENT' : header.format === 'TEXT' ? 'TEXT' : 'NONE'
    const { rows } = await pool.query(
      `INSERT INTO wa_templates (tenant_id, name, language, category, header_type, header_text, body, footer, examples, status, meta_id, rejected_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (tenant_id, name, language) DO UPDATE SET status = EXCLUDED.status, meta_id = EXCLUDED.meta_id, rejected_reason = EXCLUDED.rejected_reason,
         category = EXCLUDED.category, body = CASE WHEN wa_templates.status = 'DRAFT' THEN wa_templates.body ELSE EXCLUDED.body END, updated_at = NOW()
       RETURNING (xmax = 0) AS inserted`,
      [t, m.name, m.language, ['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(m.category) ? m.category : 'UTILITY', headerType, header.format === 'TEXT' ? String(header.text ?? '').slice(0, 60) : '',
        String(bodyC.text ?? ''), String(footer.text ?? '').slice(0, 60), JSON.stringify(bodyC.example?.body_text?.[0] ?? []), String(m.status ?? 'PENDING').toUpperCase(), String(m.id ?? ''), m.rejected_reason && m.rejected_reason !== 'NONE' ? String(m.rejected_reason) : ''])
    if (rows[0]?.inserted) added++
  }
  res.json({ templates: list.length, added })
})
router.post('/templates/starters', ADMINS, async (req, res) => {
  const t = req.user!.tenantId
  let n = 0
  for (const st of STARTERS) {
    const { rowCount } = await pool.query(
      `INSERT INTO wa_templates (tenant_id, name, language, category, header_type, body, examples, purpose, footer) VALUES ($1,$2,'en',$3,$4,$5,$6,$7,'Reply STOP to unsubscribe') ON CONFLICT DO NOTHING`,
      [t, st.name, st.category, st.headerType, st.body, JSON.stringify(st.examples), st.purpose])
    n += rowCount ?? 0
  }
  res.json({ added: n })
})

// ── Inbox ─────────────────────────────────────────────────────────────────────
router.get('/contacts', READ, async (req, res) => {
  const t = req.user!.tenantId, q = str(req.query.q, 80), status = str(req.query.status, 10)
  const { rows } = await pool.query(
    `SELECT w.*, c.name AS customer_name, c.code AS customer_code FROM wa_contacts w LEFT JOIN customers c ON c.id = w.customer_id
      WHERE w.tenant_id = $1 AND w.last_message_at IS NOT NULL AND ($2 = '' OR w.status = $2)
        AND ($3 = '' OR w.name ILIKE '%' || $3 || '%' OR w.profile_name ILIKE '%' || $3 || '%' OR w.wa_id LIKE '%' || regexp_replace($3, '\\D', '', 'g') || '%' AND length(regexp_replace($3, '\\D', '', 'g')) >= 4)
      ORDER BY w.last_message_at DESC LIMIT 300`, [t, status, q])
  res.json(rows.map(r => ({ ...toCamel(r), open: within24h(r) })))
})
router.get('/contacts/:id/messages', READ, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: [c] } = await pool.query(
    `UPDATE wa_contacts w SET unread = 0 FROM (SELECT 1) x WHERE w.id = $1 AND w.tenant_id = $2 RETURNING w.*, (SELECT name FROM customers WHERE id = w.customer_id) AS customer_name`, [id, t])
  if (!c) { res.status(404).json({ error: 'Not found' }); return }
  const { rows } = await pool.query('SELECT * FROM wa_messages WHERE contact_id = $1 ORDER BY id DESC LIMIT 300', [id])
  res.json({ contact: { ...toCamel(c), open: within24h(c) }, messages: rows.reverse().map(m => ({ ...toCamel(m), id: Number(m.id) })) })
})

/** Staff message: text (24-hour window) or an approved template with variables */
router.post('/contacts/:id/send', WRITE, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t), b = req.body as { text?: unknown; templateId?: unknown; vars?: unknown }
  if (!connected(s)) throw new RuleError('Connect WhatsApp first.')
  const { rows: [c] } = await pool.query('SELECT * FROM wa_contacts WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), t])
  if (!c) { res.status(404).json({ error: 'Not found' }); return }
  const tpl = b.templateId ? await approvedTemplate(pool, t, { id: Number(b.templateId) }) : null
  if (b.templateId && !tpl) throw new RuleError('That template is not approved.')
  if (!tpl && !str(b.text, 4096)) throw new RuleError('Type a message.')
  const r = await sendToContact(pool, t, s, c, { text: str(b.text, 4096), template: tpl ? { row: tpl, vars: (Array.isArray(b.vars) ? b.vars : []).map(v => str(v, 1000)) } : undefined, forceTemplate: !!tpl, source: 'inbox', author: me(req) })
  if (!r.ok) throw new RuleError(r.error ?? 'Could not send')
  // A person replied: the AI bot steps back in this chat
  await pool.query(`UPDATE wa_contacts SET status = 'Open' WHERE id = $1 AND status = 'Bot'`, [c.id])
  await pool.query(`UPDATE ai_conversations SET status = 'Human' WHERE tenant_id = $1 AND channel = 'whatsapp' AND visitor_key = $2 AND status = 'Bot'`, [t, c.wa_id]).catch(() => {})
  res.json({ ok: true })
})

/** Staff sends a file (base64 JSON, up to ~6 MB) */
router.post('/contacts/:id/file', WRITE, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t), b = req.body as { fileName?: unknown; mime?: unknown; data?: unknown; caption?: unknown }
  const { rows: [c] } = await pool.query('SELECT * FROM wa_contacts WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), t])
  if (!c) { res.status(404).json({ error: 'Not found' }); return }
  if (!within24h(c)) throw new RuleError('Files can only be sent within 24 hours of the customer\'s last message. Send a template first.')
  const data = Buffer.from(str(b.data, 9_000_000), 'base64'), mime = str(b.mime, 100) || 'application/octet-stream', fileName = str(b.fileName, 200) || 'file'
  if (!data.length) throw new RuleError('Choose a file.')
  // The file must be what its name says (no renamed pages / programs) — see lib/fileCheck.ts
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? ''
  if (CHECKABLE.has(ext)) assertSafeUpload(data, ext); else assertNotProgram(data)
  const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'document'
  const { sendMediaMessage } = await import('../lib/whatsapp/cloud.js')
  const mediaId = await wa(() => uploadMedia(s.creds, data, mime, fileName))
  const r = await wa(() => sendMediaMessage(s.creds, c.wa_id, kind, mediaId, fileName, str(b.caption, 1024)))
  await recordMessage(pool, t, c.id, { direction: 'out', type: kind, body: str(b.caption, 1024), fileName, waMessageId: r.messageId, source: 'inbox', author: me(req) })
  await pool.query(`UPDATE wa_contacts SET status = 'Open' WHERE id = $1 AND status = 'Bot'`, [c.id])
  res.json({ ok: true })
})

router.post('/contacts/:id/status', WRITE, async (req, res) => {
  const t = req.user!.tenantId, status = String((req.body as { status?: unknown }).status)
  if (!['Open', 'Bot', 'Closed'].includes(status)) throw new RuleError('Unknown status.')
  const { rows: [c] } = await pool.query('UPDATE wa_contacts SET status = $3, unread = 0 WHERE id = $1 AND tenant_id = $2 RETURNING wa_id', [Number(req.params.id), t, status])
  if (!c) { res.status(404).json({ error: 'Not found' }); return }
  await pool.query(`UPDATE ai_conversations SET status = $3 WHERE tenant_id = $1 AND channel = 'whatsapp' AND visitor_key = $2 AND status <> 'Closed'`, [t, c.wa_id, status === 'Bot' ? 'Bot' : status === 'Open' ? 'Human' : 'Closed']).catch(() => {})
  res.json({ ok: true })
})

router.put('/contacts/:id', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as { name?: unknown; customerId?: unknown; assignedTo?: unknown; optedOut?: unknown }
  const { rows: [c] } = await pool.query('SELECT * FROM wa_contacts WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), t])
  if (!c) { res.status(404).json({ error: 'Not found' }); return }
  const customerId = b.customerId === undefined ? c.customer_id : Number(b.customerId) || null
  const { rows } = await pool.query(`UPDATE wa_contacts SET name = $2, customer_id = $3, assigned_to = $4, opted_out = $5 WHERE id = $1 RETURNING *`,
    [c.id, b.name === undefined ? c.name : str(b.name, 160), customerId, b.assignedTo === undefined ? c.assigned_to : str(b.assignedTo, 120), b.optedOut === undefined ? c.opted_out : !!b.optedOut])
  res.json(toCamel(rows[0]))
})

/** Start a new chat with a template (WhatsApp requires one to open a conversation) */
router.post('/contacts', WRITE, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t), b = req.body as { phone?: unknown; name?: unknown; templateId?: unknown; vars?: unknown }
  if (!connected(s)) throw new RuleError('Connect WhatsApp first.')
  const waId = toWaId(str(b.phone, 30), s.countryCode)
  if (!waId) throw new RuleError('Enter a valid mobile number.')
  const tpl = await approvedTemplate(pool, t, { id: Number(b.templateId) || -1 })
  if (!tpl) throw new RuleError('Choose an approved template.')
  const c = await contactFor(pool, t, waId, str(b.name, 160))
  const r = await sendToContact(pool, t, s, c, { template: { row: tpl, vars: (Array.isArray(b.vars) ? b.vars : []).map(v => str(v, 1000)) }, forceTemplate: true, source: 'inbox', author: me(req) })
  if (!r.ok) throw new RuleError(r.error ?? 'Could not send')
  await pool.query(`UPDATE wa_contacts SET status = 'Open' WHERE id = $1`, [c.id])
  res.status(201).json({ id: c.id })
})

// ── Documents ─────────────────────────────────────────────────────────────────
router.post('/send-document', WRITE, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t), b = req.body as Record<string, unknown>
  if (!connected(s)) throw new RuleError('WhatsApp is not connected (WhatsApp → Settings).')
  const html = String(b.html ?? '')
  if (!html || html.length > 7_500_000) throw new RuleError('The document is missing or too large.')
  const title = str(b.title, 120) || 'Document', docNo = str(b.docNo, 60)
  const filename = `${`${title}${docNo ? ` ${docNo}` : ''}`.replace(/[^\w .()&-]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Document'}.pdf`
  const pdf = await htmlToPdf(html).catch(e => { throw new RuleError(`Could not make the PDF: ${(e as Error).message}`) })
  const r = await wa(() => sendDocumentPdf(pool, t, s, { to: str(b.to, 30), name: str(b.name, 160), pdf, filename, title: `${title}${docNo ? ` ${docNo}` : ''}`, message: str(b.message, 1024), ref: docNo, author: me(req), templateId: Number(b.templateId) || null }))
  if (!r.ok) throw new RuleError(r.error ?? 'Could not send')
  res.json({ ok: true, via: r.via })
})
/** Can this number get a free-form document now, or is a template needed? */
router.get('/window', READ, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t), waId = toWaId(str(req.query.phone, 30), s.countryCode)
  if (!waId) { res.json({ valid: false }); return }
  const { rows: [c] } = await pool.query('SELECT * FROM wa_contacts WHERE tenant_id = $1 AND wa_id = $2', [t, waId])
  const tpl = await approvedTemplate(pool, t, { purpose: 'document' })
  res.json({ valid: true, waId, open: c ? within24h(c) : false, optedOut: !!c?.opted_out, documentTemplate: tpl ? { id: tpl.id, name: tpl.name } : null, connected: connected(s) })
})

// ── Campaigns ─────────────────────────────────────────────────────────────────
type Aud = { type: 'customers' | 'group' | 'leads' | 'list'; group?: string; list?: string }
type VarMap = { kind: 'field' | 'text'; value: string }
/** Recipients with their variables: [{ waId, name, vars }] — invalid numbers, duplicates and opted-out contacts left out */
async function audience(t: number, countryCode: string, a: Aud, vars: VarMap[]) {
  type Row = { name: string; phone: string; fields: Record<string, string> }
  let rows: Row[] = []
  if (a.type === 'customers' || a.type === 'group') {
    const { rows: r } = await pool.query(`SELECT name, phone, code, email, cust_group, contact FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Active' AND phone <> '' AND ($2::text IS NULL OR cust_group = $2)`,
      [t, a.type === 'group' ? str(a.group, 80) : null])
    rows = r.map(c => ({ name: c.name, phone: c.phone, fields: { name: c.contact || c.name, company: c.name, code: c.code, email: c.email, group: c.cust_group } }))
  } else if (a.type === 'leads') {
    const { rows: r } = await pool.query(`SELECT name, phone, company, email, source FROM crm_leads WHERE tenant_id = $1 AND phone <> '' AND status NOT IN ('Lost','Converted')`, [t]).catch(() => ({ rows: [] }))
    rows = r.map(l => ({ name: l.name, phone: l.phone, fields: { name: l.name, company: l.company, email: l.email, source: l.source } }))
  } else {
    // Pasted list: "phone, name, extra…" one per line (header line optional)
    for (const line of str(a.list, 400_000).split(/\r?\n/)) {
      const cells = line.split(/[,\t;]/).map(x => x.trim())
      if (!cells[0] || /phone|mobile|number/i.test(cells[0])) continue
      rows.push({ name: cells[1] ?? '', phone: cells[0], fields: { name: cells[1] ?? '', col3: cells[2] ?? '', col4: cells[3] ?? '' } })
    }
  }
  const { rows: out } = await pool.query(`SELECT wa_id FROM wa_contacts WHERE tenant_id = $1 AND opted_out`, [t])
  const blocked = new Set(out.map(r => r.wa_id))
  const seen = new Set<string>(), list: { waId: string; name: string; vars: string[] }[] = []
  let invalid = 0, optedOut = 0
  for (const r of rows) {
    const waId = toWaId(r.phone, countryCode)
    if (!waId) { invalid++; continue }
    if (seen.has(waId)) continue
    seen.add(waId)
    if (blocked.has(waId)) { optedOut++; continue }
    list.push({ waId, name: r.name, vars: vars.map(v => (v.kind === 'text' ? v.value : r.fields[v.value] ?? '') || '-') })
  }
  return { list, invalid, optedOut }
}

router.get('/campaigns', READ, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM wa_campaigns WHERE tenant_id = $1 ORDER BY id DESC LIMIT 200', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
router.get('/campaigns/groups', READ, async (req, res) => {
  const { rows } = await pool.query(`SELECT cust_group AS name, COUNT(*)::int AS n FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL AND phone <> '' GROUP BY cust_group ORDER BY cust_group`, [req.user!.tenantId])
  res.json(rows)
})
router.post('/campaigns/preview', WRITE, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t), b = req.body as { audience?: Aud; variables?: VarMap[] }
  const r = await audience(t, s.countryCode, b.audience ?? { type: 'customers' }, Array.isArray(b.variables) ? b.variables : [])
  res.json({ count: r.list.length, invalid: r.invalid, optedOut: r.optedOut, sample: r.list.slice(0, 5) })
})
router.post('/campaigns', WRITE, async (req, res) => {
  const t = req.user!.tenantId, s = await loadWa(pool, t), b = req.body as { name?: unknown; templateId?: unknown; audience?: Aud; variables?: VarMap[]; scheduleAt?: unknown; consent?: unknown; sendNow?: unknown }
  if (!connected(s)) throw new RuleError('Connect WhatsApp first.')
  if (!b.consent) throw new RuleError('Confirm that these contacts agreed to receive WhatsApp messages from you.')
  const name = str(b.name, 120)
  if (!name) throw new RuleError('Give the campaign a name.')
  const tpl = await approvedTemplate(pool, t, { id: Number(b.templateId) || -1 })
  if (!tpl) throw new RuleError('Choose an approved template.')
  if (tpl.header_type === 'DOCUMENT') throw new RuleError('Templates with a document can\'t be broadcast — choose a text template.')
  const vars = (Array.isArray(b.variables) ? b.variables : []).slice(0, varCount(tpl.body))
  if (vars.length < varCount(tpl.body)) throw new RuleError(`Fill in all ${varCount(tpl.body)} template variables.`)
  const r = await audience(t, s.countryCode, b.audience ?? { type: 'customers' }, vars)
  if (!r.list.length) throw new RuleError('No valid WhatsApp numbers in this audience.')
  const at = b.scheduleAt ? new Date(String(b.scheduleAt)) : null
  if (at && isNaN(at.getTime())) throw new RuleError('Schedule time is not valid.')
  const status = b.sendNow ? 'Sending' : at ? 'Scheduled' : 'Draft'
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: [c] } = await client.query(
      `INSERT INTO wa_campaigns (tenant_id, name, template_id, template_name, variables, audience, status, scheduled_at, total, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [t, name, tpl.id, tpl.name, JSON.stringify(vars), JSON.stringify({ ...b.audience, list: undefined, listCount: b.audience?.type === 'list' ? r.list.length : undefined }), status, at, r.list.length, me(req)])
    for (let i = 0; i < r.list.length; i += 500) {
      const chunk = r.list.slice(i, i + 500)
      await client.query(
        `INSERT INTO wa_campaign_recipients (campaign_id, wa_id, name, vars) SELECT $1, x.wa_id, x.name, x.vars::jsonb FROM jsonb_to_recordset($2::jsonb) AS x(wa_id text, name text, vars text) ON CONFLICT DO NOTHING`,
        [c.id, JSON.stringify(chunk.map(x => ({ wa_id: x.waId, name: x.name.slice(0, 160), vars: JSON.stringify(x.vars) })))])
    }
    await client.query('COMMIT')
    res.status(201).json({ ...toCamel(c), skipped: { invalid: r.invalid, optedOut: r.optedOut } })
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e } finally { client.release() }
})
router.post('/campaigns/:id/send', WRITE, async (req, res) => {
  const { rows } = await pool.query(`UPDATE wa_campaigns SET status = 'Sending' WHERE id = $1 AND tenant_id = $2 AND status IN ('Draft','Scheduled') RETURNING id`, [Number(req.params.id), req.user!.tenantId])
  if (!rows[0]) throw new RuleError('Only draft or scheduled campaigns can be sent.')
  res.json({ ok: true })
})
router.post('/campaigns/:id/cancel', WRITE, async (req, res) => {
  const { rows } = await pool.query(`UPDATE wa_campaigns SET status = 'Cancelled', finished_at = NOW() WHERE id = $1 AND tenant_id = $2 AND status IN ('Draft','Scheduled','Sending') RETURNING id`, [Number(req.params.id), req.user!.tenantId])
  if (!rows[0]) throw new RuleError('This campaign has already finished.')
  res.json({ ok: true })
})
router.delete('/campaigns/:id', WRITE, async (req, res) => {
  const { rowCount } = await pool.query(`DELETE FROM wa_campaigns WHERE id = $1 AND tenant_id = $2 AND status IN ('Draft','Cancelled')`, [Number(req.params.id), req.user!.tenantId])
  if (!rowCount) throw new RuleError('Only draft or cancelled campaigns can be deleted.')
  res.json({ ok: true })
})
router.get('/campaigns/:id/recipients', READ, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT r.wa_id, r.name, r.status AS send_status, r.error, m.status AS delivery, m.error AS delivery_error FROM wa_campaign_recipients r JOIN wa_campaigns c ON c.id = r.campaign_id
       LEFT JOIN wa_messages m ON m.id = r.message_id WHERE r.campaign_id = $1 AND c.tenant_id = $2 ORDER BY r.id LIMIT 5000`, [Number(req.params.id), req.user!.tenantId])
  res.json(rows.map(toCamel))
})

// ── Overview ──────────────────────────────────────────────────────────────────
router.get('/summary', READ, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [m] } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE direction = 'out')::int AS sent, COUNT(*) FILTER (WHERE direction = 'out' AND status IN ('delivered','read'))::int AS delivered,
            COUNT(*) FILTER (WHERE direction = 'out' AND status = 'read')::int AS read, COUNT(*) FILTER (WHERE direction = 'out' AND status = 'failed')::int AS failed,
            COUNT(*) FILTER (WHERE direction = 'in')::int AS received
       FROM wa_messages WHERE tenant_id = $1 AND created_at >= NOW() - INTERVAL '30 days'`, [t])
  const { rows: [c] } = await pool.query(`SELECT COALESCE(SUM(unread),0)::int AS unread, COUNT(*) FILTER (WHERE status = 'Open' AND unread > 0)::int AS waiting FROM wa_contacts WHERE tenant_id = $1`, [t])
  res.json({ last30: m, ...c })
})

export default router
