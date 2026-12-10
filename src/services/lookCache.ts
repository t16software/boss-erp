/**
 * The organisation's "look": theme colours, logo / brand name, organisation settings, language
 * and custom wording. Remembered per organisation in this browser so that:
 *   - on reload, it is applied before the app first draws (no default theme / wording flashing)
 *   - at sign-in, it is fetched and applied before the app opens (the user never sees defaults)
 * The server stays the source of truth: every load refreshes the remembered copy.
 * Contains only display settings (no secrets).
 */
import i18n, { LOCALE_TO_LNG, applyCustomTranslations, loadCustomTranslations } from '../i18n'
import { api, decodeJwt, getToken } from './api'
import { DEFAULT_CONFIG } from './store'
import type { AppTheme, SystemConfig, Tenant } from '../types'

export type TenantLook = Pick<Tenant, 'id' | 'name'> & Partial<Pick<Tenant, 'theme' | 'gstNo' | 'moduleOverrides'>>
export type Look = {
  config?: SystemConfig
  tenant?: TenantLook
  /** e.g. 'ta-IN' */
  language?: string
  /** custom wording per language ('en', 'ta', …) */
  translations?: Record<string, Record<string, unknown>>
}

const key = (tenantId: number) => `boss_look_${tenantId}`

export function readLook(tenantId: number | null | undefined): Look | null {
  if (!tenantId) return null
  try { const r = localStorage.getItem(key(tenantId)); return r ? JSON.parse(r) as Look : null } catch { return null }
}
export function saveLook(tenantId: number, patch: Look) {
  try { localStorage.setItem(key(tenantId), JSON.stringify({ ...(readLook(tenantId) ?? {}), ...patch })) } catch { /* private mode / full */ }
}

/** The theme in effect: built-in defaults ← organisation settings ← organisation branding */
export const effectiveTheme = (config?: Partial<SystemConfig> | null, tenant?: { theme?: Partial<AppTheme> | null } | null): AppTheme =>
  ({ ...DEFAULT_CONFIG.theme, ...(config?.theme ?? {}), ...(tenant?.theme ?? {}) }) as AppTheme

export function applyTheme(t: AppTheme) {
  const r = document.documentElement.style
  r.setProperty('--bp',       t.primaryColor)
  r.setProperty('--bp-dark',  t.darkColor)
  r.setProperty('--ba',       t.accentColor)
  r.setProperty('--bp-light', t.lightTint)
  r.setProperty('--bp-mid',   t.midTint)
  r.setProperty('--bp-tint',  t.tintBg)
  r.setProperty('--bp-hover', t.darkColor)
}

export function applyLanguage(locale: string | undefined) {
  if (!locale) return
  document.documentElement.lang = locale
  document.documentElement.dir = locale.startsWith('ar') ? 'rtl' : 'ltr'
  const lng = LOCALE_TO_LNG[locale] ?? 'en'
  if (i18n.language !== lng) void i18n.changeLanguage(lng)
}

export function applyLook(look: Look | null) {
  if (!look) return
  applyTheme(effectiveTheme(look.config, look.tenant))
  for (const [lang, custom] of Object.entries(look.translations ?? {})) applyCustomTranslations(lang, custom)
  applyLanguage(look.language)
}

/** Startup: apply the remembered look of the signed-in user's organisation (synchronous) */
export function bootLook() {
  const token = getToken()
  const p = token ? decodeJwt<{ tenantId?: number; exp?: number }>(token) : null
  if (p?.tenantId && (!p.exp || p.exp * 1000 > Date.now())) applyLook(readLook(p.tenantId))
}

/**
 * Fetch the organisation's look from the server, remember it and apply it.
 * Used at sign-in (awaited, with a time limit so a slow server never blocks login) and on load.
 */
export async function fetchLook(tenantId: number, timeoutMs = 4000): Promise<Look> {
  const work = (async () => {
    const [config, tenants, loc, translations] = await Promise.allSettled([
      api.get<SystemConfig>('/config'),
      api.get<Tenant[]>('/tenants'),
      api.get<{ localeLanguage?: string }>('/config/localization'),
      loadCustomTranslations(getToken()),
    ])
    const look: Look = {}
    if (config.status === 'fulfilled' && config.value) look.config = { ...config.value, theme: { ...DEFAULT_CONFIG.theme, ...config.value.theme } }
    if (tenants.status === 'fulfilled') {
      const t = (Array.isArray(tenants.value) ? tenants.value : []).find(x => x.id === tenantId)
      if (t) look.tenant = { id: t.id, name: t.name, theme: t.theme, gstNo: t.gstNo, moduleOverrides: t.moduleOverrides }
    }
    if (loc.status === 'fulfilled' && loc.value?.localeLanguage) look.language = loc.value.localeLanguage
    if (translations.status === 'fulfilled') look.translations = translations.value
    saveLook(tenantId, look)
    applyLook({ ...readLook(tenantId), ...look })
    return look
  })()
  const timeout = new Promise<Look>(resolve => setTimeout(() => resolve(readLook(tenantId) ?? {}), timeoutMs))
  return Promise.race([work, timeout])
}
