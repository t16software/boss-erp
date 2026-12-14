/**
 * Settings → Company Profile → Sign-in addresses.
 * Each organisation signs in at <subdomain>.<base domain> with its own logo and name.
 *   Super Admin  — sees every organisation and changes its subdomain (PUT /api/tenants/:id).
 *   Everyone else — sees their own organisation's address, to share with their team.
 */
import { useEffect, useMemo, useState } from 'react'
import { Globe, Copy, Check, Save, Search } from 'lucide-react'
import { api } from '../../services/api'
import { loadHostBranding } from '../../services/branding'
import type { Tenant } from '../../types'

const PLATFORM_ID = 1

type Props = {
  tenants: Tenant[]
  activeTenantId: number
  isSuperAdmin: boolean
  onSaved: (t: Tenant) => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

/** demo → https://demo.bosserp.com, or http://demo.localhost:3000 in development */
function addressFor(sub: string, baseDomain: string | null) {
  if (baseDomain) return `https://${sub}.${baseDomain}`
  const { protocol, port } = window.location
  return `${protocol}//${sub}.localhost${port ? `:${port}` : ''}`
}
const clean = (v: string) => v.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40)

export default function SignInAddressSection({ tenants, activeTenantId, isSuperAdmin, onSaved, onSuccess, onError }: Props) {
  const [baseDomain, setBaseDomain] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [savingId, setSavingId] = useState<number | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  useEffect(() => { loadHostBranding().then(b => setBaseDomain(b.baseDomain)) }, [])

  const orgs = useMemo(() => {
    const list = isSuperAdmin ? tenants.filter(t => t.id !== PLATFORM_ID) : tenants.filter(t => t.id === activeTenantId)
    const q = query.trim().toLowerCase()
    return [...list]
      .filter(t => !q || [t.name, t.code, t.subdomain ?? ''].some(s => s.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [tenants, activeTenantId, isSuperAdmin, query])

  // The platform organisation itself signs in on the main domain — nothing to show for it
  if (!isSuperAdmin && activeTenantId === PLATFORM_ID) return null

  const copy = (url: string) => {
    navigator.clipboard?.writeText(url)
      .then(() => { setCopied(url); setTimeout(() => setCopied(null), 1800) })
      .catch(() => { /* clipboard blocked — the address is on screen */ })
  }

  const save = async (t: Tenant) => {
    const sub = clean(drafts[t.id] ?? t.subdomain ?? '')
    if (sub === (t.subdomain ?? '')) return
    if (!sub && !window.confirm(`Remove ${t.name}'s own address? Its people will sign in on the main page instead.`)) return
    setSavingId(t.id)
    try {
      const updated = await api.put<Tenant>(`/tenants/${t.id}`, { subdomain: sub || null })
      onSaved({ ...t, ...updated })
      setDrafts(d => { const n = { ...d }; delete n[t.id]; return n })
      onSuccess(sub ? `${t.name} now signs in at ${addressFor(sub, baseDomain).replace(/^https?:\/\//, '')}` : `Removed ${t.name}'s own address`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not change the subdomain')
    } finally {
      setSavingId(null)
    }
  }

  return (
    <section className="settings-section">
      <div className="settings-section-header">
        <Globe size={15}/>
        <span>{isSuperAdmin ? 'Sign-in addresses' : 'Your sign-in address'}</span>
      </div>
      <p className="sia-intro">
        {isSuperAdmin
          ? <>Each organisation signs in at its own address, showing its logo and name. Only its own people can sign in there.
              {!baseDomain && <> Set <code>APP_BASE_DOMAIN</code> on the server to use your real domain — until then addresses use <code>localhost</code>.</>}</>
          : 'Share this link with your team. The sign-in page shows your logo and name, and only your organisation’s people can sign in there.'}
      </p>

      {isSuperAdmin && (
        <div className="sia-search">
          <Search size={14}/>
          <input maxLength={100} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search organisation, code or subdomain"/>
        </div>
      )}

      <div className="sia-list">
        {orgs.length === 0 && <p className="sia-empty">{query ? 'No organisation matches your search.' : 'No organisations yet.'}</p>}
        {orgs.map(t => {
          const current = t.subdomain ?? ''
          const draft = drafts[t.id] ?? current
          const changed = clean(draft) !== current
          const url = current ? addressFor(current, baseDomain) : ''
          return (
            <div key={t.id} className="sia-row">
              <div className="sia-org">
                <strong>{t.name}</strong>
                <span>{t.code}{t.status !== 'Active' && <em className="sia-suspended"> · Suspended</em>}</span>
              </div>
              {isSuperAdmin ? (
                <div className="sia-edit">
                  <div className="sia-input">
                    <input value={draft} maxLength={40} placeholder="subdomain" aria-label={`Subdomain for ${t.name}`}
                      onChange={e => setDrafts(d => ({ ...d, [t.id]: clean(e.target.value) }))}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void save(t) } }}/>
                    <span>.{baseDomain ?? 'localhost'}</span>
                  </div>
                  <button type="button" className="coa-btn-primary" disabled={!changed || savingId === t.id} onClick={() => void save(t)}>
                    <Save size={13}/> {savingId === t.id ? 'Saving…' : 'Save'}
                  </button>
                </div>
              ) : null}
              <div className="sia-url">
                {url ? (
                  <>
                    <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, '')}</a>
                    <button type="button" className="sia-copy" onClick={() => copy(url)} title="Copy address">
                      {copied === url ? <><Check size={12}/> Copied</> : <><Copy size={12}/> Copy</>}
                    </button>
                  </>
                ) : <span className="sia-none">No own address — signs in on the main page</span>}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
