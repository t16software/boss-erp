/** Fleet → Reports: utilisation & profit per vehicle, driver performance and payout, and GPS trip playback */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Pause, RotateCcw, Download } from 'lucide-react'
import { api } from '../../services/api'
import { csvCell } from '../../services/csv'
import { INR, Pagination, Segmented, errMsg, fmtDateTime } from '../travel/travelUi'
import FleetMap from './FleetMap'
import { fromMax, clampFrom, clampTo, localToday } from '../../services/dates'
import { usePageSize } from '../shared/tableUtils'

type VRow = { id: number; regNo: string; name: string; type: string; trips: number; km: number; hours: number; revenue: number; cost: number; profit: number; costPerKm: number | null; revenuePerKm: number | null }
type DRow = { id: number; name: string; trips: number; km: number; hours: number; revenue: number; payout: number; overspeed: number }
type Point = { lat: number; lng: number; speed: number | null; recordedAt: string }
type TripLite = { id: number; tripNo: string; status: string; vehicleReg?: string; driverName?: string; pickup: string; dropoff: string; startedAt: string | null; endedAt: string | null }

const today = () => new Date().toISOString().slice(0, 10)
const monthStart = () => `${today().slice(0, 8)}01`
const SPEEDS = [1, 4, 16]

function csv(name: string, head: string[], rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => csvCell(v)
  const blob = new Blob([[head, ...rows].map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
}

type Props = { trips: TripLite[]; onError: (m: string) => void }

export default function FleetReports({ trips, onError }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [view, setView] = useState<'vehicles' | 'drivers' | 'playback'>('vehicles')
  const [from, setFrom] = useState(monthStart)
  const [to, setTo] = useState(today)
  const [data, setData] = useState<{ vehicles: VRow[]; drivers: DRow[] } | null>(null)
  const [page, setPage] = useState(1)

  useEffect(() => {
    setData(null)
    api.get<{ vehicles: VRow[]; drivers: DRow[] }>(`/fleet/reports?from=${from}&to=${to}`).then(setData).catch(e => onError(errMsg(e, 'Could not load the report')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to])
  useEffect(() => { setPage(1) }, [view])

  const vRows = data?.vehicles ?? [], dRows = data?.drivers ?? []
  const sum = (l: { [k: string]: unknown }[], k: string) => l.reduce((s, r) => s + (Number(r[k]) || 0), 0)
  const tot = { trips: sum(vRows, 'trips'), km: sum(vRows, 'km'), revenue: sum(vRows, 'revenue'), cost: sum(vRows, 'cost') }
  const list = view === 'vehicles' ? vRows : dRows
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const r1 = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 })

  const exportCsv = () => view === 'vehicles'
    ? csv(`fleet-vehicles-${from}-${to}.csv`, ['Vehicle', 'Name', 'Trips', 'Km', 'Hours', 'Revenue', 'Cost', 'Profit', 'Cost/km', 'Revenue/km'],
        vRows.map(v => [v.regNo, v.name, v.trips, v.km, v.hours, v.revenue, v.cost, v.profit, v.costPerKm, v.revenuePerKm]))
    : csv(`fleet-drivers-${from}-${to}.csv`, ['Driver', 'Trips', 'Km', 'Hours', 'Revenue', 'Payout', 'Over-speed alerts'],
        dRows.map(d => [d.name, d.trips, d.km, d.hours, d.revenue, d.payout, d.overspeed]))

  return (<>
    <Segmented value={view} onChange={setView} options={[{ key: 'vehicles', label: 'Vehicle Utilisation' }, { key: 'drivers', label: 'Driver Performance' }, { key: 'playback', label: 'Trip Playback' }]}/>
    {view !== 'playback' ? (<>
      <div className="coa-toolbar">
        <input max={fromMax(to)} type="date" className="coa-filter-select" value={from} onChange={e => clampFrom(e.target.value, to) && setFrom(clampFrom(e.target.value, to))} title="From"/>
        <input min={from || undefined} max={localToday()} type="date" className="coa-filter-select" value={to} onChange={e => clampTo(e.target.value, from) && setTo(clampTo(e.target.value, from))} title="To"/>
        <span style={{ flex: 1 }}/>
        <button className="coa-btn-outline" style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }} disabled={!list.length} onClick={exportCsv}><Download size={14}/> Export CSV</button>
      </div>
      {data && (
        <div className="fleet-kpis">
          <span><small>Trips</small><b>{tot.trips}</b></span>
          <span><small>Km</small><b>{r1(tot.km)}</b></span>
          <span><small>Revenue</small><b>{INR(tot.revenue)}</b></span>
          <span><small>Cost</small><b>{INR(tot.cost)}</b></span>
          <span><small>Profit</small><b style={{ color: tot.revenue - tot.cost < 0 ? '#b91c1c' : '#047857' }}>{INR(tot.revenue - tot.cost)}</b></span>
        </div>
      )}
      <div className="coa-table-wrap">
        <table className="coa-table">
          {view === 'vehicles' ? (<>
            <thead><tr><th>Vehicle</th><th style={{ textAlign: 'right' }}>Trips</th><th style={{ textAlign: 'right' }}>Km</th><th style={{ textAlign: 'right' }}>Hours</th><th style={{ textAlign: 'right' }}>Revenue</th><th style={{ textAlign: 'right' }}>Cost</th><th style={{ textAlign: 'right' }}>Profit</th><th style={{ textAlign: 'right' }}>₹ / km</th></tr></thead>
            <tbody>
              {vRows.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{data ? 'No vehicles.' : 'Loading…'}</td></tr>}
              {vRows.slice((page - 1) * pageSize, page * pageSize).map(v => (
                <tr key={v.id}>
                  <td><div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}><span className="coa-code">{v.regNo}</span><span style={{ fontSize: '0.78rem', color: '#64748b' }}>{v.name || v.type}</span></div></td>
                  <td style={{ textAlign: 'right' }}>{v.trips}</td>
                  <td style={{ textAlign: 'right' }}>{r1(v.km)}</td>
                  <td style={{ textAlign: 'right' }}>{r1(v.hours)}</td>
                  <td style={{ textAlign: 'right' }}>{INR(v.revenue)}</td>
                  <td style={{ textAlign: 'right' }}>{INR(v.cost)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700, color: v.profit < 0 ? '#b91c1c' : '#047857' }}>{INR(v.profit)}</td>
                  <td style={{ textAlign: 'right', fontSize: '0.78rem' }}>{v.revenuePerKm != null ? <>₹{v.revenuePerKm.toFixed(2)} in<br/>₹{(v.costPerKm ?? 0).toFixed(2)} out</> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </>) : (<>
            <thead><tr><th>Driver</th><th style={{ textAlign: 'right' }}>Trips</th><th style={{ textAlign: 'right' }}>Km</th><th style={{ textAlign: 'right' }}>Hours</th><th style={{ textAlign: 'right' }}>Revenue</th><th style={{ textAlign: 'right' }}>Payout</th><th style={{ textAlign: 'right' }}>Over-speed</th></tr></thead>
            <tbody>
              {dRows.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{data ? 'No drivers.' : 'Loading…'}</td></tr>}
              {dRows.slice((page - 1) * pageSize, page * pageSize).map(d => (
                <tr key={d.id}>
                  <td style={{ fontWeight: 600 }}>{d.name}</td>
                  <td style={{ textAlign: 'right' }}>{d.trips}</td>
                  <td style={{ textAlign: 'right' }}>{r1(d.km)}</td>
                  <td style={{ textAlign: 'right' }}>{r1(d.hours)}</td>
                  <td style={{ textAlign: 'right' }}>{INR(d.revenue)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(d.payout)}</td>
                  <td style={{ textAlign: 'right', color: d.overspeed ? '#b91c1c' : '#94a3b8', fontWeight: d.overspeed ? 700 : 400 }}>{d.overspeed}</td>
                </tr>
              ))}
            </tbody>
          </>)}
        </table>
      </div>
      <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun={view === 'vehicles' ? 'vehicle' : 'driver'} onPage={setPage}/>
    </>) : <Playback trips={trips} onError={onError}/>}
  </>)
}

/** Replays a trip's GPS trail: slider + play at 1× / 4× / 16× (one step per point) */
function Playback({ trips, onError }: { trips: TripLite[]; onError: (m: string) => void }) {
  const choices = useMemo(() => trips.filter(t => t.status === 'Completed' || t.status === 'Started').sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? '')), [trips])
  const [tripId, setTripId] = useState<number | null>(choices[0]?.id ?? null)
  const [points, setPoints] = useState<Point[]>([])
  const [loading, setLoading] = useState(false)
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(4)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    if (!tripId) return
    setLoading(true); setPlaying(false); setI(0)
    api.get<Point[]>(`/fleet/trips/${tripId}/path`).then(setPoints).catch(e => onError(errMsg(e, 'Could not load the trip path'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId])

  useEffect(() => {
    if (!playing) return
    timer.current = window.setInterval(() => setI(n => {
      if (n >= points.length - 1) { setPlaying(false); return n }
      return Math.min(points.length - 1, n + speed)
    }), 250)
    return () => { if (timer.current) clearInterval(timer.current) }
  }, [playing, speed, points.length])

  const path = useMemo(() => points.map(p => [p.lat, p.lng] as [number, number]), [points])
  const p = points[i]
  const trip = choices.find(t => t.id === tripId)
  const maxSpeed = points.reduce((m, x) => Math.max(m, x.speed ?? 0), 0)
  const marker = useMemo(() => p ? { lat: p.lat, lng: p.lng, label: `${p.speed != null ? Math.round(p.speed) : '–'} km/h` } : null, [p])

  return (<>
    <div className="coa-toolbar">
      <select className="coa-filter-select" style={{ minWidth: 260 }} value={tripId ?? ''} onChange={e => setTripId(Number(e.target.value) || null)}>
        {!choices.length && <option value="">No started / completed trips</option>}
        {choices.map(t => <option key={t.id} value={t.id}>{t.tripNo} · {t.vehicleReg ?? '—'} · {t.pickup || '?'} → {t.dropoff || '?'}</option>)}
      </select>
      {trip && <span style={{ fontSize: '0.78rem', color: '#64748b' }}>{trip.driverName ?? ''} · {fmtDateTime(trip.startedAt)} → {trip.endedAt ? fmtDateTime(trip.endedAt) : 'running'}</span>}
    </div>
    <div className="fleet-playback">
      <FleetMap path={path} marker={marker} height={440} fitKey={`${tripId}-${points.length}`}/>
      {!loading && tripId && points.length < 2 && <div className="fleet-live-empty"><b>No GPS trail for this trip</b><span>Points appear when the driver's phone or the device sends positions during the trip.</span></div>}
    </div>
    {points.length > 1 && (
      <div className="fleet-player">
        <button className="coa-btn-primary" onClick={() => { if (i >= points.length - 1) setI(0); setPlaying(!playing) }} title={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={14}/> : <Play size={14}/>}</button>
        <button className="coa-btn-outline" onClick={() => { setPlaying(false); setI(0) }} title="Restart"><RotateCcw size={14}/></button>
        <input type="range" min={0} max={points.length - 1} value={i} onChange={e => { setPlaying(false); setI(Number(e.target.value)) }}/>
        <select className="coa-filter-select" value={speed} onChange={e => setSpeed(Number(e.target.value))}>{SPEEDS.map(s => <option key={s} value={s}>{s}×</option>)}</select>
        <span className="fleet-player-info">
          <b>{p ? new Date(p.recordedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''}</b>
          <small>{p?.speed != null ? `${Math.round(p.speed)} km/h` : '—'} · point {i + 1}/{points.length} · max {Math.round(maxSpeed)} km/h</small>
        </span>
      </div>
    )}
  </>)
}
