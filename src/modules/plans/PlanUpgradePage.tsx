/**
 * PlanUpgradePage â€” Plan selection + confirmation flow.
 *
 * Flow:
 *   1. Page loads â†’ reads session context (tenantId, tenantName, currentPlan)
 *      stored by PlanLimitModal before navigating here.
 *   2. Displays plan cards with monthly/annual billing toggle.
 *   3. Confirmation panel: "Upgrade [Tenant] from [X] to [Y] â€” Confirm?"
 *   4. On confirm â†’ POST /api/tenants/:id/upgrade-plan â†’ success toast â†’ back.
 *
 * Accessible by Admin (own tenant) and Super Admin (any tenant).
 */
import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, AlertCircle, Loader2, RefreshCw, Zap, Users, GitBranch, Package, UserCheck, Truck, Receipt, HardDrive, Puzzle, BarChart2, Headphones } from 'lucide-react'
import { api } from '../../services/api'
import type { Plan } from '../../types'

export const UPGRADE_SESSION_KEY = 'freerp_plan_upgrade_ctx'

export interface UpgradeContext {
  tenantId: number
  tenantName: string
  currentPlanId: number | null
  currentPlanName: string
}

function fmtLimit(v: number): string {
  return v === -1 ? 'Unlimited' : String(v)
}

function fmtPrice(p: number, currency: string, billing: 'monthly' | 'annual'): string {
  if (billing === 'annual') {
    const monthly = p / 12
    return `${currency} ${Number(monthly.toFixed(0)).toLocaleString()}/mo`
  }
  return `${currency} ${Number(p).toLocaleString()}/mo`
}

function annualSavingsPct(monthly: number, annual: number): number {
  if (!monthly || !annual) return 0
  const monthlyTotal = monthly * 12
  return Math.round(((monthlyTotal - annual) / monthlyTotal) * 100)
}

type Props = {
  currentRole: string
  tenantId: number
  tenants: { id: number; name: string }[]
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

export default function PlanUpgradePage({ currentRole, tenantId, tenants, onSuccess, onError }: Props) {
  const navigate = useNavigate()

  // Self-fetch all available plans from dedicated endpoint (not tenant-scoped)
  const [availablePlans, setAvailablePlans] = useState<Plan[]>([])
  const [plansLoading, setPlansLoading] = useState(true)
  const fetchPlans = useCallback(async () => {
    setPlansLoading(true)
    try {
      const data = await api.get<Plan[]>('/plans/available')
      setAvailablePlans(data)
    } catch {
      // silently fall through â€” empty list shown
    } finally {
      setPlansLoading(false)
    }
  }, [])
  useEffect(() => { void fetchPlans() }, [fetchPlans])

  // Read session context set by PlanLimitModal (or direct navigation)
  const [ctx, setCtx] = useState<UpgradeContext | null>(null)
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(UPGRADE_SESSION_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as UpgradeContext
        if (currentRole !== 'Super Admin') {
          setCtx({ ...parsed, tenantId })
        } else {
          setCtx(parsed)
        }
      } else {
        const t = tenants.find(t => t.id === tenantId)
        setCtx({ tenantId, tenantName: t?.name ?? '', currentPlanId: null, currentPlanName: '' })
      }
    } catch {
      setCtx({ tenantId, tenantName: '', currentPlanId: null, currentPlanName: '' })
    }
  }, [tenantId, currentRole, tenants])

  const [billing, setBilling] = useState<'monthly' | 'annual'>('monthly')
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null)
  const [notes, setNotes] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const upgradePlans = availablePlans
    .sort((a, b) => Number(a.monthlyPrice) - Number(b.monthlyPrice))

  const effectiveTenantId = ctx?.tenantId ?? tenantId
  const currentPlanName = ctx?.currentPlanName || 'No plan'

  const handleSelect = (plan: Plan) => {
    setSelectedPlan(plan)
    setConfirming(true)
  }

  const handleConfirm = async () => {
    if (!selectedPlan) return
    setSubmitting(true)
    try {
      await api.post(`/tenants/${effectiveTenantId}/upgrade-plan`, {
        planId: selectedPlan.id,
        notes,
      })
      try { sessionStorage.removeItem(UPGRADE_SESSION_KEY) } catch { /* ignore */ }
      onSuccess(`Plan upgraded to "${selectedPlan.name}" successfully.`)
      navigate(-1)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to upgrade plan')
      setSubmitting(false)
    }
  }

  const handleCancel = () => {
    if (confirming) {
      setConfirming(false)
      setSelectedPlan(null)
    } else {
      try { sessionStorage.removeItem(UPGRADE_SESSION_KEY) } catch { /* ignore */ }
      navigate(-1)
    }
  }

  const activePrice = (plan: Plan) =>
    billing === 'annual' ? Number(plan.annualPrice) : Number(plan.monthlyPrice)

  return (
    <div className="pup-page">
      {/* Step 1 — Plan selection grid */}
      {!confirming && (
        <>
          {/* Billing toggle */}
          <div className="pup-billing-bar">
            <button
              className={`pup-billing-btn${billing === 'monthly' ? ' active' : ''}`}
              onClick={() => setBilling('monthly')}
            >Monthly</button>
            <button
              className={`pup-billing-btn${billing === 'annual' ? ' active' : ''}`}
              onClick={() => setBilling('annual')}
            >
              Annual
              {upgradePlans.some(p => annualSavingsPct(Number(p.monthlyPrice), Number(p.annualPrice)) > 0) && (
                <span className="pup-save-tag">Save up to {Math.max(...upgradePlans.map(p => annualSavingsPct(Number(p.monthlyPrice), Number(p.annualPrice))))}%</span>
              )}
            </button>
          </div>

          {plansLoading ? (
            <div className="pup-empty">
              <RefreshCw size={28} className="spin"/>
              <p>Loading available plansâ€¦</p>
            </div>
          ) : upgradePlans.length === 0 ? (
            <div className="pup-empty">
              <AlertCircle size={32}/>
              <p>No active plans available. Contact the platform administrator.</p>
            </div>
          ) : (
            <div className="pup-plans-grid">
              {upgradePlans.map(plan => {
                const isCurrent = plan.id === ctx?.currentPlanId
                const savings = annualSavingsPct(Number(plan.monthlyPrice), Number(plan.annualPrice))
                return (
                  <div
                    key={plan.id}
                    className={`pup-plan-card${plan.isPopular ? ' popular' : ''}${isCurrent ? ' current' : ''}`}
                  >
                    {/* Badges â€” popular top-left, current top-right (no overlap) */}
                    {plan.isPopular && (
                      <span className="pup-popular-badge"><Zap size={10}/> Most Popular</span>
                    )}
                    {isCurrent && (
                      <span className="pup-current-badge"><Check size={10}/> Current</span>
                    )}

                    <div className="pup-plan-name">{plan.name}</div>
                    <div className="pup-plan-price-row">
                      <span className="pup-plan-price">
                        {fmtPrice(activePrice(plan), plan.currency, billing)}
                      </span>
                      {billing === 'annual' && savings > 0 && (
                        <span className="pup-annual-save">â€“{savings}%</span>
                      )}
                    </div>
                    {billing === 'annual' && (
                      <div className="pup-billed-annual">
                        Billed {plan.currency} {Number(plan.annualPrice).toLocaleString()}/yr
                      </div>
                    )}
                    {plan.description && <p className="pup-plan-desc">{plan.description}</p>}

                    {/* Core limits */}
                    <ul className="pup-plan-limits">
                      <li><Users size={11}/> {fmtLimit(plan.maxUsers)} users</li>
                      <li><GitBranch size={11}/> {fmtLimit(plan.maxBranches)} branches</li>
                      <li><Package size={11}/> {fmtLimit(plan.maxProducts)} products</li>
                      <li><UserCheck size={11}/> {fmtLimit(plan.maxCustomers)} customers</li>
                      <li><Truck size={11}/> {fmtLimit(plan.maxVendors)} vendors</li>
                      <li><Receipt size={11}/> {fmtLimit(plan.maxInvoices)} invoices/mo</li>
                      <li><HardDrive size={11}/> {plan.documentStorageMb === -1 ? 'Unlimited storage' : plan.documentStorageMb === 0 ? 'No storage' : `${plan.documentStorageMb} MB storage`}</li>
                      <li><Puzzle size={11}/> {plan.freeExtensions === -1 ? 'Every extension free' : `${plan.freeExtensions} free extensions`}</li>
                      <li><BarChart2 size={11}/> {plan.reportLevel} reports</li>
                      <li><Headphones size={11}/> {plan.supportLevel} support</li>
                    </ul>

                    {/* Extra features from plan.features */}
                    {plan.features && plan.features.length > 0 && (
                      <ul className="pup-plan-features">
                        {plan.features.map((f, i) => (
                          <li key={i}><Check size={11}/> {f}</li>
                        ))}
                      </ul>
                    )}

                    <button
                      className="pup-select-btn"
                      disabled={isCurrent}
                      onClick={() => handleSelect(plan)}
                    >
                      {isCurrent ? 'Active Plan' : 'Select Plan'}
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Step 2 â€” Confirmation */}
      {confirming && selectedPlan && (
        <div className="pup-confirm-panel">
          <div className="pup-confirm-summary">
            <div className="pup-confirm-arrow">
              <div className="pup-confirm-plan from">
                <div className="pup-confirm-label">From</div>
                <div className="pup-confirm-plan-name">{currentPlanName}</div>
              </div>
              <div className="pup-confirm-chevron">â†’</div>
              <div className="pup-confirm-plan to">
                <div className="pup-confirm-label">To</div>
                <div className="pup-confirm-plan-name">{selectedPlan.name}</div>
                <div className="pup-confirm-price">
                  {fmtPrice(activePrice(selectedPlan), selectedPlan.currency, billing)}
                </div>
              </div>
            </div>

            <div className="pup-confirm-limits">
              <h3>New plan limits:</h3>
              <div className="pup-confirm-limits-grid">
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Users</span> <strong>{fmtLimit(selectedPlan.maxUsers)}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Branches</span> <strong>{fmtLimit(selectedPlan.maxBranches)}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Products</span> <strong>{fmtLimit(selectedPlan.maxProducts)}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Customers</span> <strong>{fmtLimit(selectedPlan.maxCustomers)}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Vendors</span> <strong>{fmtLimit(selectedPlan.maxVendors)}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Invoices/mo</span> <strong>{fmtLimit(selectedPlan.maxInvoices)}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Storage</span> <strong>{selectedPlan.documentStorageMb === -1 ? 'Unlimited' : selectedPlan.documentStorageMb === 0 ? 'None' : `${selectedPlan.documentStorageMb} MB`}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Extensions</span> <strong>{selectedPlan.freeExtensions === -1 ? 'All free' : `${selectedPlan.freeExtensions} free`}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Reports</span> <strong>{selectedPlan.reportLevel}</strong></div>
                <div className="pup-confirm-limit-item"><Check size={12}/> <span>Support</span> <strong>{selectedPlan.supportLevel}</strong></div>
              </div>
              {selectedPlan.features && selectedPlan.features.length > 0 && (
                <ul className="pup-confirm-features">
                  {selectedPlan.features.map((f, i) => <li key={i}><Check size={11}/> {f}</li>)}
                </ul>
              )}
            </div>
          </div>

          <div className="pup-confirm-notes">
            <label htmlFor="pup-notes">Notes (optional)</label>
            <textarea maxLength={2000}
              id="pup-notes"
              rows={3}
              placeholder="e.g. Upgraded due to business growth"
              value={notes}
              onChange={e => setNotes(e.target.value)}
            />
          </div>

          <div className="pup-confirm-footer">
            <button className="pup-btn-cancel" onClick={handleCancel} disabled={submitting}>
              Cancel
            </button>
            <button className="pup-btn-confirm" onClick={handleConfirm} disabled={submitting}>
              {submitting
                ? <><Loader2 size={14} className="spin"/> Upgradingâ€¦</>
                : <>Confirm Upgrade</>
              }
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
