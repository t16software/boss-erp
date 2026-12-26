/**
 * Tours & Travel → Cab Bookings
 * Enquiry → Confirmed → Assigned (vehicle + driver → Fleet trip) → Completed (actual km / hours /
 * tolls / parking → final fare) | Cancelled. Fares are always calculated by the server.
 * Discounts (manual or coupon), clash check when assigning, cancellation charge → refund,
 * sales invoice for the completed trip, and the bill / duty slip to print or email.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Search, Pencil, Check, Car, CheckCircle2, Ban, CalendarDays, X, FileText, Printer, Mail, AlertTriangle } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone } from '../shared/fieldErrors'
import { Badge, CodeCell, INR, Modal, Pagination, CancelModal, DiscountPicker, NO_DISCOUNT, errMsg, fmtDateTime, fromLocalInput, toLocalInput } from './travelUi'
import { cabBillHtml, printHtml } from './travelDocs'
import EmailDocumentDialog from '../shared/EmailDocumentDialog'
import { PLAN_LABEL, type Tariff } from './PricePlans'
import PhoneInput from '../shared/PhoneInput'
import { usePageSize } from '../shared/tableUtils'
import { orderFrom, orderTo } from '../../services/dates'
import { RecordInternalNotes } from '../shared/InternalNotes'

type FareLine = { label: string; amount: number }
export type Fare = { lines: FareLine[]; gross?: number; discount?: number; discountLabel?: string; taxable: number; gstPct: number; gst: number; tolls: number; parking: number; total: number; days: number; nights: number; km: number; chargeableKm: number; hours: number }
export type Booking = {
  id: number; bookingNo: string; customerName: string; customerPhone: string; customerEmail: string; tariffId: number | null; tariffName: string
  planType: keyof typeof PLAN_LABEL; vehicleType: string; pickup: string; dropoff: string; startAt: string; endAt: string | null
  estKm: number; estHours: number; estimate: { fare?: Fare }; estimatedTotal: number; actualKm: number | null; actualHours: number | null
  tolls: number; parking: number; final: Fare | null; finalTotal: number | null; advance: number
  status: 'Enquiry' | 'Confirmed' | 'Assigned' | 'Completed' | 'Cancelled'; vehicleId: number | null; driverId: number | null; fleetTripId: number | null
  vehicleReg: string | null; driverName: string | null; fleetTripNo: string | null; fleetTripStatus: string | null; notes: string; createdBy: string
  discountType: 'none' | 'pct' | 'flat'; discountValue: number; couponCode: string; cancelCharge: number; refundAmount: number; driverPayout: number
  invoiceId: number | null; invoiceNo: string
}
type Clash = { kind: 'booking' | 'trip'; ref: string; who: 'vehicle' | 'driver'; from: string; to: string; label: string }
type Vehicle = { id: number; regNo: string; name: string; type: string; seats: number; status: string }
type Driver = { id: number; name: string; status: string; vehicleId: number | null }

const STATUSES = ['Enquiry', 'Confirmed', 'Assigned', 'Completed', 'Cancelled']
const blank = { customerName: '', customerPhone: '', customerEmail: '', tariffId: '', pickup: '', dropoff: '', startAt: '', endAt: '', estKm: '', estHours: '', advance: '', notes: '', status: 'Enquiry', ...NO_DISCOUNT }
/** Completed trips, and cancellations with a charge, can be billed once */
const billable = (b: Booking) => !b.invoiceNo && (b.status === 'Completed' || (b.status === 'Cancelled' && Number(b.cancelCharge) > 0))

/** Fare breakdown table (estimate or final) */
export function FareTable({ fare, title }: { fare: Fare; title: string }) {
  return (
    <div className="trv-fare">
      <div className="trv-fare-head">{title}</div>
      {fare.lines.map((l, i) => <div key={i} className="trv-fare-row"><span>{l.label}</span><b>{INR(l.amount)}</b></div>)}
      {fare.discount ? <>
        <div className="trv-fare-row sub"><span>Fare</span><b>{INR(fare.gross)}</b></div>
        <div className="trv-fare-row disc"><span>{fare.discountLabel || 'Discount'}</span><b>− {INR(fare.discount)}</b></div>
        <div className="trv-fare-row sub"><span>After discount</span><b>{INR(fare.taxable)}</b></div>
      </> : <div className="trv-fare-row sub"><span>Fare</span><b>{INR(fare.taxable)}</b></div>}
      {fare.gst > 0 && <div className="trv-fare-row"><span>GST {fare.gstPct}%</span><b>{INR(fare.gst)}</b></div>}
      {fare.tolls > 0 && <div className="trv-fare-row"><span>Tolls (at cost)</span><b>{INR(fare.tolls)}</b></div>}
      {fare.parking > 0 && <div className="trv-fare-row"><span>Parking (at cost)</span><b>{INR(fare.parking)}</b></div>}
      <div className="trv-fare-row total"><span>Total</span><b>{INR(fare.total)}</b></div>
    </div>
  )
}

type Props = { tariffs: Tariff[]; canWrite: boolean; fleetOn: boolean; companyName: string; onSuccess: (m: string) => void; onError: (m: string) => void; onChanged?: () => void }

export default function CabBookings({ tariffs, canWrite, fleetOn, companyName, onSuccess, onError, onChanged }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [rows, setRows] = useState<Booking[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('All')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)

  const load = () => api.get<Booking[]>('/travel/bookings').then(setRows).catch(e => onError(errMsg(e, 'Could not load bookings'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  useEffect(() => setPage(1), [search, status, from, to])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(b => (status === 'All' || b.status === status)
      && (!from || b.startAt.slice(0, 10) >= from) && (!to || b.startAt.slice(0, 10) <= to)
      && (!q || [b.bookingNo, b.customerName, b.customerPhone, b.pickup, b.dropoff, b.vehicleReg ?? ''].some(s => s.toLowerCase().includes(q))))
  }, [rows, status, from, to, search])
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  // ── Form + live quote ──────────────────────────────────────────────────────
  const [form, setForm] = useState<typeof blank | null>(null)
  const [editId, setEditId] = useState<number | null>(null)
  const fe = useFieldErrors(form)
  const [quote, setQuote] = useState<Fare | null>(null)
  const [quoteErr, setQuoteErr] = useState('')
  const [saving, setSaving] = useState(false)
  const quoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeTariffs = tariffs.filter(t => t.active || String(t.id) === form?.tariffId)
  const tariff = tariffs.find(t => String(t.id) === form?.tariffId)

  useEffect(() => {
    if (!form?.tariffId || !form.startAt) { setQuote(null); setQuoteErr(''); return }
    if (quoteTimer.current) clearTimeout(quoteTimer.current)
    quoteTimer.current = setTimeout(() => {
      api.post<Fare>('/travel/quote', { tariffId: Number(form.tariffId), startAt: fromLocalInput(form.startAt), endAt: fromLocalInput(form.endAt), km: Number(form.estKm) || 0, hours: Number(form.estHours) || 0,
        discountType: form.discountType, discountValue: Number(form.discountValue) || 0, couponCode: form.couponCode })
        .then(f => { setQuote(f); setQuoteErr('') }).catch(e => { setQuote(null); setQuoteErr(errMsg(e, 'Could not price this trip')) })
    }, 350)
    return () => { if (quoteTimer.current) clearTimeout(quoteTimer.current) }
  }, [form?.tariffId, form?.startAt, form?.endAt, form?.estKm, form?.estHours, form?.discountType, form?.discountValue, form?.couponCode])

  const open = (b?: Booking) => {
    setEditId(b?.id ?? null); setQuote(null)
    setForm(b ? {
      customerName: b.customerName, customerPhone: b.customerPhone, customerEmail: b.customerEmail, tariffId: b.tariffId ? String(b.tariffId) : '',
      pickup: b.pickup, dropoff: b.dropoff, startAt: toLocalInput(b.startAt), endAt: toLocalInput(b.endAt), estKm: String(b.estKm || ''), estHours: String(b.estHours || ''),
      advance: String(b.advance || ''), notes: b.notes, status: b.status,
      discountType: b.couponCode ? 'none' : b.discountType, discountValue: b.couponCode || !Number(b.discountValue) ? '' : String(b.discountValue), couponCode: b.couponCode,
    } : { ...blank })
  }
  const save = async () => {
    if (!form) return
    if (!fe.validate({
      customerName:  !form.customerName.trim() && 'Customer name is required.',
      customerPhone: !!form.customerPhone.trim() && !isPhone(form.customerPhone.trim()) && 'Enter a 10-digit phone number.',
      customerEmail: !!form.customerEmail.trim() && !EMAIL_RE.test(form.customerEmail.trim()) && 'Enter a valid email address.',
      tariffId:      !form.tariffId && 'Choose a price plan.',
      pickup:        !form.pickup.trim() && 'Pickup location is required.',
      startAt:       !form.startAt && 'Pickup time is required.',
      endAt:         !!form.endAt && !!form.startAt && form.endAt < form.startAt && 'End time must be after the pickup time.',
    })) return
    setSaving(true)
    try {
      const body = { ...form, tariffId: Number(form.tariffId), startAt: fromLocalInput(form.startAt), endAt: fromLocalInput(form.endAt), discountValue: Number(form.discountValue) || 0 }
      const saved = editId ? await api.put<Booking>(`/travel/bookings/${editId}`, body) : await api.post<Booking>('/travel/bookings', body)
      setRows(l => editId ? l.map(x => x.id === saved.id ? saved : x) : [saved, ...l])
      setForm(null); onSuccess(`Booking ${saved.bookingNo} ${editId ? 'updated' : 'created'} — estimate ${INR(saved.estimatedTotal)}`)
    } catch (e) { onError(errMsg(e, 'Could not save the booking')) } finally { setSaving(false) }
  }

  // ── Actions ────────────────────────────────────────────────────────────────
  const [busy, setBusy] = useState(false)
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true)
    try { await fn(); onSuccess(msg); await load(); onChanged?.() } catch (e) { onError(errMsg(e, 'Could not update the booking')) } finally { setBusy(false) }
  }
  const [assign, setAssign] = useState<{ b: Booking; vehicleId: string; driverId: string; force: boolean } | null>(null)
  const assignFe = useFieldErrors(assign)
  const [clashes, setClashes] = useState<Clash[]>([])
  useEffect(() => {
    setClashes([])
    if (!assign || (!assign.vehicleId && !assign.driverId)) return
    const q = new URLSearchParams({ bookingId: String(assign.b.id), vehicleId: assign.vehicleId, driverId: assign.driverId })
    api.get<Clash[]>(`/travel/availability/check?${q}`).then(setClashes).catch(() => {})
  }, [assign?.b.id, assign?.vehicleId, assign?.driverId]) // eslint-disable-line react-hooks/exhaustive-deps
  const [fleet, setFleet] = useState<{ vehicles: Vehicle[]; drivers: Driver[] } | null>(null)
  const openAssign = async (b: Booking) => {
    setAssign({ b, vehicleId: b.vehicleId ? String(b.vehicleId) : '', driverId: b.driverId ? String(b.driverId) : '', force: false })
    if (!fleet && fleetOn) {
      try { const [vehicles, drivers] = await Promise.all([api.get<Vehicle[]>('/fleet/vehicles'), api.get<Driver[]>('/fleet/drivers')]); setFleet({ vehicles, drivers }) }
      catch (e) { onError(errMsg(e, 'Could not load the fleet')) }
    }
  }
  const [complete, setComplete] = useState<{ b: Booking; km: string; hours: string; tolls: string; parking: string; note: string } | null>(null)
  const openComplete = async (b: Booking) => {
    setComplete({ b, km: String(b.estKm || ''), hours: String(b.estHours || ''), tolls: '', parking: '', note: '' })
    if (b.fleetTripId) {
      try {
        const a = await api.get<{ km: number | null; hours: number | null; tripStatus: string | null }>(`/travel/bookings/${b.id}/actuals`)
        setComplete(c => c && c.b.id === b.id ? { ...c, km: a.km != null ? String(a.km) : c.km, hours: a.hours != null ? String(a.hours) : c.hours,
          note: a.tripStatus === 'Completed' ? `Filled from Fleet trip ${b.fleetTripNo}.` : `Fleet trip ${b.fleetTripNo} is ${a.tripStatus?.toLowerCase()} — enter the actuals.` } : c)
      } catch { /* keep estimates */ }
    }
  }
  const [cancel, setCancel] = useState<Booking | null>(null)
  const [detail, setDetail] = useState<Booking | null>(null)
  const [email, setEmail] = useState<Booking | null>(null)
  const [invoiceFor, setInvoiceFor] = useState<Booking | null>(null)
  const raiseInvoice = async (b: Booking) => {
    setBusy(true)
    try {
      const r = await api.post<{ sinvNo: string; status: string; advance: number }>(`/travel/bookings/${b.id}/invoice`, {})
      onSuccess(`Invoice ${r.sinvNo} created (${r.status}${r.advance > 0 && r.status !== 'Paid' ? `, advance ${INR(r.advance)} received` : ''})`)
      setInvoiceFor(null); setDetail(null); await load(); onChanged?.()
    } catch (e) { onError(errMsg(e, 'Could not create the invoice')) } finally { setBusy(false) }
  }
  const printBill = (b: Booking) => { if (!printHtml(cabBillHtml(b, companyName))) onError('Allow pop-ups to print') }
  const docTitle = (b: Booking) => b.status === 'Cancelled' ? 'Cancellation Note' : b.final ? 'Trip Bill' : 'Booking Confirmation'

  return (<>
    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder="Search booking, customer, phone, place, vehicle…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      <div className="coa-date-range">
        <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
        {/* Pickups can be upcoming, so future dates are allowed here — only From ≤ To is enforced */}
        <input type="date" className="coa-date-range-input" value={from} max={to || undefined} title="From pickup date" onChange={e => setFrom(orderFrom(e.target.value, to))}/>
        <span className="coa-date-range-sep">–</span>
        <input type="date" className="coa-date-range-input" value={to} min={from || undefined} title="To pickup date" onChange={e => setTo(orderTo(e.target.value, from))}/>
        {(from || to) && <button className="coa-date-range-clear" onClick={() => { setFrom(''); setTo('') }}><X size={11}/></button>}
      </div>
      <select className="coa-filter-select" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="All">All Statuses</option>{STATUSES.map(s => <option key={s}>{s}</option>)}
      </select>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} disabled={!tariffs.some(t => t.active)} title={tariffs.some(t => t.active) ? '' : 'Add a price plan first'} onClick={() => open()}><Plus size={14}/> New Booking</button>}
    </div>

    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Booking · Customer</th><th>Pickup</th><th>Route</th><th>Plan</th><th>Cab · Driver</th><th style={{ textAlign: 'right' }}>Amount</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
        <tbody>
          {paged.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : rows.length ? 'No bookings match.' : tariffs.length ? 'No bookings yet — click "New Booking".' : 'Add a price plan first (Price Plans), then take bookings.'}</td></tr>}
          {paged.map(b => (
            <tr key={b.id} style={{ cursor: 'pointer', ...(b.status === 'Cancelled' ? { opacity: 0.65 } : {}) }} onClick={() => setDetail(b)}>
              <td><CodeCell code={b.bookingNo} name={<>{b.customerName}{b.customerPhone && <span style={{ color: '#94a3b8', fontWeight: 400 }}> · {b.customerPhone}</span>}</>} strike={b.status === 'Cancelled'}/></td>
              <td style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}>{fmtDateTime(b.startAt)}{b.endAt && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>to {fmtDateTime(b.endAt)}</div>}</td>
              <td style={{ fontSize: '0.8rem', maxWidth: 240 }}><div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.pickup} → {b.dropoff || '…'}</div></td>
              <td><span className={`trv-type trv-type--${b.planType}`}>{PLAN_LABEL[b.planType]}</span><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{b.tariffName}</div></td>
              <td style={{ fontSize: '0.8rem' }}>{b.vehicleReg ? <><span className="coa-code">{b.vehicleReg}</span><div style={{ fontSize: '0.72rem', color: '#64748b' }}>{b.driverName ?? 'No driver'}{b.fleetTripNo ? ` · ${b.fleetTripNo}` : ''}</div></> : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
              <td style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {b.status === 'Cancelled' && Number(b.cancelCharge) > 0 ? INR(b.cancelCharge) : INR(b.finalTotal ?? b.estimatedTotal)}<div style={{ fontSize: '0.7rem', color: '#94a3b8', fontWeight: 400 }}>{b.status === 'Cancelled' ? (Number(b.cancelCharge) > 0 ? `charge · refund ${INR(b.refundAmount)}` : 'cancelled') : b.finalTotal != null ? 'final' : 'estimate'}{b.status !== 'Cancelled' && Number(b.advance) > 0 ? ` · adv ${INR(b.advance)}` : ''}</div>
                {b.invoiceNo && <span className="trv-inv-chip">{b.invoiceNo}</span>}
              </td>
              <td style={{ textAlign: 'center' }}><Badge s={b.status}/></td>
              <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                {canWrite && (b.status === 'Enquiry' || b.status === 'Confirmed') && <button className="coa-btn-edit" title="Edit" onClick={() => open(b)}><Pencil size={13}/></button>}
                {canWrite && b.status === 'Enquiry' && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Confirm" disabled={busy} onClick={() => void act(() => api.post(`/travel/bookings/${b.id}/confirm`, {}), `${b.bookingNo} confirmed`)}><Check size={13}/></button>}
                {canWrite && ['Enquiry', 'Confirmed', 'Assigned'].includes(b.status) && <button className="coa-btn-edit" style={{ color: '#2563eb' }} title={fleetOn ? (b.status === 'Assigned' ? 'Change cab / driver' : 'Assign cab & driver') : 'Install Fleet & Vehicle Tracking to assign cabs'} onClick={() => void openAssign(b)}><Car size={13}/></button>}
                {canWrite && (b.status === 'Confirmed' || b.status === 'Assigned') && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Complete & final bill" onClick={() => void openComplete(b)}><CheckCircle2 size={13}/></button>}
                {canWrite && ['Enquiry', 'Confirmed', 'Assigned'].includes(b.status) && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Cancel" onClick={() => setCancel(b)}><Ban size={13}/></button>}
                {canWrite && billable(b) && <button className="coa-btn-edit" style={{ color: '#4338ca' }} title="Create sales invoice" onClick={() => setInvoiceFor(b)}><FileText size={13}/></button>}
                <button className="coa-btn-edit" style={{ color: '#0891b2' }} title={`Print ${docTitle(b).toLowerCase()}`} onClick={() => printBill(b)}><Printer size={13}/></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={filtered.length} noun="booking" onPage={setPage}/>

    {/* New / edit booking */}
    {form && (
      <Modal title={editId ? 'Edit Booking' : 'New Cab Booking'} width={900} expandable onClose={() => !saving && setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : editId ? 'Update Booking' : form.status === 'Confirmed' ? 'Create Confirmed Booking' : 'Save Enquiry'}</button>
      </>}>
        <div className="trv-booking-form">
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            <label>Customer <span className="req">*</span><input maxLength={120} value={form.customerName} onChange={e => setForm({ ...form, customerName: e.target.value })} className={fe.cls('customerName')}/><FieldError msg={fe.errors.customerName}/></label>
            <label>Phone<PhoneInput className={fe.cls('customerPhone')} value={form.customerPhone} onChange={e => setForm({ ...form, customerPhone: e.target.value })}/><FieldError msg={fe.errors.customerPhone}/></label>
            <label className="coa-form-full">Price Plan <span className="req">*</span>
              <select value={form.tariffId} onChange={e => setForm({ ...form, tariffId: e.target.value })} className={fe.cls('tariffId')}>
                <option value="">Choose…</option>
                {activeTariffs.map(t => <option key={t.id} value={t.id}>{t.name} · {PLAN_LABEL[t.planType]} · {t.vehicleType}</option>)}
              </select><FieldError msg={fe.errors.tariffId}/></label>
            <label>Pickup <span className="req">*</span><input maxLength={200} value={form.pickup} onChange={e => setForm({ ...form, pickup: e.target.value })} placeholder="Chennai Airport, T1" className={fe.cls('pickup')}/><FieldError msg={fe.errors.pickup}/></label>
            <label>Drop<input maxLength={200} value={form.dropoff} onChange={e => setForm({ ...form, dropoff: e.target.value })} placeholder="Hotel / city"/></label>
            <label>Pickup Time <span className="req">*</span><input type="datetime-local" value={form.startAt} onChange={e => setForm({ ...form, startAt: e.target.value })} className={fe.cls('startAt')}/><FieldError msg={fe.errors.startAt}/></label>
            <label>Return / End Time{tariff && (tariff.planType === 'outstation' || tariff.planType === 'daily') ? '' : <small style={{ fontWeight: 400, color: '#94a3b8' }}> optional</small>}
              <input type="datetime-local" className={fe.cls('endAt')} value={form.endAt} onChange={e => setForm({ ...form, endAt: e.target.value })}/><FieldError msg={fe.errors.endAt}/></label>
            <label>Estimated Km<input type="number" min={0} value={form.estKm} onChange={e => setForm({ ...form, estKm: e.target.value })}/></label>
            {(!tariff || tariff.planType === 'local') && !form.endAt
              ? <label>Estimated Hours<input type="number" min={0} step="0.5" value={form.estHours} onChange={e => setForm({ ...form, estHours: e.target.value })}/></label>
              : <span/>}
            <label>Advance Received (₹)<input type="number" min={0} value={form.advance} onChange={e => setForm({ ...form, advance: e.target.value })}/></label>
            {!editId
              ? <label>Status<select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}><option>Enquiry</option><option>Confirmed</option></select></label>
              : <span/>}
            <DiscountPicker value={form} onChange={d => setForm({ ...form, ...d })}
              hint={form.couponCode ? (quote?.discount ? <span className="ok">✓ {quote.discountLabel} — {INR(quote.discount)} off</span> : quoteErr ? <span className="bad">{quoteErr}</span> : null) : null}/>
            <label className="coa-form-full">Email<input maxLength={160} className={fe.cls('customerEmail')} value={form.customerEmail} onChange={e => setForm({ ...form, customerEmail: e.target.value })}/><FieldError msg={fe.errors.customerEmail}/></label>
            <label className="coa-form-full">Notes<textarea maxLength={1000} rows={2} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="Flight no, luggage, special requests…"/></label>
          </div>
          <div>
            {quote ? <FareTable fare={quote} title={`Estimate · ${quote.days} day${quote.days > 1 ? 's' : ''}${quote.nights ? ` · ${quote.nights} night${quote.nights > 1 ? 's' : ''}` : ''}`}/>
              : <div className="trv-fare trv-fare-empty">{quoteErr || 'Choose a price plan and pickup time to see the fare.'}</div>}
            {quote && Number(form.advance) > 0 && <div className="trv-balance">Balance after advance: <b>{INR(quote.total - Number(form.advance))}</b></div>}
            {quote && <p className="trv-help" style={{ marginTop: 8 }}>Tolls and parking are added at cost when the trip is completed.</p>}
          </div>
        </div>
        <RecordInternalNotes path="travel/bookings" id={editId} party="customer" readOnly={!canWrite}/>
      </Modal>
    )}

    {/* Assign cab & driver */}
    {assign && (
      <Modal title={`Assign Cab · ${assign.b.bookingNo}`} width={520} onClose={() => !busy && setAssign(null)} footer={fleetOn ? <>
        <button className="coa-btn-outline" onClick={() => setAssign(null)} disabled={busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={busy} onClick={() => assignFe.validate({
          vehicleId: !assign.vehicleId && 'Choose a vehicle.',
          force:     clashes.length > 0 && !assign.force && 'The vehicle or driver is busy then — tick "Assign anyway" or pick another.',
        }) && void act(() => api.post(`/travel/bookings/${assign.b.id}/assign`, { vehicleId: Number(assign.vehicleId), driverId: assign.driverId ? Number(assign.driverId) : null, force: assign.force }), `${assign.b.bookingNo} assigned — fleet trip ready`).then(() => setAssign(null))}>{busy ? 'Saving…' : clashes.length ? 'Assign Anyway' : 'Assign'}</button>
      </> : <button className="coa-btn-outline" onClick={() => setAssign(null)}>Close</button>}>
        {!fleetOn ? (
          <p className="trv-help">Install <b>Fleet & Vehicle Tracking</b> from the Extensions marketplace to assign your vehicles and drivers — the booking then becomes a trip on the live map.</p>
        ) : !fleet ? <p className="coa-empty-row">Loading the fleet…</p> : (
          <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
            <p className="trv-help" style={{ margin: 0 }}>{assign.b.pickup} → {assign.b.dropoff || '…'} · {fmtDateTime(assign.b.startAt)} · needs a <b>{assign.b.vehicleType}</b></p>
            <label>Vehicle <span className="req">*</span>
              <select className={assignFe.cls('vehicleId')} value={assign.vehicleId} onChange={e => {
                const vid = e.target.value, d = fleet.drivers.find(x => String(x.vehicleId) === vid && x.status === 'Active')
                setAssign({ ...assign, vehicleId: vid, driverId: assign.driverId || (d ? String(d.id) : '') })
              }}>
                <option value="">Choose…</option>
                {fleet.vehicles.filter(v => v.status !== 'Inactive' && v.status !== 'Maintenance')
                  .sort((a, b) => Number(b.type === assign.b.vehicleType) - Number(a.type === assign.b.vehicleType))
                  .map(v => <option key={v.id} value={v.id}>{v.regNo} · {v.name || v.type} ({v.type}, {v.seats} seats){v.status === 'On Trip' ? ' — on a trip now' : ''}</option>)}
              </select><FieldError msg={assignFe.errors.vehicleId}/></label>
            <label>Driver
              <select value={assign.driverId} onChange={e => setAssign({ ...assign, driverId: e.target.value })}>
                <option value="">— None —</option>
                {fleet.drivers.filter(d => d.status !== 'Inactive').map(d => <option key={d.id} value={d.id}>{d.name}{d.status === 'Off Duty' ? ' (off duty)' : ''}</option>)}
              </select></label>
            {clashes.length > 0 && (
              <div className="trv-clash">
                <b><AlertTriangle size={13} style={{ verticalAlign: -2 }}/> Busy at that time</b>
                {clashes.map((c, i) => <span key={i}>The {c.who} is on <b>{c.ref}</b> ({c.label}) · {fmtDateTime(c.from)} – {fmtDateTime(c.to)}</span>)}
                <label className="trv-check" style={{ marginTop: 4 }}><input type="checkbox" checked={assign.force} onChange={e => setAssign({ ...assign, force: e.target.checked })}/> Assign anyway</label>
                <FieldError msg={assignFe.errors.force}/>
              </div>
            )}
            {assign.b.fleetTripNo && <p className="trv-help" style={{ margin: 0 }}>Fleet trip {assign.b.fleetTripNo} will be updated.</p>}
          </div>
        )}
      </Modal>
    )}

    {/* Complete with actuals */}
    {complete && (
      <Modal title={`Complete · ${complete.b.bookingNo}`} width={480} onClose={() => !busy && setComplete(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setComplete(null)} disabled={busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={busy} onClick={() => void act(() => api.post(`/travel/bookings/${complete.b.id}/complete`, {
          actualKm: Number(complete.km) || 0, actualHours: Number(complete.hours) || 0, tolls: Number(complete.tolls) || 0, parking: Number(complete.parking) || 0,
        }), `${complete.b.bookingNo} completed — final bill ready`).then(() => setComplete(null))}>{busy ? 'Saving…' : 'Complete & Bill'}</button>
      </>}>
        {complete.note && <p className="trv-help" style={{ marginTop: 0 }}>{complete.note}</p>}
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Actual Km<input type="number" min={0} value={complete.km} onChange={e => setComplete({ ...complete, km: e.target.value })}/></label>
          <label>Actual Hours<input type="number" min={0} step="0.25" value={complete.hours} onChange={e => setComplete({ ...complete, hours: e.target.value })}/></label>
          <label>Tolls (₹)<input type="number" min={0} value={complete.tolls} onChange={e => setComplete({ ...complete, tolls: e.target.value })}/></label>
          <label>Parking (₹)<input type="number" min={0} value={complete.parking} onChange={e => setComplete({ ...complete, parking: e.target.value })}/></label>
        </div>
        <p className="trv-help">The final fare uses the price plan as it was when booked ({complete.b.tariffName}). Estimate was {INR(complete.b.estimatedTotal)}.</p>
      </Modal>
    )}

    {cancel && (
      <CancelModal title={`Cancel ${cancel.bookingNo}`} busy={busy} advance={Number(cancel.advance)} onClose={() => setCancel(null)}
        message={<>Cancel the booking for <b>{cancel.customerName}</b> on {fmtDateTime(cancel.startAt)}?{cancel.fleetTripNo ? <> Fleet trip {cancel.fleetTripNo} is cancelled too if it hasn’t started.</> : null}</>}
        onConfirm={(reason, cancelCharge) => void act(() => api.post(`/travel/bookings/${cancel.id}/cancel`, { reason, cancelCharge }), `${cancel.bookingNo} cancelled${cancelCharge ? ` — refund ${INR(Math.max(0, Number(cancel.advance) - cancelCharge))}` : ''}`).then(() => setCancel(null))}/>
    )}

    {invoiceFor && (
      <Modal title={`Create Invoice · ${invoiceFor.bookingNo}`} width={460} onClose={() => !busy && setInvoiceFor(null)} zIndex={1050} footer={<>
        <button className="coa-btn-outline" onClick={() => setInvoiceFor(null)} disabled={busy}>Back</button>
        <button className="coa-btn-primary" disabled={busy} onClick={() => void raiseInvoice(invoiceFor)}>{busy ? 'Creating…' : 'Create Invoice'}</button>
      </>}>
        {(() => {
          const b = invoiceFor, amount = b.status === 'Completed' ? Number(b.finalTotal) : Number(b.cancelCharge), adv = Math.min(Number(b.advance), amount)
          return (<div className="trv-detail coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            <div><span>Customer</span><b>{b.customerName}<br/><small>matched by phone / name, or added to Customers</small></b></div>
            <div><span>Bill for</span><b>{b.status === 'Completed' ? 'Trip fare + tolls / parking' : 'Cancellation charge'}</b></div>
            <div><span>Invoice total</span><b>{INR(amount)}</b></div>
            <div><span>Advance applied</span><b>{INR(adv)}</b></div>
            <p className="trv-help coa-form-full">{adv >= amount - 0.01 ? 'Fully paid by the advance — the invoice is created as Paid.' : `Created as Posted with ${INR(amount - adv)} due${adv > 0 ? '; the advance is booked as a receipt' : ''}. It appears in Sales → Invoices and the ledger.`}</p>
          </div>)
        })()}
      </Modal>
    )}

    {email && (
      <EmailDocumentDialog title={docTitle(email)} docType="travel_booking" docNo={email.bookingNo} companyName={companyName}
        to={email.customerEmail || undefined} party={email.customerEmail ? undefined : { kind: 'customer', name: email.customerName }}
        summary={`for ${email.pickup}${email.dropoff ? ` → ${email.dropoff}` : ''} on ${fmtDateTime(email.startAt)}`}
        getAttachmentHtml={() => cabBillHtml(email, companyName)} onClose={() => setEmail(null)} onSent={m => onSuccess(m)}/>
    )}

    {/* Detail */}
    {detail && (() => {
      const fare = detail.final ?? detail.estimate?.fare
      const total = detail.finalTotal ?? detail.estimatedTotal
      return (
        <Modal title={`Booking ${detail.bookingNo}`} width={760} onClose={() => setDetail(null)} footer={<>
          <div className="trv-doc-actions">
            <button className="coa-btn-outline" onClick={() => printBill(detail)}><Printer size={13}/> Print {docTitle(detail)}</button>
            <button className="coa-btn-outline" onClick={() => setEmail(detail)}><Mail size={13}/> Email</button>
            {canWrite && billable(detail) && <button className="coa-btn-outline" style={{ color: '#4338ca', borderColor: '#c7d2fe' }} onClick={() => setInvoiceFor(detail)}><FileText size={13}/> Create Invoice</button>}
          </div>
          <button className="coa-btn-outline" onClick={() => setDetail(null)}>Close</button>
        </>}>
          <div className="trv-booking-form">
            <div className="coa-form-grid trv-detail" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
              <div><span>Status</span><b><Badge s={detail.status}/></b></div>
              <div><span>Customer</span><b>{detail.customerName}<br/><small>{[detail.customerPhone, detail.customerEmail].filter(Boolean).join(' · ')}</small></b></div>
              <div><span>Pickup</span><b>{detail.pickup}<br/><small>{fmtDateTime(detail.startAt)}</small></b></div>
              <div><span>Drop</span><b>{detail.dropoff || '—'}{detail.endAt && <><br/><small>{fmtDateTime(detail.endAt)}</small></>}</b></div>
              <div><span>Plan</span><b>{detail.tariffName}<br/><small>{PLAN_LABEL[detail.planType]} · {detail.vehicleType}</small></b></div>
              <div><span>Cab · Driver</span><b>{detail.vehicleReg ?? '—'} · {detail.driverName ?? '—'}{detail.fleetTripNo && <><br/><small>Fleet trip {detail.fleetTripNo} ({detail.fleetTripStatus})</small></>}</b></div>
              <div><span>{detail.finalTotal != null ? 'Actuals' : 'Estimate'}</span><b>{detail.finalTotal != null ? `${detail.actualKm} km · ${detail.actualHours} h` : `${detail.estKm} km${detail.estHours ? ` · ${detail.estHours} h` : ''}`}</b></div>
              <div><span>Booked by</span><b>{detail.createdBy}</b></div>
              {detail.couponCode && <div><span>Coupon</span><b>{detail.couponCode}</b></div>}
              {Number(detail.driverPayout) > 0 && <div><span>Driver payout</span><b>{INR(detail.driverPayout)}</b></div>}
              {detail.status === 'Cancelled' && <div><span>Cancellation</span><b>Charge {INR(detail.cancelCharge)} · Refund {INR(detail.refundAmount)}</b></div>}
              {detail.invoiceNo && <div><span>Invoice</span><b>{detail.invoiceNo}</b></div>}
              {detail.notes && <div className="coa-form-full"><span>Notes</span><b style={{ fontWeight: 500, whiteSpace: 'pre-line' }}>{detail.notes}</b></div>}
            </div>
            <div>
              {fare && <FareTable fare={fare} title={detail.final ? 'Final bill' : 'Estimate'}/>}
              <div className="trv-balance">Advance {INR(detail.advance)} · Balance due <b>{INR(Math.max(0, total - detail.advance))}</b></div>
            </div>
          </div>
        </Modal>
      )
    })()}
  </>)
}
