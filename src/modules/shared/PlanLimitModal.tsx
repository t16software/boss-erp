import { X, TrendingUp, Check, ArrowRight, Mail } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { Plan } from '../../types'
import { UPGRADE_SESSION_KEY } from '../plans/PlanUpgradePage'
import type { UpgradeContext } from '../plans/PlanUpgradePage'

type Props = {
  message: string
  plans: Plan[]
  currentRole: string
  tenantId: number
  tenants: { id: number; name: string }[]
  currentPlanId?: number | null
  onClose: () => void
}

function fmtLimit(v: number): string {
  return v === -1 ? 'Unlimited' : String(v)
}

function fmtPrice(p: number, currency: string): string {
  return `${currency} ${p.toLocaleString()}/mo`
}

export function PlanLimitModal({
  message, plans, currentRole, tenantId, tenants, currentPlanId, onClose,
}: Props) {
  const navigate = useNavigate()
  const isSuperAdmin = currentRole === 'Super Admin'

  // Show only Active, non-platform plans, sorted by monthly price
  const upgradePlans = plans
    .filter(p => p.status === 'Active' && !p.isPlatform)
    .sort((a, b) => Number(a.monthlyPrice) - Number(b.monthlyPrice))

  const handleUpgrade = () => {
    const tenant = tenants.find(t => t.id === tenantId)
    const currentPlan = plans.find(p => p.id === (currentPlanId ?? -1))
    const ctx: UpgradeContext = {
      tenantId,
      tenantName:      tenant?.name ?? `Tenant #${tenantId}`,
      currentPlanId:   currentPlanId ?? null,
      currentPlanName: currentPlan?.name ?? '',
    }
    try { sessionStorage.setItem(UPGRADE_SESSION_KEY, JSON.stringify(ctx)) } catch { /* ignore */ }
    onClose()
    navigate('/plan-upgrade')
  }

  return (
    <div className="plm-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="plm-box" role="dialog" aria-modal="true" aria-labelledby="plm-title">
        {/* Header */}
        <div className="plm-header">
          <div className="plm-header-left">
            <TrendingUp size={20} className="plm-header-icon" />
            <h2 id="plm-title">Plan Limit Reached</h2>
          </div>
          <button className="plm-close" onClick={onClose} aria-label="Close"><X size={16}/></button>
        </div>

        {/* Body */}
        <div className="plm-body">
          <p className="plm-message">{message}</p>

          {isSuperAdmin ? (
            <>
              <p className="plm-sub">Select a plan below to upgrade this tenant:</p>
              <div className="plm-plans">
                {upgradePlans.map(plan => (
                  <div key={plan.id} className={`plm-plan-card ${plan.isPopular ? 'popular' : ''}`}>
                    {plan.isPopular && <span className="plm-popular-badge">Most Popular</span>}
                    <div className="plm-plan-name">{plan.name}</div>
                    <div className="plm-plan-price">{fmtPrice(Number(plan.monthlyPrice), plan.currency)}</div>
                    <ul className="plm-plan-limits">
                      <li><Check size={11}/> {fmtLimit(plan.maxUsers)} users</li>
                      <li><Check size={11}/> {fmtLimit(plan.maxBranches)} branches</li>
                      <li><Check size={11}/> {fmtLimit(plan.maxProducts)} products</li>
                      <li><Check size={11}/> {fmtLimit(plan.maxInvoices)} invoices</li>
                    </ul>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <p className="plm-sub">Available plans — click Upgrade to select a new plan:</p>
              <div className="plm-plans">
                {upgradePlans.map(plan => (
                  <div key={plan.id} className={`plm-plan-card ${plan.isPopular ? 'popular' : ''}`}>
                    {plan.isPopular && <span className="plm-popular-badge">Most Popular</span>}
                    <div className="plm-plan-name">{plan.name}</div>
                    <div className="plm-plan-price">{fmtPrice(Number(plan.monthlyPrice), plan.currency)}</div>
                    <ul className="plm-plan-limits">
                      <li><Check size={11}/> {fmtLimit(plan.maxUsers)} users</li>
                      <li><Check size={11}/> {fmtLimit(plan.maxBranches)} branches</li>
                      <li><Check size={11}/> {fmtLimit(plan.maxProducts)} products</li>
                      <li><Check size={11}/> {fmtLimit(plan.maxInvoices)} invoices</li>
                    </ul>
                  </div>
                ))}
              </div>
              <div className="plm-contact-bar">
                <Mail size={15}/>
                <span>Need help? Contact your administrator or email <strong>support@freerp.io</strong></span>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="plm-footer">
          <button className="plm-btn-cancel" onClick={onClose}>Cancel</button>
          <button className="plm-btn-go" onClick={handleUpgrade}>
            Upgrade Plan <ArrowRight size={14}/>
          </button>
        </div>
      </div>
    </div>
  )
}
