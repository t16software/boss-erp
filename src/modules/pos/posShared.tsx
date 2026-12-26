/**
 * Shared POS pieces: money / date formats, the UPI QR, the receipt (screen, print and the
 * POS → Config preview all use ReceiptPaper) and the add-to-cart beep.
 */
import { useEffect, useRef } from 'react'
import JsBarcode from 'jsbarcode'
import type { PosOrder, PosSettings } from '../../types'

/** POS numbers: never negative, at most 8 digits before the decimal point (server: POS_MAX in routes/pos.ts) */
export const POS_MAX = 99_999_999.99
/** What a POS amount box keeps of what was typed / pasted: digits, one point, 8 digits before it, `decimals` after */
export function posAmount(raw: string, decimals = 2): string {
  const clean = raw.replace(/[^0-9.]/g, '')
  const dot = clean.indexOf('.')
  const whole = (dot < 0 ? clean : clean.slice(0, dot)).replace(/^0+(?=\d)/, '').slice(0, 8)
  if (dot < 0 || decimals === 0) return whole
  return `${whole || '0'}.${clean.slice(dot + 1).replace(/\./g, '').slice(0, decimals)}`
}
/** Number boxes: the keys that would make a value negative or exponential never get in */
export const blockSignKeys = (e: { key: string; preventDefault: () => void }) => { if (['-', '+', 'e', 'E'].includes(e.key)) e.preventDefault() }
/** A typed number kept between 0 and `max` (and within 8 digits) */
export const clampPos = (n: number, max = POS_MAX) => (Number.isFinite(n) ? Math.min(Math.max(n, 0), max) : 0)

export function fmtDate(d: string) {
  return new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function fmtCurrency(n: number) {
  const v = Number(n) || 0
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Build a UPI payment URL for QR code generation */
export function buildUpiUrl(vpa: string, name: string, amount: number, note: string) {
  const params = new URLSearchParams({
    pa: vpa, pn: name, am: amount.toFixed(2), cu: 'INR', tn: note,
  })
  return `upi://pay?${params.toString()}`
}

/** Render a QR code using qrserver.com (reliable, no CORS) */
export function UpiQrCode({ upiUrl, size = 180 }: { upiUrl: string; size?: number }) {
  const encoded = encodeURIComponent(upiUrl)
  const src = `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encoded}&margin=4`
  return (
    <div className="pos-upi-qr-wrap">
      <img src={src} alt="UPI QR Code" className="pos-upi-qr-img" width={size} height={size}
        onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}/>
      <div className="pos-upi-qr-label">Scan to pay via UPI</div>
    </div>
  )
}

/** Render a CODE128 barcode SVG inline via JsBarcode */
export function BarcodeImg({ value, width = 1.6, height = 40 }: { value: string; width?: number; height?: number }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    if (ref.current && value) {
      try {
        JsBarcode(ref.current, value, { format: 'CODE128', width, height, displayValue: true, fontSize: 10, margin: 4 })
      } catch { /* invalid value */ }
    }
  }, [value, width, height])
  return <svg ref={ref} style={{ maxWidth: '100%' }}/>
}

type ReceiptProps = {
  order: PosOrder
  storeName: string
  cashierName: string
  footer: string
  settings: PosSettings
  id?: string
}

/** The receipt as printed — what POS → Config → Receipt turns on or off */
export function ReceiptPaper({ order, storeName, cashierName, footer, settings: s, id }: ReceiptProps) {
  return (
    <div id={id} className={`pos-receipt-body pos-receipt-paper pos-receipt-paper--${s.paperWidth}`}>
      <div className="pos-receipt-store center">
        {s.showStoreName && <div className="pos-receipt-store-name bold">{storeName || 'POS Terminal'}</div>}
        {s.headerText && <div className="pos-receipt-store-sub">{s.headerText}</div>}
        <div className="pos-receipt-store-sub">{order.branchCode ? <>{order.branchCode} &mdash; </> : null}{fmtDate(order.date)}</div>
      </div>
      <hr className="pos-receipt-divider"/>
      <div className="pos-receipt-meta">
        <div className="row"><span>Order</span><b>{order.orderNo}</b></div>
        {s.showCashier && <div className="row"><span>Cashier</span><b>{cashierName}</b></div>}
        {s.showCustomer && <div className="row"><span>Customer</span><b>{order.customerName}</b></div>}
      </div>
      <hr className="pos-receipt-divider"/>
      {/* Thermal layout: the name on its own line, then "qty × rate" with the amount — fits 58 mm too */}
      <div className="pos-receipt-lines">
        <div className="rc-head"><span>Item</span><span>Amount</span></div>
        {order.items.map((it, idx) => (
          <div key={idx} className="rc-item">
            <div className="rc-name">{it.productName}</div>
            <div className="rc-line">
              <span>
                <span className="rc-qty">{it.qty} {it.unit ? `${it.unit} ` : ''}× {fmtCurrency(it.unitPrice)}</span>
                {it.discountPct > 0 && <span className="disc"> · −{it.discountPct}%</span>}
                {s.showTaxBreakup && it.taxPct > 0 && <span className="disc"> · +{it.taxPct}% tax</span>}
              </span>
              <span className="rc-amt">{fmtCurrency(it.total)}</span>
            </div>
          </div>
        ))}
      </div>
      <hr className="pos-receipt-divider"/>
      <div className="pos-receipt-totals">
        <div className="row"><span>Subtotal</span><span>{fmtCurrency(order.subtotal)}</span></div>
        {order.totalDiscount > 0 && <div className="row disc"><span>Discount</span><span>-{fmtCurrency(order.totalDiscount)}</span></div>}
        {s.showTaxBreakup ? <>
          {order.cgst != null && order.cgst > 0 && <div className="row"><span>CGST</span><span>{fmtCurrency(order.cgst)}</span></div>}
          {order.sgst != null && order.sgst > 0 && <div className="row"><span>SGST</span><span>{fmtCurrency(order.sgst)}</span></div>}
          {order.igst != null && order.igst > 0 && <div className="row"><span>IGST</span><span>{fmtCurrency(order.igst)}</span></div>}
          {order.totalTax > 0 && order.cgst == null && order.igst == null && <div className="row"><span>Tax</span><span>{fmtCurrency(order.totalTax)}</span></div>}
        </> : order.totalTax > 0 && <div className="row"><span>Tax</span><span>{fmtCurrency(order.totalTax)}</span></div>}
        <div className="grand pos-receipt-grand"><span>TOTAL</span><span>{fmtCurrency(order.grandTotal)}</span></div>
      </div>
      <hr className="pos-receipt-divider"/>
      <div className="pos-receipt-payment">
        <div className="row"><span>Payment</span><span>{order.paymentMethod}</span></div>
        {order.splitPayment && <div className="row disc"><span>Split</span><span>{order.splitPayment}</span></div>}
        <div className="row"><span>Paid</span><span>{fmtCurrency(order.amountPaid)}</span></div>
        {order.change > 0 && <div className="row"><span>Change</span><span>{fmtCurrency(order.change)}</span></div>}
      </div>
      {order.note && (<><hr className="pos-receipt-divider"/><div className="pos-receipt-note">Note: {order.note}</div></>)}
      {s.showBarcode && <>
        <hr className="pos-receipt-divider"/>
        <div className="pos-receipt-barcode center">
          <BarcodeImg value={order.orderNo} width={s.paperWidth === '58mm' ? 1.1 : 1.4} height={36}/>
        </div>
      </>}
      <hr className="pos-receipt-divider"/>
      <div className="pos-receipt-footer center">{footer || 'Thank you for your purchase!'}</div>
    </div>
  )
}

/** A sample bill for the receipt preview / test print */
export function sampleOrder(): PosOrder {
  const item = (productName: string, qty: number, unitPrice: number, taxPct: number) => {
    const taxAmount = qty * unitPrice * taxPct / 100
    return { productId: 0, productCode: '', productName, unit: 'Nos', qty, unitPrice, discountPct: 0, taxPct, discountAmount: 0, taxAmount, total: qty * unitPrice + taxAmount }
  }
  const items = [item('Sample Product', 2, 100, 5), item('Another Item', 1, 150, 5)]
  const subtotal = 350, totalTax = 17.5
  return {
    id: 0, orderNo: 'POS-TEST-001', date: new Date().toISOString(), customerId: null, customerName: 'Walk-in Customer', cashierId: 0,
    items, subtotal, totalDiscount: 0, totalTax, grandTotal: subtotal + totalTax, amountPaid: 400, change: 400 - subtotal - totalTax,
    paymentMethod: 'Cash', status: 'Paid', branchCode: '', tenantId: 0, cgst: totalTax / 2, sgst: totalTax / 2, gstType: 'cgst_sgst',
  }
}

/** Print a receipt element on the paper width set in POS → Config (hidden frame — no popup to block) */
export function printReceipt(el: HTMLElement | null, title: string, paperWidth: PosSettings['paperWidth']) {
  if (!el) return
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  const win = frame.contentWindow
  if (!doc || !win) { frame.remove(); return }
  const inner = paperWidth === '58mm' ? '48mm' : '72mm'
  doc.open()
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/[<>&]/g, '')}</title><style>
    @page{size:${paperWidth} auto;margin:3mm}
    body{font-family:'Courier New',monospace;font-size:${paperWidth === '58mm' ? 10 : 12}px;margin:0;width:${inner};color:#000}
    .center{text-align:center}.bold{font-weight:bold}.pos-receipt-store-name{font-size:1.15em}
    hr{border:none;border-top:1px dashed #000;margin:6px 0}
    .row{display:flex;justify-content:space-between;gap:6px;margin:2px 0}
    .grand{display:flex;justify-content:space-between;font-weight:bold;font-size:1.15em;margin-top:4px;padding-top:4px;border-top:2px solid #000}
    table{width:100%;border-collapse:collapse}th{text-align:left;font-size:.92em;border-bottom:1px dashed #000;padding:2px 0}
    td{padding:2px 0;vertical-align:top}.right{text-align:right}.disc{color:#444;font-size:.92em}svg{max-width:100%}
    .rc-head{display:flex;justify-content:space-between;font-weight:bold;border-bottom:1px dashed #000;padding-bottom:2px;margin-bottom:3px}
    .rc-item{padding:2px 0}.rc-name{font-weight:bold;overflow-wrap:anywhere}
    .rc-line{display:flex;justify-content:space-between;gap:6px}.rc-amt{white-space:nowrap;font-weight:bold}
  </style></head><body>${el.innerHTML}</body></html>`)
  doc.close()
  setTimeout(() => {
    try { win.focus(); win.print() } finally { setTimeout(() => frame.remove(), 1500) }
  }, 200)
}

/** Short beep when an item goes into the cart (POS → Config → Register) */
let audio: AudioContext | null = null
export function playBeep() {
  try {
    audio ??= new AudioContext()
    const osc = audio.createOscillator(), gain = audio.createGain()
    osc.type = 'square'; osc.frequency.value = 1320
    gain.gain.setValueAtTime(0.06, audio.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.09)
    osc.connect(gain).connect(audio.destination)
    osc.start(); osc.stop(audio.currentTime + 0.1)
  } catch { /* no audio on this device */ }
}
