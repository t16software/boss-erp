/** Assets → Overview: register value, depreciation this year, alerts */
import { useEffect, useState } from 'react'
import { Landmark, TrendingDown, Wrench, AlertTriangle, ShieldCheck } from 'lucide-react'
import { api } from '../../services/api'
import { errMsg, fmtDate, INR } from '../travel/travelUi'
import { Card, StatCard } from '../shared/dashboardParts'
import { fmtShort } from '../shared/dashboardFormat'

type Summary = {
  inUse: number; inMaintenance: number; disposed: number; cost: number; accumDep: number; bookValue: number; depThisYear: number
  depPending: number; lastMonthEnd: string; today: string
  byCategory: { name: string; count: number; cost: number; book: number }[]
  alerts: { id: number; assetCode: string; name: string; kind: string; until: string; overdue: boolean }[]
}
type Tab = 'overview' | 'register' | 'depreciation' | 'maintenance' | 'categories'

export default function Overview({ onOpenAsset, onGo, onError }: { onOpenAsset: (id: number) => void; onGo: (t: Tab) => void; onError: (m: string) => void }) {
  const [s, setS] = useState<Summary | null>(null)
  const [failed, setFailed] = useState('')
  // Load once: onError is a new function on every parent render, so it can't be a dependency
  useEffect(() => {
    api.get<Summary>('/assets/summary').then(setS).catch(e => { const m = errMsg(e, 'Could not load the overview'); setFailed(m); onError(m) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (failed) return (
    <div className="db-empty" style={{ padding: '48px 16px' }}><AlertTriangle size={28}/><strong>Overview unavailable</strong><span>{failed}</span></div>
  )
  if (!s) return <p className="trv-help">Loading…</p>
  if (s.inUse === 0 && s.disposed === 0) return (
    <div className="db-empty" style={{ padding: '48px 16px' }}>
      <Landmark size={32}/><strong>No assets yet</strong>
      <span>Add your machinery, computers, furniture and vehicles. Values, depreciation and alerts appear here once you do.</span>
      <button className="coa-btn-primary" style={{ marginTop: 12 }} onClick={() => onGo('register')}>Go to Asset Register</button>
    </div>
  )
  const maxCost = Math.max(1, ...s.byCategory.map(c => c.cost))

  return (
    <div className="db" style={{ maxWidth: 'none' }}>
      <div className="db-stats">
        <StatCard tone="indigo" icon={<Landmark size={16}/>} label="Assets in use" value={String(s.inUse)} sub={`${fmtShort(s.cost)} at cost${s.disposed ? ` · ${s.disposed} disposed` : ''}`}/>
        <StatCard tone="green" icon={<ShieldCheck size={16}/>} label="Net book value" value={fmtShort(s.bookValue)} sub={`${fmtShort(s.accumDep)} depreciated so far`}/>
        <StatCard tone="violet" icon={<TrendingDown size={16}/>} label="Depreciation this year" value={fmtShort(s.depThisYear)} sub="Charged since 1 April"/>
        <StatCard tone="amber" icon={<Wrench size={16}/>} label="In maintenance" value={String(s.inMaintenance)} sub={`${s.alerts.length} alert${s.alerts.length === 1 ? '' : 's'}`}/>
      </div>

      {s.depPending > 0 && (
        <div className="trv-help" style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '10px 14px', color: '#92400e', margin: '0 0 14px' }}>
          <AlertTriangle size={16}/> <span style={{ flex: 1 }}>{s.depPending} asset{s.depPending === 1 ? ' is' : 's are'} not depreciated up to {fmtDate(s.lastMonthEnd)}.</span>
          <button className="coa-btn-outline" onClick={() => onGo('depreciation')}>Run depreciation</button>
        </div>
      )}

      <div className="db-grid db-grid-2-1">
        <Card title="Alerts" subtitle="Warranty, AMC and insurance ending in 30 days; service due" action={<button className="db-link" onClick={() => onGo('register')}>Asset register</button>}>
          <div className="db-table-wrap">
            <table className="db-table">
              <thead><tr><th>Asset</th><th>Name</th><th>What</th><th>Date</th></tr></thead>
              <tbody>
                {s.alerts.length === 0 && <tr><td colSpan={4} className="db-table-empty">Nothing due — all clear</td></tr>}
                {s.alerts.map((a, i) => (
                  <tr key={`${a.id}-${a.kind}-${i}`} onClick={() => onOpenAsset(a.id)}>
                    <td className="mono">{a.assetCode}</td><td className="truncate">{a.name}</td><td>{a.kind}</td>
                    <td style={{ color: a.overdue ? '#dc2626' : undefined, fontWeight: a.overdue ? 600 : undefined }}>{fmtDate(a.until)}{a.overdue ? ' · overdue' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="By category" subtitle="Cost and book value of assets in use">
          {s.byCategory.length === 0 ? (
            <div className="db-empty"><Landmark size={28}/><strong>No assets yet</strong><span>Add them in the Asset Register.</span></div>
          ) : (
            <ul className="mfg-load">
              {s.byCategory.map(c => (
                <li key={c.name}>
                  <div className="mfg-load-top"><span><b>{c.name}</b> <small>{c.count}</small></span><span>{INR(c.book)}</span></div>
                  <span className="db-meter"><span style={{ width: `${(c.cost / maxCost) * 100}%`, background: 'var(--bp)' }}/></span>
                  <small>Cost {INR(c.cost)} · {c.cost ? Math.round((1 - c.book / c.cost) * 100) : 0}% depreciated</small>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
