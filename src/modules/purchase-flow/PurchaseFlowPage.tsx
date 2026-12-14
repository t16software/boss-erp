import { useState, useMemo } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, ArrowRight, CalendarDays } from 'lucide-react'
import type {
  PurchaseFlowData, PurchaseRequest, PurchaseQuotation, PurchaseFlowOrder,
  GoodsReceiveNote, PurchaseInvoice, DebitNote,
  PRStatus, PQStatus, PFOrderStatus, GRNStatus, PInvStatus, DebitNoteStatus,
  PFItem, Vendor, Branch,
} from '../../types'
import {
  addPR, updatePR, deletePR,
  addPQ, updatePQ, deletePQ, convertPQtoPO,
  addPFOrder, updatePFOrder, deletePFOrder, convertPOtoGRN,
  addGRN, updateGRN, deleteGRN, convertGRNtoInvoice,
  addPInv, updatePInv, deletePInv,
  addDebitNote, updateDebitNote, deleteDebitNote, createDebitNoteFromInvoice,
  calcPFItem, getVendorName,
} from '../../services/purchase-flow.service'
import { logActivity, buildDiff, buildSummary } from '../../services/activity-log'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import { usePageSize, RowsSelect } from '../shared/tableUtils'

const INR = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2 })
const TODAY = () => localToday()
const DUE30 = () => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString().slice(0, 10) }

type PFTab = 'requests' | 'quotations' | 'orders' | 'grns' | 'invoices' | 'debitNotes'
const TABS: { key: PFTab; label: string }[] = [
  { key: 'requests',   label: 'Purchase Request' },
  { key: 'quotations', label: 'Quotation'         },
  { key: 'orders',     label: 'Purchase Order'    },
  { key: 'grns',       label: 'GRN'               },
  { key: 'invoices',   label: 'Invoice'           },
  { key: 'debitNotes', label: 'Debit Note'        },
]

const STEP_LABELS = ['PR', 'Quotation', 'PO', 'GRN', 'Invoice', 'Debit Note']

const EMPTY_ITEM: Omit<PFItem, 'id' | 'amount' | 'taxAmount' | 'total'> = {
  productName: '', qty: 1, unit: 'Nos', unitPrice: 0, taxPct: 18,
}

type Props = {
  data: PurchaseFlowData
  onUpdate: (d: PurchaseFlowData) => void
  vendors: Vendor[]
  branches: Branch[]
  canWrite: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

// ─── PR Form ──────────────────────────────────────────────────────────────────
type PRForm = { requestedBy: string; department: string; date: string; branchCode: string; notes: string; status: PRStatus; items: PFItem[] }
const EMPTY_PR: PRForm = { requestedBy: '', department: '', date: TODAY(), branchCode: '', notes: '', status: 'Draft', items: [] }

// ─── PQ Form ─────────────────────────────────────────────────────────────────
type PQForm = { vendorId: number; date: string; prId: number | null; branchCode: string; notes: string; status: PQStatus; items: PFItem[] }
const EMPTY_PQ: PQForm = { vendorId: 0, date: TODAY(), prId: null, branchCode: '', notes: '', status: 'Draft', items: [] }

// ─── PO Form ─────────────────────────────────────────────────────────────────
type PFOForm = { vendorId: number; date: string; pqId: number | null; branchCode: string; notes: string; status: PFOrderStatus; items: PFItem[] }
const EMPTY_PFO: PFOForm = { vendorId: 0, date: TODAY(), pqId: null, branchCode: '', notes: '', status: 'Draft', items: [] }

// ─── GRN Form ────────────────────────────────────────────────────────────────
type GRNForm = { vendorId: number; date: string; pfPoId: number | null; branchCode: string; notes: string; status: GRNStatus; items: PFItem[] }
const EMPTY_GRN: GRNForm = { vendorId: 0, date: TODAY(), pfPoId: null, branchCode: '', notes: '', status: 'Draft', items: [] }

// ─── Invoice Form ─────────────────────────────────────────────────────────────
type PInvForm = { vendorId: number; date: string; dueDate: string; grnId: number | null; branchCode: string; notes: string; status: PInvStatus; items: PFItem[] }
const EMPTY_PINV: PInvForm = { vendorId: 0, date: TODAY(), dueDate: DUE30(), grnId: null, branchCode: '', notes: '', status: 'Draft', items: [] }

// ─── Debit Note Form ──────────────────────────────────────────────────────────
type DNForm = { vendorId: number; date: string; pinvId: number | null; branchCode: string; reason: string; amount: number; notes: string; status: DebitNoteStatus }
const EMPTY_DN: DNForm = { vendorId: 0, date: TODAY(), pinvId: null, branchCode: '', reason: '', amount: 0, notes: '', status: 'Draft' }

// ─── Shared item editor ───────────────────────────────────────────────────────
function ItemEditor({ items, onChange }: { items: PFItem[]; onChange: (items: PFItem[]) => void }) {
  const addItem = () => {
    const id = (items.reduce((m, x) => Math.max(m, x.id), 0)) + 1
    const calc = calcPFItem({ qty: 1, unitPrice: 0, taxPct: 18 })
    onChange([...items, { id, ...EMPTY_ITEM, ...calc }])
  }
  const removeItem = (id: number) => onChange(items.filter(i => i.id !== id))
  const updateItem = (id: number, field: string, val: string | number) => {
    onChange(items.map(i => {
      if (i.id !== id) return i
      const updated = { ...i, [field]: val }
      const calc = calcPFItem({ qty: updated.qty, unitPrice: updated.unitPrice, taxPct: updated.taxPct })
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
          <input className="po-item-input po-item-short" type="number" placeholder="Qty" value={item.qty} onChange={e => updateItem(item.id, 'qty', +e.target.value)} />
          <input maxLength={20} className="po-item-input po-item-short" placeholder="Unit" value={item.unit} onChange={e => updateItem(item.id, 'unit', e.target.value)} />
          <input className="po-item-input po-item-short" type="number" placeholder="Price" value={item.unitPrice} onChange={e => updateItem(item.id, 'unitPrice', +e.target.value)} />
          <input className="po-item-input po-item-short" type="number" placeholder="Tax%" value={item.taxPct} onChange={e => updateItem(item.id, 'taxPct', +e.target.value)} />
          <span className="po-item-total">{INR(item.total)}</span>
          <button type="button" className="coa-btn-icon" onClick={() => removeItem(item.id)}><X size={13}/></button>
        </div>
      ))}
      {items.length > 0 && (
        <div className="coa-items-totals">
          <span>Subtotal: {INR(items.reduce((s, i) => s + i.amount, 0))}</span>
          <span>Tax: {INR(items.reduce((s, i) => s + i.taxAmount, 0))}</span>
          <strong>Grand Total: {INR(items.reduce((s, i) => s + i.total, 0))}</strong>
        </div>
      )}
    </div>
  )
}

export default function PurchaseFlowPage({ data, onUpdate, vendors, branches, canWrite, tenantId, onError, onSuccess }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [tab, setTab] = useState<PFTab>('requests')
  const [search, setSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)

  // PR state
  const [showPRForm, setShowPRForm] = useState(false)
  const [editPRId, setEditPRId] = useState<number | null>(null)
  const [prForm, setPRForm] = useState<PRForm>(EMPTY_PR)
  const prFe = useFieldErrors(prForm)

  // PQ state
  const [showPQForm, setShowPQForm] = useState(false)
  const [editPQId, setEditPQId] = useState<number | null>(null)
  const [pqForm, setPQForm] = useState<PQForm>(EMPTY_PQ)
  const pqFe = useFieldErrors(pqForm)

  // PO state
  const [showPFOForm, setShowPFOForm] = useState(false)
  const [editPFOId, setEditPFOId] = useState<number | null>(null)
  const [pfoForm, setPFOForm] = useState<PFOForm>(EMPTY_PFO)
  const pfoFe = useFieldErrors(pfoForm)

  // GRN state
  const [showGRNForm, setShowGRNForm] = useState(false)
  const [editGRNId, setEditGRNId] = useState<number | null>(null)
  const [grnForm, setGRNForm] = useState<GRNForm>(EMPTY_GRN)
  const grnFe = useFieldErrors(grnForm)

  // Invoice state
  const [showPInvForm, setShowPInvForm] = useState(false)
  const [editPInvId, setEditPInvId] = useState<number | null>(null)
  const [pinvForm, setPInvForm] = useState<PInvForm>(EMPTY_PINV)
  const pinvFe = useFieldErrors(pinvForm)

  // Debit Note state
  const [showDNForm, setShowDNForm] = useState(false)
  const [editDNId, setEditDNId] = useState<number | null>(null)
  const [dnForm, setDNForm] = useState<DNForm>(EMPTY_DN)
  const dnFe = useFieldErrors(dnForm)

  const [confirmDelete, setConfirmDelete] = useState<{ docNo: string; action: () => void } | null>(null)

  const activeVendors = vendors.filter(v => v.status === 'Active' && v.tenantId === tenantId)
  const firstBranch = defaultBranch(branches)
  const firstVendor = activeVendors[0]?.id ?? 0

  const handle = <T extends PurchaseFlowData>(res: { ok: boolean; data?: T; error?: string }, successMsg: string) => {
    if (res.ok && res.data) { onUpdate(res.data); onSuccess(successMsg) }
    else onError(res.error ?? 'Operation failed')
  }

  // ── Delete handlers (with log) ────────────────────────────────────────────────
  const handleDeletePR   = (r: PurchaseRequest)   => { const res = deletePR(data, r.id, tenantId);          handle(res, 'PR deleted');          if (res.ok) void logActivity({ tenantId, docType: 'purchase-request',  docId: r.id,   docNo: r.prNo,     action: 'deleted' }) }
  const handleDeletePQ   = (q: PurchaseQuotation) => { const res = deletePQ(data, q.id, tenantId);          handle(res, 'Quotation deleted');   if (res.ok) void logActivity({ tenantId, docType: 'purchase-quotation', docId: q.id,   docNo: q.pqNo,    action: 'deleted' }) }
  const handleDeletePFO  = (o: PurchaseFlowOrder)  => { const res = deletePFOrder(data, o.id, tenantId);    handle(res, 'PO deleted');          if (res.ok) void logActivity({ tenantId, docType: 'purchase-order',    docId: o.id,   docNo: o.pfPoNo,  action: 'deleted' }) }
  const handleDeleteGRN  = (g: GoodsReceiveNote)   => { const res = deleteGRN(data, g.id, tenantId);        handle(res, 'GRN deleted');         if (res.ok) void logActivity({ tenantId, docType: 'grn',               docId: g.id,   docNo: g.grnNo,   action: 'deleted' }) }
  const handleDeletePInv = (inv: PurchaseInvoice)  => { const res = deletePInv(data, inv.id, tenantId);     handle(res, 'Invoice deleted');     if (res.ok) void logActivity({ tenantId, docType: 'purchase-invoice',  docId: inv.id, docNo: inv.pinvNo, action: 'deleted' }) }
  const handleDeleteDN   = (dn: DebitNote)          => { const res = deleteDebitNote(data, dn.id, tenantId); handle(res, 'Debit Note deleted');  if (res.ok) void logActivity({ tenantId, docType: 'debit-note',        docId: dn.id,  docNo: dn.dnNo,   action: 'deleted' }) }

  // ── PR handlers ──────────────────────────────────────────────────────────────
  const openAddPR = () => { setPRForm({ ...EMPTY_PR, branchCode: firstBranch }); setEditPRId(null); prFe.reset(); setShowPRForm(true) }
  const openEditPR = (r: PurchaseRequest) => { setPRForm({ requestedBy: r.requestedBy, department: r.department, date: r.date, branchCode: r.branchCode, notes: r.notes, status: r.status, items: r.items }); setEditPRId(r.id); prFe.reset(); setShowPRForm(true) }
  const savePR = () => {
    if (!prFe.validate({ requestedBy: !prForm.requestedBy.trim() && 'Requested by is required.' })) return
    const orig = editPRId !== null ? data.requests.find(r => r.id === editPRId) : null
    const res  = editPRId !== null ? updatePR(data, editPRId, prForm, tenantId) : addPR(data, prForm, tenantId)
    handle(res, editPRId !== null ? 'PR updated' : 'PR created')
    if (res.ok && res.data) {
      const doc = editPRId !== null
        ? res.data.requests.find(r => r.id === editPRId)
        : res.data.requests.reduce((m, x) => x.id > m.id ? x : m)
      if (doc) void logActivity({ tenantId, docType: 'purchase-request', docId: doc.id, docNo: doc.prNo,
        action: editPRId !== null ? 'updated' : 'created',
        notes: editPRId !== null
          ? buildDiff([
              ['Requested By', orig?.requestedBy, prForm.requestedBy],
              ['Department',   orig?.department,  prForm.department],
              ['Date',         orig?.date,        prForm.date],
              ['Status',       orig?.status,      prForm.status],
              ['Items',        orig?.items?.length, prForm.items.length],
            ]) || undefined
          : buildSummary([
              ['By',    prForm.requestedBy],
              ['Dept',  prForm.department],
              ['Items', prForm.items.length],
            ]) || undefined,
      })
    }
    if (res.ok) setShowPRForm(false)
  }
  const convertPRtoPQ = (r: PurchaseRequest) => {
    setPQForm({ vendorId: firstVendor, date: TODAY(), prId: r.id, branchCode: r.branchCode, notes: '', status: 'Draft', items: r.items.map(i => ({ ...i })) })
    setEditPQId(null); pqFe.reset(); setShowPQForm(true); setTab('quotations')
  }

  // ── PQ handlers ──────────────────────────────────────────────────────────────
  const openAddPQ = () => { setPQForm({ ...EMPTY_PQ, vendorId: firstVendor, branchCode: firstBranch }); setEditPQId(null); pqFe.reset(); setShowPQForm(true) }
  const openEditPQ = (q: PurchaseQuotation) => { setPQForm({ vendorId: q.vendorId, date: q.date, prId: q.prId, branchCode: q.branchCode, notes: q.notes, status: q.status, items: q.items }); setEditPQId(q.id); pqFe.reset(); setShowPQForm(true) }
  const savePQ = () => {
    if (!pqFe.validate({ vendorId: !pqForm.vendorId && 'Vendor is required.' })) return
    const orig = editPQId !== null ? data.quotations.find(q => q.id === editPQId) : null
    const res  = editPQId !== null ? updatePQ(data, editPQId, pqForm, tenantId) : addPQ(data, pqForm, tenantId)
    handle(res, editPQId !== null ? 'Quotation updated' : 'Quotation created')
    if (res.ok && res.data) {
      const doc = editPQId !== null
        ? res.data.quotations.find(q => q.id === editPQId)
        : res.data.quotations.reduce((m, x) => x.id > m.id ? x : m)
      if (doc) void logActivity({ tenantId, docType: 'purchase-quotation', docId: doc.id, docNo: doc.pqNo,
        action: editPQId !== null ? 'updated' : 'created',
        notes: editPQId !== null
          ? buildDiff([
              ['Vendor', getVendorName(vendors, orig?.vendorId ?? 0), getVendorName(vendors, pqForm.vendorId)],
              ['Date',   orig?.date,   pqForm.date],
              ['Status', orig?.status, pqForm.status],
              ['Items',  orig?.items?.length, pqForm.items.length],
              ['Total',  orig?.grandTotal !== undefined ? `₹${Number(orig.grandTotal).toFixed(2)}` : undefined, `₹${pqForm.items.reduce((s, i) => s + i.total, 0).toFixed(2)}`],
            ]) || undefined
          : buildSummary([
              ['Vendor', getVendorName(vendors, pqForm.vendorId)],
              ['Items',  pqForm.items.length],
              ['Total',  `₹${pqForm.items.reduce((s, i) => s + i.total, 0).toFixed(2)}`],
            ]) || undefined,
      })
    }
    if (res.ok) setShowPQForm(false)
  }
  const doPQtoPO = (q: PurchaseQuotation) => {
    const res = convertPQtoPO(data, q.id, q.branchCode, tenantId)
    handle(res, 'Purchase Order created from Quotation')
    if (res.ok && res.data && res.data.orders.length) {
      const doc = res.data.orders.reduce((m, x) => x.id > m.id ? x : m)
      void logActivity({ tenantId, docType: 'purchase-order', docId: doc.id, docNo: doc.pfPoNo, action: 'created',
        notes: buildSummary([['From PQ', q.pqNo], ['Vendor', getVendorName(vendors, q.vendorId)]]) || undefined })
    }
    setTab('orders')
  }

  // ── PO handlers ──────────────────────────────────────────────────────────────
  const openAddPFO = () => { setPFOForm({ ...EMPTY_PFO, vendorId: firstVendor, branchCode: firstBranch }); setEditPFOId(null); pfoFe.reset(); setShowPFOForm(true) }
  const openEditPFO = (o: PurchaseFlowOrder) => { setPFOForm({ vendorId: o.vendorId, date: o.date, pqId: o.pqId, branchCode: o.branchCode, notes: o.notes, status: o.status, items: o.items }); setEditPFOId(o.id); pfoFe.reset(); setShowPFOForm(true) }
  const savePFO = () => {
    if (!pfoFe.validate({ vendorId: !pfoForm.vendorId && 'Vendor is required.' })) return
    const orig = editPFOId !== null ? data.orders.find(o => o.id === editPFOId) : null
    const res  = editPFOId !== null ? updatePFOrder(data, editPFOId, pfoForm, tenantId) : addPFOrder(data, pfoForm, tenantId)
    handle(res, editPFOId !== null ? 'PO updated' : 'PO created')
    if (res.ok && res.data) {
      const doc = editPFOId !== null
        ? res.data.orders.find(o => o.id === editPFOId)
        : res.data.orders.reduce((m, x) => x.id > m.id ? x : m)
      if (doc) void logActivity({ tenantId, docType: 'purchase-order', docId: doc.id, docNo: doc.pfPoNo,
        action: editPFOId !== null ? 'updated' : 'created',
        notes: editPFOId !== null
          ? buildDiff([
              ['Vendor', getVendorName(vendors, orig?.vendorId ?? 0), getVendorName(vendors, pfoForm.vendorId)],
              ['Date',   orig?.date,   pfoForm.date],
              ['Status', orig?.status, pfoForm.status],
              ['Items',  orig?.items?.length, pfoForm.items.length],
              ['Total',  orig?.grandTotal !== undefined ? `₹${Number(orig.grandTotal).toFixed(2)}` : undefined, `₹${pfoForm.items.reduce((s, i) => s + i.total, 0).toFixed(2)}`],
            ]) || undefined
          : buildSummary([
              ['Vendor', getVendorName(vendors, pfoForm.vendorId)],
              ['Items',  pfoForm.items.length],
              ['Total',  `₹${pfoForm.items.reduce((s, i) => s + i.total, 0).toFixed(2)}`],
            ]) || undefined,
      })
    }
    if (res.ok) setShowPFOForm(false)
  }
  const doPOtoGRN = (o: PurchaseFlowOrder) => {
    const res = convertPOtoGRN(data, o.id, tenantId)
    handle(res, 'GRN created from PO')
    if (res.ok && res.data && res.data.grns.length) {
      const doc = res.data.grns.reduce((m, x) => x.id > m.id ? x : m)
      void logActivity({ tenantId, docType: 'grn', docId: doc.id, docNo: doc.grnNo, action: 'created',
        notes: buildSummary([['From PO', o.pfPoNo], ['Vendor', getVendorName(vendors, o.vendorId)]]) || undefined })
    }
    setTab('grns')
  }

  // ── GRN handlers ─────────────────────────────────────────────────────────────
  const openAddGRN = () => { setGRNForm({ ...EMPTY_GRN, vendorId: firstVendor, branchCode: firstBranch }); setEditGRNId(null); grnFe.reset(); setShowGRNForm(true) }
  const openEditGRN = (g: GoodsReceiveNote) => { setGRNForm({ vendorId: g.vendorId, date: g.date, pfPoId: g.pfPoId, branchCode: g.branchCode, notes: g.notes, status: g.status, items: g.items }); setEditGRNId(g.id); grnFe.reset(); setShowGRNForm(true) }
  const saveGRN = () => {
    if (!grnFe.validate({ vendorId: !grnForm.vendorId && 'Vendor is required.' })) return
    const orig = editGRNId !== null ? data.grns.find(g => g.id === editGRNId) : null
    const res  = editGRNId !== null ? updateGRN(data, editGRNId, grnForm, tenantId) : addGRN(data, grnForm, tenantId)
    handle(res, editGRNId !== null ? 'GRN updated' : 'GRN created')
    if (res.ok && res.data) {
      const doc = editGRNId !== null
        ? res.data.grns.find(g => g.id === editGRNId)
        : res.data.grns.reduce((m, x) => x.id > m.id ? x : m)
      if (doc) void logActivity({ tenantId, docType: 'grn', docId: doc.id, docNo: doc.grnNo,
        action: editGRNId !== null ? 'updated' : 'created',
        notes: editGRNId !== null
          ? buildDiff([
              ['Vendor', getVendorName(vendors, orig?.vendorId ?? 0), getVendorName(vendors, grnForm.vendorId)],
              ['Date',   orig?.date,   grnForm.date],
              ['Status', orig?.status, grnForm.status],
              ['Items',  orig?.items?.length, grnForm.items.length],
            ]) || undefined
          : buildSummary([
              ['Vendor', getVendorName(vendors, grnForm.vendorId)],
              ['Items',  grnForm.items.length],
            ]) || undefined,
      })
    }
    if (res.ok) setShowGRNForm(false)
  }
  const doGRNtoInv = (g: GoodsReceiveNote) => {
    const res = convertGRNtoInvoice(data, g.id, tenantId)
    handle(res, 'Invoice created from GRN')
    if (res.ok && res.data && res.data.invoices.length) {
      const doc = res.data.invoices.reduce((m, x) => x.id > m.id ? x : m)
      void logActivity({ tenantId, docType: 'purchase-invoice', docId: doc.id, docNo: doc.pinvNo, action: 'created',
        notes: buildSummary([['From GRN', g.grnNo], ['Vendor', getVendorName(vendors, g.vendorId)]]) || undefined })
    }
    setTab('invoices')
  }

  // ── Invoice handlers ──────────────────────────────────────────────────────────
  const openAddPInv = () => { setPInvForm({ ...EMPTY_PINV, vendorId: firstVendor, branchCode: firstBranch }); setEditPInvId(null); pinvFe.reset(); setShowPInvForm(true) }
  const openEditPInv = (inv: PurchaseInvoice) => { setPInvForm({ vendorId: inv.vendorId, date: inv.date, dueDate: inv.dueDate, grnId: inv.grnId, branchCode: inv.branchCode, notes: inv.notes, status: inv.status, items: inv.items }); setEditPInvId(inv.id); pinvFe.reset(); setShowPInvForm(true) }
  const savePInv = () => {
    if (!pinvFe.validate({ vendorId: !pinvForm.vendorId && 'Vendor is required.' })) return
    const orig = editPInvId !== null ? data.invoices.find(i => i.id === editPInvId) : null
    const res  = editPInvId !== null ? updatePInv(data, editPInvId, pinvForm, tenantId) : addPInv(data, pinvForm, tenantId)
    handle(res, editPInvId !== null ? 'Invoice updated' : 'Invoice created')
    if (res.ok && res.data) {
      const doc = editPInvId !== null
        ? res.data.invoices.find(i => i.id === editPInvId)
        : res.data.invoices.reduce((m, x) => x.id > m.id ? x : m)
      if (doc) void logActivity({ tenantId, docType: 'purchase-invoice', docId: doc.id, docNo: doc.pinvNo,
        action: editPInvId !== null ? 'updated' : 'created',
        notes: editPInvId !== null
          ? buildDiff([
              ['Vendor', getVendorName(vendors, orig?.vendorId ?? 0), getVendorName(vendors, pinvForm.vendorId)],
              ['Date',   orig?.date,        pinvForm.date],
              ['Due',    orig?.dueDate,     pinvForm.dueDate],
              ['Status', orig?.status,      pinvForm.status],
              ['Items',  orig?.items?.length, pinvForm.items.length],
              ['Total',  orig?.grandTotal !== undefined ? `₹${Number(orig.grandTotal).toFixed(2)}` : undefined, `₹${pinvForm.items.reduce((s, i) => s + i.total, 0).toFixed(2)}`],
            ]) || undefined
          : buildSummary([
              ['Vendor', getVendorName(vendors, pinvForm.vendorId)],
              ['Items',  pinvForm.items.length],
              ['Total',  `₹${pinvForm.items.reduce((s, i) => s + i.total, 0).toFixed(2)}`],
            ]) || undefined,
      })
    }
    if (res.ok) setShowPInvForm(false)
  }
  const doInvtoDN = (inv: PurchaseInvoice) => {
    const res = createDebitNoteFromInvoice(data, inv.id, 'Return on invoice ' + inv.pinvNo, inv.grandTotal, tenantId)
    handle(res, 'Debit Note created from Invoice')
    if (res.ok && res.data && res.data.debitNotes.length) {
      const doc = res.data.debitNotes.reduce((m, x) => x.id > m.id ? x : m)
      void logActivity({ tenantId, docType: 'debit-note', docId: doc.id, docNo: doc.dnNo, action: 'created',
        notes: buildSummary([['From Invoice', inv.pinvNo], ['Vendor', getVendorName(vendors, inv.vendorId)], ['Amount', `₹${inv.grandTotal.toFixed(2)}`]]) || undefined })
    }
    setTab('debitNotes')
  }

  // ── Debit Note handlers ───────────────────────────────────────────────────────
  const openAddDN = () => { setDNForm({ ...EMPTY_DN, vendorId: firstVendor, branchCode: firstBranch }); setEditDNId(null); dnFe.reset(); setShowDNForm(true) }
  const openEditDN = (dn: DebitNote) => { setDNForm({ vendorId: dn.vendorId, date: dn.date, pinvId: dn.pinvId, branchCode: dn.branchCode, reason: dn.reason, amount: dn.amount, notes: dn.notes, status: dn.status }); setEditDNId(dn.id); dnFe.reset(); setShowDNForm(true) }
  const saveDN = () => {
    if (!dnFe.validate({
      vendorId: !dnForm.vendorId && 'Vendor is required.',
      amount:   !(dnForm.amount > 0) && 'Amount must be positive.',
      reason:   !dnForm.reason.trim() && 'Reason is required.',
    })) return
    const orig = editDNId !== null ? data.debitNotes.find(d => d.id === editDNId) : null
    const res  = editDNId !== null ? updateDebitNote(data, editDNId, dnForm, tenantId) : addDebitNote(data, dnForm, tenantId)
    handle(res, editDNId !== null ? 'Debit Note updated' : 'Debit Note created')
    if (res.ok && res.data) {
      const doc = editDNId !== null
        ? res.data.debitNotes.find(d => d.id === editDNId)
        : res.data.debitNotes.reduce((m, x) => x.id > m.id ? x : m)
      if (doc) void logActivity({ tenantId, docType: 'debit-note', docId: doc.id, docNo: doc.dnNo,
        action: editDNId !== null ? 'updated' : 'created',
        notes: editDNId !== null
          ? buildDiff([
              ['Vendor', getVendorName(vendors, orig?.vendorId ?? 0), getVendorName(vendors, dnForm.vendorId)],
              ['Date',   orig?.date,   dnForm.date],
              ['Status', orig?.status, dnForm.status],
              ['Reason', orig?.reason, dnForm.reason],
              ['Amount', orig?.amount !== undefined ? `₹${Number(orig.amount).toFixed(2)}` : undefined, `₹${dnForm.amount.toFixed(2)}`],
            ]) || undefined
          : buildSummary([
              ['Vendor', getVendorName(vendors, dnForm.vendorId)],
              ['Reason', dnForm.reason],
              ['Amount', `₹${dnForm.amount.toFixed(2)}`],
            ]) || undefined,
      })
    }
    if (res.ok) setShowDNForm(false)
  }

  // ── Filtered data per tab ────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    const tenant = (x: { tenantId: number }) => x.tenantId === tenantId
    const dateF = (x: { date: string }) => (!dateFrom || x.date >= dateFrom) && (!dateTo || x.date <= dateTo)
    if (tab === 'requests')   return data.requests.filter(tenant).filter(dateF).filter(r => !q || r.prNo.toLowerCase().includes(q) || r.requestedBy.toLowerCase().includes(q) || r.department.toLowerCase().includes(q)).sort((a,b) => b.id - a.id)
    if (tab === 'quotations') return data.quotations.filter(tenant).filter(dateF).filter(q2 => !q || q2.pqNo.toLowerCase().includes(q) || getVendorName(vendors, q2.vendorId).toLowerCase().includes(q)).sort((a,b) => b.id - a.id)
    if (tab === 'orders')     return data.orders.filter(tenant).filter(dateF).filter(o => !q || o.pfPoNo.toLowerCase().includes(q) || getVendorName(vendors, o.vendorId).toLowerCase().includes(q)).sort((a,b) => b.id - a.id)
    if (tab === 'grns')       return data.grns.filter(tenant).filter(dateF).filter(g => !q || g.grnNo.toLowerCase().includes(q) || getVendorName(vendors, g.vendorId).toLowerCase().includes(q)).sort((a,b) => b.id - a.id)
    if (tab === 'invoices')   return data.invoices.filter(tenant).filter(dateF).filter(i => !q || i.pinvNo.toLowerCase().includes(q) || getVendorName(vendors, i.vendorId).toLowerCase().includes(q)).sort((a,b) => b.id - a.id)
    return data.debitNotes.filter(tenant).filter(dateF).filter(d => !q || d.dnNo.toLowerCase().includes(q) || getVendorName(vendors, d.vendorId).toLowerCase().includes(q)).sort((a,b) => b.id - a.id)
  }, [tab, data, search, dateFrom, dateTo, vendors, tenantId])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const STEP_COUNTS = [
    data.requests.filter(r => r.tenantId === tenantId).length,
    data.quotations.filter(r => r.tenantId === tenantId).length,
    data.orders.filter(r => r.tenantId === tenantId).length,
    data.grns.filter(r => r.tenantId === tenantId).length,
    data.invoices.filter(r => r.tenantId === tenantId).length,
    data.debitNotes.filter(r => r.tenantId === tenantId).length,
  ]

  const tabIdx = TABS.findIndex(t => t.key === tab)

  const badge = (status: string) => {
    const s = status.toLowerCase().replace(/ /g, '-')
    return <span className={`badge badge-${s}`}>{status}</span>
  }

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

      {(() => {
        const total = filtered.length
        const GREEN_STATUS: Record<PFTab, string> = { requests: 'Approved', quotations: 'Accepted', orders: 'Executed', grns: 'Received', invoices: 'Paid', debitNotes: 'Settled' }
        const OTHER_STATUS: Record<PFTab, string> = { requests: 'Pending', quotations: 'Sent', orders: 'Approved', grns: 'Partial', invoices: 'Posted', debitNotes: 'Issued' }
        const TAB_LABEL:    Record<PFTab, string> = { requests: 'request', quotations: 'quotation', orders: 'purchase order', grns: 'GRN', invoices: 'invoice', debitNotes: 'debit note' }
        const gs = GREEN_STATUS[tab]; const os = OTHER_STATUS[tab]
        const gc = (filtered as Array<{ status: string }>).filter(x => x.status === gs).length
        const oc = (filtered as Array<{ status: string }>).filter(x => x.status === os).length
        const greenBadge = gc > 0 ? `✓ ${gc} ${gs.toLowerCase()}` : null
        const otherBadge = oc > 0 ? `${oc} ${os.toLowerCase()}` : null
        const isAmber = tab === 'requests'
        return (
          <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem' }}>
            <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
            <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
            <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
              <strong style={{ color: '#1e293b' }}>{total}</strong>
              <span style={{ color: '#6b7280', fontWeight: 400 }}> {TAB_LABEL[tab]}{total !== 1 ? 's' : ''}</span>
            </span>
            {(greenBadge || otherBadge) && <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>}
            {greenBadge && <span className="tab-count-badge tab-count-green">{greenBadge}</span>}
            {otherBadge && <span className={`tab-count-badge ${isAmber ? 'tab-count-amber' : 'tab-count-blue'}`}>{otherBadge}</span>}
          </div>
        )
      })()}

      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={15} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search…" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
        </div>
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
          <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom} onChange={e => { setDateFrom(clampFrom(e.target.value, dateTo)); setPage(1) }} title="From date"/>
          <span className="coa-date-range-sep">–</span>
          <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo} onChange={e => { setDateTo(clampTo(e.target.value, dateFrom)); setPage(1) }} title="To date"/>
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo(''); setPage(1) }} title="Clear date range">
              <X size={11}/>
            </button>
          )}
        </div>
        {canWrite && (
          <button className="coa-btn coa-btn-primary" onClick={() => {
            if (tab === 'requests')   openAddPR()
            if (tab === 'quotations') openAddPQ()
            if (tab === 'orders')     openAddPFO()
            if (tab === 'grns')       openAddGRN()
            if (tab === 'invoices')   openAddPInv()
            if (tab === 'debitNotes') openAddDN()
          }}>
            <Plus size={15}/> New {TABS[tabIdx]?.label}
          </button>
        )}
      </div>

      {/* Table */}
      <div className="coa-table-wrap">
        {tab === 'requests' && (
          <table className="coa-table">
            <thead><tr><th>PR No</th><th>Date</th><th>Requested By</th><th>Department</th><th>Branch</th><th>Items</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as PurchaseRequest[]).map(r => (
                <tr key={r.id}>
                  <td><strong>{r.prNo}</strong></td>
                  <td>{r.date}</td><td>{r.requestedBy}</td><td>{r.department}</td><td>{r.branchCode}</td>
                  <td>{r.items.length}</td><td>{badge(r.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditPR(r)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => setConfirmDelete({ docNo: r.prNo, action: () => handleDeletePR(r) })}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="Convert to Quotation" onClick={() => convertPRtoPQ(r)}>→ PQ</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No purchase requests found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'quotations' && (
          <table className="coa-table">
            <thead><tr><th>PQ No</th><th>Date</th><th>Vendor</th><th>PR Ref</th><th>Branch</th><th>Grand Total</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as PurchaseQuotation[]).map(q => (
                <tr key={q.id}>
                  <td><strong>{q.pqNo}</strong></td>
                  <td>{q.date}</td><td>{getVendorName(vendors, q.vendorId)}</td>
                  <td>{q.prId ? data.requests.find(r => r.id === q.prId)?.prNo ?? '—' : '—'}</td>
                  <td>{q.branchCode}</td><td>{INR(q.grandTotal)}</td><td>{badge(q.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditPQ(q)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => setConfirmDelete({ docNo: q.pqNo, action: () => handleDeletePQ(q) })}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="Convert to PO" onClick={() => doPQtoPO(q)}>→ PO</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No quotations found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'orders' && (
          <table className="coa-table">
            <thead><tr><th>PO No</th><th>Date</th><th>Vendor</th><th>PQ Ref</th><th>Branch</th><th>Grand Total</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as PurchaseFlowOrder[]).map(o => (
                <tr key={o.id}>
                  <td><strong>{o.pfPoNo}</strong></td>
                  <td>{o.date}</td><td>{getVendorName(vendors, o.vendorId)}</td>
                  <td>{o.pqId ? data.quotations.find(q => q.id === o.pqId)?.pqNo ?? '—' : '—'}</td>
                  <td>{o.branchCode}</td><td>{INR(o.grandTotal)}</td><td>{badge(o.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditPFO(o)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => setConfirmDelete({ docNo: o.pfPoNo, action: () => handleDeletePFO(o) })}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="Convert to GRN" onClick={() => doPOtoGRN(o)}>→ GRN</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No purchase orders found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'grns' && (
          <table className="coa-table">
            <thead><tr><th>GRN No</th><th>Date</th><th>Vendor</th><th>PO Ref</th><th>Branch</th><th>Items</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as GoodsReceiveNote[]).map(g => (
                <tr key={g.id}>
                  <td><strong>{g.grnNo}</strong></td>
                  <td>{g.date}</td><td>{getVendorName(vendors, g.vendorId)}</td>
                  <td>{g.pfPoId ? data.orders.find(o => o.id === g.pfPoId)?.pfPoNo ?? '—' : '—'}</td>
                  <td>{g.branchCode}</td><td>{g.items.length}</td><td>{badge(g.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditGRN(g)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => setConfirmDelete({ docNo: g.grnNo, action: () => handleDeleteGRN(g) })}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="Convert to Invoice" onClick={() => doGRNtoInv(g)}>→ Invoice</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No GRNs found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'invoices' && (
          <table className="coa-table">
            <thead><tr><th>Invoice No</th><th>Date</th><th>Due Date</th><th>Vendor</th><th>GRN Ref</th><th>Grand Total</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as PurchaseInvoice[]).map(inv => (
                <tr key={inv.id}>
                  <td><strong>{inv.pinvNo}</strong></td>
                  <td>{inv.date}</td><td>{inv.dueDate}</td><td>{getVendorName(vendors, inv.vendorId)}</td>
                  <td>{inv.grnId ? data.grns.find(g => g.id === inv.grnId)?.grnNo ?? '—' : '—'}</td>
                  <td>{INR(inv.grandTotal)}</td><td>{badge(inv.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditPInv(inv)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => setConfirmDelete({ docNo: inv.pinvNo, action: () => handleDeletePInv(inv) })}><Trash2 size={13}/></button>
                      <button className="coa-btn coa-btn-sm coa-btn-convert" title="Create Debit Note" onClick={() => doInvtoDN(inv)}>→ DN</button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No invoices found.</td></tr>}
            </tbody>
          </table>
        )}

        {tab === 'debitNotes' && (
          <table className="coa-table">
            <thead><tr><th>DN No</th><th>Date</th><th>Vendor</th><th>Invoice Ref</th><th>Reason</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {(paged as DebitNote[]).map(dn => (
                <tr key={dn.id}>
                  <td><strong>{dn.dnNo}</strong></td>
                  <td>{dn.date}</td><td>{getVendorName(vendors, dn.vendorId)}</td>
                  <td>{dn.pinvId ? data.invoices.find(i => i.id === dn.pinvId)?.pinvNo ?? '—' : '—'}</td>
                  <td>{dn.reason}</td><td>{INR(dn.amount)}</td><td>{badge(dn.status)}</td>
                  <td>
                    {canWrite && <div className="coa-act">
                      <button className="coa-btn-icon" title="Edit" onClick={() => openEditDN(dn)}><Pencil size={13}/></button>
                      <button className="coa-btn-icon coa-btn-danger" title="Delete" onClick={() => setConfirmDelete({ docNo: dn.dnNo, action: () => handleDeleteDN(dn) })}><Trash2 size={13}/></button>
                    </div>}
                  </td>
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={8} className="coa-empty">No debit notes found.</td></tr>}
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

      {/* ── PR Form Modal ── */}
      {showPRForm && (
        <div className="coa-modal-overlay" onClick={() => setShowPRForm(false)}>
          <div className="coa-modal" style={{ width: 'min(700px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editPRId !== null ? 'Edit' : 'New'} Purchase Request</h2>
              <button className="coa-btn-icon" onClick={() => setShowPRForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Requested By <span className="req">*</span><input maxLength={80} className={prFe.cls('requestedBy')} value={prForm.requestedBy} onChange={e => setPRForm(p => ({ ...p, requestedBy: e.target.value }))}/><FieldError msg={prFe.errors.requestedBy}/></label>
                <label>Department<input maxLength={80} value={prForm.department} onChange={e => setPRForm(p => ({ ...p, department: e.target.value }))}/></label>
                <label>Date<input type="date" value={prForm.date} onChange={e => setPRForm(p => ({ ...p, date: e.target.value }))}/></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={prForm.branchCode} onChange={e => setPRForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={prForm.status} onChange={e => setPRForm(p => ({ ...p, status: e.target.value as PRStatus }))}>
                  {(['Draft','Pending Approval','Approved','Rejected','Cancelled'] as PRStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={prForm.notes} onChange={e => setPRForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <ItemEditor items={prForm.items} onChange={items => setPRForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowPRForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={savePR}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── PQ Form Modal ── */}
      {showPQForm && (
        <div className="coa-modal-overlay" onClick={() => setShowPQForm(false)}>
          <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editPQId !== null ? 'Edit' : 'New'} Purchase Quotation</h2>
              <button className="coa-btn-icon" onClick={() => setShowPQForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Vendor <span className="req">*</span><select className={pqFe.cls('vendorId')} value={pqForm.vendorId} onChange={e => setPQForm(p => ({ ...p, vendorId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeVendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select><FieldError msg={pqFe.errors.vendorId}/></label>
                <label>Date<input type="date" value={pqForm.date} onChange={e => setPQForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>PR Ref<select value={pqForm.prId ?? 0} onChange={e => setPQForm(p => ({ ...p, prId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.requests.filter(r => r.tenantId === tenantId).map(r => <option key={r.id} value={r.id}>{r.prNo} – {r.requestedBy}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={pqForm.branchCode} onChange={e => setPQForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={pqForm.status} onChange={e => setPQForm(p => ({ ...p, status: e.target.value as PQStatus }))}>
                  {(['Draft','Sent','Accepted','Rejected','Cancelled'] as PQStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={pqForm.notes} onChange={e => setPQForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <ItemEditor items={pqForm.items} onChange={items => setPQForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowPQForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={savePQ}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── PO Form Modal ── */}
      {showPFOForm && (
        <div className="coa-modal-overlay" onClick={() => setShowPFOForm(false)}>
          <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editPFOId !== null ? 'Edit' : 'New'} Purchase Order</h2>
              <button className="coa-btn-icon" onClick={() => setShowPFOForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Vendor <span className="req">*</span><select className={pfoFe.cls('vendorId')} value={pfoForm.vendorId} onChange={e => setPFOForm(p => ({ ...p, vendorId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeVendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select><FieldError msg={pfoFe.errors.vendorId}/></label>
                <label>Date<input type="date" value={pfoForm.date} onChange={e => setPFOForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>PQ Ref<select value={pfoForm.pqId ?? 0} onChange={e => setPFOForm(p => ({ ...p, pqId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.quotations.filter(q => q.tenantId === tenantId).map(q => <option key={q.id} value={q.id}>{q.pqNo} – {getVendorName(vendors, q.vendorId)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={pfoForm.branchCode} onChange={e => setPFOForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={pfoForm.status} onChange={e => setPFOForm(p => ({ ...p, status: e.target.value as PFOrderStatus }))}>
                  {(['Draft','Approved','Sent','Executed','Cancelled'] as PFOrderStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={pfoForm.notes} onChange={e => setPFOForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <ItemEditor items={pfoForm.items} onChange={items => setPFOForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowPFOForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={savePFO}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── GRN Form Modal ── */}
      {showGRNForm && (
        <div className="coa-modal-overlay" onClick={() => setShowGRNForm(false)}>
          <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editGRNId !== null ? 'Edit' : 'New'} Goods Receive Note</h2>
              <button className="coa-btn-icon" onClick={() => setShowGRNForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Vendor <span className="req">*</span><select className={grnFe.cls('vendorId')} value={grnForm.vendorId} onChange={e => setGRNForm(p => ({ ...p, vendorId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeVendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select><FieldError msg={grnFe.errors.vendorId}/></label>
                <label>Date<input type="date" value={grnForm.date} onChange={e => setGRNForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>PO Ref<select value={grnForm.pfPoId ?? 0} onChange={e => setGRNForm(p => ({ ...p, pfPoId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.orders.filter(o => o.tenantId === tenantId).map(o => <option key={o.id} value={o.id}>{o.pfPoNo} – {getVendorName(vendors, o.vendorId)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={grnForm.branchCode} onChange={e => setGRNForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={grnForm.status} onChange={e => setGRNForm(p => ({ ...p, status: e.target.value as GRNStatus }))}>
                  {(['Draft','Received','Partial','Cancelled'] as GRNStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={grnForm.notes} onChange={e => setGRNForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <ItemEditor items={grnForm.items} onChange={items => setGRNForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowGRNForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={saveGRN}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Invoice Form Modal ── */}
      {showPInvForm && (
        <div className="coa-modal-overlay" onClick={() => setShowPInvForm(false)}>
          <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editPInvId !== null ? 'Edit' : 'New'} Purchase Invoice</h2>
              <button className="coa-btn-icon" onClick={() => setShowPInvForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Vendor <span className="req">*</span><select className={pinvFe.cls('vendorId')} value={pinvForm.vendorId} onChange={e => setPInvForm(p => ({ ...p, vendorId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeVendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select><FieldError msg={pinvFe.errors.vendorId}/></label>
                <label>Date<input type="date" value={pinvForm.date} onChange={e => setPInvForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>Due Date<input type="date" value={pinvForm.dueDate} onChange={e => setPInvForm(p => ({ ...p, dueDate: e.target.value }))}/></label>
                <label>GRN Ref<select value={pinvForm.grnId ?? 0} onChange={e => setPInvForm(p => ({ ...p, grnId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.grns.filter(g => g.tenantId === tenantId).map(g => <option key={g.id} value={g.id}>{g.grnNo} – {getVendorName(vendors, g.vendorId)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={pinvForm.branchCode} onChange={e => setPInvForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Status<select value={pinvForm.status} onChange={e => setPInvForm(p => ({ ...p, status: e.target.value as PInvStatus }))}>
                  {(['Draft','Posted','Paid','Overdue','Cancelled'] as PInvStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={pinvForm.notes} onChange={e => setPInvForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
              <ItemEditor items={pinvForm.items} onChange={items => setPInvForm(p => ({ ...p, items }))}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowPInvForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={savePInv}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Debit Note Form Modal ── */}
      {showDNForm && (
        <div className="coa-modal-overlay" onClick={() => setShowDNForm(false)}>
          <div className="coa-modal" style={{ width: 'min(700px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h2>{editDNId !== null ? 'Edit' : 'New'} Debit Note</h2>
              <button className="coa-btn-icon" onClick={() => setShowDNForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Vendor <span className="req">*</span><select className={dnFe.cls('vendorId')} value={dnForm.vendorId} onChange={e => setDNForm(p => ({ ...p, vendorId: +e.target.value }))}>
                  <option value={0}>— select —</option>
                  {activeVendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select><FieldError msg={dnFe.errors.vendorId}/></label>
                <label>Date<input type="date" value={dnForm.date} onChange={e => setDNForm(p => ({ ...p, date: e.target.value }))}/></label>
                <label>Invoice Ref<select value={dnForm.pinvId ?? 0} onChange={e => setDNForm(p => ({ ...p, pinvId: +e.target.value || null }))}>
                  <option value={0}>— none —</option>
                  {data.invoices.filter(i => i.tenantId === tenantId).map(i => <option key={i.id} value={i.id}>{i.pinvNo} – {getVendorName(vendors, i.vendorId)}</option>)}
                </select></label>
                {multiBranch() && (<label>Branch<select disabled={!canPickBranch()} value={dnForm.branchCode} onChange={e => setDNForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
                </select></label>)}
                <label>Amount<input className={dnFe.cls('amount')} type="number" value={dnForm.amount} onChange={e => setDNForm(p => ({ ...p, amount: +e.target.value }))}/><FieldError msg={dnFe.errors.amount}/></label>
                <label>Status<select value={dnForm.status} onChange={e => setDNForm(p => ({ ...p, status: e.target.value as DebitNoteStatus }))}>
                  {(['Draft','Issued','Settled','Cancelled'] as DebitNoteStatus[]).map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label style={{ gridColumn: '1/-1' }}>Reason<textarea maxLength={2000} className={dnFe.cls('reason')} rows={2} value={dnForm.reason} onChange={e => setDNForm(p => ({ ...p, reason: e.target.value }))}/><FieldError msg={dnFe.errors.reason}/></label>
                <label style={{ gridColumn: '1/-1' }}>Notes<textarea maxLength={2000} rows={2} value={dnForm.notes} onChange={e => setDNForm(p => ({ ...p, notes: e.target.value }))}/></label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setShowDNForm(false)}>Cancel</button>
              <button className="coa-btn coa-btn-primary" onClick={saveDN}>Save</button>
            </div>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="coa-modal-overlay" onClick={() => setConfirmDelete(null)}>
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Confirm Delete</h4>
              <button className="coa-btn-icon" onClick={() => setConfirmDelete(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{confirmDelete.docNo}</strong>? This action cannot be undone.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => { confirmDelete.action(); setConfirmDelete(null) }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
