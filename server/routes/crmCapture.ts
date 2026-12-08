/**
 * CRM lead capture
 *
 * Signed-in (mounted inside /api/crm, so CRM must be installed):
 *   GET    /channels               capture channels (secrets never returned, only "is set")
 *   POST   /channels               add a channel { name, kind, assignTo, autoTask, defaultCampaign?, campaignNames?, pageAccessToken?, appSecret? }
 *   PUT    /channels/:id           rename / pause / owner / auto task / replace a secret
 *   POST   /channels/:id/rotate    new secret URL (the old one stops working)
 *   POST   /channels/:id/check     Meta: confirm the Page access token works
 *   DELETE /channels/:id
 *   GET    /capture-log            last submissions and what happened to them
 *   POST   /leads/import           CSV rows → leads { source, campaign, rows: [{ name, email, … }] }
 *
 * Public (no sign-in) — /api/public/leads/:tenantId/:token
 *   GET    Meta webhook verification (hub.challenge)
 *   POST   Meta Lead Ads webhook · Google Ads lead form webhook · any JSON / form post
 *          (website form, Zapier, Make, LinkedIn / TikTok via an automation tool)
 */
import crypto from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import cors from 'cors'
import pool, { masterPool, runWithTenant } from '../db.js'
import { requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { encryptSecret, decryptSecret } from '../lib/secrets.js'
import { type ChannelKind, type ChannelRow, type LeadInput, KIND_SOURCE, normalizeLead, ingestLead, logEvent } from '../lib/leadCapture.js'

const KINDS: ChannelKind[] = ['meta', 'google', 'linkedin', 'tiktok', 'website', 'webhook']
const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')
const SECRET_KEYS = ['pageAccessToken', 'appSecret'] as const
const newToken = (bytes = 24) => crypto.randomBytes(bytes).toString('hex')
const text = (v: unknown, label: string, max: number, required = false) => {
  const s = String(v ?? '').trim()
  if (required && !s) throw new RuleError(`${label} is required.`)
  if (s.length > max) throw new RuleError(`${label} is too long (${max} characters max).`)
  return s
}

/** Google Ads sends only campaign IDs — a channel can keep "ID → name" so leads show real names */
type CampaignNames = Record<string, string>
const campaignNames = (cfg: Record<string, string>): CampaignNames => { try { return JSON.parse(cfg.campaignNames || '{}') as CampaignNames } catch { return {} } }
function cleanCampaignNames(raw: unknown): CampaignNames {
  const list = Array.isArray(raw) ? raw as { id?: unknown; name?: unknown }[] : Object.entries((raw ?? {}) as Record<string, unknown>).map(([id, name]) => ({ id, name }))
  if (list.length > 200) throw new RuleError('Up to 200 campaign names per channel.')
  const out: CampaignNames = {}
  for (const r of list) {
    const id = String(r.id ?? '').trim(), name = String(r.name ?? '').trim()
    if (!id && !name) continue
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw new RuleError(`"${id || '(blank)'}" is not a valid campaign ID — use the number from Google Ads.`)
    if (!name) throw new RuleError(`Give campaign ${id} a name.`)
    if (name.length > 160) throw new RuleError('Campaign names can be up to 160 characters.')
    out[id] = name
  }
  return out
}
/** Campaign for a lead: what the platform sent, else the channel's default campaign */
const campaignFor = (ch: ChannelRow, sent: string) => sent || ch.config.defaultCampaign || ''
/** Google campaign label: the saved name, else "Campaign <id>" */
const googleCampaign = (ch: ChannelRow, id: unknown) => {
  const k = String(id ?? '').trim()
  return k ? (campaignNames(ch.config)[k] ?? `Campaign ${k}`) : ''
}

function publicBase(req: Request) {
  return (process.env.PUBLIC_API_URL ?? '').replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`
}
/** What the screen may see of a channel: the URL and paste-in values, never stored secrets */
function view(req: Request, row: ChannelRow & Record<string, unknown>) {
  const c = row.config ?? {}
  const { config: _cfg, token: _tok, ...rest } = row
  void _cfg; void _tok
  return {
    ...toCamel(rest),
    endpoint: `${publicBase(req)}/api/public/leads/${row.tenant_id}/${row.token}`,
    verifyToken: c.verifyToken ?? '',
    googleKey: c.googleKey ?? '',
    defaultCampaign: c.defaultCampaign ?? '',
    campaignNames: campaignNames(c),
    hasPageToken: !!c.pageAccessToken,
    hasAppSecret: !!c.appSecret,
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// Signed-in routes
// ═════════════════════════════════════════════════════════════════════════════
export const captureRouter = Router()

captureRouter.get('/channels', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM crm_lead_channels WHERE tenant_id = $1 ORDER BY created_at', [req.user!.tenantId])
  res.json(rows.map(r => view(req, r)))
})

captureRouter.post('/channels', WRITERS, async (req, res) => {
  const b = req.body ?? {}
  const kind = String(b.kind) as ChannelKind
  if (!KINDS.includes(kind)) throw new RuleError('Choose where the leads come from.')
  const config: Record<string, string> = {}
  if (kind === 'meta') config.verifyToken = newToken(12)
  if (kind === 'google') config.googleKey = newToken(12)
  for (const k of SECRET_KEYS) { const v = text(b[k], k === 'appSecret' ? 'App secret' : 'Page access token', 600); if (v) config[k] = encryptSecret(v) }
  const dc = text(b.defaultCampaign, 'Default campaign', 160)
  if (dc) config.defaultCampaign = dc
  if (kind === 'google' && b.campaignNames) config.campaignNames = JSON.stringify(cleanCampaignNames(b.campaignNames))
  const { rows: [row] } = await pool.query(
    `INSERT INTO crm_lead_channels (tenant_id, name, kind, token, assign_to, auto_task, config)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [req.user!.tenantId, text(b.name, 'Channel name', 120, true), kind, newToken(), text(b.assignTo, 'Assign to', 120), b.autoTask !== false, JSON.stringify(config)])
  res.status(201).json(view(req, row))
})

captureRouter.put('/channels/:id', WRITERS, async (req, res) => {
  const b = req.body ?? {}
  const { rows: [cur] } = await pool.query('SELECT * FROM crm_lead_channels WHERE id = $1 AND tenant_id = $2', [req.params.id, req.user!.tenantId])
  if (!cur) { res.status(404).json({ error: 'Channel not found' }); return }
  const config = { ...cur.config }
  for (const k of SECRET_KEYS) {
    if (b[`clear_${k}`] === true) delete config[k]
    const v = text(b[k], k === 'appSecret' ? 'App secret' : 'Page access token', 600)
    if (v) config[k] = encryptSecret(v)   // blank keeps the saved secret
  }
  if ('defaultCampaign' in b) {
    const dc = text(b.defaultCampaign, 'Default campaign', 160)
    if (dc) config.defaultCampaign = dc; else delete config.defaultCampaign
  }
  let renamed: CampaignNames = {}
  if (cur.kind === 'google' && 'campaignNames' in b) {
    const before = campaignNames(cur.config)
    const next = cleanCampaignNames(b.campaignNames)
    config.campaignNames = JSON.stringify(next)
    renamed = Object.fromEntries(Object.entries(next).filter(([id, name]) => before[id] !== name))
  }
  const { rows: [row] } = await pool.query(
    `UPDATE crm_lead_channels SET name = $3, active = $4, assign_to = $5, auto_task = $6, config = $7, updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    [cur.id, req.user!.tenantId,
     'name' in b ? text(b.name, 'Channel name', 120, true) : cur.name,
     'active' in b ? b.active === true : cur.active,
     'assignTo' in b ? text(b.assignTo, 'Assign to', 120) : cur.assign_to,
     'autoTask' in b ? b.autoTask === true : cur.auto_task,
     JSON.stringify(config)])
  // Leads this channel already captured under "Campaign <id>" (or an older name) take the new name
  for (const [id, name] of Object.entries(renamed)) {
    const old = campaignNames(cur.config)[id]
    await pool.query(
      `UPDATE crm_leads SET campaign = $4, updated_at = NOW() WHERE tenant_id = $1 AND channel_id = $2 AND campaign = ANY($3::text[])`,
      [req.user!.tenantId, cur.id, [`Campaign ${id}`, ...(old ? [old] : [])], name])
  }
  res.json(view(req, row))
})

captureRouter.post('/channels/:id/rotate', WRITERS, async (req, res) => {
  const { rows: [row] } = await pool.query(
    'UPDATE crm_lead_channels SET token = $3, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING *', [req.params.id, req.user!.tenantId, newToken()])
  if (!row) { res.status(404).json({ error: 'Channel not found' }); return }
  res.json(view(req, row))
})

captureRouter.delete('/channels/:id', WRITERS, async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM crm_lead_channels WHERE id = $1 AND tenant_id = $2', [req.params.id, req.user!.tenantId])
  if (!rowCount) { res.status(404).json({ error: 'Channel not found' }); return }
  res.status(204).end()
})

/** Meta: confirm the saved Page access token reaches the Graph API */
captureRouter.post('/channels/:id/check', WRITERS, async (req, res) => {
  const { rows: [ch] } = await pool.query('SELECT * FROM crm_lead_channels WHERE id = $1 AND tenant_id = $2', [req.params.id, req.user!.tenantId])
  if (!ch) { res.status(404).json({ error: 'Channel not found' }); return }
  if (ch.kind !== 'meta') { res.json({ ok: true, message: 'Nothing to check for this channel — send a test lead instead.' }); return }
  const token = decryptSecret(ch.config.pageAccessToken ?? '')
  if (!token) throw new RuleError('Add the Page access token first.')
  try {
    const r = await fetch(`https://graph.facebook.com/v19.0/me?fields=id,name&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(8000) })
    const j = await r.json() as { name?: string; id?: string; error?: { message?: string } }
    if (!r.ok || !j.id) throw new RuleError(`Facebook refused the token: ${j.error?.message ?? r.status}`)
    res.json({ ok: true, message: `Connected to the Page "${j.name}" (${j.id}).` })
  } catch (e) {
    if (e instanceof RuleError) throw e
    throw new RuleError('Could not reach Facebook from the server. Check the server has internet access.')
  }
})

captureRouter.get('/capture-log', async (req, res) => {
  const params: unknown[] = [req.user!.tenantId]
  let where = 'e.tenant_id = $1'
  if (req.query.channelId) { params.push(Number(req.query.channelId)); where += ` AND e.channel_id = $${params.length}` }
  if (req.query.status) { params.push(String(req.query.status)); where += ` AND e.status = $${params.length}` }
  const { rows } = await pool.query(
    `SELECT e.id, e.channel_id, e.source, e.status, e.message, e.lead_id, e.payload, e.received_at,
            c.name AS channel_name, c.kind AS channel_kind, l.name AS lead_name
       FROM crm_lead_events e
       LEFT JOIN crm_lead_channels c ON c.id = e.channel_id
       LEFT JOIN crm_leads l ON l.id = e.lead_id
      WHERE ${where} ORDER BY e.received_at DESC LIMIT 300`, params)
  res.json(rows.map(toCamel))
})

/** CSV import (Ads Manager / LinkedIn / trade-show exports) — rows are already mapped on screen */
captureRouter.post('/leads/import', WRITERS, async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body ?? {}
  const rows = Array.isArray(b.rows) ? b.rows as Record<string, unknown>[] : []
  if (!rows.length) throw new RuleError('There are no rows to import.')
  if (rows.length > 2000) throw new RuleError('Import up to 2,000 leads at a time.')
  const source = text(b.source, 'Source', 40) || 'Import'
  const campaign = text(b.campaign, 'Campaign', 160)
  const assignTo = text(b.assignTo, 'Assign to', 120)
  let created = 0, duplicates = 0
  const problems: string[] = []
  for (const [i, r] of rows.entries()) {
    const lead = normalizeLead(r, { source, campaign })
    const out = await ingestLead(tenantId, null, lead, { log: false })
    if (out.status === 'created') {
      created++
      if (assignTo && out.leadId) await pool.query('UPDATE crm_leads SET assigned_to = $2 WHERE id = $1', [out.leadId, assignTo])
    } else if (out.status === 'duplicate') duplicates++
    else if (problems.length < 25) problems.push(`Row ${i + 2}: ${out.message}`)
  }
  const skipped = rows.length - created - duplicates
  await logEvent(pool, tenantId, null, source, created ? 'created' : 'rejected',
    `CSV import: ${created} new, ${duplicates} already known, ${skipped} skipped`, null, { rows: rows.length, campaign })
  res.json({ created, duplicates, skipped, problems })
})

// ═════════════════════════════════════════════════════════════════════════════
// Public webhook
// ═════════════════════════════════════════════════════════════════════════════
export const publicLeadsRouter = Router()
publicLeadsRouter.use(cors({ origin: true, credentials: false }))   // website forms post from the company's own domain

/** Small in-memory limiter: 30 submissions a minute per channel + address */
const hits = new Map<string, { n: number; at: number }>()
function limited(req: Request) {
  const k = `${req.params.token}:${req.ip}`
  const now = Date.now()
  const h = hits.get(k)
  if (!h || now - h.at > 60_000) { hits.set(k, { n: 1, at: now }); if (hits.size > 5000) hits.clear(); return false }
  h.n++
  return h.n > 30
}

/** Find the organisation and channel for a public URL; runs `fn` against that organisation's data */
async function withChannel(req: Request, res: Response, fn: (ch: ChannelRow) => Promise<void>) {
  const tenantId = Number(req.params.tenantId)
  const token = String(req.params.token ?? '')
  if (!Number.isInteger(tenantId) || tenantId <= 0 || !/^[a-f0-9]{32,64}$/.test(token)) { res.status(404).json({ error: 'Not found' }); return }
  const { rows: [t] } = await masterPool.query('SELECT status FROM tenants WHERE id = $1', [tenantId])
  if (!t || t.status !== 'Active') { res.status(404).json({ error: 'Not found' }); return }
  await runWithTenant(tenantId, async () => {
    const { rows: [ch] } = await pool.query('SELECT * FROM crm_lead_channels WHERE tenant_id = $1 AND token = $2', [tenantId, token])
    if (!ch) { res.status(404).json({ error: 'Not found' }); return }
    const { rows: [flag] } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'crm'`, [tenantId])
    if (!flag?.enabled) { res.status(403).json({ error: 'Lead capture is not available.' }); return }
    await fn(ch as ChannelRow)
  })
}

/** Meta webhook subscription check */
publicLeadsRouter.get('/:tenantId/:token', async (req, res) => {
  await withChannel(req, res, async ch => {
    const mode = req.query['hub.mode'], verify = req.query['hub.verify_token'], challenge = req.query['hub.challenge']
    if (ch.kind === 'meta' && mode === 'subscribe') {
      if (verify && verify === ch.config.verifyToken) { res.type('text/plain').send(String(challenge ?? '')); return }
      res.status(403).send('Verify token does not match')
      return
    }
    res.json({ ok: true, channel: ch.name, active: ch.active })
  })
})

type RawReq = Request & { rawBody?: Buffer }

publicLeadsRouter.post('/:tenantId/:token', async (req: RawReq, res) => {
  if (limited(req)) { res.status(429).json({ error: 'Too many submissions — please try again in a minute.' }); return }
  await withChannel(req, res, async ch => {
    const tenantId = ch.tenant_id
    const body = (req.body ?? {}) as Record<string, unknown>
    const reject = async (status: number, message: string) => {
      await logEvent(pool, tenantId, ch.id, KIND_SOURCE[ch.kind], 'rejected', message, null, {})
      res.status(status).json({ error: message })
    }
    if (!ch.active) { await reject(403, 'This lead channel is paused.'); return }

    // ── Facebook / Instagram Lead Ads ──
    if (ch.kind === 'meta') {
      const secret = decryptSecret(ch.config.appSecret ?? '')
      if (secret) {
        const sig = String(req.get('x-hub-signature-256') ?? '')
        const want = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody ?? Buffer.from('')).digest('hex')
        if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) { await reject(401, 'Signature check failed (App secret does not match).'); return }
      }
      const changes = ((body.entry as { changes?: { field?: string; value?: Record<string, unknown> }[] }[] | undefined) ?? [])
        .flatMap(e => e.changes ?? []).filter(c => c.field === 'leadgen' && c.value)
      // Meta retries anything that is not a 200, so answer first and work through the leads after
      res.json({ ok: true, received: changes.length })
      const pageToken = decryptSecret(ch.config.pageAccessToken ?? '')
      for (const c of changes) {
        const v = c.value!
        try {
          let fieldData = v.field_data as { name: string; values: string[] }[] | undefined
          let info: Record<string, unknown> = v
          if (!fieldData) {
            if (!pageToken) { await logEvent(pool, tenantId, ch.id, 'Facebook Ads', 'error', `Lead ${v.leadgen_id} arrived but no Page access token is saved, so its details could not be fetched.`, null, { leadgen_id: v.leadgen_id }); continue }
            const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(String(v.leadgen_id))}?fields=field_data,created_time,campaign_name,adset_name,ad_name,form_id,platform&access_token=${encodeURIComponent(pageToken)}`, { signal: AbortSignal.timeout(10000) })
            info = await r.json() as Record<string, unknown>
            if (!r.ok) { await logEvent(pool, tenantId, ch.id, 'Facebook Ads', 'error', `Facebook: ${(info.error as { message?: string })?.message ?? r.status}`, null, { leadgen_id: v.leadgen_id }); continue }
            fieldData = info.field_data as typeof fieldData
          }
          const fields: Record<string, unknown> = {}
          for (const f of fieldData ?? []) fields[f.name] = (f.values ?? []).join(', ')
          const lead = normalizeLead(fields, {
            source: String(info.platform ?? '').toLowerCase() === 'ig' ? 'Instagram Ads' : 'Facebook Ads',
            campaign: campaignFor(ch, String(info.campaign_name ?? '')), adName: String(info.ad_name ?? info.adset_name ?? ''),
            externalId: String(v.leadgen_id ?? info.id ?? ''),
          })
          await ingestLead(tenantId, ch, lead, { payload: { leadgen_id: v.leadgen_id, form_id: v.form_id ?? info.form_id, fields } })
        } catch (e) {
          await logEvent(pool, tenantId, ch.id, 'Facebook Ads', 'error', e instanceof Error ? e.message : 'Could not read this lead', null, { leadgen_id: v.leadgen_id }).catch(() => {})
        }
      }
      return
    }

    // ── Google Ads lead form extension ──
    if (ch.kind === 'google') {
      if (!body.google_key || body.google_key !== ch.config.googleKey) { await reject(403, 'Google key does not match.'); return }
      const fields: Record<string, unknown> = {}
      for (const c of (body.user_column_data as { column_id?: string; column_name?: string; string_value?: string }[] | undefined) ?? []) {
        const id = String(c.column_id ?? '')
        const k = ({ FULL_NAME: 'name', FIRST_NAME: 'first_name', LAST_NAME: 'last_name', EMAIL: 'email', WORK_EMAIL: 'email', PHONE_NUMBER: 'phone', WORK_PHONE: 'phone', COMPANY_NAME: 'company' } as Record<string, string>)[id] ?? (c.column_name || id)
        fields[k] = c.string_value ?? ''
      }
      const lead = normalizeLead(fields, { source: 'Google Ads', campaign: campaignFor(ch, googleCampaign(ch, body.campaign_id)), adName: body.adgroup_id ? `Ad group ${body.adgroup_id}` : '', externalId: String(body.lead_id ?? '') })
      if (body.is_test) {
        await logEvent(pool, tenantId, ch.id, 'Google Ads', 'test', `Test lead from Google Ads received (${lead.name || 'no name'}) — not added to leads.`, null, { fields })
        res.json({ ok: true, test: true }); return
      }
      const out = await ingestLead(tenantId, ch, lead, { payload: { lead_id: body.lead_id, form_id: body.form_id, fields } })
      res.status(out.status === 'rejected' ? 422 : 200).json({ ok: out.status !== 'rejected', status: out.status }); return
    }

    // ── Website form · Zapier / Make · LinkedIn / TikTok via automation · any webhook ──
    const list = Array.isArray(req.body) ? req.body as Record<string, unknown>[] : [body]
    if (list.length > 50) { await reject(413, 'Send up to 50 leads per request.'); return }
    const results = []
    for (const item of list) {
      if (item._hp) { results.push({ status: 'rejected' }); await logEvent(pool, tenantId, ch.id, KIND_SOURCE[ch.kind], 'rejected', 'Spam blocked (hidden field was filled in).', null, {}); continue }
      const source = ch.kind === 'webhook' && typeof item.source === 'string' && item.source.trim() ? item.source.trim() : KIND_SOURCE[ch.kind]
      const lead: LeadInput = normalizeLead(item, { source, campaign: campaignFor(ch, '') })
      if (item._test) {
        await logEvent(pool, tenantId, ch.id, source, 'test', `Test received: ${lead.name || '(no name)'} · ${lead.email || lead.phone || 'no contact'} — not added to leads.`, null, { parsed: lead })
        results.push({ status: 'test', parsed: lead }); continue
      }
      results.push(await ingestLead(tenantId, ch, lead, { payload: { fields: item } }))
    }
    // Plain HTML form posts can send the visitor back to a thank-you page on the same site
    const redirect = typeof body._redirect === 'string' ? body._redirect : ''
    if (redirect && /^https?:\/\//i.test(redirect)) {
      const from = req.get('origin') || req.get('referer') || ''
      try { if (from && new URL(from).host === new URL(redirect).host) { res.redirect(303, redirect); return } } catch { /* fall through */ }
    }
    const first = results[0] as { status: string; message?: string } | undefined
    const bad = results.every(r => r.status === 'rejected')
    res.status(bad ? 422 : 200).json({
      ok: !bad,
      message: bad ? (first?.message ?? 'Submission rejected.') : 'Thank you! We will get in touch shortly.',
      results: results.map(r => ({ status: r.status, ...('parsed' in r ? { parsed: r.parsed } : {}) })),
    })
  })
})
