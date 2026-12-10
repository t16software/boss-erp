// ─── Address branding ─────────────────────────────────────────────────────────
// acme.<base domain> opens Acme's own sign-in page: its name, logo and colour.
// The server decides which organisation an address belongs to (/api/branding).
import { api } from './api'

export type HostTenantBrand = {
  name: string
  suspended: boolean
  logoUrl?: string
  logoText?: string
  primaryColor?: string
  accentColor?: string
}

export type HostBranding = {
  /** e.g. bosserp.com — null when not configured (development) */
  baseDomain: string | null
  /** The organisation this address belongs to; null on the main (platform) address */
  tenant: HostTenantBrand | null
  /** A subdomain that no organisation uses */
  unknown?: boolean
}

let cached: Promise<HostBranding> | null = null

export function loadHostBranding(): Promise<HostBranding> {
  cached ??= api.get<HostBranding>(`/branding?host=${encodeURIComponent(window.location.host)}`)
    .catch(() => ({ baseDomain: null, tenant: null }))
  return cached
}

/** The main (platform) address for this deployment, e.g. https://bosserp.com */
export function platformUrl(b: HostBranding): string {
  const { protocol, port } = window.location
  if (b.baseDomain) return `${protocol}//${b.baseDomain}${port ? `:${port}` : ''}`
  return `${protocol}//localhost${port ? `:${port}` : ''}`
}
