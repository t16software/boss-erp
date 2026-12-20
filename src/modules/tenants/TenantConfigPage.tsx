import React, { useState, useEffect } from 'react'
import {
  ArrowLeft, Building2, Tag, LayoutGrid, Users,
  RefreshCw, Upload, Save,
  ShieldCheck, Lock, FileJson,
} from 'lucide-react'
import type { AppTheme, ModuleKey, Tenant } from '../../types'
import * as TenantService from '../../services/tenant.service'
import { THEME_PRESETS } from '../../services/themes'
import { readLogo, LOGO_SHAPE_HINT } from '../../services/logo'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, GST_RE } from '../shared/fieldErrors'
import { loadHostBranding } from '../../services/branding'
import TenantUsersPanel, { type TenantSummary } from './TenantUsersPanel'
import TenantControlsPanel from './TenantControlsPanel'
import { TenantConfigPanel } from './TenantConfigFile'
import TenantAccessPanel from './TenantAccessPanel'

export type ModuleItem = { key: ModuleKey; label: string; category: string; icon?: React.ReactNode }

type Tab = 'overview' | 'branding' | 'modules' | 'users' | 'status' | 'config'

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
  /** Load the tenant list again (after a config import changed the company profile) */
  onReload?: () => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
  onBack: () => void
}

const MOD_CAT_ORDER = ['Core','Sales','Procurement','Inventory','Finance','HR','Operations','Support','Reports','Administration','Config','Communication']

export default function TenantConfigPage({
  tenant, tenants, allModules, defaultModules, globalModules, lockedModules,
  onUpdate, onReload, onSuccess, onError, onBack,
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
  const fe = useFieldErrors(form)
  const [baseDomain, setBaseDomain] = useState<string | null>(null)
  useEffect(() => { loadHostBranding().then(b => setBaseDomain(b.baseDomain)) }, [])

  const setField = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) =>
    setForm(p => ({ ...p, [k]: v }))

  const saveOverview = async () => {
    if (!fe.validate({
      name:  !form.name.trim() && 'Company name is required.',
      gstNo: !!form.gstNo.trim() && !GST_RE.test(form.gstNo.trim().toUpperCase()) && 'GST must be 15-char format (e.g. 33AABCS0001N1ZU).',
    })) return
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
        fe.setErrors({ subdomain: err instanceof Error ? err.message : 'Could not change the subdomain' })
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
  const [logoError, setLogoError] = useState('')
  // A preset / colour change only changes colours — the logo, its text and the brand name stay
  const withColours = (colours: AppTheme) => setTheme(t => ({ ...colours, logoUrl: t.logoUrl, logoText: t.logoText, brandName: t.brandName }))

  const saveBranding = () => {
    const finalTheme: AppTheme = brandMode === 'icon'
      ? { ...theme, logoText, brandName, logoUrl: undefined }
      : { ...theme, logoText, brandName }
    onUpdate(TenantService.updateTenantTheme(tenants, tenant.id, finalTheme))
    onSuccess(`Branding for "${tenant.name}" saved`)
  }

  // ── Modules state ──────────────────────────────────────────────────────────
  const [overrides, setOverrides] = useState<Partial<Record<ModuleKey, boolean>>>(tenant.moduleOverrides ?? {})
  const [modQuery, setModQuery]   = useState('')
  const [modFilter, setModFilter] = useState<'all' | 'on' | 'off' | 'changed'>('all')
  // An organisation follows the global module settings unless overridden here (same rule as the app menu)
  const baseline = (key: ModuleKey): boolean => (globalModules ?? defaultModules)[key] ?? defaultModules[key] ?? true
  const moduleState = (key: ModuleKey): boolean =>
    overrides[key] !== undefined ? (overrides[key] as boolean) : baseline(key)
  /** Set a module on/off — an override equal to the global setting is dropped, so the tenant keeps following it */
  const setModule = (p: Partial<Record<ModuleKey, boolean>>, key: ModuleKey, on: boolean) => {
    if (lockedModules.includes(key)) return p
    const next = { ...p }
    if (on === baseline(key)) delete next[key]
    else next[key] = on
    return next
  }
  const toggleModule = (key: ModuleKey) => setOverrides(p => setModule(p, key, !moduleState(key)))
  const setGroup = (keys: ModuleKey[], on: boolean) => setOverrides(p => keys.reduce((acc, k) => setModule(acc, k, on), p))
  const modulesDirty = JSON.stringify(Object.entries(overrides).sort()) !== JSON.stringify(Object.entries(tenant.moduleOverrides ?? {}).sort())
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

  // ── Users & controls: summary of the organisation (users, plan, last sign-in) ──
  const [summary, setSummary] = useState<TenantSummary | null>(null)
  const loadSummary = () => { api.get<TenantSummary>(`/tenants/${tenant.id}/summary`).then(setSummary).catch(() => setSummary(null)) }
  useEffect(loadSummary, [tenant.id])

  const deleteTenant = () => {
    const r = TenantService.deleteTenant(tenants, tenant.id)
    if (!r.ok) { onError(r.error); return }
    onUpdate(r.data)
    onSuccess(`"${tenant.name}" deleted`)
    onBack()
  }

  const handleTabSwitch = (tab: Tab) => setActiveTab(tab)

  const TABS: { key: Tab; label: string; Icon: React.ElementType }[] = [
    { key: 'overview', label: 'Overview',       Icon: Building2    },
    { key: 'branding', label: 'Branding',        Icon: Tag          },
    { key: 'modules',  label: 'Access & flow',   Icon: LayoutGrid   },
    { key: 'users',    label: 'Users',           Icon: Users        },
    { key: 'status',   label: 'Controls',        Icon: ShieldCheck  },
    { key: 'config',   label: 'Config file',     Icon: FileJson     },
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
              <input maxLength={20} className="coa-input" value={form.code} disabled
                style={{ background: '#f8fafc', color: '#94a3b8', cursor: 'not-allowed' }} />
            </label>
            <label className="coa-label">
              Company Name <span className="req">*</span>
              <input maxLength={120} className={fe.cls('name', 'coa-input')} value={form.name}
                onChange={e => setField('name', e.target.value)} placeholder="Company name" />
            <FieldError msg={fe.errors.name}/></label>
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
              <input maxLength={15} className={fe.cls('gstNo', 'coa-input')} value={form.gstNo}
                onChange={e => setField('gstNo', e.target.value)} placeholder="GSTIN (optional)" />
            <FieldError msg={fe.errors.gstNo}/></label>
            {tenant.id !== 1 && (
              <label className="coa-label">
                Sign-in address (subdomain)
                <input className={fe.cls('subdomain', 'coa-input')} value={form.subdomain ?? ''} maxLength={40}
                  onChange={e => setField('subdomain', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} placeholder="e.g. acme" />
                <small style={{ color: '#64748b', fontWeight: 400 }}>
                  {form.subdomain
                    ? <>Opens at <b>{form.subdomain}.{baseDomain ?? 'localhost'}</b>{baseDomain ? '' : ' (set APP_BASE_DOMAIN on the server for your real domain)'}</>
                    : 'No own address — this organisation signs in on the main page'}
                </small>
              <FieldError msg={fe.errors.subdomain}/></label>
            )}
            <label className="coa-label">
              Created At
              <input maxLength={40} className="coa-input" value={tenant.createdAt} disabled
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

      {/* ── CONTROLS ─────────────────────────────────────────────────────── */}
      {activeTab === 'status' && (
        <TenantControlsPanel
          tenant={tenant} summary={summary} baseDomain={baseDomain} onSummaryChange={loadSummary}
          onToggleStatus={toggleStatus}
          onPlanChange={planId => onUpdate(tenants.map(t => t.id === tenant.id ? { ...t, planId } : t))}
          onDelete={deleteTenant}
          onSuccess={onSuccess} onError={onError}
        />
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
                    <input maxLength={120} type="text" placeholder="Acme Corp" value={brandName}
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
                        e.target.value = ''
                        if (!file) return
                        setLogoError('')
                        // Checked and scaled down (≤ 512 px, under 500 KB) — a raw photo-size file is too large to save
                        readLogo(file)
                          .then(url => setTheme(p => ({ ...p, logoUrl: url })))
                          .catch((err: unknown) => setLogoError(err instanceof Error ? err.message : 'Could not use that image'))
                      }}
                    />
                    {theme.logoUrl ? <><RefreshCw size={13} /> Replace Logo</> : <><Upload size={13} /> Upload Logo</>}
                  </label>
                  <p className="cfg-logo-hint">{LOGO_SHAPE_HINT} · Transparent background recommended</p>
                  {logoError && <p className="cfg-logo-hint" style={{ color: '#dc2626' }} role="alert">{logoError}</p>}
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
                    withColours({ ...base, primaryColor: customPrimary, accentColor: customAccent })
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
                      withColours(p.theme)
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
      {activeTab === 'modules' && <TenantAccessPanel tenant={tenant} modulesDirty={modulesDirty} onSuccess={onSuccess} onError={onError} modules={(() => {
        const isLocked  = (k: ModuleKey) => lockedModules.includes(k)
        const isChanged = (k: ModuleKey) => overrides[k] !== undefined && overrides[k] !== baseline(k)
        const totalCount   = allModules.length
        const enabledCount = allModules.filter(m => moduleState(m.key)).length
        const changedCount = allModules.filter(m => isChanged(m.key)).length
        const lockedCount  = allModules.filter(m => isLocked(m.key)).length
        const q = modQuery.trim().toLowerCase()
        const visible = allModules.filter(m =>
          (!q || m.label.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)) &&
          (modFilter === 'all' || (modFilter === 'on' ? moduleState(m.key) : modFilter === 'off' ? !moduleState(m.key) : isChanged(m.key))))
        // Known categories first, then any other category (never hide a module)
        const cats = [...MOD_CAT_ORDER, ...allModules.map(m => m.category).filter(c => !MOD_CAT_ORDER.includes(c))]
        const grouped = [...new Set(cats)]
          .map(cat => ({ cat, mods: visible.filter(m => m.category === cat) }))
          .filter(g => g.mods.length > 0)
        const filters: { key: typeof modFilter; label: string; count: number }[] = [
          { key: 'all', label: 'All', count: totalCount },
          { key: 'on', label: 'On', count: enabledCount },
          { key: 'off', label: 'Off', count: totalCount - enabledCount },
          { key: 'changed', label: 'Changed', count: changedCount },
        ]
        return (
          <div className="tma">
            <div className="tma-head">
              <div>
                <h3 className="cfg-panel-title">Module Access</h3>
                <p className="cfg-panel-desc">
                  <strong>{tenant.name}</strong> follows the global module settings. Switch a module here to change it for this organisation only.
                </p>
              </div>
              <button className="coa-btn-outline" onClick={() => setOverrides({})} disabled={Object.keys(overrides).length === 0}
                title="Remove every change and follow the global settings">
                <RefreshCw size={13}/> Reset to global
              </button>
            </div>

            {/* Summary */}
            <div className="tma-stats">
              <div className="tma-stat"><span className="tma-stat-num">{enabledCount}<small>/{totalCount}</small></span><span className="tma-stat-lbl">Enabled</span></div>
              <div className="tma-stat"><span className="tma-stat-num tma-muted">{totalCount - enabledCount}</span><span className="tma-stat-lbl">Disabled</span></div>
              <div className="tma-stat"><span className="tma-stat-num tma-accent">{changedCount}</span><span className="tma-stat-lbl">Changed for tenant</span></div>
              <div className="tma-stat"><span className="tma-stat-num tma-warn">{lockedCount}</span><span className="tma-stat-lbl">Always on</span></div>
            </div>

            {/* Search + filter */}
            <div className="tma-toolbar">
              <input maxLength={100} className="tma-search" type="search" placeholder="Search modules…" value={modQuery} onChange={e => setModQuery(e.target.value)} aria-label="Search modules"/>
              <div className="tma-filter" role="tablist" aria-label="Show">
                {filters.map(f => (
                  <button key={f.key} type="button" role="tab" aria-selected={modFilter === f.key}
                    className={modFilter === f.key ? 'active' : ''} onClick={() => setModFilter(f.key)}>
                    {f.label}<span>{f.count}</span>
                  </button>
                ))}
              </div>
            </div>

            {grouped.length === 0 && <p className="tma-empty">No modules match.</p>}

            {/* Category groups */}
            {grouped.map(({ cat, mods }) => {
              const switchable = mods.filter(m => !isLocked(m.key)).map(m => m.key)
              const onInGroup = mods.filter(m => moduleState(m.key)).length
              return (
                <section key={cat} className="tma-group">
                  <header className="tma-group-head">
                    <span className="tma-group-name">{cat}</span>
                    <span className="tma-group-count">{onInGroup}/{mods.length} on</span>
                    {switchable.length > 1 && (
                      <span className="tma-group-actions">
                        <button type="button" onClick={() => setGroup(switchable, true)} disabled={switchable.every(k => moduleState(k))}>All on</button>
                        <button type="button" onClick={() => setGroup(switchable, false)} disabled={switchable.every(k => !moduleState(k))}>All off</button>
                      </span>
                    )}
                  </header>
                  <div className="tma-grid">
                    {mods.map(m => {
                      const on = moduleState(m.key)
                      const locked = isLocked(m.key)
                      const changed = isChanged(m.key)
                      const status = locked ? 'Always on'
                        : changed ? `Changed · global is ${baseline(m.key) ? 'on' : 'off'}`
                        : `Global · ${on ? 'on' : 'off'}`
                      return (
                        <label key={m.key} className={`tma-card${on ? ' on' : ''}${locked ? ' locked' : ''}${changed ? ' changed' : ''}`}
                          title={locked ? `${m.label} is always available` : `${on ? 'Turn off' : 'Turn on'} ${m.label} for ${tenant.name}`}>
                          <span className="tma-icon">{m.icon ?? <LayoutGrid size={16}/>}</span>
                          <span className="tma-text">
                            <span className="tma-name">{m.label}</span>
                            <span className="tma-status">{locked && <Lock size={10}/>}{status}</span>
                          </span>
                          <span className="cfg-mod-switch">
                            <input type="checkbox" checked={on} disabled={locked} onChange={() => toggleModule(m.key)} aria-label={m.label}/>
                            <span className="cfg-mod-track"/>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </section>
              )
            })}

            <div className={`tma-savebar${modulesDirty ? ' dirty' : ''}`}>
              <span>{modulesDirty ? 'You have unsaved changes' : 'All changes saved'}</span>
              {modulesDirty && <button className="coa-btn-outline" onClick={() => setOverrides(tenant.moduleOverrides ?? {})}>Discard</button>}
              <button className="coa-btn-primary" onClick={saveModules} disabled={savingModules || !modulesDirty}>
                <Save size={14} /> {savingModules ? 'Saving…' : 'Save Modules'}
              </button>
            </div>
          </div>
        )
      })()}/>}
      {/* ── USERS ────────────────────────────────────────────────────────── */}
      {activeTab === 'users' && (
        <TenantUsersPanel tenant={tenant} summary={summary} onSummaryChange={loadSummary} onSuccess={onSuccess} onError={onError}/>
      )}
      {/* ── CONFIG FILE ──────────────────────────────────────────────────── */}
      {activeTab === 'config' && (
        <TenantConfigPanel tenant={tenant} onSuccess={onSuccess} onError={onError}
          onImported={s => { if (s.company) onReload?.() }}/>
      )}
    </div>
  )
}
