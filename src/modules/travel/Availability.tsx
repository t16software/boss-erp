/** Tours & Travel → Availability: a timeline of each vehicle's cab bookings, Fleet trips and bus departures */
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from '../../services/api'
import { Segmented, errMsg, fmtDateTime } from './travelUi'

type Vehicle = { id: number; regNo: string; name: string; type: string; seats: number; status: string }
type Block = { kind: 'booking' | 'trip' | 'bus'; id: number; ref: string; vehicleId: number; status: string; label: string; driver: string; from: string; to: string }

const DAY = 86_400_000
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const KIND_LABEL = { booking: 'Cab booking', trip: 'Fleet trip', bus: 'Bus departure' }

type Props = { fleetOn: boolean; onError: (m: string) => void }

export default function Availability({ fleetOn, onError }: Props) {
  const [span, setSpan] = useState<'1' | '3' | '7'>('3')
  const [start, setStart] = useState(() => startOfDay(new Date()))
  const [data, setData] = useState<{ vehicles: Vehicle[]; blocks: Block[] } | null>(null)
  const [type, setType] = useState('All')
  const days = Number(span)
  const end = useMemo(() => new Date(start.getTime() + days * DAY), [start, days])

  useEffect(() => {
    if (!fleetOn) return
    setData(null)
    api.get<{ vehicles: Vehicle[]; blocks: Block[] }>(`/travel/availability?from=${start.toISOString()}&to=${end.toISOString()}`)
      .then(setData).catch(e => onError(errMsg(e, 'Could not load availability')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, end, fleetOn])

  if (!fleetOn) return <p className="trv-help" style={{ padding: '1rem' }}>Install <b>Fleet & Vehicle Tracking</b> to see which vehicles are free — bookings are assigned to your fleet.</p>

  const total = end.getTime() - start.getTime()
  const pos = (t: string | Date) => Math.max(0, Math.min(100, ((new Date(t).getTime() - start.getTime()) / total) * 100))
  const stepH = days === 1 ? 2 : days === 3 ? 6 : 12
  const ticks = Array.from({ length: Math.round((days * 24) / stepH) }, (_, i) => new Date(start.getTime() + i * stepH * 3_600_000))
  const now = Date.now(), showNow = now > start.getTime() && now < end.getTime()
  const types = [...new Set((data?.vehicles ?? []).map(v => v.type))]
  const vehicles = (data?.vehicles ?? []).filter(v => type === 'All' || v.type === type)
  const blocksOf = (id: number) => (data?.blocks ?? []).filter(b => b.vehicleId === id).sort((a, b) => a.from.localeCompare(b.from))
  // Overlapping blocks on the same vehicle are a double booking
  const clashIds = new Set<string>()
  let clashPairs = 0
  for (const v of vehicles) {
    const l = blocksOf(v.id)
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      if (l[j].from < l[i].to && l[j].status !== 'Completed' && l[i].status !== 'Completed') { clashPairs++; clashIds.add(`${l[i].kind}${l[i].id}`); clashIds.add(`${l[j].kind}${l[j].id}`) }
    }
  }
  const free = vehicles.filter(v => !blocksOf(v.id).some(b => new Date(b.from).getTime() <= now && new Date(b.to).getTime() >= now)).length
  const tickLabel = (d: Date) => d.getHours() === 0
    ? d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })
    : d.toLocaleTimeString('en-IN', { hour: 'numeric' })

  return (<>
    <div className="coa-toolbar">
      <button className="coa-btn-outline" style={{ flexShrink: 0, padding: '0.35rem 0.5rem' }} title="Earlier" onClick={() => setStart(new Date(start.getTime() - days * DAY))}><ChevronLeft size={14}/></button>
      <input type="date" className="coa-filter-select" value={`${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`}
        onChange={e => e.target.value && setStart(startOfDay(new Date(`${e.target.value}T00:00:00`)))}/>
      <button className="coa-btn-outline" style={{ flexShrink: 0, padding: '0.35rem 0.5rem' }} title="Later" onClick={() => setStart(new Date(start.getTime() + days * DAY))}><ChevronRight size={14}/></button>
      <button className="coa-btn-outline" style={{ flexShrink: 0 }} onClick={() => setStart(startOfDay(new Date()))}>Today</button>
      <Segmented value={span} onChange={setSpan} options={[{ key: '1', label: '1 day' }, { key: '3', label: '3 days' }, { key: '7', label: 'Week' }]}/>
      <select className="coa-filter-select" value={type} onChange={e => setType(e.target.value)}><option value="All">All Vehicle Types</option>{types.map(t => <option key={t}>{t}</option>)}</select>
      <span style={{ flex: 1 }}/>
      {data && <span style={{ fontSize: '0.78rem', color: '#64748b' }}>{showNow ? <><b style={{ color: '#047857' }}>{free}</b> of {vehicles.length} free now</> : `${vehicles.length} vehicles`}{clashPairs > 0 && <b style={{ color: '#b91c1c' }}> · {clashPairs} clash{clashPairs > 1 ? 'es' : ''}</b>}</span>}
    </div>
    <div className="av-legend">
      <span><i style={{ background: '#2563eb' }}/>Cab booking</span><span><i style={{ background: '#0891b2' }}/>Fleet trip</span><span><i style={{ background: '#7c3aed' }}/>Bus departure</span>
      <span><i style={{ background: '#fff', outline: '2px solid #dc2626' }}/>Double-booked</span><span><i style={{ background: '#dc2626', width: 2 }}/>Now</span>
    </div>
    <div className="av-wrap">
      <div className="av-grid">
        <div className="av-row head"><div className="av-name"><b>Vehicle</b></div><div className="av-lane">{ticks.map((t, i) => <span key={i} className="av-tick" style={{ left: `${pos(t)}%` }}>{tickLabel(t)}</span>)}</div></div>
        {!data && <div className="av-row"><div className="av-name">Loading…</div><div/></div>}
        {data && vehicles.length === 0 && <div className="av-row"><div className="av-name">No vehicles</div><div/></div>}
        {vehicles.map(v => (
          <div key={v.id} className="av-row">
            <div className="av-name"><b className="coa-code">{v.regNo}</b><small>{v.name || v.type} · {v.seats} seats{v.status === 'Maintenance' ? ' · maintenance' : ''}</small></div>
            <div className="av-lane" style={v.status === 'Maintenance' ? { background: 'repeating-linear-gradient(45deg,#fff,#fff 6px,#fef3c7 6px,#fef3c7 12px)' } : undefined}>
              {ticks.map((t, i) => <span key={i} className="av-tick" style={{ left: `${pos(t)}%` }}/>)}
              {showNow && <span className="av-now" style={{ left: `${pos(new Date())}%` }}/>}
              {blocksOf(v.id).map(b => {
                const l = pos(b.from), w = Math.max(0.8, pos(b.to) - l)
                return (
                  <span key={`${b.kind}${b.id}`} className={`av-block ${b.kind}${b.status === 'Completed' || b.status === 'Departed' ? ' done' : ''}${clashIds.has(`${b.kind}${b.id}`) ? ' clash' : ''}`}
                    style={{ left: `${l}%`, width: `${w}%` }}
                    title={`${KIND_LABEL[b.kind]} ${b.ref} · ${b.status}\n${b.label}${b.driver ? `\nDriver: ${b.driver}` : ''}\n${fmtDateTime(b.from)} – ${fmtDateTime(b.to)}`}>
                    <b>{b.ref}</b> {b.label}
                  </span>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
    <p className="trv-help">A booking holds its cab until the return time, else for its estimated hours (at least 4). Assigning a busy cab or driver asks before going ahead.</p>
  </>)
}
