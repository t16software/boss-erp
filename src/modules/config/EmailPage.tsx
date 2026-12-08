import { useEffect, useState } from 'react'
import { Mail, Save, Send, Eye, EyeOff } from 'lucide-react'
import { api } from '../../services/api'
import { BusinessControlTabs } from '../shared/businessControl'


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
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

type ServerSettings = Omit<EmailSettings, 'password' | 'smtpPort'> & { smtpPort: number; hasPassword: boolean }

export default function EmailPage({ canWrite, onError, onSuccess }: Props) {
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
  const [sending, setSending]     = useState(false)
  const [saving, setSaving]       = useState(false)
  const [saved, setSaved]         = useState(false)

  const fromServer = (s: ServerSettings) => {
    setSettings({ ...s, smtpPort: String(s.smtpPort), password: '' })
    setHasPassword(s.hasPassword)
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

  const handleSave = async () => {
    if (!canWrite) { onError('You do not have permission to change email settings'); return }
    if (settings.enabled) {
      if (!settings.smtpHost.trim()) { onError('SMTP Host is required'); return }
      if (!settings.fromEmail.trim()) { onError('From Email is required'); return }
    }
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
    if (!testEmail.trim()) { onError('Enter a recipient email address'); return }
    if (!settings.smtpHost.trim()) { onError('Configure SMTP Host before sending a test email'); return }
    setSending(true)
    try {
      const r = await api.post<{ message: string }>('/config/email/test', { ...payload(), to: testEmail.trim() })
      onSuccess(r.message)
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not send the test email') }
    finally { setSending(false) }
  }


  return (
    <div className="coa-page">
      <BusinessControlTabs/>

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

        <div className="settings-grid" style={{ opacity: settings.enabled ? 1 : 0.5, pointerEvents: settings.enabled ? 'auto' : 'none' }}>
          <label>SMTP Host
            <input
              value={settings.smtpHost}
              onChange={e => update('smtpHost', e.target.value)}
              placeholder="smtp.gmail.com"
              disabled={!canWrite}
            />
          </label>

          <label>SMTP Port
            <input
              type="number"
              value={settings.smtpPort}
              onChange={e => update('smtpPort', e.target.value)}
              placeholder="587"
              disabled={!canWrite}
            />
          </label>

          <label>Username / Email
            <input
              value={settings.username}
              onChange={e => update('username', e.target.value)}
              placeholder="you@company.com"
              disabled={!canWrite}
            />
          </label>

          <label>Password
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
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
            <input
              value={settings.fromEmail}
              onChange={e => update('fromEmail', e.target.value)}
              placeholder="noreply@company.com"
              disabled={!canWrite}
            />
          </label>

          <label>From Name
            <input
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
              <input
                style={{ flex: 1, maxWidth: 280 }}
                placeholder="test@example.com"
                value={testEmail}
                onChange={e => setTestEmail(e.target.value)}
              />
              <button className="coa-btn-outline" onClick={() => void handleTestEmail()} disabled={sending}>
                <Send size={13}/> {sending ? 'Sending…' : 'Send Test'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
