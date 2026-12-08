/**
 * Lead capture — turns a submission from any channel (ad platform webhook, website form,
 * Zapier / Make, CSV import) into a CRM lead.
 *
 *   normalizeLead()  maps the many field names platforms use (full_name, first_name + last_name,
 *                    phone_number, company_name, utm_campaign, …) onto one shape
 *   ingestLead()     de-duplicates (same email, phone or platform lead id), creates the lead,
 *                    assigns the channel's owner, adds a follow-up task and writes the capture log
 *
 * Runs on the caller's tenant pool (authenticate or runWithTenant must already be in place).
 */
import type pg from 'pg'
import pool from '../db.js'

export type ChannelKind = 'meta' | 'google' | 'linkedin' | 'tiktok' | 'website' | 'webhook'
export type ChannelRow = {
  id: number; tenant_id: number; name: string; kind: ChannelKind; token: string; active: boolean
  assign_to: string; auto_task: boolean; config: Record<string, string>
}
export type LeadInput = {
  name: string; email: string; phone: string; company: string; message: string
  campaign: string; adName: string; source: string; externalId: string
  utm: Record<string, string>; extra: Record<string, string>
}

/** Source label a lead gets from each kind of channel (Meta may say Instagram per lead) */
export const KIND_SOURCE: Record<ChannelKind, string> = {
  meta: 'Facebook Ads', google: 'Google Ads', linkedin: 'LinkedIn Ads', tiktok: 'TikTok Ads', website: 'Website', webhook: 'Other',
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const clip = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const key = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '')

const NAME_KEYS = ['name', 'fullname', 'yourname', 'contactname', 'leadname']
const FIRST_KEYS = ['firstname', 'fname', 'givenname']
const LAST_KEYS = ['lastname', 'lname', 'surname', 'familyname']
const EMAIL_KEYS = ['email', 'emailaddress', 'workemail', 'businessemail', 'mail', 'youremail']
const PHONE_KEYS = ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'whatsapp', 'whatsappnumber', 'contactnumber', 'tel', 'telephone', 'workphone']
const COMPANY_KEYS = ['company', 'companyname', 'organisation', 'organization', 'business', 'businessname', 'firm']
const MESSAGE_KEYS = ['message', 'notes', 'note', 'comments', 'comment', 'enquiry', 'inquiry', 'requirement', 'description', 'question']
const CAMPAIGN_KEYS = ['campaign', 'campaignname', 'utmcampaign']
const AD_KEYS = ['ad', 'adname', 'creative', 'adsetname', 'adgroupname', 'adgroup', 'utmcontent']
const ID_KEYS = ['leadid', 'leadgenid', 'externalid']
const SKIP = new Set(['token', 'test', 'hp', 'redirect', 'googlekey', 'apiversion', 'isTest'.toLowerCase(), 'formid', 'createdtime', 'platform', 'source'])

/** Flat map of { field: value } from any submission (nested Meta / Google arrays handled by callers) */
export function normalizeLead(fields: Record<string, unknown>, defaults: Partial<LeadInput> = {}): LeadInput {
  const flat = new Map<string, string>()
  const original = new Map<string, string>()
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === undefined || typeof v === 'object') continue
    const kk = key(k)
    if (!kk || flat.has(kk)) continue
    flat.set(kk, String(v).trim())
    original.set(kk, k)
  }
  const pick = (keys: string[]) => { for (const k of keys) { const v = flat.get(k); if (v) { flat.delete(k); return v } } return '' }
  const pickAll = (keys: string[]) => keys.forEach(k => flat.delete(k))

  let name = pick(NAME_KEYS)
  const first = pick(FIRST_KEYS), last = pick(LAST_KEYS)
  if (!name) name = [first, last].filter(Boolean).join(' ')
  const email = pick(EMAIL_KEYS).toLowerCase()
  const phone = pick(PHONE_KEYS)
  const utm: Record<string, string> = {}
  for (const u of ['utmsource', 'utmmedium', 'utmcampaign', 'utmterm', 'utmcontent']) {
    const v = flat.get(u); if (v) utm[u.replace('utm', 'utm_')] = clip(v, 120)
  }
  const out: LeadInput = {
    name: clip(name || defaults.name, 120),
    email: clip(email, 200),
    phone: clip(phone, 30),
    company: clip(pick(COMPANY_KEYS) || defaults.company, 160),
    message: String(pick(MESSAGE_KEYS) || defaults.message || '').trim().slice(0, 2000),
    campaign: clip(pick(CAMPAIGN_KEYS) || defaults.campaign, 160),
    adName: clip(pick(AD_KEYS) || defaults.adName, 160),
    source: clip(defaults.source, 40),
    externalId: clip(pick(ID_KEYS) || defaults.externalId, 120),
    utm: { ...defaults.utm, ...utm },
    extra: {},
  }
  pickAll(['utmsource', 'utmmedium', 'utmterm', ...SKIP])
  // Anything else the form asked (budget, city, "how soon?") is kept on the lead's notes
  for (const [k, v] of flat) if (v && out.extra && Object.keys(out.extra).length < 25) out.extra[original.get(k) ?? k] = clip(v, 300)
  if (!out.name) out.name = out.email || out.phone || ''
  return out
}

/** Problems that stop a submission becoming a lead (nothing to contact them by) */
export function leadProblem(l: LeadInput): string {
  if (!l.email && !l.phone) return 'No email or phone number in the submission.'
  if (l.email && !EMAIL_RE.test(l.email)) return `"${l.email}" is not a valid email address.`
  return ''
}

const digits = (p: string) => p.replace(/\D/g, '').slice(-10)

type Db = Pick<pg.Pool, 'query'>
export async function logEvent(db: Db, tenantId: number, channelId: number | null, source: string, status: string, message: string, leadId: number | null, payload: unknown) {
  // Keep the log readable and small: secrets never reach it (callers pass parsed fields only)
  const json = JSON.stringify(payload ?? {})
  await db.query(
    'INSERT INTO crm_lead_events (tenant_id, channel_id, source, status, message, lead_id, payload) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [tenantId, channelId, source.slice(0, 40), status, message.slice(0, 400), leadId, json.length > 20000 ? '{"note":"payload too large to keep"}' : json])
}

export type IngestResult = { status: 'created' | 'duplicate' | 'rejected'; leadId: number | null; message: string }

/** Create (or merge into an existing) lead, then log it. `channel` is null for manual imports. */
export async function ingestLead(tenantId: number, channel: Pick<ChannelRow, 'id' | 'name' | 'assign_to' | 'auto_task'> | null, lead: LeadInput, opts: { log?: boolean; payload?: unknown } = {}): Promise<IngestResult> {
  const source = lead.source || 'Other'
  const problem = leadProblem(lead)
  const log = (r: IngestResult) => (opts.log === false ? r : logEvent(pool, tenantId, channel?.id ?? null, source, r.status, r.message, r.leadId, opts.payload ?? lead).then(() => r))
  if (problem) return log({ status: 'rejected', leadId: null, message: problem })

  const extraLines = Object.entries(lead.extra).map(([k, v]) => `${k}: ${v}`)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Same person again? (platform lead id, email, or the last 10 digits of the phone)
    const { rows: [dup] } = await client.query(
      `SELECT id, name, notes FROM crm_leads
        WHERE tenant_id = $1 AND (
              ($2 <> '' AND external_id = $2)
           OR ($3 <> '' AND LOWER(email) = $3)
           OR ($4 <> '' AND RIGHT(regexp_replace(phone, '\\D', '', 'g'), 10) = $4))
        ORDER BY id LIMIT 1 FOR UPDATE`,
      [tenantId, lead.externalId, lead.email, lead.phone ? digits(lead.phone) : ''])
    if (dup) {
      const stamp = new Date().toISOString().slice(0, 10)
      const line = [`[${stamp}] Submitted again via ${channel?.name ?? source}${lead.campaign ? ` (${lead.campaign})` : ''}`, lead.message, ...extraLines].filter(Boolean).join('\n')
      await client.query(
        `UPDATE crm_leads SET submissions = submissions + 1, last_submitted_at = NOW(), updated_at = NOW(),
                notes = LEFT(CASE WHEN notes = '' THEN $2 ELSE notes || E'\\n\\n' || $2 END, 2000)
          WHERE id = $1`, [dup.id, line])
      if (channel) await client.query('UPDATE crm_lead_channels SET lead_count = lead_count + 1, last_lead_at = NOW() WHERE id = $1', [channel.id])
      await client.query('COMMIT')
      return await log({ status: 'duplicate', leadId: dup.id, message: `Already a lead (${dup.name}) — merged into it.` })
    }

    const notes = extraLines.join('\n').slice(0, 2000)
    const { rows: [row] } = await client.query(
      `INSERT INTO crm_leads (tenant_id, name, company, email, phone, source, status, assigned_to, notes,
                              channel_id, campaign, ad_name, utm, message, external_id, last_submitted_at)
       VALUES ($1,$2,$3,$4,$5,$6,'New',$7,$8,$9,$10,$11,$12,$13,$14,NOW()) RETURNING id`,
      [tenantId, lead.name, lead.company, lead.email, lead.phone, source, channel?.assign_to ?? '', notes,
       channel?.id ?? null, lead.campaign, lead.adName, JSON.stringify(lead.utm), lead.message, lead.externalId])
    if (channel) {
      await client.query('UPDATE crm_lead_channels SET lead_count = lead_count + 1, last_lead_at = NOW() WHERE id = $1', [channel.id])
      if (channel.auto_task) {
        await client.query(
          `INSERT INTO crm_activities (tenant_id, type, subject, description, related_to, due_date, done, created_by)
           VALUES ($1, 'Call', $2, $3, $4, CURRENT_DATE, FALSE, $5)`,
          [tenantId, `Call new lead: ${lead.name}`.slice(0, 200), `New ${source} lead${lead.campaign ? ` from "${lead.campaign}"` : ''}. ${lead.phone || lead.email}`.slice(0, 4000), lead.name.slice(0, 160), channel.assign_to])
      }
    }
    await client.query('COMMIT')
    // Bell notification — outside the transaction so a problem here never loses the lead
    if (channel) {
      await pool.query(
        `INSERT INTO notifications (tenant_id, channel, subject, status, recipient) VALUES ($1, 'In-App', $2, 'Sent', $3)`,
        [tenantId, `New lead from ${source}: ${lead.name}`.slice(0, 200), (channel.assign_to || 'CRM').slice(0, 120)]).catch(() => {})
    }
    return await log({ status: 'created', leadId: row.id, message: `New lead ${lead.name}${lead.campaign ? ` · ${lead.campaign}` : ''}` })
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    // Same platform lead id arriving twice at the same moment
    if ((err as { code?: string }).code === '23505') return log({ status: 'duplicate', leadId: null, message: 'This lead was already received.' })
    throw err
  } finally { client.release() }
}
