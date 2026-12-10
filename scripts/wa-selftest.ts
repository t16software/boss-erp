/**
 * Self-test of the WhatsApp Business extension without a real Meta account: calls to
 * graph.facebook.com are answered by a stand-in that records what would have been sent.
 *   npx tsx scripts/wa-selftest.ts <tenantId>
 * Covers: number formatting, incoming messages (+ customer link, STOP / START), delivery
 * receipts, template approval webhook, the 24-hour rule, documents, automatic notifications
 * (no back-sending, then on status change), overdue reminders, campaigns, the bot hook.
 * Leaves the tenant's WhatsApp settings as they were; every contact / message / template the test
 * creates is removed. Holds the tenant's WhatsApp job lock, so the running server's background job
 * can't act on the test settings meanwhile. Reminders may go (to the stand-in) to any overdue invoice.
 */
import { poolForTenant, runWithTenant } from '../server/db.js'
import { toWaId } from '../server/lib/whatsapp/cloud.js'
import { approvedTemplate, contactFor, handleWebhook, loadWa, runCampaigns, runNotifications, sealSecrets, sendDocumentPdf, sendToContact } from '../server/lib/whatsapp/service.js'

const tenantId = Number(process.argv[2])
if (!tenantId) { console.error('usage: tsx scripts/wa-selftest.ts <tenantId>'); process.exit(1) }
const pool = poolForTenant(tenantId)
const ok = (label: string, cond: boolean, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ` — ${extra}` : ''}`); if (!cond) process.exitCode = 1 }

// ── Stand-in for the Graph API ────────────────────────────────────────────────
const sent: { to: string; type: string; template?: string; vars?: string[]; text?: string }[] = []
let n = 0
const realFetch = globalThis.fetch
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url)
  if (!u.startsWith('https://graph.facebook.com/')) return realFetch(url, init)
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
  if (u.endsWith('/messages')) {
    const b = JSON.parse(String(init?.body))
    sent.push({ to: b.to, type: b.type, template: b.template?.name, vars: b.template?.components?.find((c: { type: string }) => c.type === 'body')?.parameters?.map((p: { text: string }) => p.text), text: b.text?.body })
    return json({ messages: [{ id: `wamid.TEST${++n}` }] })
  }
  if (u.endsWith('/media')) return json({ id: `media${++n}` })
  return json({})
}) as typeof fetch

const old = (await pool.query('SELECT * FROM wa_settings WHERE tenant_id = $1', [tenantId])).rows[0]
const PHONE = '+91 90000 66001'
const lock = await pool.connect()
const { rows: [lk] } = await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`wa:${tenantId}`])
if (!lk.ok) { console.error('The WhatsApp job is running for this tenant — try again in a minute.'); process.exit(1) }
const { rows: [{ maxId }] } = await pool.query('SELECT COALESCE(MAX(id), 0) AS "maxId" FROM wa_contacts WHERE tenant_id = $1', [tenantId])
await runWithTenant(tenantId, async () => {
  // Pretend-connected account
  await pool.query(`INSERT INTO wa_settings (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING`, [tenantId])
  await pool.query(`UPDATE wa_settings SET phone_number_id = '111', waba_id = '222', secrets = $2, status = 'Connected', notify = '{}', notify_since = NULL WHERE tenant_id = $1`, [tenantId, sealSecrets('test-token', 'test-secret')])
  await pool.query(`INSERT INTO customers (tenant_id, code, name, phone) VALUES ($1, 'WATEST1', 'WATEST Lakshmi', $2) ON CONFLICT DO NOTHING`, [tenantId, PHONE])
  let s = await loadWa(pool, tenantId)

  // 1. Numbers
  ok('number formats', toWaId('098400 12345') === '919840012345' && toWaId('+971 50 123 4567') === '971501234567' && toWaId('9840012345') === '919840012345' && toWaId('12') === null)

  // 2. Incoming message → contact linked to the customer; bot hook called
  const hooked: string[] = []
  const wid = toWaId(PHONE)!
  const inbound = (id: string, text: string) => ({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '111' }, contacts: [{ wa_id: wid, profile: { name: 'Lakshmi' } }], messages: [{ from: wid, id, type: 'text', text: { body: text } }] } }] }] })
  await pool.query(`UPDATE wa_settings SET bot_on = TRUE WHERE tenant_id = $1`, [tenantId]); s = await loadWa(pool, tenantId)
  await handleWebhook(pool, tenantId, s, inbound('wamid.IN1', 'Hi, what is the price of the monitor?'), async (_db, _t, _s, _c, text) => { hooked.push(text) })
  const { rows: [c1] } = await pool.query(`SELECT w.*, c.name AS cname FROM wa_contacts w LEFT JOIN customers c ON c.id = w.customer_id WHERE w.tenant_id = $1 AND w.wa_id = $2`, [tenantId, wid])
  ok('incoming message creates the contact, linked to the customer', c1?.cname === 'WATEST Lakshmi' && c1.unread === 1, `status ${c1?.status}`)
  ok('new chat goes to the AI bot first', c1.status === 'Bot' && hooked.length === 1)
  await handleWebhook(pool, tenantId, s, inbound('wamid.IN1', 'Hi, what is the price of the monitor?'), async () => { hooked.push('dup') })
  ok('duplicate delivery ignored', !hooked.includes('dup'))

  // 3. 24-hour window: text allowed now
  let c = await contactFor(pool, tenantId, wid)
  let r = await sendToContact(pool, tenantId, s, c, { text: 'It is ₹12,500 + GST.', source: 'inbox', author: 'Test' })
  ok('text inside the 24-hour window', r.ok && sent.at(-1)?.type === 'text')
  // …and refused after it closes
  await pool.query(`UPDATE wa_contacts SET last_inbound_at = NOW() - INTERVAL '2 days' WHERE id = $1`, [c.id]); c = await contactFor(pool, tenantId, wid)
  r = await sendToContact(pool, tenantId, s, c, { text: 'Hello again', source: 'inbox', author: 'Test' })
  ok('text after 24 hours needs a template', !r.ok && /template/i.test(r.error ?? ''), r.error)

  // 4. Templates: approval webhook
  await pool.query(`DELETE FROM wa_templates WHERE tenant_id = $1 AND name LIKE 'watest_%'`, [tenantId])
  const { rows: [tp] } = await pool.query(`INSERT INTO wa_templates (tenant_id, name, language, body, status, meta_id, purpose, examples) VALUES ($1,'watest_invoice','en','Hi {{1}}, invoice {{2}} for ₹{{3}} dated {{4}} from {{5}}. Due {{6}}.','PENDING','9001','invoice','[]') RETURNING id`, [tenantId])
  await handleWebhook(pool, tenantId, s, { entry: [{ changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_id: 9001, message_template_name: 'watest_invoice', message_template_language: 'en', reason: 'NONE' } }] }] })
  ok('template approval arrives by webhook', !!(await approvedTemplate(pool, tenantId, { id: tp.id })))
  await pool.query(`INSERT INTO wa_templates (tenant_id, name, language, header_type, body, status, purpose, examples) VALUES ($1,'watest_doc','en','DOCUMENT','Hi {{1}}, please find attached {{2}} from {{3}}.','APPROVED','document','[]'),
                    ($1,'watest_reminder','en','NONE','Hi {{1}}, invoice {{2}} for ₹{{3}} was due on {{4}}. — {{5}}','APPROVED','reminder','[]'), ($1,'watest_promo','en','NONE','Hi {{1}}, our {{2}} sale starts today!','APPROVED','custom','[]')`, [tenantId])

  // 5. Documents: outside the window → document template with the PDF as header
  const before = sent.length
  const d = await sendDocumentPdf(pool, tenantId, s, { to: PHONE, name: 'Lakshmi', pdf: Buffer.from('%PDF-1.4 test'), filename: 'Tax Invoice SINV-9.pdf', title: 'Tax Invoice SINV-9', message: 'Your invoice', ref: 'SINV-9', author: 'Test' })
  ok('document outside 24 h goes as the document template', d.ok && d.via === 'template' && sent.length === before + 1 && sent.at(-1)?.template === 'watest_doc', JSON.stringify(sent.at(-1)?.vars))

  // 6. Delivery receipts
  const { rows: [lastOut] } = await pool.query(`SELECT wa_message_id FROM wa_messages WHERE contact_id = $1 AND direction = 'out' AND wa_message_id IS NOT NULL ORDER BY id DESC LIMIT 1`, [c.id])
  const status = (st: string) => ({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '111' }, statuses: [{ id: lastOut.wa_message_id, status: st }] } }] }] })
  await handleWebhook(pool, tenantId, s, status('read')); await handleWebhook(pool, tenantId, s, status('delivered'))
  const { rows: [m] } = await pool.query('SELECT status FROM wa_messages WHERE wa_message_id = $1', [lastOut.wa_message_id])
  ok('read receipt kept (a late "delivered" does not go back)', m.status === 'read')

  // 7. Notifications: first pass remembers, later changes notify
  await pool.query(`UPDATE wa_settings SET notify = $2 WHERE tenant_id = $1`, [tenantId, JSON.stringify({ invoice: { on: true, templateId: tp.id }, reminder: { on: true, afterDays: 0, everyDays: 3, max: 2 } })])
  s = await loadWa(pool, tenantId)
  let b = sent.length
  await runNotifications(pool, tenantId)
  ok('switching on sends nothing for past documents', sent.length === b)
  const { rows: [cust] } = await pool.query(`SELECT id FROM customers WHERE tenant_id = $1 AND code = 'WATEST1'`, [tenantId])
  const { rows: [inv] } = await pool.query(
    `INSERT INTO sales_invoices (tenant_id, sinv_no, date, due_date, customer_id, subtotal, total_tax, grand_total, status, items) VALUES ($1,'WATEST-1',CURRENT_DATE,CURRENT_DATE - 1,$2,1000,180,1180,'Draft','[]') RETURNING id`, [tenantId, cust.id])
  await runNotifications(pool, tenantId)
  b = sent.length
  await pool.query(`UPDATE sales_invoices SET status = 'Posted' WHERE id = $1`, [inv.id])
  await runNotifications(pool, tenantId)
  const inv1 = sent.slice(b).find(x => x.template === 'watest_invoice')
  ok('invoice Draft → Posted sends the invoice template', !!inv1 && inv1.vars?.[1] === 'WATEST-1' && inv1.vars?.[2] === '1,180.00', JSON.stringify(inv1?.vars))
  const rem = sent.slice(b).find(x => x.template === 'watest_reminder')
  ok('overdue invoice gets a reminder (within 9 am – 8 pm)', !!rem || new Date().getHours() < 9 || new Date().getHours() >= 20, JSON.stringify(rem?.vars ?? 'outside hours'))
  b = sent.length
  await runNotifications(pool, tenantId)
  ok('no repeat while nothing changed', !sent.slice(b).some(x => x.template === 'watest_invoice' || x.template === 'watest_reminder'))

  // 8. STOP → opted out → no notifications / campaigns
  await handleWebhook(pool, tenantId, s, inbound('wamid.IN2', 'STOP'))
  c = await contactFor(pool, tenantId, wid)
  r = await sendToContact(pool, tenantId, s, c, { template: { row: (await approvedTemplate(pool, tenantId, { id: tp.id }))!, vars: [] }, forceTemplate: true, source: 'notification', author: 'Test' })
  ok('STOP opts out', c.opted_out && !r.ok)
  await handleWebhook(pool, tenantId, s, inbound('wamid.IN3', 'START'))
  ok('START opts back in', !(await contactFor(pool, tenantId, wid)).opted_out)

  // 9. Campaign
  const { rows: [promo] } = await pool.query(`SELECT id FROM wa_templates WHERE tenant_id = $1 AND name = 'watest_promo'`, [tenantId])
  const { rows: [camp] } = await pool.query(`INSERT INTO wa_campaigns (tenant_id, name, template_id, template_name, status, total, created_by) VALUES ($1,'WATEST Diwali',$2,'watest_promo','Sending',2,'Test') RETURNING id`, [tenantId, promo.id])
  await pool.query(`INSERT INTO wa_campaign_recipients (campaign_id, wa_id, name, vars) VALUES ($1,$2,'Lakshmi','["Lakshmi","Diwali"]'), ($1,'919000066002','Arun','["Arun","Diwali"]')`, [camp.id, wid])
  b = sent.length
  await runCampaigns(pool, tenantId)
  const { rows: [cs] } = await pool.query('SELECT status, sent FROM wa_campaigns WHERE id = $1', [camp.id])
  ok('campaign sends to every recipient and finishes', sent.length - b === 2 && cs.status === 'Sent' && cs.sent === 2, `${cs.status}, ${cs.sent} sent`)

  // Clean up test data
  await pool.query(`DELETE FROM wa_campaigns WHERE tenant_id = $1 AND name LIKE 'WATEST%'`, [tenantId])
  await pool.query(`DELETE FROM wa_contacts WHERE tenant_id = $1 AND (id > $2 OR wa_id IN ($3, '919000066002'))`, [tenantId, maxId, wid])
  await pool.query(`DELETE FROM wa_templates WHERE tenant_id = $1 AND name LIKE 'watest_%'`, [tenantId])
  await pool.query(`DELETE FROM wa_doc_state WHERE tenant_id = $1`, [tenantId])
  await pool.query(`DELETE FROM sales_invoices WHERE tenant_id = $1 AND sinv_no = 'WATEST-1'`, [tenantId])
  await pool.query(`DELETE FROM customers WHERE tenant_id = $1 AND code = 'WATEST1'`, [tenantId])
  if (old) await pool.query(`UPDATE wa_settings SET phone_number_id = $2, waba_id = $3, secrets = $4, status = $5, notify = $6, notify_since = $7, bot_on = $8 WHERE tenant_id = $1`,
    [tenantId, old.phone_number_id, old.waba_id, old.secrets, old.status, old.notify, old.notify_since, old.bot_on])
  else await pool.query('DELETE FROM wa_settings WHERE tenant_id = $1', [tenantId])
})
await lock.query('SELECT pg_advisory_unlock(hashtext($1))', [`wa:${tenantId}`]); lock.release()
process.exit(process.exitCode ?? 0)
