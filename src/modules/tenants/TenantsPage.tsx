import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, ChevronLeft, ChevronRight, X, Building2, Settings2, PauseCircle, Maximize2, Minimize2, ArrowLeft, Pencil, Check, Globe } from 'lucide-react'
import type { ModuleKey, Tenant } from '../../types'
import * as TenantService from '../../services/tenant.service'
import TenantConfigPage, { type ModuleItem } from './TenantConfigPage'
import { loadHostBranding } from '../../services/branding'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, GST_RE } from '../shared/fieldErrors'
import { usePageSize, RowsSelect } from '../shared/tableUtils'

const TIMEZONES = ['Asia/Kolkata', 'America/New_York', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore', 'America/Los_Angeles', 'Europe/Berlin', 'Asia/Tokyo']
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'CAD', 'AUD']

type FormDraft = Omit<Tenant, 'id' | 'createdAt' | 'moduleOverrides'>
const EMPTY_FORM: FormDraft = {
  code: '', name: '', currency: 'INR', timezone: 'Asia/Kolkata', gstNo: '', status: 'Active', subdomain: '',
}
/** Subdomain suggested from the code: ACME CORP → acme-corp */
const suggestSub = (code: string) => code.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
const SUB_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/

type Props = {
  tenants: Tenant[]
  onUpdate: (tenants: Tenant[]) => void
  canWrite: boolean
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  /** Modules available for per-tenant config (excludes platform-only modules) */
  allModules: ModuleItem[]
  defaultModules: Record<ModuleKey, boolean>
  globalModules?: Record<ModuleKey, boolean>
  lockedModules: readonly ModuleKey[]
}

export default function TenantsPage({ tenants, onUpdate, canWrite, onError, onSuccess, allModules, defaultModules, globalModules, lockedModules }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [search, setSearch]       = useState('')
  const [statusFilter, setStatus] = useState<Tenant['status'] | 'All'>('All')
  const [page, setPage]           = useState(1)
  const [showForm, setShowForm]   = useState(false)
  const [form, setForm]           = useState<FormDraft>({ ...EMPTY_FORM })
  const fe = useFieldErrors(form)
  const [configTenant, setConfigTenant] = useState<Tenant | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<Tenant | null>(null)
  const [formFullPage, setFormFullPage] = useState(false)

  useEffect(() => { setPage(1) }, [search, statusFilter])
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
    fe.reset()
    setFormFullPage(false)
    setShowForm(true)
  }

  const closeForm = () => { setShowForm(false); setFormFullPage(false) }

  const handleSave = () => {
    // Empty = the server makes one from the code
    const sub = (form.subdomain ?? '').trim()
    if (!fe.validate({
      code:      !form.code.trim() && 'Tenant code is required.',
      name:      !form.name.trim() && 'Company name is required.',
      subdomain: !!sub && (!SUB_RE.test(sub) ? 'Subdomain must be 3–40 letters, numbers or hyphens, and cannot start or end with a hyphen.'
        : tenants.some(t => (t.subdomain ?? '').toLowerCase() === sub) && `Subdomain "${sub}" is already used by another organisation.`),
      gstNo:     !!form.gstNo.trim() && !GST_RE.test(form.gstNo.trim().toUpperCase()) && 'GST must be 15-char format (e.g. 33AABCS0001N1Z2).',
    })) return
    const result = TenantService.addTenant(tenants, { ...form, subdomain: sub || null })
    if (!result.ok) {
      if (/already exists/i.test(result.error)) fe.setErrors({ code: result.error })
      else onError(result.error)
      return
    }
    onUpdate(result.data)
    onSuccess(`Tenant "${form.name}" added`)
    closeForm()
  }

  const handleSuspend = () => {
    if (!suspendTarget) return
    const updated = tenants.map(t =>
      t.id === suspendTarget.id ? { ...t, status: 'Suspended' as const } : t
    )
    onUpdate(updated)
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
              <th>Status</th>
              <th>Created</th>
              <th style={{ width: 80 }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 ? (
              <tr>
                <td colSpan={9} className="coa-empty-row">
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
                <input maxLength={120} className={fe.cls('name', 'coa-input')} value={form.name} onChange={e => set('name', e.target.value)} placeholder="Company name" />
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
                Status
                <select className="coa-input" value={form.status} onChange={e => set('status', e.target.value as Tenant['status'])}>
                  <option>Active</option>
                  <option>Suspended</option>
                </select>
              </label>
            </div>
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
          <div className="coa-modal-overlay" onClick={closeForm}>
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
      {/* ── Suspend Confirm Modal ──────────────────────────────────── */}
      {suspendTarget && (
        <div className="coa-modal-backdrop" onClick={() => setSuspendTarget(null)}>
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <PauseCircle size={16} style={{ color: '#f59e0b' }} /> Suspend Tenant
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
