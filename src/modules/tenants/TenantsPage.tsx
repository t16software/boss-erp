import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, ChevronLeft, ChevronRight, X, Building2, Settings2, PauseCircle, BarChart2, Maximize2, Minimize2, ArrowLeft } from 'lucide-react'
import type { ModuleKey, Tenant } from '../../types'
import * as TenantService from '../../services/tenant.service'
import TenantConfigPage, { type ModuleItem } from './TenantConfigPage'

const TIMEZONES = ['Asia/Kolkata', 'America/New_York', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore', 'America/Los_Angeles', 'Europe/Berlin', 'Asia/Tokyo']
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'CAD', 'AUD']

type FormDraft = Omit<Tenant, 'id' | 'createdAt' | 'moduleOverrides'>
const EMPTY_FORM: FormDraft = {
  code: '', name: '', currency: 'INR', timezone: 'Asia/Kolkata', gstNo: '', status: 'Active',
}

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
  const [search, setSearch]       = useState('')
  const [statusFilter, setStatus] = useState<Tenant['status'] | 'All'>('All')
  const [page, setPage]           = useState(1)
  const PAGE_SIZE                 = 10
  const [showForm, setShowForm]   = useState(false)
  const [form, setForm]           = useState<FormDraft>({ ...EMPTY_FORM })
  const [configTenant, setConfigTenant] = useState<Tenant | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<Tenant | null>(null)
  const [showSummary, setShowSummary] = useState(true)
  const [formFullPage, setFormFullPage] = useState(false)

  useEffect(() => { setPage(1) }, [search, statusFilter])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return TenantService.listTenants(tenants).filter(t =>
      (statusFilter === 'All' || t.status === statusFilter) &&
      (q === '' || t.code.toLowerCase().includes(q) || t.name.toLowerCase().includes(q) || t.gstNo.toLowerCase().includes(q))
    ).sort((a, b) => a.name.localeCompare(b.name))
  }, [tenants, search, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const openAdd = () => {
    setForm({ ...EMPTY_FORM })
    setFormFullPage(false)
    setShowForm(true)
  }

  const closeForm = () => { setShowForm(false); setFormFullPage(false) }

  const handleSave = () => {
    const result = TenantService.addTenant(tenants, form)
    if (!result.ok) { onError(result.error); return }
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
        tenant={configTenant}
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
      {/* ── Tab nav ────────────────────────────────────────────────── */}
      <div className="coa-tab-nav" style={{ marginBottom: showSummary ? '0.15rem' : '0.5rem', alignItems: 'center' }}>
        <button className="coa-tab-btn active"><Building2 size={14}/> Tenants</button>
        <span
          onClick={() => setShowSummary(v => !v)}
          title={showSummary ? 'Hide summary' : 'Show summary'}
          style={{ marginLeft: 'auto', flexShrink: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '0 4px', color: showSummary ? '#4f46e5' : '#cbd5e1' }}
        >
          <BarChart2 size={15} strokeWidth={2.5}/>
        </span>
      </div>

      {/* ── Summary strip ──────────────────────────────────────────── */}
      {showSummary && (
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
      )}

      {/* ── Toolbar ────────────────────────────────────────────────── */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon" />
          <input
            className="coa-search"
            placeholder="Search code, name, GST…"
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
              <th>GST No.</th>
              <th>Status</th>
              <th>Created</th>
              <th style={{ width: 80 }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 ? (
              <tr>
                <td colSpan={8} className="coa-empty-row">
                  <Building2 size={28} style={{ opacity: 0.3, marginBottom: 6 }} /><br />No tenants found.
                </td>
              </tr>
            ) : paged.map(t => (
              <tr key={t.id}>
                <td><span className="coa-code">{t.code}</span></td>
                <td style={{ fontWeight: 500 }}>{t.name}</td>
                <td>{t.currency}</td>
                <td style={{ fontSize: '0.77rem', color: '#475569' }}>{t.timezone}</td>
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
        <span className="coa-pagination-info">
            {filtered.length === 0 ? 'No tenants' : `Showing ${(page-1)*PAGE_SIZE+1}\u2013${Math.min(page*PAGE_SIZE, filtered.length)} of ${filtered.length}`}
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
                <input
                  className="coa-input"
                  value={form.code}
                  onChange={e => set('code', e.target.value.toUpperCase())}
                  placeholder="e.g. ACME"
                />
              </label>
              <label className="coa-label">
                Company Name <span className="req">*</span>
                <input className="coa-input" value={form.name} onChange={e => set('name', e.target.value)} placeholder="Company name" />
              </label>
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
                <input className="coa-input" value={form.gstNo} onChange={e => set('gstNo', e.target.value)} placeholder="GSTIN (optional)" />
              </label>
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
