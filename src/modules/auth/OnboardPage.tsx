import React, { useState, useEffect, useRef } from 'react'
import type { FormEvent } from 'react'
import {
  Check, ArrowRight, ArrowLeft, Star, Building2,
  Mail, User, Phone, CheckCircle2, LayoutList,
  ShoppingCart, Factory, Briefcase, Stethoscope,
  GraduationCap, Utensils, Truck, Building, Store, Globe, Landmark,
  Cpu, FlaskConical, Leaf, Music, Plane, Ship, Hammer, Wrench, Zap,
} from 'lucide-react'
import type { Plan, OrgTypeConfig } from '../../types'
import { api, setToken } from '../../services/api'
import { fetchLook } from '../../services/lookCache'
import { PHONE_PREFIX, phoneDigits, formatPhone, isPhone } from '../../services/phone'
import PhoneInput from '../shared/PhoneInput'

import type { AppUser } from '../../types'

type Props = {
  onBackToLogin: () => void
  onLogin?: (user: AppUser, tempPassword?: string) => void
}

type Step = 1 | 2 | 3 | 4

// Map icon name string → Lucide component (matches ICON_OPTIONS in ConfigPage)
type IconComp = React.FC<{ size?: number }>
const ICON_MAP: Record<string, IconComp> = {
  ShoppingCart, Factory, Briefcase, Stethoscope, GraduationCap,
  Utensils, Truck, Building, Store, Globe, Landmark, Cpu,
  FlaskConical, Leaf, Music, Plane, Ship, Hammer, Wrench, Zap,
  Building2,
}
function OrgIcon({ name, size = 26 }: { name: string; size?: number }) {
  const Ic = ICON_MAP[name] ?? Building2
  return <Ic size={size} />
}


// Accent colour per plan tier — used for the pill badge on the org-setup header
const PLAN_PILL_COLORS = ['#6366f1', '#a855f7', '#ec4899', '#334155']

function formatPrice(price: number, currency: string) {
  if (price === 0) return 'Free'
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency,
    maximumFractionDigits: 0,
  }).format(price)
}

export default function OnboardPage({ onBackToLogin, onLogin }: Props) {
  const [step, setStep]           = useState<Step>(() => {
    const saved = sessionStorage.getItem('ob_step')
    if (saved === '3') return 3
    if (saved === '2') return 2
    return 1
  })
  const [orgType, setOrgType]     = useState<string>(() => sessionStorage.getItem('ob_orgtype') ?? '')
  const [orgTypes, setOrgTypes]   = useState<OrgTypeConfig[]>([])
  const [orgTypesLoaded, setOrgTypesLoaded] = useState(false)
  const [orgTypeEnabled, setOrgTypeEnabled] = useState(true) // from public /onboard/settings
  const [plans, setPlans]         = useState<Plan[]>([])
  const [loadingPlans, setLoadingPlans] = useState(true)
  const [plansError, setPlansError]     = useState('')
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(() => {
    try {
      const saved = sessionStorage.getItem('ob_plan')
      return saved ? (JSON.parse(saved) as Plan) : null
    } catch { return null }
  })
  const [billing, setBilling]     = useState<'monthly' | 'annual'>('monthly')

  // Enterprise contact modal
  const [showEnterprise, setShowEnterprise] = useState(false)
  const [entName, setEntName]   = useState('')
  const [entPhone, setEntPhone] = useState('')
  const [entEmail, setEntEmail] = useState('')
  const [entSent, setEntSent]   = useState(false)
  const [entSending, setEntSending] = useState(false)

  // Plan comparison modal
  const [showCompare, setShowCompare] = useState(false)

  // Derive selected plan's tier accent colour from its position in the plans list
  const planIdx = plans.findIndex(p => p.id === selectedPlan?.id)
  const planPillColor = PLAN_PILL_COLORS[planIdx >= 0 ? planIdx % PLAN_PILL_COLORS.length : 0]

  function handleEnterpriseSubmit(e: FormEvent) {
    e.preventDefault()
    setEntSending(true)
    // Fire-and-forget: just log / could wire to an API later
    setTimeout(() => {
      setEntSending(false)
      setEntSent(true)
    }, 900)
  }

  // Step 2 form state
  const [orgName, setOrgName]       = useState('')
  const [orgCode, setOrgCode]       = useState('')
  const [adminName, setAdminName]   = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPhone, setAdminPhone] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  // After signup: the temporary login is shown for at least ACCESS_DELAY seconds before Continue unlocks
  const ACCESS_DELAY = 10
  const [countdown, setCountdown] = useState(ACCESS_DELAY)
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [created, setCreated] = useState<{ token: string; user: AppUser; tempPassword: string; workspaceUrl: string | null } | null>(null)
  const [copied, setCopied]   = useState(false)
  useEffect(() => () => { if (countdownRef.current) clearInterval(countdownRef.current) }, [])

  // ── Auto-generate org code and resolve uniqueness against DB ─────────────
  const resolveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!orgName) { setOrgCode(''); return }
    const base = orgName.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 10)
    setOrgCode(base) // optimistic local value
    if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current)
    resolveTimerRef.current = setTimeout(async () => {
      if (!base || base.length < 2) return
      try {
        const apiBase = import.meta.env.VITE_API_BASE_URL ?? '/api'
        const r = await fetch(`${apiBase}/onboard/resolve-code?base=${encodeURIComponent(base)}`)
        if (r.ok) {
          const { code } = await r.json() as { code: string }
          setOrgCode(code)
        }
      } catch {
        // Network error — keep the optimistic local code; server will 409 if taken
      }
    }, 600)
  }, [orgName])

  // ── Load platform plans ───────────────────────────────────────────────────
  const loadPlans = () => {
    setLoadingPlans(true)
    setPlansError('')
    fetch(`${import.meta.env.VITE_API_BASE_URL ?? '/api'}/onboard/plans`)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json() as Promise<Plan[]>
      })
      .then(data => { setPlans(data); setLoadingPlans(false) })
      .catch(() => { setPlansError('Could not load plans. Check your connection.'); setLoadingPlans(false) })
  }
  useEffect(() => { loadPlans() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Load org types (public endpoint — no auth needed) ───────────────────
  useEffect(() => {
    const base = import.meta.env.VITE_API_BASE_URL ?? '/api'
    // Load public settings (enableOrgTypeSelection)
    fetch(`${base}/onboard/settings`)
      .then(r => r.ok ? r.json() as Promise<{ enableOrgTypeSelection: boolean }> : Promise.resolve({ enableOrgTypeSelection: true }))
      .then(s => setOrgTypeEnabled(s.enableOrgTypeSelection))
      .catch(() => { /* fall back to enabled */ })
    // Load org types
    fetch(`${base}/onboard/org-types`)
      .then(r => r.ok ? r.json() as Promise<OrgTypeConfig[]> : Promise.resolve([]))
      .then(data => setOrgTypes(data))
      .catch(() => { /* fall back to empty */ })
      .finally(() => setOrgTypesLoaded(true))
  }, [])

  // No organisation types configured — skip that step instead of waiting on an empty list
  const showOrgTypeStep = orgTypeEnabled && !(orgTypesLoaded && orgTypes.length === 0)
  useEffect(() => {
    if (step === 2 && !showOrgTypeStep) {
      sessionStorage.setItem('ob_step', '3')
      setStep(3)
    }
  }, [step, showOrgTypeStep])

  // ── Submit ────────────────────────────────────────────────────────────────
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitError('')

    // Client-side validation
    const errs: Record<string, string> = {}
    if (!orgName.trim())         errs.orgName    = 'Organisation name is required'
    if (!adminName.trim())       errs.adminName  = 'Your name is required'
    if (!adminEmail.trim())      errs.adminEmail = 'Work email is required'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim()))
                                 errs.adminEmail = 'Enter a valid email address'
    if (adminPhone && !isPhone(adminPhone)) errs.adminPhone = 'Enter a 10-digit phone number'
    if (Object.keys(errs).length > 0) { setFieldErrors(errs); return }
    // Ensure org code is valid (auto-generated fallback)
    if (!orgCode || orgCode.length < 2) {
      const fallback = orgName.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 10) || 'ORG'
      setOrgCode(fallback)
    }
    setFieldErrors({})

    setSubmitting(true)
    try {
      const res = await api.post<{ token: string; tempPassword: string; workspaceUrl: string | null; user: { id: number; tenantId: number; name: string; email: string; role: string } }>(
        '/onboard',
        {
          orgName: orgName.trim(), orgCode: orgCode.toUpperCase(),
          currency: 'INR', timezone: 'Asia/Kolkata',
          adminName: adminName.trim(), adminEmail: adminEmail.trim().toLowerCase(),
          adminPhone: adminPhone.trim(),
          planId: selectedPlan?.id ?? null,
        }
      )
      // Show the temporary login first; the session starts when the user continues
      setCreated({
        token: res.token,
        tempPassword: res.tempPassword,
        workspaceUrl: res.workspaceUrl ?? null,
        user: {
          id:        res.user.id,
          name:      res.user.name,
          email:     res.user.email,
          role:      res.user.role as AppUser['role'],
          tenantId:  res.user.tenantId,
          status:    'Active',
          lastLogin: new Date().toISOString().slice(0, 16),
          mustChangePassword: true,
        },
      })
      sessionStorage.removeItem('ob_step')
      sessionStorage.removeItem('ob_plan')
      sessionStorage.removeItem('ob_orgtype')
      setStep(4)
      setCountdown(ACCESS_DELAY)
      countdownRef.current = setInterval(() => {
        setCountdown(prev => {
          if (prev <= 1) { clearInterval(countdownRef.current!); return 0 }
          return prev - 1
        })
      }, 1000)
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Signup failed. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const copyPassword = () => {
    if (!created) return
    navigator.clipboard?.writeText(created.tempPassword)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })
      .catch(() => { /* clipboard blocked — the password is on screen */ })
  }

  // Start the (restricted) session — the app then asks for a new password
  const continueToWorkspace = async () => {
    if (!created || countdown > 0) return
    if (onLogin) {
      setToken(created.token)
      await fetchLook(created.user.tenantId).catch(() => {})
      onLogin(created.user, created.tempPassword)
    } else {
      onBackToLogin()
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="ob-shell">
      {/* ── Left branding (same as login) ── */}
      <div className="lp-left ob-left">
        <div className="lp-left-noise" />
        <div className="lp-left-top">
          <div className="lp-brand">
            <div className="boss-brand boss-brand--onboard" role="img" aria-label="BOSS — Business Operating System Software">
              <img src="/brand/boss-wordmark.png" alt="" />
              <span className="boss-brand-tag">Business Operating System Software</span>
            </div>
          </div>
        </div>
        <div className="lp-left-body">
          <div className="lp-hero-badge">New Organisation Setup</div>
          <h1 className="lp-hero-title">
            Get started in<br />
            <span className="lp-hero-accent">minutes, not days</span>
          </h1>
          <p className="lp-hero-sub">
            Choose a plan, set up your organisation, and your entire ERP is ready to go.
          </p>
          {/* Step indicator */}
          <div className="ob-steps">
            {(['Choose Plan', 'Org Type', 'Details', 'Done'] as const).map((label, i) => {
              const n = (i + 1) as Step
              const done = step > n
              const active = step === n
              return (
                <div key={n} className={`ob-step ${active ? 'active' : ''} ${done ? 'done' : ''}`}>
                  <div className="ob-step-num">
                    {done ? <Check size={13} /> : n}
                  </div>
                  <span className="ob-step-label">{label}</span>
                  {i < 3 && <div className="ob-step-line" />}
                </div>
              )
            })}
          </div>
        </div>
        <div className="lp-left-bottom">
          <p className="lp-copyright">&copy; {new Date().getFullYear()} BOSS Cloud · Business Operating System Software · All rights reserved</p>
        </div>
      </div>

      {/* ── Right content ── */}
      <div className="ob-right">
        {/* ── Step 1: Plan picker ─────────────────────────────────────────── */}
        {step === 1 && (
          <div className="ob-plans-panel">
            <div className="ob-plans-header">
              <div className="ob-plans-header-top">
                <div>
                  <h2 className="ob-plans-title">Choose your plan</h2>
                  <p className="ob-plans-sub">Pick what fits your business. You can upgrade anytime.</p>
                </div>
                <a
                  href="#"
                  className="ob-enterprise-link"
                  onClick={e => { e.preventDefault(); setShowEnterprise(true); setEntSent(false); setEntName(''); setEntPhone(''); setEntEmail('') }}
                >
                  <Building2 size={15} />
                  <span>Need Enterprise Customization?</span>
                  <ArrowRight size={13} />
                </a>
              </div>
              <div className="ob-billing-toggle">
                <button
                  className={`ob-billing-btn ${billing === 'monthly' ? 'active' : ''}`}
                  onClick={() => setBilling('monthly')}
                >Monthly</button>
                <button
                  className={`ob-billing-btn ${billing === 'annual' ? 'active' : ''}`}
                  onClick={() => setBilling('annual')}
                >Annual {(() => {
                    const paid = plans.filter(p => p.monthlyPrice > 0 && p.annualPrice > 0)
                    if (paid.length === 0) return null
                    const avg = paid.reduce((s, p) => s + Math.round((1 - p.annualPrice / (p.monthlyPrice * 12)) * 100), 0) / paid.length
                    return avg > 0 ? <span className="ob-save-badge">Save {Math.round(avg)}%</span> : null
                  })()}</button>
              </div>
            </div>

            {loadingPlans && (
              <div className="ob-plans-loading">
                <div className="ob-spinner" /><span>Loading plans…</span>
              </div>
            )}

            {plansError && (
              <div className="ob-plans-error">
                <span>{plansError}</span>
                <div className="ob-plans-error-actions">
                  <button className="ob-retry-btn" onClick={loadPlans}>Retry</button>
                </div>
              </div>
            )}

            {!loadingPlans && !plansError && plans.length === 0 && (
              <div className="ob-plans-empty">
                <p>No plans are currently available. Please contact support.</p>
              </div>
            )}

            {!loadingPlans && plans.length > 0 && (
              <>
                <div className="ob-plans-grid">
                  {plans.map(plan => {
                    const price = billing === 'annual' ? plan.annualPrice : plan.monthlyPrice
                    const isSelected = selectedPlan?.id === plan.id
                    return (
                      <button
                        key={plan.id}
                        className={`ob-plan-card ${isSelected ? 'selected' : ''} ${plan.isPopular ? 'popular' : ''}`}
                        onClick={() => {
                          setSelectedPlan(plan)
                          sessionStorage.setItem('ob_plan', JSON.stringify(plan))
                          if (showOrgTypeStep) {
                            sessionStorage.setItem('ob_step', '2')
                            setStep(2)
                          } else {
                            sessionStorage.setItem('ob_step', '3')
                            setStep(3)
                          }
                        }}
                      >
                        {plan.isPopular && (
                          <div className="ob-popular-badge">
                            <Star size={11} fill="#fff" color="#fff" /> Most Popular
                          </div>
                        )}
                        <div className="ob-plan-head">
                          <div className="ob-plan-name">{plan.name}</div>
                          <div className="ob-plan-desc">{plan.description}</div>
                        </div>
                        <div className="ob-plan-body">
                          <div className="ob-plan-price">
                            <span className="ob-price-val">
                              {formatPrice(price, plan.currency)}
                            </span>
                            {price > 0 && (
                              <span className="ob-price-period">
                                / {billing === 'annual' ? 'year' : 'month'}
                              </span>
                            )}
                          </div>
                          {plan.features.length > 0 ? (
                            <ul className="ob-plan-features">
                              {plan.features.slice(0, 8).map((f, i) => (
                                <li key={i}><Check size={11}/> {f}</li>
                              ))}
                              {plan.features.length > 8 && (
                                <li className="ob-plan-feat-more">+{plan.features.length - 8} more</li>
                              )}
                            </ul>
                          ) : (
                            <ul className="ob-plan-features">
                              <li><Check size={11}/> {plan.maxUsers === -1 ? 'Unlimited' : `Up to ${plan.maxUsers}`} users</li>
                              <li><Check size={11}/> {plan.maxBranches === -1 ? 'Unlimited' : `Up to ${plan.maxBranches}`} branches</li>
                              <li><Check size={11}/> {plan.maxInvoices === -1 ? 'Unlimited' : `${plan.maxInvoices}`} invoices/month</li>
                            </ul>
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>

                <div className="ob-compare-row">
                  <button className="ob-compare-link" onClick={() => setShowCompare(true)}>
                    <LayoutList size={14} /> Compare all plan features
                  </button>
                </div>

              </>
            )}

            <div className="ob-back-row">
              <button className="ob-back-link" onClick={onBackToLogin}>
                <ArrowLeft size={14} /> Back to Sign in
              </button>
            </div>
          </div>
        )}

        {/* ── Plan comparison modal ─────────────────────────────────────── */}
        {showCompare && (
          <div className="ob-cmp-overlay">
            <div className="ob-cmp-modal" onClick={e => e.stopPropagation()}>
              <div className="ob-cmp-header">
                <LayoutList size={18} />
                <h3>Full Plan Comparison</h3>
                <button className="ob-ent-close" onClick={() => setShowCompare(false)}>×</button>
              </div>
              <div className="ob-cmp-body">
                <table className="ob-cmp-table">
                  <thead>
                    <tr>
                      <th className="ob-cmp-feat-col">Feature</th>
                      {plans.map(p => (
                        <th key={p.id} className={p.isPopular ? 'ob-cmp-popular' : ''}>
                          {p.isPopular && <span className="ob-cmp-pop-badge"><Star size={9} fill="#f59e0b" color="#f59e0b"/> Popular</span>}
                          <div className="ob-cmp-plan-name">{p.name}</div>
                          <div className="ob-cmp-plan-price">{formatPrice(billing === 'annual' ? p.annualPrice : p.monthlyPrice, p.currency)}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {([
                      { label: 'Users',            key: (p: Plan) => p.maxUsers === -1 ? 'Unlimited' : String(p.maxUsers) },
                      { label: 'Branches',         key: (p: Plan) => p.maxBranches === -1 ? 'Unlimited' : String(p.maxBranches) },
                      { label: 'Warehouses',       key: (p: Plan) => p.maxWarehouses === -1 ? 'Unlimited' : String(p.maxWarehouses) },
                      { label: 'Products',         key: (p: Plan) => p.maxProducts === -1 ? 'Unlimited' : String(p.maxProducts) },
                      { label: 'Invoices / month', key: (p: Plan) => p.maxInvoices === -1 ? 'Unlimited' : String(p.maxInvoices) },
                      { label: 'Customers',        key: (p: Plan) => p.maxCustomers === -1 ? 'Unlimited' : String(p.maxCustomers) },
                      { label: 'Vendors',          key: (p: Plan) => p.maxVendors === -1 ? 'Unlimited' : String(p.maxVendors) },
                      { label: 'Document Storage', key: (p: Plan) => p.documentStorageMb === -1 ? 'Unlimited' : p.documentStorageMb === 0 ? '—' : p.documentStorageMb >= 1024 ? `${p.documentStorageMb / 1024} GB` : `${p.documentStorageMb} MB` },
                      { label: 'Free Extensions', key: (p: Plan) => p.freeExtensions === -1 ? 'Unlimited' : String(p.freeExtensions) },
                      { label: 'Reports',          key: (p: Plan) => p.reportLevel },
                      { label: 'Support',          key: (p: Plan) => p.supportLevel },
                    ] as { label: string; key: (p: Plan) => string }[]).map(row => (
                      <tr key={row.label}>
                        <td className="ob-cmp-row-label">{row.label}</td>
                        {plans.map(p => (
                          <td key={p.id} className={p.isPopular ? 'ob-cmp-popular' : ''}>{row.key(p)}</td>
                        ))}
                      </tr>
                    ))}
                    {/* Features rows */}
                    {(() => {
                      const allFeats = Array.from(new Set(plans.flatMap(p => p.features)))
                      if (allFeats.length === 0) return null
                      return (
                        <>
                          <tr className="ob-cmp-section-row"><td colSpan={plans.length + 1}>Included Features</td></tr>
                          {allFeats.map(feat => (
                            <tr key={feat}>
                              <td className="ob-cmp-row-label ob-cmp-feat-label">{feat}</td>
                              {plans.map(p => (
                                <td key={p.id} className={p.isPopular ? 'ob-cmp-popular' : ''}>
                                  {p.features.includes(feat)
                                    ? <Check size={14} color="#10b981" />
                                    : <span className="ob-cmp-dash">—</span>}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </>
                      )
                    })()}
                  </tbody>
                </table>
              </div>
              <div className="ob-cmp-footer">
                <button className="ob-ent-done-btn" onClick={() => setShowCompare(false)}>Close</button>
              </div>
            </div>
          </div>
        )}

        {/* ── Enterprise contact modal ─────────────────────────────────── */}
        {showEnterprise && (
          <div className="ob-ent-overlay">
            <div className="ob-ent-modal" onClick={e => e.stopPropagation()}>
              <div className="ob-ent-header">
                <Building2 size={20} />
                <h3>Enterprise Customization</h3>
                <button className="ob-ent-close" onClick={() => setShowEnterprise(false)}>×</button>
              </div>
              {entSent ? (
                <div className="ob-ent-success">
                  <CheckCircle2 size={40} color="#10b981" />
                  <p>Thanks, <strong>{entName}</strong>! We'll reach out to <strong>{entEmail}</strong> shortly.</p>
                  <button className="ob-ent-done-btn" onClick={() => setShowEnterprise(false)}>Close</button>
                </div>
              ) : (
                <form className="ob-ent-form" onSubmit={handleEnterpriseSubmit}>
                  <p className="ob-ent-desc">Let's build something extraordinary together. Share your details and our enterprise team will craft a solution just for you.</p>
                  <label className="ob-ent-field">
                    <span><User size={13}/> Full Name</span>
                    <input maxLength={120} required placeholder="John Smith" value={entName} onChange={e => setEntName(e.target.value)} />
                  </label>
                  <label className="ob-ent-field">
                    <span><Phone size={13}/> Phone Number</span>
                    <PhoneInput required value={entPhone} onChange={e => setEntPhone(e.target.value)} />
                  </label>
                  <label className="ob-ent-field">
                    <span><Mail size={13}/> Email Address</span>
                    <input maxLength={120} required type="email" placeholder="john@company.com" value={entEmail} onChange={e => setEntEmail(e.target.value)} />
                  </label>
                  <button className="ob-ent-submit" type="submit" disabled={entSending}>
                    {entSending ? 'Sending…' : <><ArrowRight size={15}/> Request a Callback</>}
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        {/* ── Step 2: Organisation type ─────────────────────────────────── */}
        {step === 2 && (
          <div className="ob-orgtype-panel">
            <div className="ob-plans-header">
              <div className="ob-plans-header-top">
                <div>
                  <h2 className="ob-plans-title">What type of organisation?</h2>
                  <p className="ob-plans-sub">This helps us tailor your default modules and settings.</p>
                </div>
              </div>
            </div>
            <div className="ob-orgtype-grid">
              {!orgTypesLoaded
                ? <p className="ob-plans-sub">Loading organisation types…</p>
                : orgTypes.map(t => (
                <button
                  key={t.id}
                  className={`ob-orgtype-card ${orgType === String(t.id) ? 'selected' : ''}`}
                  onClick={() => {
                    const key = String(t.id)
                    setOrgType(key)
                    sessionStorage.setItem('ob_orgtype', key)
                    sessionStorage.setItem('ob_step', '3')
                    setStep(3)
                  }}
                >
                  <div className="ob-orgtype-icon"><OrgIcon name={t.icon} /></div>
                  <div className="ob-orgtype-label">{t.name}</div>
                  <div className="ob-orgtype-desc">{t.description}</div>
                  {orgType === String(t.id) && <div className="ob-orgtype-check"><Check size={12} /></div>}
                </button>
              ))}
            </div>
            <div className="ob-back-row">
              <button className="ob-back-link" onClick={() => {
                sessionStorage.removeItem('ob_step')
                setStep(1)
              }}>
                <ArrowLeft size={14} /> Back to Plans
              </button>
            </div>
          </div>
        )}

        {/* ── Step 3: Organisation details ────────────────────────────────── */}
        {step === 3 && (
          <div className="ob-form-wrap">
            <div className="lp-form-box ob-form-box">
              <div className="ob-setup-head">
                <div className="ob-setup-title">Set up your organisation</div>
                {selectedPlan && (
                  <div
                    className="ob-setup-plan-pill"
                    style={{
                      background: planPillColor + '1a',
                      borderColor: planPillColor + '66',
                      color: planPillColor,
                    }}
                  >
                    <Check size={11}/> {selectedPlan.name} Plan
                  </div>
                )}
              </div>

              <div className="ob-form-inner">
              <form className="lp-form ob-form" onSubmit={handleSubmit} noValidate>

                <div className="ob-2col">
                  <div className="lp-field">
                    <label className="lp-label" htmlFor="ob-orgname">Organisation Name *</label>
                    <div className="lp-input-wrap">
                      <span className="lp-input-icon"><Building2 size={15}/></span>
                      <input maxLength={120} id="ob-orgname" className={`lp-input${fieldErrors.orgName ? ' lp-input--error' : ''}`} type="text"
                        placeholder="Acme Pvt Ltd" value={orgName} required
                        onChange={e => { setOrgName(e.target.value); setFieldErrors(p => ({ ...p, orgName: '' })) }} />
                    </div>
                    {fieldErrors.orgName && <span className="ob-field-error">{fieldErrors.orgName}</span>}
                  </div>

                  <div className="lp-field">
                    <label className="lp-label" htmlFor="ob-aname">Your Full Name *</label>
                    <div className="lp-input-wrap">
                      <span className="lp-input-icon"><User size={15}/></span>
                      <input maxLength={120} id="ob-aname" className={`lp-input${fieldErrors.adminName ? ' lp-input--error' : ''}`} type="text"
                        placeholder="Jane Smith" value={adminName} required
                        onChange={e => { setAdminName(e.target.value); setFieldErrors(p => ({ ...p, adminName: '' })) }} />
                    </div>
                    {fieldErrors.adminName && <span className="ob-field-error">{fieldErrors.adminName}</span>}
                  </div>
                </div>

                <div className="ob-2col">
                  <div className="lp-field">
                    <label className="lp-label" htmlFor="ob-email">Work Email *</label>
                    <div className="lp-input-wrap">
                      <span className="lp-input-icon"><Mail size={15}/></span>
                      <input maxLength={120} id="ob-email" className={`lp-input${fieldErrors.adminEmail ? ' lp-input--error' : ''}`} type="email"
                        placeholder="jane@acme.com" value={adminEmail} required
                        onChange={e => { setAdminEmail(e.target.value); setFieldErrors(p => ({ ...p, adminEmail: '' })) }} />
                    </div>
                    {fieldErrors.adminEmail && <span className="ob-field-error">{fieldErrors.adminEmail}</span>}
                  </div>

                  <div className="lp-field">
                    <label className="lp-label" htmlFor="ob-phone">Phone <span className="ob-hint">(optional)</span></label>
                    <div className="lp-input-wrap">
                      <span className="lp-input-icon lp-input-prefix">{PHONE_PREFIX}</span>
                      <input id="ob-phone" className={`lp-input lp-input--phone${fieldErrors.adminPhone ? ' lp-input--error' : ''}`} type="tel" inputMode="numeric"
                        placeholder="98765 43210" value={phoneDigits(adminPhone)}
                        onChange={e => { setAdminPhone(formatPhone(phoneDigits(e.target.value))); setFieldErrors(p => ({ ...p, adminPhone: '' })) }} />
                    </div>
                    {fieldErrors.adminPhone && <span className="ob-field-error">{fieldErrors.adminPhone}</span>}
                  </div>
                </div>

                {submitError && <div className="lp-error" role="alert">{submitError}</div>}

                <div className="ob-form-actions">
                  <button type="button" className="ob-back-btn" onClick={() => {
                    if (showOrgTypeStep) {
                      sessionStorage.setItem('ob_step', '2')
                      setStep(2)
                    } else {
                      sessionStorage.removeItem('ob_step')
                      setStep(1)
                    }
                  }}>
                    <ArrowLeft size={14}/> Back
                  </button>
                  <button type="submit" className="lp-btn ob-submit-btn" disabled={submitting}>
                    {submitting
                      ? <span className="lp-spinner" />
                      : <><span>Create Organisation</span><ArrowRight size={16}/></>
                    }
                  </button>
                </div>
              </form>
              </div>{/* end ob-form-inner */}
            </div>
          </div>
        )}

        {/* ── Step 4: Success ─────────────────────────────────────────────── */}
        {step === 4 && (
          <div className="ob-success">
            <div className="ob-success-icon"><CheckCircle2 size={56} /></div>
            <h2 className="ob-success-title">Welcome, {adminName.split(' ')[0]}!</h2>
            <p className="ob-success-sub">
              Your organisation <strong>{orgName}</strong> has been created successfully.
              {selectedPlan && <> You're on the <strong>{selectedPlan.name}</strong> plan.</>}
            </p>
            {created && (
              <div className="ob-cred-box">
                <div className="ob-cred-title">Your temporary login</div>
                <div className="ob-cred-row">
                  <span className="ob-cred-label">Email</span>
                  <span className="ob-cred-value">{created.user.email}</span>
                </div>
                <div className="ob-cred-row">
                  <span className="ob-cred-label">Password</span>
                  <span className="ob-cred-value ob-cred-pwd">{created.tempPassword}</span>
                  <button type="button" className="ob-cred-copy" onClick={copyPassword}>
                    {copied ? <><Check size={13} /> Copied</> : 'Copy'}
                  </button>
                </div>
                {created.workspaceUrl && (
                  <div className="ob-cred-row">
                    <span className="ob-cred-label">Sign in at</span>
                    <a className="ob-cred-value" href={created.workspaceUrl} target="_blank" rel="noreferrer">{created.workspaceUrl.replace(/^https?:\/\//, '')}</a>
                  </div>
                )}
                <p className="ob-cred-note">
                  Note it down — you'll set your own password next. It was also emailed to <strong>{created.user.email}</strong>.
                </p>
              </div>
            )}
            {countdown > 0 && (
              <>
                <p className="ob-success-redirect">
                  Preparing your workspace… <strong>{countdown}</strong> second{countdown !== 1 ? 's' : ''}
                </p>
                <div className="ob-redirect-bar-wrap">
                  <div className="ob-redirect-bar" style={{ width: `${((ACCESS_DELAY - countdown) / ACCESS_DELAY) * 100}%` }} />
                </div>
              </>
            )}
            <button className="ob-go-login-btn" onClick={continueToWorkspace} disabled={countdown > 0}>
              {countdown > 0 ? `Continue in ${countdown}s` : <>Continue to your workspace <ArrowRight size={15} style={{ verticalAlign: '-3px' }} /></>}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
