import { useState } from 'react';
import { Clock, Search, X, Settings2, Eye, EyeOff } from 'lucide-react';
import type { AppUser, ExtensionConfig } from '../../types';
import { isModuleAvailable, UNBUILT_EXTENSIONS } from '../../services/moduleAvailability';

interface Extension {
  key: string;
  name: string;
  description: string;
  category: string;
  price: string;
  status: 'installed' | 'available' | 'coming-soon';
  icon: string;
  color: string;
  rating: number;
  downloads: string;
  featured?: boolean;
}

const CATEGORY_COLORS: Record<string, string> = {
  Sales: '#3b82f6',
  HR: '#8b5cf6',
  Operations: '#f59e0b',
  Finance: '#025864',
  Support: '#0ea5e9',
}

const ALL_EXTENSIONS: Extension[] = [
  {
    key: 'crm',
    name: 'CRM',
    description: 'Track leads, deals, follow-ups, and customer interactions in one unified pipeline.',
    category: 'Sales',
    price: '499/mo',
    status: 'available',
    icon: '🤝',
    color: '#3b82f6',
    rating: 4.5,
    downloads: '10K+',
    featured: true,
  },
  {
    key: 'hrm',
    name: 'HRMS',
    description: 'Employee records with salary history and documents, attendance register, leave types, balances and approvals, holidays, and employee self-service.',
    category: 'HR',
    price: '699/mo',
    status: 'available',
    icon: '👥',
    color: '#8b5cf6',
    rating: 4.3,
    downloads: '8K+',
  },
  {
    key: 'vehicle',
    name: 'Fleet & Vehicle Tracking',
    description: 'Live GPS map of your fleet (driver phones or GPS trackers), vehicles with document expiry alerts, drivers, and trips with route maps and distance.',
    category: 'Operations',
    price: '349/mo',
    status: 'available',
    icon: '🚚',
    color: '#f59e0b',
    rating: 4.1,
    downloads: '3K+',
  },
  {
    key: 'assets',
    name: 'Asset Management',
    description: 'Manage fixed assets, depreciation schedules, maintenance logs, and branch transfers.',
    category: 'Finance',
    price: '299/mo',
    status: 'available',
    icon: '🏭',
    color: '#025864',
    rating: 4.4,
    downloads: '5K+',
    featured: true,
  },
  {
    key: 'projects',
    name: 'Project Management',
    description: 'Plan and track projects, milestones, tasks, budgets, and team assignments.',
    category: 'Operations',
    price: '549/mo',
    status: 'available',
    icon: '📋',
    color: '#ec4899',
    rating: 4.6,
    downloads: '12K+',
    featured: true,
  },
  {
    key: 'payroll',
    name: 'Payroll',
    description: 'Monthly pay runs with PF, ESI, Professional Tax and TDS, loss of pay from attendance, posting to accounts, payslip PDFs by email / WhatsApp, bank file and PF ECR. Installs HRMS too.',
    category: 'HR',
    price: '799/mo',
    status: 'available',
    icon: '💰',
    color: '#10b981',
    rating: 4.2,
    downloads: '7K+',
  },
  {
    key: 'pos',
    name: 'Point of Sale',
    description: 'Retail POS with barcode scanning, cash/UPI payments, shift reports, and inventory sync.',
    category: 'Sales',
    price: '449/mo',
    status: 'available',
    icon: '🖥️',
    color: '#6366f1',
    rating: 4.8,
    downloads: '15K+',
    featured: true,
  },
  {
    key: 'ecommerce',
    name: 'E-Commerce Integration',
    description: 'Shopify, WooCommerce, Amazon and Flipkart orders become sales invoices automatically; stock and prices are sent to your stores; cancellations and refunds become credit notes.',
    category: 'Sales',
    price: '599/mo',
    status: 'available',
    icon: '🛒',
    color: '#f97316',
    rating: 4.0,
    downloads: '2K+',
  },
  {
    key: 'gst',
    name: 'GST Filing & Compliance',
    description: 'Auto-generate GSTR-1, GSTR-3B, reconcile ITC, and file directly with the GST portal.',
    category: 'Finance',
    price: '399/mo',
    status: 'coming-soon',
    icon: '🏛️',
    color: '#009970',
    rating: 4.3,
    downloads: '4K+',
  },
  {
    key: 'mrp',
    name: 'Manufacturing / MRP',
    description: 'Bills of materials with routing and cost roll-up, work orders with material issue and job cards, MRP planning from customer orders, production cost posted to accounts.',
    category: 'Operations',
    price: '899/mo',
    status: 'available',
    icon: '⚙️',
    color: '#64748b',
    rating: 3.9,
    downloads: '1K+',
  },
  {
    key: 'documents',
    name: 'Document Management',
    description: 'Upload, organise, and track business documents — contracts, invoices, receipts, and compliance files — with full audit trail.',
    category: 'Finance',
    price: 'Free',
    status: 'available',
    icon: '📂',
    color: '#025864',
    rating: 4.7,
    downloads: '20K+',
  },
  {
    key: 'helpdesk',
    name: 'Help Desk',
    description: 'Manage customer support tickets, SLAs, agent assignments, escalations, and resolution tracking.',
    category: 'Support',
    price: '399/mo',
    status: 'available',
    icon: '🎧',
    color: '#0ea5e9',
    rating: 4.2,
    downloads: '6K+',
  },
  {
    key: 'whatsapp',
    name: 'WhatsApp Business',
    description: 'Connect your WhatsApp Business number (official Cloud API): shared inbox, send invoices and documents as PDF, automatic invoice / payment / reminder / dispatch / booking messages, broadcast campaigns and template approval — with the AI Chatbot answering first if installed.',
    category: 'Sales',
    price: '299/mo',
    status: 'available',
    icon: '💬',
    color: '#25d366',
    rating: 4.5,
    downloads: '9K+',
  },
  {
    key: 'budget',
    name: 'Budget Planner',
    description: 'Create departmental budgets, track actuals vs. plan, set alerts on overspend, and generate variance reports.',
    category: 'Finance',
    price: '349/mo',
    status: 'available',
    icon: '📊',
    color: '#7c3aed',
    rating: 4.1,
    downloads: '3K+',
  },
  {
    key: 'recruitment',
    name: 'Recruitment',
    description: 'Post job openings, manage applicants through pipeline stages, schedule interviews, and issue offer letters.',
    category: 'HR',
    price: '499/mo',
    status: 'available',
    icon: '🧑‍💼',
    color: '#db2777',
    rating: 4.0,
    downloads: '2K+',
  },
  {
    key: 'maintenance',
    name: 'Maintenance Management',
    description: 'Schedule preventive maintenance, raise breakdown tickets, track spare parts consumption and engineer jobs.',
    category: 'Operations',
    price: '449/mo',
    status: 'available',
    icon: '🔧',
    color: '#b45309',
    rating: 3.8,
    downloads: '1K+',
  },
  {
    key: 'surveys',
    name: 'Surveys & Feedback',
    description: 'Build branded surveys, collect CSAT and NPS scores, analyse responses and export reports.',
    category: 'Support',
    price: '199/mo',
    status: 'available',
    icon: '📝',
    color: '#0891b2',
    rating: 4.3,
    downloads: '4K+',
  },
  {
    key: 'analytics',
    name: 'Advanced Analytics',
    description: 'AI-powered dashboards, drill-down reports, custom KPIs, and scheduled report delivery by email.',
    category: 'Finance',
    price: '649/mo',
    status: 'coming-soon',
    icon: '📈',
    color: '#4f46e5',
    rating: 4.6,
    downloads: '8K+',
  },
  {
    key: 'lms',
    name: 'Learning Management',
    description: 'Onboard and upskill employees with courses, quizzes, certificates, and completion tracking.',
    category: 'HR',
    price: '399/mo',
    status: 'coming-soon',
    icon: '🎓',
    color: '#7c3aed',
    rating: 4.0,
    downloads: '2K+',
  },
  {
    key: 'logistics',
    name: 'Logistics & Delivery',
    description: 'Plan delivery routes, track shipments in real-time, manage couriers and POD collections.',
    category: 'Operations',
    price: '549/mo',
    status: 'coming-soon',
    icon: '📦',
    color: '#ea580c',
    rating: 4.1,
    downloads: '3K+',
  },
  {
    key: 'chatbot',
    name: 'AI Chatbot',
    description: 'A Claude-powered assistant on your website and WhatsApp that answers from your FAQs, pages, products and tour packages, captures leads and takes booking enquiries 24/7 — plus an in-app assistant that answers questions about your own data.',
    category: 'Support',
    price: '799/mo',
    status: 'available',
    icon: '🤖',
    color: '#6366f1',
    rating: 4.2,
    downloads: '5K+',
  },
  {
    key: 'travel',
    name: 'Tours & Travel',
    description: 'Cab bookings priced by your plans (local, outstation, transfer, daily), tour packages with day-by-day itineraries, and bus routes with seat booking. Works with Fleet & Vehicle Tracking to assign cabs and buses.',
    category: 'Operations',
    price: '599/mo',
    status: 'available',
    icon: '🧳',
    color: '#0d9488',
    rating: 4.6,
    downloads: 'New',
    featured: true,
  },
  {
    key: 'accounting-vouchers',
    name: 'Accounting Vouchers',
    description: 'Create and manage payment, receipt, journal, contra, and credit/debit note vouchers with auto ledger posting and audit trail.',
    category: 'Finance',
    price: '349/mo',
    status: 'available',
    icon: '🧾',
    color: '#0f766e',
    rating: 4.5,
    downloads: '11K+',
    featured: true,
  },
  {
    key: 'direct-invoices',
    name: 'Direct Invoices',
    description: 'Generate and send professional invoices directly to customers without a sales order. Supports custom templates, due dates, partial payments, and auto ledger posting.',
    category: 'Sales',
    price: '299/mo',
    status: 'available',
    icon: '🧾',
    color: '#1d4ed8',
    rating: 4.6,
    downloads: '18K+',
    featured: true,
  },
];

/** Not-yet-built modules are left out; listings with nothing behind them show as "Coming soon" */
const EXTENSIONS: Extension[] = ALL_EXTENSIONS
  .filter(e => isModuleAvailable(e.key))
  .map(e => UNBUILT_EXTENSIONS.includes(e.key) ? { ...e, status: 'coming-soon' as const, featured: false } : e)

const CATEGORIES = ['All', ...Array.from(new Set(EXTENSIONS.map(e => e.category)))]

interface Props {
  activeUser: AppUser;
  onSuccess?: (msg: string) => void;
  /** Keys externally managed (e.g. module-linked extensions controlled by App.tsx) */
  syncInstalled?: Set<string>;
  /** Resolves false when the server refused (the page then shows no success message) */
  onInstall?: (key: string) => void | Promise<boolean>;
  onUninstall?: (key: string) => void | Promise<boolean>;
  onClose?: () => void; // kept for API compat
  /** Makes hidden extensions visible to Super Admin */
  adminMode?: boolean;
  /** Config Engine mode — shows ⚙️ configure controls, hides install/uninstall buttons */
  configMode?: boolean;
  extensionConfigs?: Record<string, ExtensionConfig>;
  onExtConfigChange?: (key: string, cfg: ExtensionConfig) => void;
}

export default function ExtensionsPage({ onSuccess, syncInstalled, onInstall, onUninstall, adminMode, configMode, extensionConfigs, onExtConfigChange }: Props) {
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState('All')
  const [localInstalled, setLocalInstalled] = useState<Set<string>>(new Set())
  const [configExt, setConfigExt] = useState<Extension | null>(null)

  const DEFAULT_EXT_CFG = (key: string): ExtensionConfig => (
    extensionConfigs?.[key] ?? {
      key,
      visible: true,
      statusOverride: 'default',
      priceOverride: '',
      billingCycle: '',
      trialDays: 0,
      notes: '',
    }
  )
  const [draft, setDraft] = useState<ExtensionConfig>(DEFAULT_EXT_CFG(''))

  const [detailExt, setDetailExt] = useState<Extension | null>(null)
  const [progress, setProgress] = useState<Record<string, number>>({})

  function startInstall(ext: Extension) {
    setProgress(p => ({ ...p, [ext.key]: 0 }))
    const start = Date.now()
    const tick = setInterval(() => {
      const pct = Math.min(100, Math.round(((Date.now() - start) / 5000) * 100))
      setProgress(p => ({ ...p, [ext.key]: pct }))
      if (pct >= 100) {
        clearInterval(tick)
        handleEnable(ext)
        setProgress(p => { const n = { ...p }; delete n[ext.key]; return n })
      }
    }, 100)
  }

  function startUninstall(ext: Extension) {
    setProgress(p => ({ ...p, [ext.key]: 0 }))
    const start = Date.now()
    const tick = setInterval(() => {
      const pct = Math.min(100, Math.round(((Date.now() - start) / 5000) * 100))
      setProgress(p => ({ ...p, [ext.key]: pct }))
      if (pct >= 100) {
        clearInterval(tick)
        handleDisable(ext)
        setProgress(p => { const n = { ...p }; delete n[ext.key]; return n })
      }
    }, 100)
  }

  const openConfig = (ext: Extension) => { setDraft(DEFAULT_EXT_CFG(ext.key)); setConfigExt(ext) }
  const closeConfig = () => setConfigExt(null)
  const saveConfig = () => {
    if (configExt && onExtConfigChange) onExtConfigChange(configExt.key, { ...draft, key: configExt.key })
    closeConfig()
  }
  const setDraftField = <K extends keyof ExtensionConfig>(k: K, v: ExtensionConfig[K]) =>
    setDraft(p => ({ ...p, [k]: v }))

  const extCfg = (key: string) => extensionConfigs?.[key]
  const installed = new Set([...localInstalled, ...(syncInstalled ?? [])])

  const getStatus = (ext: Extension): 'installed' | 'available' | 'coming-soon' => {
    if (installed.has(ext.key)) return 'installed'
    const cfg = extCfg(ext.key)
    if (cfg?.statusOverride && cfg.statusOverride !== 'default') return cfg.statusOverride as 'available' | 'coming-soon'
    return ext.status
  }

  const filtered = EXTENSIONS.filter(ext => {
    const cfg = extCfg(ext.key)
    if (!adminMode && cfg && !cfg.visible) return false
    if (activeCategory !== 'All' && ext.category !== activeCategory) return false
    if (search.trim()) {
      const q = search.toLowerCase()
      return ext.name.toLowerCase().includes(q) || ext.description.toLowerCase().includes(q) || ext.category.toLowerCase().includes(q)
    }
    return true
  })

  const featuredExts = EXTENSIONS.filter(e => e.featured).slice(0, 4)
  const installedExts  = filtered.filter(e => getStatus(e) === 'installed')
  const availableExts  = filtered.filter(e => getStatus(e) === 'available')
  const comingSoonExts = filtered.filter(e => getStatus(e) === 'coming-soon')

  async function handleEnable(ext: Extension) {
    if (onInstall) { if (await onInstall(ext.key) === false) return } else setLocalInstalled(prev => new Set([...prev, ext.key]))
    onSuccess?.(`${ext.name} has been enabled.`)
  }
  async function handleDisable(ext: Extension) {
    if (onUninstall) { if (await onUninstall(ext.key) === false) return } else setLocalInstalled(prev => { const n = new Set(prev); n.delete(ext.key); return n })
    onSuccess?.(`${ext.name} has been disabled.`)
  }

  const renderCard = (ext: Extension) => {
    const status = getStatus(ext)
    const cfg = extCfg(ext.key)
    const displayPrice = cfg?.priceOverride ? cfg.priceOverride : ext.price
    const isHidden = cfg && !cfg.visible
    return (
      <div key={ext.key} className={`ext-ps-card${status === 'coming-soon' ? ' dim' : ''}${isHidden ? ' hidden' : ''}`}
        onClick={e => { if ((e.target as HTMLElement).closest('button')) return; setDetailExt(ext) }}
        style={{ cursor: 'pointer' }}>

        {/* Top row: icon + category tag + admin controls */}
        <div className="ext-ps-card-top">
          <div className="ext-ps-card-icon-wrap" style={{ background: ext.color + '18' }}>
            <span className="ext-ps-card-emoji">{ext.icon}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            {adminMode && isHidden && <EyeOff size={12} style={{ color: '#94a3b8' }} />}
            {configMode && <button className="ext-ps-cfg-btn" title="Configure" onClick={() => openConfig(ext)}><Settings2 size={12} /></button>}
            <span className="ext-ps-card-cat-tag" style={{ background: ext.color + '18', color: ext.color }}>{ext.category}</span>
          </div>
        </div>

        {/* Body: name + tagline */}
        <div className="ext-ps-card-body">
          <div className="ext-ps-card-name">{ext.name}</div>
          <div className="ext-ps-card-tagline">{ext.description.slice(0, 55)}…</div>
        </div>

        {/* Bottom: meta + action */}
        <div className="ext-ps-card-bottom">
          <div className="ext-ps-card-meta">
            <span className="ext-ps-card-star">★ {ext.rating.toFixed(1)}</span>
            <span className="ext-ps-card-dl">{ext.downloads}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
            {!configMode && progress[ext.key] !== undefined ? (
              <div className="ext-ps-progress-wrap">
                <div className="ext-ps-progress-bar" style={{ width: `${progress[ext.key]}%` }} />
                <span className="ext-ps-progress-pct">{progress[ext.key]}%</span>
              </div>
            ) : (
              <>
                <span className={`ext-ps-price-tag${status === 'installed' ? ' installed' : status === 'coming-soon' ? ' soon' : ''}`}>
                  {status === 'installed' ? '✓' : status === 'coming-soon' ? 'Soon' : displayPrice}
                </span>
                {!configMode && status === 'installed'   && <button className="ext-ps-card-btn uninstall" onClick={() => startUninstall(ext)}>Uninstall</button>}
                {!configMode && status === 'available'   && <button className="ext-ps-card-btn get" onClick={() => startInstall(ext)}>Install</button>}
                {!configMode && status === 'coming-soon' && <button className="ext-ps-card-btn notify"><Clock size={10} /> Notify</button>}
              </>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <>
      <div className="ext-ps-shell">

        {/* ── Toolbar: search + category chips in one row ── */}
        <div className="ext-ps-toolbar">
          <div className="ext-ps-searchbar">
            <Search size={15} className="ext-ps-si" />
            <input
              className="ext-ps-sinput"
              placeholder="Search extensions..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {search && (
              <button className="ext-ps-sclear" onClick={() => setSearch('')} aria-label="Clear">
                <X size={12} />
              </button>
            )}
          </div>
          <div className="ext-ps-chips-wrap">
            {CATEGORIES.map(cat => (
              <button
                key={cat}
                className={`ext-ps-chip${activeCategory === cat ? ' active' : ''}`}
                style={activeCategory === cat && cat !== 'All' && CATEGORY_COLORS[cat]
                  ? { background: CATEGORY_COLORS[cat], borderColor: CATEGORY_COLORS[cat] }
                  : undefined}
                onClick={() => setActiveCategory(cat)}
              >{cat}</button>
            ))}
          </div>
        </div>

        {/* ── Scrollable content ── */}
        <div className="ext-ps-content">

          {/* Featured Picks (All + no search only) */}
          {activeCategory === 'All' && !search && (
            <div className="ext-ps-section">
              <div className="ext-ps-section-hd">
                <span className="ext-ps-section-title">✨ Featured Picks</span>
              </div>
              <div className="ext-ps-featured-strip">
                {featuredExts.map(ext => {
                  const isInstalled = installed.has(ext.key)
                  return (
                    <div key={ext.key} className="ext-ps-feat-card"
                      onClick={e => { if ((e.target as HTMLElement).closest('button')) return; setDetailExt(ext) }}
                      style={{ cursor: 'pointer' }}>
                      <div className="ext-ps-feat-bg" style={{ background: `linear-gradient(140deg, ${ext.color}ee 0%, ${ext.color}77 100%)` }} />
                      <div className="ext-ps-feat-top">
                        <div className="ext-ps-feat-icon">{ext.icon}</div>
                        <span className="ext-ps-feat-cat-tag">{ext.category}</span>
                      </div>
                      <div className="ext-ps-feat-body">
                        <div className="ext-ps-feat-name">{ext.name}</div>
                        <div className="ext-ps-feat-tagline">{ext.description.slice(0, 60)}…</div>
                        <div className="ext-ps-feat-bottom">
                          <div className="ext-ps-feat-meta">
                            <span className="ext-ps-feat-star">★ {ext.rating.toFixed(1)}</span>
                            <span className="ext-ps-feat-dl">{ext.downloads}</span>
                          </div>
                          {!configMode && (
                            progress[ext.key] !== undefined ? (
                              <div className="ext-ps-feat-progress-wrap">
                                <div className="ext-ps-feat-progress-bar" style={{ width: `${progress[ext.key]}%` }} />
                                <span className="ext-ps-feat-progress-pct">{progress[ext.key]}%</span>
                              </div>
                            ) : (
                              <button
                                className={`ext-ps-feat-btn${isInstalled ? ' installed' : ''}`}
                                onClick={() => isInstalled ? startUninstall(ext) : startInstall(ext)}
                              >{isInstalled ? 'Open' : 'Install'}</button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Installed */}
          {installedExts.length > 0 && (
            <div className="ext-ps-section">
              <div className="ext-ps-section-hd">
                <span className="ext-ps-section-title">Installed</span>
                <span className="ext-ps-section-badge">{installedExts.length}</span>
              </div>
              <div className="ext-ps-grid">{installedExts.map(renderCard)}</div>
            </div>
          )}

          {/* Available */}
          {availableExts.length > 0 && (
            <div className="ext-ps-section">
              <div className="ext-ps-section-hd">
                <span className="ext-ps-section-title">{activeCategory === 'All' ? 'All Extensions' : activeCategory}</span>
                <span className="ext-ps-section-badge">{availableExts.length}</span>
              </div>
              <div className="ext-ps-grid">{availableExts.map(renderCard)}</div>
            </div>
          )}

          {/* Coming Soon */}
          {comingSoonExts.length > 0 && (
            <div className="ext-ps-section">
              <div className="ext-ps-section-hd">
                <span className="ext-ps-section-title">Coming Soon</span>
                <span className="ext-ps-section-badge">{comingSoonExts.length}</span>
              </div>
              <div className="ext-ps-grid">{comingSoonExts.map(renderCard)}</div>
            </div>
          )}

          {/* Empty state */}
          {filtered.length === 0 && (
            <div className="ext-ps-empty">
              <Search size={42} strokeWidth={1.2} />
              <p>No extensions found</p>
              <span>Try a different search or filter</span>
            </div>
          )}

        </div>
      </div>

      {/* ── Extension Config Drawer (Super Admin) ──────────────────────────── */}
      {adminMode && configExt && (
        <div className="ext-cfg-overlay" onClick={e => { if (e.target === e.currentTarget) closeConfig() }}>
          <div className="ext-cfg-drawer">

            {/* Drawer header */}
            <div className="ext-cfg-drawer-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <div className="ext-card-icon-wrap" style={{ background: configExt.color + '18', width: 34, height: 34, borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <span className="ext-card-icon">{configExt.icon}</span>
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#0f172a' }}>{configExt.name}</div>
                  <div style={{ fontSize: '0.72rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{configExt.category}</div>
                </div>
              </div>
              <button className="coa-modal-close" onClick={closeConfig}><X size={15} /></button>
            </div>

            {/* Drawer body */}
            <div className="ext-cfg-drawer-body">

            {/* Visibility */}
            <div className="ext-cfg-section">
              <div className="ext-cfg-section-title">Marketplace Visibility</div>
              <label className="ext-cfg-toggle-row">
                <div className="ext-cfg-toggle-info">
                  <span className="ext-cfg-toggle-label">Visible to tenants</span>
                  <span className="ext-cfg-toggle-desc">When off, this extension is hidden from the tenant marketplace</span>
                </div>
                <button
                  className={`ext-cfg-toggle-btn${draft.visible ? ' on' : ''}`}
                  onClick={() => setDraftField('visible', !draft.visible)}
                >
                  {draft.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                  {draft.visible ? 'Visible' : 'Hidden'}
                </button>
              </label>
            </div>

            {/* Status Override */}
            <div className="ext-cfg-section">
              <div className="ext-cfg-section-title">Status Override</div>
              <p className="ext-cfg-hint">Override the default status shown to tenants.</p>
              <div className="ext-cfg-radio-group">
                {([['default', 'Default (auto)'], ['available', 'Force Available'], ['coming-soon', 'Force Coming Soon']] as const).map(([val, label]) => (
                  <label key={val} className={`ext-cfg-radio${draft.statusOverride === val ? ' active' : ''}`}>
                    <input type="radio" name="statusOverride" value={val}
                      checked={draft.statusOverride === val}
                      onChange={() => setDraftField('statusOverride', val)} />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            {/* Pricing */}
            <div className="ext-cfg-section">
              <div className="ext-cfg-section-title">Pricing</div>
              <div className="ext-cfg-field-row">
                <div className="ext-cfg-field">
                  <label className="ext-cfg-label">Price Override</label>
                  <input className="ext-cfg-input" type="text" placeholder={`Default: ${configExt.price}`}
                    value={draft.priceOverride}
                    onChange={e => setDraftField('priceOverride', e.target.value)} />
                  <span className="ext-cfg-hint">Leave empty to use default price</span>
                </div>
                <div className="ext-cfg-field">
                  <label className="ext-cfg-label">Billing Cycle</label>
                  <select className="ext-cfg-input" value={draft.billingCycle}
                    onChange={e => setDraftField('billingCycle', e.target.value as ExtensionConfig['billingCycle'])}>
                    <option value="">Default</option>
                    <option value="monthly">Monthly</option>
                    <option value="annual">Annual</option>
                    <option value="one-time">One-time</option>
                    <option value="free">Free</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Trial */}
            <div className="ext-cfg-section">
              <div className="ext-cfg-section-title">Free Trial</div>
              <div className="ext-cfg-field" style={{ maxWidth: 200 }}>
                <label className="ext-cfg-label">Trial Period (days)</label>
                <input className="ext-cfg-input" type="number" min={0} max={365} placeholder="0"
                  value={draft.trialDays || ''}
                  onChange={e => setDraftField('trialDays', Math.max(0, parseInt(e.target.value) || 0))} />
                <span className="ext-cfg-hint">0 = no free trial</span>
              </div>
            </div>

            {/* Notes */}
            <div className="ext-cfg-section">
              <div className="ext-cfg-section-title">Internal Notes</div>
              <textarea className="ext-cfg-textarea" rows={3}
                placeholder="Admin notes (not visible to tenants)..."
                value={draft.notes}
                onChange={e => setDraftField('notes', e.target.value)} />
            </div>

          </div>

          {/* Drawer footer */}
          <div className="ext-cfg-drawer-footer">
            <button className="coa-btn-secondary" onClick={closeConfig}>Cancel</button>
            <button className="coa-btn-primary" onClick={saveConfig}>Save Configuration</button>
          </div>

        </div>
      </div>
    )}
      {/* ── Detail Drawer ── */}
      {detailExt && (() => {
        const ext = detailExt
        const status = getStatus(ext)
        const cfg = extCfg(ext.key)
        const displayPrice = cfg?.priceOverride ? cfg.priceOverride : ext.price
        return (
          <div className="ext-det-overlay" onClick={e => { if (e.target === e.currentTarget) setDetailExt(null) }}>
            <div className="ext-det-drawer">

              {/* Header */}
              <div className="ext-det-header" style={{ background: `linear-gradient(140deg, ${ext.color}ee 0%, ${ext.color}88 100%)` }}>
                <button className="ext-det-close" onClick={() => setDetailExt(null)}><X size={16} /></button>
                <div className="ext-det-hicon">{ext.icon}</div>
                <div className="ext-det-htitle">{ext.name}</div>
                <div className="ext-det-hmeta">
                  <span className="ext-det-hcat">{ext.category}</span>
                  <span className="ext-det-hstar">★ {ext.rating.toFixed(1)}</span>
                  <span className="ext-det-hdl">{ext.downloads} installs</span>
                </div>
              </div>

              {/* Body */}
              <div className="ext-det-body">
                <div className="ext-det-section">
                  <div className="ext-det-section-title">About</div>
                  <p className="ext-det-desc">{ext.description}</p>
                </div>

                <div className="ext-det-section">
                  <div className="ext-det-section-title">Details</div>
                  <div className="ext-det-rows">
                    <div className="ext-det-row"><span>Category</span><strong>{ext.category}</strong></div>
                    <div className="ext-det-row"><span>Price</span><strong>{displayPrice}</strong></div>
                    <div className="ext-det-row"><span>Rating</span><strong>★ {ext.rating.toFixed(1)} / 5</strong></div>
                    <div className="ext-det-row"><span>Installs</span><strong>{ext.downloads}</strong></div>
                    <div className="ext-det-row"><span>Status</span><strong style={{ textTransform: 'capitalize' }}>{status.replace(/-/g, ' ')}</strong></div>
                  </div>
                </div>
              </div>

              {/* Footer action */}
              <div className="ext-det-footer">
                {configMode ? (
                  <span className="ext-det-cfg-note">Use ⚙️ Configure in the Config Engine to manage this extension.</span>
                ) : (
                  <>
                    {status === 'installed' && (
                      <button className="ext-ps-card-btn uninstall" style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => { startUninstall(ext); setDetailExt(null) }}>Uninstall</button>
                    )}
                    {status === 'available' && (
                      <button className="ext-ps-card-btn get" style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => { startInstall(ext); setDetailExt(null) }}>Install</button>
                    )}
                    {status === 'coming-soon' && (
                      <button className="ext-ps-card-btn notify" style={{ flex: 1, justifyContent: 'center' }}
                        disabled><Clock size={13} /> Coming Soon</button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )
      })()}
    </>
  );
}