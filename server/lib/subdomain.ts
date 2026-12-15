/**
 * Organisation subdomains — acme.<APP_BASE_DOMAIN> opens Acme's own sign-in page.
 *
 *   APP_BASE_DOMAIN   e.g. bosserp.com (no scheme / port). Unset: the domain of the first CORS_ORIGIN
 *                     (https://www.bosserp.com → bosserp.com); with neither, only *.localhost works (development).
 *
 * The bare domain and reserved names (www, app, api, …) are the platform itself.
 */
import { masterPool } from '../db.js'

/** Domain of the first CORS_ORIGIN — the app's own address — unless it is localhost or an IP address */
function domainFromCorsOrigin(): string {
  const first = (process.env.CORS_ORIGIN ?? '').split(',')[0]?.trim()
  if (!first) return ''
  try {
    const h = new URL(first).hostname.toLowerCase()
    if (!h.includes('.') || h.endsWith('localhost') || /^[\d.]+$/.test(h) || h.startsWith('[')) return ''
    return h.replace(/^www\./, '')
  } catch { return '' }
}

export const BASE_DOMAIN = (process.env.APP_BASE_DOMAIN ?? '').trim().toLowerCase()
  .replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/^\.+|\.+$/g, '')
  || domainFromCorsOrigin()

const RESERVED = new Set([
  'www', 'app', 'api', 'admin', 'platform', 'mail', 'smtp', 'static', 'cdn', 'assets',
  'help', 'support', 'status', 'docs', 'blog', 'dev', 'staging', 'test', 'localhost',
])
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/

/** Clean and check a subdomain someone chose. Returns the label, or an error message. */
export function checkSubdomain(input: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const value = String(input ?? '').trim().toLowerCase()
  if (!LABEL_RE.test(value)) return { ok: false, error: 'Subdomain must be 3–40 letters, numbers or hyphens, and cannot start or end with a hyphen.' }
  if (RESERVED.has(value)) return { ok: false, error: `"${value}" is reserved. Choose another subdomain.` }
  return { ok: true, value }
}

/** acme.bosserp.com → "acme"; bosserp.com, www.bosserp.com or an unrelated host → null */
export function subdomainFromHost(host: unknown): string | null {
  const h = String(host ?? '').trim().toLowerCase().replace(/:\d+$/, '')
  for (const base of [BASE_DOMAIN, 'localhost'].filter(Boolean)) {
    if (!h.endsWith(`.${base}`)) continue
    const label = h.slice(0, -(base.length + 1))
    if (!label || label.includes('.') || RESERVED.has(label)) return null
    return label
  }
  return null
}

export type HostTenant = { id: number; name: string; status: string; theme: Record<string, unknown> | null }

/** The organisation a host belongs to: null = platform address, 'unknown' = subdomain nobody owns */
export async function tenantForHost(host: unknown): Promise<HostTenant | 'unknown' | null> {
  const label = subdomainFromHost(host)
  if (!label) return null
  const { rows } = await masterPool.query<HostTenant>(
    'SELECT id, name, status, theme FROM tenants WHERE lower(subdomain) = $1 AND id <> 1', [label])
  return rows[0] ?? 'unknown'
}

/** A free subdomain based on the organisation code: DEMO → demo, then demo-2, demo-3, … */
type Queryable = { query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }> }
export async function uniqueSubdomain(code: string, db: Queryable = masterPool): Promise<string> {
  let base = code.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34)
  if (base.length < 3 || RESERVED.has(base)) base = `org-${base}`.replace(/-+$/, '').slice(0, 34)
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`
    const { rows } = await db.query('SELECT 1 FROM tenants WHERE lower(subdomain) = $1', [candidate])
    if (!rows.length) return candidate
  }
  throw new Error('Could not find a free subdomain')
}
