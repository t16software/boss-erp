/**
 * Self-test of the AI Chatbot without spending Claude tokens: Claude is replaced by a scripted
 * stand-in (fetch to api.anthropic.com is intercepted), everything else is real.
 *   npx tsx scripts/ai-selftest.ts <tenantId>
 * Checks: every assistant data tool runs against the database, knowledge chunking + search,
 * the public bot's tool loop (lead capture, tour enquiry, hand-off), usage metering, SSRF guard.
 * Test records are tagged "AITEST" and removed at the end (CRM lead / tour enquiry stay, tagged).
 */
import { poolForTenant, runWithTenant } from '../server/db.js'
import { DEFS } from '../server/lib/ai/assistant.js'
import { indexKnowledge, searchKnowledge, fetchPage, chunkText } from '../server/lib/ai/knowledge.js'
import { publicReply, usage } from '../server/lib/ai/bot.js'

const tenantId = Number(process.argv[2])
if (!tenantId) { console.error('usage: tsx scripts/ai-selftest.ts <tenantId>'); process.exit(1) }
const pool = poolForTenant(tenantId)
const ok = (label: string, cond: boolean, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ` — ${extra}` : ''}`); if (!cond) process.exitCode = 1 }

// ── Scripted Claude ───────────────────────────────────────────────────────────
type Turn = { content: unknown[]; stop_reason: string }
let script: Turn[] = []
const seen: { tools: string[]; system: string; lastUser: unknown }[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url).startsWith('https://api.anthropic.com/')) {
    const body = JSON.parse(String(init?.body))
    seen.push({ tools: (body.tools ?? []).map((t: { name: string }) => t.name), system: body.system?.[0]?.text ?? '', lastUser: body.messages.at(-1)?.content })
    const turn = script.shift() ?? { content: [{ type: 'text', text: '(no script)' }], stop_reason: 'end_turn' }
    return new Response(JSON.stringify({ ...turn, usage: { input_tokens: 100, output_tokens: 20 } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return realFetch(url, init)
}) as typeof fetch
process.env.ANTHROPIC_API_KEY ||= 'test-key'
const use = (id: string, name: string, input: unknown): Turn => ({ content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use' })
const say = (text: string): Turn => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' })

await runWithTenant(tenantId, async () => {
  await pool.query(`INSERT INTO feature_flags (tenant_id, key, enabled) VALUES ($1,'chatbot',TRUE) ON CONFLICT (tenant_id, key) DO UPDATE SET enabled = TRUE`, [tenantId])

  // 1. Every assistant tool runs
  for (const d of DEFS) {
    try {
      const r = await d.run(pool, tenantId, { from: '2026-01-01', to: '2026-12-31', query: 'a', limit: 5 }, 'Asia/Kolkata')
      ok(`assistant tool ${d.tool.name}`, r !== undefined, JSON.stringify(r).slice(0, 110))
    } catch (e) { ok(`assistant tool ${d.tool.name}`, false, (e as Error).message) }
  }

  // 2. Knowledge chunking + search
  ok('chunking splits long text with overlap', chunkText('Lorem ipsum dolor sit amet. '.repeat(200)).length >= 4)
  const { rows: [k] } = await pool.query(`INSERT INTO ai_knowledge (tenant_id, kind, title, content) VALUES ($1,'file','AITEST Shipping policy',$2) RETURNING id`,
    [tenantId, 'We ship across India within 3-5 working days. Free delivery on orders above ₹999. Returns accepted within 7 days of delivery if unused.'])
  await indexKnowledge(pool, tenantId, k.id, 'AITEST Shipping policy', 'We ship across India within 3-5 working days. Free delivery on orders above ₹999. Returns accepted within 7 days of delivery if unused.')
  const hits = await searchKnowledge(pool, tenantId, 'how many days for delivery and returns?')
  ok('knowledge search finds the policy', hits.some(h => h.title.includes('AITEST')), `${hits.length} hit(s)`)
  await pool.query(`INSERT INTO ai_knowledge (tenant_id, kind, title, content) VALUES ($1,'faq','AITEST What are your hours?','Mon–Sat, 9:30 am to 7 pm.')`, [tenantId])

  // 3. Public bot: tool loop with lead capture, tour enquiry and hand-off
  const { rows: [conv] } = await pool.query(`INSERT INTO ai_conversations (tenant_id, channel, visitor_key) VALUES ($1,'website','AITEST-visitor-1') RETURNING id`, [tenantId])
  const { rows: [pkg] } = await pool.query(`SELECT id FROM travel_packages WHERE tenant_id = $1 AND active LIMIT 1`, [tenantId])
  script = [use('t1', 'search_knowledge', { query: 'delivery days' }), say('We deliver in 3–5 working days.')]
  let reply = await publicReply(pool, tenantId, conv.id, 'How long does delivery take?')
  ok('bot answers using search_knowledge', reply === 'We deliver in 3–5 working days.' && JSON.stringify(seen.at(-1)?.lastUser).includes('3-5 working days'), reply ?? '')
  ok('FAQs are in the system prompt', seen.at(-1)!.system.includes('What are your hours?'))
  ok('tools offered', ['search_knowledge', 'save_contact', 'request_human'].every(t => seen.at(-1)!.tools.includes(t)), seen.at(-1)!.tools.join(','))

  const travelDate = new Date(Date.now() + 20 * 86400_000).toISOString().slice(0, 10)
  script = pkg
    ? [use('t2', 'tour_enquiry', { packageId: pkg.id, travelDate, adults: 2, name: 'AITEST Meena', phone: '+91 90000 55511', email: 'aitest.meena@example.com' }), say('Your enquiry is noted.')]
    : [use('t2', 'save_contact', { name: 'AITEST Meena', phone: '+91 90000 55511', interest: 'Tour' }), say('Saved.')]
  reply = await publicReply(pool, tenantId, conv.id, 'Book the Ooty trip for 2 adults')
  const { rows: [c2] } = await pool.query('SELECT * FROM ai_conversations WHERE id = $1', [conv.id])
  ok('lead captured and linked to the chat', !!c2.lead_id && c2.name === 'AITEST Meena', `lead ${c2.lead_id}`)
  if (pkg) {
    const { rows: [tb] } = await pool.query(`SELECT booking_no, status, total FROM travel_package_bookings WHERE tenant_id = $1 AND customer_name = 'AITEST Meena' ORDER BY id DESC LIMIT 1`, [tenantId])
    ok('tour enquiry created', tb?.status === 'Enquiry', `${tb?.booking_no} ₹${tb?.total}`)
  }

  script = [use('t3', 'tour_enquiry', { packageId: 999999, travelDate: '2020-01-01', adults: 1, name: 'x', phone: '1' }), say('Sorry, I could not find that package.')]
  reply = await publicReply(pool, tenantId, conv.id, 'Book package 999999')
  ok('tool errors go back to Claude, not the visitor', reply === 'Sorry, I could not find that package.')

  script = [use('t4', 'request_human', { reason: 'wants a discount' }), say('A team member will reply here.')]
  await publicReply(pool, tenantId, conv.id, 'I want to talk to a person')
  reply = await publicReply(pool, tenantId, conv.id, 'hello?')
  const { rows: [c3] } = await pool.query('SELECT status FROM ai_conversations WHERE id = $1', [conv.id])
  ok('after hand-off the bot stays quiet', c3.status === 'Human' && reply === null)
  const { rows: [n] } = await pool.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE tenant_id = $1 AND subject LIKE 'Chat needs a person%' AND sent_at > NOW() - INTERVAL '1 minute'`, [tenantId])
  ok('staff notified', n.n >= 1)

  const u = await usage(pool, tenantId)
  ok('usage metered', u.messages >= 4 && u.tokensIn > 0, `${u.messages} messages this month`)

  // 4. SSRF guard
  for (const bad of ['http://127.0.0.1:5000/health', 'http://localhost/', 'http://169.254.169.254/latest/meta-data/', 'file:///etc/passwd', 'http://10.0.0.5/']) {
    try { await fetchPage(bad); ok(`blocks ${bad}`, false) } catch (e) { ok(`blocks ${bad}`, /public|http\(s\)|standard web ports|find/i.test((e as Error).message), (e as Error).message) }
  }

  // Clean up the chatbot test records
  await pool.query(`DELETE FROM ai_conversations WHERE tenant_id = $1 AND visitor_key LIKE 'AITEST%'`, [tenantId])
  await pool.query(`DELETE FROM ai_knowledge WHERE tenant_id = $1 AND title LIKE 'AITEST%'`, [tenantId])
})
process.exit(process.exitCode ?? 0)
