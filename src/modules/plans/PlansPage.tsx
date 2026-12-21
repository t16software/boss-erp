import { useState, useMemo } from 'react'
import {
  Plus, Pencil, Trash2, X, Check, Star, Users, GitBranch,
  Layers, BarChart2, Cpu, Headphones, Globe, Package, Maximize2, Minimize2,
} from 'lucide-react'
import type { Plan, ModuleKey } from '../../types'
import { localToday } from '../../services/dates'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { failed, type SyncResult } from '../../services/syncResult'

const ALL_MODULES: { key: ModuleKey; label: string; category: string; desc: string }[] = [
  { key: 'dashboard',     label: 'Dashboard',       category: 'Core',           desc: 'KPI overview & analytics' },
  { key: 'coa',           label: 'Chart of Accounts', category: 'Finance',      desc: 'Account structure' },
  { key: 'ledgers',       label: 'Ledgers',          category: 'Finance',       desc: 'Journal & ledger entries' },
  { key: 'documents',     label: 'Documents',        category: 'Finance',       desc: 'Invoices & attachments' },
  { key: 'reports',       label: 'Reports',          category: 'Finance',       desc: 'Financial statements' },
  { key: 'customers',     label: 'Customers',        category: 'Sales',         desc: 'Customer management' },
  { key: 'sales',         label: 'Sales',            category: 'Sales',         desc: 'Direct sales orders' },
  { key: 'sales-flow',    label: 'Sales Flow',       category: 'Sales',         desc: 'Order to delivery to invoice' },
  { key: 'pos',           label: 'POS',              category: 'Sales',         desc: 'Point of sale terminal' },
  { key: 'vendors',       label: 'Vendors',          category: 'Procurement',   desc: 'Vendor management' },
  { key: 'purchases',     label: 'Purchases',        category: 'Procurement',   desc: 'Direct purchases' },
  { key: 'purchase-flow', label: 'Purchase Flow',    category: 'Procurement',   desc: 'PO to GRN to bill' },
  { key: 'products',      label: 'Products',         category: 'Inventory',     desc: 'Product catalogue' },
  { key: 'inventory',     label: 'Inventory',        category: 'Inventory',     desc: 'Stock & warehouses' },
  { key: 'branch',        label: 'Branches',         category: 'Administration', desc: 'Multi-branch setup' },
  { key: 'users',         label: 'Users',            category: 'Administration', desc: 'User management' },
  { key: 'roles',         label: 'Roles',            category: 'Administration', desc: 'Role-based access' },
  { key: 'settings',      label: 'Settings',         category: 'Administration', desc: 'System configuration' },
  { key: 'extensions',    label: 'Extensions',       category: 'Administration', desc: 'Plugin marketplace' },
  { key: 'notifications', label: 'Notifications',    category: 'Communication', desc: 'Alerts & messaging' },
]

const MODULE_CATEGORIES = ['Core', 'Finance', 'Sales', 'Procurement', 'Inventory', 'Administration', 'Communication']

const CAT_COLOR: Record<string, string> = {
  Core:           '#6366f1',
  Finance:        '#16a34a',
  Sales:          '#0ea5e9',
  Procurement:    '#f59e0b',
  Inventory:      '#8b5cf6',
  Administration: '#64748b',
  Communication:  '#06b6d4',
}
const CAT_BG: Record<string, string> = {
  Core:           'rgba(99,102,241,0.08)',
  Finance:        'rgba(22,163,74,0.08)',
  Sales:          'rgba(14,165,233,0.08)',
  Procurement:    'rgba(245,158,11,0.08)',
  Inventory:      'rgba(139,92,246,0.08)',
  Administration: 'rgba(100,116,139,0.08)',
  Communication:  'rgba(6,182,212,0.08)',
}

const FEATURE_PRESETS: { cat: string; icon: React.ReactNode; items: string[] }[] = [
  {
    cat: 'Workspace',
    icon: <Layers size={14} />,
    items: ['Multi-device access', 'Audit logs', 'Team collaboration', 'Custom branding', 'API access', 'Data export', 'Dark mode'],
  },
  {
    cat: 'Support',
    icon: <Headphones size={14} />,
    items: ['Email support', '24/7 phone support', 'Priority support', 'Dedicated account manager', 'SLA guarantee', 'Live chat', 'Video onboarding'],
  },
  {
    cat: 'Website',
    icon: <Globe size={14} />,
    items: ['Custom domain', 'SSL certificate', 'Landing page', 'SEO tools', 'Website builder', 'Blog module', 'Contact forms'],
  },
]

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD']

type Tab = 'basic' | 'pricing' | 'access' | 'limits' | 'features'

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'basic',    label: 'Basic',         icon: <Package size={14} /> },
  { id: 'pricing',  label: 'Pricing',       icon: <span style={{ fontSize: '0.9rem', fontWeight: 700 }}>&#8377;</span> },
  { id: 'access',   label: 'Module Access', icon: <Cpu size={14} /> },
  { id: 'limits',   label: 'Limits',        icon: <BarChart2 size={14} /> },
  { id: 'features', label: 'Features',      icon: <Star size={14} /> },
]

type FormDraft = Omit<Plan, 'id' | 'createdAt'>

const EMPTY_FORM: FormDraft = {
  name: '', description: '', monthlyPrice: 0, annualPrice: 0, currency: 'INR',
  maxUsers: 5, maxBranches: 1, maxWarehouses: 1,
  maxProducts: -1, maxInvoices: -1, maxCustomers: -1, maxVendors: -1,
  documentStorageMb: 0, freeExtensions: 0,
  reportLevel: 'Basic', supportLevel: 'Payable',
  includedModules: ['dashboard'],
  features: [], status: 'Draft', isPopular: false, isPlatform: false,
}

type Props = {
  plans: Plan[]
  onUpdate: (plans: Plan[]) => void | Promise<SyncResult>
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

export default function PlansPage({ plans, onUpdate, onSuccess }: Props) {
  const [search, setSearch]       = useState('')
  const [statusFilter, setStatus] = useState<Plan['status'] | 'All'>('All')
  const [showForm, setShowForm]   = useState(false)
  const [editId, setEditId]       = useState<number | null>(null)
  const [form, setForm]           = useState<FormDraft>({ ...EMPTY_FORM })
  const fe = useFieldErrors(form)
  const [activeTab, setActiveTab]   = useState<Tab>('basic')
  const [newFeature, setNewFeature]   = useState('')
  const [newFeatureVal, setNewFeatureVal] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<Plan | null>(null)
  const [fullPage, setFullPage]       = useState(false)

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return plans.filter(p =>
      (statusFilter === 'All' || p.status === statusFilter) &&
      (q === '' || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q))
    )
  }, [plans, search, statusFilter])

  const openAdd = () => {
    setEditId(null); setForm({ ...EMPTY_FORM }); fe.reset(); setActiveTab('basic'); setShowForm(true)
  }
  const openEdit = (p: Plan) => {
    setEditId(p.id)
    const { id: _id, createdAt: _ca, ...rest } = p
    setForm(rest); fe.reset(); setActiveTab('basic'); setShowForm(true)
  }
  const closeForm = () => { setShowForm(false); setEditId(null); setFullPage(false) }

  const setField = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) =>
    setForm(f => ({ ...f, [k]: v }))

  const toggleModule = (key: ModuleKey) =>
    setForm(f => ({
      ...f,
      includedModules: f.includedModules.includes(key)
        ? f.includedModules.filter(k => k !== key)
        : [...f.includedModules, key],
    }))

  const toggleCatModules = (cat: string) => {
    const catKeys = ALL_MODULES.filter(m => m.category === cat).map(m => m.key)
    const allChecked = catKeys.every(k => form.includedModules.includes(k))
    setForm(f => ({
      ...f,
      includedModules: allChecked
        ? f.includedModules.filter(k => !catKeys.includes(k))
        : [...new Set([...f.includedModules, ...catKeys])],
    }))
  }

  const addFeature = () => {
    const name = newFeature.trim()
    if (!name) return
    const val = newFeatureVal.trim()
    const entry = val ? `${name}: ${val}` : name
    if (form.features.includes(entry)) return
    setField('features', [...form.features, entry])
    setNewFeature('')
    setNewFeatureVal('')
  }
  const removeFeature = (i: number) =>
    setField('features', form.features.filter((_, idx) => idx !== i))

  const togglePreset = (item: string) => {
    if (form.features.includes(item)) {
      setField('features', form.features.filter(f => f !== item))
    } else {
      setField('features', [...form.features, item])
    }
  }

  const handleSave = async () => {
    const checks = {
      name:            !form.name.trim() && 'Plan name is required.',
      monthlyPrice:    form.monthlyPrice < 0 && 'Price cannot be negative.',
      annualPrice:     form.annualPrice < 0 && 'Price cannot be negative.',
      includedModules: form.includedModules.length === 0 && 'Select at least one module.',
    }
    if (!fe.validate(checks)) {
      // Show the tab that holds the first problem
      setActiveTab(checks.name ? 'basic' : checks.monthlyPrice || checks.annualPrice ? 'pricing' : 'access')
      return
    }
    const res = await onUpdate(editId === null
      ? [...plans, { ...form, id: Date.now(), createdAt: localToday() }]
      : plans.map(p => p.id === editId ? { ...p, ...form } : p))
    if (failed(res)) return   // form stays open with what was typed
    onSuccess(editId === null ? `Plan "${form.name}" created` : `Plan "${form.name}" updated`)
    closeForm()
  }

  const handleDelete = (p: Plan) => {
    onUpdate(plans.filter(pl => pl.id !== p.id))
    onSuccess(`Plan "${p.name}" deleted`)
    setConfirmDelete(null)
  }

  const STATUS_COLORS: Record<Plan['status'], string> = {
    Active: '#16a34a', Draft: '#d97706', Archived: '#94a3b8',
  }
  const fmtPrice = (p: number, cur: string) =>
    p === 0 ? 'Free' : `${cur} ${p.toLocaleString()}`
  const fmtLimit = (n: number) => n === -1 ? 'Unlimited' : String(n)

  return (
    <div className="module-card">
      {/* Toolbar */}
      <div className="plan-toolbar">
        <div className="plan-search-wrap">
          <input maxLength={100} className="plan-search" placeholder="Search plans..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="plan-status-tabs">
          {(['All', 'Active', 'Draft', 'Archived'] as const).map(s => (
            <button key={s} className={`plan-status-tab${statusFilter === s ? ' active' : ''}`} onClick={() => setStatus(s)}>{s}</button>
          ))}
        </div>
        <button className="plan-add-btn" onClick={openAdd}><Plus size={15} /> New Plan</button>
      </div>

      {/* Stats row */}
      <div className="plan-stats-row">
        {(['Active', 'Draft', 'Archived'] as Plan['status'][]).map(s => (
          <div key={s} className="plan-stat-chip">
            <span className="plan-stat-dot" style={{ background: STATUS_COLORS[s] }} />
            <span className="plan-stat-label">{s}</span>
            <span className="plan-stat-count">{plans.filter(p => p.status === s).length}</span>
          </div>
        ))}
      </div>

      {/* Plan cards grid */}
      {filtered.length === 0 ? (
        <div className="plan-empty">
          <div className="plan-empty-icon">&#x1F4B3;</div>
          <div className="plan-empty-title">No plans found</div>
          <div className="plan-empty-sub">Create your first subscription plan to get started.</div>
          <button className="plan-add-btn" onClick={openAdd}><Plus size={14} /> Create Plan</button>
        </div>
      ) : (
        <div className="plan-grid">
          {filtered.map(p => (
            <div key={p.id} className={`plan-card${p.isPopular ? ' popular' : ''}`}>
              {p.isPopular && <div className="plan-popular-badge"><Star size={10} fill="currentColor" /> Popular</div>}
              {p.isPlatform && <div className="plan-platform-badge">Signup</div>}
              <div className="plan-card-head">
                <div className="plan-card-name">{p.name}</div>
                <span className="plan-card-status" style={{ color: STATUS_COLORS[p.status], background: STATUS_COLORS[p.status] + '18' }}>{p.status}</span>
              </div>
              <div className="plan-card-desc">{p.description || <span className="plan-card-no-desc">No description</span>}</div>
              <div className="plan-card-price">
                <span className="plan-price-main">{fmtPrice(p.monthlyPrice, p.currency)}</span>
                {p.monthlyPrice > 0 && <span className="plan-price-cycle">/mo</span>}
              </div>
              {p.annualPrice > 0 && <div className="plan-card-annual">{fmtPrice(p.annualPrice, p.currency)}/yr</div>}
              <div className="plan-card-limits">
                <span className="plan-limit-chip"><Users size={12} /> {fmtLimit(p.maxUsers)} users</span>
                <span className="plan-limit-chip"><GitBranch size={12} /> {fmtLimit(p.maxBranches)} branches</span>
                <span className="plan-limit-chip">{p.includedModules.length} modules</span>
              </div>
              {p.features.length > 0 && (
                <ul className="plan-card-features">
                  {p.features.slice(0, 4).map((f, i) => <li key={i}><Check size={11} /> {f}</li>)}
                  {p.features.length > 4 && <li className="plan-feat-more">+{p.features.length - 4} more</li>}
                </ul>
              )}
              <div className="plan-card-actions">
                <button className="plan-action-btn edit" onClick={() => openEdit(p)}><Pencil size={13} /> Edit</button>
                <button className="plan-action-btn delete" onClick={() => setConfirmDelete(p)}><Trash2 size={13} /> Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Form — modal or full-page */}
      {showForm && (
        <div
          className={fullPage ? 'plan-fp-shell' : 'plan-overlay'}
        >
          <div className={fullPage ? 'plan-form-inner plan-form-inner--fp' : 'plan-form-inner plan-form-inner--modal'}>

            {/* Header */}
            <div className="plan-form-hd">
              <div className="plan-form-hd-title">
                {editId === null ? 'Create New Plan' : `Edit \u2014 ${form.name || 'Untitled'}`}
              </div>
              <div className="plan-form-hd-actions">
                <button
                  className="plan-form-hd-btn"
                  title={fullPage ? 'Exit full page' : 'Full page'}
                  onClick={() => setFullPage(f => !f)}
                >
                  {fullPage ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
                <button className="coa-btn-secondary" onClick={closeForm}>Cancel</button>
                <button className="coa-btn-primary" onClick={handleSave}>
                  {editId === null ? 'Create Plan' : 'Save Changes'}
                </button>
                <button className="plan-form-hd-btn plan-form-hd-close" onClick={closeForm}><X size={15} /></button>
              </div>
            </div>

            {/* Horizontal tab bar */}
            <div className="plan-form-tabs">
              {TABS.map(t => (
                <button
                  key={t.id}
                  className={`plan-form-tab${activeTab === t.id ? ' active' : ''}`}
                  onClick={() => setActiveTab(t.id)}
                >
                  <span className="plan-form-tab-icon">{t.icon}</span>
                  {t.label}
                </button>
              ))}
            </div>

            {/* Body: content + optional preview panel in full-page */}
            <div className={fullPage ? 'plan-form-body-wrap plan-form-body-wrap--fp' : 'plan-form-body-wrap'}>
            <div className="plan-form-body">

              {/* Basic tab */}
              {activeTab === 'basic' && (
                <div className="plan-fp-section">
                  <div className="plan-form-grid plan-form-grid--3col">
                    <div className="plan-form-full">
                      <label className="plan-label">Plan Name <span className="req">*</span></label>
                      <input maxLength={120} className={fe.cls('name', 'plan-input')} value={form.name} onChange={e => setField('name', e.target.value)} placeholder="e.g. Starter, Growth, Business" />
                      <FieldError msg={fe.errors.name}/>
                    </div>
                    <div className="plan-form-full">
                      <label className="plan-label">Description</label>
                      <textarea maxLength={2000} className="plan-textarea" value={form.description} onChange={e => setField('description', e.target.value)} rows={3} placeholder="Brief description of the plan..." />
                    </div>
                    <div>
                      <label className="plan-label">Status</label>
                      <select className="plan-select" value={form.status} onChange={e => setField('status', e.target.value as Plan['status'])}>
                        <option value="Draft">Draft</option>
                        <option value="Active">Active</option>
                        <option value="Archived">Archived</option>
                      </select>
                    </div>
                    <div>
                      <label className="plan-label">Report Level</label>
                      <select className="plan-select" value={form.reportLevel} onChange={e => setField('reportLevel', e.target.value as Plan['reportLevel'])}>
                        <option>Basic</option>
                        <option>Advanced</option>
                        <option>Custom</option>
                      </select>
                    </div>
                    <div>
                      <label className="plan-label">Support Level</label>
                      <select className="plan-select" value={form.supportLevel} onChange={e => setField('supportLevel', e.target.value as Plan['supportLevel'])}>
                        <option>Payable</option>
                        <option>Free</option>
                        <option>Priority</option>
                      </select>
                    </div>
                    <div className="plan-form-full">
                      <div className="plan-fp-toggles-row">
                        <div className="plan-fp-toggle-item">
                          <div>
                            <div className="plan-label">Mark as Popular</div>
                            <div className="plan-hint">Highlights this plan on signup</div>
                          </div>
                          <label className="plan-toggle">
                            <input type="checkbox" checked={!!form.isPopular} onChange={e => setField('isPopular', e.target.checked)} />
                            <span className="plan-toggle-track" />
                          </label>
                        </div>
                        <div className="plan-fp-toggle-item">
                          <div>
                            <div className="plan-label">Show on Signup Page</div>
                            <div className="plan-hint">Visible to tenants on sign-up and the Upgrade page. Off = private: never shown to tenants, only Super Admin assigns it</div>
                          </div>
                          <label className="plan-toggle">
                            <input type="checkbox" checked={!!form.isPlatform} onChange={e => setField('isPlatform', e.target.checked)} />
                            <span className="plan-toggle-track" />
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Pricing tab */}
              {activeTab === 'pricing' && (
                <div className="plan-fp-section">
                  <div className="plan-form-grid plan-form-grid--3col">
                    <div>
                      <label className="plan-label">Currency</label>
                      <select className="plan-select" value={form.currency} onChange={e => setField('currency', e.target.value)}>
                        {CURRENCIES.map(c => <option key={c}>{c}</option>)}
                      </select>
                    </div>
                    <div />
                    <div />
                    <div>
                      <label className="plan-label">Monthly Price</label>
                      <div className="plan-price-input-wrap">
                        <span className="plan-price-cur">{form.currency}</span>
                        <input type="number" min={0} className={fe.cls('monthlyPrice', 'plan-price-input')} value={form.monthlyPrice} onChange={e => setField('monthlyPrice', parseFloat(e.target.value) || 0)} />
                      </div>
                      <FieldError msg={fe.errors.monthlyPrice}/>
                      <span className="plan-hint">Set 0 for a free tier</span>
                    </div>
                    <div>
                      <label className="plan-label">Annual Price</label>
                      <div className="plan-price-input-wrap">
                        <span className="plan-price-cur">{form.currency}</span>
                        <input type="number" min={0} className={fe.cls('annualPrice', 'plan-price-input')} value={form.annualPrice} onChange={e => setField('annualPrice', parseFloat(e.target.value) || 0)} />
                      </div>
                      <FieldError msg={fe.errors.annualPrice}/>
                      {form.monthlyPrice > 0 && form.annualPrice > 0 && (
                        <span className="plan-hint plan-hint-green">
                          {Math.round((1 - form.annualPrice / (form.monthlyPrice * 12)) * 100)}% off vs monthly
                        </span>
                      )}
                    </div>
                    <div className="plan-fp-price-preview">
                      <div className="plan-fp-price-preview-mo">
                        <span className="plan-fp-pp-label">Monthly</span>
                        <span className="plan-fp-pp-val">{form.monthlyPrice === 0 ? 'Free' : `${form.currency} ${form.monthlyPrice.toLocaleString()}`}</span>
                      </div>
                      {form.annualPrice > 0 && (
                        <div className="plan-fp-price-preview-yr">
                          <span className="plan-fp-pp-label">Annual</span>
                          <span className="plan-fp-pp-val">{form.currency} {form.annualPrice.toLocaleString()}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Module Access tab */}
              {activeTab === 'access' && (
                <div className="plan-fp-section">
                  <div className="plan-fp-section-hd-row">
                    <div className="plan-hint">{ALL_MODULES.filter(m => form.includedModules.includes(m.key)).length} of {ALL_MODULES.length} modules enabled<FieldError msg={fe.errors.includedModules}/></div>
                    <div className="plan-access-actions">
                      <button className="plan-access-action-btn" onClick={() => setField('includedModules', ALL_MODULES.map(m => m.key))}>Select All</button>
                      <button className="plan-access-action-btn" onClick={() => setField('includedModules', [])}>Clear All</button>
                    </div>
                  </div>

                  {MODULE_CATEGORIES.map(cat => {
                    const catMods = ALL_MODULES.filter(m => m.category === cat)
                    const selected = catMods.filter(m => form.includedModules.includes(m.key)).length
                    const allChecked = selected === catMods.length
                    return (
                      <div key={cat} className="plan-access-section">
                        <div className="plan-access-section-hd">
                          <span className="plan-access-cat-dot" style={{ background: CAT_COLOR[cat] }} />
                          <span className="plan-access-section-title" style={{ color: CAT_COLOR[cat] }}>{cat}</span>
                          <span className="plan-access-section-count">{selected}/{catMods.length}</span>
                          <button className="plan-access-action-btn" style={{ marginLeft: 'auto' }} onClick={() => toggleCatModules(cat)}>
                            {allChecked ? 'Deselect all' : 'Select all'}
                          </button>
                        </div>
                        <div className="plan-access-cards">
                          {catMods.map(m => {
                            const on = form.includedModules.includes(m.key)
                            return (
                              <button
                                key={m.key}
                                className={`plan-access-card${on ? ' selected' : ''}`}
                                style={on ? { borderColor: CAT_COLOR[m.category], background: CAT_BG[m.category] } as React.CSSProperties : undefined}
                                onClick={() => toggleModule(m.key)}
                              >
                                <div className="plan-access-card-check" style={{ background: on ? CAT_COLOR[m.category] : undefined }}>
                                  {on && <Check size={9} />}
                                </div>
                                <div className="plan-access-card-label">{m.label}</div>
                                <div className="plan-access-card-desc">{m.desc}</div>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Limits tab */}
              {activeTab === 'limits' && (
                <div className="plan-fp-section">
                  <div className="plan-fp-limits-hint">Use <code>-1</code> for unlimited. Use <code>0</code> to disable.</div>
                  <div className="plan-form-grid plan-form-grid--3col">
                    {([
                      { k: 'maxUsers'          as const, label: 'Users',             hint: '-1 = unlimited' },
                      { k: 'maxBranches'       as const, label: 'Branches',          hint: '-1 = unlimited' },
                      { k: 'maxWarehouses'     as const, label: 'Warehouses',        hint: '-1 = unlimited' },
                      { k: 'maxProducts'       as const, label: 'Products',          hint: '-1 = unlimited' },
                      { k: 'maxInvoices'       as const, label: 'Invoices / month',  hint: '-1 = unlimited' },
                      { k: 'maxCustomers'      as const, label: 'Customers',         hint: '-1 = unlimited' },
                      { k: 'maxVendors'        as const, label: 'Vendors',           hint: '-1 = unlimited' },
                      { k: 'documentStorageMb' as const, label: 'Document Storage (MB)', hint: '-1 = unlimited, 0 = none' },
                      { k: 'freeExtensions'    as const, label: 'Free Extensions',   hint: '-1 = unlimited, 0 = none' },
                    ] as const).map(({ k, label, hint }) => (
                      <div key={k}>
                        <label className="plan-label">{label}</label>
                        <input type="number" min={-1} className="plan-input" value={form[k]} onChange={e => setField(k, parseInt(e.target.value) || 0)} />
                        <span className="plan-hint">{hint}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Features tab */}
              {activeTab === 'features' && (
                <div className="plan-fp-section">
                  <div className="plan-fp-section-hd-row" style={{ marginBottom: '1rem' }}>
                    <div className="plan-hint">{form.features.length} feature{form.features.length !== 1 ? 's' : ''} added</div>
                  </div>

                  <div className="plan-feat-custom-box">
                    <div className="plan-label" style={{ marginBottom: '0.6rem' }}>Add Custom Feature</div>
                    <div className="plan-feat-add-row plan-feat-add-row--2col">
                      <div className="plan-feat-add-field">
                        <label className="plan-hint">Feature Name *</label>
                        <input maxLength={255}
                          className="plan-input"
                          placeholder="e.g. GSTIN integration"
                          value={newFeature}
                          onChange={e => setNewFeature(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addFeature() } }}
                        />
                      </div>
                      <div className="plan-feat-add-field">
                        <label className="plan-hint">Value <span style={{ color: '#cbd5e1' }}>(optional)</span></label>
                        <input maxLength={255}
                          className="plan-input"
                          placeholder="e.g. Unlimited, 100 GB, Yes"
                          value={newFeatureVal}
                          onChange={e => setNewFeatureVal(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addFeature() } }}
                        />
                      </div>
                      <div className="plan-feat-add-field plan-feat-add-field--btn">
                        <label className="plan-hint">&nbsp;</label>
                        <button className="plan-feat-add-btn" onClick={addFeature}><Plus size={14} /> Add</button>
                      </div>
                    </div>
                  </div>

                  {FEATURE_PRESETS.map(({ cat, icon, items }) => (
                    <div key={cat} className="plan-feat-preset-section">
                      <div className="plan-feat-preset-hd">{icon}<span>{cat}</span></div>
                      <div className="plan-feat-preset-chips">
                        {items.map(item => {
                          const on = form.features.includes(item)
                          return (
                            <button key={item} className={`plan-feat-preset-chip${on ? ' added' : ''}`} onClick={() => togglePreset(item)}>
                              {on ? <Check size={11} /> : <Plus size={11} />}
                              {item}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}

                  {form.features.length > 0 && (
                    <div className="plan-feat-added-section">
                      <div className="plan-feat-preset-hd"><Check size={14} style={{ color: '#16a34a' }} /><span>Added Features</span></div>
                      <div className="plan-feat-chips">
                        {form.features.map((f, i) => {
                            const colonIdx = f.indexOf(': ')
                            const featName = colonIdx > -1 ? f.slice(0, colonIdx) : f
                            const featVal  = colonIdx > -1 ? f.slice(colonIdx + 2) : null
                            return (
                              <span key={i} className="plan-feat-chip">
                                <Check size={10} />
                                <span className="plan-feat-chip-name">{featName}</span>
                                {featVal && <><span className="plan-feat-chip-sep">·</span><span className="plan-feat-chip-val">{featVal}</span></>}
                                <button onClick={() => removeFeature(i)}><X size={10} /></button>
                              </span>
                            )
                          })}
                      </div>
                    </div>
                  )}
                </div>
              )}

            </div>{/* end plan-form-body */}

              {/* Live preview panel — full-page only */}
              {fullPage && (
                <div className="plan-form-preview-panel">
                  <div className="plan-prev-hd">Plan Preview</div>

                  {/* Plan name / status */}
                  <div className="plan-prev-name">{form.name || <span className="plan-prev-placeholder">Untitled Plan</span>}</div>
                  {form.description && <div className="plan-prev-desc">{form.description}</div>}
                  <div className="plan-prev-badges">
                    <span className="plan-prev-badge" style={{
                      background: form.status === 'Active' ? '#dcfce7' : form.status === 'Draft' ? '#fef9c3' : '#f1f5f9',
                      color: form.status === 'Active' ? '#16a34a' : form.status === 'Draft' ? '#b45309' : '#94a3b8',
                    }}>{form.status}</span>
                    {form.isPopular && <span className="plan-prev-badge plan-prev-badge--popular"><Star size={9} fill="currentColor" /> Popular</span>}
                    {form.isPlatform && <span className="plan-prev-badge plan-prev-badge--platform"><Globe size={9} /> Signup</span>}
                  </div>

                  {/* Pricing */}
                  <div className="plan-prev-section-title">Pricing</div>
                  <div className="plan-prev-price-row">
                    <div className="plan-prev-price-item">
                      <span className="plan-prev-price-lbl">Monthly</span>
                      <span className="plan-prev-price-val">{form.monthlyPrice === 0 ? 'Free' : `${form.currency} ${form.monthlyPrice.toLocaleString()}`}</span>
                    </div>
                    {form.annualPrice > 0 && (
                      <div className="plan-prev-price-item">
                        <span className="plan-prev-price-lbl">Annual</span>
                        <span className="plan-prev-price-val">{form.currency} {form.annualPrice.toLocaleString()}</span>
                      </div>
                    )}
                  </div>

                  {/* Limits */}
                  <div className="plan-prev-section-title">Limits</div>
                  <div className="plan-prev-limits">
                    {([
                      { icon: <Users size={11} />,     label: 'Users',     val: form.maxUsers },
                      { icon: <GitBranch size={11} />, label: 'Branches',  val: form.maxBranches },
                      { icon: <Layers size={11} />,    label: 'Warehouses', val: form.maxWarehouses },
                      { icon: <Package size={11} />,   label: 'Products',  val: form.maxProducts },
                    ] as const).map(({ icon, label, val }) => (
                      <div key={label} className="plan-prev-limit-row">
                        <span className="plan-prev-limit-icon">{icon}</span>
                        <span className="plan-prev-limit-lbl">{label}</span>
                        <span className="plan-prev-limit-val">{val === -1 ? '∞' : val === 0 ? 'Off' : val}</span>
                      </div>
                    ))}
                  </div>

                  {/* Modules */}
                  <div className="plan-prev-section-title">
                    Modules <span className="plan-prev-count">{ALL_MODULES.filter(m => form.includedModules.includes(m.key)).length}/{ALL_MODULES.length}</span>
                  </div>
                  <div className="plan-prev-module-cats">
                    {MODULE_CATEGORIES.map(cat => {
                      const total = ALL_MODULES.filter(m => m.category === cat).length
                      const on    = ALL_MODULES.filter(m => m.category === cat && form.includedModules.includes(m.key)).length
                      if (on === 0) return null
                      return (
                        <div key={cat} className="plan-prev-module-cat">
                          <span className="plan-prev-cat-dot" style={{ background: CAT_COLOR[cat] }} />
                          <span className="plan-prev-cat-name">{cat}</span>
                          <span className="plan-prev-cat-frac">{on}/{total}</span>
                        </div>
                      )
                    })}
                  </div>

                  {/* Features */}
                  {form.features.length > 0 && (
                    <>
                      <div className="plan-prev-section-title">Features <span className="plan-prev-count">{form.features.length}</span></div>
                      <div className="plan-prev-features">
                        {form.features.slice(0, 8).map((f, i) => (
                          <div key={i} className="plan-prev-feat-row"><Check size={10} style={{ color: '#16a34a', flexShrink: 0 }} />{f}</div>
                        ))}
                        {form.features.length > 8 && <div className="plan-prev-feat-more">+{form.features.length - 8} more</div>}
                      </div>
                    </>
                  )}

                  {/* Report / Support level */}
                  <div className="plan-prev-section-title">Settings</div>
                  <div className="plan-prev-settings">
                    <div className="plan-prev-setting-row"><BarChart2 size={11} /><span>Reports</span><span className="plan-prev-setting-val">{form.reportLevel}</span></div>
                    <div className="plan-prev-setting-row"><Headphones size={11} /><span>Support</span><span className="plan-prev-setting-val">{form.supportLevel}</span></div>
                  </div>
                </div>
              )}

            </div>{/* end plan-form-body-wrap */}
          </div>{/* end plan-form-inner */}
        </div>
      )}

      {/* Delete confirm */}
      {confirmDelete && (
        <div className="plan-overlay">
          <div className="plan-confirm-modal">
            <div className="plan-confirm-icon">&#x1F5D1;&#xFE0F;</div>
            <div className="plan-confirm-title">Delete &ldquo;{confirmDelete.name}&rdquo;?</div>
            <div className="plan-confirm-sub">This action cannot be undone.</div>
            <div className="plan-confirm-actions">
              <button className="coa-btn-secondary" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="plan-delete-btn" onClick={() => handleDelete(confirmDelete)}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
