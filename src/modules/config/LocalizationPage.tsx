import { useState, useEffect, useRef } from 'react'
import { Globe, Save, Download, Upload, CheckCircle, AlertCircle } from 'lucide-react'
import { api, decodeJwt, getToken } from '../../services/api'
import { applyLanguage, saveLook } from '../../services/lookCache'
import i18n, { LOCALE_TO_LNG, BUILT_IN } from '../../i18n'
import { BusinessControlTabs } from '../shared/businessControl'


const LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (United States)' },
  { code: 'en-GB', label: 'English (United Kingdom)' },
  { code: 'hi-IN', label: 'Hindi (India)' },
  { code: 'ta-IN', label: 'Tamil (India)' },
  { code: 'ar-AE', label: 'Arabic (UAE)' },
]

const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD.MM.YYYY']
const TIME_FORMATS = ['12h (AM/PM)', '24h']
const NUMBER_FORMATS = ['1,00,000.00 (Indian)', '100,000.00 (International)', '100.000,00 (European)']
const CURRENCY_POSITIONS = ['Before amount (₹100)', 'After amount (100₹)']
const TIMEZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles', 'UTC']
const WEEK_STARTS = ['Sunday', 'Monday', 'Saturday']

type LocalizationSettings = {
  language: string
  dateFormat: string
  timeFormat: string
  numberFormat: string
  currencyPosition: string
  weekStart: string
  showAmPm: boolean
  timezone: string
}

type Props = {
  canWrite: boolean
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

export default function LocalizationPage({ canWrite, onError, onSuccess }: Props) {
  const [settings, setSettings] = useState<LocalizationSettings>({
    language: 'en-IN',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h (AM/PM)',
    numberFormat: '1,00,000.00 (Indian)',
    currencyPosition: 'Before amount (₹100)',
    weekStart: 'Monday',
    showAmPm: true,
    timezone: 'Asia/Kolkata',
  })
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(true)

  // ── Translation files state ──────────────────────────────────────────────
  const LANG_FILES = [
    { code: 'en', label: 'English',  filename: 'en.json' },
    { code: 'ta', label: 'Tamil',    filename: 'ta.json' },
    { code: 'hi', label: 'Hindi',    filename: 'hi.json' },
    { code: 'ar', label: 'Arabic',   filename: 'ar.json' },
  ]
  type UploadStatus = { status: 'idle' | 'ok' | 'error'; message?: string }
  const [uploadStatuses, setUploadStatuses] = useState<Record<string, UploadStatus>>(
    Object.fromEntries(LANG_FILES.map(l => [l.code, { status: 'idle' }]))
  )
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})

  const handleDownload = async (langCode: string, filename: string) => {
    try {
      const custom = await api.get<Record<string, unknown>>(`/config/translations/${langCode}`)
      // Merge: built-in is base, custom overrides
      const base = BUILT_IN[langCode] ?? {}
      const merged = Object.keys(custom ?? {}).length > 0 ? deepMergeObj(base as Record<string, unknown>, custom!) : base
      const blob = new Blob([JSON.stringify(merged, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = filename
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      onError('Failed to download translation file')
    }
  }

  const handleUpload = (langCode: string) => {
    fileInputRefs.current[langCode]?.click()
  }

  const handleFileChange = (langCode: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async ev => {
      try {
        const parsed = JSON.parse(ev.target?.result as string) as Record<string, unknown>
        if (typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid JSON')
        await api.put(`/config/translations/${langCode}`, parsed)
        // Reload into i18next immediately
        const { loadCustomTranslations } = await import('../../i18n')
        const { getToken } = await import('../../services/api')
        const token = getToken()
        if (token) await loadCustomTranslations(token)
        setUploadStatuses(s => ({ ...s, [langCode]: { status: 'ok', message: 'Uploaded & applied' } }))
        setTimeout(() => setUploadStatuses(s => ({ ...s, [langCode]: { status: 'idle' } })), 3000)
      } catch {
        setUploadStatuses(s => ({ ...s, [langCode]: { status: 'error', message: 'Invalid JSON file' } }))
        setTimeout(() => setUploadStatuses(s => ({ ...s, [langCode]: { status: 'idle' } })), 4000)
      }
    }
    reader.readAsText(file)
    // Reset file input so same file can be re-uploaded
    e.target.value = ''
  }

  function deepMergeObj(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
    const result = { ...base }
    for (const key of Object.keys(override)) {
      const bv = base[key], ov = override[key]
      if (bv && typeof bv === 'object' && !Array.isArray(bv) && typeof ov === 'object' && !Array.isArray(ov)) {
        result[key] = deepMergeObj(bv as Record<string, unknown>, ov as Record<string, unknown>)
      } else {
        result[key] = ov
      }
    }
    return result
  }

  useEffect(() => {
    api.get<{
      localeLanguage: string; localeDateFormat: string; localeTimeFormat: string
      localeNumberFormat: string; localeCurrencyPos: string; localeWeekStart: string
      localeShowAmpm: boolean; timezone: string
    }>('/config/localization')
      .then(d => {
        if (!d) return
        setSettings({
          language:         d.localeLanguage,
          dateFormat:       d.localeDateFormat,
          timeFormat:       d.localeTimeFormat,
          numberFormat:     d.localeNumberFormat,
          currencyPosition: d.localeCurrencyPos,
          weekStart:        d.localeWeekStart,
          showAmPm:         d.localeShowAmpm,
          timezone:         d.timezone ?? 'Asia/Kolkata',
        })
        document.documentElement.lang = d.localeLanguage
        const lng = LOCALE_TO_LNG[d.localeLanguage] ?? 'en'
        if (i18n.language !== lng) i18n.changeLanguage(lng)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const update = <K extends keyof LocalizationSettings>(key: K, value: LocalizationSettings[K]) => {
    setSettings(s => ({ ...s, [key]: value }))
    setSaved(false)
  }

  const handleSave = () => {
    if (!canWrite) { onError('You do not have permission to change localization settings'); return }
    api.put('/config/localization', {
      localeLanguage:      settings.language,
      localeDateFormat:    settings.dateFormat,
      localeTimeFormat:    settings.timeFormat,
      localeNumberFormat:  settings.numberFormat,
      localeCurrencyPos:   settings.currencyPosition,
      localeWeekStart:     settings.weekStart,
      localeShowAmpm:      settings.showAmPm,
      timezone:            settings.timezone,
    })
      .then(() => {
        // Language + right-to-left for Arabic, remembered for the next load
        applyLanguage(settings.language)
        const tid = Number(decodeJwt<{ tenantId?: number }>(getToken())?.tenantId)
        if (tid) saveLook(tid, { language: settings.language })
        setSaved(true)
        onSuccess('Localization settings saved')
      })
      .catch(() => onError('Failed to save localization settings'))
  }


  if (loading) return <div className="coa-page"><p style={{ color: '#94a3b8', padding: '2rem' }}>Loading…</p></div>

  return (
    <div className="coa-page">
      <BusinessControlTabs/>

      <div className="cfg-tab-panel">
        <div className="cfg-panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <Globe size={18} style={{ color: '#6366f1' }}/>
            <h3 className="cfg-panel-title" style={{ margin: 0 }}>Localization</h3>
          </div>
          <p className="cfg-panel-desc">Configure regional formats, language, and display preferences.</p>
        </div>

        <div className="settings-grid">
          <label>Display Language
            <select value={settings.language} onChange={e => update('language', e.target.value)} disabled={!canWrite}>
              {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
          </label>

          <label>Timezone
            <select value={settings.timezone} onChange={e => update('timezone', e.target.value)} disabled={!canWrite}>
              {TIMEZONES.map(z => <option key={z}>{z}</option>)}
            </select>
          </label>

          <label>Date Format
            <select value={settings.dateFormat} onChange={e => update('dateFormat', e.target.value)} disabled={!canWrite}>
              {DATE_FORMATS.map(f => <option key={f}>{f}</option>)}
            </select>
          </label>

          <label>Time Format
            <select value={settings.timeFormat} onChange={e => update('timeFormat', e.target.value)} disabled={!canWrite}>
              {TIME_FORMATS.map(f => <option key={f}>{f}</option>)}
            </select>
          </label>

          <label>Number Format
            <select value={settings.numberFormat} onChange={e => update('numberFormat', e.target.value)} disabled={!canWrite}>
              {NUMBER_FORMATS.map(f => <option key={f}>{f}</option>)}
            </select>
          </label>

          <label>Currency Symbol Position
            <select value={settings.currencyPosition} onChange={e => update('currencyPosition', e.target.value)} disabled={!canWrite}>
              {CURRENCY_POSITIONS.map(f => <option key={f}>{f}</option>)}
            </select>
          </label>

          <label>Week Starts On
            <select value={settings.weekStart} onChange={e => update('weekStart', e.target.value)} disabled={!canWrite}>
              {WEEK_STARTS.map(w => <option key={w}>{w}</option>)}
            </select>
          </label>

          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.showAmPm}
              onChange={e => update('showAmPm', e.target.checked)}
              disabled={!canWrite}
            />
            Show AM/PM in time display
          </label>
        </div>

        <div style={{ marginTop: '1.5rem', display: 'flex', gap: 8, alignItems: 'center' }}>
          {canWrite && (
            <button className="coa-btn-primary" onClick={handleSave}>
              <Save size={14}/> Save Settings
            </button>
          )}
          {saved && <span style={{ fontSize: '0.8rem', color: '#16a34a', fontWeight: 600 }}>✓ Settings saved</span>}
        </div>
      </div>

      {/* ── Translation Files ── */}
      <div className="cfg-tab-panel" style={{ marginTop: '1rem' }}>
        <div className="cfg-panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <Globe size={18} style={{ color: '#6366f1' }}/>
            <h3 className="cfg-panel-title" style={{ margin: 0 }}>Translation Files</h3>
          </div>
          <p className="cfg-panel-desc">
            Download a language file, edit the <strong>values</strong> (keep the keys as-is), then upload to apply your changes.
            Default language is English — all other languages fall back to English for missing keys.
          </p>
        </div>

        <div className="trans-file-list">
          {LANG_FILES.map(lang => {
            const st = uploadStatuses[lang.code]
            return (
              <div key={lang.code} className="trans-file-row">
                <div className="trans-file-info">
                  <span className="trans-file-lang">{lang.label}</span>
                  <span className="trans-file-name">{lang.filename}</span>
                  {lang.code === 'en'
                    ? <span className="trans-file-badge default">Default</span>
                    : <span className="trans-file-badge fallback">Fallback → English</span>
                  }
                </div>
                <div className="trans-file-actions">
                  {st.status === 'ok'    && <span className="trans-status ok"><CheckCircle size={13}/> {st.message}</span>}
                  {st.status === 'error' && <span className="trans-status error"><AlertCircle size={13}/> {st.message}</span>}
                  <button className="coa-btn-secondary trans-btn" onClick={() => handleDownload(lang.code, lang.filename)}>
                    <Download size={13}/> Download
                  </button>
                  {canWrite && (
                    <>
                      <button className="coa-btn-primary trans-btn" onClick={() => handleUpload(lang.code)}>
                        <Upload size={13}/> Upload
                      </button>
                      <input
                        ref={el => { fileInputRefs.current[lang.code] = el }}
                        type="file"
                        accept=".json,application/json"
                        style={{ display: 'none' }}
                        onChange={e => handleFileChange(lang.code, e)}
                      />
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

