/**
 * SalesPdfViewer — renders a print-ready document for any sales document type.
 *
 * Usage:
 *   <SalesPdfViewer doc={pdfData} onClose={() => setPdfDoc(null)} />
 *
 * The letterhead, colours, bank details, terms, signature, stamp, watermark and footer come from
 * the organisation's Sales template (Business Control → Templates).
 *
 * Call window.print() to trigger browser print dialog.
 * CSS @media print (in App.css) hides everything else on the page.
 */
import { useEffect, useRef, useState } from 'react'
import { useFitPage, printPage } from '../../services/fitPage'
import { ArrowLeft, Printer, Mail } from 'lucide-react'
import EmailDocumentDialog from './EmailDocumentDialog'
import { usePageAccess, DOC_PAGE } from '../../services/rolePermissions'
import { documentHtml } from '../../services/mailDoc'
import JsBarcode from 'jsbarcode'
import { useDocTemplate, FONT_STACK } from '../../services/docTemplates'
import { DocLetterhead, DocClosing, DocFooter, DocWatermark } from './DocTemplateParts'
import { VerifyBlock } from './VerifyBlock'
import { VERIFIABLE } from '../../services/verifyLink'
import { InvoiceSheetViewer, fmtDate as sheetDate, type InvoiceSheetData } from '../print/InvoiceSheet'
import BranchTag from './BranchTag'
import { sheetPartyDetails, type PartySnapshot } from '../../services/partySnapshot'

const INR = (n: number | undefined) =>
  (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })

const fmtDate = (d: string | undefined) => {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

// ── Types ─────────────────────────────────────────────────────────────────────

export type PdfItemData = {
  no: number
  name: string          // product name / description
  // quantities
  qty?: number
  orderedQty?: number
  packedQty?: number
  unit?: string
  // pricing (invoice / credit note / proposal)
  unitPrice?: number
  discountPct?: number
  taxPct?: number
  amount?: number
  discountAmount?: number
  taxAmount?: number
  total?: number
  // packing / delivery extras
  weightKg?: number
  remarks?: string
}

export type PdfDocData =
  | {
      type: 'invoice'
      docNo: string; date: string; status: string
      customerName: string; branchCode: string; partySnapshot?: PartySnapshot
      dueDate?: string; billTo?: string; shipTo?: string
      subtotal: number; totalDiscount: number; totalTax: number; grandTotal: number
      gstType?: string
      notes?: string; updatedBy?: string
      items: PdfItemData[]
    }
  | {
      type: 'credit-note'
      docNo: string; date: string; status: string
      customerName: string; branchCode: string; partySnapshot?: PartySnapshot
      refDocNo?: string; reason?: string
      subtotal: number; totalDiscount: number; totalTax: number; grandTotal: number
      gstType?: string
      notes?: string; updatedBy?: string
      items: PdfItemData[]
    }
  | {
      type: 'delivery'
      docNo: string; date: string; status: string
      customerName: string; branchCode: string; partySnapshot?: PartySnapshot
      deliveryAddress?: string
      notes?: string; updatedBy?: string
      items: PdfItemData[]
    }
  | {
      type: 'proposal'
      docNo: string; date: string; status: string
      customerName: string; branchCode: string; partySnapshot?: PartySnapshot
      email?: string; validUntil?: string; subject?: string
      introText?: string; terms?: string; grandTotal: number
      notes?: string; updatedBy?: string
      items: PdfItemData[]
    }
  | {
      type: 'packing-list'
      docNo: string; date: string; status: string
      customerName: string; branchCode: string; partySnapshot?: PartySnapshot
      soRef?: string; carrier?: string; trackingNo?: string
      deliveryAddress?: string; packingNotes?: string
      totalPackedQty?: number; totalWeightKg?: number
      notes?: string
      items: PdfItemData[]
    }
  | {
      type: 'proforma'
      docNo: string; date: string; status: string
      customerName: string; branchCode: string; partySnapshot?: PartySnapshot
      proposalRef?: string
      subtotal: number; totalDiscount: number; totalTax: number; grandTotal: number
      taxMode?: string
      gstType?: string
      notes?: string
      items: PdfItemData[]
    }

type Props = {
  doc: PdfDocData
  /** @deprecated the company name now comes from the organisation profile */
  brandName?: string
  onClose: () => void
  /** Open with the Email form showing; onEmailed runs once the document has been sent */
  autoEmail?: boolean
  onEmailed?: () => void
}

// ── Title helper ──────────────────────────────────────────────────────────────
function docTitle(type: PdfDocData['type']): string {
  return {
    'invoice':      'SALES INVOICE',
    'credit-note':  'CREDIT NOTE',
    'delivery':     'DELIVERY CHALLAN',
    'proposal':     'SALES PROPOSAL',
    'packing-list': 'PACKING LIST',
    'proforma':     'PROFORMA INVOICE',
  }[type]
}

// ── Label helper ──────────────────────────────────────────────────────────────
function LabelVal({ label, value }: { label: string; value: string | undefined }) {
  if (!value) return null
  return (
    <div style={{ marginBottom: '0.25rem', fontSize: '0.83rem', color: '#1e293b' }}>
      <span style={{ color: '#64748b', marginRight: '0.4rem', fontSize: '0.78rem' }}>{label}:</span>
      {value}
    </div>
  )
}

// ── Barcode ───────────────────────────────────────────────────────────────────
function DocBarcode({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    if (ref.current && value) {
      JsBarcode(ref.current, value, {
        format: 'CODE128',
        lineColor: '#1e293b',
        width: 1.5,
        height: 36,
        displayValue: true,
        fontSize: 9,
        textMargin: 2,
        margin: 0,
        background: '#ffffff',
      })
    }
  }, [value])
  return <svg ref={ref} style={{ display: 'block', maxWidth: 160 }} />
}

// ── Status badge ──────────────────────────────────────────────────────────────
function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, React.CSSProperties> = {
    Posted:     { background: '#dbeafe', color: '#1d4ed8' },
    Paid:       { background: '#dcfce7', color: '#166534' },
    Issued:     { background: '#dbeafe', color: '#1d4ed8' },
    Accepted:   { background: '#dcfce7', color: '#166534' },
    Delivered:  { background: '#dcfce7', color: '#166534' },
    Dispatched: { background: '#dbeafe', color: '#1d4ed8' },
    Packed:     { background: '#fef9c3', color: '#a16207' },
    Sent:       { background: '#dbeafe', color: '#1d4ed8' },
    Settled:    { background: '#dcfce7', color: '#166534' },
    Cancelled:  { background: '#fef2f2', color: '#b91c1c' },
    Rejected:   { background: '#fef2f2', color: '#b91c1c' },
    Draft:      { background: '#f1f5f9', color: '#475569' },
  }
  const style = colors[status] ?? { background: '#f1f5f9', color: '#475569' }
  return (
    <span style={{ ...style, borderRadius: 99, padding: '2px 10px', fontSize: '0.72rem', fontWeight: 700, display: 'inline-block' }}>
      {status}
    </span>
  )
}

// ── Table styles ──────────────────────────────────────────────────────────────
const TH: React.CSSProperties = {
  padding: '0.45rem 0.5rem', background: '#f8fafc', borderBottom: '2px solid #e2e8f0',
  fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textAlign: 'left',
}
const TD: React.CSSProperties = {
  padding: '0.45rem 0.5rem', borderBottom: '1px solid #f1f5f9',
  fontSize: '0.82rem', color: '#1e293b', verticalAlign: 'top',
}
const TDR: React.CSSProperties = { ...TD, textAlign: 'right' }
const THR: React.CSSProperties = { ...TH, textAlign: 'right' }

// ── Invoice / Credit Note items table ─────────────────────────────────────────
function FinanceItemsTable({ items }: { items: PdfItemData[] }) {
  return (
    <table className="pdf-items" style={{ width: '100%', borderCollapse: 'collapse', marginTop: '0.75rem' }}>
      <thead>
        <tr>
          <th style={{ ...TH, width: '3%' }}>#</th>
          <th style={{ ...TH, width: '35%' }}>Product / Description</th>
          <th style={{ ...THR, width: '6%' }}>Qty</th>
          <th style={{ ...TH, width: '6%' }}>Unit</th>
          <th style={{ ...THR, width: '12%' }}>Unit Price</th>
          <th style={{ ...THR, width: '8%' }}>Disc%</th>
          <th style={{ ...THR, width: '8%' }}>Tax%</th>
          <th style={{ ...THR, width: '13%' }}>Amount</th>
          <th style={{ ...THR, width: '9%' }}>Total</th>
        </tr>
      </thead>
      <tbody>
        {items.map(it => (
          <tr key={it.no}>
            <td style={TD}>{it.no}</td>
            <td style={TD}>{it.name}</td>
            <td style={TDR}>{it.qty}</td>
            <td style={TD}>{it.unit}</td>
            <td style={TDR}>{INR(it.unitPrice)}</td>
            <td style={TDR}>{it.discountPct ?? 0}%</td>
            <td style={TDR}>{it.taxPct ?? 0}%</td>
            <td style={TDR}>{INR(it.amount)}</td>
            <td style={{ ...TDR, fontWeight: 600 }}>{INR(it.total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function FinanceTotals({ subtotal, totalDiscount, totalTax, grandTotal, gstType }: { subtotal: number; totalDiscount: number; totalTax: number; grandTotal: number; gstType?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.75rem' }}>
      <div className="pdf-totals" style={{ minWidth: 260, fontSize: '0.83rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#475569' }}>
          <span>Subtotal</span><span>{INR(subtotal)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#dc2626' }}>
          <span>Discount</span><span>− {INR(totalDiscount)}</span>
        </div>
        {totalTax > 0 && gstType === 'igst' && (
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#0891b2' }}>
            <span>IGST</span><span>+ {INR(totalTax)}</span>
          </div>
        )}
        {totalTax > 0 && gstType !== 'igst' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#0891b2' }}>
              <span>CGST</span><span>+ {INR(totalTax / 2)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#0891b2' }}>
              <span>SGST</span><span>+ {INR(totalTax / 2)}</span>
            </div>
          </>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderTop: '2px solid #1e293b', fontWeight: 700, fontSize: '0.9rem', color: '#0f172a' }}>
          <span>Grand Total</span><span>{INR(grandTotal)}</span>
        </div>
      </div>
    </div>
  )
}

// ── Invoice-type documents print on the shared invoice sheet (same as Quick Invoice) ──
function toInvoiceSheet(doc: PdfDocData): InvoiceSheetData | null {
  if (doc.type !== 'invoice' && doc.type !== 'proforma' && doc.type !== 'credit-note' && doc.type !== 'proposal') return null
  const lines = doc.items.map(it => {
    const rate = Number(it.unitPrice) || 0, qty = Number(it.qty) || 0
    const gross = it.amount !== undefined ? Number(it.amount) : qty * rate
    return {
      name: it.name, unit: it.unit, qty, rate, discPct: Number(it.discountPct) || 0, taxPct: Number(it.taxPct) || 0,
      taxable: gross - (Number(it.discountAmount) || 0),
      tax: it.taxAmount !== undefined ? Number(it.taxAmount) : undefined,
    }
  })
  const treatment = 'gstType' in doc && doc.gstType === 'igst' ? 'inter' as const : 'intra' as const
  // The customer's details as they were on the document (history never changes), over today's record
  const base = { partyKind: 'customer' as const, partyName: doc.customerName, ...sheetPartyDetails(doc), lines, treatment, grandTotal: doc.grandTotal }
  const customerSign = { signNote: 'Received the above goods in good condition', signLabel: 'Customer Seal & Signature' }
  switch (doc.type) {
    case 'invoice': return {
      ...base, ...customerSign, title: 'Tax Invoice', noun: 'invoice', copyLabel: 'Original for Recipient', partyLabel: 'Billed To',
      partyAddress: doc.billTo || doc.partySnapshot?.address, shipTo: doc.shipTo, notes: doc.notes,
      details: [['Invoice No', doc.docNo], ['Invoice Date', sheetDate(doc.date)], ['Due Date', sheetDate(doc.dueDate)], ['Branch', doc.branchCode]],
    }
    case 'proforma': return {
      ...base, title: 'Proforma Invoice', noun: 'proforma invoice', partyLabel: 'Billed To',
      notes: [doc.notes, 'This is a Proforma Invoice and not a demand for payment. A tax invoice will follow on order confirmation.'].filter(Boolean).join('\n'),
      details: [['Proforma No', doc.docNo], ['Date', sheetDate(doc.date)], ['Proposal Ref', doc.proposalRef],
        ['Prices', doc.taxMode === 'inclusive' ? 'Inclusive of GST' : doc.taxMode === 'exempt' ? 'GST exempt' : undefined], ['Branch', doc.branchCode]],
      signNote: 'We confirm the order on these terms', signLabel: 'Customer Seal & Signature',
    }
    case 'credit-note': return {
      ...base, title: 'Credit Note', noun: 'credit note', partyLabel: 'Credit To', wordsLabel: 'Amount Credited (in words)',
      notes: doc.notes,
      details: [['Credit Note No', doc.docNo], ['Date', sheetDate(doc.date)], ['Against Invoice', doc.refDocNo], ['Reason', doc.reason], ['Branch', doc.branchCode]],
      signNote: 'Received this credit note', signLabel: 'Customer Seal & Signature',
    }
    case 'proposal': return {
      ...base, title: 'Quotation', noun: 'quotation', partyLabel: 'Quotation For', wordsLabel: 'Amount (in words)',
      terms: doc.terms, notes: [doc.introText, doc.notes].filter(Boolean).join('\n'),
      details: [['Quotation No', doc.docNo], ['Quotation Date', sheetDate(doc.date)], ['Valid Until', sheetDate(doc.validUntil)], ['Subject', doc.subject], ['Branch', doc.branchCode]],
      signNote: 'We accept this quotation and its terms', signLabel: 'Accepted by (Customer Seal & Signature)',
    }
  }
}

// ── Main component ────────────────────────────────────────────────────────────
export default function SalesPdfViewer({ doc, onClose, autoEmail, onEmailed }: Props) {
  const title = docTitle(doc.type)
  const tpl = useDocTemplate('sales')
  const priced = doc.type === 'invoice' || doc.type === 'proforma' || doc.type === 'proposal' || doc.type === 'credit-note'
  const sheet = toInvoiceSheet(doc)
  const pageRef = useRef<HTMLDivElement>(null)
  // The page is drawn at A4 width and scaled to fit narrow screens (printing / email stay full size)
  const deskRef = useRef<HTMLDivElement>(null)
  useFitPage(deskRef)
  const canPage = usePageAccess()
  const canPrint = canPage(DOC_PAGE[doc.type] ?? '', 'print'), canEmail = canPage(DOC_PAGE[doc.type] ?? '', 'email')
  const [emailing, setEmailing] = useState(!!autoEmail && canEmail)
  if (sheet) return <InvoiceSheetViewer data={sheet} onClose={onClose} toolbarTitle={`${title} — ${doc.docNo}`} docType={doc.type} docNo={doc.docNo} autoEmail={autoEmail} onEmailed={onEmailed}/>

  const headerSection = (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1.25rem', paddingBottom: '1rem', borderBottom: `2px solid ${tpl.primaryColor}` }}>
      <div style={{ minWidth: 0 }}>
        <DocLetterhead cfg={tpl} />
        {doc.branchCode && <div className="branch-meta" style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '0.35rem' }}>Branch: <BranchTag code={doc.branchCode} always/></div>}
      </div>
      <div style={{ textAlign: 'right', flexShrink: 0 }}>
        <div style={{ fontSize: '0.72rem', color: tpl.primaryColor, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '0.2rem' }}>{title}</div>
        <div style={{ fontWeight: 700, fontSize: '1.1rem', color: '#0f172a' }}>{doc.docNo}</div>
        <div style={{ marginTop: '0.4rem' }}><StatusBadge status={doc.status} /></div>
        <div style={{ marginTop: '0.6rem', display: 'flex', justifyContent: 'flex-end' }}>
          <DocBarcode value={doc.docNo} />
        </div>
      </div>
    </div>
  )

  const renderBody = () => {
    if (doc.type === 'invoice') {
      return (
        <>
          <div className="pdf-parties" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>Bill To</div>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a' }}>{doc.customerName}</div>
              {doc.billTo && <div style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'pre-line', marginTop: '0.2rem' }}>{doc.billTo}</div>}
            </div>
            <div>
              <LabelVal label="Invoice Date" value={fmtDate(doc.date)} />
              <LabelVal label="Due Date" value={fmtDate(doc.dueDate)} />
              {doc.shipTo && <div style={{ marginTop: '0.5rem' }}>
                <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.2rem' }}>Ship To</div>
                <div style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'pre-line' }}>{doc.shipTo}</div>
              </div>}
            </div>
          </div>
          <FinanceItemsTable items={doc.items} />
          <FinanceTotals subtotal={doc.subtotal} totalDiscount={doc.totalDiscount} totalTax={doc.totalTax} grandTotal={doc.grandTotal} gstType={doc.gstType} />
          {doc.notes && <div className="pdf-notes" style={{ marginTop: '1rem', padding: '0.75rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.8rem', color: '#475569' }}>
            <strong style={{ color: '#1e293b' }}>Notes:</strong> {doc.notes}
          </div>}
        </>
      )
    }

    if (doc.type === 'credit-note') {
      return (
        <>
          <div className="pdf-parties" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>Customer</div>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a' }}>{doc.customerName}</div>
            </div>
            <div>
              <LabelVal label="Date" value={fmtDate(doc.date)} />
              <LabelVal label="Ref Invoice" value={doc.refDocNo} />
              <LabelVal label="Reason" value={doc.reason} />
            </div>
          </div>
          <FinanceItemsTable items={doc.items} />
          <FinanceTotals subtotal={doc.subtotal} totalDiscount={doc.totalDiscount} totalTax={doc.totalTax} grandTotal={doc.grandTotal} gstType={doc.gstType} />
          {doc.notes && <div className="pdf-notes" style={{ marginTop: '1rem', padding: '0.75rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.8rem', color: '#475569' }}>
            <strong style={{ color: '#1e293b' }}>Notes:</strong> {doc.notes}
          </div>}
        </>
      )
    }

    if (doc.type === 'delivery') {
      return (
        <>
          <div className="pdf-parties" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>Deliver To</div>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a' }}>{doc.customerName}</div>
              {doc.deliveryAddress && <div style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'pre-line', marginTop: '0.2rem' }}>{doc.deliveryAddress}</div>}
            </div>
            <div>
              <LabelVal label="Date" value={fmtDate(doc.date)} />
            </div>
          </div>
          <table className="pdf-items" style={{ width: '100%', borderCollapse: 'collapse', marginTop: '0.75rem' }}>
            <thead>
              <tr>
                <th style={{ ...TH, width: '4%' }}>#</th>
                <th style={{ ...TH, width: '50%' }}>Product</th>
                <th style={{ ...THR, width: '10%' }}>Qty</th>
                <th style={{ ...TH, width: '10%' }}>Unit</th>
                <th style={{ ...TH, width: '26%' }}>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {doc.items.map(it => (
                <tr key={it.no}>
                  <td style={TD}>{it.no}</td>
                  <td style={TD}>{it.name}</td>
                  <td style={TDR}>{it.qty}</td>
                  <td style={TD}>{it.unit}</td>
                  <td style={{ ...TD, color: '#64748b' }}>{it.remarks ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {doc.notes && <div className="pdf-notes" style={{ marginTop: '1rem', padding: '0.75rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.8rem', color: '#475569' }}>
            <strong style={{ color: '#1e293b' }}>Notes:</strong> {doc.notes}
          </div>}
          <div className="pdf-signs" style={{ marginTop: '2rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', fontSize: '0.8rem', color: '#475569' }}>
            <div><div style={{ borderTop: '1px solid #cbd5e1', paddingTop: '0.4rem', marginTop: '2rem', textAlign: 'center', color: '#94a3b8' }}>Authorized Signature</div></div>
            <div><div style={{ borderTop: '1px solid #cbd5e1', paddingTop: '0.4rem', marginTop: '2rem', textAlign: 'center', color: '#94a3b8' }}>Receiver Signature & Date</div></div>
          </div>
        </>
      )
    }

    if (doc.type === 'proposal') {
      return (
        <>
          <div className="pdf-parties" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>Prepared For</div>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a' }}>{doc.customerName}</div>
              {doc.email && <div style={{ fontSize: '0.8rem', color: '#475569', marginTop: '0.1rem' }}>{doc.email}</div>}
            </div>
            <div>
              <LabelVal label="Date" value={fmtDate(doc.date)} />
              <LabelVal label="Valid Until" value={fmtDate(doc.validUntil)} />
            </div>
          </div>
          {doc.subject && <div style={{ marginBottom: '0.75rem', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: 6, fontWeight: 600, color: '#0f172a', fontSize: '0.9rem' }}>
            {doc.subject}
          </div>}
          {doc.introText && <div style={{ marginBottom: '1rem', fontSize: '0.83rem', color: '#475569', whiteSpace: 'pre-line' }}>{doc.introText}</div>}
          <table className="pdf-items" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ ...TH, width: '4%' }}>#</th>
                <th style={{ ...TH, width: '42%' }}>Description</th>
                <th style={{ ...THR, width: '8%' }}>Qty</th>
                <th style={{ ...TH, width: '8%' }}>Unit</th>
                <th style={{ ...THR, width: '14%' }}>Unit Price</th>
                <th style={{ ...THR, width: '8%' }}>Disc%</th>
                <th style={{ ...THR, width: '8%' }}>Tax%</th>
                <th style={{ ...THR, width: '8%' }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {doc.items.map(it => (
                <tr key={it.no}>
                  <td style={TD}>{it.no}</td>
                  <td style={TD}>{it.name}</td>
                  <td style={TDR}>{it.qty}</td>
                  <td style={TD}>{it.unit}</td>
                  <td style={TDR}>{INR(it.unitPrice)}</td>
                  <td style={TDR}>{it.discountPct ?? 0}%</td>
                  <td style={TDR}>{it.taxPct ?? 0}%</td>
                  <td style={{ ...TDR, fontWeight: 600 }}>{INR(it.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.75rem' }}>
            <div style={{ minWidth: 200, fontSize: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderTop: '2px solid #1e293b', fontWeight: 700, color: '#0f172a' }}>
                <span>Grand Total</span><span>{INR(doc.grandTotal)}</span>
              </div>
            </div>
          </div>
          {doc.notes && <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.8rem', color: '#475569' }}>
            <strong style={{ color: '#1e293b' }}>Notes:</strong> {doc.notes}
          </div>}
        </>
      )
    }

    if (doc.type === 'proforma') {
      return (
        <>
          <div className="pdf-parties" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>Bill To</div>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a' }}>{doc.customerName}</div>
            </div>
            <div>
              <LabelVal label="Date" value={fmtDate(doc.date)} />
              <LabelVal label="Proposal Ref" value={doc.proposalRef} />
              {doc.taxMode && doc.taxMode !== 'exclusive' && (
                <div style={{ marginTop: '0.25rem', fontSize: '0.75rem', color: '#7c3aed', fontWeight: 600 }}>
                  Tax: {doc.taxMode === 'inclusive' ? 'Inclusive' : 'Exempt'}
                </div>
              )}
            </div>
          </div>
          <FinanceItemsTable items={doc.items} />
          <FinanceTotals subtotal={doc.subtotal} totalDiscount={doc.totalDiscount} totalTax={doc.totalTax} grandTotal={doc.grandTotal} gstType={doc.gstType} />
          {doc.notes && <div className="pdf-notes" style={{ marginTop: '1rem', padding: '0.75rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.8rem', color: '#475569' }}>
            <strong style={{ color: '#1e293b' }}>Notes:</strong> {doc.notes}
          </div>}
          <div style={{ marginTop: '2rem', padding: '0.75rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 6, fontSize: '0.78rem', color: '#92400e', textAlign: 'center' }}>
            This is a Proforma Invoice and not a demand for payment. A formal invoice will follow upon order confirmation.
          </div>
        </>
      )
    }

    // packing-list
    return (
      <>
        <div className="pdf-parties" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
          <div>
            <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>Customer</div>
            <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a' }}>{doc.customerName}</div>
            {doc.deliveryAddress && <div style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'pre-line', marginTop: '0.2rem' }}>{doc.deliveryAddress}</div>}
          </div>
          <div>
            <LabelVal label="Date" value={fmtDate(doc.date)} />
            <LabelVal label="S/O Reference" value={doc.soRef} />
            <LabelVal label="Carrier" value={doc.carrier} />
            <LabelVal label="Tracking No." value={doc.trackingNo} />
          </div>
        </div>
        <table className="pdf-items" style={{ width: '100%', borderCollapse: 'collapse', marginTop: '0.75rem' }}>
          <thead>
            <tr>
              <th style={{ ...TH, width: '4%' }}>#</th>
              <th style={{ ...TH, width: '38%' }}>Product</th>
              <th style={{ ...THR, width: '11%' }}>Ordered</th>
              <th style={{ ...THR, width: '11%' }}>Packed</th>
              <th style={{ ...TH, width: '9%' }}>Unit</th>
              <th style={{ ...THR, width: '11%' }}>Weight (kg)</th>
              <th style={{ ...TH, width: '16%' }}>Remarks</th>
            </tr>
          </thead>
          <tbody>
            {doc.items.map(it => (
              <tr key={it.no}>
                <td style={TD}>{it.no}</td>
                <td style={TD}>{it.name}</td>
                <td style={TDR}>{it.orderedQty ?? '—'}</td>
                <td style={{ ...TDR, fontWeight: 600 }}>{it.packedQty ?? '—'}</td>
                <td style={TD}>{it.unit}</td>
                <td style={TDR}>{it.weightKg ?? '—'}</td>
                <td style={{ ...TD, color: '#64748b' }}>{it.remarks ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: 'flex', gap: '2rem', marginTop: '0.75rem', fontSize: '0.83rem', fontWeight: 600, color: '#1e293b', justifyContent: 'flex-end' }}>
          <span>Total Packed Qty: {doc.totalPackedQty ?? 0}</span>
          <span>Total Weight: {(doc.totalWeightKg ?? 0).toFixed(2)} kg</span>
        </div>
        {doc.packingNotes && <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.8rem', color: '#475569' }}>
          <strong style={{ color: '#1e293b' }}>Packing Notes:</strong> {doc.packingNotes}
        </div>}
        {doc.notes && <div style={{ marginTop: '0.5rem', padding: '0.75rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.8rem', color: '#475569' }}>
          <strong style={{ color: '#1e293b' }}>Notes:</strong> {doc.notes}
        </div>}
      </>
    )
  }

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1200,
        background: '#e2e8f0',
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
      }}
    >
      {/* Toolbar — screen only */}
      <div
        className="pdf-no-print pdf-toolbar"
        style={{
          display: 'flex', alignItems: 'center', gap: '0.75rem',
          padding: '0.65rem 1.25rem',
          background: '#fff', borderBottom: '1px solid #e2e8f0',
          flexShrink: 0, boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
        }}
      >
        <button
          className="coa-btn-outline"
          style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}
          onClick={onClose}
        >
          <ArrowLeft size={14}/> Back
        </button>
        <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0f172a', flex: 1 }}>
          {title} — {doc.docNo}
        </span>
        {canEmail && <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }} onClick={() => setEmailing(true)}>
          <Mail size={14}/> Email
        </button>}
        {canPrint && <button
          className="coa-btn-primary"
          style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
          onClick={() => printPage(pageRef.current, `${title} ${doc.docNo}`)}
        >
          <Printer size={14}/> Save PDF
        </button>}
      </div>

      {/* Scrollable page area */}
      <div ref={deskRef} className="pdf-desk" style={{ flex: 1, overflowY: 'auto', padding: '2rem max(1.5rem, calc(50vw - 430px))' }}>
        <div
          className="pdf-print-root"
          ref={pageRef}
          style={{
            background: '#fff', borderRadius: 8,
            boxShadow: '0 4px 24px rgba(0,0,0,0.1)',
            padding: '2.5rem 3rem',
            maxWidth: 860, margin: '0 auto',
            fontFamily: FONT_STACK[tpl.fontFamily],
          }}
        >
          <DocWatermark cfg={tpl} />
          <div style={{ position: 'relative', zIndex: 1 }}>
            {headerSection}
            {renderBody()}
            <DocClosing
              cfg={tpl}
              terms={doc.type === 'proposal' ? doc.terms : undefined}
              showBank={priced && doc.type !== 'credit-note'}
              showTerms={priced}
            />
            {tpl.showVerifyQr !== false && VERIFIABLE.has(doc.type) && doc.docNo && (
              <div style={{ marginTop: '1rem' }}><VerifyBlock docNo={doc.docNo} docType={doc.type} color={tpl.primaryColor} align="left"/></div>
            )}
            <DocFooter cfg={tpl} />
          </div>
        </div>
      </div>
      {emailing && (
        <EmailDocumentDialog
          title={docTitle(doc.type).replace(/\b\w+/g, w => w[0] + w.slice(1).toLowerCase())} docType={doc.type} docNo={doc.docNo}
          party={{ kind: 'customer', name: doc.customerName }} companyName={tpl.companyName} summary={`dated ${fmtDate(doc.date)}`}
          getAttachmentHtml={() => pageRef.current ? documentHtml(pageRef.current, `${title} ${doc.docNo}`) : null}
          onSent={() => onEmailed?.()}
          onClose={() => setEmailing(false)}
        />
      )}
    </div>
  )
}
