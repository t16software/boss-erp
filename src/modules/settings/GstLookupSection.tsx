/**
 * Finance & Tax → GST number lookup — the platform's Super Admin sets the Sandbox.co.in key once; every
 * organisation can then fill a customer from its GSTIN (services/gstLookup.ts). The secret is never shown again.
 */
import { useEffect, useState } from 'react'
import { BadgeCheck, KeyRound, Loader2 } from 'lucide-react'
import { getPlatformGstLookup, savePlatformGstLookup, testPlatformGstLookup, type PlatformGstLookup } from '../../services/gstLookup'
import { useLatest } from '../../services/useLatest'

export default function GstLookupSection({ onSuccess, onError }: { onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [s, setS] = useState<PlatformGstLookup | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [environment, setEnvironment] = useState<'live' | 'test'>('live')
  const [apiKey, setApiKey] = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [busy, setBusy] = useState<'' | 'save' | 'test'>('')
  const [test, setTest] = useState('')

  const take = (r: PlatformGstLookup) => { setS(r); setEnabled(r.enabled); setEnvironment(r.environment); setApiKey(''); setApiSecret('') }
  // Loaded once — not again after a toast, which would wipe a key being typed
  const onErrorRef = useLatest(onError)
  useEffect(() => { getPlatformGstLookup().then(take).catch(e => onErrorRef.current(e instanceof Error ? e.message : 'Could not load the GST lookup settings.')) }, [onErrorRef])

  const save = async () => {
    setBusy('save')
    try {
      take(await savePlatformGstLookup({ enabled, environment, ...(apiKey.trim() ? { apiKey } : {}), ...(apiSecret.trim() ? { apiSecret } : {}) }))
      onSuccess('GST number lookup saved.')
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy('') }
  }
  const runTest = async () => {
    setBusy('test'); setTest('')
    try {
      const r = await testPlatformGstLookup()
      setTest(`Working — ${r.gstin}: ${r.legalName} (${r.status || 'status unknown'}).`)
    } catch (e) { setTest(e instanceof Error ? e.message : 'The test failed.') } finally { setBusy('') }
  }
  const remove = async () => {
    setBusy('save')
    try { take(await savePlatformGstLookup({ clearKeys: true })); onSuccess('GST lookup key removed — the lookup is off.') }
    catch (e) { onError(e instanceof Error ? e.message : 'Could not remove.') } finally { setBusy('') }
  }

  if (!s) return null
  return (
    <section className="settings-section">
      <div className="settings-section-header">
        <BadgeCheck size={15}/>
        <span>GST number lookup <small style={{ fontWeight: 500, color: '#64748b' }}>· platform — every organisation</small></span>
      </div>
      <p className="settings-hint" style={{ margin: '0 0 0.8rem', fontSize: '0.8rem', color: '#64748b' }}>
        Lets every organisation fill a new customer's name, address and state from their GSTIN ("Fetch details" on the customer form).
        Uses your Sandbox.co.in account (console.sandbox.co.in → API keys); each new GSTIN is one paid lookup, and an answer is reused for 30 days.
      </p>
      <div className="settings-grid-2">
        <label className="settings-field">
          <span>Lookup</span>
          <select value={enabled ? 'on' : 'off'} onChange={e => setEnabled(e.target.value === 'on')}>
            <option value="off">Off</option><option value="on">On — show "Fetch details"</option>
          </select>
        </label>
        <label className="settings-field">
          <span>Sandbox environment</span>
          <select value={environment} onChange={e => setEnvironment(e.target.value as 'live' | 'test')}>
            <option value="live">Live (real GST records)</option><option value="test">Test (sample answers, for trying out)</option>
          </select>
        </label>
        <label className="settings-field">
          <span><KeyRound size={12}/> API key {s.hasKey && <small style={{ color: '#64748b' }}>· saved {s.apiKeyHint}</small>}</span>
          <input className="mono" value={apiKey} onChange={e => setApiKey(e.target.value)} maxLength={200} autoComplete="off"
            placeholder={s.hasKey ? 'Leave blank to keep the saved key' : 'key_live_…'}/>
        </label>
        <label className="settings-field">
          <span><KeyRound size={12}/> API secret {s.hasSecret && <small style={{ color: '#64748b' }}>· saved (hidden)</small>}</span>
          <input className="mono" type="password" value={apiSecret} onChange={e => setApiSecret(e.target.value)} maxLength={300} autoComplete="new-password"
            placeholder={s.hasSecret ? 'Leave blank to keep the saved secret' : 'secret_live_…'}/>
        </label>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.8rem' }}>
        <button type="button" className="coa-btn-primary" onClick={() => void save()} disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
        <button type="button" className="coa-btn-outline" onClick={() => void runTest()} disabled={!!busy || !s.enabled}
          title={s.enabled ? 'Look up the GST portal\'s sample GSTIN with the saved key' : 'Save the key with the lookup On first'}>
          {busy === 'test' ? <Loader2 size={13}/> : null} Test the saved key
        </button>
        {(s.hasKey || s.hasSecret) && <button type="button" className="coa-btn-outline" style={{ color: '#b91c1c' }} onClick={() => void remove()} disabled={!!busy}>Remove key</button>}
        <span style={{ fontSize: '0.76rem', color: '#64748b', marginLeft: 'auto' }}>
          This month: {s.usage.api} paid lookups · {s.usage.cache} from saved answers{s.usage.failed ? ` · ${s.usage.failed} failed` : ''}
        </span>
      </div>
      {test && <p style={{ margin: '0.6rem 0 0', fontSize: '0.8rem', color: test.startsWith('Working') ? '#047857' : '#b91c1c' }}>{test}</p>}
    </section>
  )
}
