/**
 * Tenant Management → Controls: one organisation's access, plan, security and removal.
 */
import { useEffect, useState } from 'react'
import { Power, CreditCard, ShieldCheck, KeyRound, UserX, UserCheck, Trash2, X, Users, Clock, Globe, Copy, Check, Eraser } from 'lucide-react'
import type { Plan, Tenant } from '../../types'
import { api } from '../../services/api'
import type { TenantSummary } from './TenantUsersPanel'
import TenantDataWipe from './TenantDataWipe'

type Props = {
  tenant: Tenant
  summary: TenantSummary | null
  baseDomain: string | null
  onSummaryChange: () => void
  onToggleStatus: () => void
  onPlanChange: (planId: number) => void
  onDelete: () => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

type Confirm = { title: string; text: string; action: string; danger?: boolean; run: () => Promise<void> | void }
const errText = (e: unknown, fb: string) => e instanceof Error ? e.message : fb
const fmtWhen = (d?: string | null) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never'

export default function TenantControlsPanel({ tenant, summary, baseDomain, onSummaryChange, onToggleStatus, onPlanChange, onDelete, onSuccess, onError }: Props) {
  const isPlatform = tenant.id === 1
  const active = tenant.status === 'Active'
  const [plans, setPlans]   = useState<Plan[]>([])
  const [planId, setPlanId] = useState<number | ''>(tenant.planId ?? '')
  const [planNote, setPlanNote] = useState('')
  const [busy, setBusy]     = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [delOpen, setDelOpen] = useState(false)
  const [delText, setDelText] = useState('')
  const [copied, setCopied]   = useState(false)
  const [wipeOpen, setWipeOpen] = useState(false)

  useEffect(() => { api.get<Plan[]>('/plans').then(p => setPlans(Array.isArray(p) ? p : [])).catch(() => setPlans([])) }, [])
  useEffect(() => { setPlanId(tenant.planId ?? '') }, [tenant.planId])

  const currentPlan = plans.find(p => p.id === tenant.planId)
  const signInUrl = tenant.subdomain ? `${window.location.protocol}//${tenant.subdomain}.${baseDomain ?? 'localhost'}${window.location.port ? `:${window.location.port}` : ''}` : null

  const run = async (c: Confirm) => {
    setBusy(true)
    try { await c.run(); setConfirm(null) } finally { setBusy(false) }
  }
  const usersAction = (action: string, done: (n: number) => string) => async () => {
    try {
      const r = await api.post<{ affected: number }>(`/tenants/${tenant.id}/users-action`, { action })
      onSuccess(done(r.affected)); onSummaryChange()
    } catch (e) { onError(errText(e, 'Could not apply the change')) }
  }
  const changePlan = async () => {
    if (!planId || planId === tenant.planId) return
    try {
      await api.post(`/tenants/${tenant.id}/upgrade-plan`, { planId, notes: planNote })
      onPlanChange(planId)
      setPlanNote('')
      onSuccess(`${tenant.name} moved to ${plans.find(p => p.id === planId)?.name ?? 'the new plan'}`)
      onSummaryChange()
    } catch (e) { onError(errText(e, 'Could not change the plan')) }
  }

  const limitTxt = (n?: number | null) => n == null ? '—' : n === -1 ? 'Unlimited' : String(n)

  return (
    <div className="cfg-tab-panel tcx">
      <div className="cfg-panel-header">
        <h3 className="cfg-panel-title">Controls</h3>
        <p className="cfg-panel-desc">Access, plan, security and removal for <strong>{tenant.name}</strong>.</p>
      </div>

      {/* At a glance */}
      <div className="tma-stats">
        <div className="tma-stat">
          <span className={`tcx-dot ${active ? 'ok' : 'off'}`}>{tenant.status}</span>
          <span className="tma-stat-lbl">Organisation</span>
        </div>
        <div className="tma-stat">
          <span className="tma-stat-num"><Users size={15}/> {summary ? summary.active : '…'}<small>/{summary?.total ?? '…'}</small></span>
          <span className="tma-stat-lbl">Active users{summary?.maxUsers != null && summary.maxUsers !== -1 ? ` · limit ${summary.maxUsers}` : ''}</span>
        </div>
        <div className="tma-stat">
          <span className="tcx-text"><CreditCard size={14}/> {summary?.planName ?? currentPlan?.name ?? 'No plan'}</span>
          <span className="tma-stat-lbl">Plan</span>
        </div>
        <div className="tma-stat">
          <span className="tcx-text"><Clock size={14}/> {summary ? fmtWhen(summary.lastLogin) : '…'}</span>
          <span className="tma-stat-lbl">Last sign-in</span>
        </div>
      </div>

      {/* Access */}
      <section className="tcx-card">
        <div className="tcx-card-icon"><Power size={16}/></div>
        <div className="tcx-card-body">
          <h4>Organisation access</h4>
          <p>{active
            ? 'Suspending blocks every user of this organisation from signing in, from any address. Their data is kept.'
            : 'This organisation is suspended — nobody in it can sign in. Reactivate to restore access.'}</p>
          {signInUrl && (
            <div className="tcx-url">
              <Globe size={13}/> <a href={signInUrl} target="_blank" rel="noreferrer">{signInUrl.replace(/^https?:\/\//, '')}</a>
              <button type="button" title="Copy sign-in address" onClick={() => navigator.clipboard?.writeText(signInUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})}>
                {copied ? <Check size={12}/> : <Copy size={12}/>}
              </button>
            </div>
          )}
        </div>
        <button className={`tc-toggle-btn ${active ? 'tc-toggle-btn--suspend' : 'tc-toggle-btn--activate'}`} disabled={isPlatform}
          title={isPlatform ? 'The platform organisation is always active' : undefined}
          onClick={() => active
            ? setConfirm({ title: 'Suspend organisation', text: `Everyone in ${tenant.name} will be signed out within a minute and blocked from signing in until you reactivate it.`, action: 'Suspend', danger: true, run: onToggleStatus })
            : onToggleStatus()}>
          <Power size={14}/> {active ? 'Suspend' : 'Reactivate'}
        </button>
      </section>

      {/* Plan */}
      <section className="tcx-card">
        <div className="tcx-card-icon"><CreditCard size={16}/></div>
        <div className="tcx-card-body">
          <h4>Subscription plan</h4>
          <p>Changing the plan sets its limits{currentPlan ? <> (now: {limitTxt(currentPlan.maxUsers)} users, {limitTxt(currentPlan.maxBranches)} branches)</> : null} and turns on the modules it includes. The change is logged in Upgrade Logs.</p>
          <div className="tcx-inline">
            <select className="coa-input" value={planId} onChange={e => setPlanId(e.target.value ? Number(e.target.value) : '')} aria-label="Plan">
              <option value="">Choose a plan…</option>
              {plans.filter(p => p.status === 'Active' || p.id === tenant.planId).map(p => (
                <option key={p.id} value={p.id}>{p.name}{p.isPlatform ? '' : ' (private)'}{p.id === tenant.planId ? ' (current)' : ''} — {limitTxt(p.maxUsers)} users</option>
              ))}
            </select>
            <input className="coa-input" placeholder="Note for the log (optional)" value={planNote} onChange={e => setPlanNote(e.target.value)} maxLength={200}/>
          </div>
        </div>
        <button className="coa-btn-primary" disabled={!planId || planId === tenant.planId}
          onClick={() => setConfirm({ title: 'Change plan', text: `Move ${tenant.name} to ${plans.find(p => p.id === planId)?.name}?`, action: 'Change plan', run: changePlan })}>
          Apply
        </button>
      </section>

      {/* Security */}
      <section className="tcx-card tcx-card--stack">
        <div className="tcx-card-icon"><ShieldCheck size={16}/></div>
        <div className="tcx-card-body">
          <h4>User security</h4>
          <p>Applies to every user of this organisation{tenant.id === 1 ? ' except you' : ''}.{summary && summary.pendingPassword > 0 ? ` ${summary.pendingPassword} user${summary.pendingPassword > 1 ? 's' : ''} must already set a new password.` : ''}</p>
          <div className="tcx-actions">
            <button className="coa-btn-outline" onClick={() => setConfirm({ title: 'Require new passwords', text: `Every user in ${tenant.name} must choose a new password the next time they sign in.`, action: 'Require', run: usersAction('force-password-change', n => `${n} user${n === 1 ? '' : 's'} must set a new password`) })}>
              <KeyRound size={13}/> Require new password for all
            </button>
            <button className="coa-btn-outline" onClick={() => setConfirm({ title: 'Turn sign-in off for all users', text: `No user of ${tenant.name} will be able to sign in until turned back on (individually or all at once). The organisation stays active.`, action: 'Turn off', danger: true, run: usersAction('deactivate-all', n => `Sign-in turned off for ${n} user${n === 1 ? '' : 's'}`) })}>
              <UserX size={13}/> Turn sign-in off for all
            </button>
            <button className="coa-btn-outline" onClick={() => setConfirm({ title: 'Turn sign-in on for all users', text: `Every user of ${tenant.name} will be able to sign in again.`, action: 'Turn on', run: usersAction('activate-all', n => `Sign-in turned on for ${n} user${n === 1 ? '' : 's'}`) })}>
              <UserCheck size={13}/> Turn sign-in on for all
            </button>
          </div>
        </div>
      </section>

      {/* Danger zone */}
      {!isPlatform && (
        <section className="tcx-card tcx-card--danger">
          <div className="tcx-card-icon"><Eraser size={16}/></div>
          <div className="tcx-card-body">
            <h4>Delete all business data <span className="dw-tag">Testing</span></h4>
            <p>Permanently deletes everything {tenant.name} has entered — customers, vendors, products, stock, sales, purchases, POS, accounts entries, HR, letters, documents and more. The business profile, settings and users stay. Needs the organisation code, the platform’s delete key (DATA_WIPE_KEY on the server) and a code emailed to the business.</p>
          </div>
          <button className="coa-btn-primary tu-danger-btn" onClick={() => setWipeOpen(true)}>Delete data…</button>
        </section>
      )}
      {wipeOpen && <TenantDataWipe tenant={tenant} onClose={() => setWipeOpen(false)} onDone={r => onSuccess(`${r.total} records deleted from ${tenant.name}`)}/>}
      {!isPlatform && (
        <section className="tcx-card tcx-card--danger">
          <div className="tcx-card-icon"><Trash2 size={16}/></div>
          <div className="tcx-card-body">
            <h4>Delete organisation</h4>
            <p>Removes {tenant.name} and every user's sign-in. Its database is kept on the server so the data can be recovered by support. Suspend instead if you may need it back.</p>
          </div>
          <button className="coa-btn-primary tu-danger-btn" onClick={() => { setDelText(''); setDelOpen(true) }}>Delete…</button>
        </section>
      )}

      {/* Confirm */}
      {confirm && (
        <div className="coa-modal-backdrop">
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title">{confirm.title}</span>
              <button className="coa-modal-close" onClick={() => setConfirm(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body"><p style={{ margin: 0, lineHeight: 1.6 }}>{confirm.text}</p></div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button>
              <button className={`coa-btn-primary${confirm.danger ? ' tu-danger-btn' : ''}`} onClick={() => run(confirm)} disabled={busy}>{busy ? 'Working…' : confirm.action}</button>
            </div>
          </div>
        </div>
      )}

      {/* Delete — type the code to confirm */}
      {delOpen && (
        <div className="coa-modal-backdrop">
          <div className="coa-modal" style={{ width: 'min(440px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title">Delete {tenant.name}</span>
              <button className="coa-modal-close" onClick={() => setDelOpen(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body tu-form">
              <p style={{ margin: 0, lineHeight: 1.6 }}>All {summary?.total ?? ''} users lose access immediately. Type the organisation code <b>{tenant.code}</b> to confirm.</p>
              <input maxLength={40} className="coa-input" value={delText} onChange={e => setDelText(e.target.value)} placeholder={tenant.code} autoFocus/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setDelOpen(false)}>Cancel</button>
              <button className="coa-btn-primary tu-danger-btn" disabled={delText.trim() !== tenant.code} onClick={() => { setDelOpen(false); onDelete() }}>Delete organisation</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
