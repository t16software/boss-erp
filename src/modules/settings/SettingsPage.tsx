import { useState, useEffect } from 'react'
import {
  Building2, Calendar,
  Save, RotateCcw, Palette,
  CreditCard, CheckCircle2, X, ArrowLeft, Zap, Upload, RefreshCw, Trash2,
} from 'lucide-react'
import InvoiceDefaultsTab from './InvoiceDefaultsTab'
import { BC_ITEMS } from '../shared/businessControl'
import { useShell } from '../../contexts/ShellContext'
import CompanyProfileSection from './CompanyProfileSection'
import SignInAddressSection from './SignInAddressSection'
import BankAccountsSection from './BankAccountsSection'
import DiscountsSection from './DiscountsSection'
import NumberSeriesSection from './NumberSeriesSection'
import type { SystemConfig, AccountingMethod, AppUser, Tenant, AppTheme, Plan } from '../../types'
import { THEME_PRESETS } from '../../services/themes'
import { api } from '../../services/api'
import { fiscalYearOptions } from '../../services/fiscalYear'
import { readLogo, LOGO_SHAPE_HINT } from '../../services/logo'
import { usePagedRows } from '../shared/tableUtils'

type PayMethod = 'upi' | 'card' | 'netbanking'

type BillingInvoice = {
  id: number
  invoiceNo: string
  period: string
  dueDate: string
  amount: number
  currency: string
  status: 'Due' | 'Paid' | 'Cancelled'
  paidAt: string | null
}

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
  billing:  'Your BOSS ERP plan, bills and payments.',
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
  const privatePlan  = plansLoaded && !currentPlan && !!activeTenant?.planId && activeUser?.role !== 'Super Admin'
  const planPrice    = currentPlan?.monthlyPrice ?? 0
  const planCurrency = currentPlan?.currency ?? 'INR'
  const planFeatures = currentPlan?.features ?? []

  const [draft, setDraft] = useState<SystemConfig>({ ...config })
  const [dirty, setDirty] = useState(false)
  const { settingsTab: activeTab } = useShell()
  const section = BC_ITEMS.find(i => i.module === 'settings' && i.tab === activeTab)

  // Billing state
  const [showPayPage, setShowPayPage]   = useState(false)
  const [showFeatures, setShowFeatures] = useState(false)
  const [payMethod, setPayMethod]     = useState<PayMethod>('upi')
  const [upiId, setUpiId]             = useState('')
  const [cardNumber, setCardNumber]   = useState('')
  const [cardExpiry, setCardExpiry]   = useState('')
  const [cardCvv, setCardCvv]         = useState('')
  const [cardName, setCardName]       = useState('')
  const [selectedBank, setSelectedBank] = useState('SBI')
  const [paying, setPaying]           = useState(false)
  const [paySuccess, setPaySuccess]   = useState(false)

  // Tenant branding state — locked to own tenant
  const selectedTenantId = activeUser.tenantId
  const selectedTenant = tenants.find(t => t.id === selectedTenantId) ?? tenants[0]
  const tenantTheme: AppTheme = { ...config.theme, ...selectedTenant?.theme }
  const [tCustomPrimary, setTCustomPrimary] = useState(tenantTheme.primaryColor)
  const [tCustomAccent,  setTCustomAccent]  = useState(tenantTheme.accentColor)
  const [tLogoText,  setTLogoText]  = useState(tenantTheme.logoText  ?? selectedTenant?.name.slice(0, 2).toUpperCase() ?? 'BE')
  const [tBrandName, setTBrandName] = useState(tenantTheme.brandName ?? selectedTenant?.name ?? 'BOSS ERP')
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
              <div className="settings-field">
                <span>GST</span>
                <div className="gst-readonly">{draft.gstEnabled ? 'Enabled' : 'Disabled'}</div>
                <small className="inv-def-hint">Switched on/off in <b>GST → GST Settings</b></small>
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
                  value={draft.postingLockDate}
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
        {activeTab === 'billing' && (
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
                        {currentPlan && (
                          <button type="button" className="billing-pay-btn" onClick={() => { setPaySuccess(false); setShowPayPage(true) }}>
                            <CreditCard size={13}/> Pay Bill
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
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
                    <tr><td colSpan={6} className="billing-invoice-empty">No invoices yet.</td></tr>
                  )}
                  {pagedBills.map(inv => (
                    <tr key={inv.id}>
                      <td><span className="inv-no">{inv.invoiceNo}</span></td>
                      <td>{inv.period}</td>
                      <td>{inv.dueDate?.slice(0, 10)}</td>
                      <td className="right"><span className="inv-amount">₹{inv.amount.toLocaleString('en-IN')}</span></td>
                      <td className="center">
                        <span className={`badge ${inv.status === 'Paid' ? 'badge-ok' : inv.status === 'Cancelled' ? 'badge-err' : 'badge-warn'}`}>{inv.status}</span>
                      </td>
                      <td>
                        {inv.status === 'Due' && (
                          <button type="button" className="billing-pay-btn billing-pay-btn-sm" onClick={() => { setPaySuccess(false); setShowPayPage(true) }}>
                            Pay Now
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

      {/* ── Pay Bill Page (full-screen overlay) ─────────────────────────── */}
      {showPayPage && (
        <div className="billing-pay-overlay">
          <div className="billing-pay-page">
            <div className="billing-pay-topbar">
              <button type="button" className="billing-pay-back" onClick={() => setShowPayPage(false)}>
                <ArrowLeft size={16}/> Back
              </button>
              <h2 className="billing-pay-title">Pay Bill</h2>
              <button type="button" className="billing-pay-close" onClick={() => setShowPayPage(false)}>
                <X size={18}/>
              </button>
            </div>

            {paySuccess ? (
              <div className="billing-pay-success">
                <div className="billing-success-icon"><CheckCircle2 size={48}/></div>
                <h3>Payment Successful!</h3>
                <p>Your payment of 2,499 has been processed successfully.</p>
                <p className="billing-success-ref">Reference: TXN{Date.now().toString().slice(-8)}</p>
                <button type="button" className="billing-pay-btn" onClick={() => setShowPayPage(false)}>
                  Done
                </button>
              </div>
            ) : (
              <div className="billing-pay-body">
                {/* Order summary */}
                <div className="billing-order-summary">
                  <h4 className="billing-order-title">Order Summary</h4>
                  {(() => {
                    const due = billingInvoices.find(i => i.status === 'Due')
                    return (<>
                      <div className="billing-order-row">
                        <span>{currentPlan?.name ?? 'Plan'} — {due?.period}</span>
                        <span>{(due?.amount ?? 0).toLocaleString('en-IN')}</span>
                      </div>
                      <div className="billing-order-row billing-order-total">
                        <span>Total</span>
                        <span>{(due?.amount ?? 0).toLocaleString('en-IN')}</span>
                      </div>
                    </>)
                  })()}
                </div>

                {/* Payment method tabs */}
                <div className="billing-pay-method-tabs">
                  {(['upi', 'card', 'netbanking'] as PayMethod[]).map(m => (
                    <button
                      key={m}
                      type="button"
                      className={`billing-pay-method-tab${payMethod === m ? ' active' : ''}`}
                      onClick={() => setPayMethod(m)}
                    >
                      {m === 'upi' ? 'UPI' : m === 'card' ? 'Card' : 'Net Banking'}
                    </button>
                  ))}
                </div>

                {/* UPI form */}
                {payMethod === 'upi' && (
                  <div className="billing-pay-form">
                    <label>
                      UPI ID
                      <input maxLength={255}
                        type="text"
                        placeholder="yourname@upi"
                        value={upiId}
                        onChange={e => setUpiId(e.target.value)}
                        className="billing-pay-input"
                      />
                    </label>
                    <p className="billing-pay-hint">Enter your UPI ID (e.g. arun@oksbi, 9876543210@paytm)</p>
                  </div>
                )}

                {/* Card form */}
                {payMethod === 'card' && (
                  <div className="billing-pay-form">
                    <label>
                      Cardholder Name
                      <input maxLength={255} type="text" placeholder="Name on card" value={cardName} onChange={e => setCardName(e.target.value)} className="billing-pay-input" />
                    </label>
                    <label>
                      Card Number
                      <input type="text" placeholder="1234 5678 9012 3456" maxLength={19}
                        value={cardNumber}
                        onChange={e => {
                          const v = e.target.value.replace(/\D/g, '').slice(0, 16)
                          setCardNumber(v.replace(/(.{4})/g, '$1 ').trim())
                        }}
                        className="billing-pay-input"
                      />
                    </label>
                    <div className="billing-pay-row">
                      <label>
                        Expiry (MM/YY)
                        <input type="text" placeholder="MM/YY" maxLength={5}
                          value={cardExpiry}
                          onChange={e => {
                            const v = e.target.value.replace(/\D/g, '').slice(0, 4)
                            setCardExpiry(v.length > 2 ? v.slice(0,2) + '/' + v.slice(2) : v)
                          }}
                          className="billing-pay-input"
                        />
                      </label>
                      <label>
                        CVV
                        <input type="password" placeholder="•••" maxLength={4} value={cardCvv} onChange={e => setCardCvv(e.target.value.replace(/\D/g, '').slice(0,4))} className="billing-pay-input" />
                      </label>
                    </div>
                  </div>
                )}

                {/* Net Banking form */}
                {payMethod === 'netbanking' && (
                  <div className="billing-pay-form">
                    <label>
                      Select Bank
                      <select value={selectedBank} onChange={e => setSelectedBank(e.target.value)} className="billing-pay-input">
                        {['SBI', 'HDFC', 'ICICI', 'Axis', 'Kotak', 'PNB', 'Bank of Baroda', 'Union Bank'].map(b => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                    </label>
                    <p className="billing-pay-hint">You will be redirected to {selectedBank} net banking portal.</p>
                  </div>
                )}

                <button
                  type="button"
                  className="billing-confirm-btn"
                  disabled={paying}
                  onClick={() => {
                    setPaying(true)
                    setTimeout(() => {
                      setPaying(false)
                      setPaySuccess(true)
                      onSuccess('Payment of 2,499 received successfully!')
                    }, 1800)
                  }}
                >
                  {paying ? 'Processing...' : `Pay ${(billingInvoices.find(i => i.status === 'Due')?.amount ?? 0).toLocaleString('en-IN')}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

