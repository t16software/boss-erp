/**
 * Public AI Chatbot endpoints  (/api/public/ai)  — no sign-in.
 *
 *   GET  /widget.js                    the website widget script
 *   GET  /:key/config                  bot name, greeting, colour (widget start-up)
 *   POST /:key/chat                    { visitorId, conversationId?, message, page } → bot reply
 *   GET  /:key/messages                new messages since an id (staff replies while the chat is open)
 *
 * WhatsApp reaches the bot through the WhatsApp Business extension (routes/whatsapp.ts). The key (master table ai_public_keys) names the organisation. Website calls are checked against
 * the allowed domains (when set) and rate-limited per IP and per visitor.
 */
import { Router, type Request, type Response, type NextFunction } from 'express'
import { masterPool, poolForTenant, runWithTenant } from '../db.js'
import { WIDGET_JS } from '../lib/ai/widget.js'
import { AiError, aiConfigured } from '../lib/ai/claude.js'
import { addMessage, installed, loadSettings, orgName, publicReply } from '../lib/ai/bot.js'

const router = Router()

// Other sites load the widget and call these endpoints (helmet's default CORP is same-origin)
router.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  next()
})

router.get('/widget.js', (_req, res) => {
  res.type('application/javascript').setHeader('Cache-Control', 'public, max-age=300')
  res.send(WIDGET_JS)
})

// ── Rate limits (in memory, per instance) ─────────────────────────────────────
const hits = new Map<string, number[]>()
function limited(key: string, max: number, windowMs: number) {
  const now = Date.now(), list = (hits.get(key) ?? []).filter(t => now - t < windowMs)
  list.push(now); hits.set(key, list)
  if (hits.size > 50_000) for (const [k, v] of hits) if (!v.some(t => now - t < windowMs)) hits.delete(k)
  return list.length > max
}
const ip = (req: Request) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim()

type Org = { tenantId: number }
async function resolve(key: string, kind: 'widget'): Promise<Org | null> {
  if (!/^[A-Za-z0-9_-]{20,48}$/.test(key)) return null
  const { rows } = await masterPool.query('SELECT tenant_id FROM ai_public_keys WHERE token = $1 AND kind = $2', [key, kind])
  if (!rows[0]) return null
  const pool = poolForTenant(rows[0].tenant_id)
  if (!(await installed(pool, rows[0].tenant_id, 'chatbot'))) return null
  return { tenantId: rows[0].tenant_id }
}

/** CORS for the widget: any site, unless the organisation listed allowed domains */
function allowOrigin(req: Request, res: Response, allowed: string) {
  const origin = String(req.headers.origin ?? '')
  if (!origin) return true
  const host = (() => { try { return new URL(origin).hostname.toLowerCase() } catch { return '' } })()
  const list = allowed.split(/[\s,]+/).map(d => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean)
  const ok = !list.length || list.some(d => host === d || host.endsWith(`.${d}`))
  if (ok) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin') }
  return ok
}
router.options('/:key/:what', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', String(req.headers.origin ?? '*'))
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Max-Age', '86400')
  res.status(204).end()
})

router.get('/:key/config', async (req, res) => {
  const org = await resolve(String(req.params.key), 'widget')
  if (!org) { res.status(404).json({ error: 'Unknown chat' }); return }
  const pool = poolForTenant(org.tenantId)
  const s = await loadSettings(pool, org.tenantId)
  if (!allowOrigin(req, res, s.allowedDomains)) { res.status(403).json({ error: 'Not allowed on this site' }); return }
  res.json({ online: s.websiteOn && aiConfigured(), botName: s.botName, greeting: s.greeting, colour: s.colour, org: await orgName(pool, org.tenantId) })
})

const visitorOk = (v: unknown) => /^[A-Za-z0-9-]{8,80}$/.test(String(v ?? ''))

router.post('/:key/chat', async (req, res) => {
  const org = await resolve(String(req.params.key), 'widget')
  if (!org) { res.status(404).json({ error: 'Unknown chat' }); return }
  const t = org.tenantId, pool = poolForTenant(t)
  const s = await loadSettings(pool, t)
  if (!allowOrigin(req, res, s.allowedDomains)) { res.status(403).json({ error: 'Not allowed on this site' }); return }
  if (!s.websiteOn) { res.status(403).json({ error: 'Chat is offline.' }); return }
  const b = req.body as { visitorId?: unknown; conversationId?: unknown; message?: unknown; page?: unknown }
  const message = String(b.message ?? '').trim().slice(0, 1000)
  if (!visitorOk(b.visitorId) || !message) { res.status(400).json({ error: 'Type a message.' }); return }
  if (limited(`ip:${ip(req)}`, 30, 60_000) || limited(`v:${t}:${b.visitorId}`, 12, 60_000)) { res.status(429).json({ error: 'You are sending messages too fast — please wait a moment.' }); return }
  await runWithTenant(t, async () => {
    try {
      // The visitor's own conversation, else a new one
      let convId = Number(b.conversationId) || 0
      if (convId) {
        const { rows } = await pool.query(`SELECT id FROM ai_conversations WHERE id = $1 AND tenant_id = $2 AND channel = 'website' AND visitor_key = $3 AND status <> 'Closed'`, [convId, t, b.visitorId])
        if (!rows[0]) convId = 0
      }
      if (!convId) {
        const { rows } = await pool.query(`INSERT INTO ai_conversations (tenant_id, channel, visitor_key, page) VALUES ($1,'website',$2,$3) RETURNING id`, [t, b.visitorId, String(b.page ?? '').slice(0, 500)])
        convId = rows[0].id
      }
      const { rows: [{ last }] } = await pool.query('SELECT COALESCE(MAX(id), 0) AS last FROM ai_messages WHERE conversation_id = $1', [convId])
      let note = ''
      try { await publicReply(pool, t, convId, message) } catch (e) {
        if (!(e instanceof AiError)) throw e
        note = e.status === 429 ? 'Our assistant is resting for now — please leave your phone number or email and we will get back to you.' : 'Our assistant is unavailable right now — a team member will reply here.'
        await addMessage(pool, convId, 'system', note)
      }
      const { rows: msgs } = await pool.query(`SELECT id, role, content, author FROM ai_messages WHERE conversation_id = $1 AND id > $2 ORDER BY id`, [convId, last])
      const { rows: [conv] } = await pool.query('SELECT status FROM ai_conversations WHERE id = $1', [convId])
      if (conv.status === 'Human' && !msgs.some(m => m.role !== 'user')) msgs.push({ id: Number(last) + 1e9, role: 'system', content: 'A team member will reply here shortly.', author: '' })
      res.json({ conversationId: convId, status: conv.status, messages: msgs.map(m => ({ ...m, id: Number(m.id) })) })
    } catch (e) {
      console.error('[ai] widget chat', (e as Error).message)
      res.status(500).json({ error: 'Sorry, something went wrong. Please try again.' })
    }
  })
})

router.get('/:key/messages', async (req, res) => {
  const org = await resolve(String(req.params.key), 'widget')
  if (!org) { res.status(404).json({ error: 'Unknown chat' }); return }
  const pool = poolForTenant(org.tenantId)
  const s = await loadSettings(pool, org.tenantId)
  if (!allowOrigin(req, res, s.allowedDomains)) { res.status(403).end(); return }
  if (!visitorOk(req.query.visitorId) || limited(`poll:${ip(req)}`, 40, 60_000)) { res.json({ messages: [] }); return }
  const { rows: [conv] } = await pool.query(`SELECT id, status FROM ai_conversations WHERE id = $1 AND tenant_id = $2 AND channel = 'website' AND visitor_key = $3`, [Number(req.query.conversationId) || 0, org.tenantId, String(req.query.visitorId)])
  if (!conv) { res.json({ messages: [] }); return }
  const { rows } = await pool.query(`SELECT id, role, content, author FROM ai_messages WHERE conversation_id = $1 AND id > $2 ORDER BY id LIMIT 100`, [conv.id, Number(req.query.after) || 0])
  res.json({ status: conv.status, messages: rows.map(m => ({ ...m, id: Number(m.id) })) })
})

export default router
