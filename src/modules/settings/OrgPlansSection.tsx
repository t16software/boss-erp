/**
 * Business Control → Billing & Plan, for the Super Admin on the platform: every organisation with its plan,
 * and changing it (POST /api/tenants/:id/upgrade-plan — the plan's modules are switched on and the change
 * is recorded in Plan Upgrade Logs). The platform organisation itself has no plan.
 */
import { useEffect, useMemo, useState } from 'react'
import { Building2, Check, RotateCcw, Search, X } from 'lucide-react'
import type { Plan, Tenant } from '../../types'
import { api } from '../../services/api'

const price = (p: Plan | undefined) => !p ? '—' : Number(p.monthlyPrice) > 0 ? `${p.currency ?? 'INR'} ${Number(p.monthlyPrice).toLocaleString('en-IN')}/mo` : 'Free'

export default function OrgPlansSection({ tenants, plans, onTenantUpdated, onSuccess, onError }: {
  tenants: Tenant[]; plans: Plan[]; onTenantUpdated: (t: Tenant) => void
  onSuccess: (msg: string) => void; onError: (msg: string) => void
}) {
  const [search, setSearch] = useState('')
  const [choice, setChoice] = useState<Record<number, number>>({})
  const [saving, setSaving] = useState<number | null>(null)
  const orgs = useMemo(() => tenants.filter(t => t.id !== 1)
    .filter(t => { const s = search.trim().toLowerCase(); return !s || t.name.toLowerCase().includes(s) || t.code.toLowerCase().includes(s) })
    .sort((a, b) => a.name.localeCompare(b.name)), [tenants, search])
  const planOf = (id: number | null | undefined) => plans.find(p => p.id === id)
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of tenants) if (t.id !== 1) { const k = planOf(t.planId)?.name ?? 'No plan'; m.set(k, (m.get(k) ?? 0) + 1) }
    return [...m.entries()]
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenants, plans])

  const save = async (t: Tenant) => {
    const planId = choice[t.id]
    if (!planId || planId === t.planId) return
    setSaving(t.id)
    try {
      const r = await api.post<{ fromPlanName: string; toPlanName: string }>(`/tenants/${t.id}/upgrade-plan`, { planId, notes: 'Changed by the platform administrator' })
      onTenantUpdated({ ...t, planId })
      setChoice(c => { const n = { ...c }; delete n[t.id]; return n })
      onSuccess(`${t.name}: ${r.fromPlanName || 'no plan'} → ${r.toPlanName}`)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not change the plan') }
    finally { setSaving(null) }
  }

  return (
    <div className="orgplan">
      <div className="orgplan-head">
        <div>
          <h3>Organisation plans</h3>
          <p>This is the platform organisation — it has no plan of its own. Change any organisation's plan here; its plan's modules are switched on and the change is kept in Plan Upgrade Logs.</p>
        </div>
        <div className="orgplan-counts">{counts.map(([name, n]) => <span key={name}><b>{n}</b> {name}</span>)}</div>
      </div>
      <div className="coa-search-wrap orgplan-search">
        <Search size={14} className="coa-search-icon"/>
        <input className="coa-search" maxLength={60} placeholder="Search organisation…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead><tr><th>Organisation</th><th>Status</th><th>Current plan</th><th>Change to</th><th style={{ width: 110 }}/></tr></thead>
          <tbody>
            {orgs.length === 0 && <tr><td colSpan={5} className="coa-empty-row"><Building2 size={22} style={{ opacity: 0.3 }}/><br/>No organisations</td></tr>}
            {orgs.map(t => {
              const cur = planOf(t.planId), sel = choice[t.id] ?? t.planId ?? ''
              const changed = !!choice[t.id] && choice[t.id] !== t.planId
              return (
                <tr key={t.id}>
                  <td><b>{t.name}</b><div className="orgplan-sub">{t.code}</div></td>
                  <td><span className={`badge ${t.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{t.status}</span></td>
                  <td>{cur ? <><b>{cur.name}</b>{!cur.isPlatform && <span className="orgplan-private">private</span>}<div className="orgplan-sub">{price(cur)}</div></> : <span className="orgplan-none">No plan</span>}</td>
                  <td>
                    <select className="coa-input orgplan-select" value={sel} onChange={e => setChoice(c => ({ ...c, [t.id]: Number(e.target.value) }))} aria-label={`Plan for ${t.name}`}>
                      {!cur && <option value="">— choose a plan —</option>}
                      {plans.map(p => <option key={p.id} value={p.id}>{p.name} — {price(p)}{p.isPlatform ? '' : ' (private)'}</option>)}
                    </select>
                  </td>
                  <td>
                    {changed && <button type="button" className="coa-btn-primary orgplan-save" disabled={saving !== null} onClick={() => void save(t)}>
                      <Check size={13}/> {saving === t.id ? 'Saving…' : 'Change'}
                    </button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <OrgBills onSuccess={onSuccess} onError={onError}/>
    </div>
  )
}

type Bill = { id: number; tenantName: string; tenantCode: string; invoiceNo: string; period: string; dueDate: string; amount: number; status: 'Due' | 'Paid' | 'Cancelled'; paidAt: string | null; reference: string; planName: string; markedBy: string }

/** Every organisation's monthly bills: mark paid (with the payment reference), undo, cancel */
function OrgBills({ onSuccess, onError }: { onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [status, setStatus] = useState<'Due' | 'Paid' | 'Cancelled' | ''>('Due')
  const [bills, setBills] = useState<Bill[] | null>(null)
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    api.get<Bill[]>(`/billing/all${status ? `?status=${status}` : ''}`)
      .then(b => { if (alive) setBills(b) })
      .catch(e => { if (alive) { setBills([]); onError(e instanceof Error ? e.message : 'Could not load bills') } })
    return () => { alive = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, tick])
  const mark = async (b: Bill, next: Bill['status']) => {
    let reference = ''
    if (next === 'Paid') {
      const r = window.prompt(`Payment reference for ${b.invoiceNo} (₹${Number(b.amount).toLocaleString('en-IN')} from ${b.tenantName}) — UTR / UPI reference:`, '')
      if (r === null) return
      reference = r.trim()
    } else if (next === 'Cancelled' && !window.confirm(`Cancel bill ${b.invoiceNo} of ${b.tenantName}?`)) return
    setBusy(b.id)
    try {
      await api.put(`/billing/${b.id}`, { status: next, reference })
      onSuccess(`${b.invoiceNo}: ${next === 'Due' ? 'back to due' : next.toLowerCase()}`)
      setTick(t => t + 1)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not update the bill') }
    finally { setBusy(null) }
  }
  const total = (bills ?? []).reduce((t, b) => t + Number(b.amount), 0)
  return (
    <div className="orgbills">
      <div className="orgplan-head">
        <div>
          <h3>Bills</h3>
          <p>One bill a month for each organisation on a paid plan, due on the 10th (a week after it is made, if later). Organisations pay by bank transfer / UPI to your bank account (Finance &amp; Tax → Bank Accounts); mark a bill paid when the money arrives.</p>
        </div>
        <div className="orgbills-filter">
          {(['Due', 'Paid', 'Cancelled', ''] as const).map(s => (
            <button key={s || 'all'} type="button" className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>{s || 'All'}</button>
          ))}
        </div>
      </div>
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead><tr><th>Bill</th><th>Organisation</th><th>Period</th><th>Due</th><th style={{ textAlign: 'right' }}>Amount</th><th>Status</th><th style={{ width: 170 }}/></tr></thead>
          <tbody>
            {bills === null && <tr><td colSpan={7} className="coa-empty-row">Loading…</td></tr>}
            {bills?.length === 0 && <tr><td colSpan={7} className="coa-empty-row">No {status ? `${status.toLowerCase()} ` : ''}bills</td></tr>}
            {bills?.map(b => (
              <tr key={b.id}>
                <td><b className="mono">{b.invoiceNo}</b>{b.planName && <div className="orgplan-sub">{b.planName}</div>}</td>
                <td>{b.tenantName}<div className="orgplan-sub">{b.tenantCode}</div></td>
                <td>{b.period}</td>
                <td>{b.dueDate?.slice(0, 10)}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>₹{Number(b.amount).toLocaleString('en-IN')}</td>
                <td>
                  <span className={`badge ${b.status === 'Paid' ? 'badge-ok' : b.status === 'Cancelled' ? 'badge-err' : 'badge-warn'}`}>{b.status}</span>
                  {b.status === 'Paid' && <div className="orgplan-sub">{b.paidAt ? new Date(b.paidAt).toLocaleDateString('en-IN') : ''}{b.reference ? ` · ${b.reference}` : ''}</div>}
                </td>
                <td>
                  <div className="orgbills-actions">
                    {b.status === 'Due' && <button type="button" className="coa-btn-primary orgplan-save" disabled={busy !== null} onClick={() => void mark(b, 'Paid')}><Check size={13}/> Mark paid</button>}
                    {b.status === 'Due' && <button type="button" className="coa-btn-outline orgplan-save" disabled={busy !== null} onClick={() => void mark(b, 'Cancelled')} title="Cancel bill" aria-label="Cancel bill"><X size={13}/></button>}
                    {b.status !== 'Due' && <button type="button" className="coa-btn-outline orgplan-save" disabled={busy !== null} onClick={() => void mark(b, 'Due')}><RotateCcw size={13}/> Undo</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          {!!bills?.length && <tfoot><tr><td colSpan={4}><b>{bills.length} bill{bills.length > 1 ? 's' : ''}</b></td><td style={{ textAlign: 'right', fontWeight: 700 }}>₹{total.toLocaleString('en-IN')}</td><td colSpan={2}/></tr></tfoot>}
        </table>
      </div>
    </div>
  )
}
