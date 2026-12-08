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

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api'

/**
 * Fetch custom translations for all languages from the API and merge them
 * (custom values override built-in values).  Called once after login.
 */
export async function loadCustomTranslations(token: string): Promise<void> {
  await Promise.all(
    Object.keys(BUILT_IN).map(async lang => {
      try {
        const res = await fetch(`${API_BASE}/config/translations/${lang}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) return
        const custom = await res.json() as Record<string, unknown>
        if (custom && typeof custom === 'object' && Object.keys(custom).length > 0) {
          // deep-merge: custom overrides built-in at the namespace level
          const merged = deepMerge(BUILT_IN[lang] as Record<string, unknown>, custom)
          i18n.addResourceBundle(lang, 'translation', merged, true, true)
        }
      } catch { /* network error — fall back to built-in */ }
    })
  )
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
