import { useState, useEffect, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { Package, Plus } from 'lucide-react'
import type { SalesProposal, Customer, Branch, Product, InventoryData, SalesFlowData } from '../../types'
import { api } from '../../services/api'
import ProposalTab from './ProposalTab'
import PackingListTab from './PackingListTab'
import DeliveryTab, { type DVDoc, type DVSeed } from './DeliveryTab'
import InvoiceTab, { type InvoiceDoc, type InvoiceSeed } from './InvoiceTab'
import CreditNoteTab, { type CNSeed } from './CreditNoteTab'
import ProformaTab, { type ProformaDoc } from './ProformaTab'
import { isPastDue } from './salesFlow'
import { withSource } from './lineSource'
import { localDay } from '../../services/sales-flow.service'
import { usePageAccess, SALES_TAB_PAGE } from '../../services/rolePermissions'
import './SalesPage.css'


type Props = {
  customers: Customer[]
  branches: Branch[]
  products: Product[]
  inventoryData: InventoryData
  onInventoryUpdate: (data: InventoryData) => void
  canWrite: boolean
  canBulkDelete?: boolean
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

export default function SalesPage({ customers, branches, products, inventoryData, onInventoryUpdate, canWrite, canBulkDelete = false, tenantId, activeTab, onTabChange, onError, onSuccess, gstEnabled = true, onGoToProducts, sfData }: Props) {
  const location = useLocation()
  const [plSeed, setPlSeed] = useState<{ customerId: number; soRef: string; proposalId?: number; items: Array<{ productName: string; orderedQty: number; unit: string }> } | null>(null)
  const [dvSeed,      setDvSeed]      = useState<DVSeed | null>(null)
  const [invoiceSeed, setInvoiceSeed] = useState<InvoiceSeed | null>(null)
  const [cnSeed,      setCnSeed]      = useState<CNSeed | null>(null)
  const [invoiceHighlightId, setInvoiceHighlightId] = useState<number | null>(null)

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

  /** Delivery challan → invoice: what it delivered and is not billed yet (several invoices may bill one challan) */
  const seedInvoiceFromDelivery = async (dv: DVDoc) => {
    try {
      const seed = await api.get<{
        partyId: number; branchCode: string; shipTo: string
        gstType: 'cgst_sgst' | 'igst'; taxMode: 'exclusive' | 'inclusive' | 'exempt'
        items: import('./InvoiceTab').InvItem[]; billedOn?: string[]
      }>(`/sales-flow/delivery-vouchers/${dv.id}/invoice-seed`)
      setInvoiceSeed({
        partyId:    seed.partyId ?? dv.customerId,
        fromRef:    dv.dvNo,
        dvId:       dv.id,
        billedOn:   seed.billedOn,
        branchCode: seed.branchCode || dv.branchCode,
        gstType:    seed.gstType,
        taxMode:    seed.taxMode,
        shipTo:     seed.shipTo || dv.deliveryAddress,
        items:      withSource(seed.items, dv.dvNo),
      })
      onTabChange('invoice')
    } catch (e) {
      // e.g. the challan is fully billed already — say so rather than open a form that would bill it twice
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  /** Invoice → delivery challan: what is not delivered yet (several challans may deliver one invoice) */
  const seedDeliveryFromInvoice = async (inv: InvoiceDoc) => {
    try {
      const seed = await api.get<{
        customerId: number; branchCode: string; deliveryAddress: string; sinvId: number; sinvNo: string
        items: import('./DeliveryTab').DVItem[]
      }>(`/sales-flow/invoices/${inv.id}/delivery-seed`)
      setDvSeed({
        customerId:      seed.customerId,
        plRef:           '',
        sinvId:          seed.sinvId,
        sinvNo:          seed.sinvNo,
        branchCode:      seed.branchCode || inv.branchCode,
        deliveryAddress: seed.deliveryAddress,
        notes:           `Against ${seed.sinvNo}`,
        items:           withSource(seed.items, seed.sinvNo),
      })
      onTabChange('delivery')
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  const seedCreditNoteFromInvoice = (inv: InvoiceDoc) => {
    setCnSeed({
      partyId:    inv.partyId ?? 0,
      sinvId:     inv.id,
      fromRef:    inv.docNo,
      branchCode: inv.branchCode,
      items:      withSource(inv.items ?? [], inv.docNo, inv.gstType ?? 'cgst_sgst'),
      gstType:    inv.gstType,
    })
    onTabChange('credit-note')
  }

  const seedInvoiceFromProforma = (pi: ProformaDoc) => {
    setInvoiceSeed({
      partyId:    pi.partyId,
      fromRef:    pi.docNo,
      branchCode: pi.branchCode,
      taxMode:    pi.taxMode ?? 'exclusive',
      gstType:    pi.gstType ?? 'cgst_sgst',
      items:      withSource((pi.items ?? []).map(i => ({
        id: i.id, productName: i.productName, qty: i.qty, unit: i.unit,
        unitPrice: i.unitPrice, discountPct: i.discountPct, taxPct: i.taxPct,
        amount: i.amount, discountAmount: i.discountAmount, taxAmount: i.taxAmount,
        total: i.total,
      })), pi.docNo, pi.gstType ?? 'cgst_sgst'),
    })
    onTabChange('invoice')
  }

  /** Proposal → invoice: customer, branch and every line with its price, discount and tax */
  const seedInvoiceFromProposal = (p: SalesProposal) => {
    const items = Array.isArray(p.items) ? p.items : []
    setInvoiceSeed({
      partyId:    p.customerId,
      fromRef:    p.proposalNo,
      branchCode: p.branchCode,
      taxMode:    'exclusive',            // proposals are priced tax-exclusive
      items:      withSource(items.map((i, idx) => ({
        id: idx + 1, productName: i.description, qty: Number(i.qty) || 0, unit: i.unit || 'Nos',
        unitPrice: Number(i.unitPrice) || 0, discountPct: Number(i.discountPct) || 0, taxPct: Number(i.taxPct) || 0,
        amount: Number(i.amount) || 0, discountAmount: Number(i.discountAmount) || 0,
        taxAmount: Number(i.taxAmount) || 0, total: Number(i.total) || 0,
      })), p.proposalNo),
    })
    onTabChange('invoice')
  }

  const inr = (v: number) => '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 0 })
  const step = flow.steps.find(st => st.key === activeTab)

  // Roles & Permissions: only the documents this role may open — move to the first one it may
  const canPage = usePageAccess()
  const allowedTabs = Object.keys(SALES_TAB_PAGE).filter(t => canPage(SALES_TAB_PAGE[t]))
  const tabAllowed = allowedTabs.includes(activeTab)
  useEffect(() => { if (!tabAllowed && allowedTabs[0]) onTabChange(allowedTabs[0]) }, [tabAllowed, allowedTabs[0], onTabChange]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!tabAllowed) return (
      <div className="coa-page"><p className="notice">Your role doesn't include any sales pages. Ask an Admin to change the role in Business Control → Roles &amp; Permissions.</p></div>
  )

  return (
    <div className="coa-page sl">

      {/* ── Summary bar: counts for this tab + receivables ───────────────── */}
      {sfData && step && (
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

      {products.filter(p => p.tenantId === tenantId && !p.deletedAt).length === 0 && (
        // A notice, not a gate: existing (and deleted) documents must stay reachable
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', padding: '0.7rem 0.9rem', margin: '0 0 0.75rem', background: '#f0fdf4', border: '1px solid #e2e8f0', borderRadius: 8 }}>
          <Package size={18} style={{ color: '#16a34a', flexShrink: 0 }}/>
          <div style={{ flex: 1, minWidth: 200, fontSize: '0.82rem', color: '#475569' }}><b style={{ color: '#1e293b' }}>No products set up</b> — add at least one product before creating new sales documents.</div>
          {onGoToProducts && <button className="coa-btn-primary" onClick={onGoToProducts} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}><Plus size={14}/> Go to Products</button>}
        </div>
      )}
      {(<>{activeTab === 'proposal' ? (
        <ProposalTab
          customers={customers}
          branches={branches}
          products={products}
          tenantId={tenantId}
          canWrite={canWrite}
          canBulkDelete={canBulkDelete}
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
          onCreateInvoice={seedInvoiceFromProposal}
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
          canBulkDelete={canBulkDelete}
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
          canBulkDelete={canBulkDelete}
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
          canBulkDelete={canBulkDelete}
          gstEnabled={gstEnabled}
          onError={onError}
          onSuccess={onSuccess}
          onCreateCreditNote={seedCreditNoteFromInvoice}
          onCreateDelivery={canPage(SALES_TAB_PAGE.delivery, 'create') ? seedDeliveryFromInvoice : undefined}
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
              canBulkDelete={canBulkDelete}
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
              canBulkDelete={canBulkDelete}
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
