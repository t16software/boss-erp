/**
 * Public WhatsApp Cloud API webhook  (/api/public/whatsapp/:token)  — no sign-in.
 *   GET   verification handshake (hub.verify_token must match the organisation's verify token)
 *   POST  messages, delivery statuses, template approvals — signed with the Meta app secret
 * Meta wants a quick 200; the work happens after the reply. When the AI Chatbot is installed and
 * the chat is in "bot" mode, the bot answers; if it hands over, the chat waits for staff.
 */
import { Router, type Request } from 'express'
import { masterPool, poolForTenant, runWithTenant } from '../db.js'
import { handleWebhook, loadWa, recordMessage, type IncomingHook } from '../lib/whatsapp/service.js'
import { sendText, verifySignature } from '../lib/whatsapp/cloud.js'
import { aiConfigured, AiError } from '../lib/ai/claude.js'
import { installed, loadSettings as loadBot, notify, publicReply } from '../lib/ai/bot.js'

const router = Router()

async function resolve(token: string) {
  if (!/^[A-Za-z0-9_-]{20,48}$/.test(token)) return null
  const { rows } = await masterPool.query('SELECT tenant_id FROM wa_webhook_keys WHERE token = $1', [token])
  if (!rows[0]) return null
  const t = rows[0].tenant_id as number, pool = poolForTenant(t)
  return (await installed(pool, t, 'whatsapp')) ? { t, pool } : null
}

router.get('/:token', async (req, res) => {
  const org = await resolve(String(req.params.token))
  if (!org) { res.status(404).end(); return }
  const s = await loadWa(org.pool, org.t)
  if (req.query['hub.mode'] === 'subscribe' && s.verifyToken && req.query['hub.verify_token'] === s.verifyToken) { res.type('text/plain').send(String(req.query['hub.challenge'] ?? '')); return }
  res.status(403).end()
})

/** The AI Chatbot answering a WhatsApp chat (when installed, switched on and the chat is in bot mode) */
const botReply: IncomingHook = async (db, t, s, contact, text, waMessageId) => {
  let { rows: [conv] } = await db.query(`SELECT id, status FROM ai_conversations WHERE tenant_id = $1 AND channel = 'whatsapp' AND visitor_key = $2 AND status <> 'Closed' ORDER BY id DESC LIMIT 1`, [t, contact.wa_id])
  if (!conv) ({ rows: [conv] } = await db.query(`INSERT INTO ai_conversations (tenant_id, channel, visitor_key, name, phone) VALUES ($1,'whatsapp',$2,$3,$4) RETURNING id, status`, [t, contact.wa_id, (contact.name || contact.profile_name || '').slice(0, 120), `+${contact.wa_id}`]))
  if (conv.status !== 'Bot') await db.query(`UPDATE ai_conversations SET status = 'Bot' WHERE id = $1`, [conv.id])
  let reply: string | null = null
  try { reply = await publicReply(db, t, conv.id, text, { externalId: `wa:${waMessageId}` }) }
  catch (e) { if (!(e instanceof AiError)) throw e }
  const { rows: [after] } = await db.query('SELECT status FROM ai_conversations WHERE id = $1', [conv.id])
  if (reply) {
    const bot = await loadBot(db, t)
    const r = await sendText(s.creds, contact.wa_id, reply)
    await recordMessage(db, t, contact.id, { direction: 'out', body: reply, waMessageId: r.messageId, source: 'bot', author: `${bot.botName} (AI)` })
  }
  // The bot handed over (or couldn't answer): staff take it from here
  if (!reply || after?.status === 'Human') {
    await db.query(`UPDATE wa_contacts SET status = 'Open' WHERE id = $1`, [contact.id])
    if (!reply) await notify(db, t, `WhatsApp message from ${contact.name || contact.profile_name || `+${contact.wa_id}`} needs a reply`)
  }
}

router.post('/:token', async (req, res) => {
  const org = await resolve(String(req.params.token))
  if (!org) { res.status(404).end(); return }
  const s = await loadWa(org.pool, org.t)
  const raw = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from('')
  if (!verifySignature(s.creds.appSecret, raw, req.headers['x-hub-signature-256'])) { res.status(401).end(); return }
  res.status(200).end()
  void runWithTenant(org.t, async () => {
    try {
      const bot = s.botOn && aiConfigured() && (await installed(org.pool, org.t, 'chatbot')) ? botReply : undefined
      await handleWebhook(org.pool, org.t, s, req.body, bot)
    } catch (e) { console.error('[wa] webhook', (e as Error).message) }
  })
})

export default router
