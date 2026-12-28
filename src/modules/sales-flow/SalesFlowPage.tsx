import { useState, useMemo, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, ArrowRight } from 'lucide-react'
import type {
  SalesFlowData, Proposal, PackingList, DeliveryVoucher,
  SalesInvoice, CreditNote, ProformaInvoice,
  ProposalStatus, PackingListStatus, DVStatus, SInvStatus, CreditNoteStatus, ProformaInvStatus,
  SFItem, PLItem, Customer, Branch,
} from '../../types'
import {
  addProposal, updateProposal, deleteProposal, convertProposalToPL, convertProposalToProforma,
  addPackingList, updatePackingList, deletePackingList, convertPLtoDV,
  addDV, updateDV, deleteDV, convertDVtoInvoice,
  addSInv, updateSInv, deleteSInv, createCreditNoteFromInvoice,
  addCreditNote, updateCreditNote, deleteCreditNote,
  addProforma, updateProforma, deleteProforma, convertProformaToInvoice,
  calcSFItem, getCustomerName,
} from '../../services/sales-flow.service'
import { localToday } from '../../services/dates'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
import { useDiscountPolicy, capDiscount } from '../../services/discountPolicy'
import BranchTag from '../shared/BranchTag'
import { qtyProps } from '../../services/units'
import { UnitSelect } from '../shared/UnitSelect'

const INR = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2 })
const TODAY = () => localToday()
const DUE30 = () => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString().slice(0, 10) }

type SFTab = 'proposals' | 'packingLists' | 'deliveryVouchers' | 'invoices' | 'creditNotes' | 'proformaInvoices'
const TABS: { key: SFTab; label: string }[] = [
  { key: 'proposals',       label: 'Proposal'       },
  { key: 'packingLists',    label: 'Packing List'   },
  { key: 'deliveryVouchers',label: 'Delivery'        },
  { key: 'invoices',        label: 'Invoice'         },
  { key: 'creditNotes',     label: 'Credit Note'     },
  { key: 'proformaInvoices',label: 'Proforma'        },
]
const STEP_LABELS = ['Proposal', 'Packing List', 'Delivery', 'Invoice', 'Credit Note', 'Proforma']

const EMPTY_ITEM: Omit<SFItem, 'id' | 'amount' | 'discountAmount' | 'taxAmount' | 'total'> = {
  productName: '', qty: 1, unit: 'Nos', unitPrice: 0, discountPct: 0, taxPct: 18,
}

type Props = {
  data: SalesFlowData
  onUpdate: (d: SalesFlowData) => void
  customers: Customer[]
  branches: Branch[]
  canWrite: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

// Form types
type PropForm = { customerId: number; date: string; validUntil: string; branchCode: string; notes: string; status: ProposalStatus; items: SFItem[] }
const EMPTY_PROP: PropForm = { customerId: 0, date: TODAY(), validUntil: DUE30(), branchCode: '', notes: '', status: 'Draft', items: [] }

type PLForm = { customerId: number; date: string; proposalId: number | null; branchCode: string; notes: string; status: PackingListStatus; items: PLItem[] }
const EMPTY_PL: PLForm = { customerId: 0, date: TODAY(), proposalId: null, branchCode: '', notes: '', status: 'Draft', items: [] }

type DVForm = { customerId: number; date: string; plId: number | null; branchCode: string; deliveryAddress: string; notes: string; status: DVStatus }
const EMPTY_DV: DVForm = { customerId: 0, date: TODAY(), plId: null, branchCode: '', deliveryAddress: '', notes: '', status: 'Draft' }

type SInvForm = { customerId: number; date: string; dueDate: string; dvId: number | null; branchCode: string; notes: string; status: SInvStatus; items: SFItem[] }
const EMPTY_SINV: SInvForm = { customerId: 0, date: TODAY(), dueDate: DUE30(), dvId: null, branchCode: '', notes: '', status: 'Draft', items: [] }

type CNForm = { customerId: number; date: string; sinvId: number | null; branchCode: string; reason: string; amount: number; notes: string; status: CreditNoteStatus }
const EMPTY_CN: CNForm = { customerId: 0, date: TODAY(), sinvId: null, branchCode: '', reason: '', amount: 0, notes: '', status: 'Draft' }

type PIForm = { customerId: number; date: string; proposalId: number | null; branchCode: string; notes: string; status: ProformaInvStatus; items: SFItem[] }
const EMPTY_PI: PIForm = { customerId: 0, date: TODAY(), proposalId: null, branchCode: '', notes: '', status: 'Draft', items: [] }

// ── SFItem editor ─────────────────────────────────────────────────────────────
function SFItemEditor({ items, onChange }: { items: SFItem[]; onChange: (items: SFItem[]) => void }) {
  // Business Control → Discounts: the Disc % field is hidden when discounts are off, and capped
  const discPolicy = useDiscountPolicy()
  const addItem = () => {
    const id = (items.reduce((m, x) => Math.max(m, x.id), 0)) + 1
    const calc = calcSFItem({ qty: 1, unitPrice: 0, discountPct: 0, taxPct: 18 })
    onChange([...items, { id, ...EMPTY_ITEM, ...calc }])
  }
  const removeItem = (id: number) => onChange(items.filter(i => i.id !== id))
  const updateItem = (id: number, field: string, val: string | number) => {
    onChange(items.map(i => {
      if (i.id !== id) return i
      const updated = { ...i, [field]: val }
      const calc = calcSFItem({ qty: updated.qty, unitPrice: updated.unitPrice, discountPct: updated.discountPct, taxPct: updated.taxPct })
      return { ...updated, ...calc }
    }))
  }
  return (
    <div className="coa-items-section">
      <div className="coa-items-header">
        <span>Items</span>
        <button type="button" className="coa-btn coa-btn-sm" onClick={addItem}><Plus size={13}/> Add Item</button>
      </div>
      {items.length === 0 && <p className="coa-empty-items">No items added.</p>}
      {items.map((item, idx) => (
        <div key={item.id} className="po-item-row">
          <span className="po-item-num">{idx + 1}</span>
          <input maxLength={120} className="po-item-input" placeholder="Product" value={item.productName} onChange={e => updateItem(item.id, 'productName', e.target.value)} />
          <input className="po-item-input po-item-short" type="number" {...qtyProps(item.unit)} placeholder="Qty" value={item.qty} onChange={e => updateItem(item.id, 'qty', +e.target.value)} />
          <UnitSelect className="po-item-input po-item-short" value={item.unit} onChange={v => updateItem(item.id, 'unit', v)}/>
          <input className="po-item-input po-item-short" type="number" placeholder="Price" value={item.unitPrice} onChange={e => updateItem(item.id, 'unitPrice', +e.target.value)} />
          {discPolicy.salesEnabled && <input className="po-item-input po-item-short" type="number" min={0} max={discPolicy.salesMaxPct} placeholder="Disc%" title={`Up to ${discPolicy.salesMaxPct}%`} value={item.discountPct} onChange={e => updateItem(item.id, 'discountPct', capDiscount(+e.target.value, discPolicy.salesMaxPct))} />}
          <input className="po-item-input po-item-short" type="number" placeholder="Tax%" value={item.taxPct} onChange={e => updateItem(item.id, 'taxPct', +e.target.value)} />
          <span className="po-item-total">{INR(item.total)}</span>
          <button type="button" className="coa-btn-icon" onClick={() => removeItem(item.id)}><X size={13}/></button>
        </div>
      ))}
      {items.length > 0 && (
        <div className="coa-items-totals">
          <span>Subtotal: {INR(items.reduce((s, i) => s + i.amount, 0))}</span>
          <span>Discount: {INR(items.reduce((s, i) => s + i.discountAmount, 0))}</span>
          <span>Tax: {INR(items.reduce((s, i) => s + i.taxAmount, 0))}</span>
          <strong>Grand Total: {INR(items.reduce((s, i) => s + i.total, 0))}</strong>
        </div>
      )}
    </div>
  )
}

// ── PLItem editor (simpler) ───────────────────────────────────────────────────
function PLItemEditor({ items, onChange }: { items: PLItem[]; onChange: (items: PLItem[]) => void }) {
  const addItem = () => {
    const id = (items.reduce((m, x) => Math.max(m, x.id), 0)) + 1
    onChange([...items, { id, productName: '', qty: 1, unit: 'Nos', packedQty: 0 }])
  }
  const removeItem = (id: number) => onChange(items.filter(i => i.id !== id))
  const updateItem = (id: number, field: string, val: string | number) => onChange(items.map(i => i.id === id ? { ...i, [field]: val } : i))
  return (
    <div className="coa-items-section">
      <div className="coa-items-header">
        <span>Packing Items</span>
        <button type="button" className="coa-btn coa-btn-sm" onClick={addItem}><Plus size={13}/> Add Item</button>
      </div>
      {items.length === 0 && <p className="coa-empty-items">No items added.</p>}
      {items.map((item, idx) => (
        <div key={item.id} className="po-item-row">
          <span className="po-item-num">{idx + 1}</span>
          <input maxLength={120} className="po-item-input" placeholder="Product" value={item.productName} onChange={e => updateItem(item.id, 'productName', e.target.value)} />
          <input className="po-item-input po-item-short" type="number" {...qtyProps(item.unit)} placeholder="Qty" value={item.qty} onChange={e => updateItem(item.id, 'qty', +e.target.value)} />
          <UnitSelect className="po-item-input po-item-short" value={item.unit} onChange={v => updateItem(item.id, 'unit', v)}/>
          <input className="po-item-input po-item-short" type="number" {...qtyProps(item.unit)} placeholder="Packed" value={item.packedQty} onChange={e => updateItem(item.id, 'packedQty', +e.target.value)} />
          <button type="button" className="coa-btn-icon" onClick={() => removeItem(item.id)}><X size={13}/></button>
        </div>
      ))}
    </div>
  )
}

export default function SalesFlowPage({ data, onUpdate, customers, branches, canWrite, tenantId, onError, onSuccess }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const location = useLocation()
  const [tab, setTab] = useState<SFTab>('proposals')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [highlightId, setHighlightId] = useState<number | null>(null)

  // Navigate-to-invoice from Customer page — effect 1: set tab/search/highlight
  useEffect(() => {
    const state = location.state as { tab?: SFTab; sinvId?: number } | null
    if (state?.tab === 'invoices') {
      setTab('invoices')
      setSearch('')
      setPage(1)
      if (state.sinvId) setHighlightId(state.sinvId)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state])

  // Navigate-to-invoice — effect 2: clear highlight after 3 s
  useEffect(() => {
    if (!highlightId) return
    const timer = setTimeout(() => setHighlightId(null), 3000)
    return () => clearTimeout(timer)
  }, [highlightId])

  // Proposal state
  const [showPropForm, setShowPropForm] = useState(false)
  const [editPropId, setEditPropId] = useState<number | null>(null)
  const [propForm, setPropForm] = useState<PropForm>(EMPTY_PROP)
  const propFe = useFieldErrors(propForm)

  // Packing List state
  const [showPLForm, setShowPLForm] = useState(false)
  const [editPLId, setEditPLId] = useState<number | null>(null)
  const [plForm, setPLForm] = useState<PLForm>(EMPTY_PL)
  const plFe = useFieldErrors(plForm)

  // DV state
  const [showDVForm, setShowDVForm] = useState(false)
  const [editDVId, setEditDVId] = useState<number | null>(null)
  const [dvForm, setDVForm] = useState<DVForm>(EMPTY_DV)
  const dvFe = useFieldErrors(dvForm)

  // Sales Invoice state
  const [showSInvForm, setShowSInvForm] = useState(false)
  const [editSInvId, setEditSInvId] = useState<number | null>(null)
  const [sinvForm, setSInvForm] = useState<SInvForm>(EMPTY_SINV)
  const sinvFe = useFieldErrors(sinvForm)

  // Credit Note state
  const [showCNForm, setShowCNForm] = useState(false)
  const [editCNId, setEditCNId] = useState<number | null>(null)
  const [cnForm, setCNForm] = useState<CNForm>(EMPTY_CN)
  const cnFe = useFieldErrors(cnForm)

  // Proforma state
  const [showPIForm, setShowPIForm] = useState(false)
  const [editPIId, setEditPIId] = useState<number | null>(null)
  const [piForm, setPIForm] = useState<PIForm>(EMPTY_PI)
  const piFe = useFieldErrors(piForm)

  const activeCustomers = customers.filter(c => c.status === 'Active' && c.tenantId === tenantId)
  const firstBranch = defaultBranch(branches)
  const firstCustomer = activeCustomers[0]?.id ?? 0

  const handle = <T extends SalesFlowData>(res: { ok: boolean; data?: T; error?: string }, msg: string) => {
    if (res.ok && res.data) { onUpdate(res.data); onSuccess(msg); return true }
    onError(res.error ?? 'Operation failed')
    return false
  }

  // ── Proposal handlers ─────────────────────────────────────────────────────────
  const openAddProp = () => { setPropForm({ ...EMPTY_PROP, customerId: firstCustomer, branchCode: firstBranch }); setEditPropId(null); propFe.reset(); setShowPropForm(true) }
  const openEditProp = (p: Proposal) => { setPropForm({ customerId: p.customerId, date: p.date, validUntil: p.validUntil, branchCode: p.branchCode, notes: p.notes, status: p.status, items: p.items }); setEditPropId(p.id); propFe.reset(); setShowPropForm(true) }
  const saveProp = () => {
    if (!propFe.validate({ customerId: !propForm.customerId && 'Customer is required.' })) return
    const ok = editPropId !== null
      ? handle(updateProposal(data, editPropId, propForm, tenantId), 'Proposal updated')
      : handle(addProposal(data, propForm, tenantId), 'Proposal created')
    if (ok) setShowPropForm(false)
  }
  const doPropToPL = (p: Proposal) => { handle(convertProposalToPL(data, p.id, tenantId), 'Packing List created'); setTab('packingLists') }
  const doPropToProforma = (p: Proposal) => { handle(convertProposalToProforma(data, p.id, tenantId), 'Proforma Invoice created'); setTab('proformaInvoices') }

  // ── Packing List handlers ─────────────────────────────────────────────────────
  const openAddPL = () => { setPLForm({ ...EMPTY_PL, customerId: firstCustomer, branchCode: firstBranch }); setEditPLId(null); plFe.reset(); setShowPLForm(true) }
  const openEditPL = (pl: PackingList) => { setPLForm({ customerId: pl.customerId, date: pl.date, proposalId: pl.proposalId, branchCode: pl.branchCode, notes: pl.notes, status: pl.status, items: pl.items }); setEditPLId(pl.id); plFe.reset(); setShowPLForm(true) }
  const savePL = () => {
    if (!plFe.validate({ customerId: !plForm.customerId && 'Customer is required.' })) return
    const ok = editPLId !== null
      ? handle(updatePackingList(data, editPLId, plForm, tenantId), 'Packing List updated')
      : handle(addPackingList(data, plForm, tenantId), 'Packing List created')
    if (ok) setShowPLForm(false)
  }
  const doPLtoDV = (pl: PackingList) => { handle(convertPLtoDV(data, pl.id, tenantId), 'Delivery Voucher created'); setTab('deliveryVouchers') }

  // ── Delivery Voucher handlers ─────────────────────────────────────────────────
  const openAddDV = () => { setDVForm({ ...EMPTY_DV, customerId: firstCustomer, branchCode: firstBranch }); setEditDVId(null); dvFe.reset(); setShowDVForm(true) }
  const openEditDV = (dv: DeliveryVoucher) => { setDVForm({ customerId: dv.customerId, date: dv.date, plId: dv.plId, branchCode: dv.branchCode, deliveryAddress: dv.deliveryAddress, notes: dv.notes, status: dv.status }); setEditDVId(dv.id); dvFe.reset(); setShowDVForm(true) }
  const saveDV = () => {
    if (!dvFe.validate({ customerId: !dvForm.customerId && 'Customer is required.' })) return
    const ok = editDVId !== null
      ? handle(updateDV(data, editDVId, dvForm, tenantId), 'Delivery Voucher updated')
      : handle(addDV(data, dvForm, tenantId), 'Delivery Voucher created')
    if (ok) setShowDVForm(false)
  }
  const doDVtoInv = (dv: DeliveryVoucher) => { handle(convertDVtoInvoice(data, dv.id, tenantId), 'Sales Invoice created'); setTab('invoices') }

  // ── Sales Invoice handlers ────────────────────────────────────────────────────
  const openAddSInv = () => { setSInvForm({ ...EMPTY_SINV, customerId: firstCustomer, branchCode: firstBranch }); setEditSInvId(null); sinvFe.reset(); setShowSInvForm(true) }
  const openEditSInv = (inv: SalesInvoice) => { setSInvForm({ customerId: inv.customerId, date: inv.date, dueDate: inv.dueDate, dvId: inv.dvId, branchCode: inv.branchCode, notes: inv.notes, status: inv.status, items: inv.items }); setEditSInvId(inv.id); sinvFe.reset(); setShowSInvForm(true) }
  const saveSInv = () => {
    if (!sinvFe.validate({ customerId: !sinvForm.customerId && 'Customer is required.' })) return
    const ok = editSInvId !== null
      ? handle(updateSInv(data, editSInvId, sinvForm, tenantId), 'Invoice updated')
      : handle(addSInv(data, sinvForm, tenantId), 'Invoice created')
    if (ok) setShowSInvForm(false)
  }
  const doInvToCN = (inv: SalesInvoice) => { handle(createCreditNoteFromInvoice(data, inv.id, 'Return on invoice ' + inv.sinvNo, inv.grandTotal, tenantId), 'Credit Note created'); setTab('creditNotes') }

  // ── Credit Note handlers ──────────────────────────────────────────────────────
  const openAddCN = () => { setCNForm({ ...EMPTY_CN, customerId: firstCustomer, branchCode: firstBranch }); setEditCNId(null); cnFe.reset(); setShowCNForm(true) }
  const openEditCN = (cn: CreditNote) => { setCNForm({ customerId: cn.customerId, date: cn.date, sinvId: cn.sinvId, branchCode: cn.branchCode, reason: cn.reason, amount: cn.amount, notes: cn.notes, status: cn.status }); setEditCNId(cn.id); cnFe.reset(); setShowCNForm(true) }
  const saveCN = () => {
    if (!cnFe.validate({
      customerId: !cnForm.customerId && 'Customer is required.',
      amount:     !(cnForm.amount > 0) && 'Amount must be positive.',
      reason:     !cnForm.reason.trim() && 'Reason is required.',
    })) return
    const ok = editCNId !== null
      ? handle(updateCreditNote(data, editCNId, cnForm, tenantId), 'Credit Note updated')
      : handle(addCreditNote(data, cnForm, tenantId), 'Credit Note created')
    if (ok) setShowCNForm(false)
  }

  // ── Proforma handlers ─────────────────────────────────────────────────────────
  const openAddPI = () => { setPIForm({ ...EMPTY_PI, customerId: firstCustomer, branchCode: firstBranch }); setEditPIId(null); piFe.reset(); setShowPIForm(true) }
  const openEditPI = (pi: ProformaInvoice) => { setPIForm({ customerId: pi.customerId, date: pi.date, proposalId: pi.proposalId, branchCode: pi.branchCode, notes: pi.notes, status: pi.status, items: pi.items }); setEditPIId(pi.id); piFe.reset(); setShowPIForm(true) }
  const savePI = () => {
    if (!piFe.validate({ customerId: !piForm.customerId && 'Customer is required.' })) return
    const ok = editPIId !== null
      ? handle(updateProforma(data, editPIId, piForm, tenantId), 'Proforma updated')
      : handle(addProforma(data, piForm, tenantId), 'Proforma created')
    if (ok) setShowPIForm(false)
  }
  const doPItoInv = (pi: ProformaInvoice) => { handle(convertProformaToInvoice(data, pi.id, tenantId), 'Sales Invoice created from Proforma'); setTab('invoices') }

  // ── Filtered data per tab ────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    const tenant = (x: { tenantId: number }) => x.tenantId === tenantId
    if (tab === 'proposals')        return data.proposals.filter(tenant).filter(p => !q || p.propNo.toLowerCase().includes(q) || getCustomerName(customers, p.customerId, p).toLowerCase().includes(q)).sort((a,b) => b.id-a.id)
    if (tab === 'packingLists')     return data.packingLists.filter(tenant).filter(p => !q || p.plNo.toLowerCase().includes(q) || getCustomerName(customers, p.customerId, p).toLowerCase().includes(q)).sort((a,b) => b.id-a.id)
    if (tab === 'deliveryVouchers') return data.deliveryVouchers.filter(tenant).filter(d => !q || d.dvNo.toLowerCase().includes(q) || getCustomerName(customers, d.customerId, d).toLowerCase().includes(q)).sort((a,b) => b.id-a.id)
    if (tab === 'invoices')         return data.invoices.filter(tenant).filter(i => !q || i.sinvNo.toLowerCase().includes(q) || getCustomerName(customers, i.customerId, i).toLowerCase().includes(q)).sort((a,b) => b.id-a.id)
    if (tab === 'creditNotes')      return data.creditNotes.filter(tenant).filter(c => !q || c.cnNo.toLowerCase().includes(q) || getCustomerName(customers, c.customerId, c).toLowerCase().includes(q)).sort((a,b) => b.id-a.id)
    return data.proformaInvoices.filter(tenant).filter(p => !q || p.piNo.toLowerCase().includes(q) || getCustomerName(customers, p.customerId, p).toLowerCase().includes(q)).sort((a,b) => b.id-a.id)
  }, [tab, data, search, customers, tenantId])

  // Navigate-to-invoice — effect 3: once filtered recomputes for the invoices tab,
  // jump to the page that actually contains the highlighted invoice
  useEffect(() => {
    if (!highlightId || tab !== 'invoices') return
    const idx = (filtered as SalesInvoice[]).findIndex(i => i.id === highlightId)
    if (idx >= 0) setPage(Math.floor(idx / pageSize) + 1)
  }, [highlightId, filtered, tab])

  const STEP_COUNTS = [
    data.proposals.filter(r => r.tenantId === tenantId).length,
    data.packingLists.filter(r => r.tenantId === tenantId).length,
    data.deliveryVouchers.filter(r => r.tenantId === tenantId).length,
    data.invoices.filter(r => r.tenantId === tenantId).length,
    data.creditNotes.filter(r => r.tenantId === tenantId).length,
    data.proformaInvoices.filter(r => r.tenantId === tenantId).length,
  ]

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)
  const tabIdx = TABS.findIndex(t => t.key === tab)

  const badge = (status: string) => <span className={`badge badge-${status.toLowerCase().replace(/ /g, '-')}`}>{status}</span>

  return (
    <div className="module-card">
      {/* Workflow stepper */}
      <div className="pf-stepper">
        {STEP_LABELS.map((label, i) => (
          <div key={label} className={`pf-step${i === tabIdx ? ' pf-step-active' : i < tabIdx ? ' pf-step-done' : ''}`}
               onClick={() => { setTab(TABS[i].key); setPage(1); setSearch('') }}>
            <div className="pf-step-circle">
              {STEP_COUNTS[i] > 0 ? STEP_COUNTS[i] : i + 1}
            </div>
            <span className="pf-step-label">{label}</span>
            {i < STEP_LABELS.length - 1 && <div className="pf-step-arrow"><ArrowRight size={14}/></div>}
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={15} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search…" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
        </div>
        {canWrite && (
          <button className="coa-btn coa-btn-primary" onClick={() => {
            if (tab === 'proposals')        openAddProp()
            if (tab === 'packingLists')     openAddPL()
            if (tab === 'deliveryVouchers') openAddDV()
            if (tab === 'invoices')         openAddSInv()
            if (tab === 'creditNotes')      openAddCN()
            if (tab === 'proformaInvoices') openAddPI()
          }}>
            <Plus size={15}/> New {TABS[tabIdx]?.label}
          </button>
        )}
      </div>

      {/* Table */}
      <div className="coa-table-wrap">
        {tab === 'proposals' && (
          <table className="coa-table">
            <thead><tr><th>Proposal No</th><th>Date</th><th>Valid Until</th><th>Customer</th><th>Grand Total</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as Proposal[]).map(p => (
                <tr key={p.id}>
                  <td><strong>{p.propNo}</strong><BranchTag code={p.branchCode}/></td>
                  <td>{p.date}</td><td>{p.validUntil}</td><td>{getCustomerName(customers, p.customerId, p)}</td>
                  <td>{INR(p.grandTotal)}</td><td>{badge(p.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditProp(p)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => handle(deleteProposal(data, p.id, tenantId), 'Proposal deleted')}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="To Packing List" onClick={() => doPropToPL(p)}>→ PL</button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="To Proforma" onClick={() => doPropToProforma(p)}>→ PI</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={7} className="coa-empty">No proposals found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'packingLists' && (
          <table className="coa-table">
            <thead><tr><th>PL No</th><th>Date</th><th>Customer</th><th>Proposal Ref</th><th>Items</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as PackingList[]).map(pl => (
                <tr key={pl.id}>
                  <td><strong>{pl.plNo}</strong><BranchTag code={pl.branchCode}/></td>
                  <td>{pl.date}</td><td>{getCustomerName(customers, pl.customerId, pl)}</td>
                  <td>{pl.proposalId ? data.proposals.find(p => p.id === pl.proposalId)?.propNo ?? '—' : '—'}</td>
                  <td>{pl.items.length}</td><td>{badge(pl.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditPL(pl)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => handle(deletePackingList(data, pl.id, tenantId), 'Packing List deleted')}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="To Delivery" onClick={() => doPLtoDV(pl)}>→ DV</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={7} className="coa-empty">No packing lists found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'deliveryVouchers' && (
          <table className="coa-table">
            <thead><tr><th>DV No</th><th>Date</th><th>Customer</th><th>PL Ref</th><th>Delivery Address</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as DeliveryVoucher[]).map(dv => (
                <tr key={dv.id}>
                  <td><strong>{dv.dvNo}</strong><BranchTag code={dv.branchCode}/></td>
                  <td>{dv.date}</td><td>{getCustomerName(customers, dv.customerId, dv)}</td>
                  <td>{dv.plId ? data.packingLists.find(pl => pl.id === dv.plId)?.plNo ?? '—' : '—'}</td>
                  <td>{dv.deliveryAddress || '—'}</td><td>{badge(dv.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditDV(dv)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => handle(deleteDV(data, dv.id, tenantId), 'Delivery Voucher deleted')}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="To Invoice" onClick={() => doDVtoInv(dv)}>→ Inv</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={7} className="coa-empty">No delivery vouchers found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'invoices' && (
          <table className="coa-table">
            <thead><tr><th>Invoice No</th><th>Date</th><th>Due Date</th><th>Customer</th><th>DV Ref</th><th>Grand Total</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as SalesInvoice[]).map(inv => (
                <tr key={inv.id} style={inv.id === highlightId ? { background: '#eff6ff', outline: '2px solid #6366f1', outlineOffset: -1, transition: 'background 0.5s' } : undefined}>
                  <td><strong>{inv.sinvNo}</strong></td>
                  <td>{inv.date}</td><td>{inv.dueDate}</td><td>{getCustomerName(customers, inv.customerId, inv)}</td>
                  <td>{inv.dvId ? data.deliveryVouchers.find(d => d.id === inv.dvId)?.dvNo ?? '—' : '—'}</td>
                  <td>{INR(inv.grandTotal)}</td><td>{badge(inv.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditSInv(inv)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => handle(deleteSInv(data, inv.id, tenantId), 'Invoice deleted')}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="Create Credit Note" onClick={() => doInvToCN(inv)}>→ CN</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No invoices found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'creditNotes' && (
          <table className="coa-table">
            <thead><tr><th>CN No</th><th>Date</th><th>Customer</th><th>Invoice Ref</th><th>Reason</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as CreditNote[]).map(cn => (
                <tr key={cn.id}>
                  <td><strong>{cn.cnNo}</strong></td>
                  <td>{cn.date}</td><td>{getCustomerName(customers, cn.customerId, cn)}</td>
                  <td>{cn.sinvId ? data.invoices.find(i => i.id === cn.sinvId)?.sinvNo ?? '—' : '—'}</td>
                  <td>{cn.reason}</td><td>{INR(cn.amount)}</td><td>{badge(cn.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditCN(cn)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => handle(deleteCreditNote(data, cn.id, tenantId), 'Credit Note deleted')}><Trash2 size={13}/></button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No credit notes found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'proformaInvoices' && (
          <table className="coa-table">
            <thead><tr><th>PI No</th><th>Date</th><th>Customer</th><th>Proposal Ref</th><th>Grand Total</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as ProformaInvoice[]).map(pi => (
                <tr key={pi.id}>
                  <td><strong>{pi.piNo}</strong></td>
                  <td>{pi.date}</td><td>{getCustomerName(customers, pi.customerId, pi)}</td>
                  <td>{pi.proposalId ? data.proposals.find(p => p.id === pi.proposalId)?.propNo ?? '—' : '—'}</td>
                  <td>{INR(pi.grandTotal)}</td><td>{badge(pi.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditPI(pi)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => handle(deleteProforma(data, pi.id, tenantId), 'Proforma deleted')}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="Convert to Invoice" onClick={() => doPItoInv(pi)}>→ Inv</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No proforma invoices found.</td></tr>}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <button className="coa-btn-icon" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={15}/></button>
        <span>Page {page} / {totalPages}</span>
        <button className="coa-btn-icon" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}><ChevronRight size={15}/></button>
      </div>

      {/* ── Proposal Form Modal ── */}
      {showPropForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editPropId !== null ? 'Edit' : 'New'} Proposal</h2>
              <button className="coa-btn-icon" onClick={() => setShowPropForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Customer <span className="req">*</span><select className={propFe.cls('customerId')} value={propForm.customerId} onChange={e => setPropForm(p => ({ ...p, customerId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeCustomers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select><FieldError msg={propFe.errors.customerId}/></label>
                <label>Date<input type="date" value={propForm.date} onChange={e => setPropForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>Valid Until<input type="date" value={propForm.validUntil} onChange={e => setPropForm(p => ({ ...p, validUntil: e.target.value }))}/></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={propForm.branchCode} onChange={e => setPropForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={propForm.status} onChange={e => setPropForm(p => ({ ...p, status: e.target.value as ProposalStatus }))}>
                  {(['Draft','Sent','Accepted','Rejected','Cancelled'] as ProposalStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={propForm.notes} onChange={e => setPropForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <SFItemEditor items={propForm.items} onChange={items => setPropForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowPropForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={saveProp}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Packing List Form Modal ── */}
      {showPLForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editPLId !== null ? 'Edit' : 'New'} Packing List</h2>
              <button className="coa-btn-icon" onClick={() => setShowPLForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Customer <span className="req">*</span><select className={plFe.cls('customerId')} value={plForm.customerId} onChange={e => setPLForm(p => ({ ...p, customerId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeCustomers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select><FieldError msg={plFe.errors.customerId}/></label>
                <label>Date<input type="date" value={plForm.date} onChange={e => setPLForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>Proposal Ref<select value={plForm.proposalId ?? 0} onChange={e => setPLForm(p => ({ ...p, proposalId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.proposals.filter(p => p.tenantId === tenantId).map(p => <option key={p.id} value={p.id}>{p.propNo} – {getCustomerName(customers, p.customerId, p)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={plForm.branchCode} onChange={e => setPLForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={plForm.status} onChange={e => setPLForm(p => ({ ...p, status: e.target.value as PackingListStatus }))}>
                  {(['Draft','Packed','Dispatched','Cancelled'] as PackingListStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={plForm.notes} onChange={e => setPLForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <PLItemEditor items={plForm.items} onChange={items => setPLForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowPLForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={savePL}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delivery Voucher Form Modal ── */}
      {showDVForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(700px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editDVId !== null ? 'Edit' : 'New'} Delivery Voucher</h2>
              <button className="coa-btn-icon" onClick={() => setShowDVForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Customer <span className="req">*</span><select className={dvFe.cls('customerId')} value={dvForm.customerId} onChange={e => setDVForm(p => ({ ...p, customerId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeCustomers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select><FieldError msg={dvFe.errors.customerId}/></label>
                <label>Date<input type="date" value={dvForm.date} onChange={e => setDVForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>Packing List Ref<select value={dvForm.plId ?? 0} onChange={e => setDVForm(p => ({ ...p, plId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.packingLists.filter(pl => pl.tenantId === tenantId).map(pl => <option key={pl.id} value={pl.id}>{pl.plNo} – {getCustomerName(customers, pl.customerId, pl)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={dvForm.branchCode} onChange={e => setDVForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={dvForm.status} onChange={e => setDVForm(p => ({ ...p, status: e.target.value as DVStatus }))}>
                  {(['Draft','In Transit','Delivered','Cancelled'] as DVStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Delivery Address<input maxLength={2000} value={dvForm.deliveryAddress} onChange={e => setDVForm(p => ({ ...p, deliveryAddress: e.target.value }))}/></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={dvForm.notes} onChange={e => setDVForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowDVForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={saveDV}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Sales Invoice Form Modal ── */}
      {showSInvForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editSInvId !== null ? 'Edit' : 'New'} Sales Invoice</h2>
              <button className="coa-btn-icon" onClick={() => setShowSInvForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Customer <span className="req">*</span><select className={sinvFe.cls('customerId')} value={sinvForm.customerId} onChange={e => setSInvForm(p => ({ ...p, customerId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeCustomers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select><FieldError msg={sinvFe.errors.customerId}/></label>
                <label>Date<input type="date" value={sinvForm.date} onChange={e => setSInvForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>Due Date<input type="date" value={sinvForm.dueDate} onChange={e => setSInvForm(p => ({ ...p, dueDate: e.target.value }))}/></label>
                <label>DV Ref<select value={sinvForm.dvId ?? 0} onChange={e => setSInvForm(p => ({ ...p, dvId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.deliveryVouchers.filter(d => d.tenantId === tenantId).map(d => <option key={d.id} value={d.id}>{d.dvNo} – {getCustomerName(customers, d.customerId, d)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={sinvForm.branchCode} onChange={e => setSInvForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={sinvForm.status} onChange={e => setSInvForm(p => ({ ...p, status: e.target.value as SInvStatus }))}>
                  {(['Draft','Posted','Paid','Overdue','Cancelled'] as SInvStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={sinvForm.notes} onChange={e => setSInvForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <SFItemEditor items={sinvForm.items} onChange={items => setSInvForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowSInvForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={saveSInv}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Credit Note Form Modal ── */}
      {showCNForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(700px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editCNId !== null ? 'Edit' : 'New'} Credit Note</h2>
              <button className="coa-btn-icon" onClick={() => setShowCNForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Customer <span className="req">*</span><select className={cnFe.cls('customerId')} value={cnForm.customerId} onChange={e => setCNForm(p => ({ ...p, customerId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeCustomers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select><FieldError msg={cnFe.errors.customerId}/></label>
                <label>Date<input type="date" value={cnForm.date} onChange={e => setCNForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>Invoice Ref<select value={cnForm.sinvId ?? 0} onChange={e => setCNForm(p => ({ ...p, sinvId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.invoices.filter(i => i.tenantId === tenantId).map(i => <option key={i.id} value={i.id}>{i.sinvNo} – {getCustomerName(customers, i.customerId, i)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={cnForm.branchCode} onChange={e => setCNForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Amount<input className={cnFe.cls('amount')} type="number" value={cnForm.amount} onChange={e => setCNForm(p => ({ ...p, amount: +e.target.value }))}/><FieldError msg={cnFe.errors.amount}/></label>
                <label>Status<select value={cnForm.status} onChange={e => setCNForm(p => ({ ...p, status: e.target.value as CreditNoteStatus }))}>
                  {(['Draft','Issued','Settled','Cancelled'] as CreditNoteStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Reason<textarea maxLength={2000} className={cnFe.cls('reason')} rows={2} value={cnForm.reason} onChange={e => setCNForm(p => ({ ...p, reason: e.target.value }))}/><FieldError msg={cnFe.errors.reason}/></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={cnForm.notes} onChange={e => setCNForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowCNForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={saveCN}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Proforma Invoice Form Modal ── */}
      {showPIForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editPIId !== null ? 'Edit' : 'New'} Proforma Invoice</h2>
              <button className="coa-btn-icon" onClick={() => setShowPIForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Customer <span className="req">*</span><select className={piFe.cls('customerId')} value={piForm.customerId} onChange={e => setPIForm(p => ({ ...p, customerId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeCustomers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select><FieldError msg={piFe.errors.customerId}/></label>
                <label>Date<input type="date" value={piForm.date} onChange={e => setPIForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>Proposal Ref<select value={piForm.proposalId ?? 0} onChange={e => setPIForm(p => ({ ...p, proposalId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.proposals.filter(p => p.tenantId === tenantId).map(p => <option key={p.id} value={p.id}>{p.propNo} – {getCustomerName(customers, p.customerId, p)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={piForm.branchCode} onChange={e => setPIForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={piForm.status} onChange={e => setPIForm(p => ({ ...p, status: e.target.value as ProformaInvStatus }))}>
                  {(['Draft','Sent','Converted','Cancelled'] as ProformaInvStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={piForm.notes} onChange={e => setPIForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <SFItemEditor items={piForm.items} onChange={items => setPIForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowPIForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={savePI}>Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
