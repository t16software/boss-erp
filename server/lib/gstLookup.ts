/**
 * GSTIN lookup — a taxpayer's registered name, address and status from their GST number, to fill a customer
 * (or vendor) form. Provider: Sandbox.co.in, with ONE platform key set by the platform's Super Admin
 * (Finance & Tax → GST number lookup). Kept in the master DB: platform_settings / gstin_lookup_cache / _log.
 *
 * Sandbox flow:  POST {base}/authenticate  (x-api-key, x-api-secret) → access_token (valid 24 h, kept ~23 h)
 *                POST {base}/gst/compliance/public/gstin/search { gstin }  (Authorization: <token>, x-api-key)
 * The answer mirrors the GST portal's public search: lgnm (legal name), tradeNam, sts (Active / Cancelled …),
 * rgdt (registered on), cxdt (cancelled on), ctb (constitution), dty (taxpayer type), pradr.addr (address).
 * A GSTIN found is kept 30 days, so the same customer looked up again costs nothing.
 */
import { masterPool } from '../db.js'
import { encryptSecret, decryptSecret } from './secrets.js'
import { gstinStatus, normGstin, STATES } from './gst.js'

export type LookupSettings = { enabled: boolean; environment: 'live' | 'test'; apiKey: string; apiSecretEnc: string }
export type Taxpayer = {
  gstin: string; legalName: string; tradeName: string; status: string; active: boolean
  registeredOn: string; cancelledOn: string; constitution: string; taxpayerType: string
  address: string; pincode: string; stateCode: string; stateName: string
}
export type LookupResult = Taxpayer & { cached: boolean; fetchedAt: string }

const KEY = 'gstLookup'
const CACHE_DAYS = 30
const BASE = { live: 'https://api.sandbox.co.in', test: 'https://test-api.sandbox.co.in' }
const base = (env: 'live' | 'test') => process.env.GST_LOOKUP_BASE_URL || BASE[env]   // override: tests / a proxy

export class LookupError extends Error { constructor(message: string, public status = 400) { super(message) } }

// ── Settings (platform) ──────────────────────────────────────────────────────
const DEFAULTS: LookupSettings = { enabled: false, environment: 'live', apiKey: '', apiSecretEnc: '' }

export async function loadSettings(): Promise<LookupSettings> {
  const { rows: [r] } = await masterPool.query('SELECT value FROM platform_settings WHERE key = $1', [KEY]).catch(() => ({ rows: [] as { value: LookupSettings }[] }))
  return { ...DEFAULTS, ...(r?.value ?? {}) }
}

/** What the settings screen may see — never the secret */
export const publicSettings = (s: LookupSettings) => ({
  enabled: s.enabled, environment: s.environment,
  apiKeyHint: s.apiKey ? `${s.apiKey.slice(0, 6)}…${s.apiKey.slice(-4)}` : '', hasKey: !!s.apiKey, hasSecret: !!s.apiSecretEnc,
})

export async function saveSettings(b: Record<string, unknown>, by: string): Promise<LookupSettings> {
  const prev = await loadSettings()
  const next: LookupSettings = {
    enabled: b.enabled === undefined ? prev.enabled : !!b.enabled,
    environment: b.environment === 'test' ? 'test' : b.environment === 'live' ? 'live' : prev.environment,
    apiKey: typeof b.apiKey === 'string' && b.apiKey.trim() ? b.apiKey.trim().slice(0, 200) : prev.apiKey,
    apiSecretEnc: typeof b.apiSecret === 'string' && b.apiSecret.trim() ? encryptSecret(b.apiSecret.trim().slice(0, 300)) : prev.apiSecretEnc,
  }
  if (b.clearKeys === true) { next.apiKey = ''; next.apiSecretEnc = ''; next.enabled = false }
  if (next.enabled && (!next.apiKey || !next.apiSecretEnc)) throw new LookupError('Enter the API key and the API secret to switch the lookup on.')
  await masterPool.query(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [KEY, JSON.stringify(next), by.slice(0, 160)])
  token = null   // new key → sign in again
  return next
}

export async function isEnabled(): Promise<boolean> {
  const s = await loadSettings()
  return s.enabled && !!s.apiKey && !!s.apiSecretEnc
}

// ── Provider ─────────────────────────────────────────────────────────────────
let token: { value: string; key: string; until: number } | null = null

async function call(url: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 15_000)
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal })
    const body = await r.json().catch(() => ({})) as Record<string, unknown>
    return { status: r.status, body }
  } catch (err) {
    throw new LookupError((err as Error).name === 'AbortError' ? 'The GST lookup service did not answer in time — please try again.' : 'Could not reach the GST lookup service — please try again.', 502)
  } finally { clearTimeout(timer) }
}

const msgOf = (b: Record<string, unknown>) => {
  const d = b.data as Record<string, unknown> | undefined
  return String(b.message ?? d?.message ?? d?.error ?? (typeof b.error === 'string' ? b.error : '') ?? '').slice(0, 200)
}

async function accessToken(s: LookupSettings, fresh = false): Promise<string> {
  if (!fresh && token && token.key === s.apiKey && token.until > Date.now()) return token.value
  const secret = decryptSecret(s.apiSecretEnc)
  if (!secret) throw new LookupError('The GST lookup secret can\'t be read — enter it again in Finance & Tax → GST number lookup.', 503)
  const { status, body } = await call(`${base(s.environment)}/authenticate`, {
    method: 'POST', headers: { 'x-api-key': s.apiKey, 'x-api-secret': secret, 'x-api-version': '1.0', Accept: 'application/json' },
  })
  const t = String(body.access_token ?? (body.data as Record<string, unknown> | undefined)?.access_token ?? '')
  if (status === 401 || status === 403 || !t) throw new LookupError(`The GST lookup key was not accepted${msgOf(body) ? ` (${msgOf(body)})` : ''} — check it in Finance & Tax → GST number lookup.`, 503)
  token = { value: t, key: s.apiKey, until: Date.now() + 23 * 3600_000 }
  return t
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim())

/** The provider's answer → our shape (tolerates the data being wrapped once or twice) */
export function toTaxpayer(gstin: string, body: Record<string, unknown>): Taxpayer | null {
  let d = body as Record<string, unknown>
  for (let i = 0; i < 3 && d && typeof d === 'object' && !('lgnm' in d) && !('tradeNam' in d) && d.data && typeof d.data === 'object'; i++) d = d.data as Record<string, unknown>
  if (!d || (!d.lgnm && !d.tradeNam)) return null
  const pr = (d.pradr ?? {}) as Record<string, unknown>
  const a = (pr.addr ?? {}) as Record<string, unknown>
  const parts = [a.bno, a.flno, a.bnm, a.st, a.loc, a.city, a.dst].map(str).filter(Boolean)
  const seen = new Set<string>()
  const line = parts.filter(p => { const k = p.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true }).join(', ')
  const pincode = str(a.pncd)
  const stateCode = normGstin(str(d.gstin) || gstin).slice(0, 2)
  const stateName = STATES[stateCode] ?? str(a.stcd)
  const status = str(d.sts)
  return {
    gstin: normGstin(str(d.gstin) || gstin),
    legalName: str(d.lgnm), tradeName: str(d.tradeNam),
    status, active: /^active$/i.test(status),
    registeredOn: str(d.rgdt), cancelledOn: str(d.cxdt),
    constitution: str(d.ctb), taxpayerType: str(d.dty),
    address: [line, [stateName, pincode].filter(Boolean).join(' - ')].filter(Boolean).join(', ') || str(pr.adr),
    pincode, stateCode, stateName,
  }
}

async function fromProvider(s: LookupSettings, gstin: string): Promise<Taxpayer> {
  const ask = async (fresh: boolean) => call(`${base(s.environment)}/gst/compliance/public/gstin/search`, {
    method: 'POST',
    headers: { Authorization: await accessToken(s, fresh), 'x-api-key': s.apiKey, 'x-api-version': '1.0', 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ gstin }),
  })
  let r = await ask(false)
  if (r.status === 401 || r.status === 403) r = await ask(true)    // token expired early → sign in again once
  if (r.status === 401 || r.status === 403) throw new LookupError('The GST lookup key was not accepted — check it in Finance & Tax → GST number lookup.', 503)
  if (r.status === 429) throw new LookupError('Too many GST lookups right now — please try again in a minute.', 429)
  const tp = r.status < 300 ? toTaxpayer(gstin, r.body) : null
  if (tp) return tp
  if (r.status >= 500) throw new LookupError('The GST lookup service had a problem — please try again.', 502)
  throw new LookupError('No GST registration was found for this GSTIN. Check the number.', 404)
}

// ── Lookup (cache first) ─────────────────────────────────────────────────────
const log = (tenantId: number, gstin: string, source: 'api' | 'cache', ok: boolean, error = '') =>
  masterPool.query('INSERT INTO gstin_lookup_log (tenant_id, gstin, source, ok, error) VALUES ($1,$2,$3,$4,$5)',
    [tenantId, gstin, source, ok, error.slice(0, 300)]).catch(() => undefined)

/** Per organisation: at most this many provider calls an hour (cache hits are free) */
const HOURLY_LIMIT = Number(process.env.GST_LOOKUP_HOURLY_LIMIT ?? 60)

export async function lookupGstin(tenantId: number, raw: unknown, opts: { refresh?: boolean } = {}): Promise<LookupResult> {
  const gstin = normGstin(String(raw ?? ''))
  const st = gstinStatus(gstin)
  if (st === 'none') throw new LookupError('Enter the GSTIN first.')
  if (st !== 'valid') throw new LookupError(st === 'checksum' ? 'This GSTIN has a typing mistake (its last character doesn\'t match) — check the number.'
    : st === 'state' ? 'This GSTIN starts with an unknown state code — check the number.' : 'A GSTIN has 15 characters, like 33AABCS0001N1ZU.')
  const s = await loadSettings()
  if (!(s.enabled && s.apiKey && s.apiSecretEnc)) throw new LookupError('GST number lookup is not set up on this platform.', 503)

  if (!opts.refresh) {
    const { rows: [c] } = await masterPool.query(
      `SELECT data, fetched_at FROM gstin_lookup_cache WHERE gstin = $1 AND fetched_at > NOW() - ($2 || ' days')::interval`, [gstin, String(CACHE_DAYS)])
    if (c) { void log(tenantId, gstin, 'cache', true); return { ...(c.data as Taxpayer), cached: true, fetchedAt: new Date(c.fetched_at).toISOString() } }
  }
  const { rows: [{ n }] } = await masterPool.query(
    `SELECT COUNT(*)::int AS n FROM gstin_lookup_log WHERE tenant_id = $1 AND source = 'api' AND created_at > NOW() - INTERVAL '1 hour'`, [tenantId])
  if (n >= HOURLY_LIMIT) throw new LookupError('Your organisation has made many GST lookups in the last hour — please try again later.', 429)
  try {
    const tp = await fromProvider(s, gstin)
    await masterPool.query(
      `INSERT INTO gstin_lookup_cache (gstin, data, fetched_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (gstin) DO UPDATE SET data = EXCLUDED.data, fetched_at = NOW()`, [gstin, JSON.stringify(tp)])
    void log(tenantId, gstin, 'api', true)
    return { ...tp, cached: false, fetchedAt: new Date().toISOString() }
  } catch (err) {
    void log(tenantId, gstin, 'api', false, (err as Error).message)
    throw err
  }
}

/** Platform usage: lookups this month (provider calls vs answered from the cache) */
export async function usageThisMonth() {
  const { rows: [r] } = await masterPool.query(
    `SELECT COUNT(*) FILTER (WHERE source = 'api' AND ok)::int AS api, COUNT(*) FILTER (WHERE source = 'cache')::int AS cache,
            COUNT(*) FILTER (WHERE NOT ok)::int AS failed
       FROM gstin_lookup_log WHERE created_at >= date_trunc('month', NOW())`).catch(() => ({ rows: [{ api: 0, cache: 0, failed: 0 }] }))
  return r
}
