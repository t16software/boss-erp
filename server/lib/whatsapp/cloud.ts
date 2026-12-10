/**
 * Meta WhatsApp Cloud API client (Graph API).
 *
 * The organisation provides: Phone number ID, WhatsApp Business Account ID, App ID, a permanent
 * System User access token (whatsapp_business_messaging + whatsapp_business_management) and the
 * App secret (verifies webhook signatures).
 */
import crypto from 'node:crypto'

export const GRAPH = 'https://graph.facebook.com/v22.0'
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export type WaCreds = { phoneNumberId: string; wabaId: string; appId: string; accessToken: string; appSecret: string }

export class WaError extends Error {
  constructor(message: string, public status = 502, public code?: number) { super(message) }
}

async function graph<T = J>(c: WaCreds, path: string, o: { method?: string; body?: unknown; form?: FormData; raw?: Buffer; headers?: Record<string, string> } = {}): Promise<T> {
  if (!c.accessToken) throw new WaError('WhatsApp is not connected (access token missing).', 400)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 45_000)
  try {
    const res = await fetch(path.startsWith('http') ? path : `${GRAPH}${path}`, {
      method: o.method ?? 'GET', signal: ctrl.signal,
      headers: { Authorization: `${o.raw ? 'OAuth' : 'Bearer'} ${c.accessToken}`, ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...o.headers },
      body: o.form ?? (o.raw as unknown as BodyInit) ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined),
    })
    const data = await res.json().catch(() => ({})) as J
    if (!res.ok || data.error) {
      const e = data.error ?? {}
      throw new WaError(friendly(e) || `WhatsApp API error ${res.status}`, res.status === 401 || e.code === 190 ? 401 : 502, e.code)
    }
    return data as T
  } catch (e) {
    if (e instanceof WaError) throw e
    throw new WaError((e as Error).name === 'AbortError' ? 'WhatsApp did not answer in time.' : `Could not reach WhatsApp: ${(e as Error).message}`)
  } finally { clearTimeout(timer) }
}

/** Meta's error, in words a business user can act on */
function friendly(e: J): string {
  const detail = e.error_data?.details ?? e.error_user_msg ?? ''
  switch (e.code) {
    case 190: return 'The access token is invalid or expired — create a permanent System User token.'
    case 131030: return 'This number is not on the allowed list of your test WhatsApp number — add it in Meta (API Setup → To).'
    case 131047: return 'More than 24 hours since the customer\'s last message — send an approved template instead.'
    case 131026: return 'The message could not be delivered — the number may not be on WhatsApp.'
    case 132000: return 'The template\'s variables don\'t match (wrong number of parameters).'
    case 132001: return 'The template does not exist in this language, or is not approved yet.'
    case 131056: return 'Too many messages to this number in a short time — slow down.'
    case 130429: return 'WhatsApp rate limit reached — try again shortly.'
    case 368: case 131031: return 'The WhatsApp account is restricted by Meta — check WhatsApp Manager.'
  }
  return [e.message, detail].filter(Boolean).join(' — ').slice(0, 400)
}

// ── Account ───────────────────────────────────────────────────────────────────
export async function phoneInfo(c: WaCreds) {
  const d = await graph(c, `/${encodeURIComponent(c.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`)
  return { displayPhone: String(d.display_phone_number ?? ''), verifiedName: String(d.verified_name ?? ''), quality: String(d.quality_rating ?? ''), nameStatus: String(d.name_status ?? '') }
}
/** Let the app receive this account's webhooks (needed once per WABA) */
export async function subscribeApp(c: WaCreds) {
  if (!c.wabaId) return
  await graph(c, `/${encodeURIComponent(c.wabaId)}/subscribed_apps`, { method: 'POST' })
}

// ── Sending ───────────────────────────────────────────────────────────────────
type SendResult = { messageId: string }
async function send(c: WaCreds, to: string, payload: J): Promise<SendResult> {
  const d = await graph(c, `/${encodeURIComponent(c.phoneNumberId)}/messages`, { method: 'POST', body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload } })
  return { messageId: String(d.messages?.[0]?.id ?? '') }
}
export const sendText = (c: WaCreds, to: string, body: string) => send(c, to, { type: 'text', text: { preview_url: true, body: body.slice(0, 4096) } })
export const sendDocument = (c: WaCreds, to: string, mediaId: string, filename: string, caption: string) =>
  send(c, to, { type: 'document', document: { id: mediaId, filename, ...(caption ? { caption: caption.slice(0, 1024) } : {}) } })
export const sendMediaMessage = (c: WaCreds, to: string, kind: 'image' | 'document' | 'video' | 'audio', mediaId: string, filename: string, caption: string) =>
  send(c, to, { type: kind, [kind]: { id: mediaId, ...(kind === 'document' ? { filename } : {}), ...(caption && kind !== 'audio' ? { caption: caption.slice(0, 1024) } : {}) } })

/** Template message: body variables, optional document header */
export function sendTemplate(c: WaCreds, to: string, t: { name: string; language: string; vars: string[]; document?: { mediaId: string; filename: string } }) {
  const components: J[] = []
  if (t.document) components.push({ type: 'header', parameters: [{ type: 'document', document: { id: t.document.mediaId, filename: t.document.filename } }] })
  if (t.vars.length) components.push({ type: 'body', parameters: t.vars.map(v => ({ type: 'text', text: String(v || '-').replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, '   ').slice(0, 1000) })) })
  return send(c, to, { type: 'template', template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) } })
}

/** Upload a file for sending (valid ~30 days) */
export async function uploadMedia(c: WaCreds, data: Buffer, mime: string, filename: string): Promise<string> {
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', mime)
  form.append('file', new Blob([new Uint8Array(data)], { type: mime }), filename)
  const d = await graph(c, `/${encodeURIComponent(c.phoneNumberId)}/media`, { method: 'POST', form })
  return String(d.id)
}
/** Download an incoming media file */
export async function downloadMedia(c: WaCreds, mediaId: string): Promise<{ data: Buffer; mime: string }> {
  const meta = await graph(c, `/${encodeURIComponent(mediaId)}`)
  const res = await fetch(String(meta.url), { headers: { Authorization: `Bearer ${c.accessToken}` } })
  if (!res.ok) throw new WaError('Could not download the file from WhatsApp.')
  return { data: Buffer.from(await res.arrayBuffer()), mime: String(meta.mime_type ?? 'application/octet-stream') }
}

// ── Templates ─────────────────────────────────────────────────────────────────
export async function listTemplates(c: WaCreds): Promise<J[]> {
  if (!c.wabaId) throw new WaError('Add the WhatsApp Business Account ID to manage templates.', 400)
  const out: J[] = []
  let url: string | null = `/${encodeURIComponent(c.wabaId)}/message_templates?fields=id,name,language,status,category,components,rejected_reason&limit=200`
  while (url && out.length < 2000) {
    const d: J = await graph(c, url)
    out.push(...(d.data ?? []))
    url = d.paging?.next ?? null
  }
  return out
}

/** A sample file Meta needs when a template has a document header (Resumable Upload API → handle) */
async function sampleHandle(c: WaCreds, pdf: Buffer): Promise<string> {
  if (!c.appId) throw new WaError('Add the Meta App ID — it is needed to submit templates with a document.', 400)
  const s = await graph(c, `/${encodeURIComponent(c.appId)}/uploads?file_name=sample.pdf&file_length=${pdf.length}&file_type=application/pdf`, { method: 'POST' })
  const up = await graph(c, `/${String(s.id)}`, { method: 'POST', raw: pdf, headers: { file_offset: '0', 'Content-Type': 'application/pdf' } })
  return String(up.h)
}

export async function createTemplate(c: WaCreds, t: { name: string; language: string; category: string; headerType: string; headerText: string; body: string; footer: string; examples: string[] }, samplePdf?: Buffer) {
  if (!c.wabaId) throw new WaError('Add the WhatsApp Business Account ID to submit templates.', 400)
  const components: J[] = []
  if (t.headerType === 'TEXT' && t.headerText) components.push({ type: 'HEADER', format: 'TEXT', text: t.headerText })
  if (t.headerType === 'DOCUMENT') components.push({ type: 'HEADER', format: 'DOCUMENT', example: { header_handle: [await sampleHandle(c, samplePdf ?? Buffer.from('%PDF-1.4\n%sample\n'))] } })
  const varCount = (t.body.match(/\{\{\d+\}\}/g) ?? []).length
  components.push({ type: 'BODY', text: t.body, ...(varCount ? { example: { body_text: [Array.from({ length: varCount }, (_, i) => t.examples[i] || `sample ${i + 1}`)] } } : {}) })
  if (t.footer) components.push({ type: 'FOOTER', text: t.footer })
  const d = await graph(c, `/${encodeURIComponent(c.wabaId)}/message_templates`, { method: 'POST', body: { name: t.name, language: t.language, category: t.category, components } })
  return { id: String(d.id ?? ''), status: String(d.status ?? 'PENDING') }
}

export async function deleteTemplate(c: WaCreds, name: string) {
  if (!c.wabaId) return
  await graph(c, `/${encodeURIComponent(c.wabaId)}/message_templates?name=${encodeURIComponent(name)}`, { method: 'DELETE' })
}

// ── Webhooks ──────────────────────────────────────────────────────────────────
export function verifySignature(appSecret: string, raw: Buffer, header: unknown) {
  if (!appSecret) return false
  const want = `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`
  const got = String(header ?? '')
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))
}

/** "+91 98400-12345", "09840012345", "9840012345" → "919840012345" (digits with country code) */
export function toWaId(phone: string, countryCode = '91'): string | null {
  let d = String(phone ?? '').replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  else if (d.startsWith('00')) d = d.slice(2)
  else {
    d = d.replace(/^0+/, '')
    if (d.length <= 10) d = `${countryCode}${d}`
  }
  d = d.replace(/\D/g, '')
  return d.length >= 10 && d.length <= 15 ? d : null
}
