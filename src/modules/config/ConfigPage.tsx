import { useState, useEffect } from 'react'
import type React from 'react'
import { Settings, Palette, Tag, LayoutGrid, Puzzle, ShieldCheck, Search, KeyRound, Lock, Building2, Plus, Pencil, Trash2, Check, X, Upload, RefreshCw } from 'lucide-react'
import type { SystemConfig, ModuleKey, AppTheme, Tenant, AppUser, ExtensionConfig, OrgTypeConfig } from '../../types'
import * as TenantService from '../../services/tenant.service'
import ExtensionsPage from '../extensions/ExtensionsPage'
import { THEME_PRESETS } from '../../services/themes'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { readLogo, LOGO_SHAPE_HINT } from '../../services/logo'

type Props = {
  config: SystemConfig
  onChange: (c: SystemConfig) => void
  featureFlags: { key: ModuleKey; label: string; icon: React.ReactNode; category: string; enabled: boolean; locked: boolean }[]
  onToggleFlag: (key: ModuleKey) => void
  /** true for Super Admin only — full platform config access */
  canManage: boolean
  tenants: Tenant[]
  onTenantsChange: (tenants: Tenant[]) => void
  activeTenantId: number
  activeUser: AppUser
  syncInstalled: Set<string>
  onInstall: (key: string) => void
  onUninstall: (key: string) => void
  extensionConfigs: Record<string, ExtensionConfig>
  onExtConfigChange: (key: string, cfg: ExtensionConfig) => void
}

const TIMEZONES = ['Asia/Kolkata', 'America/New_York', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore']

const CONFIG_TABS = [
  { key: 'general',    label: 'General',    Icon: Settings    },
  { key: 'appearance', label: 'Appearance', Icon: Palette     },
  { key: 'branding',   label: 'Branding',   Icon: Tag         },
  { key: 'modules',    label: 'Modules',    Icon: LayoutGrid  },
  { key: 'orgtypes',   label: 'Org Types',  Icon: Building2   },
  { key: 'security',   label: 'Security',   Icon: ShieldCheck },
  { key: 'extensions', label: 'Extensions', Icon: Puzzle      },
] as const
type ConfigTab = typeof CONFIG_TABS[number]['key']



export default function ConfigPage({ config, onChange, featureFlags, onToggleFlag, canManage, tenants, onTenantsChange, activeTenantId, activeUser, syncInstalled, onInstall, onUninstall, extensionConfigs, onExtConfigChange }: Props) {
  const [activeTab, setActiveTab] = useState<ConfigTab>('general')

  // Appearance state
  const [customPrimary, setCustomPrimary] = useState(config.theme.primaryColor)
  const [customAccent,  setCustomAccent]  = useState(config.theme.accentColor)

  // Branding state
  const [selectedTenantId, setSelectedTenantId] = useState<number>(activeTenantId)
  const selectedTenant = tenants.find(t => t.id === selectedTenantId) ?? tenants[0]
  const tenantTheme = selectedTenant?.theme ?? config.theme
  const [tenantCustomPrimary, setTenantCustomPrimary] = useState(tenantTheme.primaryColor)
  const [tenantCustomAccent,  setTenantCustomAccent]  = useState(tenantTheme.accentColor)
  const [logoError, setLogoError] = useState('')
  const [tenantBrandMode, setTenantBrandMode] = useState<'icon' | 'full'>(tenantTheme.logoUrl ? 'full' : 'icon')
  const [tenantLogoText,  setTenantLogoText]  = useState(tenantTheme.logoText  ?? '')
  const [tenantBrandName, setTenantBrandName] = useState(tenantTheme.brandName ?? '')
  const activeTenantPreset = THEME_PRESETS.find(p => p.theme.primaryColor === tenantTheme.primaryColor)
  const activePreset       = THEME_PRESETS.find(p => p.theme.primaryColor === config.theme.primaryColor)

  // Security — password reset
  const [pwSearch, setPwSearch]     = useState('')
  const [pwUsers, setPwUsers]       = useState<AppUser[]>([])
  const [pwSearching, setPwSearching] = useState(false)
  const [pwResetting, setPwResetting] = useState<number | null>(null)
  const [pwMsg, setPwMsg]           = useState<{ id: number; ok: boolean; text: string } | null>(null)

  // Org Types state
  const ALL_MODULE_KEYS: ModuleKey[] = [
    'dashboard','coa','ledgers','purchases','sales','purchase-flow','sales-flow',
    'customers','vendors','products','inventory','warehouse','pos','crm','hrm',
    'payroll','projects','helpdesk','reports','documents','notifications','budget',
    'recruitment','maintenance','surveys','branch','users','roles','settings',
  ]
  const MODULE_LABEL_MAP: Partial<Record<ModuleKey, string>> = {
    dashboard:'Dashboard', coa:'Chart of Accounts', ledgers:'Ledger',
    purchases:'Purchases', sales:'Sales', 'purchase-flow':'Purchase Flow',
    'sales-flow':'Sales Flow', customers:'Customers', vendors:'Vendors',
    products:'Products', inventory:'Inventory', warehouse:'Warehouse',
    pos:'Point of Sale', crm:'CRM', hrm:'HRM', payroll:'Payroll',
    projects:'Projects', helpdesk:'Helpdesk', reports:'Reports',
    documents:'Documents', notifications:'Notifications', budget:'Budget',
    recruitment:'Recruitment', maintenance:'Maintenance', surveys:'Surveys',
    branch:'Branches', users:'Users', roles:'Roles', settings:'Settings',
  }
  const ICON_OPTIONS = [
    'ShoppingCart','Factory','Briefcase','Stethoscope','GraduationCap',
    'Utensils','Truck','Building','Store','Globe','Landmark','Cpu',
    'FlaskConical','Leaf','Music','Plane','Ship','Hammer','Wrench','Zap',
  ]
  const [orgTypes, setOrgTypes]           = useState<OrgTypeConfig[]>([])
  const [otLoading, setOtLoading]         = useState(false)
  const [otError, setOtError]             = useState('')
  const [editingOt, setEditingOt]         = useState<OrgTypeConfig | null>(null)
  const [otForm, setOtForm] = useState({ name:'', description:'', icon:'Building2', defaultModules:[] as ModuleKey[], isActive:true })
  const [otSaving, setOtSaving]           = useState(false)
  const [otDeleting, setOtDeleting]       = useState<number | null>(null)
  const [otFormError, setOtFormError]     = useState('')
  const otFe = useFieldErrors(otForm)
  const [otFormOpen, setOtFormOpen]       = useState(false)

  const loadOrgTypes = async () => {
    setOtLoading(true); setOtError('')
    try {
      const data = await api.get<OrgTypeConfig[]>('/config/org-types')
      setOrgTypes(data)
    } catch { setOtError('Failed to load org types') }
    finally { setOtLoading(false) }
  }

  useEffect(() => {
    if (activeTab === 'orgtypes' && orgTypes.length === 0 && !otLoading) {
      void loadOrgTypes()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab])

  const openNew = () => {
    setEditingOt(null)
    setOtForm({ name:'', description:'', icon:'Building2', defaultModules:[], isActive:true })
    setOtFormError(''); otFe.reset()
    setOtFormOpen(true)
  }
  const openEdit = (ot: OrgTypeConfig) => {
    setEditingOt(ot)
    setOtForm({ name:ot.name, description:ot.description, icon:ot.icon, defaultModules:[...ot.defaultModules], isActive:ot.isActive })
    setOtFormError(''); otFe.reset()
    setOtFormOpen(true)
  }
  const cancelOt = () => { setEditingOt(null); setOtFormError(''); setOtFormOpen(false) }

  const saveOt = async () => {
    if (!otFe.validate({ name: !otForm.name.trim() && 'Name is required.' })) return
    setOtSaving(true); setOtFormError('')
    try {
      if (editingOt) {
        const updated = await api.put<OrgTypeConfig>(`/config/org-types/${editingOt.id}`, otForm)
        setOrgTypes(prev => prev.map(o => o.id === updated.id ? updated : o))
      } else {
        const created = await api.post<OrgTypeConfig>('/config/org-types', { ...otForm, sortOrder: orgTypes.length + 1 })
        setOrgTypes(prev => [...prev, created])
      }
      cancelOt()
    } catch (err) {
      setOtFormError(err instanceof Error ? err.message : 'Save failed')
    } finally { setOtSaving(false) }
  }

  const deleteOt = async (id: number) => {
    if (!confirm('Delete this org type?')) return
    setOtDeleting(id)
    try {
      await api.delete(`/config/org-types/${id}`)
      setOrgTypes(prev => prev.filter(o => o.id !== id))
    } catch { /* ignore */ }
    finally { setOtDeleting(null) }
  }

  const toggleOtModule = (key: ModuleKey) => {
    setOtForm(prev => ({
      ...prev,
      defaultModules: prev.defaultModules.includes(key)
        ? prev.defaultModules.filter(m => m !== key)
        : [...prev.defaultModules, key],
    }))
  }

  const searchUsers = async () => {
    if (!pwSearch.trim()) return
    setPwSearching(true)
    setPwMsg(null)
    try {
      const results = await api.get<AppUser[]>(`/users?q=${encodeURIComponent(pwSearch.trim())}`)
      setPwUsers(results)
    } catch { setPwUsers([]) }
    finally { setPwSearching(false) }
  }

  const resetPassword = async (user: AppUser) => {
    setPwResetting(user.id)
    setPwMsg(null)
    try {
      const res = await api.post<{ ok: boolean; email: string }>(`/users/${user.id}/reset-password`, {})
      setPwMsg({ id: user.id, ok: true, text: `New password sent to ${res.email}` })
    } catch (err) {
      setPwMsg({ id: user.id, ok: false, text: err instanceof Error ? err.message : 'Reset failed' })
    } finally { setPwResetting(null) }
  }

  // Configuration Engine is Super Admin only — guard placed after all hooks to satisfy Rules of Hooks
  if (!canManage) return <div className="module-card"><p className="notice">Configuration Engine is restricted to Super Admin.</p></div>

  return (
    <div className="module-card cfg-tabbed">

      <div className="cfg-tab-bar">
        {CONFIG_TABS.map(t => (
          <button
            key={t.key}
            className={`cfg-tab-btn${activeTab === t.key ? ' active' : ''}`}
            onClick={() => setActiveTab(t.key)}
          >
            <t.Icon size={14} />{" "}{t.label}
          </button>
        ))}
      </div>

      {/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• GENERAL â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */}
      {activeTab === 'general' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">System Settings</h3>
            <p className="cfg-panel-desc">Global ERP configuration applied across all tenants.</p>
          </div>
          <form className="settings-grid" onSubmit={e => e.preventDefault()}>
            <label>Fiscal Year
              <input maxLength={20} value={config.fiscalYear} onChange={e => onChange({ ...config, fiscalYear: e.target.value })} />
            </label>
            <label>Base Currency
              <input maxLength={10} value={config.baseCurrency} onChange={e => onChange({ ...config, baseCurrency: e.target.value.toUpperCase() })} />
            </label>
            <label>Timezone
              <select value={config.timezone} onChange={e => onChange({ ...config, timezone: e.target.value })}>
                {TIMEZONES.map(tz => <option key={tz}>{tz}</option>)}
              </select>
            </label>
            <label>Posting Lock Date
              <input type="date" value={config.postingLockDate ?? ''} onChange={e => onChange({ ...config, postingLockDate: e.target.value })} />
            </label>
            <label>Accounting Method
              <select value={config.accountingMethod} onChange={e => onChange({ ...config, accountingMethod: e.target.value as 'Cash' | 'Accrual' })}>
                <option value="Accrual">Accrual Basis</option>
                <option value="Cash">Cash Basis</option>
              </select>
            </label>
            <label className="toggle">
              <input type="checkbox" checked={config.gstEnabled} onChange={e => onChange({ ...config, gstEnabled: e.target.checked })} />
              GST / Tax Enabled
            </label>
            <label className="toggle">
              <input type="checkbox" checked={config.backDatedEntries} onChange={e => onChange({ ...config, backDatedEntries: e.target.checked })} />
              Allow Back-Dated Ledger Entries
            </label>
            <label className="toggle">
              <input type="checkbox" checked={config.enableOrgTypeSelection ?? true} onChange={e => onChange({ ...config, enableOrgTypeSelection: e.target.checked })} />
              Enable Org Type Selection on Signup
            </label>
            <label className="toggle">
              <input type="checkbox" checked={config.showExtensionsMenu} onChange={e => onChange({ ...config, showExtensionsMenu: e.target.checked })} disabled={activeUser.role !== 'Super Admin'} />
              Show Extensions Marketplace in Sidebar
            </label>
            <div className="cfg-hint" style={{ marginTop: '-0.75rem', marginBottom: '0.75rem' }}>
              This setting is stored in the tenant system config and controls the sidebar marketplace button for all users.
              {activeUser.role !== 'Super Admin' && ' Only Super Admin can change this value.'}
            </div>
          </form>
        </div>
      )}

      {/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• APPEARANCE â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */}
      {activeTab === 'appearance' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">Appearance</h3>
            <p className="cfg-panel-desc">Global color theme applied as the default for all tenants.</p>
          </div>

          <p className="cfg-theme-label">Preset Themes</p>
          <div className="cfg-theme-presets">
            {THEME_PRESETS.map(p => (
              <button
                key={p.name}
                className={`cfg-theme-swatch${activePreset?.name === p.name ? ' active' : ''}`}
                style={{ '--swatch': p.theme.primaryColor } as React.CSSProperties}
                onClick={() => {
                  onChange({ ...config, theme: { ...p.theme, logoUrl: config.theme.logoUrl, logoText: config.theme.logoText, brandName: config.theme.brandName } })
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

          <p className="cfg-theme-label" style={{ marginTop: '1.5rem' }}>Custom Colors</p>
          <div className="cfg-theme-custom">
            <label className="cfg-theme-color-row">
              <span>Primary Color</span>
              <div className="cfg-theme-color-input-wrap">
                <input type="color" value={customPrimary} onChange={e => setCustomPrimary(e.target.value)} />
                <input type="text" value={customPrimary} maxLength={7} onChange={e => setCustomPrimary(e.target.value)} className="cfg-theme-hex-input" />
              </div>
            </label>
            <label className="cfg-theme-color-row">
              <span>Accent Color</span>
              <div className="cfg-theme-color-input-wrap">
                <input type="color" value={customAccent} onChange={e => setCustomAccent(e.target.value)} />
                <input type="text" value={customAccent} maxLength={7} onChange={e => setCustomAccent(e.target.value)} className="cfg-theme-hex-input" />
              </div>
            </label>
            <button
              className="cfg-theme-apply-btn"
              onClick={() => onChange({ ...config, theme: { ...config.theme, primaryColor: customPrimary, accentColor: customAccent } })}
            >Apply Custom</button>
          </div>

          <div className="cfg-theme-preview">
            <span className="cfg-preview-label">Preview</span>
            <div className="cfg-preview-strip">
              <div className="cfg-preview-nav" style={{ background: config.theme.darkColor }}>
                <div className="cfg-preview-logo" style={{ background: config.theme.primaryColor }} />
                <div className="cfg-preview-nav-item active" style={{ background: config.theme.primaryColor }} />
                <div className="cfg-preview-nav-item" />
                <div className="cfg-preview-nav-item" />
              </div>
              <div className="cfg-preview-main">
                <div className="cfg-preview-btn" style={{ background: config.theme.primaryColor }}>Button</div>
                <div className="cfg-preview-chip" style={{ background: config.theme.lightTint, color: config.theme.primaryColor }}>Badge</div>
                <div className="cfg-preview-accent" style={{ background: config.theme.accentColor }} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• BRANDING â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */}
      {activeTab === 'branding' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">Tenant Branding</h3>
            <p className="cfg-panel-desc">Per-tenant logo, sidebar identity and color overrides.</p>
          </div>

          <div className="cfg-branding-layout">
            {/* Left: tenant picker (Super Admin can manage any tenant's branding) */}
            <div className="cfg-branding-left">
              <p className="cfg-theme-label">Select Tenant</p>
              <select
                className="cfg-tenant-select"
                value={selectedTenantId}
                onChange={e => {
                  const id = Number(e.target.value)
                  setSelectedTenantId(id)
                  const t = tenants.find(x => x.id === id)
                  const th = t?.theme ?? config.theme
                  setTenantCustomPrimary(th.primaryColor)
                  setTenantCustomAccent(th.accentColor)
                  setTenantBrandMode(th.logoUrl ? 'full' : 'icon')
                  setTenantLogoText(th.logoText ?? '')
                  setTenantBrandName(th.brandName ?? '')
                }}
              >
                {tenants.map(t => (
                  <option key={t.id} value={t.id}>{t.name} ({t.code})</option>
                ))}
              </select>

              <p className="cfg-theme-label" style={{ marginTop: '1.1rem' }}>Brand Identity</p>
              <div className="cfg-brand-mode-picker">
                <label className={`cfg-brand-mode-option${tenantBrandMode === 'icon' ? ' active' : ''}`}>
                  <input type="radio" name="tenantBrandMode" value="icon"
                    checked={tenantBrandMode === 'icon'}
                    onChange={() => {
                      setTenantBrandMode('icon')
                      const updated: AppTheme = { ...tenantTheme, logoUrl: undefined }
                      onTenantsChange(TenantService.updateTenantTheme(tenants, selectedTenant.id, updated))
                    }} />
                  Icon &amp; Name
                </label>
                <label className={`cfg-brand-mode-option${tenantBrandMode === 'full' ? ' active' : ''}`}>
                  <input type="radio" name="tenantBrandMode" value="full"
                    checked={tenantBrandMode === 'full'}
                    onChange={() => setTenantBrandMode('full')} />
                  Full Logo
                </label>
              </div>

              {tenantBrandMode === 'icon' ? (
                <div className="cfg-brand-icon-fields">
                  <label className="cfg-theme-color-row">
                    <span>Icon Initials</span>
                    <input type="text" maxLength={3} placeholder="AC" value={tenantLogoText} onChange={e => setTenantLogoText(e.target.value)} className="cfg-brand-text-input" />
                  </label>
                  <label className="cfg-theme-color-row">
                    <span>Brand Name</span>
                    <input maxLength={100} type="text" placeholder="Acme Corp" value={tenantBrandName} onChange={e => setTenantBrandName(e.target.value)} className="cfg-brand-text-input" />
                  </label>
                  <button
                    className="cfg-theme-apply-btn"
                    onClick={() => {
                      const updated: AppTheme = { ...tenantTheme, logoText: tenantLogoText, brandName: tenantBrandName, logoUrl: undefined }
                      onTenantsChange(TenantService.updateTenantTheme(tenants, selectedTenant.id, updated))
                    }}
                  >Apply Brand</button>
                </div>
              ) : (
                <div className="cfg-brand-logo-upload">
                  {tenantTheme.logoUrl && (
                    <div className="cfg-logo-preview-wrap">
                      <img src={tenantTheme.logoUrl} className="cfg-logo-preview" alt="Brand logo" />
                      <button className="cfg-logo-remove-btn" onClick={() => {
                        const updated: AppTheme = { ...tenantTheme, logoUrl: undefined }
                        onTenantsChange(TenantService.updateTenantTheme(tenants, selectedTenant.id, updated))
                        setTenantBrandMode('icon')
                      }}>Remove</button>
                    </div>
                  )}
                  <label className="cfg-logo-upload-btn">
                    <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" style={{ display: 'none' }}
                      onChange={e => {
                        const file = e.target.files?.[0]
                        e.target.value = ''
                        if (!file) return
                        setLogoError('')
                        readLogo(file)
                          .then(url => {
                            const updated: AppTheme = { ...tenantTheme, logoUrl: url }
                            onTenantsChange(TenantService.updateTenantTheme(tenants, selectedTenant.id, updated))
                          })
                          .catch((err: unknown) => setLogoError(err instanceof Error ? err.message : 'Could not use that image'))
                      }}
                    />
                    {tenantTheme.logoUrl ? <><RefreshCw size={13}/> Replace Logo</> : <><Upload size={13}/> Upload Logo</>}
                  </label>
                  <p className="cfg-logo-hint">{LOGO_SHAPE_HINT} · Transparent background recommended</p>
                  {logoError && <p className="cfg-logo-hint" style={{ color: '#dc2626' }} role="alert">{logoError}</p>}
                </div>
              )}
            </div>

            {/* Right: theme presets + custom colors + preview */}
            <div className="cfg-branding-right">
              <p className="cfg-theme-label">Theme Presets</p>
              <div className="cfg-theme-presets">
                {THEME_PRESETS.map(p => (
                  <button
                    key={p.name}
                    className={`cfg-theme-swatch${activeTenantPreset?.name === p.name ? ' active' : ''}`}
                    style={{ '--swatch': p.theme.primaryColor } as React.CSSProperties}
                    onClick={() => {
                      setTenantCustomPrimary(p.theme.primaryColor)
                      setTenantCustomAccent(p.theme.accentColor)
                      const merged: AppTheme = {
                        ...p.theme,
                        logoText:  tenantLogoText,
                        brandName: tenantBrandName,
                        logoUrl:   tenantBrandMode === 'full' ? tenantTheme.logoUrl : undefined,
                      }
                      onTenantsChange(TenantService.updateTenantTheme(tenants, selectedTenant.id, merged))
                    }}
                    title={p.name}
                  >
                    <span className="cfg-theme-swatch-dot" />
                    <span className="cfg-theme-swatch-label">{p.icon} {p.name}</span>
                  </button>
                ))}
              </div>

              <p className="cfg-theme-label" style={{ marginTop: '1.25rem' }}>Custom Colors</p>
              <div className="cfg-theme-custom">
                <label className="cfg-theme-color-row">
                  <span>Primary</span>
                  <div className="cfg-theme-color-input-wrap">
                    <input type="color" value={tenantCustomPrimary} onChange={e => setTenantCustomPrimary(e.target.value)} />
                    <input type="text" value={tenantCustomPrimary} maxLength={7} onChange={e => setTenantCustomPrimary(e.target.value)} className="cfg-theme-hex-input" />
                  </div>
                </label>
                <label className="cfg-theme-color-row">
                  <span>Accent</span>
                  <div className="cfg-theme-color-input-wrap">
                    <input type="color" value={tenantCustomAccent} onChange={e => setTenantCustomAccent(e.target.value)} />
                    <input type="text" value={tenantCustomAccent} maxLength={7} onChange={e => setTenantCustomAccent(e.target.value)} className="cfg-theme-hex-input" />
                  </div>
                </label>
                <button
                  className="cfg-theme-apply-btn"
                  onClick={() => {
                    const updated: AppTheme = { ...tenantTheme, primaryColor: tenantCustomPrimary, accentColor: tenantCustomAccent }
                    onTenantsChange(TenantService.updateTenantTheme(tenants, selectedTenant.id, updated))
                  }}
                >Apply to Tenant</button>
              </div>

              <div className="cfg-theme-preview">
                <span className="cfg-preview-label">Preview — {selectedTenant?.name}</span>
                <div className="cfg-preview-strip">
                  <div className="cfg-preview-nav" style={{ background: tenantTheme.darkColor }}>
                    <div className="cfg-preview-logo" style={{ background: tenantTheme.primaryColor }}>
                      {tenantTheme.logoUrl && <img src={tenantTheme.logoUrl} style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: 4 }} alt="" />}
                    </div>
                    <div className="cfg-preview-nav-item active" style={{ background: tenantTheme.primaryColor }} />
                    <div className="cfg-preview-nav-item" />
                    <div className="cfg-preview-nav-item" />
                  </div>
                  <div className="cfg-preview-main">
                    <div className="cfg-preview-btn" style={{ background: tenantTheme.primaryColor }}>Button</div>
                    <div className="cfg-preview-chip" style={{ background: tenantTheme.lightTint, color: tenantTheme.primaryColor }}>Badge</div>
                    <div className="cfg-preview-accent" style={{ background: tenantTheme.accentColor }} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• MODULES â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */}
      {activeTab === 'modules' && (() => {
        const FLAG_CAT_ORDER = ['Core','Sales','Procurement','Inventory','Finance','HR','Operations','Support','Reports','Administration','Config','Communication']
        const grouped = FLAG_CAT_ORDER
          .map(cat => ({ cat, items: featureFlags.filter(f => f.category === cat) }))
          .filter(g => g.items.length > 0)
        const total   = featureFlags.length
        const enabled = featureFlags.filter(f => f.enabled).length
        const locked  = featureFlags.filter(f => f.locked).length
        return (
          <div className="cfg-tab-panel">
            <div className="cfg-panel-header">
              <h3 className="cfg-panel-title">Module Registry</h3>
              <p className="cfg-panel-desc">Enable or disable ERP modules platform-wide. Locked modules are always on.</p>
            </div>

            {/* ── summary bar ── */}
            <div className="cfg-mod-summary-bar">
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num">{total}</span>
                <span className="cfg-mod-summary-lbl">Total</span>
              </div>
              <div className="cfg-mod-summary-sep" />
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num cfg-mod-summary-ok">{enabled}</span>
                <span className="cfg-mod-summary-lbl">Enabled</span>
              </div>
              <div className="cfg-mod-summary-sep" />
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num">{total - enabled}</span>
                <span className="cfg-mod-summary-lbl">Disabled</span>
              </div>
              <div className="cfg-mod-summary-sep" />
              <div className="cfg-mod-summary-item">
                <span className="cfg-mod-summary-num cfg-mod-summary-lock">{locked}</span>
                <span className="cfg-mod-summary-lbl">Locked</span>
              </div>
            </div>

            {/* ── category groups ── */}
            {grouped.map(({ cat, items }) => (
              <div key={cat} className="cfg-mod-group">
                <div className="cfg-mod-group-header">{cat}</div>
                <div className="cfg-module-grid">
                  {items.map(f => (
                    <div key={f.key} className={`cfg-module-card${f.enabled ? ' enabled' : ''}${f.locked ? ' locked' : ''}`}>
                      <div className="cfg-module-card-top">
                        <span className="cfg-module-icon">{f.icon}</span>
                        <span className="cfg-module-name">{f.label}</span>
                        {f.locked && <Lock size={11} className="cfg-module-lock-icon" />}
                      </div>
                      <label className={`cfg-mod-toggle${f.locked ? ' disabled' : ''}`}>
                        <span className="cfg-mod-switch">
                          <input
                            type="checkbox"
                            checked={f.enabled}
                            disabled={f.locked}
                            onChange={() => onToggleFlag(f.key)}
                          />
                          <span className="cfg-mod-track" />
                          <span className="cfg-mod-thumb" />
                        </span>
                        <span className={`cfg-mod-label${f.enabled ? ' on' : ''}`}>
                          {f.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      })()}

      {activeTab === 'security' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">Password Reset</h3>
            <p className="cfg-panel-sub">Search for a user and send them a new auto-generated password by email.</p>
          </div>

          <div className="cfg-security-search-row">
            <div className="cfg-security-input-wrap">
              <Search size={14} className="cfg-security-search-icon" />
              <input maxLength={100}
                className="cfg-security-input"
                type="text"
                placeholder="Search by name or email…"
                value={pwSearch}
                onChange={e => setPwSearch(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && searchUsers()}
              />
            </div>
            <button className="cfg-security-search-btn" onClick={searchUsers} disabled={pwSearching}>
              {pwSearching ? 'Searching…' : 'Search'}
            </button>
          </div>

          {pwUsers.length > 0 && (
            <table className="cfg-security-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pwUsers.map(u => (
                  <tr key={u.id}>
                    <td>{u.name}</td>
                    <td>{u.email}</td>
                    <td><span className="cfg-security-role">{u.role}</span></td>
                    <td>
                      <button
                        className="cfg-security-reset-btn"
                        disabled={pwResetting === u.id}
                        onClick={() => resetPassword(u)}
                      >
                        <KeyRound size={13} />
                        {pwResetting === u.id ? 'Sending…' : 'Reset Password'}
                      </button>
                      {pwMsg?.id === u.id && (
                        <span className={`cfg-security-msg ${pwMsg.ok ? 'ok' : 'err'}`}>
                          {pwMsg.text}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {pwUsers.length === 0 && !pwSearching && pwSearch && (
            <p className="cfg-security-empty">No users found for "{pwSearch}".</p>
          )}
        </div>
      )}

      {activeTab === 'extensions' && (
        <div className="cfg-ext-panel">
          <ExtensionsPage
            activeUser={activeUser}
            syncInstalled={syncInstalled}
            onInstall={onInstall}
            onUninstall={onUninstall}
            adminMode
            configMode
            extensionConfigs={extensionConfigs}
            onExtConfigChange={onExtConfigChange}
          />
        </div>
      )}

      {/* ══════════════════════ ORG TYPES ══════════════════════ */}
      {activeTab === 'orgtypes' && (
        <div className="cfg-tab-panel">
          <div className="cfg-panel-header">
            <h3 className="cfg-panel-title">Organisation Types</h3>
            <p className="cfg-panel-desc">Define org types shown on the signup page. Set default modules for each type.</p>
          </div>

          {/* ── toolbar ── */}
          <div className="cfg-ot-toolbar">
            <button className="cfg-ot-add-btn" onClick={openNew}>
              <Plus size={14}/> New Org Type
            </button>
            {otError && <span className="cfg-ot-error">{otError}</span>}
            {otLoading && <span className="cfg-ot-loading">Loading…</span>}
          </div>

          {/* ── inline create/edit form ── */}
          {otFormOpen && (
            <div className="cfg-ot-form">
              <div className="cfg-ot-form-row">
                <div className="cfg-ot-field">
                  <label className="cfg-ot-label">Name <span className="req">*</span></label>
                  <input maxLength={100} className={otFe.cls('name', 'cfg-ot-input')} value={otForm.name}
                    onChange={e => setOtForm(p => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Retail" />
                  <FieldError msg={otFe.errors.name}/>
                </div>
                <div className="cfg-ot-field cfg-ot-field--desc">
                  <label className="cfg-ot-label">Description</label>
                  <input maxLength={2000} className="cfg-ot-input" value={otForm.description}
                    onChange={e => setOtForm(p => ({ ...p, description: e.target.value }))}
                    placeholder="Short description shown on signup card" />
                </div>
                <div className="cfg-ot-field cfg-ot-field--icon">
                  <label className="cfg-ot-label">Icon</label>
                  <select className="cfg-ot-input" value={otForm.icon}
                    onChange={e => setOtForm(p => ({ ...p, icon: e.target.value }))}>
                    {ICON_OPTIONS.map(ic => <option key={ic} value={ic}>{ic}</option>)}
                  </select>
                </div>
                <div className="cfg-ot-field cfg-ot-field--icon">
                  <label className="cfg-ot-label">Status</label>
                  <select className="cfg-ot-input" value={otForm.isActive ? 'Active' : 'Inactive'}
                    onChange={e => setOtForm(p => ({ ...p, isActive: e.target.value === 'Active' }))}
                    title="Only Active types are offered on the sign-up page">
                    <option>Active</option>
                    <option>Inactive</option>
                  </select>
                </div>
              </div>

              <div className="cfg-ot-modules-label">
                Default Modules
                <span className="cfg-ot-modules-count">{otForm.defaultModules.length} selected</span>
              </div>
              <div className="cfg-ot-modules-grid">
                {ALL_MODULE_KEYS.map(key => {
                  const on = otForm.defaultModules.includes(key)
                  return (
                    <button key={key}
                      className={`cfg-ot-mod-chip${on ? ' on' : ''}`}
                      onClick={() => toggleOtModule(key)}>
                      {on && <Check size={10}/>} {MODULE_LABEL_MAP[key] ?? key}
                    </button>
                  )
                })}
              </div>

              {otFormError && <p className="cfg-ot-form-err">{otFormError}</p>}
              <div className="cfg-ot-form-actions">
                <button className="cfg-ot-save-btn" onClick={saveOt} disabled={otSaving}>
                  <Check size={13}/>{otSaving ? 'Saving…' : (editingOt ? 'Update' : 'Create')}
                </button>
                <button className="cfg-ot-cancel-btn" onClick={cancelOt}><X size={13}/> Cancel</button>
              </div>
            </div>
          )}

          {/* ── list ── */}
          {orgTypes.length === 0 && !otLoading && (
            <div className="cfg-ot-empty">No org types yet. Click "New Org Type" to create one.</div>
          )}
          <div className="cfg-ot-list">
            {orgTypes.map(ot => (
              <div key={ot.id} className={`cfg-ot-row${!ot.isActive ? ' inactive' : ''}`}>
                <div className="cfg-ot-row-icon"><Building2 size={18}/></div>
                <div className="cfg-ot-row-main">
                  <div className="cfg-ot-row-name">
                    {ot.name}
                    {!ot.isActive && <span className="cfg-ot-inactive-badge">Inactive</span>}
                    <span className="cfg-ot-icon-badge">{ot.icon}</span>
                  </div>
                  <div className="cfg-ot-row-desc">{ot.description}</div>
                  <div className="cfg-ot-row-modules">
                    {ot.defaultModules.slice(0, 8).map(m => (
                      <span key={m} className="cfg-ot-mod-tag">{MODULE_LABEL_MAP[m] ?? m}</span>
                    ))}
                    {ot.defaultModules.length > 8 && (
                      <span className="cfg-ot-mod-tag cfg-ot-mod-more">+{ot.defaultModules.length - 8} more</span>
                    )}
                  </div>
                </div>
                <div className="cfg-ot-row-actions">
                  <button className="cfg-ot-edit-btn" onClick={() => openEdit(ot)}><Pencil size={13}/></button>
                  <button className="cfg-ot-del-btn" disabled={otDeleting === ot.id} onClick={() => deleteOt(ot.id)}>
                    <Trash2 size={13}/>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  )
}
