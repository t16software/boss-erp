import { useState, useEffect, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { Package, Plus, BarChart2 } from 'lucide-react'
import type { SalesProposal, Customer, Branch, Product, InventoryData, SalesFlowData } from '../../types'
import { api } from '../../services/api'
import ProposalTab from './ProposalTab'
import PackingListTab from './PackingListTab'
import DeliveryTab, { type DVDoc, type DVSeed } from './DeliveryTab'
import InvoiceTab, { type InvoiceDoc, type InvoiceSeed } from './InvoiceTab'
import CreditNoteTab, { type CNSeed } from './CreditNoteTab'
import ProformaTab, { type ProformaDoc } from './ProformaTab'
import { isPastDue } from './salesFlow'
import { localDay } from '../../services/sales-flow.service'
import './SalesPage.css'


type Props = {
  customers: Customer[]
  branches: Branch[]
  products: Product[]
  inventoryData: InventoryData
  onInventoryUpdate: (data: InventoryData) => void
  canWrite: boolean
  tenantId: number
  activeTab: string
  onTabChange: (tab: string) => void
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  gstEnabled?: boolean
  onGoToProducts?: () => void
  /** Shared, normalised sales documents (for the flow strip and money summary) */
  sfData?: SalesFlowData
  // kept optional for backward compat with App.tsx
  orders?: unknown
  onUpdate?: unknown
}

export default function SalesPage({ customers, branches, products, inventoryData, onInventoryUpdate, canWrite, tenantId, activeTab, onTabChange, onError, onSuccess, gstEnabled = true, onGoToProducts, sfData }: Props) {
  const location = useLocation()
  const [plSeed, setPlSeed] = useState<{ customerId: number; soRef: string; proposalId?: number; items: Array<{ productName: string; orderedQty: number; unit: string }> } | null>(null)
  const [dvSeed,      setDvSeed]      = useState<DVSeed | null>(null)
  const [invoiceSeed, setInvoiceSeed] = useState<InvoiceSeed | null>(null)
  const [cnSeed,      setCnSeed]      = useState<CNSeed | null>(null)
  const [invoiceHighlightId, setInvoiceHighlightId] = useState<number | null>(null)
  const [showSummary, setShowSummary] = useState(true)

  // When navigated here from Invoices modal with state {tab:'invoice', sinvId}
  useEffect(() => {
    const state = location.state as { tab?: string; sinvId?: number } | null
    if (!state) return
    if (state.tab === 'invoice') {
      onTabChange('invoice')
      if (state.sinvId) setInvoiceHighlightId(state.sinvId)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state])

  // Tabs still report their filtered counts; the flow strip uses shared data instead
  const setCount = (_key: string) => (_counts: Record<string, number>) => {}

  const flow = useMemo(() => buildFlow(sfData, tenantId), [sfData, tenantId])

  const seedInvoiceFromDelivery = async (dv: DVDoc) => {
    try {
      const seed = await api.get<{
        partyId: number; branchCode: string; shipTo: string
        gstType: 'cgst_sgst' | 'igst'; taxMode: 'exclusive' | 'inclusive' | 'exempt'
        items: import('./InvoiceTab').InvItem[]
      }>(`/sales-flow/delivery-vouchers/${dv.id}/invoice-seed`)
      setInvoiceSeed({
        partyId:    seed.partyId ?? dv.customerId,
        fromRef:    dv.dvNo,
        dvId:       dv.id,
        branchCode: seed.branchCode || dv.branchCode,
        gstType:    seed.gstType,
        taxMode:    seed.taxMode,
        items:      seed.items,
      })
    } catch {
      // Fallback: create seed with zero prices
      setInvoiceSeed({
        partyId:    dv.customerId,
        fromRef:    dv.dvNo,
        dvId:       dv.id,
        branchCode: dv.branchCode,
        items:      (dv.items ?? []).map((i, idx) => ({
          id: idx + 1, productName: i.productName, qty: i.qty, unit: i.unit,
          unitPrice: 0, discountPct: 0, taxPct: 18,
          amount: 0, discountAmount: 0, taxAmount: 0, total: 0,
        })),
      })
    }
    onTabChange('invoice')
  }

  const seedCreditNoteFromInvoice = (inv: InvoiceDoc) => {
    setCnSeed({
      partyId:    inv.partyId ?? 0,
      sinvId:     inv.id,
      fromRef:    inv.docNo,
      branchCode: inv.branchCode,
      items:      inv.items ?? [],
      gstType:    inv.gstType,
    })
    onTabChange('credit-note')
  }

  const seedInvoiceFromProforma = (pi: ProformaDoc) => {
    setInvoiceSeed({
      partyId:    pi.partyId,
      fromRef:    pi.docNo,
      taxMode:    pi.taxMode ?? 'exclusive',
      gstType:    pi.gstType ?? 'cgst_sgst',
      items:      (pi.items ?? []).map(i => ({
        id: i.id, productName: i.productName, qty: i.qty, unit: i.unit,
        unitPrice: i.unitPrice, discountPct: i.discountPct, taxPct: i.taxPct,
        amount: i.amount, discountAmount: i.discountAmount, taxAmount: i.taxAmount,
        total: i.total,
      })),
    })
    onTabChange('invoice')
  }

  const inr = (v: number) => '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 0 })
  const step = flow.steps.find(st => st.key === activeTab)

  return (
    <div className="coa-page sl">
      {/* ── Tabs (same layout as the Purchases page) ─────────────────────── */}
      <div className="coa-tab-nav" style={{ marginBottom: showSummary && step ? '0.15rem' : '0.5rem', alignItems: 'center' }}>
        {SALES_TABS.map(t => (
          <button key={t.key} className={`coa-tab-btn${activeTab === t.key ? ' active' : ''}`} onClick={() => onTabChange(t.key)}>
            {t.label}
          </button>
        ))}
        {sfData && (
          <button
            type="button"
            className="sl-summary-toggle"
            onClick={() => setShowSummary(v => !v)}
            title={showSummary ? 'Hide summary' : 'Show summary'}
            aria-pressed={showSummary}
          >
            <BarChart2 size={15} strokeWidth={2.5}/>
          </button>
        )}
      </div>

      {/* ── Summary bar: counts for this tab + receivables ───────────────── */}
      {showSummary && sfData && step && (
        <div className="sl-summary">
          <span className="sl-summary-label">Summary</span>
          <span className="sl-summary-sep"/>
          <span><strong>{step.total}</strong> {step.noun}{step.total !== 1 ? 's' : ''}</span>
          {step.todo > 0 && <span className="tab-count-badge tab-count-amber">{step.todo} {step.todoLabel}</span>}
          {step.extra && <span className="tab-count-badge tab-count-blue">{step.extra}</span>}
          {(activeTab === 'invoice' || activeTab === 'credit-note') && (
            <>
              <span className="sl-summary-sep"/>
              <span>Invoiced this month <strong>{inr(flow.money.monthBilled)}</strong></span>
              <span>Outstanding <strong>{inr(flow.money.outstanding)}</strong></span>
              <span className={flow.money.overdue > 0 ? 'sl-summary-bad' : ''}>Overdue <strong>{inr(flow.money.overdue)}</strong></span>
            </>
          )}
        </div>
      )}

      {products.filter(p => p.tenantId === tenantId && !p.deletedAt).length === 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', gap: '1rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#f0fdf4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Package size={28} style={{ color: '#16a34a' }}/>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1e293b', marginBottom: '0.35rem' }}>No products set up</div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>You need at least one product before creating sales documents</div>
          </div>
          {onGoToProducts && <button className="coa-btn-primary" onClick={onGoToProducts} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Plus size={14}/> Go to Products</button>}
        </div>
      ) : (
      <>{activeTab === 'proposal' ? (
        <ProposalTab
          customers={customers}
          branches={branches}
          products={products}
          tenantId={tenantId}
          canWrite={canWrite}
          onError={onError}
          onSuccess={onSuccess}
          onCountsChange={setCount('proposal')}
          onCreatePackingList={(proposal: SalesProposal) => {
            setPlSeed({
              customerId: proposal.customerId,
              soRef: proposal.proposalNo,
              proposalId: proposal.id,
              items: Array.isArray(proposal.items) ? proposal.items.map(i => ({ productName: i.description, orderedQty: i.qty, unit: i.unit })) : [],
            })
            onTabChange('packing-list')
          }}
        />
      ) : activeTab === 'packing-list' ? (
        <PackingListTab
          customers={customers}
          branches={branches}
          products={products}
          locations={inventoryData.locations}
          inventoryData={inventoryData}
          onInventoryUpdate={onInventoryUpdate}
          tenantId={tenantId}
          canWrite={canWrite}
          onError={onError}
          onSuccess={onSuccess}
          onCountsChange={setCount('packing-list')}
          seed={plSeed}
          onSeedConsumed={() => setPlSeed(null)}
          onNavigateToDelivery={(seed) => { setDvSeed(seed); onTabChange('delivery') }}
        />
      ) : activeTab === 'delivery' ? (
        <DeliveryTab
          customers={customers}
          branches={branches}
          products={products}
          tenantId={tenantId}
          canWrite={canWrite}
          onError={onError}
          onSuccess={onSuccess}
          onCreateInvoice={seedInvoiceFromDelivery}
          onCountsChange={setCount('delivery')}
          seed={dvSeed}
          onSeedConsumed={() => setDvSeed(null)}
        />
      ) : activeTab === 'invoice' ? (
        <InvoiceTab
          customers={customers}
          branches={branches}
          products={products}
          tenantId={tenantId}
          canWrite={canWrite}
          gstEnabled={gstEnabled}
          onError={onError}
          onSuccess={onSuccess}
          onCreateCreditNote={seedCreditNoteFromInvoice}
          onCountsChange={setCount('invoice')}
          seed={invoiceSeed}
          onSeedConsumed={() => setInvoiceSeed(null)}
          highlightId={invoiceHighlightId}
        />
      ) : (() => {
        if (activeTab === 'credit-note') {
          return (
            <CreditNoteTab
              customers={customers}
              branches={branches}
              products={products}
              tenantId={tenantId}
              canWrite={canWrite}
              gstEnabled={gstEnabled}
              onError={onError}
              onSuccess={onSuccess}
              onCountsChange={setCount('credit-note')}
              seed={cnSeed}
              onSeedConsumed={() => setCnSeed(null)}
            />
          )
        }
        if (activeTab === 'proforma') {
          return (
            <ProformaTab
              customers={customers}
              branches={branches}
              products={products}
              tenantId={tenantId}
              canWrite={canWrite}
              gstEnabled={gstEnabled}
              onError={onError}
              onSuccess={onSuccess}
              onCountsChange={setCount('proforma')}
              onConvertToInvoice={seedInvoiceFromProforma}
            />
          )
        }
        return null
      })()}
      </>)}
    </div>
  )
}

// ── Tabs & summary ────────────────────────────────────────────────────────────

/** Tab order and names match the sidebar's Sales submenu */
const SALES_TABS = [
  { key: 'proposal',     label: 'Sale Proposal' },
  { key: 'packing-list', label: 'Packing List' },
  { key: 'delivery',     label: 'Delivery' },
  { key: 'invoice',      label: 'Invoice' },
  { key: 'credit-note',  label: 'Credit Note' },
  { key: 'proforma',     label: 'Proforma' },
] as const

type FlowStepData = {
  key: string
  noun: string
  total: number
  todo: number
  todoLabel: string
  extra?: string
}

function buildFlow(sf: SalesFlowData | undefined, tenantId: number) {
  type Row = { id: number; status: string; tenantId?: number; [k: string]: unknown }
  const live = <T,>(xs: T[] | undefined) =>
    ((xs ?? []) as unknown as Row[]).filter(x => (x.tenantId === undefined || x.tenantId === tenantId) && x.status !== 'Cancelled')
  const proposals = live(sf?.proposals)
  const pls       = live(sf?.packingLists)
  const dvs       = live(sf?.deliveryVouchers)
  const invs      = live(sf?.invoices)
  const cns       = live(sf?.creditNotes)
  const pis       = live(sf?.proformaInvoices)

  const plFromProposal = new Set(pls.map(x => Number(x.proposalId)).filter(Boolean))
  const invFromDv      = new Set(invs.map(x => Number(x.dvId)).filter(Boolean))
  const n = (v: unknown) => Number(v) || 0
  const month = localDay(new Date()).slice(0, 7)

  const unpaid  = invs.filter(x => x.status === 'Posted' || x.status === 'Overdue')
  const overdue = unpaid.filter(x => isPastDue(x.status, x.dueDate as string) || x.status === 'Overdue')

  const notPacked   = proposals.filter(x => x.status === 'Accepted' && !plFromProposal.has(x.id)).length
  const notInvoiced = dvs.filter(x => x.status === 'Delivered' && !invFromDv.has(x.id)).length
  const steps: FlowStepData[] = [
    { key: 'proposal', noun: 'proposal', total: proposals.length,
      todo: proposals.filter(x => x.status === 'Draft' || x.status === 'Sent').length, todoLabel: 'open',
      extra: notPacked ? `${notPacked} accepted, not packed` : undefined },
    { key: 'packing-list', noun: 'packing list', total: pls.length,
      todo: pls.filter(x => x.status === 'Draft' || x.status === 'Packed').length, todoLabel: 'to dispatch' },
    { key: 'delivery', noun: 'delivery', total: dvs.length,
      todo: dvs.filter(x => x.status === 'Draft' || x.status === 'In Transit').length, todoLabel: 'to deliver',
      extra: notInvoiced ? `${notInvoiced} delivered, not invoiced` : undefined },
    { key: 'invoice', noun: 'invoice', total: invs.length,
      todo: invs.filter(x => x.status === 'Draft').length + overdue.length,
      todoLabel: overdue.length ? `need action (${overdue.length} overdue)` : 'to post',
      extra: unpaid.length ? `${unpaid.length} unpaid` : undefined },
    { key: 'proforma', noun: 'proforma', total: pis.length,
      todo: pis.filter(x => x.status === 'Draft' || x.status === 'Sent').length, todoLabel: 'open' },
    { key: 'credit-note', noun: 'credit note', total: cns.length,
      todo: cns.filter(x => x.status === 'Draft').length, todoLabel: 'draft' },
  ]

  return {
    steps,
    money: {
      monthBilled: invs.filter(x => x.status !== 'Draft' && String(x.date ?? '').startsWith(month))
                       .reduce((t, x) => t + n(x.grandTotal ?? x.amount), 0),
      outstanding: unpaid.reduce((t, x) => t + n(x.grandTotal ?? x.amount), 0),
      overdue:     overdue.reduce((t, x) => t + n(x.grandTotal ?? x.amount), 0),
    },
  }
}
