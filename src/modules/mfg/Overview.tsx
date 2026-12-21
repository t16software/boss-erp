/** Manufacturing → Overview: the main Dashboard's look (shared/dashboardParts) */
import { useEffect, useState } from 'react'
import { Factory, PackageCheck, ClipboardList, CalendarClock, Hammer, ShoppingCart, CheckCircle2 } from 'lucide-react'
import { api } from '../../services/api'
import { Badge, errMsg, fmtDate } from '../travel/travelUi'
import { Card, StatCard } from '../shared/dashboardParts'
import { fmtShort } from '../shared/dashboardFormat'
import type { MfgTab } from '../../contexts/ShellContext'
import { qtyFmt, type WoStatus } from './mfgTypes'
import { useLatest } from '../../services/useLatest'

type Summary = {
  planned: number; released: number; inProgress: number; wipValue: number; late: number
  doneMonth: number; outputValue: number; outputQty: number; rejectedQty: number; toMake: number; toBuy: number
  recent: { id: number; woNo: string; status: WoStatus; qtyPlanned: string; qtyProduced: string; plannedEnd: string | null; completedAt: string | null; priority: string; productName: string; unit: string }[]
  load: { code: string; name: string; hoursPerDay: number; openHours: number }[]
}

export default function Overview({ onOpenOrder, onGo, onError }: { onOpenOrder: (id: number) => void; onGo: (t: MfgTab) => void; onError: (m: string) => void }) {
  const [s, setS] = useState<Summary | null>(null)
  // A failed load must not loop: onError changes on every render, so it is read through a ref
  const onErrorRef = useLatest(onError)
  useEffect(() => { api.get<Summary>('/mfg/summary').then(setS).catch(e => onErrorRef.current(errMsg(e, 'Could not load the overview'))) }, [onErrorRef])
  if (!s) return <p className="trv-help">Loading…</p>
  const maxDays = Math.max(1, ...s.load.map(l => l.openHours / (l.hoursPerDay || 8)))
  const monthName = new Date().toLocaleDateString('en-IN', { month: 'long' })

  return (
    <div className="db" style={{ maxWidth: 'none' }}>
      <div className="db-stats">
        <StatCard tone="indigo" icon={<Hammer size={16}/>} label="In production" value={String(s.inProgress)}
          sub={`${fmtShort(s.wipValue)} work in progress${s.late ? ` · ${s.late} late` : ''}`}/>
        <StatCard tone="amber" icon={<ClipboardList size={16}/>} label="Planned & released" value={String(s.planned + s.released)}
          sub={`${s.released} released · ${s.planned} planned`}/>
        <StatCard tone="green" icon={<PackageCheck size={16}/>} label={`Output · ${monthName}`} value={fmtShort(s.outputValue)}
          sub={`${s.doneMonth} order${s.doneMonth === 1 ? '' : 's'} · ${qtyFmt(s.outputQty)} made${s.rejectedQty ? ` · ${qtyFmt(s.rejectedQty)} rejected` : ''}`}/>
        <StatCard tone="violet" icon={<CalendarClock size={16}/>} label="Plan suggests" value={String(s.toMake + s.toBuy)}
          sub={`${s.toMake} to make · ${s.toBuy} to buy`}/>
      </div>

      <div className="db-grid db-grid-2-1">
        <Card title="Recent work orders" subtitle="Latest first" action={<button className="db-link" onClick={() => onGo('orders')}>All orders</button>}>
          <div className="db-table-wrap">
            <table className="db-table">
              <thead><tr><th>Order</th><th>Product</th><th className="num">Qty</th><th>Due</th><th>Status</th></tr></thead>
              <tbody>
                {s.recent.length === 0 && <tr><td colSpan={5} className="db-table-empty">No work orders yet</td></tr>}
                {s.recent.map(w => (
                  <tr key={w.id} onClick={() => onOpenOrder(w.id)}>
                    <td className="mono">{w.woNo}</td>
                    <td className="truncate">{w.productName}</td>
                    <td className="num">{w.status === 'Completed' ? qtyFmt(w.qtyProduced) : qtyFmt(w.qtyPlanned)} {w.unit}</td>
                    <td>{w.status === 'Completed' ? fmtDate(w.completedAt) : fmtDate(w.plannedEnd)}</td>
                    <td><Badge s={w.status}/></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Work centre load" subtitle="Open job-card hours, in working days">
          {s.load.length === 0 ? (
            <div className="db-empty"><Factory size={28}/><strong>No work centres</strong><span>Add machines and benches in Work Centres.</span></div>
          ) : (
            <ul className="mfg-load">
              {s.load.map(l => {
                const days = l.openHours / (l.hoursPerDay || 8)
                return (
                  <li key={l.code}>
                    <div className="mfg-load-top"><span><b>{l.name}</b> <small>{l.code}</small></span><span>{days ? `${days.toFixed(1)} days` : 'Free'}</span></div>
                    <span className="db-meter"><span style={{ width: `${(days / maxDays) * 100}%`, background: days > 5 ? '#f59e0b' : 'var(--bp)' }}/></span>
                    <small>{l.openHours.toFixed(1)} h open · {l.hoursPerDay} h a day</small>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>

      {(s.toMake + s.toBuy) > 0 ? (
        <Card title="Materials & production needed" subtitle="From accepted customer orders, open work orders and reorder levels">
          <div className="mfg-callout">
            <span><Hammer size={15}/> <b>{s.toMake}</b> product{s.toMake === 1 ? '' : 's'} to make</span>
            <span><ShoppingCart size={15}/> <b>{s.toBuy}</b> material{s.toBuy === 1 ? '' : 's'} to buy</span>
            <button className="coa-btn-primary" onClick={() => onGo('planning')}><CalendarClock size={14}/> Open the plan</button>
          </div>
        </Card>
      ) : (
        <Card title="Materials & production needed"><div className="db-empty good compact"><CheckCircle2 size={18}/><span>Everything needed is in stock or already on order.</span></div></Card>
      )}
    </div>
  )
}
