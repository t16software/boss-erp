import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, ChevronLeft, ChevronRight, X, Building2, Settings2, PauseCircle, Maximize2, Minimize2, ArrowLeft, Pencil, Check, Globe, Copy, UserCog, LogIn } from 'lucide-react'
import type { ModuleKey, Plan, Tenant } from '../../types'
import * as TenantService from '../../services/tenant.service'
import TenantConfigPage, { type ModuleItem } from './TenantConfigPage'
import { loadHostBranding } from '../../services/branding'
import { api, setToken, clearSessionData } from '../../services/api'
import { useFieldErrors, FieldError, GST_RE, EMAIL_RE } from '../shared/fieldErrors'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
import { ConfigFilePicker, importConfig, summaryText, NewPasswords, type ConfigFile, type NewUserPassword } from './TenantConfigFile'
import { failed, type SyncResult } from '../../services/syncResult'
import { codeFromName } from '../../services/autoCode'

const TIMEZONES = ['Asia/Kolkata', 'America/New_York', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore', 'America/Los_Angeles', 'Europe/Berlin', 'Asia/Tokyo']
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'CAD', 'AUD']

type FormDraft = Omit<Tenant, 'id' | 'createdAt' | 'moduleOverrides'>
const EMPTY_FORM: FormDraft = {
  code: '', name: '', currency: 'INR', timezone: 'Asia/Kolkata', gstNo: '', status: 'Active', subdomain: '', planId: null,
}
/** Subdomain suggested from the code: ACME CORP → acme-corp */
const suggestSub = (code: string) => code.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
const SUB_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/

type Props = {
  tenants: Tenant[]
  /** onCreated: called with the saved row when a tenant was added */
  onUpdate: (tenants: Tenant[], onCreated?: (saved: Tenant) => void) => void | Promise<SyncResult>
  /** Load the tenant list again from the server (e.g. after a config import changed a company profile) */
  onReload?: () => void
  canWrite: boolean
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  /** Modules available for per-tenant config (excludes platform-only modules) */
  allModules: ModuleItem[]
  defaultModules: Record<ModuleKey, boolean>
  globalModules?: Record<ModuleKey, boolean>
  lockedModules: readonly ModuleKey[]
}

export default function TenantsPage({ tenants, onUpdate, onReload, canWrite, onError, onSuccess, allModules, defaultModules, globalModules, lockedModules }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [search, setSearch]       = useState('')
  const [statusFilter, setStatus] = useState<Tenant['status'] | 'All'>('All')
  const [page, setPage]           = useState(1)
  const [showForm, setShowForm]   = useState(false)
  const [form, setForm]           = useState<FormDraft>({ ...EMPTY_FORM })
  /** The organisation's first Admin — created with the tenant (temporary password emailed and shown once) */
  const [admin, setAdmin]         = useState({ name: '', email: '' })
  const [adminShown, setAdminShown] = useState<{ tenant: string; email: string; password?: string; more?: NewUserPassword[] } | null>(null)
  const [pwCopied, setPwCopied]   = useState(false)
  const fe = useFieldErrors({ ...form, adminName: admin.name, adminEmail: admin.email })
  const [configTenant, setConfigTenant] = useState<Tenant | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<Tenant | null>(null)
  const [formFullPage, setFormFullPage] = useState(false)
  /** Optional config file (company, products, customers, templates) imported once the tenant exists */
  const [configFile, setConfigFile] = useState<ConfigFile | null>(null)
  const pickConfig = (f: ConfigFile | null) => {
    setConfigFile(f)
    // Company name / GSTIN from the file fill the form fields that are still empty
    const c = f?.data.company as { name?: unknown; gstNo?: unknown } | undefined
    if (c) setForm(p => ({
      ...p,
      name: p.name.trim() || (typeof c.name === 'string' ? c.name.slice(0, 120) : ''),
      gstNo: p.gstNo.trim() || (typeof c.gstNo === 'string' ? c.gstNo.toUpperCase().slice(0, 15) : ''),
    }))
  }

  useEffect(() => { setPage(1) }, [search, statusFilter])
  // Plans — every Active plan, private ones (e.g. Angel) included: the list's Plan column and a new organisation's plan
  const [plans, setPlans] = useState<Plan[]>([])
  useEffect(() => {
    api.get<Plan[]>('/plans/available').then(p => setPlans(Array.isArray(p) ? p : [])).catch(() => setPlans([]))
  }, [])
  // Base domain for showing sign-in addresses (acme.<base>); localhost until APP_BASE_DOMAIN is set
  const [baseDomain, setBaseDomain] = useState('localhost')
  useEffect(() => { loadHostBranding().then(b => setBaseDomain(b.baseDomain ?? 'localhost')) }, [])
  const addressUrl = (sub: string) => baseDomain === 'localhost'
    ? `${window.location.protocol}//${sub}.localhost${window.location.port ? ':' + window.location.port : ''}`
    : `https://${sub}.${baseDomain}`

  // Inline edit of an organisation's sign-in address (subdomain) — checked and saved by the server
  const [subEdit, setSubEdit] = useState<{ id: number; value: string } | null>(null)
  const [subSaving, setSubSaving] = useState(false)
  const saveSubdomain = async (t: Tenant) => {
    if (!subEdit) return
    const sub = subEdit.value.trim()
    if (sub === (t.subdomain ?? '')) { setSubEdit(null); return }
    if (!sub && !window.confirm(`Remove ${t.name}'s own address? Its people will sign in on the main page instead.`)) return
    setSubSaving(true)
    try {
      const saved = await api.put<Tenant>(`/tenants/${t.id}`, { subdomain: sub || null })
      onUpdate(tenants.map(x => x.id === t.id ? { ...x, subdomain: saved.subdomain ?? null } : x))
      onSuccess(saved.subdomain ? `${t.name} now signs in at ${saved.subdomain}.${baseDomain}` : `Removed ${t.name}'s own address`)
      setSubEdit(null)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not change the subdomain')
    } finally {
      setSubSaving(false)
    }
  }

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return TenantService.listTenants(tenants).filter(t =>
      (statusFilter === 'All' || t.status === statusFilter) &&
      (q === '' || t.code.toLowerCase().includes(q) || t.name.toLowerCase().includes(q) || t.gstNo.toLowerCase().includes(q) || (t.subdomain ?? '').includes(q))
    ).sort((a, b) => a.name.localeCompare(b.name))
  }, [tenants, search, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const openAdd = () => {
    setForm({ ...EMPTY_FORM })
    setAdmin({ name: '', email: '' })
    setConfigFile(null)
    fe.reset()
    setFormFullPage(false)
    setShowForm(true)
  }

  const closeForm = () => { setShowForm(false); setFormFullPage(false) }

  // Sign in to an organisation as platform support: work in it as its Admin, install / manage its extensions
  const [entering, setEntering] = useState<number | null>(null)
  const enterTenant = async (t: Tenant) => {
    setEntering(t.id)
    try {
      const r = await api.post<{ token: string }>(`/tenants/${t.id}/enter`, {})
      clearSessionData()   // nothing of the previous identity carries over
      setToken(r.token)
      window.location.assign('/')
    } catch (err) {
      onError(err instanceof Error ? err.message : `Could not sign in to ${t.name}`)
      setEntering(null)
    }
  }

  const handleSave = async () => {
    // Empty = the server makes one from the code
    const sub = (form.subdomain ?? '').trim()
    if (!fe.validate({
      code:      !form.code.trim() && 'Tenant code is required.',
      name:      !form.name.trim() && 'Company name is required.',
      subdomain: !!sub && (!SUB_RE.test(sub) ? 'Subdomain must be 3–40 letters, numbers or hyphens, and cannot start or end with a hyphen.'
        : tenants.some(t => (t.subdomain ?? '').toLowerCase() === sub) && `Subdomain "${sub}" is already used by another organisation.`),
      gstNo:     !!form.gstNo.trim() && !GST_RE.test(form.gstNo.trim().toUpperCase()) && 'GST must be 15-char format (e.g. 33AABCS0001N1ZU).',
      adminName:  !admin.name.trim() && 'Admin name is required.',
      adminEmail: !admin.email.trim() ? 'Admin email is required — they sign in with it.' : !EMAIL_RE.test(admin.email.trim()) && 'Enter a valid email address.',
    })) return
    // The server creates the tenant, its database (with the main branch) and this Admin together
    const draft = { ...form, subdomain: sub || null, admin: { name: admin.name.trim(), email: admin.email.trim().toLowerCase() } } as Omit<Tenant, 'id' | 'createdAt'>
    const result = TenantService.addTenant(tenants, draft)
    if (!result.ok) {
      if (/already exists/i.test(result.error)) fe.setErrors({ code: result.error })
      else onError(result.error)
      return
    }
    const file = configFile
    const res = await onUpdate(result.data, saved => {
      const made = (saved as Tenant & { adminUser?: { email: string; tempPassword?: string } }).adminUser
      if (made) setAdminShown({ tenant: saved.name, email: made.email, password: made.tempPassword })
      if (!file) { onReload?.(); return }
      importConfig(saved.id, file.data)
        .then(r => {
          onSuccess(`"${saved.name}" set up from ${file.name}${r.summary ? ` — ${summaryText(r.summary)}` : ''}`)
          // Users created by the file: their temporary passwords join the admin's in the dialog
          const more = r.summary?.users?.passwords ?? []
          if (more.length) setAdminShown(s => s ? { ...s, more } : { tenant: saved.name, email: '', more })
        })
        .catch((err: unknown) => {
          const details = (err as { details?: string[] }).details
          onError(`Tenant "${saved.name}" was added, but ${file.name} was not imported: ${err instanceof Error ? err.message : 'import failed'}`
            + (details?.length ? ` ${details.slice(0, 3).join(' ')}` : '') + ' Fix the file and import it from Configure → Config file.')
        })
        .finally(() => onReload?.())   // fresh rows from the server (profile from the file, no admin details kept)
    })
    // Refused by the server (e.g. the admin's email is already used): the form stays open with everything typed
    if (failed(res)) {
      if (/email/i.test(res)) fe.setErrors({ adminEmail: res })
      else if (/subdomain/i.test(res)) fe.setErrors({ subdomain: res })
      else if (/code/i.test(res)) fe.setErrors({ code: res })
      return
    }
    onSuccess(`Tenant "${form.name}" added`)
    closeForm()
  }

  const handleSuspend = async () => {
    if (!suspendTarget) return
    const updated = tenants.map(t =>
      t.id === suspendTarget.id ? { ...t, status: 'Suspended' as const } : t
    )
    const res = await onUpdate(updated)
    if (failed(res)) return   // the server's message is shown; the tenant stays as it was
    onSuccess(`Tenant "${suspendTarget.name}" suspended`)
    setSuspendTarget(null)
  }

  const set = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) =>
    setForm(p => ({ ...p, [k]: v }))

  const summary = useMemo(() => ({
    total: tenants.length,
    active: tenants.filter(t => t.status === 'Active').length,
  }), [tenants])

  // Show config page when a tenant is selected
  if (configTenant) {
    return (
      <TenantConfigPage
        key={configTenant.id}
        tenant={tenants.find(t => t.id === configTenant.id) ?? configTenant}
        tenants={tenants}
        allModules={allModules}
        defaultModules={defaultModules}
        globalModules={globalModules}
        lockedModules={lockedModules}
        onUpdate={onUpdate}
        onReload={onReload}
        onSuccess={onSuccess}
        onError={onError}
        onBack={() => setConfigTenant(null)}
      />
    )
  }

  return (
    <div className="module-card">

      {/* ── Summary strip ──────────────────────────────────────────── */}
      <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
          <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
          <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
            <strong style={{ color: '#1e293b' }}>{summary.total}</strong>
            <span style={{ color: '#6b7280', fontWeight: 400 }}> tenant{summary.total !== 1 ? 's' : ''}</span>
          </span>
          <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
          <span className="tab-count-badge tab-count-green">✓ {summary.active} active</span>
          {summary.total - summary.active > 0 && (
            <span className="tab-count-badge tab-count-amber">{summary.total - summary.active} suspended</span>
          )}
        </div>

      {/* ── Toolbar ────────────────────────────────────────────────── */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon" />
          <input maxLength={100}
            className="coa-search"
            placeholder="Search code, name, GST, subdomain..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <select
          className="coa-filter-select"
          value={statusFilter}
          onChange={e => setStatus(e.target.value as typeof statusFilter)}
        >
          <option value="All">All Status</option>
          <option value="Active">Active</option>
          <option value="Suspended">Suspended</option>
        </select>
        {canWrite && (
          <button className="coa-btn-primary" onClick={openAdd}>
            <Plus size={14} /> Add Tenant
          </button>
        )}
      </div>

      {/* ── Table ──────────────────────────────────────────────────── */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Company Name</th>
              <th>Currency</th>
              <th>Timezone</th>
              <th>Sign-in address</th>
              <th>GST No.</th>
              <th>Plan</th>
              <th>Status</th>
              <th>Created</th>
              <th style={{ width: 80 }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 ? (
              <tr>
                <td colSpan={10} className="coa-empty-row">
                  <Building2 size={28} style={{ opacity: 0.3, marginBottom: 6 }} /><br />No tenants found.
                </td>
              </tr>
            ) : paged.map(t => (
              <tr key={t.id}>
                <td><span className="coa-code">{t.code}</span></td>
                <td style={{ fontWeight: 500 }}>
                  {t.name}
                </td>
                <td>{t.currency}</td>
                <td style={{ fontSize: '0.77rem', color: '#475569' }}>{t.timezone}</td>
                <td className="tn-addr">
                  {t.id === 1 ? (
                    <span className="tn-addr-main"><Globe size={12}/> Main domain</span>
                  ) : subEdit?.id === t.id ? (
                    <div className="tn-addr-edit">
                      <div className="tn-addr-input">
                        <input autoFocus value={subEdit.value} maxLength={40} placeholder="subdomain" aria-label={`Subdomain for ${t.name}`}
                          onChange={e => setSubEdit({ id: t.id, value: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })}
                          onKeyDown={e => { if (e.key === 'Enter') void saveSubdomain(t); if (e.key === 'Escape') setSubEdit(null) }} />
                        <span>.{baseDomain}</span>
                      </div>
                      <button type="button" className="tn-addr-btn tn-addr-btn--ok" disabled={subSaving} onClick={() => void saveSubdomain(t)} title="Save"><Check size={13}/></button>
                      <button type="button" className="tn-addr-btn" disabled={subSaving} onClick={() => setSubEdit(null)} title="Cancel"><X size={13}/></button>
                    </div>
                  ) : (
                    <div className="tn-addr-view">
                      {t.subdomain
                        ? <a href={addressUrl(t.subdomain)} target="_blank" rel="noreferrer">{t.subdomain}.{baseDomain}</a>
                        : <span className="tn-addr-none">Not set</span>}
                      {canWrite && (
                        <button type="button" className="tn-addr-btn" title="Change sign-in address"
                          onClick={() => setSubEdit({ id: t.id, value: t.subdomain ?? '' })}><Pencil size={12}/></button>
                      )}
                    </div>
                  )}
                </td>
                <td style={{ fontFamily: 'monospace', fontSize: '0.78rem' }}>{t.gstNo || '—'}</td>
                <td style={{ fontSize: '0.8rem' }}>{t.id === 1 ? <span style={{ color: '#94a3b8' }}>Platform</span> : plans.find(p => p.id === t.planId)?.name ?? <span style={{ color: '#b45309', fontWeight: 600 }}>No plan</span>}</td>
                <td>
                  <span className={`badge ${t.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{t.status}</span>
                </td>
                <td style={{ color: '#94a3b8', fontSize: '0.77rem' }}>{t.createdAt ? new Date(t.createdAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: '2-digit' }) : '—'}</td>
                <td>
                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <button
                      className="tc-configure-btn"
                      title="Configure tenant"
                      onClick={() => setConfigTenant(t)}
                    >
                      <Settings2 size={13} /> Configure
                    </button>
                    {canWrite && t.id !== 1 && (
                      <button className="tc-configure-btn tc-enter-btn" title={`Sign in to ${t.name} as its Admin (platform support)`}
                        disabled={entering !== null} onClick={() => void enterTenant(t)}>
                        <LogIn size={13} /> {entering === t.id ? 'Signing in…' : 'Sign in'}
                      </button>
                    )}
                    {canWrite && t.status === 'Active' && (
                      <button
                        className="coa-btn-danger-sm"
                        title="Suspend tenant"
                        onClick={() => setSuspendTarget(t)}
                      >
                        <PauseCircle size={13} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Pagination ─────────────────────────────────────────────── */}
      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">
            {filtered.length === 0 ? 'No tenants' : `Showing ${(page-1)*pageSize+1}\u2013${Math.min(page*pageSize, filtered.length)} of ${filtered.length}`}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" disabled={page === 1} onClick={() => setPage(1)}>«</button>
          <button className="coa-pg-btn" disabled={page === 1} onClick={() => setPage(p => p - 1)}>
            <ChevronLeft size={14} />
          </button>
          <span className="coa-page-info" style={{ padding: '0 0.4rem' }}>Page {page} of {totalPages}</span>
          <button className="coa-pg-btn" disabled={page === totalPages} onClick={() => setPage(p => p + 1)}>
            <ChevronRight size={14} />
          </button>
          <button className="coa-pg-btn" disabled={page === totalPages} onClick={() => setPage(totalPages)}>»</button>
        </div>
      </div>

      {/* ── Add Tenant Modal ───────────────────────────────────────── */}
      {showForm && (() => {
        const formBody = (
          <div className="coa-modal-body">
            <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
              <label className="coa-label">
                Tenant Code <span className="req">*</span>
                <input maxLength={20}
                  className={fe.cls('code', 'coa-input')}
                  value={form.code}
                  onChange={e => {
                    const code = e.target.value.toUpperCase()
                    // Keep the suggested subdomain in step with the code until it is edited by hand
                    setForm(p => ({ ...p, code, subdomain: !p.subdomain || p.subdomain === suggestSub(p.code) ? suggestSub(code) : p.subdomain }))
                  }}
                  placeholder="e.g. ACME"
                />
              <FieldError msg={fe.errors.code}/></label>
              <label className="coa-label">
                Sign-in address (subdomain)
                <input className={fe.cls('subdomain', 'coa-input')} value={form.subdomain ?? ''} maxLength={40} placeholder="e.g. acme"
                  onChange={e => set('subdomain', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
                <small style={{ color: '#64748b', fontWeight: 400 }}>
                  {form.subdomain ? <>Signs in at <b>{form.subdomain}.{baseDomain}</b></> : 'Leave empty to make one from the code'}
                </small>
              <FieldError msg={fe.errors.subdomain}/></label>
              <label className="coa-label">
                Company Name <span className="req">*</span>
                <input maxLength={120} className={fe.cls('name', 'coa-input')} value={form.name} onChange={e => {
                  // A new organisation's code follows its name until it is typed over (and the subdomain follows the code)
                  const name = e.target.value, taken = tenants.map(t => t.code)
                  setForm(p => {
                    if (p.code && p.code !== codeFromName(p.name, taken, 6)) return { ...p, name }
                    const code = codeFromName(name, taken, 6)
                    return { ...p, name, code, subdomain: !p.subdomain || p.subdomain === suggestSub(p.code) ? suggestSub(code) : p.subdomain }
                  })
                }} placeholder="Company name" />
              <FieldError msg={fe.errors.name}/></label>
              <label className="coa-label">
                Currency
                <select className="coa-input" value={form.currency} onChange={e => set('currency', e.target.value)}>
                  {CURRENCIES.map(c => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="coa-label">
                Timezone
                <select className="coa-input" value={form.timezone} onChange={e => set('timezone', e.target.value)}>
                  {TIMEZONES.map(tz => <option key={tz}>{tz}</option>)}
                </select>
              </label>
              <label className="coa-label">
                GST No.
                <input maxLength={15} className={fe.cls('gstNo', 'coa-input')} value={form.gstNo} onChange={e => set('gstNo', e.target.value)} placeholder="GSTIN (optional)" />
              <FieldError msg={fe.errors.gstNo}/></label>
              <label className="coa-label">
                Plan
                <select className="coa-input" value={form.planId ?? ''} onChange={e => set('planId', e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Select plan</option>
                  {plans.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {Number(p.monthlyPrice) > 0 ? `${p.currency} ${Number(p.monthlyPrice).toLocaleString('en-IN')}/mo` : 'Free'}{p.isPlatform ? '' : ' (private)'}
                    </option>
                  ))}
                </select>
              </label>
              <label className="coa-label">
                Status
                <select className="coa-input" value={form.status} onChange={e => set('status', e.target.value as Tenant['status'])}>
                  <option>Active</option>
                  <option>Suspended</option>
                </select>
              </label>
            </div>
            <div className="tn-admin">
              <div className="tn-admin-head"><UserCog size={14}/> First admin user</div>
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label className="coa-label">
                  Name <span className="req">*</span>
                  <input maxLength={120} className={fe.cls('adminName', 'coa-input')} value={admin.name} placeholder="e.g. Ravi Kumar"
                    onChange={e => setAdmin(a => ({ ...a, name: e.target.value }))}/>
                <FieldError msg={fe.errors.adminName}/></label>
                <label className="coa-label">
                  Email (sign-in) <span className="req">*</span>
                  <input maxLength={200} type="email" className={fe.cls('adminEmail', 'coa-input')} value={admin.email} placeholder="admin@company.com"
                    onChange={e => setAdmin(a => ({ ...a, email: e.target.value }))}/>
                <FieldError msg={fe.errors.adminEmail}/></label>
              </div>
              <small className="tn-admin-hint">A temporary password is emailed to them and shown once after saving; they set their own at first sign-in.</small>
            </div>
            <ConfigFilePicker value={configFile} onChange={pickConfig}/>
          </div>
        )

        const formFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeForm}>Cancel</button>
            <button className="coa-btn-primary" onClick={handleSave}>Add Tenant</button>
          </div>
        )

        if (formFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>Add Tenant</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setFormFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{formBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{formFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(560px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <span className="coa-form-title">Add Tenant</span>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title="Expand" onClick={() => setFormFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeForm}><X size={16}/></button>
                </div>
              </div>
              {formBody}
              {formFooter}
            </div>
          </div>
        )
      })()}
      {/* ── New tenant's admin: temporary password, shown once ─────── */}
      {adminShown && (
        <div className="coa-modal-backdrop">
          <div className="coa-modal" style={{ width: 'min(440px,95vw)' }} role="dialog" aria-modal="true" aria-label="Admin account created">
            <div className="coa-modal-header"><span className="coa-form-title">Admin account created</span></div>
            <div className="coa-modal-body tu-form">
              {adminShown.email && <p style={{ margin: 0 }}>
                <b>{adminShown.email}</b> is the Admin of <b>{adminShown.tenant}</b>.
                {adminShown.password ? ' The temporary password has been emailed to them. If email isn\'t set up, share it yourself — it is shown only once.' : ''}
              </p>}
              {adminShown.password && (
                <div className="tu-pw">
                  <code>{adminShown.password}</code>
                  <button className="coa-btn-outline" onClick={() => { navigator.clipboard?.writeText(adminShown.password!).then(() => { setPwCopied(true); setTimeout(() => setPwCopied(false), 1500) }).catch(() => {}) }}>
                    {pwCopied ? <><Check size={13}/> Copied</> : <><Copy size={13}/> Copy</>}
                  </button>
                </div>
              )}
              {adminShown.more && <NewPasswords list={adminShown.more}/>}
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-primary" onClick={() => { setAdminShown(null); setPwCopied(false) }}>Done</button>
            </div>
          </div>
        </div>
      )}
      {/* ── Suspend Confirm Modal ──────────────────────────────────── */}
      {suspendTarget && (
        <div className="coa-modal-backdrop">
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <PauseCircle size={16} /> Suspend Tenant
              </span>
              <button className="coa-modal-close" onClick={() => setSuspendTarget(null)}><X size={16} /></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ margin: 0, lineHeight: 1.6 }}>
                Suspend <strong>{suspendTarget.name}</strong> ({suspendTarget.code})?
              </p>
              <p style={{ margin: '0.5rem 0 0', fontSize: '0.83rem', color: '#64748b' }}>
                The tenant will be locked out immediately. You can reactivate it later via Configure&nbsp;→&nbsp;Status.
              </p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setSuspendTarget(null)}>Cancel</button>
              <button
                className="coa-btn-primary"
                style={{ background: '#f59e0b', borderColor: '#f59e0b' }}
                onClick={handleSuspend}
              >
                Suspend
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
