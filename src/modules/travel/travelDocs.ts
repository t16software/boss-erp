/**
 * Printable Tours & Travel documents — cab bill / duty slip, tour voucher, bus ticket.
 * Each is a self-contained HTML page (inline CSS, no scripts or external files): printed from a new
 * window, or attached to an email, where the server turns it into a PDF.
 */
import { docAccent } from '../../services/docTemplates'

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const inr = (n: unknown) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const dt = (d: string | null | undefined) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
const day = (d: string | null | undefined) => d ? new Date(d.length <= 10 ? `${d}T00:00:00` : d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const CSS = (accent: string) => `*{box-sizing:border-box}body{margin:0;background:#fff;font-family:'Segoe UI',Arial,sans-serif;font-size:12.5px;color:#0f172a}
.doc{max-width:760px;margin:0 auto;padding:28px 32px}
.hd{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:14px;border-bottom:3px solid ${accent}}
.co{font-size:18px;font-weight:800;color:${accent}}.kind{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#64748b}
.no{text-align:right}.no b{display:block;font-size:16px}.no span{color:#64748b;font-size:11.5px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px 24px;margin:16px 0}
.grid div span{display:block;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#94a3b8}
.grid div b{font-weight:600}
table{width:100%;border-collapse:collapse;margin-top:6px}th{text-align:left;font-size:10.5px;letter-spacing:.05em;text-transform:uppercase;color:#64748b;border-bottom:1px solid #cbd5e1;padding:6px 4px}
td{padding:6px 4px;border-bottom:1px solid #eef2f7}td.r,th.r{text-align:right}tr.sub td{font-weight:600}tr.disc td{color:#047857}
tr.tot td{font-size:14px;font-weight:800;border-top:2px solid #0f172a;border-bottom:0}
.pay{margin-top:14px;display:flex;gap:10px}.pay div{flex:1;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc}
.pay span{display:block;font-size:10.5px;color:#64748b;text-transform:uppercase;letter-spacing:.05em}.pay b{font-size:14px}
.note{margin-top:14px;font-size:11px;color:#64748b}.stamp{display:inline-block;margin-top:6px;padding:2px 10px;border:2px solid;border-radius:6px;font-weight:800;letter-spacing:.06em}
.sign{display:flex;justify-content:space-between;margin-top:42px;font-size:11px;color:#64748b}.sign div{border-top:1px solid #94a3b8;padding-top:4px;width:200px;text-align:center}
.tk{border:2px dashed #94a3b8;border-radius:12px;padding:14px 16px;margin-top:14px;display:flex;gap:16px;align-items:center}
.tk .seat{flex:0 0 74px;height:74px;border-radius:10px;background:${accent};color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center}
.tk .seat b{font-size:26px;line-height:1}.tk .seat span{font-size:10px;letter-spacing:.08em;text-transform:uppercase;opacity:.8}
.tk .info{flex:1;display:grid;grid-template-columns:1fr 1fr;gap:6px 18px}.tk .info span{display:block;font-size:10px;color:#94a3b8;text-transform:uppercase;letter-spacing:.05em}
.day{display:flex;gap:12px;margin:6px 0;padding:7px 10px;border:1px solid #e2e8f0;border-radius:8px}.day b{flex:0 0 50px;color:${accent}}
h3{font-size:13px;margin:18px 0 4px;color:${accent}}ul{margin:4px 0;padding-left:18px}
@media print{@page{size:A4 portrait;margin:12mm}.doc{padding:0}}`

function page(title: string, body: string) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS(docAccent())}</style></head><body><div class="doc">${body}</div></body></html>`
}
const header = (company: string, kind: string, no: string, sub: string) =>
  `<div class="hd"><div><div class="co">${esc(company)}</div><div class="kind">${esc(kind)}</div></div><div class="no"><b>${esc(no)}</b><span>${sub}</span></div></div>`

/** Opens the document in a new window and starts printing */
export function printHtml(html: string) {
  const w = window.open('', '_blank', 'width=900,height=760')
  if (!w) return false
  w.document.write(html); w.document.close()
  setTimeout(() => { w.focus(); w.print() }, 250)
  return true
}

// ── Cab bill / duty slip ──────────────────────────────────────────────────────
type FareLine = { label: string; amount: number }
type Fare = { lines: FareLine[]; gross?: number; discount?: number; discountLabel?: string; taxable: number; gstPct: number; gst: number; tolls: number; parking: number; total: number; km?: number; hours?: number }
export type CabDoc = {
  bookingNo: string; customerName: string; customerPhone: string; customerEmail: string; tariffName: string; vehicleType: string; pickup: string; dropoff: string
  startAt: string; endAt: string | null; status: string; vehicleReg: string | null; driverName: string | null; estKm: number; estHours: number
  actualKm: number | null; actualHours: number | null; estimate: { fare?: Fare }; final: Fare | null; finalTotal: number | null; estimatedTotal: number
  advance: number; cancelCharge?: number; refundAmount?: number; invoiceNo?: string; notes: string
}
export function cabBillHtml(b: CabDoc, company: string) {
  const fare = b.final ?? b.estimate?.fare
  const isFinal = !!b.final
  const kind = b.status === 'Cancelled' ? 'Cancellation note' : isFinal ? 'Trip bill' : 'Booking confirmation · duty slip'
  const total = Number(b.finalTotal ?? b.estimatedTotal)
  const rows = fare ? [
    ...fare.lines.map(l => `<tr><td>${esc(l.label)}</td><td class="r">${inr(l.amount)}</td></tr>`),
    ...(fare.discount ? [`<tr class="sub"><td>Fare</td><td class="r">${inr(fare.gross)}</td></tr>`, `<tr class="disc"><td>${esc(fare.discountLabel || 'Discount')}</td><td class="r">− ${inr(fare.discount)}</td></tr>`] : []),
    `<tr class="sub"><td>Taxable value</td><td class="r">${inr(fare.taxable)}</td></tr>`,
    fare.gst > 0 ? `<tr><td>GST ${fare.gstPct}%</td><td class="r">${inr(fare.gst)}</td></tr>` : '',
    fare.tolls > 0 ? `<tr><td>Tolls (at actuals)</td><td class="r">${inr(fare.tolls)}</td></tr>` : '',
    fare.parking > 0 ? `<tr><td>Parking (at actuals)</td><td class="r">${inr(fare.parking)}</td></tr>` : '',
    `<tr class="tot"><td>${isFinal ? 'Total' : 'Estimated total'}</td><td class="r">${inr(fare.total)}</td></tr>`,
  ].join('') : ''
  const cancelled = b.status === 'Cancelled'
  return page(`${kind} ${b.bookingNo}`, `
    ${header(company, kind, b.bookingNo, `${dt(b.startAt)}${b.invoiceNo ? `<br>Invoice ${esc(b.invoiceNo)}` : ''}`)}
    <div class="grid">
      <div><span>Customer</span><b>${esc(b.customerName)}</b><br>${esc([b.customerPhone, b.customerEmail].filter(Boolean).join(' · '))}</div>
      <div><span>Plan</span><b>${esc(b.tariffName)}</b><br>${esc(b.vehicleType)}</div>
      <div><span>Pickup</span><b>${esc(b.pickup)}</b><br>${dt(b.startAt)}</div>
      <div><span>Drop</span><b>${esc(b.dropoff || '—')}</b>${b.endAt ? `<br>${dt(b.endAt)}` : ''}</div>
      <div><span>Cab · Driver</span><b>${esc(b.vehicleReg ?? 'To be assigned')}</b>${b.driverName ? ` · ${esc(b.driverName)}` : ''}</div>
      <div><span>${isFinal ? 'Actual' : 'Estimated'} usage</span><b>${isFinal ? `${b.actualKm ?? 0} km · ${b.actualHours ?? 0} h` : `${b.estKm} km${b.estHours ? ` · ${b.estHours} h` : ''}`}</b></div>
    </div>
    ${cancelled ? `<div class="stamp" style="color:#b91c1c">CANCELLED</div>` : `<table><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>`}
    <div class="pay">
      ${cancelled
        ? `<div><span>Advance paid</span><b>${inr(b.advance)}</b></div><div><span>Cancellation charge</span><b>${inr(b.cancelCharge)}</b></div><div><span>Refund</span><b>${inr(b.refundAmount)}</b></div>`
        : `<div><span>Advance paid</span><b>${inr(b.advance)}</b></div><div><span>Balance ${isFinal ? 'due' : 'on completion'}</span><b>${inr(Math.max(0, total - Number(b.advance)))}</b></div>`}
    </div>
    ${!isFinal && !cancelled ? `<p class="note">Estimate only — the final bill uses actual km / hours; tolls and parking are charged at actuals.</p>` : ''}
    ${!isFinal && !cancelled ? `<div class="grid" style="margin-top:22px"><div><span>Opening km</span><b>&nbsp;</b></div><div><span>Closing km</span><b>&nbsp;</b></div><div><span>Start time</span><b>&nbsp;</b></div><div><span>End time</span><b>&nbsp;</b></div></div>` : ''}
    <div class="sign"><div>Customer signature</div><div>For ${esc(company)}</div></div>`)
}

// ── Tour voucher ──────────────────────────────────────────────────────────────
export type TourDoc = {
  bookingNo: string; packageName: string; customerName: string; customerPhone: string; customerEmail: string; travelDate: string; adults: number; children: number
  priceAdult: number; priceChild: number; subtotal: number; discountAmount?: number; couponCode?: string; gstAmount: number; total: number; advance: number
  status: string; cancelCharge?: number; refundAmount?: number; invoiceNo?: string
}
export type TourPkgDoc = { destination: string; days: number; nights: number; itinerary: { day: number; title: string; details: string }[]; inclusions: string; exclusions: string }
export function tourVoucherHtml(b: TourDoc, p: TourPkgDoc | null, company: string) {
  const list = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean).map(x => `<li>${esc(x)}</li>`).join('') || '<li>—</li>'
  const cancelled = b.status === 'Cancelled'
  return page(`Tour voucher ${b.bookingNo}`, `
    ${header(company, cancelled ? 'Tour booking · cancelled' : 'Tour voucher', b.bookingNo, `Travel ${day(b.travelDate)}${b.invoiceNo ? `<br>Invoice ${esc(b.invoiceNo)}` : ''}`)}
    <div class="grid">
      <div><span>Guest</span><b>${esc(b.customerName)}</b><br>${esc([b.customerPhone, b.customerEmail].filter(Boolean).join(' · '))}</div>
      <div><span>Package</span><b>${esc(b.packageName)}</b>${p ? `<br>${esc(p.destination)} · ${p.days}D / ${p.nights}N` : ''}</div>
      <div><span>Travellers</span><b>${b.adults} adult${b.adults > 1 ? 's' : ''}${b.children ? ` + ${b.children} child${b.children > 1 ? 'ren' : ''}` : ''}</b></div>
      <div><span>Status</span><b>${esc(b.status)}</b></div>
    </div>
    <table><thead><tr><th>Description</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
      <tr><td>Adult</td><td class="r">${b.adults}</td><td class="r">${inr(b.priceAdult)}</td><td class="r">${inr(b.adults * b.priceAdult)}</td></tr>
      ${b.children ? `<tr><td>Child</td><td class="r">${b.children}</td><td class="r">${inr(b.priceChild)}</td><td class="r">${inr(b.children * b.priceChild)}</td></tr>` : ''}
      ${Number(b.discountAmount) > 0 ? `<tr class="disc"><td colspan="3">${b.couponCode ? `Coupon ${esc(b.couponCode)}` : 'Discount'}</td><td class="r">− ${inr(b.discountAmount)}</td></tr>` : ''}
      <tr><td colspan="3">GST</td><td class="r">${inr(b.gstAmount)}</td></tr>
      <tr class="tot"><td colspan="3">Total</td><td class="r">${inr(b.total)}</td></tr>
    </tbody></table>
    <div class="pay">${cancelled
      ? `<div><span>Advance paid</span><b>${inr(b.advance)}</b></div><div><span>Cancellation charge</span><b>${inr(b.cancelCharge)}</b></div><div><span>Refund</span><b>${inr(b.refundAmount)}</b></div>`
      : `<div><span>Advance paid</span><b>${inr(b.advance)}</b></div><div><span>Balance due</span><b>${inr(Math.max(0, b.total - b.advance))}</b></div>`}</div>
    ${p && !cancelled ? `<h3>Itinerary</h3>${p.itinerary.map(d => `<div class="day"><b>Day ${d.day}</b><div><strong>${esc(d.title)}</strong>${d.details ? `<div>${esc(d.details).replace(/\n/g, '<br>')}</div>` : ''}</div></div>`).join('')}
      <div class="grid"><div><h3>Inclusions</h3><ul>${list(p.inclusions)}</ul></div><div><h3>Exclusions</h3><ul>${list(p.exclusions)}</ul></div></div>` : ''}
    <div class="sign"><div>Guest signature</div><div>For ${esc(company)}</div></div>`)
}

// ── Bus ticket ────────────────────────────────────────────────────────────────
export type TicketDoc = { ticketNo: string; seatNo: number; passengerName: string; passengerPhone: string; boardingPoint: string; fare: number; status: string; invoiceNo?: string }
export type BusTripDoc = { routeCode: string; routeName: string; origin: string; destination: string; departureAt: string; vehicleReg?: string | null }
export function busTicketHtml(tickets: TicketDoc[], trip: BusTripDoc, company: string) {
  const first = tickets[0]
  const total = tickets.reduce((s, t) => s + Number(t.fare), 0)
  return page(`Bus ticket ${first.ticketNo}`, `
    ${header(company, 'Bus ticket', first.ticketNo, `${esc(trip.routeCode)} · ${dt(trip.departureAt)}${first.invoiceNo ? `<br>Invoice ${esc(first.invoiceNo)}` : ''}`)}
    <div class="grid">
      <div><span>From</span><b>${esc(trip.origin)}</b></div><div><span>To</span><b>${esc(trip.destination)}</b></div>
      <div><span>Departure</span><b>${dt(trip.departureAt)}</b></div><div><span>Bus</span><b>${esc(trip.vehicleReg || '—')}</b></div>
    </div>
    ${tickets.map(t => `<div class="tk"><div class="seat"><span>Seat</span><b>${t.seatNo}</b></div><div class="info">
      <div><span>Passenger</span><b>${esc(t.passengerName)}</b></div><div><span>Ticket</span><b>${esc(t.ticketNo)}</b></div>
      <div><span>Boarding at</span><b>${esc(t.boardingPoint || trip.origin)}</b></div><div><span>Fare</span><b>${inr(t.fare)}</b>${t.status === 'Cancelled' ? ' <b style="color:#b91c1c">CANCELLED</b>' : ''}</div>
    </div></div>`).join('')}
    <div class="pay"><div><span>Seats</span><b>${tickets.length}</b></div><div><span>Total paid</span><b>${inr(total)}</b></div></div>
    <p class="note">Please be at the boarding point 15 minutes before departure and carry a photo ID. ${esc(trip.routeName)}.</p>`)
}
