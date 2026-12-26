/**
 * PurchasePdfViewer — renders a print-ready document for any purchase flow document.
 *
 * Usage:
 *   <PurchasePdfViewer doc={doc} onClose={() => setPdfDoc(null)} />
 *
 * The letterhead, colours, terms, signature, stamp, watermark and footer come from the
 * organisation's Purchase template (Business Control → Templates).
 *
 * Call window.print() to trigger browser print dialog.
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

export type PurchasePdfItem = {
  id: number
  productName: string
  qty: number
  unit: string
  unitPrice: number
  taxPct: number
  amount: number
  taxAmount: number
  total: number
}

export type PurchasePdfDocType =
  | 'purchase-request'
  | 'purchase-quotation'
  | 'purchase-order'
  | 'grn'
  | 'purchase-invoice'
  | 'debit-note'

export type PurchasePdfDoc = {
  type: PurchasePdfDocType
  docNo: string
  date: string
  status: string
  vendorName?: string
  /** The vendor as they were on the document (party_snapshot) */
  partySnapshot?: PartySnapshot
  branchCode?: string
  requester?: string
  department?: string
  receiver?: string
  dueDate?: string
  gstType?: 'cgst_sgst' | 'igst'
  taxMode?: 'exclusive' | 'inclusive' | 'exempt'
  subtotal: number
  totalTax: number
  grandTotal: number
  notes?: string
  items: PurchasePdfItem[]
}

type Props = {
  doc: PurchasePdfDoc
  /** @deprecated the company name now comes from the organisation profile */
  brandName?: string
  onClose: () => void
  /** Open with the Email form showing; onEmailed runs once the document has been sent */
  autoEmail?: boolean
  onEmailed?: () => void
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const DOC_TITLE: Record<PurchasePdfDocType, string> = {
  'purchase-request':   'PURCHASE REQUEST',
  'purchase-quotation': 'REQUEST FOR QUOTATION',
  'purchase-order':     'PURCHASE ORDER',
  'grn':                'GOODS RECEIVED NOTE',
  'purchase-invoice':   'PURCHASE INVOICE',
  'debit-note':         'DEBIT NOTE',
}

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

function LabelVal({ label, value }: { label: string; value: string | undefined }) {
  if (!value) return null
  return (
    <div style={{ marginBottom: '0.25rem', fontSize: '0.83rem', color: '#1e293b' }}>
      <span style={{ color: '#64748b', marginRight: '0.4rem', fontSize: '0.78rem' }}>{label}:</span>
      {value}
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const lo = status.toLowerCase()
  let style: React.CSSProperties = { background: '#f1f5f9', color: '#475569' }
  if (lo === 'approved' || lo === 'paid' || lo === 'received' || lo === 'executed' || lo === 'settled')
    style = { background: '#dcfce7', color: '#166534' }
  else if (lo === 'posted' || lo === 'sent' || lo === 'issued' || lo === 'accepted' || lo === 'partial')
    style = { background: '#dbeafe', color: '#1d4ed8' }
  else if (lo === 'cancelled' || lo === 'rejected' || lo === 'overdue')
    style = { background: '#fef2f2', color: '#b91c1c' }
  else if (lo === 'pending approval')
    style = { background: '#fef9c3', color: '#854d0e' }
  return (
    <span style={{ ...style, borderRadius: 99, padding: '2px 10px', fontSize: '0.72rem', fontWeight: 700, display: 'inline-block' }}>
      {status}
    </span>
  )
}

function ItemsTable({ items }: { items: PurchasePdfItem[] }) {
  return (
    <table className="pdf-items" style={{ width: '100%', borderCollapse: 'collapse', marginTop: '0.75rem' }}>
      <thead>
        <tr>
          <th style={{ ...TH, width: '3%' }}>#</th>
          <th style={{ ...TH, width: '38%' }}>Product / Description</th>
          <th style={{ ...THR, width: '7%' }}>Qty</th>
          <th style={{ ...TH,  width: '7%' }}>Unit</th>
          <th style={{ ...THR, width: '13%' }}>Unit Price</th>
          <th style={{ ...THR, width: '8%' }}>Tax%</th>
          <th style={{ ...THR, width: '12%' }}>Amount</th>
          <th style={{ ...THR, width: '12%' }}>Total</th>
        </tr>
      </thead>
      <tbody>
        {items.map((it, i) => (
          <tr key={it.id ?? i}>
            <td style={TD}>{i + 1}</td>
            <td style={TD}>{it.productName}</td>
            <td style={TDR}>{it.qty}</td>
            <td style={TD}>{it.unit}</td>
            <td style={TDR}>{INR(it.unitPrice)}</td>
            <td style={TDR}>{it.taxPct ?? 0}%</td>
            <td style={TDR}>{INR(it.amount)}</td>
            <td style={{ ...TDR, fontWeight: 600 }}>{INR(it.total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Totals({ subtotal, totalTax, grandTotal, gstType, taxMode }: {
  subtotal: number; totalTax: number; grandTotal: number
  gstType?: 'cgst_sgst' | 'igst'; taxMode?: string
}) {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.75rem' }}>
      <div className="pdf-totals" style={{ minWidth: 240, fontSize: '0.83rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#475569' }}>
          <span>Subtotal</span><span>{INR(subtotal)}</span>
        </div>
        {taxMode !== 'exempt' && totalTax > 0 && (gstType === 'igst' ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#0891b2' }}>
            <span>IGST</span><span>+ {INR(totalTax)}</span>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#0891b2' }}>
              <span>CGST</span><span>+ {INR(totalTax / 2)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.2rem 0', color: '#0891b2' }}>
              <span>SGST</span><span>+ {INR(totalTax / 2)}</span>
            </div>
          </>
        ))}
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0', borderTop: '2px solid #1e293b', fontWeight: 700, fontSize: '0.9rem', color: '#0f172a' }}>
          <span>Grand Total</span><span>{INR(grandTotal)}</span>
        </div>
      </div>
    </div>
  )
}

// ── Purchase invoices / debit notes print on the shared invoice sheet (same as Quick Invoice) ──
function toInvoiceSheet(doc: PurchasePdfDoc): InvoiceSheetData | null {
  if (doc.type !== 'purchase-invoice' && doc.type !== 'debit-note' && doc.type !== 'purchase-order') return null
  const lines = doc.items.map(it => ({
    name: it.productName, unit: it.unit, qty: Number(it.qty) || 0, rate: Number(it.unitPrice) || 0, taxPct: Number(it.taxPct) || 0,
    taxable: Number(it.amount) || 0, tax: Number(it.taxAmount) || 0,
  }))
  const base = {
    partyKind: 'vendor' as const, partyName: doc.vendorName ?? '', ...sheetPartyDetails(doc), lines, notes: doc.notes,
    treatment: doc.gstType === 'igst' ? 'inter' as const : 'intra' as const, grandTotal: doc.grandTotal,
  }
  if (doc.type === 'purchase-order') return {
    ...base, title: 'Purchase Order', noun: 'purchase order', partyLabel: 'Order To (Supplier)', wordsLabel: 'Order Value (in words)',
    details: [['PO No', doc.docNo], ['PO Date', sheetDate(doc.date)], ['Delivery By', sheetDate(doc.dueDate)],
      ['Requested By', doc.requester], ['Department', doc.department], ['Branch', doc.branchCode]],
    signNote: 'We accept this order and its terms', signLabel: 'Supplier Seal & Signature',
  }
  return doc.type === 'purchase-invoice'
    ? { ...base, title: 'Purchase Invoice', noun: 'purchase invoice', partyLabel: 'Supplier (Billed From)',
        details: [['Bill No', doc.docNo], ['Bill Date', sheetDate(doc.date)], ['Due Date', sheetDate(doc.dueDate)], ['Branch', doc.branchCode]],
        signNote: 'Goods received and checked', signLabel: 'Received By (Stores)' }
    : { ...base, title: 'Debit Note', noun: 'debit note', partyLabel: 'Debit To (Supplier)', wordsLabel: 'Amount Debited (in words)',
        details: [['Debit Note No', doc.docNo], ['Date', sheetDate(doc.date)], ['Branch', doc.branchCode]],
        signNote: 'Received this debit note', signLabel: 'Supplier Seal & Signature' }
}

// ── Main component ────────────────────────────────────────────────────────────

export default function PurchasePdfViewer({ doc, onClose, autoEmail, onEmailed }: Props) {
  const title = DOC_TITLE[doc.type]
  const tpl = useDocTemplate('purchase')
  const sheet = toInvoiceSheet(doc)
  const pageRef = useRef<HTMLDivElement>(null)
  // The page is drawn at A4 width and scaled to fit narrow screens (printing / email stay full size)
  const deskRef = useRef<HTMLDivElement>(null)
  useFitPage(deskRef)
  const canPage = usePageAccess()
  const canPrint = canPage(DOC_PAGE[doc.type] ?? '', 'print'), canEmail = canPage(DOC_PAGE[doc.type] ?? '', 'email')
  const [emailing, setEmailing] = useState(!!autoEmail && canEmail)
  if (sheet) return <InvoiceSheetViewer kind="purchase" data={sheet} onClose={onClose} toolbarTitle={`${title} — ${doc.docNo}`} docType={doc.type} docNo={doc.docNo} autoEmail={autoEmail} onEmailed={onEmailed}/>

  const partyLabel = doc.type === 'purchase-request' ? 'Requested By' : 'Vendor'

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1200, background: '#e2e8f0', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

      {/* Toolbar — screen only */}
      <div className="pdf-no-print pdf-toolbar" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.65rem 1.25rem', background: '#fff', borderBottom: '1px solid #e2e8f0', flexShrink: 0, boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
        <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={onClose}>
          <ArrowLeft size={14}/> Back
        </button>
        <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0f172a', flex: 1 }}>
          {title} — {doc.docNo}
        </span>
        {canEmail && <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }} onClick={() => setEmailing(true)}>
          <Mail size={14}/> Email
        </button>}
        {canPrint && <button className="coa-btn-primary" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }} onClick={() => printPage(pageRef.current, `${title} ${doc.docNo}`)}>
          <Printer size={14}/> Save PDF
        </button>}
      </div>

      {/* Scrollable page area */}
      <div ref={deskRef} className="pdf-desk" style={{ flex: 1, overflowY: 'auto', padding: '2rem max(1.5rem, calc(50vw - 430px))' }}>
        <div
          className="pdf-print-root"
          ref={pageRef}
          style={{
            background: '#fff',
            borderRadius: 8,
            boxShadow: '0 2px 16px rgba(0,0,0,0.08)',
            padding: '2.5rem',
            minHeight: '297mm',
            maxWidth: 860,
            margin: '0 auto',
            fontFamily: FONT_STACK[tpl.fontFamily],
          }}
        >
          <DocWatermark cfg={tpl} />
          <div style={{ position: 'relative', zIndex: 1 }}>
          {/* Header */}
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

          {/* Meta */}
          <div className="pdf-parties" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>{partyLabel}</div>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a' }}>
                {doc.vendorName ?? doc.requester ?? '—'}
              </div>
              {doc.department && <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '0.1rem' }}>{doc.department}</div>}
            </div>
            <div>
              <LabelVal label="Date" value={fmtDate(doc.date)} />
              {doc.dueDate && <LabelVal label="Due Date" value={fmtDate(doc.dueDate)} />}
              {doc.requester && doc.type !== 'purchase-request' && <LabelVal label="Requester" value={doc.requester} />}
              {doc.receiver && doc.type === 'grn' && <LabelVal label="Received By" value={doc.receiver} />}
            </div>
          </div>

          {/* Items */}
          {doc.items.length > 0 && <ItemsTable items={doc.items} />}

          {/* Totals */}
          {doc.grandTotal > 0 && (
            <Totals subtotal={doc.subtotal} totalTax={doc.totalTax} grandTotal={doc.grandTotal} gstType={doc.gstType} taxMode={doc.taxMode} />
          )}

          {/* Notes */}
          {doc.notes && (
            <div className="pdf-notes" style={{ marginTop: '1rem', padding: '0.75rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.8rem', color: '#475569' }}>
              <strong style={{ color: '#1e293b' }}>Notes:</strong> {doc.notes}
            </div>
          )}

          {/* Terms (PO / RFQ), our signature + stamp */}
          {doc.type !== 'purchase-invoice' && (
            <DocClosing cfg={tpl} showBank={false} showTerms={doc.type === 'purchase-order' || doc.type === 'purchase-quotation'} />
          )}

          {/* Counter-signature for PO / GRN */}
          {(doc.type === 'purchase-order' || doc.type === 'grn') && (
            <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-start', fontSize: '0.76rem', color: '#64748b' }}>
              <div style={{ borderTop: '1px solid #94a3b8', paddingTop: '0.4rem', textAlign: 'center', minWidth: 180, fontWeight: 600 }}>
                {doc.type === 'grn' ? 'Received By & Date' : 'Supplier Acknowledgement'}
              </div>
            </div>
          )}

          {tpl.showVerifyQr !== false && VERIFIABLE.has(doc.type) && doc.docNo && (
            <div style={{ marginTop: '1rem' }}><VerifyBlock docNo={doc.docNo} docType={doc.type} color={tpl.primaryColor} align="left"/></div>
          )}
          <DocFooter cfg={tpl} />
          </div>
        </div>
      </div>
      {emailing && (
        <EmailDocumentDialog
          title={title.toLowerCase().split(' ').map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ')} docType={doc.type} docNo={doc.docNo}
          party={doc.vendorName ? { kind: 'vendor', name: doc.vendorName } : undefined}
          companyName={tpl.companyName} summary={`dated ${fmtDate(doc.date)}`}
          getAttachmentHtml={() => pageRef.current ? documentHtml(pageRef.current, `${title} ${doc.docNo}`) : null}
          onSent={() => onEmailed?.()}
          onClose={() => setEmailing(false)}
        />
      )}
    </div>
  )
}
