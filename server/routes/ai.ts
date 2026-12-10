/**
 * AI Chatbot extension  (/api/ai)  — module key "chatbot"
 *
 *   /status          AI configured?, model, this month's usage
 *   /settings        bot name, greeting, instructions, widget, what the bot may do, WhatsApp
 *   /knowledge       FAQs, notes, web pages and documents the bot answers from
 *   /conversations   website chats: read, reply as staff, take over / hand back, close (WhatsApp: WhatsApp extension)
 *   /test            try the website bot from the settings screen
 *   /assistant       in-app assistant for ERP users (read-only data tools, by permission)
 */
import { Router, type Request, type RequestHandler } from 'express'
import pool, { masterPool } from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { aiConfigured, aiModel, AiError, type Msg } from '../lib/ai/claude.js'
import { fetchPage, indexKnowledge } from '../lib/ai/knowledge.js'
import { addMessage, addUsage, assertQuota, loadSettings, newToken, publicReply, usage } from '../lib/ai/bot.js'
import { assistantReply, userPermissions } from '../lib/ai/assistant.js'

const router = Router()
router.use(authenticate)
const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'chatbot'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'AI Chatbot is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
const ADMINS = requireRole('Super Admin', 'Admin')
/** chatbot:read / chatbot:write from the user's role (Admin / Super Admin: always) */
const can = (perm: string): RequestHandler => async (req, res, next) => {
  const p = await userPermissions(pool, req.user!.tenantId, req.user!.role)
  if (p === 'all' || p.has(perm) || (perm === 'chatbot:read' && p.has('chatbot:write'))) { next(); return }
  res.status(403).json({ error: 'You do not have access to chatbot conversations.' })
}
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)

function publicBase(req: Request) {
  const origin = (process.env.PUBLIC_API_URL ?? '').replace(/\/+$/, '').replace(/\/api$/, '')
  if (origin) return origin
  const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol).split(',')[0]
  return `${proto}://${req.headers['x-forwarded-host'] ?? req.get('host')}`
}
async function publicKey(t: number, kind: 'widget', rotate = false) {
  if (rotate) await masterPool.query('DELETE FROM ai_public_keys WHERE tenant_id = $1 AND kind = $2', [t, kind])
  const { rows } = await masterPool.query('SELECT token FROM ai_public_keys WHERE tenant_id = $1 AND kind = $2', [t, kind])
  if (rows[0]) return rows[0].token as string
  const token = newToken()
  await masterPool.query('INSERT INTO ai_public_keys (token, tenant_id, kind) VALUES ($1,$2,$3)', [token, t, kind])
  return token
}

// ── Status & settings ─────────────────────────────────────────────────────────
router.get('/status', async (req, res) => {
  res.json({ configured: aiConfigured(), model: aiModel(), usage: await usage(pool, req.user!.tenantId) })
})

async function settingsView(req: Request) {
  const t = req.user!.tenantId, s = await loadSettings(pool, t), base = publicBase(req)
  const widgetKey = await publicKey(t, 'widget')
  return { ...s, widget: { key: widgetKey, snippet: `<script src="${base}/api/public/ai/widget.js" data-key="${widgetKey}" async></script>` } }
}
router.get('/settings', async (req, res) => { res.json(await settingsView(req)) })

router.put('/settings', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as Record<string, unknown>, old = await loadSettings(pool, t)
  const colour = /^#[0-9a-f]{6}$/i.test(String(b.colour)) ? String(b.colour) : old.colour
  const bool = (k: string, d: boolean) => (b[k] === undefined ? d : !!b[k])
  await pool.query(
    `UPDATE ai_bot_settings SET bot_name=$2, greeting=$3, instructions=$4, colour=$5, website_on=$6, allowed_domains=$7, use_products=$8, show_stock=$9,
       use_travel=$10, capture_leads=$11, take_bookings=$12, handoff_email=$13, assistant_on=$14, updated_at=NOW() WHERE tenant_id=$1`,
    [t, str(b.botName, 60) || old.botName, str(b.greeting, 500) || old.greeting, b.instructions === undefined ? old.instructions : str(b.instructions, 6000), colour,
      bool('websiteOn', old.websiteOn), b.allowedDomains === undefined ? old.allowedDomains : str(b.allowedDomains, 1000), bool('useProducts', old.useProducts), bool('showStock', old.showStock),
      bool('useTravel', old.useTravel), bool('captureLeads', old.captureLeads), bool('takeBookings', old.takeBookings), b.handoffEmail === undefined ? old.handoffEmail : str(b.handoffEmail, 160),
      bool('assistantOn', old.assistantOn)])
  res.json(await settingsView(req))
})

router.post('/settings/rotate-widget-key', ADMINS, async (req, res) => {
  await publicKey(req.user!.tenantId, 'widget', true)
  res.json(await settingsView(req))
})

// ── Knowledge ─────────────────────────────────────────────────────────────────
router.get('/knowledge', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT k.*, (SELECT COUNT(*)::int FROM ai_chunks c WHERE c.knowledge_id = k.id) AS chunks FROM ai_knowledge k WHERE k.tenant_id = $1 ORDER BY k.kind, k.updated_at DESC`, [req.user!.tenantId])
  res.json(rows.map(r => ({ ...toCamel(r), content: r.kind === 'page' || r.kind === 'file' ? String(r.content).slice(0, 600) : r.content })))
})

function cleanItem(b: Record<string, unknown>) {
  const kind = ['faq', 'note', 'file'].includes(String(b.kind)) ? String(b.kind) : null
  if (!kind) throw new RuleError('Choose FAQ, note or document.')
  const title = str(b.title, 300), content = String(b.content ?? '').split(String.fromCharCode(0)).join('').trim().slice(0, 400_000) // NUL bytes can't go into Postgres text
  if (!title) throw new RuleError(kind === 'faq' ? 'Enter the question.' : 'Enter a title.')
  if (!content) throw new RuleError(kind === 'faq' ? 'Enter the answer.' : 'Enter the text.')
  return { kind, title, content, active: b.active === undefined ? true : !!b.active }
}
router.post('/knowledge', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, x = cleanItem(req.body)
  const { rows: [k] } = await pool.query(`INSERT INTO ai_knowledge (tenant_id, kind, title, content, active, chars) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [t, x.kind, x.title, x.content, x.active, x.content.length])
  await indexKnowledge(pool, t, k.id, x.title, x.content)
  res.status(201).json(toCamel(k))
})
router.put('/knowledge/:id', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: [old] } = await pool.query('SELECT * FROM ai_knowledge WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!old) { res.status(404).json({ error: 'Not found' }); return }
  const x = old.kind === 'page' ? { kind: 'page', title: str(req.body.title, 300) || old.title, content: old.content, active: req.body.active === undefined ? old.active : !!req.body.active } : cleanItem({ ...req.body, kind: old.kind })
  const { rows: [k] } = await pool.query(`UPDATE ai_knowledge SET title = $3, content = $4, active = $5, chars = $6, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *`, [id, t, x.title, x.content, x.active, x.content.length])
  await indexKnowledge(pool, t, id, x.title, x.content)
  res.json(toCamel(k))
})
router.delete('/knowledge/:id', ADMINS, async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM ai_knowledge WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), req.user!.tenantId])
  if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
  res.json({ ok: true })
})

/** Read a web page into the knowledge (new, or refresh an existing page item) */
async function readPage(t: number, url: string, id?: number) {
  const p = await fetchPage(url)
  let row
  if (id) ({ rows: [row] } = await pool.query(`UPDATE ai_knowledge SET title = $3, content = $4, url = $5, status = 'Ready', error = '', chars = $6, fetched_at = NOW(), updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *`, [id, t, p.title || p.url, p.text, p.url, p.text.length]))
  else ({ rows: [row] } = await pool.query(`INSERT INTO ai_knowledge (tenant_id, kind, title, content, url, chars, fetched_at) VALUES ($1,'page',$2,$3,$4,$5,NOW()) RETURNING *`, [t, (p.title || p.url).slice(0, 300), p.text, p.url.slice(0, 1000), p.text.length]))
  const chunks = await indexKnowledge(pool, t, row.id, row.title, p.text)
  return { ...toCamel(row), content: p.text.slice(0, 600), chunks }
}
router.post('/knowledge/page', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, url = str((req.body as { url?: unknown }).url, 1000)
  const { rowCount } = await pool.query('SELECT 1 FROM ai_knowledge WHERE tenant_id = $1 AND kind = $2 AND url = $3', [t, 'page', url])
  if (rowCount) throw new RuleError('That page is already added — use Refresh on it.')
  try { res.status(201).json(await readPage(t, url)) } catch (e) { if (e instanceof RuleError) throw e; throw new RuleError((e as Error).message) }
})
router.post('/knowledge/:id/refresh', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: [k] } = await pool.query(`SELECT url FROM ai_knowledge WHERE id = $1 AND tenant_id = $2 AND kind = 'page'`, [id, t])
  if (!k) { res.status(404).json({ error: 'Not found' }); return }
  try { res.json(await readPage(t, k.url, id)) } catch (e) {
    await pool.query(`UPDATE ai_knowledge SET status = 'Error', error = $3 WHERE id = $1 AND tenant_id = $2`, [id, t, (e as Error).message.slice(0, 500)])
    throw new RuleError((e as Error).message)
  }
})

// ── Conversations ─────────────────────────────────────────────────────────────
router.get('/conversations', can('chatbot:read'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.*, (SELECT COUNT(*)::int FROM ai_messages m WHERE m.conversation_id = c.id AND m.role <> 'system') AS messages
       FROM ai_conversations c WHERE c.tenant_id = $1 AND c.channel = 'website' AND c.visitor_key NOT LIKE 'test:%'
      ORDER BY c.last_message_at DESC LIMIT 500`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
router.get('/conversations/:id', can('chatbot:read'), async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: [c] } = await pool.query('UPDATE ai_conversations SET unread = 0 WHERE id = $1 AND tenant_id = $2 RETURNING *', [id, t])
  if (!c) { res.status(404).json({ error: 'Not found' }); return }
  const { rows } = await pool.query('SELECT id, role, content, author, created_at FROM ai_messages WHERE conversation_id = $1 ORDER BY id LIMIT 1000', [id])
  res.json({ conversation: toCamel(c), messages: rows.map(m => ({ ...toCamel(m), id: Number(m.id) })) })
})
router.post('/conversations/:id/reply', can('chatbot:write'), async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id), text = str((req.body as { text?: unknown }).text, 4000)
  if (!text) throw new RuleError('Type a reply.')
  const { rows: [c] } = await pool.query('SELECT * FROM ai_conversations WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!c) { res.status(404).json({ error: 'Not found' }); return }
  // A staff reply takes the chat over from the bot
  await pool.query(`UPDATE ai_conversations SET status = 'Human', unread = 0 WHERE id = $1`, [id])
  await addMessage(pool, id, 'staff', text, { author: req.user!.name ?? 'Team' })
  res.json({ ok: true })
})
router.post('/conversations/:id/status', can('chatbot:write'), async (req, res) => {
  const status = String((req.body as { status?: unknown }).status)
  if (!['Bot', 'Human', 'Closed'].includes(status)) throw new RuleError('Unknown status.')
  const { rows: [c] } = await pool.query('UPDATE ai_conversations SET status = $3 WHERE id = $1 AND tenant_id = $2 RETURNING id', [Number(req.params.id), req.user!.tenantId, status])
  if (!c) { res.status(404).json({ error: 'Not found' }); return }
  await addMessage(pool, c.id, 'system', status === 'Bot' ? 'Handed back to the assistant.' : status === 'Human' ? 'A team member joined the chat.' : 'Chat closed.', { author: req.user!.name })
  res.json({ ok: true })
})

// ── Try the bot (as a website visitor) ────────────────────────────────────────
router.post('/test', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as { message?: unknown; reset?: unknown }
  const key = `test:${req.user!.userId}`
  if (b.reset) { await pool.query(`DELETE FROM ai_conversations WHERE tenant_id = $1 AND visitor_key = $2`, [t, key]); res.json({ ok: true }); return }
  const message = str(b.message, 1000)
  if (!message) throw new RuleError('Type a message.')
  let { rows: [c] } = await pool.query(`SELECT id FROM ai_conversations WHERE tenant_id = $1 AND visitor_key = $2 AND status = 'Bot' ORDER BY id DESC LIMIT 1`, [t, key])
  if (!c) ({ rows: [c] } = await pool.query(`INSERT INTO ai_conversations (tenant_id, channel, visitor_key, name) VALUES ($1,'website',$2,'Test (you)') RETURNING id`, [t, key]))
  try {
    const reply = await publicReply(pool, t, c.id, message)
    res.json({ reply: reply ?? '(handed to a person — the bot stops replying in this chat)' })
  } catch (e) { if (e instanceof AiError) throw new RuleError(e.message); throw e }
})

// ── In-app assistant ──────────────────────────────────────────────────────────
router.post('/assistant', async (req, res) => {
  const t = req.user!.tenantId, s = await loadSettings(pool, t)
  if (!s.assistantOn) throw new RuleError('The in-app assistant is switched off (AI Chatbot → Settings).')
  const raw = Array.isArray((req.body as { messages?: unknown }).messages) ? (req.body as { messages: { role?: unknown; content?: unknown }[] }).messages : []
  const messages: Msg[] = raw.slice(-20).map((m): Msg => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: str(m.content, 4000) })).filter(m => m.content)
  while (messages.length && messages[0].role !== 'user') messages.shift()
  if (!messages.length || messages[messages.length - 1].role !== 'user') throw new RuleError('Ask a question.')
  try {
    await assertQuota(pool, t)
    const r = await assistantReply(pool, t, { name: req.user!.name ?? 'there', role: req.user!.role }, messages)
    await addUsage(pool, t, r.tokensIn, r.tokensOut)
    res.json({ reply: r.text, tools: r.toolCalls.map(c => c.name) })
  } catch (e) { if (e instanceof AiError) throw new RuleError(e.message); throw e }
})

export default router
