import { useState, useEffect } from 'react'
import {
  Building2, Calendar,
  Save, RotateCcw, Palette,
  CreditCard, CheckCircle2, Zap, Upload, RefreshCw, Trash2,
} from 'lucide-react'
import InvoiceDefaultsTab from './InvoiceDefaultsTab'
import { BC_ITEMS } from '../shared/businessControl'
import { useShell } from '../../contexts/ShellContext'
import CompanyProfileSection from './CompanyProfileSection'
import SignInAddressSection from './SignInAddressSection'
import OrgPlansSection from './OrgPlansSection'
import BankAccountsSection from './BankAccountsSection'
import DiscountsSection from './DiscountsSection'
import NumberSeriesSection from './NumberSeriesSection'
import type { SystemConfig, AccountingMethod, AppUser, Tenant, AppTheme, Plan } from '../../types'
import { THEME_PRESETS } from '../../services/themes'
import { api } from '../../services/api'
import { fiscalYearOptions } from '../../services/fiscalYear'
import { readLogo, LOGO_SHAPE_HINT } from '../../services/logo'
import { usePagedRows } from '../shared/tableUtils'
import GstLookupSection from './GstLookupSection'
import PayBillDialog, { type BillingInvoice, type PayTo } from './PayBillDialog'


type Props = {
  config: SystemConfig
  onChange: (config: SystemConfig) => void
  activeUser: AppUser
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
  tenants: Tenant[]
  /** Called with the tenant record after its branding is saved on the server */
  onTenantUpdated: (tenant: Tenant) => void
  onUpgrade: () => void
}


const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD']

const ACCOUNTING_METHODS: AccountingMethod[] = ['Accrual', 'Cash']



const SECTION_SUB: Record<string, string> = {
  company:  'Your company details — printed on every invoice, quotation, purchase order and letter.',
  finance:  'Financial year, currency, accounting method, GST and posting controls.',
  invoice:  'Numbering, due dates and tax defaults for new invoices.',
  branding: 'Logo, brand name and app colours for your organisation.',
  billing:  'Your BOSS Cloud plan, bills and payments.',
}

export default function SettingsPage({ config, onChange, activeUser, onSuccess, onError, tenants, onTenantUpdated, onUpgrade }: Props) {
  const activeTenant = tenants.find(t => t.id === activeUser.tenantId)

  // Fetch available platform plans independently (same as PlanUpgradePage)
  const [availablePlans, setAvailablePlans] = useState<Plan[]>([])
  const [plansLoaded, setPlansLoaded] = useState(false)
  useEffect(() => {
    api.get<Plan[]>('/plans/available').then(setAvailablePlans).catch(() => {}).finally(() => setPlansLoaded(true))
  }, [])

  // Fetch real billing invoices for this tenant
  const [billingInvoices, setBillingInvoices] = useState<BillingInvoice[]>([])
  useEffect(() => {
    api.get<BillingInvoice[]>('/billing/invoices').then(setBillingInvoices).catch(() => {})
  }, [])

  const currentPlan  = availablePlans.find(p => p.id === activeTenant?.planId) ?? null
  // On a private plan (e.g. Angel): not listed for tenants — managed by the platform administrator
  const privatePlan  = plansLoaded && !currentPlan && !!activeTenant?.planId && activeUser?.role !== 'Super Admin' && !activeUser?.support
  const planPrice    = currentPlan?.monthlyPrice ?? 0
  const planCurrency = currentPlan?.currency ?? 'INR'
  const planFeatures = currentPlan?.features ?? []
  // The Super Admin on the platform organisation: plans of every organisation (the platform has none)
  const platformAdmin = activeUser.role === 'Super Admin' && !activeUser.support && activeUser.tenantId === 1
  // Platform support inside an organisation: change its plan (private plans included)
  const [planPick, setPlanPick] = useState<number | null>(null)
  const [planSaving, setPlanSaving] = useState(false)
  const changePlan = async () => {
    if (!activeTenant || !planPick) return
    setPlanSaving(true)
    try {
      const r = await api.post<{ toPlanName: string }>(`/tenants/${activeTenant.id}/upgrade-plan`, { planId: planPick, notes: 'Changed by platform support' })
      onTenantUpdated({ ...activeTenant, planId: planPick })
      setPlanPick(null)
      onSuccess(`Plan changed to ${r.toPlanName}`)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not change the plan') }
    finally { setPlanSaving(false) }
  }

  const [draft, setDraft] = useState<SystemConfig>({ ...config })
  const [dirty, setDirty] = useState(false)
  const { settingsTab: activeTab } = useShell()
  const section = BC_ITEMS.find(i => i.module === 'settings' && i.tab === activeTab)

  // Billing state: bills are paid by bank transfer / UPI to the platform and marked paid by it
  const [showFeatures, setShowFeatures] = useState(false)
  const [payBill, setPayBill] = useState<BillingInvoice | null>(null)
  const [payTo, setPayTo] = useState<PayTo | null>(null)
  const dueBills = billingInvoices.filter(b => b.status === 'Due')
  const verifyingBills = billingInvoices.filter(b => b.status === 'Submitted')
  const openPay = (bill: BillingInvoice) => {
    setPayBill(bill)
    if (!payTo) api.get<PayTo>('/billing/pay-to').then(setPayTo).catch(() => setPayTo({ payee: '', accounts: [] }))
  }

  // Tenant branding state — locked to own tenant
  const selectedTenantId = activeUser.tenantId
  const selectedTenant = tenants.find(t => t.id === selectedTenantId) ?? tenants[0]
  const tenantTheme: AppTheme = { ...config.theme, ...selectedTenant?.theme }
  const [tCustomPrimary, setTCustomPrimary] = useState(tenantTheme.primaryColor)
  const [tCustomAccent,  setTCustomAccent]  = useState(tenantTheme.accentColor)
  const [tLogoText,  setTLogoText]  = useState(tenantTheme.logoText  ?? selectedTenant?.name.slice(0, 2).toUpperCase() ?? 'BE')
  const [tBrandName, setTBrandName] = useState(tenantTheme.brandName ?? selectedTenant?.name ?? 'BOSS Cloud')
  const activeTenantPreset = THEME_PRESETS.find(p => p.theme.primaryColor === tenantTheme.primaryColor)
  const [brandSaving, setBrandSaving] = useState(false)

  /** Save branding for the user's own tenant (server merges onto the current theme) */
  const saveBranding = async (patch: Partial<Omit<AppTheme, 'logoUrl'>> & { logoUrl?: string | null }, message: string) => {
    setBrandSaving(true)
    try {
      const updated = await api.put<Tenant>('/tenants/me/branding', patch)
      onTenantUpdated(updated)
      onSuccess(message)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save branding')
    } finally {
      setBrandSaving(false)
    }
  }

  const handleLogoFile = async (file: File | undefined) => {
    if (!file) return
    try {
      await saveBranding({ logoUrl: await readLogo(file) }, 'Logo updated')
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not use that image')
    }
  }

  const set = <K extends keyof SystemConfig>(k: K, v: SystemConfig[K]) => {
    setDraft(p => ({ ...p, [k]: v }))
    setDirty(true)
  }

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault()
    if (activeTab !== 'finance') return   // other sections save with their own buttons
    onChange(draft)
    setDirty(false)
    onSuccess('Finance & tax settings saved')
  }

  const handleReset = () => {
    setDraft({ ...config })
    setDirty(false)
  }

  const { paged: pagedBills, pager: pagerBills } = usePagedRows(billingInvoices, 'invoice')

  return (
    <div className="module-card">
      <div className="bc-section-head">
        <span className="bc-section-icon">{section?.icon}</span>
        <div>
          <div className="bc-section-title">{section?.label ?? 'Settings'}</div>
          <div className="bc-section-sub">{SECTION_SUB[activeTab]}</div>
        </div>
      </div>

      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>

        {/* ── Invoice defaults tab (saves on its own, not via the form) ── */}
        {activeTab === 'invoice' && (
          <InvoiceDefaultsTab
            canEdit={['Super Admin', 'Admin', 'Finance Manager'].includes(activeUser.role)}
            onSuccess={onSuccess}
            onError={onError}
          />
        )}

        {/* ── Company Profile ──────────────────────────────────────── */}
        {activeTab === 'company' && (
          <>
            <CompanyProfileSection
              tenant={tenants.find(t => t.id === activeUser.tenantId)}
              canEdit={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'}
              onSaved={onTenantUpdated}
              onSuccess={onSuccess}
              onError={onError}
            />
            <SignInAddressSection
              tenants={tenants}
              activeTenantId={activeUser.tenantId}
              isSuperAdmin={activeUser.role === 'Super Admin'}
              onSaved={onTenantUpdated}
              onSuccess={onSuccess}
              onError={onError}
            />
          </>
        )}

        {/* ── Finance & Tax ───────────────────────────────────────── */}
        {activeTab === 'finance' && (<>
          <section className="settings-section">
            <div className="settings-section-header">
              <Building2 size={15}/>
              <span>Financials</span>
            </div>
            <div className="settings-grid-2">
              <label className="settings-field">
                <span>Fiscal Year</span>
                <select value={draft.fiscalYear} onChange={e => set('fiscalYear', e.target.value)}>
                  {fiscalYearOptions(draft.fiscalYear).map(fy => <option key={fy} value={fy}>{fy}</option>)}
                </select>
              </label>
              <label className="settings-field">
                <span>Base Currency</span>
                <select value={draft.baseCurrency} onChange={e => set('baseCurrency', e.target.value)}>
                  {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="settings-field">
                <span>Accounting Method</span>
                <select value={draft.accountingMethod} onChange={e => set('accountingMethod', e.target.value as AccountingMethod)}>
                  {ACCOUNTING_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </label>
              <label className="settings-field">
                <span>Prices</span>
                <select value={draft.wholeRupeePrices ? 'whole' : 'paise'} aria-label="Prices" onChange={e => set('wholeRupeePrices', e.target.value === 'whole')}>
                  <option value="paise">Paise allowed (e.g. ₹199.50)</option>
                  <option value="whole">Whole rupees only (₹199.50 → ₹200)</option>
                </select>
                <small className="inv-def-hint">{draft.wholeRupeePrices
                  ? 'Product prices and line prices on sales, purchases and POS are rounded to whole rupees when entered and when saved. Totals can still show paise from GST or % discounts.'
                  : 'Turn on to keep every price in whole rupees.'}</small>
              </label>
              <div className="settings-field">
                <span>GST</span>
                <div className="gst-readonly">{draft.gstEnabled ? 'Enabled' : 'Disabled'}</div>
                <small className="inv-def-hint">Switched on/off in <b>GST → GST Settings</b></small>
              </div>
              <div className="settings-field">
                <span>Accounts</span>
                <div className="gst-readonly" aria-label="Accounting style">{(draft.accountingStyle ?? 'boss') === 'tally' ? 'Tally Accounts' : 'BOSS Accounts'}</div>
                <small className="inv-def-hint">Set by your BOSS Cloud provider (Tenant Management → Modules)</small>
              </div>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-header">
              <Calendar size={15}/>
              <span>Posting Controls</span>
            </div>
            <div className="settings-grid-2">
              <label className="settings-field">
                <span>Posting Lock Date</span>
                <input
                  type="date"
                  value={draft.postingLockDate ?? ''}
                  onChange={e => set('postingLockDate', e.target.value)}
                />
              </label>
              <label className="settings-field">
                <span>Back-Dated Entries</span>
                <div className="settings-toggle-row">
                  <input
                    type="checkbox"
                    id="backdate-toggle"
                    checked={draft.backDatedEntries}
                    onChange={e => set('backDatedEntries', e.target.checked)}
                  />
                  <label htmlFor="backdate-toggle" className="settings-toggle-label">
                    {draft.backDatedEntries ? 'Allowed' : 'Not Allowed'}
                  </label>
                </div>
              </label>
            </div>
          </section>

          {/* The platform's own: one GST lookup key for every organisation */}
          {platformAdmin && <GstLookupSection onSuccess={onSuccess} onError={onError}/>}
        </>)}

        {/* ── Branding tab ─────────────────────────────────────────── */}
        {activeTab === 'branding' && (
          <section className="settings-section">
            <div className="settings-section-header">
              <Palette size={15}/>
              <span>Tenant Branding</span>
            </div>

            <div className="settings-branding-body">
              {/* Own-tenant badge — Admin is locked to their own brand only */}
              <div className="cfg-own-tenant-badge" style={{ marginBottom: '0.75rem' }}>
                <span className="cfg-own-tenant-label">Your organisation</span>
                <span className="cfg-own-tenant-name">{selectedTenant?.name}</span>
              </div>

              {/* Brand logo — shown in the topbar and on the mobile menu */}
              <div className="settings-logo">
                <div className="cfg-theme-label">Brand Logo</div>
                <div className="settings-logo-row">
                  <div className={`settings-logo-preview${tenantTheme.logoUrl ? '' : ' is-empty'}`}>
                    {tenantTheme.logoUrl
                      ? <img src={tenantTheme.logoUrl} alt={`${selectedTenant?.name} logo`}/>
                      : <span style={{ background: tenantTheme.primaryColor }}>{tLogoText.slice(0, 2) || 'BE'}</span>}
                  </div>
                  <div className="settings-logo-actions">
                    <label className={`coa-btn-primary settings-logo-upload${brandSaving ? ' is-disabled' : ''}`}>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        disabled={brandSaving}
                        onChange={e => { void handleLogoFile(e.target.files?.[0]); e.target.value = '' }}
                      />
                      {tenantTheme.logoUrl ? <><RefreshCw size={13}/> Replace logo</> : <><Upload size={13}/> Upload logo</>}
                    </label>
                    {tenantTheme.logoUrl && (
                      <button type="button" className="coa-btn-outline" disabled={brandSaving}
                        onClick={() => void saveBranding({ logoUrl: null }, 'Logo removed')}>
                        <Trash2 size={13}/> Remove
                      </button>
                    )}
                    <p className="settings-logo-hint">
                      {LOGO_SHAPE_HINT} · a transparent background works best.
                      The logo is shown on its own, centred. Without a logo, your initials and brand name are shown.
                    </p>
                  </div>
                </div>
              </div>

              {/* Preset swatches */}
              <div>
                <div className="cfg-theme-label">Theme Presets</div>
                <div className="cfg-theme-presets">
                  {THEME_PRESETS.map(p => (
                    <button
                      key={p.name}
                      type="button"
                      className={`cfg-theme-swatch${activeTenantPreset?.name === p.name ? ' active' : ''}`}
                      style={{ '--swatch': p.theme.primaryColor } as React.CSSProperties}
                      disabled={brandSaving}
                      onClick={() => {
                        setTCustomPrimary(p.theme.primaryColor)
                        setTCustomAccent(p.theme.accentColor)
                        void saveBranding(p.theme, `Theme "${p.name}" applied to ${selectedTenant.name}`)
                      }}
                      title={p.name}
                    >
                      <span className="cfg-theme-swatch-dot" />
                      <span className="cfg-theme-swatch-label">{p.icon} {p.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom colors + logo */}
              <div className="cfg-theme-custom">
                <label className="cfg-theme-color-row">
                  <span>Primary Color</span>
                  <div className="cfg-theme-color-input-wrap">
                    <input type="color" value={tCustomPrimary} onChange={e => setTCustomPrimary(e.target.value)} />
                    <input type="text" value={tCustomPrimary} maxLength={7} onChange={e => setTCustomPrimary(e.target.value)} className="cfg-theme-hex-input" />
                  </div>
                </label>
                <label className="cfg-theme-color-row">
                  <span>Accent Color</span>
                  <div className="cfg-theme-color-input-wrap">
                    <input type="color" value={tCustomAccent} onChange={e => setTCustomAccent(e.target.value)} />
                    <input type="text" value={tCustomAccent} maxLength={7} onChange={e => setTCustomAccent(e.target.value)} className="cfg-theme-hex-input" />
                  </div>
                </label>
                <label className="cfg-theme-color-row">
                  <span>Logo Initials</span>
                  <input
                    type="text"
                    value={tLogoText}
                    maxLength={3}
                    placeholder="e.g. AC"
                    onChange={e => setTLogoText(e.target.value.toUpperCase())}
                    className="cfg-theme-hex-input"
                    style={{ width: 60, textAlign: 'center', letterSpacing: '0.05em' }}
                  />
                </label>
                <label className="cfg-theme-color-row">
                  <span>Brand Name</span>
                  <input
                    type="text"
                    value={tBrandName}
                    maxLength={32}
                    placeholder="e.g. Acme Corp"
                    onChange={e => setTBrandName(e.target.value)}
                    className="cfg-theme-hex-input"
                    style={{ width: 160 }}
                  />
                </label>
                <button
                  type="button"
                  className="cfg-theme-apply-btn"
                  disabled={brandSaving}
                  onClick={() => void saveBranding(
                    { primaryColor: tCustomPrimary, accentColor: tCustomAccent, logoText: tLogoText, brandName: tBrandName },
                    `Branding applied to ${selectedTenant.name}`,
                  )}
                >
                  Apply to Tenant
                </button>
              </div>

              {/* Live preview */}
              <div className="cfg-theme-preview">
                <span className="cfg-preview-label">Preview — {selectedTenant?.name}</span>
                <div className="cfg-preview-strip">
                  <div className="cfg-preview-nav" style={{ background: tenantTheme.darkColor }}>
                    <div className="cfg-preview-logo" style={{ background: tenantTheme.logoUrl ? '#fff' : tenantTheme.primaryColor }}>
                      {tenantTheme.logoUrl
                        ? <img src={tenantTheme.logoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }}/>
                        : <span style={{ color: '#fff', fontSize: 8, fontWeight: 800, lineHeight: 1 }}>{tLogoText.slice(0,2)}</span>}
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
          </section>
        )}

        {/* ── Billing Tab ─────────────────────────────────────────────── */}
        {activeTab === 'billing' && platformAdmin && (
          <section className="cfg-tab-panel">
            <OrgPlansSection tenants={tenants} plans={availablePlans} onTenantUpdated={onTenantUpdated} onSuccess={onSuccess} onError={onError}/>
          </section>
        )}
        {activeTab === 'billing' && !platformAdmin && (
          <section className="cfg-tab-panel">
            {/* Current plan card */}
            {(() => {
              return (
                <div className="billing-plan-card">
                  <div className="billing-plan-card-bg">
                    <div className="billing-plan-header">
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                          <h3 className="billing-plan-name">{currentPlan?.name ?? (privatePlan ? 'Custom plan' : !plansLoaded ? 'Loading…' : 'No plan assigned')}</h3>
                          {!privatePlan && (
                            <button type="button" className="billing-upgrade-btn" onClick={onUpgrade}>
                              <Zap size={11}/> Upgrade
                            </button>
                          )}
                        </div>
                        <p className="billing-plan-cycle">{privatePlan ? 'Managed by the platform administrator' : `Billed monthly · ${planCurrency}`}</p>
                      </div>
                      <div className="billing-plan-price-col">
                        <div className="billing-plan-price">
                          <span className="billing-price-amount">{planPrice > 0 ? planPrice.toLocaleString('en-IN') : '—'}</span>
                          {planPrice > 0 && <span className="billing-price-period">/mo</span>}
                        </div>
                        {dueBills.length > 0 && (
                          <button type="button" className="billing-pay-btn" onClick={() => openPay(dueBills[dueBills.length - 1])}>
                            <CreditCard size={13}/> Pay bill · ₹{dueBills.reduce((t, b) => t + Number(b.amount), 0).toLocaleString('en-IN')}
                          </button>
                        )}
                        {dueBills.length === 0 && verifyingBills.length > 0 && (
                          <span className="billing-verifying"><CheckCircle2 size={13}/> Payment being verified</span>
                        )}
                      </div>
                    </div>
                  </div>
                  {activeUser.support && activeTenant && (
                    <div className="billing-plan-admin">
                      <span>Platform support — change this organisation's plan:</span>
                      <select className="coa-input" value={planPick ?? activeTenant.planId ?? ''} onChange={e => setPlanPick(Number(e.target.value))} aria-label="Plan">
                        {!activeTenant.planId && <option value="">— choose a plan —</option>}
                        {availablePlans.map(p => <option key={p.id} value={p.id}>{p.name} — {Number(p.monthlyPrice) > 0 ? `${p.currency} ${Number(p.monthlyPrice).toLocaleString('en-IN')}/mo` : 'Free'}{p.isPlatform ? '' : ' (private)'}</option>)}
                      </select>
                      <button type="button" className="coa-btn-primary" disabled={!planPick || planPick === activeTenant.planId || planSaving} onClick={() => void changePlan()}>
                        {planSaving ? 'Saving…' : 'Change plan'}
                      </button>
                    </div>
                  )}
                  <div className="billing-plan-footer">
                    <button type="button" className="billing-features-toggle" onClick={() => setShowFeatures(v => !v)}>
                      <CheckCircle2 size={13}/>
                      {showFeatures ? 'Hide features' : 'View plan features'}
                      <span className={`billing-features-chevron${showFeatures ? ' open' : ''}`}>▾</span>
                    </button>
                  </div>
                  {showFeatures && (
                    <div className="billing-plan-features">
                      {planFeatures.length > 0
                        ? planFeatures.map(f => <span key={f} className="billing-feature-chip"><CheckCircle2 size={11}/> {f}</span>)
                        : <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>No features listed.</span>
                      }
                    </div>
                  )}
                </div>
              )
            })()}

            {/* Invoice history */}
            <div className="billing-history-section">
              <h4 className="billing-history-title">Invoice History</h4>
              <div className="billing-invoice-wrap">
              <table className="billing-invoice-table">
                <colgroup>
                  <col className="col-invoice"/>
                  <col className="col-period"/>
                  <col className="col-date"/>
                  <col className="col-amount"/>
                  <col className="col-status"/>
                  <col className="col-action"/>
                </colgroup>
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Period</th>
                    <th>Due Date</th>
                    <th className="right">Amount</th>
                    <th className="center">Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {billingInvoices.length === 0 && (
                    <tr><td colSpan={6} className="billing-invoice-empty">{planPrice > 0 ? 'No bills yet — the first one comes at the start of the month.' : 'No bills — your plan is free.'}</td></tr>
                  )}
                  {pagedBills.map(inv => (
                    <tr key={inv.id}>
                      <td><span className="inv-no">{inv.invoiceNo}</span>{inv.planName && <div className="billing-inv-sub">{inv.planName} plan</div>}</td>
                      <td>{inv.period}</td>
                      <td>{inv.dueDate?.slice(0, 10)}</td>
                      <td className="right"><span className="inv-amount">₹{inv.amount.toLocaleString('en-IN')}</span></td>
                      <td className="center">
                        <span className={`badge ${inv.status === 'Paid' ? 'badge-ok' : inv.status === 'Cancelled' ? 'badge-err' : inv.status === 'Submitted' ? 'badge-info' : 'badge-warn'}`}>{inv.status === 'Submitted' ? 'Verifying' : inv.status}</span>
                        {inv.status === 'Paid' && inv.paidAt && <div className="billing-inv-sub">{new Date(inv.paidAt).toLocaleDateString('en-IN')}{inv.reference ? ` · ${inv.reference}` : ''}</div>}
                        {inv.status === 'Submitted' && <div className="billing-inv-sub">{inv.claimMethod}{inv.claimRef ? ` · ${inv.claimRef}` : ''}</div>}
                        {inv.status === 'Due' && inv.rejectReason && <div className="billing-inv-sub billing-inv-reject" title={inv.rejectReason}>Not accepted: {inv.rejectReason}</div>}
                      </td>
                      <td>
                        {inv.status === 'Due' && (
                          <button type="button" className="billing-pay-btn billing-pay-btn-sm" onClick={() => openPay(inv)}>
                            Pay
                          </button>
                        )}
                        {inv.status === 'Submitted' && (
                          <button type="button" className="billing-pay-btn billing-pay-btn-sm billing-pay-btn-ghost" onClick={() => openPay(inv)}>
                            Details
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              {pagerBills}
            </div>
          </section>
        )}

        {/* Save bar (Finance & Tax only — the other sections save on their own) */}
        {activeTab === 'finance' && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', paddingTop: '0.25rem', borderTop: '1px solid #f1f5f9' }}>
            <button type="button" className="coa-btn-outline" onClick={handleReset} disabled={!dirty}>
              <RotateCcw size={13}/> Reset
            </button>
            <button type="submit" className="coa-btn-primary" disabled={!dirty}>
              <Save size={13}/> Save Changes
            </button>
          </div>
        )}

      </form>

      {activeTab === 'numbering' && (
        <NumberSeriesSection canEdit={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'} onSuccess={onSuccess} onError={onError}/>
      )}

      {activeTab === 'discounts' && (
        <DiscountsSection canEdit={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'} onSuccess={onSuccess} onError={onError}/>
      )}

      {/* Bank accounts save on their own (outside the Finance form) */}
      {activeTab === 'finance' && (
        <BankAccountsSection canEdit={['Super Admin', 'Admin', 'Finance Manager'].includes(activeUser.role)} onSuccess={onSuccess} onError={onError}/>
      )}

      {/* ── Pay a bill: UPI / bank transfer, then "I've paid" (the platform confirms it) ─────── */}
      {payBill && (
        <PayBillDialog bill={payBill} payTo={payTo} canReport={['Super Admin', 'Admin', 'Finance Manager'].includes(activeUser.role)}
          onClose={() => setPayBill(null)}
          onSubmitted={b => {
            setBillingInvoices(list => list.map(x => x.id === b.id ? b : x))
            setPayBill(null)
            onSuccess(`Payment details for ${b.invoiceNo} sent — we'll confirm once it reaches us.`)
          }}/>
      )}
    </div>
  )
}

