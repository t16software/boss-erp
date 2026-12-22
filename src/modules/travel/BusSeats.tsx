/** Tours & Travel → Bus & Seats: routes, departures, a clickable seat map and tickets */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Pencil, Armchair, Lock, LockOpen, BusFront, Ban, X, Printer, Mail, FileText } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone } from '../shared/fieldErrors'
import { Badge, CodeCell, INR, Modal, Pagination, ReasonModal, Segmented, errMsg, fmtDateTime, fromLocalInput } from './travelUi'
import { busTicketHtml, printHtml } from './travelDocs'
import EmailDocumentDialog from '../shared/EmailDocumentDialog'
import PhoneInput from '../shared/PhoneInput'
import { usePageSize } from '../shared/tableUtils'

type Stop = { name: string; minutes: number }
type Route = { id: number; code: string; name: string; origin: string; destination: string; stops: Stop[]; distanceKm: number; defaultFare: number; active: boolean }
type Departure = {
  id: number; routeId: number; routeCode: string; routeName: string; origin: string; destination: string; routeStops: Stop[]
  vehicleId: number | null; vehicleReg: string | null; driverId: number | null; driverName: string | null
  departureAt: string; fare: number; seats: number; booked: number; status: 'Open' | 'Closed' | 'Departed' | 'Cancelled'; fleetTripId: number | null
}
type Ticket = { id: number; ticketNo: string; seatNo: number; passengerName: string; passengerPhone: string; passengerEmail: string; boardingPoint: string; fare: number; status: 'Booked' | 'Cancelled'; createdBy: string; bookingRef: string; invoiceNo: string }
type Vehicle = { id: number; regNo: string; name: string; type: string; seats: number; status: string }
type Driver = { id: number; name: string; status: string; vehicleId: number | null }

const blankRoute = { code: '', origin: '', destination: '', name: '', distanceKm: '', defaultFare: '', active: true, stops: [] as { name: string; minutes: string }[] }

type Props = { canWrite: boolean; fleetOn: boolean; companyName: string; onSuccess: (m: string) => void; onError: (m: string) => void }
const blankPax = (origin: string) => ({ passengerName: '', passengerPhone: '', passengerEmail: '', boardingPoint: origin, couponCode: '' })

export default function BusSeats({ canWrite, fleetOn, companyName, onSuccess, onError }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [view, setView] = useState<'departures' | 'routes'>('departures')
  const [routes, setRoutes] = useState<Route[]>([])
  const [deps, setDeps] = useState<Departure[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('All')
  const [page, setPage] = useState(1)
  const [fleet, setFleet] = useState<{ vehicles: Vehicle[]; drivers: Driver[] }>({ vehicles: [], drivers: [] })

  const load = () => Promise.all([api.get<Route[]>('/travel/bus-routes'), api.get<Departure[]>('/travel/bus-trips')])
    .then(([r, d]) => { setRoutes(r); setDeps(d) }).catch(e => onError(errMsg(e, 'Could not load bus routes'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!fleetOn) return
    Promise.all([api.get<Vehicle[]>('/fleet/vehicles'), api.get<Driver[]>('/fleet/drivers')]).then(([vehicles, drivers]) => setFleet({ vehicles, drivers })).catch(() => {})
  }, [fleetOn])
  useEffect(() => { setPage(1); setSearch(''); setStatus('All') }, [view])

  const q = search.trim().toLowerCase()
  const fDeps = useMemo(() => deps.filter(d => (status === 'All' || d.status === status) && (!q || [d.routeCode, d.routeName, d.vehicleReg ?? ''].some(s => s.toLowerCase().includes(q)))), [deps, status, q])
  const fRoutes = useMemo(() => routes.filter(r => (status === 'All' || (status === 'Active') === r.active) && (!q || [r.code, r.name, r.origin, r.destination].some(s => s.toLowerCase().includes(q)))), [routes, status, q])
  const list = view === 'departures' ? fDeps : fRoutes
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const slice = <T,>(l: T[]) => l.slice((page - 1) * pageSize, page * pageSize)

  // ── Route form ──────────────────────────────────────────────────────────────
  const [rForm, setRForm] = useState<typeof blankRoute | null>(null)
  const [rEdit, setREdit] = useState<number | null>(null)
  // A new route's code follows From and To ("Chennai (Koyambedu)" → "Pondicherry" = CHE-PON) until it is typed over
  const routeCode = (from: string, to: string) => {
    const part = (s: string) => (s.toUpperCase().match(/[A-Z]+/)?.[0] ?? '').slice(0, 3)
    if (!part(from) || !part(to)) return ''
    const base = `${part(from)}-${part(to)}`
    const taken = new Set(routes.map(r => r.code.toUpperCase()))
    if (!taken.has(base)) return base
    for (let n = 2; n < 100; n++) if (!taken.has(`${base}${n}`)) return `${base}${n}`
    return base
  }
  const followRoute = () => !!rForm && !rEdit && (!rForm.code || rForm.code === routeCode(rForm.origin, rForm.destination))
  const rFe = useFieldErrors(rForm)
  const [saving, setSaving] = useState(false)
  const openRoute = (r?: Route) => {
    setREdit(r?.id ?? null)
    setRForm(r ? { code: r.code, origin: r.origin, destination: r.destination, name: r.name, distanceKm: String(r.distanceKm || ''), defaultFare: String(r.defaultFare || ''), active: r.active, stops: r.stops.map(s => ({ name: s.name, minutes: String(s.minutes || '') })) } : { ...blankRoute, stops: [] })
  }
  const saveRoute = async () => {
    if (!rForm) return
    if (!rFe.validate({
      code:        !rForm.code.trim() && 'Route code is required.',
      origin:      !rForm.origin.trim() && 'From is required.',
      destination: !rForm.destination.trim() && 'To is required.',
    })) return
    setSaving(true)
    try {
      const body = { ...rForm, stops: rForm.stops.map(s => ({ name: s.name, minutes: Number(s.minutes) || 0 })) }
      const saved = rEdit ? await api.put<Route>(`/travel/bus-routes/${rEdit}`, body) : await api.post<Route>('/travel/bus-routes', body)
      setRoutes(l => rEdit ? l.map(x => x.id === saved.id ? saved : x) : [...l, saved]); setRForm(null)
      onSuccess(`Route ${saved.code} ${rEdit ? 'updated' : 'added'}`)
    } catch (e) { onError(errMsg(e, 'Could not save the route')) } finally { setSaving(false) }
  }

  // ── New departure ───────────────────────────────────────────────────────────
  const [dForm, setDForm] = useState<{ routeId: string; departureAt: string; vehicleId: string; driverId: string; fare: string; seats: string } | null>(null)
  const dFe = useFieldErrors(dForm)
  const dRoute = routes.find(r => String(r.id) === dForm?.routeId)
  const saveDep = async () => {
    if (!dForm) return
    if (!dFe.validate({
      routeId:     !dForm.routeId && 'Choose a route.',
      departureAt: !dForm.departureAt && 'Departure time is required.',
    })) return
    setSaving(true)
    try {
      const saved = await api.post<Departure>('/travel/bus-trips', {
        routeId: Number(dForm.routeId), departureAt: fromLocalInput(dForm.departureAt), vehicleId: dForm.vehicleId ? Number(dForm.vehicleId) : null,
        driverId: dForm.driverId ? Number(dForm.driverId) : null, fare: dForm.fare === '' ? undefined : Number(dForm.fare), seats: dForm.seats === '' ? undefined : Number(dForm.seats),
      })
      setDeps(l => [saved, ...l]); setDForm(null); setView('departures')
      onSuccess(`Departure ${saved.routeCode} on ${fmtDateTime(saved.departureAt)} scheduled — ${saved.seats} seats${saved.fleetTripId ? ' · fleet trip created' : ''}`)
    } catch (e) { onError(errMsg(e, 'Could not schedule the departure')) } finally { setSaving(false) }
  }
  const [busy, setBusy] = useState(false)
  const setDepStatus = async (d: Departure, next: string) => {
    setBusy(true)
    try { const saved = await api.post<Departure>(`/travel/bus-trips/${d.id}/status`, { status: next }); setDeps(l => l.map(x => x.id === saved.id ? saved : x)); onSuccess(`${d.routeCode} ${fmtDateTime(d.departureAt)}: ${next}`) }
    catch (e) { onError(errMsg(e, 'Could not update the departure')) } finally { setBusy(false) }
  }
  const [cancelDep, setCancelDep] = useState<Departure | null>(null)

  // ── Seat map ────────────────────────────────────────────────────────────────
  const [seatDep, setSeatDep] = useState<Departure | null>(null)
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [picked, setPicked] = useState<number[]>([])
  const [pax, setPax] = useState(blankPax(''))
  const paxFe = useFieldErrors(pax)
  const [cancelTicket, setCancelTicket] = useState<Ticket | null>(null)
  const openSeats = async (d: Departure) => {
    setSeatDep(d); setPicked([]); paxFe.reset(); setPax(blankPax(d.origin))
    try { setTickets(await api.get<Ticket[]>(`/travel/bus-trips/${d.id}/tickets`)) } catch (e) { onError(errMsg(e, 'Could not load the seat map')) }
  }
  const refreshSeats = async (d: Departure) => {
    const [t, all] = await Promise.all([api.get<Ticket[]>(`/travel/bus-trips/${d.id}/tickets`), api.get<Departure[]>('/travel/bus-trips')])
    setTickets(t); setDeps(all); setSeatDep(all.find(x => x.id === d.id) ?? d)
  }
  const bookSeats = async () => {
    if (!seatDep) return
    if (!paxFe.validate({
      seats:          !picked.length && 'Pick at least one free seat on the map.',
      passengerName:  !pax.passengerName.trim() && 'Passenger name is required.',
      passengerPhone: !!pax.passengerPhone.trim() && !isPhone(pax.passengerPhone.trim()) && 'Enter a 10-digit phone number.',
      passengerEmail: !!pax.passengerEmail.trim() && !EMAIL_RE.test(pax.passengerEmail.trim()) && 'Enter a valid email address.',
    })) return
    setBusy(true)
    try {
      const made = await api.post<Ticket[]>(`/travel/bus-trips/${seatDep.id}/book`, { seats: picked, ...pax })
      onSuccess(`Booked seat${made.length > 1 ? 's' : ''} ${made.map(t => t.seatNo).join(', ')} — ${made.map(t => t.ticketNo).join(', ')}`)
      setPicked([]); setPax(blankPax(seatDep.origin))
      await refreshSeats(seatDep)
    } catch (e) { onError(errMsg(e, 'Could not book the seats')); await refreshSeats(seatDep).catch(() => {}) } finally { setBusy(false) }
  }
  /** Tickets booked together (same booking ref) — printed, emailed and billed as one */
  const groupOf = (t: Ticket) => tickets.filter(x => x.status === t.status && (x.id === t.id || (t.bookingRef && x.bookingRef === t.bookingRef)))
  const ticketDoc = (t: Ticket) => seatDep ? busTicketHtml(groupOf(t), { ...seatDep, vehicleReg: seatDep.vehicleReg }, companyName) : ''
  const [emailT, setEmailT] = useState<Ticket | null>(null)
  const billTickets = async (t: Ticket) => {
    if (!seatDep) return
    setBusy(true)
    try { const r = await api.post<{ sinvNo: string; tickets: number }>(`/travel/tickets/${t.id}/invoice`, {}); onSuccess(`Invoice ${r.sinvNo} created for ${r.tickets} ticket${r.tickets > 1 ? 's' : ''} (Paid)`); await refreshSeats(seatDep) }
    catch (e) { onError(errMsg(e, 'Could not create the invoice')) } finally { setBusy(false) }
  }
  // Coupon preview
  const [coupon, setCoupon] = useState<{ discount: number; label: string } | { error: string } | null>(null)
  useEffect(() => {
    const amount = seatDep ? picked.length * seatDep.fare : 0
    if (!pax.couponCode || !amount) { setCoupon(null); return }
    const t = setTimeout(() => {
      api.post<{ discount: number; label: string }>('/travel/coupons/check', { code: pax.couponCode, scope: 'bus', amount, on: seatDep?.departureAt })
        .then(r => setCoupon({ discount: r.discount, label: r.label })).catch(e => setCoupon({ error: errMsg(e, 'Coupon not valid') }))
    }, 350)
    return () => clearTimeout(t)
  }, [pax.couponCode, picked.length, seatDep?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const couponOff = coupon && 'discount' in coupon ? coupon.discount : 0
  const bookedSeats = new Set(tickets.filter(t => t.status === 'Booked').map(t => t.seatNo))
  const seatRows = (seats: number) => {
    const perRow = seats > 12 ? 4 : 3
    const rows: number[][] = []
    for (let i = 1; i <= seats; i += perRow) rows.push(Array.from({ length: Math.min(perRow, seats - i + 1) }, (_, k) => i + k))
    return { rows, perRow }
  }

  return (<>
    <Segmented value={view} onChange={setView} options={[
      { key: 'departures', label: 'Departures', count: deps.filter(d => d.status === 'Open').length },
      { key: 'routes', label: 'Routes', count: routes.length },
    ]}/>

    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder={view === 'departures' ? 'Search route or bus…' : 'Search code, route, city…'} value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
      </div>
      <select className="coa-filter-select" value={status} onChange={e => { setStatus(e.target.value); setPage(1) }}>
        <option value="All">All Statuses</option>
        {(view === 'departures' ? ['Open', 'Closed', 'Departed', 'Cancelled'] : ['Active', 'Inactive']).map(s => <option key={s}>{s}</option>)}
      </select>
      {canWrite && view === 'departures' && <button className="coa-btn-primary" style={{ flexShrink: 0 }} disabled={!routes.some(r => r.active)} title={routes.some(r => r.active) ? '' : 'Add a route first'} onClick={() => { setDForm({ routeId: '', departureAt: '', vehicleId: '', driverId: '', fare: '', seats: '' }) }}><Plus size={14}/> New Departure</button>}
      {canWrite && view === 'routes' && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => openRoute()}><Plus size={14}/> New Route</button>}
    </div>

    <div className="coa-table-wrap">
      <table className="coa-table">
        {view === 'departures' ? (<>
          <thead><tr><th>Route</th><th>Departure</th><th>Bus · Driver</th><th>Seats</th><th style={{ textAlign: 'right' }}>Fare</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
          <tbody>
            {fDeps.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : deps.length ? 'No departures match.' : routes.length ? 'No departures yet — schedule one.' : 'Add a route first (Routes), then schedule departures.'}</td></tr>}
            {slice(fDeps).map(d => (
              <tr key={d.id} style={{ cursor: 'pointer', ...(d.status === 'Cancelled' ? { opacity: 0.65 } : {}) }} onClick={() => void openSeats(d)}>
                <td><CodeCell code={d.routeCode} name={`${d.origin} → ${d.destination}`}/></td>
                <td style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}>{fmtDateTime(d.departureAt)}</td>
                <td style={{ fontSize: '0.8rem' }}>{d.vehicleReg ? <><span className="coa-code">{d.vehicleReg}</span><div style={{ fontSize: '0.72rem', color: '#64748b' }}>{d.driverName ?? 'No driver'}</div></> : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                <td>
                  <div className="trv-occ"><span style={{ width: `${Math.round((d.booked / d.seats) * 100)}%` }}/></div>
                  <small style={{ color: '#64748b' }}>{d.booked} / {d.seats} booked</small>
                </td>
                <td style={{ textAlign: 'right' }}>{INR(d.fare)}</td>
                <td style={{ textAlign: 'center' }}><Badge s={d.status}/></td>
                <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                  <button className="coa-btn-edit" style={{ color: '#2563eb' }} title="Seat map & tickets" onClick={() => void openSeats(d)}><Armchair size={13}/></button>
                  {canWrite && d.status === 'Open' && <button className="coa-btn-edit" title="Close booking" disabled={busy} onClick={() => void setDepStatus(d, 'Closed')}><Lock size={13}/></button>}
                  {canWrite && d.status === 'Closed' && <button className="coa-btn-edit" title="Re-open booking" disabled={busy} onClick={() => void setDepStatus(d, 'Open')}><LockOpen size={13}/></button>}
                  {canWrite && (d.status === 'Open' || d.status === 'Closed') && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Mark departed" disabled={busy} onClick={() => void setDepStatus(d, 'Departed')}><BusFront size={13}/></button>}
                  {canWrite && (d.status === 'Open' || d.status === 'Closed') && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Cancel departure" onClick={() => setCancelDep(d)}><Ban size={13}/></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </>) : (<>
          <thead><tr><th>Code · Route</th><th>Stops</th><th style={{ textAlign: 'right' }}>Distance</th><th style={{ textAlign: 'right' }}>Fare</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
          <tbody>
            {fRoutes.length === 0 && <tr><td colSpan={6} className="coa-empty-row">{loading ? 'Loading…' : routes.length ? 'No routes match.' : 'No routes yet.'}</td></tr>}
            {slice(fRoutes).map(r => (
              <tr key={r.id} style={{ cursor: canWrite ? 'pointer' : undefined, opacity: r.active ? 1 : 0.6 }} onClick={() => canWrite && openRoute(r)}>
                <td><CodeCell code={r.code} name={`${r.origin} → ${r.destination}`}/></td>
                <td style={{ fontSize: '0.78rem', color: '#475569' }}>{r.stops.length ? r.stops.map(s => s.name).join(' · ') : '—'}</td>
                <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{Number(r.distanceKm) ? `${r.distanceKm} km` : '—'}</td>
                <td style={{ textAlign: 'right' }}>{INR(r.defaultFare)}</td>
                <td style={{ textAlign: 'center' }}><Badge s={r.active ? 'Active' : 'Inactive'}/></td>
                {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}><button className="coa-btn-edit" title="Edit" onClick={() => openRoute(r)}><Pencil size={13}/></button></td>}
              </tr>
            ))}
          </tbody>
        </>)}
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun={view === 'departures' ? 'departure' : 'route'} onPage={setPage}/>

    {/* Route form */}
    {rForm && (
      <Modal title={rEdit ? 'Edit Route' : 'New Bus Route'} width={760} expandable onClose={() => !saving && setRForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setRForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" onClick={() => void saveRoute()} disabled={saving}>{saving ? 'Saving…' : rEdit ? 'Update' : 'Add Route'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <label>Route Code <span className="req">*</span><input maxLength={20} value={rForm.code} onChange={e => setRForm({ ...rForm, code: e.target.value.toUpperCase() })} placeholder="MAA-PNY" className={rFe.cls('code')}/><FieldError msg={rFe.errors.code}/></label>
          <label>From <span className="req">*</span><input maxLength={120} value={rForm.origin} onChange={e => setRForm({ ...rForm, origin: e.target.value, ...(followRoute() ? { code: routeCode(e.target.value, rForm.destination) } : {}) })} placeholder="Chennai (Koyambedu)" className={rFe.cls('origin')}/><FieldError msg={rFe.errors.origin}/></label>
          <label>To <span className="req">*</span><input maxLength={120} value={rForm.destination} onChange={e => setRForm({ ...rForm, destination: e.target.value, ...(followRoute() ? { code: routeCode(rForm.origin, e.target.value) } : {}) })} placeholder="Pondicherry" className={rFe.cls('destination')}/><FieldError msg={rFe.errors.destination}/></label>
          <label>Distance (km)<input type="number" min={0} value={rForm.distanceKm} onChange={e => setRForm({ ...rForm, distanceKm: e.target.value })}/></label>
          <label>Default Fare (₹)<input type="number" min={0} value={rForm.defaultFare} onChange={e => setRForm({ ...rForm, defaultFare: e.target.value })}/></label>
          <label>Status<select value={rForm.active ? 'Active' : 'Inactive'} onChange={e => setRForm({ ...rForm, active: e.target.value === 'Active' })}><option>Active</option><option>Inactive</option></select></label>
        </div>
        <div style={{ marginTop: '0.8rem' }}>
          <strong style={{ fontSize: '0.8rem', color: '#334155' }}>Stops on the way <span style={{ fontWeight: 400, color: '#94a3b8' }}>— boarding points, in order</span></strong>
          {rForm.stops.length > 0 && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, marginTop: '0.4rem' }}>
              {rForm.stops.map((s, i) => (
                <div key={i} className="po-item-row" style={{ flexWrap: 'nowrap', gap: '0.4rem', padding: '0.35rem 0.5rem', borderTop: i ? '1px solid #f1f5f9' : undefined }}>
                  <span style={{ flex: '0 0 22px', fontWeight: 700, color: '#64748b', fontSize: '0.78rem' }}>{i + 1}</span>
                  <input maxLength={120} className="po-item-input" style={{ flex: '2 1 200px' }} placeholder="Stop name" value={s.name} onChange={e => setRForm({ ...rForm, stops: rForm.stops.map((x, j) => j === i ? { ...x, name: e.target.value } : x) })}/>
                  <input className="po-item-input" style={{ flex: '0 0 150px' }} type="number" min={0} placeholder="Minutes from start" value={s.minutes} onChange={e => setRForm({ ...rForm, stops: rForm.stops.map((x, j) => j === i ? { ...x, minutes: e.target.value } : x) })}/>
                  <button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setRForm({ ...rForm, stops: rForm.stops.filter((_, j) => j !== i) })}><X size={12}/></button>
                </div>
              ))}
            </div>
          )}
          <button type="button" className="coa-btn-outline" style={{ marginTop: '0.4rem' }} onClick={() => setRForm({ ...rForm, stops: [...rForm.stops, { name: '', minutes: '' }] })}><Plus size={13}/> Add Stop</button>
        </div>
      </Modal>
    )}

    {/* New departure */}
    {dForm && (
      <Modal title="New Departure" width={640} expandable onClose={() => !saving && setDForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" onClick={() => void saveDep()} disabled={saving}>{saving ? 'Saving…' : 'Schedule Departure'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label className="coa-form-full">Route <span className="req">*</span>
            <select value={dForm.routeId} onChange={e => setDForm({ ...dForm, routeId: e.target.value, fare: '' })} className={dFe.cls('routeId')}>
              <option value="">Choose…</option>{routes.filter(r => r.active).map(r => <option key={r.id} value={r.id}>{r.code} · {r.origin} → {r.destination}</option>)}
            </select><FieldError msg={dFe.errors.routeId}/></label>
          <label>Departure <span className="req">*</span><input type="datetime-local" value={dForm.departureAt} onChange={e => setDForm({ ...dForm, departureAt: e.target.value })} className={dFe.cls('departureAt')}/><FieldError msg={dFe.errors.departureAt}/></label>
          <label>Fare per Seat (₹)<input type="number" min={0} value={dForm.fare} placeholder={dRoute ? String(dRoute.defaultFare) : ''} onChange={e => setDForm({ ...dForm, fare: e.target.value })}/></label>
          {fleetOn ? (<>
            <label>Bus
              <select value={dForm.vehicleId} onChange={e => {
                const vid = e.target.value, d = fleet.drivers.find(x => String(x.vehicleId) === vid && x.status === 'Active')
                setDForm({ ...dForm, vehicleId: vid, driverId: dForm.driverId || (d ? String(d.id) : '') })
              }}>
                <option value="">— No bus yet —</option>
                {fleet.vehicles.filter(v => v.status !== 'Inactive').sort((a, b) => b.seats - a.seats).map(v => <option key={v.id} value={v.id}>{v.regNo} · {v.name || v.type} ({v.seats} seats)</option>)}
              </select></label>
            <label>Driver
              <select value={dForm.driverId} onChange={e => setDForm({ ...dForm, driverId: e.target.value })}>
                <option value="">— None —</option>{fleet.drivers.filter(d => d.status !== 'Inactive').map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select></label>
          </>) : <p className="coa-form-full trv-help" style={{ margin: 0 }}>Install Fleet & Vehicle Tracking to put a bus and driver on departures (seats then come from the bus).</p>}
          <label>Seats<input type="number" min={1} max={100} value={dForm.seats} placeholder={dForm.vehicleId ? `${fleet.vehicles.find(v => String(v.id) === dForm.vehicleId)?.seats ?? ''} (from bus)` : '40'} onChange={e => setDForm({ ...dForm, seats: e.target.value })}/></label>
        </div>
      </Modal>
    )}

    {/* Seat map & tickets */}
    {seatDep && (() => {
      const { rows, perRow } = seatRows(seatDep.seats)
      const open = seatDep.status === 'Open' && canWrite
      const boarding = [seatDep.origin, ...(seatDep.routeStops ?? []).map(s => s.name)]
      return (
        <Modal title={`${seatDep.routeCode} · ${fmtDateTime(seatDep.departureAt)}`} width={900} onClose={() => setSeatDep(null)} footer={<button className="coa-btn-outline" onClick={() => setSeatDep(null)}>Close</button>}>
          <div className="trv-seat-wrap">
            <div>
              <div className="trv-seat-legend"><span><i className="free"/> Free</span><span><i className="taken"/> Booked</span><span><i className="pick"/> Selected</span></div>
              <div className="trv-bus">
                <div className="trv-bus-front">Driver</div>
                {rows.map((r, i) => (
                  <div key={i} className="trv-bus-row" style={{ gridTemplateColumns: perRow === 4 ? '1fr 1fr 18px 1fr 1fr' : '1fr 18px 1fr 1fr' }}>
                    {r.flatMap((s, k) => {
                      const taken = bookedSeats.has(s), sel = picked.includes(s)
                      const seat = (
                        <button key={s} type="button" disabled={taken || !open} className={`trv-seat${taken ? ' taken' : ''}${sel ? ' pick' : ''}`}
                          title={taken ? `Seat ${s} — ${tickets.find(t => t.seatNo === s && t.status === 'Booked')?.passengerName}` : `Seat ${s}`}
                          onClick={() => { setPicked(p => p.includes(s) ? p.filter(x => x !== s) : [...p, s]); paxFe.clear('seats') }}>{s}</button>
                      )
                      return k === (perRow === 4 ? 1 : 0) ? [seat, <span key={`a${s}`}/>] : [seat]
                    })}
                  </div>
                ))}
              </div>
              <p className="trv-help" style={{ textAlign: 'center' }}>{seatDep.booked} of {seatDep.seats} booked · {INR(seatDep.fare)} per seat</p>
            </div>
            <div>
              {open ? (
                <div className="trv-pax">
                  <b>{picked.length ? `Book seat${picked.length > 1 ? 's' : ''} ${[...picked].sort((a, b) => a - b).join(', ')}` : 'Pick free seats on the map'}</b>
                  <FieldError msg={paxFe.errors.seats}/>
                  <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                    <label>Passenger <span className="req">*</span><input maxLength={120} value={pax.passengerName} onChange={e => setPax({ ...pax, passengerName: e.target.value })} className={paxFe.cls('passengerName')}/><FieldError msg={paxFe.errors.passengerName}/></label>
                    <label>Phone<PhoneInput className={paxFe.cls('passengerPhone')} value={pax.passengerPhone} onChange={e => setPax({ ...pax, passengerPhone: e.target.value })}/><FieldError msg={paxFe.errors.passengerPhone}/></label>
                    <label>Email<input maxLength={160} className={paxFe.cls('passengerEmail')} value={pax.passengerEmail} onChange={e => setPax({ ...pax, passengerEmail: e.target.value })}/><FieldError msg={paxFe.errors.passengerEmail}/></label>
                    <label>Coupon<input maxLength={30} value={pax.couponCode} placeholder="optional" onChange={e => setPax({ ...pax, couponCode: e.target.value.toUpperCase().replace(/\s+/g, '') })}/></label>
                    <label className="coa-form-full">Boarding Point<select value={pax.boardingPoint} onChange={e => setPax({ ...pax, boardingPoint: e.target.value })}>{boarding.map(b => <option key={b}>{b}</option>)}</select></label>
                    {pax.couponCode && coupon && <span className={`trv-disc-hint coa-form-full ${'error' in coupon ? 'bad' : 'ok'}`}>{'error' in coupon ? coupon.error : `✓ ${coupon.label} — ${INR(coupon.discount)} off`}</span>}
                  </div>
                  <button className="coa-btn-primary" style={{ marginTop: 8, width: '100%', justifyContent: 'center' }} disabled={busy} onClick={() => void bookSeats()}>
                    {busy ? 'Booking…' : picked.length ? `Book ${picked.length} seat${picked.length > 1 ? 's' : ''} · ${INR(picked.length * seatDep.fare - couponOff)}` : 'Book'}
                  </button>
                </div>
              ) : <p className="trv-help">{seatDep.status === 'Open' ? 'You can view tickets only.' : `Booking is ${seatDep.status.toLowerCase()} for this departure.`}</p>}
              <div className="trv-tickets">
                <div className="trv-fare-head">Tickets</div>
                {tickets.length === 0 && <p className="trv-help" style={{ padding: '0.5rem 0.7rem' }}>No tickets yet.</p>}
                {tickets.map(t => (
                  <div key={t.id} className={`trv-ticket${t.status === 'Cancelled' ? ' off' : ''}`}>
                    <span className="trv-ticket-seat">{t.seatNo}</span>
                    <span className="trv-ticket-main"><b>{t.passengerName}</b><small>{t.ticketNo} · {t.boardingPoint || seatDep.origin}{t.passengerPhone ? ` · ${t.passengerPhone}` : ''} · {INR(t.fare)}{t.status === 'Cancelled' ? ' · cancelled' : ''}</small>{t.invoiceNo && <span className="trv-inv-chip">{t.invoiceNo}</span>}</span>
                    {t.status === 'Booked' && <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="Print ticket" onClick={() => { if (!printHtml(ticketDoc(t))) onError('Allow pop-ups to print') }}><Printer size={12}/></button>}
                    {t.status === 'Booked' && <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="Email ticket" onClick={() => setEmailT(t)}><Mail size={12}/></button>}
                    {canWrite && t.status === 'Booked' && !t.invoiceNo && <button className="coa-btn-edit" style={{ color: '#4338ca' }} title={`Create invoice${groupOf(t).length > 1 ? ` for ${groupOf(t).length} tickets booked together` : ''}`} disabled={busy} onClick={() => void billTickets(t)}><FileText size={12}/></button>}
                    {canWrite && t.status === 'Booked' && (seatDep.status === 'Open' || seatDep.status === 'Closed') && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Cancel ticket" onClick={() => setCancelTicket(t)}><Ban size={12}/></button>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Modal>
      )
    })()}

    {cancelTicket && seatDep && (
      <ReasonModal title={`Cancel ${cancelTicket.ticketNo}`} confirmLabel="Cancel Ticket" busy={busy} onClose={() => setCancelTicket(null)}
        message={<>Cancel seat {cancelTicket.seatNo} for <b>{cancelTicket.passengerName}</b>? The seat becomes free to book again.</>}
        onConfirm={() => {
          setBusy(true)
          api.post(`/travel/tickets/${cancelTicket.id}/cancel`, {}).then(async () => { onSuccess(`${cancelTicket.ticketNo} cancelled`); setCancelTicket(null); await refreshSeats(seatDep) })
            .catch(e => onError(errMsg(e, 'Could not cancel the ticket'))).finally(() => setBusy(false))
        }}/>
    )}
    {emailT && seatDep && (
      <EmailDocumentDialog title="Bus Ticket" docType="bus_ticket" docNo={emailT.ticketNo} companyName={companyName} to={emailT.passengerEmail || undefined}
        summary={`for ${seatDep.origin} → ${seatDep.destination} on ${fmtDateTime(seatDep.departureAt)}, seat${groupOf(emailT).length > 1 ? 's' : ''} ${groupOf(emailT).map(x => x.seatNo).join(', ')}`}
        getAttachmentHtml={() => ticketDoc(emailT)} onClose={() => setEmailT(null)} onSent={m => onSuccess(m)}/>
    )}
    {cancelDep && (
      <ReasonModal title={`Cancel departure ${cancelDep.routeCode}`} confirmLabel="Cancel Departure" busy={busy} onClose={() => setCancelDep(null)}
        message={<>Cancel the {fmtDateTime(cancelDep.departureAt)} departure? All {cancelDep.booked} booked ticket{cancelDep.booked !== 1 ? 's are' : ' is'} cancelled{cancelDep.fleetTripId ? ' and the fleet trip is cancelled' : ''}.</>}
        onConfirm={() => void setDepStatus(cancelDep, 'Cancelled').then(() => setCancelDep(null))}/>
    )}
  </>)
}
