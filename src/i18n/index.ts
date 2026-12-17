import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'
import ta from './locales/ta.json'
import hi from './locales/hi.json'
import ar from './locales/ar.json'

export const LOCALE_TO_LNG: Record<string, string> = {
  'en-IN': 'en', 'en-US': 'en', 'en-GB': 'en',
  'hi-IN': 'hi',
  'ta-IN': 'ta',
  'ar-AE': 'ar',
}

/** Built-in (bundled) translations — used as defaults */
export const BUILT_IN: Record<string, Record<string, unknown>> = { en, ta, hi, ar }

i18n
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      ta: { translation: ta },
      hi: { translation: hi },
      ar: { translation: ar },
    },
    lng: 'en',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
  })

// Same API base as services/api.ts — the production image sets VITE_API_BASE_URL (or serves /api itself)
const API_BASE = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || '/api'

/** Apply an organisation's custom wording for one language over the built-in text */
export function applyCustomTranslations(lang: string, custom: Record<string, unknown> | null | undefined) {
  if (!BUILT_IN[lang] || !custom || typeof custom !== 'object' || Object.keys(custom).length === 0) return
  // deep-merge: custom overrides built-in at the namespace level
  i18n.addResourceBundle(lang, 'translation', deepMerge(BUILT_IN[lang] as Record<string, unknown>, custom), true, true)
}

/**
 * Fetch custom translations for all languages from the API and apply them (custom values
 * override built-in values). Returns them per language so they can be remembered for reloads.
 */
export async function loadCustomTranslations(token: string): Promise<Record<string, Record<string, unknown>>> {
  const out: Record<string, Record<string, unknown>> = {}
  await Promise.all(
    Object.keys(BUILT_IN).map(async lang => {
      try {
        const res = await fetch(`${API_BASE}/config/translations/${lang}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) return
        const custom = await res.json() as Record<string, unknown>
        if (custom && typeof custom === 'object') { out[lang] = custom; applyCustomTranslations(lang, custom) }
      } catch { /* network error — fall back to built-in */ }
    })
  )
  return out
}

function deepMerge(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
  const result = { ...base }
  for (const key of Object.keys(override)) {
    const bv = base[key], ov = override[key]
    if (bv && typeof bv === 'object' && !Array.isArray(bv) && typeof ov === 'object' && !Array.isArray(ov)) {
      result[key] = deepMerge(bv as Record<string, unknown>, ov as Record<string, unknown>)
    } else {
      result[key] = ov
    }
  }
  return result
}

export default i18n
