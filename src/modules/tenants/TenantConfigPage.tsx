import React, { useState, useEffect } from 'react'
import {
  ArrowLeft, Building2, Tag, LayoutGrid, Users,
  RefreshCw, Upload, Save, KeyRound,
  ToggleLeft, ToggleRight, ShieldCheck, Lock,
} from 'lucide-react'
import type { AppTheme, ModuleKey, Tenant, AppUser } from '../../types'
import * as TenantService from '../../services/tenant.service'
import { THEME_PRESETS } from '../../services/themes'
import { api } from '../../services/api'
import { loadHostBranding } from '../../services/branding'

export type ModuleItem = { key: ModuleKey; label: string; category: string; icon?: React.ReactNode }

type Tab = 'overview' | 'branding' | 'modules' | 'users' | 'status'

const TIMEZONES  = ['Asia/Kolkata', 'America/New_York', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore', 'America/Los_Angeles', 'Europe/Berlin', 'Asia/Tokyo']
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'CAD', 'AUD']

type Props = {
  tenant: Tenant
  tenants: Tenant[]
  allModules: ModuleItem[]
  defaultModules: Record<ModuleKey, boolean>
  globalModules?: Record<ModuleKey, boolean>
  lockedModules: readonly ModuleKey[]
  onUpdate: (tenants: Tenant[]) => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
  onBack: () => void
}

const MOD_CAT_ORDER = ['Core','Sales','Procurement','Inventory','Finance','HR','Operations','Support','Reports','Administration','Config','Communication']

export default function TenantConfigPage({
  tenant, tenants, allModules, defaultModules, globalModules, lockedModules,
  onUpdate, onSuccess, onError, onBack,
}: Props) {
  const [activeTab, setActiveTab] = useState<Tab>('overview')

  // ── Overview state ─────────────────────────────────────────────────────────
  type FormDraft = Omit<Tenant, 'id' | 'createdAt' | 'moduleOverrides' | 'theme'>
  const [form, setForm] = useState<FormDraft>({
    code: tenant.code,
    name: tenant.name,
    currency: tenant.currency,
    timezone: tenant.timezone,
    gstNo: tenant.gstNo,
    status: tenant.status,
    subdomain: tenant.subdomain ?? '',
  })
  const [savingOverview, setSavingOverview] = useState(false)
  const [baseDomain, setBaseDomain] = useState<string | null>(null)
  useEffect(() => { loadHostBranding().then(b => setBaseDomain(b.baseDomain)) }, [])

  const setField = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) =>
    setForm(p => ({ ...p, [k]: v }))

  const saveOverview = async () => {
    setSavingOverview(true)
    let next = form
    // The subdomain is checked by the server (format, reserved, taken) before anything else is saved
    const sub = (form.subdomain ?? '').trim().toLowerCase()
    if (tenant.id !== 1 && sub !== (tenant.subdomain ?? '')) {
      try {
        const saved = await api.put<Tenant>(`/tenants/${tenant.id}`, { subdomain: sub || null })
        next = { ...form, subdomain: saved.subdomain ?? '' }
        setForm(next)
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Could not change the subdomain')
        setSavingOverview(false)
        return
      }
    }
    const result = TenantService.updateTenant(tenants, tenant.id, { ...next, subdomain: next.subdomain || null, moduleOverrides: tenant.moduleOverrides })
    if (!result.ok) { onError(result.error); setSavingOverview(false); return }
    onUpdate(result.data)
    onSuccess(`Tenant "${form.name}" updated`)
    setSavingOverview(false)
  }

  const toggleStatus = () => {
    onUpdate(TenantService.toggleTenantStatus(tenants, tenant.id))
    onSuccess(`${tenant.name} → ${tenant.status === 'Active' ? 'Suspended' : 'Active'}`)
  }

  // ── Branding state ─────────────────────────────────────────────────────────
  const initTheme = tenant.theme ?? THEME_PRESETS[0].theme
  const [theme, setTheme]               = useState<AppTheme>(initTheme)
  const [customPrimary, setCustomPrimary] = useState(initTheme.primaryColor)
  const [customAccent,  setCustomAccent]  = useState(initTheme.accentColor)
  const [brandMode, setBrandMode]       = useState<'icon' | 'full'>(initTheme.logoUrl ? 'full' : 'icon')
  const [logoText,  setLogoText]        = useState(initTheme.logoText  ?? '')
  const [brandName, setBrandName]       = useState(initTheme.brandName ?? '')
  const activePreset = THEME_PRESETS.find(p => p.theme.primaryColor === theme.primaryColor)

  const saveBranding = () => {
    const finalTheme: AppTheme = brandMode === 'icon'
      ? { ...theme, logoText, brandName, logoUrl: undefined }
      : { ...theme, logoText, brandName }
    onUpdate(TenantService.updateTenantTheme(tenants, tenant.id, finalTheme))
    onSuccess(`Branding for "${tenant.name}" saved`)
  }

  // ── Modules state ──────────────────────────────────────────────────────────
  const [overrides, setOverrides] = useState<Partial<Record<ModuleKey, boolean>>>(tenant.moduleOverrides ?? {})
  const moduleState = (key: ModuleKey): boolean =>
    overrides[key] !== undefined ? (overrides[key] as boolean) : (defaultModules[key] ?? true)
  const toggleModule = (key: ModuleKey) => {
    if (lockedModules.includes(key)) return
    setOverrides(p => ({ ...p, [key]: !moduleState(key) }))
  }
  const [savingModules, setSavingModules] = useState(false)
  const saveModules = async () => {
    setSavingModules(true)
    try {
      // Persist tenant-level overrides via PUT /tenants/:id (module overrides are tenant-scoped,
      // not global flags — global flags live in /config/flags)
      const updated = TenantService.updateTenantModuleOverrides(tenants, tenant.id, overrides)
      const updatedTenant = updated.find(t => t.id === tenant.id)
      if (updatedTenant) {
        await api.put(`/tenants/${tenant.id}`, updatedTenant)
      }
      onUpdate(updated)
      onSuccess(`Modules for "${tenant.name}" saved`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save module settings')
    } finally {
      setSavingModules(false)
    }
  }

  // ── Users state ────────────────────────────────────────────────────────────
  const [users, setUsers]       = useState<AppUser[]>([])
  const [usersLoaded, setUsersLoaded] = useState(false)
  const [usersLoading, setUsersLoading] = useState(false)
  const [pwResetting, setPwResetting]   = useState<number | null>(null)
  const [pwMsg, setPwMsg]               = useState<{ id: number; ok: boolean; text: string } | null>(null)

  const loadUsers = async () => {
    if (usersLoaded) return
    setUsersLoading(true)
    try {
      const res = await api.get<AppUser[]>('/users')
      setUsers(res.filter(u => u.tenantId === tenant.id))
      setUsersLoaded(true)
    } catch { onError('Failed to load users') }
    finally { setUsersLoading(false) }
  }

  const resetPassword = async (user: AppUser) => {
    setPwResetting(user.id)
    setPwMsg(null)
    try {
      const res = await api.post<{ ok: boolean; email: string }>(`/users/${user.id}/reset-password`, {})
      setPwMsg({ id: user.id, ok: true, text: `Password sent to ${res.email}` })
    } catch (err) {
      setPwMsg({ id: user.id, ok: false, text: err instanceof Error ? err.message : 'Reset failed' })
    } finally { setPwResetting(null) }
  }

  const toggleUserStatus = async (user: AppUser) => {
    try {
      const updated = await api.put<AppUser>(`/users/${user.id}`, {
        status: user.status === 'Active' ? 'Inactive' : 'Active',
      })
      setUsers(prev => prev.map(u => u.id === updated.id ? updated : u))
      onSuccess(`${user.name} → ${updated.status}`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Update failed')
    }
  }

  // Tab switch — lazy-load users
  const handleTabSwitch = (tab: Tab) => {
    setActiveTab(tab)
    if (tab === 'users') loadUsers()
  }

  const TABS: { key: Tab; label: string; Icon: React.ElementType }[] = [
    { key: 'overview', label: 'Overview',       Icon: Building2    },
    { key: 'branding', label: 'Branding',        Icon: Tag          },
    { key: 'modules',  label: 'Modules',         Icon: LayoutGrid   },
    { key: 'users',    label: 'Users',           Icon: Users        },
    { key: 'status',   label: 'Status Control',  Icon: ShieldCheck  },
  ]

  return (
    <div className="module-card cfg-tabbed">
      {/* ── Tenant header (above tabs) ────────────────────────────────── */}
      <div className="tc-tenant-header">
        <button className="tc-back-btn" onClick={onBack}>
          <ArrowLeft size={14} /> Back
        </button>
        <div className="tc-header-sep" />
        <div className="tc-tenant-identity">
          <div className="tc-tenant-icon"><Building2 size={16} /></div>
          <div>
            <span className="tc-tenant-name">{tenant.name}</span>
            <span className="tc-tenant-code">{tenant.code}</span>
            <span className={`badge ${tenant.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>
              {tenant.status}
            </span>
          </div>
        </div>
      </div>

      {/* ── Tab bar ──────────────────────────────────────────────────────── */}
      <div className="cfg-tab-bar">
        {TABS.map(t => (
          <button
            key={t.key}
            className={`cfg-tab-btn${activeTab === t.key ? ' active' : ''}`}
            onClick={() => handleTabSwitch(t.key)}
          >
            <t.Icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      {/* ── OVERVIEW ─────────────────────────────────────────────────────── */}
      {activeTab === 'overview' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">Tenant Details</h3>
          </div>
          <div className="tc-form-grid">
            <label className="coa-label">
              Tenant Code
              <input className="coa-input" value={form.code} disabled
                style={{ background: '#f8fafc', color: '#94a3b8', cursor: 'not-allowed' }} />
            </label>
            <label className="coa-label">
              Company Name <span className="req">*</span>
              <input className="coa-input" value={form.name}
                onChange={e => setField('name', e.target.value)} placeholder="Company name" />
            </label>
            <label className="coa-label">
              Currency
              <select className="coa-input" value={form.currency}
                onChange={e => setField('currency', e.target.value)}>
                {CURRENCIES.map(c => <option key={c}>{c}</option>)}
              </select>
            </label>
            <label className="coa-label">
              Timezone
              <select className="coa-input" value={form.timezone}
                onChange={e => setField('timezone', e.target.value)}>
                {TIMEZONES.map(tz => <option key={tz}>{tz}</option>)}
              </select>
            </label>
            <label className="coa-label">
              GST No.
              <input className="coa-input" value={form.gstNo}
                onChange={e => setField('gstNo', e.target.value)} placeholder="GSTIN (optional)" />
            </label>
            {tenant.id !== 1 && (
              <label className="coa-label">
                Sign-in address (subdomain)
                <input className="coa-input" value={form.subdomain ?? ''} maxLength={40}
                  onChange={e => setField('subdomain', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} placeholder="e.g. acme" />
                <small style={{ color: '#64748b', fontWeight: 400 }}>
                  {form.subdomain
                    ? <>Opens at <b>{form.subdomain}.{baseDomain ?? 'localhost'}</b>{baseDomain ? '' : ' (set APP_BASE_DOMAIN on the server for your real domain)'}</>
                    : 'No own address — this organisation signs in on the main page'}
                </small>
              </label>
            )}
            <label className="coa-label">
              Created At
              <input className="coa-input" value={tenant.createdAt} disabled
                style={{ background: '#f8fafc', color: '#94a3b8', cursor: 'not-allowed' }} />
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
            <button className="coa-btn-primary" onClick={saveOverview} disabled={savingOverview}>
              <Save size={14} /> {savingOverview ? 'Saving…' : 'Save Details'}
            </button>
          </div>
        </div>
      )}

      {/* ── STATUS CONTROL ───────────────────────────────────────────────── */}
      {activeTab === 'status' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">Status Control</h3>
            <p className="cfg-panel-desc">Suspend a tenant to block all logins for that organisation, or reactivate it.</p>
          </div>
          <div className="tc-status-row">
            <div>
              <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, marginBottom: '0.3rem' }}>Current Status</div>
              <span className={`badge ${tenant.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>
                {tenant.status}
              </span>
            </div>
            <button
              className={`tc-toggle-btn ${tenant.status === 'Active' ? 'tc-toggle-btn--suspend' : 'tc-toggle-btn--activate'}`}
              onClick={toggleStatus}
            >
              {tenant.status === 'Active'
                ? <><ToggleRight size={15} /> Suspend Tenant</>
                : <><ToggleLeft size={15} /> Activate Tenant</>
              }
            </button>
          </div>
        </div>
      )}

      {/* ── BRANDING ─────────────────────────────────────────────────────── */}
      {activeTab === 'branding' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">Brand Identity &amp; Theme</h3>
            <p className="cfg-panel-desc">Customise colours and logo for <strong>{tenant.name}</strong>.</p>
          </div>
          <div className="cfg-branding-layout">
            <div className="cfg-branding-left">
              <p className="cfg-theme-label">Brand Mode</p>
              <div className="cfg-brand-mode-picker">
                <label className={`cfg-brand-mode-option${brandMode === 'icon' ? ' active' : ''}`}>
                  <input type="radio" name="tcBrandMode" value="icon" checked={brandMode === 'icon'}
                    onChange={() => setBrandMode('icon')} />
                  Icon &amp; Name
                </label>
                <label className={`cfg-brand-mode-option${brandMode === 'full' ? ' active' : ''}`}>
                  <input type="radio" name="tcBrandMode" value="full" checked={brandMode === 'full'}
                    onChange={() => setBrandMode('full')} />
                  Full Logo
                </label>
              </div>
              {brandMode === 'icon' ? (
                <div className="cfg-brand-icon-fields">
                  <label className="cfg-theme-color-row">
                    <span>Icon Initials</span>
                    <input type="text" maxLength={3} placeholder="AC" value={logoText}
                      onChange={e => setLogoText(e.target.value)} className="cfg-brand-text-input" />
                  </label>
                  <label className="cfg-theme-color-row">
                    <span>Brand Name</span>
                    <input type="text" placeholder="Acme Corp" value={brandName}
                      onChange={e => setBrandName(e.target.value)} className="cfg-brand-text-input" />
                  </label>
                </div>
              ) : (
                <div className="cfg-brand-logo-upload">
                  {theme.logoUrl && (
                    <div className="cfg-logo-preview-wrap">
                      <img src={theme.logoUrl} className="cfg-logo-preview" alt="Brand logo" />
                      <button className="cfg-logo-remove-btn" onClick={() => {
                        setTheme(p => ({ ...p, logoUrl: undefined }))
                        setBrandMode('icon')
                      }}>Remove</button>
                    </div>
                  )}
                  <label className="cfg-logo-upload-btn">
                    <input type="file" accept="image/*" style={{ display: 'none' }}
                      onChange={e => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        const reader = new FileReader()
                        reader.onload = ev => setTheme(p => ({ ...p, logoUrl: ev.target?.result as string }))
                        reader.readAsDataURL(file)
                        e.target.value = ''
                      }}
                    />
                    {theme.logoUrl ? <><RefreshCw size={13} /> Replace Logo</> : <><Upload size={13} /> Upload Logo</>}
                  </label>
                  <p className="cfg-logo-hint">PNG, SVG or JPG · Transparent background recommended</p>
                </div>
              )}

              <p className="cfg-theme-label" style={{ marginTop: '1.25rem' }}>Custom Colors</p>
              <div className="cfg-theme-custom">
                <label className="cfg-theme-color-row">
                  <span>Primary</span>
                  <div className="cfg-theme-color-input-wrap">
                    <input type="color" value={customPrimary} onChange={e => setCustomPrimary(e.target.value)} />
                    <input type="text" value={customPrimary} maxLength={7}
                      onChange={e => setCustomPrimary(e.target.value)} className="cfg-theme-hex-input" />
                  </div>
                </label>
                <label className="cfg-theme-color-row">
                  <span>Accent</span>
                  <div className="cfg-theme-color-input-wrap">
                    <input type="color" value={customAccent} onChange={e => setCustomAccent(e.target.value)} />
                    <input type="text" value={customAccent} maxLength={7}
                      onChange={e => setCustomAccent(e.target.value)} className="cfg-theme-hex-input" />
                  </div>
                </label>
                <button className="cfg-theme-apply-btn"
                  onClick={() => {
                    const base = THEME_PRESETS.find(p => p.theme.primaryColor === customPrimary)?.theme ?? theme
                    setTheme({ ...base, primaryColor: customPrimary, accentColor: customAccent })
                  }}
                >Apply Colors</button>
              </div>
            </div>

            <div>
              <p className="cfg-theme-label">Theme Presets</p>
              <div className="cfg-theme-presets">
                {THEME_PRESETS.map(p => (
                  <button key={p.name}
                    className={`cfg-theme-swatch${activePreset?.name === p.name ? ' active' : ''}`}
                    style={{ '--swatch': p.theme.primaryColor } as React.CSSProperties}
                    onClick={() => {
                      setTheme(p.theme)
                      setCustomPrimary(p.theme.primaryColor)
                      setCustomAccent(p.theme.accentColor)
                    }}
                    title={p.name}
                  >
                    <span className="cfg-theme-swatch-dot" />
                    <span className="cfg-theme-swatch-label">{p.icon} {p.name}</span>
                  </button>
                ))}
              </div>
              <div className="cfg-theme-preview" style={{ marginTop: '1.25rem' }}>
                <span className="cfg-preview-label">Preview — {tenant.name}</span>
                <div className="cfg-preview-strip">
                  <div className="cfg-preview-nav" style={{ background: theme.darkColor }}>
                    <div className="cfg-preview-logo" style={{ background: theme.primaryColor }}>
                      {theme.logoUrl && (
                        <img src={theme.logoUrl}
                          style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: 4 }}
                          alt="" />
                      )}
                    </div>
                    <div className="cfg-preview-nav-item active" style={{ background: theme.primaryColor }} />
                    <div className="cfg-preview-nav-item" />
                    <div className="cfg-preview-nav-item" />
                  </div>
                  <div className="cfg-preview-main">
                    <div className="cfg-preview-btn" style={{ background: theme.primaryColor }}>Button</div>
                    <div className="cfg-preview-chip" style={{ background: theme.lightTint, color: theme.primaryColor }}>Badge</div>
                    <div className="cfg-preview-accent" style={{ background: theme.accentColor }} />
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.25rem' }}>
            <button className="coa-btn-primary" onClick={saveBranding}>
              <Save size={14} /> Save Branding
            </button>
          </div>
        </div>
      )}

      {/* ── MODULES ──────────────────────────────────────────────────────── */}
      {activeTab === 'modules' && (() => {
        const effective = globalModules ?? defaultModules
        const totalCount   = allModules.length
        const enabledCount = allModules.filter(m => moduleState(m.key)).length
        const overriddenCount = Object.keys(overrides).length
        const lockedCount  = allModules.filter(m => lockedModules.includes(m.key)).length
        const grouped = MOD_CAT_ORDER
          .map(cat => ({ cat, mods: allModules.filter(m => m.category === cat) }))
          .filter(g => g.mods.length > 0)
        return (
          <div className="cfg-tab-panel">
            <div className="cfg-panel-header" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <div>
                <h3 className="cfg-panel-title">Module Access</h3>
                <p className="cfg-panel-desc">Override global defaults for <strong>{tenant.name}</strong>.</p>
              </div>
              <button className="coa-btn-outline" onClick={() => setOverrides({})}>Reset to defaults</button>
            </div>

            {/* Summary bar */}
            <div className="cfg-mod-summary-bar">
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num">{totalCount}</span>
                <span className="cfg-mod-summary-lbl">Total</span>
              </div>
              <div className="cfg-mod-summary-sep" />
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num cfg-mod-summary-ok">{enabledCount}</span>
                <span className="cfg-mod-summary-lbl">Enabled</span>
              </div>
              <div className="cfg-mod-summary-sep" />
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num" style={{ color: '#6b7280' }}>{totalCount - enabledCount}</span>
                <span className="cfg-mod-summary-lbl">Disabled</span>
              </div>
              <div className="cfg-mod-summary-sep" />
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num cfg-mod-summary-lock">{overriddenCount}</span>
                <span className="cfg-mod-summary-lbl">Overridden</span>
              </div>
              <div className="cfg-mod-summary-sep" />
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num" style={{ color: '#f59e0b' }}>{lockedCount}</span>
                <span className="cfg-mod-summary-lbl">Locked</span>
              </div>
            </div>

            {/* Category groups */}
            {grouped.map(({ cat, mods }) => (
              <div key={cat} className="cfg-mod-group">
                <div className="cfg-mod-group-header">{cat}</div>
                <div className="cfg-module-grid">
                  {mods.map(m => {
                    const enabled    = moduleState(m.key)
                    const locked     = lockedModules.includes(m.key)
                    const globalOff  = !effective[m.key]
                    const hasOverride = overrides[m.key] !== undefined
                    return (
                      <div key={m.key}
                        className={`cfg-module-card${enabled ? ' enabled' : ''}${locked ? ' locked' : ''}`}
                      >
                        <div className="cfg-module-card-top">
                          {m.icon && <span className="cfg-module-icon">{m.icon}</span>}
                          <span className="cfg-module-name">{m.label}</span>
                          {locked && <Lock size={12} className="cfg-module-lock-icon" />}
                        </div>
                        {globalOff && !hasOverride && (
                          <span style={{ fontSize: '0.68rem', color: '#9ca3af' }}>Global off</span>
                        )}
                        <label className="cfg-mod-toggle" style={locked ? { cursor: 'not-allowed' } : {}}>
                          <span className="cfg-mod-switch">
                            <input type="checkbox" checked={enabled} disabled={locked}
                              onChange={() => toggleModule(m.key)} />
                            <span className="cfg-mod-track" />
                          </span>
                          <span className={`cfg-mod-label${enabled ? ' on' : ''}`}>
                            {enabled ? 'On' : 'Off'}
                          </span>
                        </label>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
              <button className="coa-btn-primary" onClick={saveModules} disabled={savingModules}>
                <Save size={14} /> {savingModules ? 'Saving…' : 'Save Modules'}
              </button>
            </div>
          </div>
        )
      })()}

      {/* ── USERS ────────────────────────────────────────────────────────── */}
      {activeTab === 'users' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">Users in {tenant.name}</h3>
            <p className="cfg-panel-desc">Manage user access and reset passwords.</p>
          </div>
          {usersLoading && <p style={{ color: '#94a3b8', fontSize: '0.85rem', padding: '1.5rem 0', textAlign: 'center' }}>Loading users…</p>}
          {!usersLoading && usersLoaded && users.length === 0 && (
            <p style={{ color: '#9ca3af', fontSize: '0.85rem', padding: '2rem 0', textAlign: 'center' }}>No users found for this tenant.</p>
          )}
          {!usersLoading && users.length > 0 && (
            <table className="cfg-security-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {users.map(u => (
                  <tr key={u.id}>
                    <td>{u.name}</td>
                    <td>{u.email}</td>
                    <td><span className="cfg-security-role">{u.role}</span></td>
                    <td>
                      <span className={`badge ${u.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>
                        {u.status}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                        <button
                          className="cfg-security-reset-btn"
                          style={{ borderColor: u.status === 'Active' ? '#fca5a5' : '#86efac', color: u.status === 'Active' ? '#dc2626' : '#16a34a' }}
                          onClick={() => toggleUserStatus(u)}
                        >
                          {u.status === 'Active'
                            ? <><ToggleRight size={13} /> Suspend</>
                            : <><ToggleLeft size={13} /> Activate</>
                          }
                        </button>
                        <button
                          className="cfg-security-reset-btn"
                          disabled={pwResetting === u.id}
                          onClick={() => resetPassword(u)}
                        >
                          <KeyRound size={13} />
                          {pwResetting === u.id ? 'Sending…' : 'Reset Pwd'}
                        </button>
                        {pwMsg?.id === u.id && (
                          <span className={`cfg-security-msg ${pwMsg.ok ? 'ok' : 'err'}`}>
                            {pwMsg.text}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
