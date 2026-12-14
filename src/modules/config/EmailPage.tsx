import { useEffect, useState } from 'react'
import { Mail, Save, Send, Eye, EyeOff, Server, RefreshCw, Wand2, Info } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, EMAIL_RE } from '../shared/fieldErrors'
import { MAIL_PROVIDERS, providerById, providerForHost } from '../../services/mailProviders'


type EmailSettings = {
  smtpHost: string
  smtpPort: string
  username: string
  password: string
  fromEmail: string
  fromName: string
  useTls: boolean
  enabled: boolean
}

type Props = {
  canWrite: boolean
  /** Super Admin also sees the platform (server) email panel */
  isSuperAdmin?: boolean
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

type ServerSettings = Omit<EmailSettings, 'password' | 'smtpPort'> & { smtpPort: number; hasPassword: boolean }

export default function EmailPage({ canWrite, isSuperAdmin, onError, onSuccess }: Props) {
  const [settings, setSettings] = useState<EmailSettings>({
    smtpHost: '',
    smtpPort: '587',
    username: '',
    password: '',
    fromEmail: '',
    fromName: '',
    useTls: true,
    enabled: false,
  })
  const [hasPassword, setHasPassword] = useState(false)   // a password is stored on the server (never sent back)
  const [loading, setLoading]     = useState(true)
  const [showPass, setShowPass]   = useState(false)
  const [testEmail, setTestEmail] = useState('')
  const fe = useFieldErrors(settings)
  const testFe = useFieldErrors({ testEmail })
  const [sending, setSending]     = useState(false)
  const [saving, setSaving]       = useState(false)
  const [saved, setSaved]         = useState(false)
  // Mail provider: picking one (or detecting it from the address) fills in server, port and encryption
  const [providerId, setProviderId] = useState('')
  const [detecting, setDetecting]   = useState(false)
  const [detectNote, setDetectNote] = useState<{ ok: boolean; text: string } | null>(null)

  const fromServer = (s: ServerSettings) => {
    setSettings({ ...s, smtpPort: String(s.smtpPort), password: '' })
    setHasPassword(s.hasPassword)
    setProviderId(providerForHost(s.smtpHost, s.smtpPort)?.id ?? (s.smtpHost ? 'other' : ''))
  }
  useEffect(() => {
    api.get<ServerSettings>('/config/email')
      .then(fromServer)
      .catch(err => onError(err instanceof Error ? err.message : 'Could not load email settings'))
      .finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const update = <K extends keyof EmailSettings>(key: K, value: EmailSettings[K]) => {
    setSettings(s => ({ ...s, [key]: value }))
    setSaved(false)
  }
  const payload = () => ({ ...settings, smtpPort: Number(settings.smtpPort) || 587 })

  const applyProvider = (id: string) => {
    setProviderId(id)
    const p = providerById(id)
    if (!p) return                                   // "Other" — keep what is typed
    setSettings(s => ({ ...s, smtpHost: p.host, smtpPort: String(p.port), useTls: true }))
    setSaved(false)
  }

  /** Look up who hosts the mailbox (MX records) and fill in that provider's server */
  const detectProvider = async () => {
    const email = (settings.username || settings.fromEmail).trim()
    if (!email.includes('@')) { setDetectNote({ ok: false, text: 'Enter your email address first, then press Detect.' }); return }
    setDetecting(true); setDetectNote(null)
    try {
      const r = await api.get<{ domain: string; provider: string | null; mx: string[] }>(`/config/email/detect?email=${encodeURIComponent(email)}`)
      const p = providerById(r.provider)
      if (p) {
        applyProvider(p.id)
        setSettings(s => ({ ...s, username: s.username || email, fromEmail: s.fromEmail || email }))
        setDetectNote({ ok: true, text: `${r.domain} uses ${p.label} — server details filled in.` })
      } else {
        setProviderId('other')
        setDetectNote({ ok: false, text: r.mx.length
          ? `Couldn't recognise ${r.domain}'s mail provider (mail server: ${r.mx[0]}). Choose it from the list, or ask your email provider for its SMTP settings.`
          : `No mail server found for ${r.domain}. Check the address, or choose the provider from the list.` })
      }
    } catch (err) {
      setDetectNote({ ok: false, text: err instanceof Error ? err.message : 'Could not detect the provider' })
    } finally {
      setDetecting(false)
    }
  }
  const provider = providerById(providerId)

  const handleSave = async () => {
    if (!canWrite) { onError('You do not have permission to change email settings'); return }
    const port = Number(settings.smtpPort)
    if (settings.enabled && !fe.validate({
      smtpHost:  !settings.smtpHost.trim() && 'SMTP Host is required.',
      smtpPort:  !!String(settings.smtpPort).trim() && !(Number.isInteger(port) && port > 0 && port <= 65535) && 'Enter a port between 1 and 65535.',
      fromEmail: !settings.fromEmail.trim() ? 'From Email is required.' : !EMAIL_RE.test(settings.fromEmail.trim()) && 'Enter a valid email address.',
    })) return
    setSaving(true)
    try {
      fromServer(await api.put<ServerSettings>('/config/email', payload()))
      setSaved(true)
      onSuccess('Email settings saved')
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not save email settings') }
    finally { setSaving(false) }
  }

  /** Really sends a message with the values on screen (saved password is used if the field is blank) */
  const handleTestEmail = async () => {
    if (!fe.validate({ smtpHost: !settings.smtpHost.trim() && 'Configure SMTP Host before sending a test email.' })) return
    if (!testFe.validate({
      testEmail: !testEmail.trim() ? 'Enter a recipient email address.' : !EMAIL_RE.test(testEmail.trim()) && 'Enter a valid email address.',
    })) return
    setSending(true)
    try {
      const r = await api.post<{ message: string }>('/config/email/test', { ...payload(), to: testEmail.trim() })
      onSuccess(r.message)
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not send the test email') }
    finally { setSending(false) }
  }


  return (
    <div className="coa-page">

      <div className="cfg-tab-panel">
        <div className="cfg-panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <Mail size={18} style={{ color: '#6366f1' }}/>
            <h3 className="cfg-panel-title" style={{ margin: 0 }}>Email (SMTP)</h3>
          </div>
          <p className="cfg-panel-desc">Configure outgoing mail server for system notifications and alerts.</p>
        </div>

        <label className="toggle" style={{ marginBottom: '1.2rem' }}>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={e => update('enabled', e.target.checked)}
            disabled={!canWrite}
          />
          Enable Email Notifications
        </label>

        <div className="em-provider" style={{ opacity: settings.enabled ? 1 : 0.5, pointerEvents: settings.enabled ? 'auto' : 'none' }}>
          <label className="em-provider-field">Your email address
            <input maxLength={255} value={settings.username} placeholder="you@company.com" disabled={!canWrite}
              onChange={e => update('username', e.target.value.trim())}
              onKeyDown={e => { if (e.key === 'Enter') void detectProvider() }}/>
          </label>
          <button type="button" className="coa-btn-outline em-detect" onClick={() => void detectProvider()} disabled={!canWrite || detecting}
            title="Find out who hosts this mailbox and fill in the server details">
            <Wand2 size={14}/> {detecting ? 'Detecting…' : 'Detect'}
          </button>
          <label className="em-provider-field">Mail provider
            <select value={providerId} onChange={e => applyProvider(e.target.value)} disabled={!canWrite}>
              <option value="" disabled>Choose your email provider…</option>
              {MAIL_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
              <option value="other">Other — enter the server details</option>
            </select>
          </label>
        </div>
        {detectNote && <p className={`em-note ${detectNote.ok ? 'em-note--ok' : 'em-note--warn'}`}>{detectNote.text}</p>}
        {provider && (
          <p className="em-note em-note--info"><Info size={13}/> <span><b>{provider.label}:</b> {provider.note}</span></p>
        )}

        <div className="settings-grid" style={{ opacity: settings.enabled ? 1 : 0.5, pointerEvents: settings.enabled ? 'auto' : 'none' }}>
          <label>SMTP Host
            <input maxLength={255} className={fe.cls('smtpHost')}
              value={settings.smtpHost}
              onChange={e => { update('smtpHost', e.target.value); setProviderId(providerForHost(e.target.value, Number(settings.smtpPort))?.id ?? 'other') }}
              placeholder="smtp.gmail.com"
              disabled={!canWrite}
            />
          <FieldError msg={fe.errors.smtpHost}/></label>

          <label>SMTP Port
            <input className={fe.cls('smtpPort')}
              type="number"
              value={settings.smtpPort}
              onChange={e => update('smtpPort', e.target.value)}
              placeholder="587"
              disabled={!canWrite}
            />
          <FieldError msg={fe.errors.smtpPort}/></label>

          <label>SMTP username
            <input maxLength={255}
              value={settings.username}
              onChange={e => update('username', e.target.value)}
              placeholder="you@company.com"
              disabled={!canWrite}
            />
          </label>

          <label>Password
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input maxLength={128}
                type={showPass ? 'text' : 'password'}
                value={settings.password}
                onChange={e => update('password', e.target.value)}
                placeholder={hasPassword ? 'Saved — leave blank to keep' : 'App password / SMTP password'}
                disabled={!canWrite}
                autoComplete="new-password"
                style={{ paddingRight: 36, flex: 1 }}
              />
              <button
                type="button"
                onClick={() => setShowPass(v => !v)}
                style={{ position: 'absolute', right: 8, background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0, display: 'flex' }}
                title={showPass ? 'Hide' : 'Show'}
              >
                {showPass ? <EyeOff size={14}/> : <Eye size={14}/>}
              </button>
            </div>
          </label>

          <label>From Email
            <input maxLength={120} className={fe.cls('fromEmail')}
              value={settings.fromEmail}
              onChange={e => update('fromEmail', e.target.value)}
              placeholder="noreply@company.com"
              disabled={!canWrite}
            />
          <FieldError msg={fe.errors.fromEmail}/></label>

          <label>From Name
            <input maxLength={255}
              value={settings.fromName}
              onChange={e => update('fromName', e.target.value)}
              placeholder="Company Name"
              disabled={!canWrite}
            />
          </label>

          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.useTls}
              onChange={e => update('useTls', e.target.checked)}
              disabled={!canWrite}
            />
            Use TLS/STARTTLS encryption
          </label>
        </div>

        <div style={{ marginTop: '1.5rem', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {canWrite && (
            <button className="coa-btn-primary" onClick={() => void handleSave()} disabled={saving || loading}>
              <Save size={14}/> {saving ? 'Saving…' : 'Save Settings'}
            </button>
          )}
          {saved && <span style={{ fontSize: '0.8rem', color: '#16a34a', fontWeight: 600 }}>✓ Settings saved</span>}
        </div>

        {settings.enabled && (
          <div style={{ marginTop: '1.5rem', paddingTop: '1.25rem', borderTop: '1px solid #e2e8f0' }}>
            <p style={{ fontSize: '0.8rem', fontWeight: 600, color: '#374151', marginBottom: 8 }}>Send Test Email</p>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input maxLength={120}
                style={{ flex: 1, maxWidth: 280 }}
                placeholder="test@example.com"
                className={testFe.cls('testEmail')}
                value={testEmail}
                onChange={e => setTestEmail(e.target.value)}
              />
              <button className="coa-btn-outline" onClick={() => void handleTestEmail()} disabled={sending}>
                <Send size={13}/> {sending ? 'Sending…' : 'Send Test'}
              </button>
            </div>
            <FieldError msg={testFe.errors.testEmail}/>
          </div>
        )}
      </div>

      {isSuperAdmin && <PlatformMailPanel onError={onError} onSuccess={onSuccess}/>}
    </div>
  )
}

/* ─── Platform email (server .env SMTP_* settings) ─────────────────────────────
   Sends sign-up welcome emails (temporary password) and admin password resets.
   Set on the server, not here — this panel shows what the server uses and sends a test. */
type PlatformStatus = { configured: boolean; host: string; port: number; secure: boolean; user: string; hasPassword: boolean; from: string }

function PlatformMailPanel({ onError, onSuccess }: { onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [status, setStatus]   = useState<PlatformStatus | null>(null)
  const [to, setTo]           = useState('')
  const toFe = useFieldErrors({ to })
  const [sending, setSending] = useState(false)
  const [result, setResult]   = useState<{ ok: boolean; text: string } | null>(null)

  const load = () => { api.get<PlatformStatus>('/mail/platform-status').then(setStatus).catch(() => setStatus(null)) }
  useEffect(load, [])

  const send = async () => {
    if (!toFe.validate({ to: !to.trim() ? 'Enter an email address to send the test to.' : !EMAIL_RE.test(to.trim()) && 'Enter a valid email address.' })) return
    setSending(true); setResult(null)
    try {
      const r = await api.post<{ message: string }>('/mail/platform-test', { to: to.trim() })
      setResult({ ok: true, text: `${r.message}. Check the inbox (and the spam folder).` })
      onSuccess(r.message)
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Could not send the test email'
      setResult({ ok: false, text }); onError(text)
    } finally {
      setSending(false)
    }
  }

  const row = (label: string, value: string) => (
    <div style={{ display: 'flex', gap: 12, fontSize: '0.8rem', padding: '3px 0' }}>
      <span style={{ width: 110, color: '#64748b', flexShrink: 0 }}>{label}</span>
      <span style={{ color: '#0f172a', fontWeight: 600, wordBreak: 'break-all' }}>{value}</span>
    </div>
  )

  return (
    <div className="cfg-tab-panel" style={{ marginTop: '1rem' }}>
      <div className="cfg-panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <Server size={18} style={{ color: '#6366f1' }}/>
          <h3 className="cfg-panel-title" style={{ margin: 0 }}>Platform email (server)</h3>
          <button type="button" className="coa-btn-outline" style={{ marginLeft: 'auto', padding: '0.25rem 0.6rem' }} onClick={load} title="Reload status">
            <RefreshCw size={13}/>
          </button>
        </div>
        <p className="cfg-panel-desc">
          Sends sign-up welcome emails (with the temporary password) and password resets for every organisation.
          It uses the <code>SMTP_*</code> settings in the server's <code>.env</code> / <code>.env.backend</code> — change them there and restart the server.
        </p>
      </div>

      {!status ? (
        <p style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Loading…</p>
      ) : (
        <>
          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.3rem 0.7rem', borderRadius: 99, marginBottom: 10,
            fontSize: '0.75rem', fontWeight: 700,
            background: status.configured ? '#ecfdf5' : '#fffbeb', color: status.configured ? '#047857' : '#b45309',
            border: `1px solid ${status.configured ? '#a7f3d0' : '#fde68a'}`,
          }}>
            {status.configured ? '● Configured' : '● Not configured — emails are only written to the server log'}
          </div>
          {status.configured && (
            <div style={{ marginBottom: 12 }}>
              {row('SMTP server', `${status.host}:${status.port} ${status.secure ? '(TLS)' : '(STARTTLS)'}`)}
              {row('Username', status.user || '—')}
              {row('Password', status.hasPassword ? 'Set' : 'Not set')}
              {row('From', status.from)}
            </div>
          )}

          <div style={{ paddingTop: '1rem', borderTop: '1px solid #e2e8f0' }}>
            <p style={{ fontSize: '0.8rem', fontWeight: 600, color: '#374151', marginBottom: 8 }}>Send a test email</p>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input maxLength={255} style={{ flex: 1, maxWidth: 280 }} type="email" placeholder="you@example.com" value={to} className={toFe.cls('to')}
                onChange={e => setTo(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void send() }}/>
              <button className="coa-btn-primary" onClick={() => void send()} disabled={sending || !status.configured}
                title={status.configured ? 'Send a test email with the server settings' : 'Set SMTP_HOST on the server first'}>
                <Send size={13}/> {sending ? 'Sending…' : 'Send test'}
              </button>
            </div>
            <FieldError msg={toFe.errors.to}/>
            {result && (
              <p style={{ marginTop: 10, fontSize: '0.8rem', color: result.ok ? '#047857' : '#b91c1c', lineHeight: 1.5 }}>
                {result.ok ? '✓ ' : '✗ '}{result.text}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
