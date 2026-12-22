/** Tours & Travel → Tour Packages: packages with a day-by-day itinerary, and package bookings (discount / coupon, cancellation charge, invoice, voucher) */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Pencil, Trash2, Check, CheckCircle2, Ban, Ticket, Printer, Mail, FileText } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone } from '../shared/fieldErrors'
import { docAccent } from '../../services/docTemplates'
import { Badge, CodeCell, INR, Modal, Pagination, CancelModal, DiscountPicker, NO_DISCOUNT, Segmented, errMsg, fmtDate } from './travelUi'
import { printHtml, tourVoucherHtml } from './travelDocs'
import EmailDocumentDialog from '../shared/EmailDocumentDialog'
import PhoneInput from '../shared/PhoneInput'
import { usePageSize } from '../shared/tableUtils'

type Day = { day: number; title: string; details: string }
export type Pkg = {
  id: number; code: string; name: string; destination: string; days: number; nights: number; priceAdult: number; priceChild: number; gstPct: number
  inclusions: string; exclusions: string; itinerary: Day[]; active: boolean
}
type PkgBooking = {
  id: number; bookingNo: string; packageId: number | null; packageName: string; customerName: string; customerPhone: string; customerEmail: string
  travelDate: string; adults: number; children: number; priceAdult: number; priceChild: number; subtotal: number; gstAmount: number; total: number
  advance: number; status: 'Enquiry' | 'Confirmed' | 'Completed' | 'Cancelled'; notes: string; createdBy: string
  discountAmount: number; couponCode: string; cancelCharge: number; refundAmount: number; invoiceId: number | null; invoiceNo: string
}
const billable = (b: PkgBooking) => !b.invoiceNo && (b.status === 'Confirmed' || b.status === 'Completed' || (b.status === 'Cancelled' && Number(b.cancelCharge) > 0))

const blankPkg = { code: '', name: '', destination: '', days: '3', nights: '2', priceAdult: '', priceChild: '', gstPct: '5', inclusions: '', exclusions: '', active: true, itinerary: [] as { title: string; details: string }[] }
const blankBk = { packageId: '', customerName: '', customerPhone: '', customerEmail: '', travelDate: '', adults: '2', children: '0', advance: '', status: 'Enquiry', notes: '', ...NO_DISCOUNT }
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

type Props = { canWrite: boolean; companyName: string; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function TourPackages({ canWrite, companyName, onSuccess, onError }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [view, setView] = useState<'packages' | 'bookings'>('packages')
  const [pkgs, setPkgs] = useState<Pkg[]>([])
  const [bookings, setBookings] = useState<PkgBooking[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('All')
  const [page, setPage] = useState(1)

  const load = () => Promise.all([api.get<Pkg[]>('/travel/packages'), api.get<PkgBooking[]>('/travel/package-bookings')])
    .then(([p, b]) => { setPkgs(p); setBookings(b) }).catch(e => onError(errMsg(e, 'Could not load tour packages'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  useEffect(() => { setPage(1); setSearch(''); setStatus('All') }, [view])

  const q = search.trim().toLowerCase()
  const fPkgs = useMemo(() => pkgs.filter(p => (status === 'All' || (status === 'Active') === p.active) && (!q || [p.code, p.name, p.destination].some(s => s.toLowerCase().includes(q)))), [pkgs, status, q])
  const fBks = useMemo(() => bookings.filter(b => (status === 'All' || b.status === status) && (!q || [b.bookingNo, b.customerName, b.customerPhone, b.packageName].some(s => s.toLowerCase().includes(q)))), [bookings, status, q])
  const list = view === 'packages' ? fPkgs : fBks
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const slice = <T,>(l: T[]) => l.slice((page - 1) * pageSize, page * pageSize)

  // ── Package form ────────────────────────────────────────────────────────────
  const [pForm, setPForm] = useState<typeof blankPkg | null>(null)
  const [pEdit, setPEdit] = useState<number | null>(null)
  const pFe = useFieldErrors(pForm)
  const [saving, setSaving] = useState(false)
  const openPkg = (p?: Pkg) => {
    setPEdit(p?.id ?? null)
    setPForm(p ? { code: p.code, name: p.name, destination: p.destination, days: String(p.days), nights: String(p.nights), priceAdult: String(p.priceAdult), priceChild: String(p.priceChild),
      gstPct: String(p.gstPct), inclusions: p.inclusions, exclusions: p.exclusions, active: p.active, itinerary: p.itinerary.map(d => ({ title: d.title, details: d.details })) }
      : { ...blankPkg, itinerary: [{ title: '', details: '' }, { title: '', details: '' }, { title: '', details: '' }] })
  }
  // Keep one itinerary row per day
  const setDays = (v: string) => {
    if (!pForm) return
    const n = Math.max(1, Math.min(60, Number(v) || 1))
    const it = [...pForm.itinerary]
    while (it.length < n) it.push({ title: '', details: '' })
    setPForm({ ...pForm, days: v, nights: String(Math.max(0, n - 1)), itinerary: it.slice(0, n), ...(followCode() ? { code: pkgCode(pForm.name, v) } : {}) })
  }
  // A new package's code follows its name and days until it is typed over
  const pkgCode = (name: string, days: string) => {
    const word = (name.toUpperCase().match(/[A-Z]+/)?.[0] ?? '').slice(0, 6)
    if (!word) return ''
    const base = `${word}${Number(days) || ''}`
    const taken = new Set(pkgs.map(p => p.code.toUpperCase()))
    if (!taken.has(base)) return base
    for (let n = 2; n < 100; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
    return base
  }
  const followCode = () => !!pForm && !pEdit && (!pForm.code || pForm.code === pkgCode(pForm.name, pForm.days))
  const savePkg = async () => {
    if (!pForm) return
    if (!pFe.validate({
      code: !pForm.code.trim() && 'Package code is required.',
      name: !pForm.name.trim() && 'Package name is required.',
    })) return
    setSaving(true)
    try {
      const saved = pEdit ? await api.put<Pkg>(`/travel/packages/${pEdit}`, pForm) : await api.post<Pkg>('/travel/packages', pForm)
      setPkgs(l => pEdit ? l.map(x => x.id === saved.id ? saved : x) : [...l, saved])
      setPForm(null); onSuccess(`Package ${saved.code} ${pEdit ? 'updated' : 'added'}`)
    } catch (e) { onError(errMsg(e, 'Could not save the package')) } finally { setSaving(false) }
  }
  const [confirmDelete, setConfirmDelete] = useState<Pkg | null>(null)
  const removePkg = async (p: Pkg) => {
    try { await api.delete(`/travel/packages/${p.id}`); setPkgs(l => l.filter(x => x.id !== p.id)); onSuccess(`${p.code} deleted`) }
    catch (e) { onError(errMsg(e, 'Could not delete')) } finally { setConfirmDelete(null) }
  }

  // ── Package booking form ────────────────────────────────────────────────────
  const [bForm, setBForm] = useState<typeof blankBk | null>(null)
  const bFe = useFieldErrors(bForm)
  const pkgOf = (id: string | number | null) => pkgs.find(p => String(p.id) === String(id))
  const bPkg = pkgOf(bForm?.packageId ?? null)
  const bSubtotal = bPkg && bForm ? (Number(bForm.adults) || 0) * bPkg.priceAdult + (Number(bForm.children) || 0) * bPkg.priceChild : 0
  // Discount preview: manual here, a coupon is checked by the server
  const [coupon, setCoupon] = useState<{ code: string; discount: number; label: string } | { code: string; error: string } | null>(null)
  useEffect(() => {
    const code = bForm?.couponCode ?? ''
    if (!code || !bSubtotal) { setCoupon(null); return }
    const t = setTimeout(() => {
      api.post<{ discount: number; label: string }>('/travel/coupons/check', { code, scope: 'tour', amount: bSubtotal, on: bForm?.travelDate || undefined })
        .then(r => setCoupon({ code, discount: r.discount, label: r.label })).catch(e => setCoupon({ code, error: errMsg(e, 'Coupon not valid') }))
    }, 350)
    return () => clearTimeout(t)
  }, [bForm?.couponCode, bSubtotal, bForm?.travelDate]) // eslint-disable-line react-hooks/exhaustive-deps
  const bDiscount = !bForm ? 0 : bForm.couponCode ? (coupon && 'discount' in coupon ? coupon.discount : 0)
    : bForm.discountType === 'pct' ? Math.round(bSubtotal * Math.min(100, Number(bForm.discountValue) || 0)) / 100
    : bForm.discountType === 'flat' ? Math.min(bSubtotal, Number(bForm.discountValue) || 0) : 0
  const bGst = bPkg ? Math.round((bSubtotal - bDiscount) * bPkg.gstPct) / 100 : 0
  const saveBk = async () => {
    if (!bForm) return
    if (!bFe.validate({
      packageId:     !bForm.packageId && 'Choose a package.',
      customerName:  !bForm.customerName.trim() && 'Customer name is required.',
      customerPhone: !!bForm.customerPhone.trim() && !isPhone(bForm.customerPhone.trim()) && 'Enter a 10-digit phone number.',
      customerEmail: !!bForm.customerEmail.trim() && !EMAIL_RE.test(bForm.customerEmail.trim()) && 'Enter a valid email address.',
      travelDate:    !bForm.travelDate && 'Travel date is required.',
      adults:        !(Number(bForm.adults) >= 1) && 'At least one adult.',
    })) return
    setSaving(true)
    try {
      const saved = await api.post<PkgBooking>('/travel/package-bookings', { ...bForm, packageId: Number(bForm.packageId), discountValue: Number(bForm.discountValue) || 0 })
      setBookings(l => [saved, ...l]); setBForm(null); setView('bookings')
      onSuccess(`Tour booking ${saved.bookingNo} created — ${INR(saved.total)}`)
    } catch (e) { onError(errMsg(e, 'Could not save the booking')) } finally { setSaving(false) }
  }
  const [busy, setBusy] = useState(false)
  const move = async (b: PkgBooking, next: string, extra: Record<string, unknown> = {}) => {
    setBusy(true)
    try { const saved = await api.post<PkgBooking>(`/travel/package-bookings/${b.id}/status`, { status: next, ...extra }); setBookings(l => l.map(x => x.id === saved.id ? saved : x)); onSuccess(`${b.bookingNo} ${next.toLowerCase()}`) }
    catch (e) { onError(errMsg(e, 'Could not update the booking')) } finally { setBusy(false) }
  }
  const [cancel, setCancel] = useState<PkgBooking | null>(null)
  const [email, setEmail] = useState<PkgBooking | null>(null)
  const [invoiceFor, setInvoiceFor] = useState<PkgBooking | null>(null)
  const voucher = (b: PkgBooking) => tourVoucherHtml(b, pkgOf(b.packageId) ?? null, companyName)
  const raiseInvoice = async (b: PkgBooking) => {
    setBusy(true)
    try {
      const r = await api.post<{ sinvNo: string; status: string }>(`/travel/package-bookings/${b.id}/invoice`, {})
      onSuccess(`Invoice ${r.sinvNo} created (${r.status})`); setInvoiceFor(null); await load()
    } catch (e) { onError(errMsg(e, 'Could not create the invoice')) } finally { setBusy(false) }
  }
  const [viewPkg, setViewPkg] = useState<Pkg | null>(null)

  /** Printable itinerary for the customer */
  const printItinerary = (p: Pkg, b?: PkgBooking) => {
    const w = window.open('', '_blank', 'width=900,height=700')
    if (!w) return
    const list = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean).map(x => `<li>${esc(x)}</li>`).join('')
    w.document.write(`<html><head><title>${esc(p.name)}</title><style>body{font-family:'Segoe UI',Arial,sans-serif;font-size:12.5px;color:#0f172a;margin:28px}h1{margin:0;font-size:20px}h2{font-size:14px;margin:18px 0 6px;color:${docAccent()}}.co{font-size:12px;color:#475569;text-transform:uppercase;letter-spacing:.05em}.meta{margin:6px 0 0;color:#334155}.day{display:flex;gap:12px;margin:8px 0;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px}.day b{flex:0 0 52px;color:${docAccent()}}.cols{display:flex;gap:24px}.cols div{flex:1}ul{margin:4px 0;padding-left:18px}.price{margin-top:14px;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px}</style></head><body>
      <div class="co">${esc(companyName)}</div><h1>${esc(p.name)}</h1>
      <p class="meta">${esc(p.destination)} · ${p.days} days / ${p.nights} nights${b ? ` · Travel date ${fmtDate(b.travelDate)} · ${b.adults} adult${b.adults > 1 ? 's' : ''}${b.children ? ` + ${b.children} child${b.children > 1 ? 'ren' : ''}` : ''} · ${esc(b.customerName)} (${esc(b.bookingNo)})` : ''}</p>
      <h2>Itinerary</h2>${p.itinerary.map(d => `<div class="day"><b>Day ${d.day}</b><div><strong>${esc(d.title)}</strong>${d.details ? `<div>${esc(d.details).replace(/\n/g, '<br>')}</div>` : ''}</div></div>`).join('')}
      <div class="cols"><div><h2>Inclusions</h2><ul>${list(p.inclusions) || '<li>—</li>'}</ul></div><div><h2>Exclusions</h2><ul>${list(p.exclusions) || '<li>—</li>'}</ul></div></div>
      <div class="price">${b ? `Total <b>${INR(b.total)}</b> (incl. GST ${INR(b.gstAmount)}) · Advance ${INR(b.advance)} · Balance <b>${INR(b.total - b.advance)}</b>` : `Price per adult <b>${INR(p.priceAdult)}</b> · per child <b>${INR(p.priceChild)}</b> + GST ${p.gstPct}%`}</div>
      </body></html>`)
    w.document.close(); w.print()
  }

  return (<>
    <Segmented value={view} onChange={setView} options={[
      { key: 'packages', label: 'Packages', count: pkgs.length },
      { key: 'bookings', label: 'Tour Bookings', count: bookings.filter(b => b.status === 'Enquiry' || b.status === 'Confirmed').length },
    ]}/>

    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder={view === 'packages' ? 'Search code, package, destination…' : 'Search booking, customer, package…'} value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
      </div>
      <select className="coa-filter-select" value={status} onChange={e => { setStatus(e.target.value); setPage(1) }}>
        <option value="All">All Statuses</option>
        {(view === 'packages' ? ['Active', 'Inactive'] : ['Enquiry', 'Confirmed', 'Completed', 'Cancelled']).map(s => <option key={s}>{s}</option>)}
      </select>
      {canWrite && view === 'packages' && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => openPkg()}><Plus size={14}/> New Package</button>}
      {canWrite && view === 'bookings' && <button className="coa-btn-primary" style={{ flexShrink: 0 }} disabled={!pkgs.some(p => p.active)} onClick={() => setBForm({ ...blankBk })}><Plus size={14}/> New Tour Booking</button>}
    </div>

    <div className="coa-table-wrap">
      <table className="coa-table">
        {view === 'packages' ? (<>
          <thead><tr><th>Code · Package</th><th>Destination</th><th>Duration</th><th style={{ textAlign: 'right' }}>Adult</th><th style={{ textAlign: 'right' }}>Child</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
          <tbody>
            {fPkgs.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : pkgs.length ? 'No packages match.' : 'No tour packages yet.'}</td></tr>}
            {slice(fPkgs).map(p => (
              <tr key={p.id} style={{ cursor: 'pointer', opacity: p.active ? 1 : 0.6 }} onClick={() => setViewPkg(p)}>
                <td><CodeCell code={p.code} name={p.name}/></td>
                <td style={{ fontSize: '0.8rem' }}>{p.destination || '—'}</td>
                <td style={{ fontSize: '0.8rem' }}>{p.days}D / {p.nights}N</td>
                <td style={{ textAlign: 'right' }}>{INR(p.priceAdult)}</td>
                <td style={{ textAlign: 'right', color: '#64748b' }}>{INR(p.priceChild)}</td>
                <td style={{ textAlign: 'center' }}><Badge s={p.active ? 'Active' : 'Inactive'}/></td>
                <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                  <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="Print itinerary" onClick={() => printItinerary(p)}><Printer size={13}/></button>
                  {canWrite && p.active && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Book this package" onClick={() => setBForm({ ...blankBk, packageId: String(p.id) })}><Ticket size={13}/></button>}
                  {canWrite && <button className="coa-btn-edit" title="Edit" onClick={() => openPkg(p)}><Pencil size={13}/></button>}
                  {canWrite && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setConfirmDelete(p)}><Trash2 size={13}/></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </>) : (<>
          <thead><tr><th>Booking · Customer</th><th>Package</th><th>Travel Date</th><th>Pax</th><th style={{ textAlign: 'right' }}>Total</th><th style={{ textAlign: 'right' }}>Balance</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
          <tbody>
            {fBks.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : bookings.length ? 'No bookings match.' : 'No tour bookings yet.'}</td></tr>}
            {slice(fBks).map(b => (
              <tr key={b.id} style={b.status === 'Cancelled' ? { opacity: 0.65 } : undefined}>
                <td><CodeCell code={b.bookingNo} name={<>{b.customerName}{b.customerPhone && <span style={{ color: '#94a3b8', fontWeight: 400 }}> · {b.customerPhone}</span>}</>} strike={b.status === 'Cancelled'}/></td>
                <td style={{ fontSize: '0.8rem' }}>{b.packageName}</td>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{fmtDate(b.travelDate)}</td>
                <td style={{ fontSize: '0.8rem' }}>{b.adults} A{b.children ? ` + ${b.children} C` : ''}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(b.total)}{Number(b.discountAmount) > 0 && <div style={{ fontSize: '0.7rem', color: '#047857', fontWeight: 500 }}>{b.couponCode || 'discount'} −{INR(b.discountAmount)}</div>}{b.invoiceNo && <div><span className="trv-inv-chip">{b.invoiceNo}</span></div>}</td>
                <td style={{ textAlign: 'right', color: b.status === 'Cancelled' ? '#64748b' : b.total - b.advance > 0 ? '#b45309' : '#047857' }}>{b.status === 'Cancelled' ? <span style={{ fontSize: '0.75rem' }}>refund {INR(b.refundAmount)}</span> : INR(Math.max(0, b.total - b.advance))}</td>
                <td style={{ textAlign: 'center' }}><Badge s={b.status}/></td>
                <td className="coa-actions" style={{ justifyContent: 'center' }}>
                  <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="Print tour voucher" onClick={() => { if (!printHtml(voucher(b))) onError('Allow pop-ups to print') }}><Printer size={13}/></button>
                  <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="Email voucher" onClick={() => setEmail(b)}><Mail size={13}/></button>
                  {canWrite && billable(b) && <button className="coa-btn-edit" style={{ color: '#4338ca' }} title="Create sales invoice" onClick={() => setInvoiceFor(b)}><FileText size={13}/></button>}
                  {canWrite && b.status === 'Enquiry' && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Confirm" disabled={busy} onClick={() => void move(b, 'Confirmed')}><Check size={13}/></button>}
                  {canWrite && b.status === 'Confirmed' && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Mark completed" disabled={busy} onClick={() => void move(b, 'Completed')}><CheckCircle2 size={13}/></button>}
                  {canWrite && (b.status === 'Enquiry' || b.status === 'Confirmed') && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Cancel" onClick={() => setCancel(b)}><Ban size={13}/></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </>)}
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun={view === 'packages' ? 'package' : 'booking'} onPage={setPage}/>

    {/* Package form */}
    {pForm && (
      <Modal title={pEdit ? 'Edit Tour Package' : 'New Tour Package'} width={860} expandable onClose={() => !saving && setPForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setPForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" onClick={() => void savePkg()} disabled={saving}>{saving ? 'Saving…' : pEdit ? 'Update' : 'Add Package'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>
          <label>Code <span className="req">*</span><input maxLength={20} value={pForm.code} onChange={e => setPForm({ ...pForm, code: e.target.value.toUpperCase() })} placeholder="OOTY3" className={pFe.cls('code')}/><FieldError msg={pFe.errors.code}/></label>
          <label style={{ gridColumn: 'span 2' }}>Package Name <span className="req">*</span><input maxLength={120} value={pForm.name} onChange={e => setPForm({ ...pForm, name: e.target.value, ...(followCode() ? { code: pkgCode(e.target.value, pForm.days) } : {}) })} placeholder="Ooty & Coonoor Getaway" className={pFe.cls('name')}/><FieldError msg={pFe.errors.name}/></label>
          <label>Destination<input maxLength={120} value={pForm.destination} onChange={e => setPForm({ ...pForm, destination: e.target.value })}/></label>
          <label>Days<input type="number" min={1} max={60} value={pForm.days} onChange={e => setDays(e.target.value)}/></label>
          <label>Nights<input type="number" min={0} max={60} value={pForm.nights} onChange={e => setPForm({ ...pForm, nights: e.target.value })}/></label>
          <label>Price / Adult (₹)<input type="number" min={0} value={pForm.priceAdult} onChange={e => setPForm({ ...pForm, priceAdult: e.target.value })}/></label>
          <label>Price / Child (₹)<input type="number" min={0} value={pForm.priceChild} onChange={e => setPForm({ ...pForm, priceChild: e.target.value })}/></label>
          <label>GST %<input type="number" min={0} max={28} value={pForm.gstPct} onChange={e => setPForm({ ...pForm, gstPct: e.target.value })}/></label>
          <label>Status<select value={pForm.active ? 'Active' : 'Inactive'} onChange={e => setPForm({ ...pForm, active: e.target.value === 'Active' })}><option>Active</option><option>Inactive</option></select></label>
        </div>
        <div style={{ marginTop: '0.9rem' }}>
          <strong style={{ fontSize: '0.8rem', color: '#334155' }}>Day-by-day Itinerary</strong>
          <div className="trv-itin">
            {pForm.itinerary.map((d, i) => (
              <div key={i} className="trv-itin-day">
                <span className="trv-itin-no">Day {i + 1}</span>
                <div className="trv-itin-fields">
                  <input maxLength={255} className="po-item-input" placeholder="Title, e.g. Chennai → Ooty" value={d.title} onChange={e => setPForm({ ...pForm, itinerary: pForm.itinerary.map((x, j) => j === i ? { ...x, title: e.target.value } : x) })}/>
                  <textarea maxLength={2000} className="po-item-input" rows={2} placeholder="Plan for the day: sightseeing, meals, hotel…" value={d.details} onChange={e => setPForm({ ...pForm, itinerary: pForm.itinerary.map((x, j) => j === i ? { ...x, details: e.target.value } : x) })}/>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)', marginTop: '0.75rem' }}>
          <label>Inclusions <small style={{ fontWeight: 400, color: '#94a3b8' }}>one per line</small><textarea maxLength={3000} rows={4} value={pForm.inclusions} onChange={e => setPForm({ ...pForm, inclusions: e.target.value })} placeholder={'Hotel (2 nights)\nBreakfast\nAC cab for sightseeing'}/></label>
          <label>Exclusions <small style={{ fontWeight: 400, color: '#94a3b8' }}>one per line</small><textarea maxLength={3000} rows={4} value={pForm.exclusions} onChange={e => setPForm({ ...pForm, exclusions: e.target.value })} placeholder={'Lunch & dinner\nEntry tickets'}/></label>
        </div>
      </Modal>
    )}

    {/* Package booking form */}
    {bForm && (
      <Modal title="New Tour Booking" width={720} expandable onClose={() => !saving && setBForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setBForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" onClick={() => void saveBk()} disabled={saving}>{saving ? 'Saving…' : 'Create Booking'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <label className="coa-form-full">Package <span className="req">*</span>
            <select value={bForm.packageId} onChange={e => setBForm({ ...bForm, packageId: e.target.value })} className={bFe.cls('packageId')}>
              <option value="">Choose…</option>{pkgs.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.code} · {p.name} ({p.days}D/{p.nights}N)</option>)}
            </select><FieldError msg={bFe.errors.packageId}/></label>
          <label>Customer <span className="req">*</span><input maxLength={120} value={bForm.customerName} onChange={e => setBForm({ ...bForm, customerName: e.target.value })} className={bFe.cls('customerName')}/><FieldError msg={bFe.errors.customerName}/></label>
          <label>Phone<PhoneInput className={bFe.cls('customerPhone')} value={bForm.customerPhone} onChange={e => setBForm({ ...bForm, customerPhone: e.target.value })}/><FieldError msg={bFe.errors.customerPhone}/></label>
          <label>Email<input maxLength={160} className={bFe.cls('customerEmail')} value={bForm.customerEmail} onChange={e => setBForm({ ...bForm, customerEmail: e.target.value })}/><FieldError msg={bFe.errors.customerEmail}/></label>
          <label>Travel Date <span className="req">*</span><input type="date" value={bForm.travelDate} onChange={e => setBForm({ ...bForm, travelDate: e.target.value })} className={bFe.cls('travelDate')}/><FieldError msg={bFe.errors.travelDate}/></label>
          <label>Adults<input type="number" min={1} className={bFe.cls('adults')} value={bForm.adults} onChange={e => setBForm({ ...bForm, adults: e.target.value })}/><FieldError msg={bFe.errors.adults}/></label>
          <label>Children<input type="number" min={0} value={bForm.children} onChange={e => setBForm({ ...bForm, children: e.target.value })}/></label>
          <label>Advance (₹)<input type="number" min={0} value={bForm.advance} onChange={e => setBForm({ ...bForm, advance: e.target.value })}/></label>
          <label>Status<select value={bForm.status} onChange={e => setBForm({ ...bForm, status: e.target.value })}><option>Enquiry</option><option>Confirmed</option></select></label>
          <DiscountPicker value={bForm} onChange={d => setBForm({ ...bForm, ...d })}
            hint={bForm.couponCode && coupon ? ('error' in coupon ? <span className="bad">{coupon.error}</span> : <span className="ok">✓ {coupon.label} — {INR(coupon.discount)} off</span>) : null}/>
          <label className="coa-form-full">Notes<textarea maxLength={1000} rows={2} value={bForm.notes} onChange={e => setBForm({ ...bForm, notes: e.target.value })} placeholder="Room preference, pickup point, special requests…"/></label>
        </div>
        {bPkg && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.2rem', fontSize: '0.83rem', color: '#475569', marginTop: '0.6rem' }}>
            <span>{Number(bForm.adults) || 0} × {INR(bPkg.priceAdult)}{Number(bForm.children) ? ` + ${bForm.children} × ${INR(bPkg.priceChild)}` : ''} = {INR(bSubtotal)}</span>
            {bDiscount > 0 && <span style={{ color: '#047857' }}>Discount: − {INR(bDiscount)}</span>}
            <span style={{ color: '#0891b2' }}>GST {bPkg.gstPct}%: + {INR(bGst)}</span>
            <strong style={{ fontSize: '0.9rem', color: '#1e293b', borderTop: '1px solid #e2e8f0', paddingTop: '0.3rem' }}>Total: {INR(bSubtotal - bDiscount + bGst)}</strong>
            {Number(bForm.advance) > 0 && <span>Balance after advance: {INR(bSubtotal - bDiscount + bGst - Number(bForm.advance))}</span>}
          </div>
        )}
      </Modal>
    )}

    {/* Package view */}
    {viewPkg && (
      <Modal title={`${viewPkg.code} · ${viewPkg.name}`} width={760} onClose={() => setViewPkg(null)} footer={<>
        <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }} onClick={() => printItinerary(viewPkg)}><Printer size={13}/> Print Itinerary</button>
        <button className="coa-btn-outline" onClick={() => setViewPkg(null)}>Close</button>
      </>}>
        <p className="trv-help" style={{ marginTop: 0 }}>{viewPkg.destination} · {viewPkg.days} days / {viewPkg.nights} nights · {INR(viewPkg.priceAdult)} per adult · {INR(viewPkg.priceChild)} per child + GST {viewPkg.gstPct}%</p>
        <div className="trv-itin">
          {viewPkg.itinerary.length === 0 && <p className="trv-help">No itinerary added yet.</p>}
          {viewPkg.itinerary.map(d => (
            <div key={d.day} className="trv-itin-day"><span className="trv-itin-no">Day {d.day}</span><div><b style={{ fontSize: '0.85rem' }}>{d.title}</b><div style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'pre-line' }}>{d.details}</div></div></div>
          ))}
        </div>
        <div className="coa-form-grid trv-detail" style={{ gridTemplateColumns: 'repeat(2,1fr)', marginTop: '0.75rem' }}>
          <div><span>Inclusions</span><b style={{ fontWeight: 500, whiteSpace: 'pre-line' }}>{viewPkg.inclusions || '—'}</b></div>
          <div><span>Exclusions</span><b style={{ fontWeight: 500, whiteSpace: 'pre-line' }}>{viewPkg.exclusions || '—'}</b></div>
        </div>
      </Modal>
    )}

    {cancel && (
      <CancelModal title={`Cancel ${cancel.bookingNo}`} busy={busy} advance={Number(cancel.advance)} onClose={() => setCancel(null)}
        message={<>Cancel <b>{cancel.customerName}</b>’s booking of {cancel.packageName} on {fmtDate(cancel.travelDate)}?</>}
        onConfirm={(reason, cancelCharge) => void move(cancel, 'Cancelled', { reason, cancelCharge }).then(() => setCancel(null))}/>
    )}
    {invoiceFor && (
      <Modal title={`Create Invoice · ${invoiceFor.bookingNo}`} width={460} onClose={() => !busy && setInvoiceFor(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setInvoiceFor(null)} disabled={busy}>Back</button>
        <button className="coa-btn-primary" disabled={busy} onClick={() => void raiseInvoice(invoiceFor)}>{busy ? 'Creating…' : 'Create Invoice'}</button>
      </>}>
        {(() => {
          const b = invoiceFor, amount = b.status === 'Cancelled' ? Number(b.cancelCharge) : Number(b.total), adv = Math.min(Number(b.advance), amount)
          return (<div className="trv-detail coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            <div><span>Customer</span><b>{b.customerName}</b></div>
            <div><span>Bill for</span><b>{b.status === 'Cancelled' ? 'Cancellation charge' : `${b.packageName} · ${b.adults + b.children} pax`}</b></div>
            <div><span>Invoice total</span><b>{INR(amount)}</b></div>
            <div><span>Advance applied</span><b>{INR(adv)}</b></div>
            <p className="trv-help coa-form-full">{adv >= amount - 0.01 ? 'Fully paid by the advance — created as Paid.' : `Created as Posted with ${INR(amount - adv)} due${adv > 0 ? '; the advance is booked as a receipt' : ''}.`}</p>
          </div>)
        })()}
      </Modal>
    )}
    {email && (
      <EmailDocumentDialog title="Tour Voucher" docType="tour_booking" docNo={email.bookingNo} companyName={companyName}
        to={email.customerEmail || undefined} party={email.customerEmail ? undefined : { kind: 'customer', name: email.customerName }}
        summary={`for ${email.packageName} on ${fmtDate(email.travelDate)}`} getAttachmentHtml={() => voucher(email)} onClose={() => setEmail(null)} onSent={m => onSuccess(m)}/>
    )}
    {confirmDelete && (
      <Modal title="Delete Package" width={400} onClose={() => setConfirmDelete(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void removePkg(confirmDelete)}>Delete</button>
      </>}>
        <p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{confirmDelete.code} · {confirmDelete.name}</strong>? Packages with bookings can only be set to Inactive.</p>
      </Modal>
    )}
  </>)
}
