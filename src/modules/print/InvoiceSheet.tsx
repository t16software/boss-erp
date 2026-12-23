/**
 * InvoiceSheet — the one invoice design used everywhere an invoice-type document is printed
 * (sales invoice, proforma, credit note, quotation, purchase order / invoice, debit note, Quick Invoice).
 *
 * The look comes from Business Control → Templates (brand kit + the Sales or Purchase template),
 * company details from Settings → General and the logo from Settings → Branding.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../services/api'
import { loadTemplateData, templateFor, clearTemplateCache, peekTemplate, appPrimary, FONT_STACK, fontScale, type TemplateConfig } from '../../services/docTemplates'
import EmailDocumentDialog from '../shared/EmailDocumentDialog'
import { documentHtml } from '../../services/mailDoc'
import { useFitPage } from '../../services/fitPage'
import './QuickInvoicePage.css'
import { Watermark } from '../shared/DocTemplateParts'
import { VerifyBlock } from '../shared/VerifyBlock'
import { VERIFIABLE } from '../../services/verifyLink'
import { usePageAccess, DOC_PAGE } from '../../services/rolePermissions'

export type InvoiceStyle = 'modern' | 'classic'
export type TaxTreatment = 'intra' | 'inter' | 'lut'

export type InvoiceBranding = {
  company: { name: string; address: string; phone: string; email: string; gstNo: string; tagline: string; logoUrl?: string; logoText?: string; primary: string }
  style: InvoiceStyle
  sealUrl: string; signatureUrl: string; signatureLabel: string
  bank: string; terms: string
  watermark: string
  /** Templates → "Show verify QR": a QR to the public verify page beside the signatures */
  showVerifyQr: boolean
  /** Brand kit typeface (CSS font stack) and text size multiplier */
  font?: string; fontScale?: number
}

/** CSS variables for an invoice sheet: colour, typeface and text size */
export function sheetVars(b: InvoiceBranding | null | undefined): CSSProperties {
  return { '--qi-primary': b?.company.primary ?? appPrimary(), ...(b?.font ? { '--qi-font': b.font } : {}), '--qi-fs': String(b?.fontScale ?? 1) } as CSSProperties
}

/** What a template puts on an invoice-style sheet */
export function brandingFromTemplate(cfg: TemplateConfig): InvoiceBranding {
  return {
    company: {
      name: cfg.companyName, address: cfg.address, phone: cfg.phone, email: cfg.email, gstNo: cfg.gstNumber, tagline: cfg.tagline,
      logoUrl: cfg.showLogo ? cfg.logoUrl || undefined : undefined, primary: cfg.primaryColor || appPrimary(),
    },
    style: cfg.layoutStyle === 'classic' ? 'classic' : 'modern',
    sealUrl: cfg.showStamp ? cfg.stampUrl : '',
    signatureUrl: cfg.showSignature ? cfg.signatureUrl : '',
    signatureLabel: cfg.signatureLabel || 'Authorised Signatory',
    bank: cfg.showBankDetails ? cfg.bankDetails.trim() : '',
    terms: cfg.termsText,
    watermark: cfg.showWatermark ? cfg.watermarkText.trim() : '',
    showVerifyQr: cfg.showVerifyQr !== false,
    font: FONT_STACK[cfg.fontFamily] ?? FONT_STACK.system, fontScale: fontScale(cfg.fontSize),
  }
}

/** Which template a document follows: sales documents → Sales template, purchase documents → Purchase template */
export type BrandingKind = 'sales' | 'purchase'

const brandingCache = new Map<BrandingKind, Promise<InvoiceBranding>>()
/** The organisation's look for sales or purchase documents (cached for the session) */
export function loadInvoiceBranding(kind: BrandingKind = 'sales'): Promise<InvoiceBranding> {
  if (!brandingCache.has(kind)) brandingCache.set(kind, loadTemplateData().then(d => brandingFromTemplate(templateFor(kind, d))))
  return brandingCache.get(kind)!
}
export const clearInvoiceBranding = () => { brandingCache.clear() }
/** The organisation's look available at once: the remembered design (or defaults in the app's colour) */
export const peekInvoiceBranding = (kind: BrandingKind = 'sales'): InvoiceBranding => brandingFromTemplate(peekTemplate(kind))
// A template saved in the editor tab refreshes the look here too
if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => { if (e.key === 'boss_tpl_saved') { clearTemplateCache(); clearInvoiceBranding() } })
}

export function useInvoiceBranding(kind: BrandingKind = 'sales'): InvoiceBranding | null {
  const [b, setB] = useState<InvoiceBranding | null>(() => peekInvoiceBranding(kind))
  useEffect(() => { let live = true; loadInvoiceBranding(kind).then(x => { if (live) setB(x) }); return () => { live = false } }, [kind])
  return b
}

// ── Party / product details looked up by name (documents store names, not GSTIN / HSN) ──
type PartyRow = { name: string; address?: string; gstNo?: string; phone?: string }
type ProductRow = { name: string; hsn?: string }
const listCache = new Map<string, Promise<unknown[]>>()
const cachedList = <T,>(url: string) => {
  if (!listCache.has(url)) listCache.set(url, api.get<T[]>(url).then(r => Array.isArray(r) ? r : []).catch(() => []))
  return listCache.get(url) as Promise<T[]>
}

export const GST_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh',
  '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman & Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
}
const stateOf = (gstin?: string) => {
  const code = (gstin ?? '').slice(0, 2)
  return GST_STATES[code] ? `${GST_STATES[code]} (${code})` : ''
}

export const money = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fmtDate = (d?: string) => d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB').replace(/\//g, '-') : ''

export function amountInWords(amount: number): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (n: number) => n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`
  const three = (n: number) => `${n >= 100 ? ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : ''}${n % 100 ? two(n % 100) : ''}`
  const words = (n: number): string => {
    if (n === 0) return 'Zero'
    const parts: string[] = []
    const crore = Math.floor(n / 1e7); n %= 1e7
    const lakh = Math.floor(n / 1e5); n %= 1e5
    const thousand = Math.floor(n / 1e3); n %= 1e3
    if (crore) parts.push(`${words(crore)} Crore`)
    if (lakh) parts.push(`${two(lakh)} Lakh`)
    if (thousand) parts.push(`${two(thousand)} Thousand`)
    if (n) parts.push(three(n))
    return parts.join(' ')
  }
  const rupees = Math.floor(Math.abs(amount))
  const paise = Math.round((Math.abs(amount) - rupees) * 100)
  return `Rupees ${words(rupees)}${paise ? ` and ${two(paise)} Paise` : ''} Only`
}

// ── The sheet ─────────────────────────────────────────────────────────────────

export type InvoiceLine = {
  name: string; hsn?: string; unit?: string; qty: number; rate: number
  discPct?: number; taxPct: number
  /** Stored figures win over recalculation (they are what was posted) */
  taxable?: number; tax?: number
}

export type InvoiceSheetData = {
  title: string                       // 'Tax Invoice', 'Credit Note', 'Quotation', …
  noun: string                        // 'invoice', 'credit note', … (footer line)
  copyLabel?: string                  // '(Original for Recipient)'
  partyKind: 'customer' | 'vendor'
  partyLabel: string                  // 'Billed To', 'Supplier (Billed From)', …
  partyName: string
  partyAddress?: string               // falls back to the master record
  partyGstin?: string; partyPhone?: string
  /** Don't look the party / products up (previews with sample data) */
  offline?: boolean
  shipTo?: string                     // delivery address when different
  details: [string, string | undefined][]
  lines: InvoiceLine[]
  treatment: TaxTreatment
  grandTotal?: number                 // stored total (otherwise taxable + tax, rounded)
  wordsLabel?: string
  terms?: string                      // the document's own terms (else Settings → Invoice)
  notes?: string
  signNote: string                    // left signature box caption
  signLabel: string                   // left signature box label
  /** The document behind the sheet, for the verify QR (/verify/<org>?doc=&type=) — none on previews */
  verify?: { docNo: string; type: string }
}

export function InvoiceSheet({ data, branding }: { data: InvoiceSheetData; branding: InvoiceBranding }) {
  const { company } = branding
  const verifyOn = branding.showVerifyQr && !!data.verify?.docNo
  const [party, setParty] = useState<PartyRow | null>(null)
  const [hsnByName, setHsnByName] = useState<Map<string, string>>(new Map())

  useEffect(() => {
    if (data.offline) return
    let live = true
    cachedList<PartyRow>(data.partyKind === 'vendor' ? '/vendors' : '/customers').then(list => {
      if (live) setParty(list.find(p => p.name === data.partyName) ?? null)
    })
    if (data.lines.some(l => !l.hsn)) {
      cachedList<ProductRow>('/products').then(list => { if (live) setHsnByName(new Map(list.map(p => [p.name, p.hsn ?? '']))) })
    }
    return () => { live = false }
  }, [data.offline, data.partyKind, data.partyName, data.lines])

  const zeroRated = data.treatment === 'lut'
  const rows = useMemo(() => data.lines.map(l => {
    const base = (Number(l.qty) || 0) * (Number(l.rate) || 0)
    const taxable = l.taxable ?? base - base * (Number(l.discPct) || 0) / 100
    const tax = zeroRated ? 0 : l.tax ?? taxable * (Number(l.taxPct) || 0) / 100
    return { base, taxable, tax, disc: base - taxable }
  }), [data.lines, zeroRated])

  const totals = useMemo(() => {
    const gross = rows.reduce((s, r) => s + r.base, 0)
    const discount = rows.reduce((s, r) => s + Math.max(0, r.disc), 0)
    const taxable = rows.reduce((s, r) => s + r.taxable, 0)
    const tax = rows.reduce((s, r) => s + r.tax, 0)
    const byRate = new Map<number, number>()
    data.lines.forEach((l, i) => { if (rows[i].tax) byRate.set(Number(l.taxPct), (byRate.get(Number(l.taxPct)) ?? 0) + rows[i].tax) })
    const exact = taxable + tax
    const grand = data.grandTotal !== undefined && data.grandTotal > 0 ? data.grandTotal : Math.round(exact)
    return { gross, discount, taxable, tax, byRate: [...byRate.entries()].sort((a, b) => a[0] - b[0]), roundOff: grand - exact, grand }
  }, [rows, data.lines, data.grandTotal])

  const hasDiscount = data.lines.some(l => Number(l.discPct) > 0)
  const showGst = !zeroRated
  const colCount = 7 + (hasDiscount ? 1 : 0) + (showGst ? 1 : 0)
  const address = data.partyAddress || party?.address || ''
  const gstin = data.partyGstin ?? party?.gstNo ?? ''
  const phone = data.partyPhone ?? party?.phone
  const details = data.details.filter((d): d is [string, string] => !!d[1])
  const terms = (data.terms ?? '').trim() || branding.terms

  return (
    <article className={`qi-sheet is-${branding.style}`} aria-label={data.title}>
      <div className="qi-frame">
        <div className="qi-strip">
          <span/>
          <h2>{data.title}</h2>
          <span className="qi-copy">{data.copyLabel ? `(${data.copyLabel})` : ''}</span>
        </div>

        <section className="qi-company">
          <div className="qi-logo-cell">
            {company.logoUrl
              ? <img className="qi-logo-img" src={company.logoUrl} alt={company.name}/>
              : <span className="qi-logo">{(company.logoText || company.name || 'BE').slice(0, 2).toUpperCase()}</span>}
          </div>
          <div className="qi-company-text">
            <h1>{company.name || 'Your Company'}</h1>
            {company.tagline && <p className="qi-tagline">{company.tagline}</p>}
            {company.address && <p>{company.address}</p>}
            <p>
              {company.gstNo && <><b>GSTIN:</b> {company.gstNo}</>}
              {company.phone && <><span className="qi-dot">|</span><b>Mobile:</b> {company.phone}</>}
              {company.email && <><span className="qi-dot">|</span><b>Email:</b> {company.email}</>}
            </p>
          </div>
          <div className="qi-logo-cell" aria-hidden/>
        </section>

        <section className="qi-mid">
          <div className="qi-party">
            <div className="qi-label">{data.partyLabel}</div>
            <div className="qi-party-name">{data.partyName || '—'}</div>
            {address && <div className="qi-addr" style={{ whiteSpace: 'pre-line' }}>{address}</div>}
            <div className="qi-kv">
              <span>GSTIN</span><b>{gstin || '—'}</b>
              {phone && <><span>Phone</span><span style={{ color: 'inherit', fontWeight: 400 }}>{phone}</span></>}
              {stateOf(gstin) && <><span>State</span><b>{stateOf(gstin)}</b></>}
            </div>
            <div className="qi-label qi-label--ship">Shipped To</div>
            <div className="qi-static" style={{ whiteSpace: 'pre-line' }}>
              {data.shipTo && data.shipTo.trim() && data.shipTo.trim() !== address.trim() ? data.shipTo : 'Same as billing address'}
            </div>
          </div>
          <div className="qi-details-wrap">
            <table className="qi-details">
              <tbody>
                {details.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}
                {stateOf(gstin) && !details.some(([k]) => k === 'Place of Supply') && <tr><th>Place of Supply</th><td>{stateOf(gstin)}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <table className={`qi-items${hasDiscount ? ' has-disc' : ''}`}>
          <colgroup>
            <col className="w-sl"/><col/><col className="w-hsn"/><col className="w-uom"/><col className="w-qty"/>
            <col className="w-rate"/>{hasDiscount && <col className="w-disc"/>}{showGst && <col className="w-gst"/>}<col className="w-amt"/>
          </colgroup>
          <thead>
            <tr>
              <th>Sl.No</th><th className="l">Description of Goods / Services</th><th>HSN / SAC</th><th>UOM</th><th className="r">Qty</th>
              <th className="r">Rate</th>{hasDiscount && <th className="r">Disc %</th>}{showGst && <th className="r">GST %</th>}<th className="r">Amount</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((l, i) => (
              <tr key={i}>
                <td className="c">{i + 1}</td>
                <td className="qi-strong" style={{ whiteSpace: 'pre-line' }}>{l.name}</td>
                <td className="c">{l.hsn || hsnByName.get(l.name) || '—'}</td>
                <td className="c">{l.unit || 'Nos'}</td>
                <td className="r">{Number(l.qty) || 0}</td>
                <td className="r qi-num">{money(l.rate)}</td>
                {hasDiscount && <td className="r">{Number(l.discPct) || 0}</td>}
                {showGst && <td className="r">{Number(l.taxPct) || 0}%</td>}
                <td className="r qi-num">{money(rows[i].taxable)}</td>
              </tr>
            ))}
            <tr className="qi-pad qi-stretch">{Array.from({ length: colCount }).map((_, c) => <td key={c}/>)}</tr>
          </tbody>
        </table>

        <section className="qi-sum">
          <div className="qi-words">
            <div className="qi-label">{data.wordsLabel ?? 'Amount Chargeable (in words)'}</div>
            <p className="qi-words-text">{amountInWords(totals.grand).toUpperCase()}</p>
            {zeroRated && <p className="qi-lut">Supply meant for export / SEZ unit under LUT without payment of integrated tax (IGST).</p>}
            {branding.bank && (
              <div className="qi-bank">
                <div className="qi-label">Bank Details</div>
                <p>{branding.bank}</p>
              </div>
            )}
            {data.notes && <p className="qi-notes">{data.notes}</p>}
          </div>
          <table className="qi-totals">
            <tbody>
              {hasDiscount && <tr><th>Gross Amount</th><td>{money(totals.gross)}</td></tr>}
              {hasDiscount && <tr><th>Less: Discount</th><td>−{money(totals.discount)}</td></tr>}
              <tr><th>Taxable Amount</th><td>{money(totals.taxable)}</td></tr>
              {data.treatment === 'intra' && (totals.byRate.length
                ? totals.byRate.flatMap(([rate, tax]) => [
                    <tr key={`c${rate}`}><th>CGST @ {rate / 2}%</th><td>{money(tax / 2)}</td></tr>,
                    <tr key={`s${rate}`}><th>SGST @ {rate / 2}%</th><td>{money(tax / 2)}</td></tr>,
                  ])
                : <><tr><th>CGST</th><td>{money(0)}</td></tr><tr><th>SGST</th><td>{money(0)}</td></tr></>)}
              {data.treatment === 'inter' && (totals.byRate.length
                ? totals.byRate.map(([rate, tax]) => <tr key={rate}><th>IGST @ {rate}%</th><td>{money(tax)}</td></tr>)
                : <tr><th>IGST</th><td>{money(0)}</td></tr>)}
              {data.treatment === 'lut' && <tr><th>IGST (under LUT)</th><td>{money(0)}</td></tr>}
              {Math.abs(totals.roundOff) >= 0.005 && <tr><th>Round Off</th><td>{totals.roundOff >= 0 ? '' : '−'}{money(Math.abs(totals.roundOff))}</td></tr>}
              <tr className="qi-grand"><th>Total Amount</th><td>₹ {money(totals.grand)}</td></tr>
            </tbody>
          </table>
        </section>

        <section className="qi-terms">
          <div className="qi-label">Terms &amp; Conditions</div>
          <div style={{ whiteSpace: 'pre-line', color: 'var(--qi-soft)' }}>{terms}</div>
        </section>

        <section className={`qi-sign${verifyOn ? ' has-verify' : ''}`}>
          <div>
            <div className="qi-sign-for qi-sign-note">{data.signNote}</div>
            <div className="qi-sign-space"/>
            <div className="qi-sign-label">{data.signLabel}</div>
          </div>
          {verifyOn && <div className="qi-sign-verify"><VerifyBlock docNo={data.verify!.docNo} docType={data.verify!.type} color="var(--qi-primary)"/></div>}
          <div className="r">
            <div className="qi-sign-for">For <b>{(company.name || 'Your Company').toUpperCase()}</b></div>
            <div className="qi-sign-space qi-sign-art">
              {branding.sealUrl && <img className="qi-seal" src={branding.sealUrl} alt="Company seal"/>}
              {branding.signatureUrl && <img className="qi-signature" src={branding.signatureUrl} alt="Authorised signature"/>}
            </div>
            <div className="qi-sign-label">{branding.signatureLabel}</div>
          </div>
        </section>
      </div>
      <Watermark text={branding.watermark} color="var(--qi-primary)"/>
      <p className="qi-generated">This is a computer-generated {data.noun}.</p>
    </article>
  )
}

/**
 * Full-screen viewer: toolbar (Back / Print) + the sheet on the grey desk.
 * Printing uses a copy of the sheet portalled to <body>, so only the A4 page prints.
 */
export function InvoiceSheetViewer({ data, onClose, toolbarTitle, kind = 'sales', docType, docNo, autoEmail, onEmailed }: {
  data: InvoiceSheetData; onClose: () => void; toolbarTitle: string; kind?: BrandingKind
  /** For "Email": the kind of document (e.g. 'sales-invoice') and its number */
  docType?: string; docNo?: string
  /** Open with the Email form showing; onEmailed runs once the document has been sent */
  autoEmail?: boolean; onEmailed?: () => void
}) {
  const branding = useInvoiceBranding(kind)
  const deskRef = useRef<HTMLElement>(null)
  // Phones / narrow windows: the A4 sheet is scaled to the screen width (printing stays full A4)
  useFitPage(deskRef)
  // Roles & Permissions: Print / Email only when the role has those events on this document's page
  const canPage = usePageAccess()
  const page = DOC_PAGE[docType ?? '']
  const canPrint = !page || canPage(page, 'print'), canEmail = !page || canPage(page, 'email')
  const [emailing, setEmailing] = useState(!!autoEmail && canEmail)
  const number = docNo ?? data.details[0]?.[1] ?? ''
  const date = data.details[1]?.[1]
  const summary = [date && `dated ${date}`, data.grandTotal ? `for ₹ ${money(data.grandTotal)}` : ''].filter(Boolean).join(' ')
  const print = () => {
    const prev = document.title
    document.title = toolbarTitle
    document.body.classList.add('qi-printing')
    window.print()
    document.body.classList.remove('qi-printing')
    document.title = prev
  }
  const vars = sheetVars(branding)
  // A saved document (it has a type and a number) carries the verify QR
  const sheetData = useMemo(() => (docType && VERIFIABLE.has(docType) && number && !data.verify ? { ...data, verify: { docNo: number, type: docType } } : data), [data, docType, number])
  return (
    <div className="qi qi-viewer" style={vars}>
      <header className="qi-toolbar">
        <div className="qi-toolbar-title">
          <strong>{toolbarTitle}</strong>
          <span>A4 portrait · design from Business Control → Templates</span>
        </div>
        <div className="qi-toolbar-actions">
          <button type="button" className="qi-btn" onClick={onClose}>← Back</button>
          {canEmail && <button type="button" className="qi-btn" onClick={() => setEmailing(true)} disabled={!branding}>✉ Email</button>}
          {canPrint && <button type="button" className="qi-btn qi-btn--primary" onClick={print} disabled={!branding}>Print / Save PDF</button>}
        </div>
      </header>
      <main className="qi-desk" ref={deskRef}>
        {branding ? <InvoiceSheet data={sheetData} branding={branding}/> : <div className="qi-sheet" aria-busy="true"/>}
      </main>
      {emailing && branding && (
        <EmailDocumentDialog
          title={data.title} docType={docType ?? data.title} docNo={number}
          party={data.partyName ? { kind: data.partyKind, name: data.partyName } : undefined}
          companyName={branding.company.name} summary={summary}
          getAttachmentHtml={() => {
            const sheet = deskRef.current?.querySelector<HTMLElement>('.qi-sheet')
            return sheet ? documentHtml(sheet, `${data.title} ${number}`.trim()) : null
          }}
          onSent={() => onEmailed?.()}
          onClose={() => setEmailing(false)}
        />
      )}
      {branding && createPortal(
        <div className="qi qi-print-copy" style={vars}><InvoiceSheet data={sheetData} branding={branding}/></div>,
        document.body,
      )}
    </div>
  )
}
