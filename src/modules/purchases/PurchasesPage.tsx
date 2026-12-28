import { useState, useMemo, useEffect } from 'react'
import {
  Plus, Search, Pencil, Trash2, X, Clock, Printer,
  Maximize2, Minimize2, ArrowLeft,
  ChevronLeft, ChevronRight, ChevronDown, Send, ShoppingCart, Truck, Receipt, FileMinus, CalendarDays, RotateCcw } from 'lucide-react'
import type { Vendor, Branch, Product } from '../../types'
import { api } from '../../services/api'
import { newProductsNote } from '../../services/newProducts'
import SearchCombo from '../shared/SearchCombo'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import PurchasePdfViewer, { type PurchasePdfDoc } from '../shared/PurchasePdfViewer'
import { useSentMailCheck } from '../shared/SentMailCheck'
import { usePageAccess, PURCHASE_TAB_PAGE } from '../../services/rolePermissions'
import { logActivity, buildDiff, buildSummary, type DocType } from '../../services/activity-log'
import { useTableSort, applySortFilter, SortTh, usePageSize, RowsSelect } from '../shared/tableUtils'
import BranchTag, { branchOf } from '../shared/BranchTag'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import { InternalNotesField, InternalNotesView } from '../shared/InternalNotes'
import SearchSelect from '../shared/SearchSelect'
import { snapOf } from '../../services/partySnapshot'
import { DeletedPartyMark } from '../shared/DeletedParty'
import { BulkDeleteDocs } from '../shared/BulkDeleteDocs'
import { useQuickProduct } from '../shared/QuickProduct'
import { useQuickVendor } from '../shared/QuickCustomer'
import { usePaymentPrompt, type PaymentChoice } from '../shared/RecordPayment'
import { qtyProps } from '../../services/units'
import { UnitSelect } from '../shared/UnitSelect'

// ── Types ─────────────────────────────────────────────────────────────────────

type PurchaseItem = {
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

type PurchaseDoc = {
  id: number
  docNo: string
  date: string
  vendorId: number
  branchCode: string
  status: string
  requester: string
  department: string
  receiver?: string
  /** Debit note: the goods went back to the vendor (stock out); false = price-only note */
  returnStock?: boolean
  notes: string
  internalNotes?: string
  gstType: 'cgst_sgst' | 'igst'
  taxMode: 'exclusive' | 'inclusive' | 'exempt'
  items: PurchaseItem[]
  subtotal: number
  totalTax: number
  grandTotal: number
  tenantId: number
  deletedAt?: string | null
  dueDate?: string
  /** Purchase invoice: the supplier's own bill number / date (GST → GSTR-2B matching) */
  supplierInvNo?: string
  supplierInvDate?: string | null
  /** Source document links (set when converting, e.g. GRN → invoice) */
  pqId?: number | null
  pfPoId?: number | null
  grnId?: number | null
  pinvId?: number | null
}

type FormDraft = {
  vendorId: number
  date: string
  dueDate: string
  supplierInvNo: string
  supplierInvDate: string
  branchCode: string
  status: string
  requester: string
  department: string
  receiver: string
  returnStock: boolean
  notes: string
  internalNotes?: string
  gstType: 'cgst_sgst' | 'igst'
  taxMode: 'exclusive' | 'inclusive' | 'exempt'
  items: PurchaseItem[]
  /** Id of the source document (quotation / PO / GRN / invoice); 0 = none */
  linkId: number
}

type TabConfig = {
  key: string
  label: string
  prefix: string
  endpoint: string
  statuses: string[]
  defaultStatus: string
  hasVendor: boolean
  hasDueDate: boolean
}

// ── Tab Configuration ──────────────────────────────────────────────────────────

const PURCHASE_TABS: TabConfig[] = [
  {
    key: 'request', label: 'Purchase Request', prefix: 'PR',
    endpoint: '/purchase-flow/requests',
    statuses: ['Draft', 'Pending Approval', 'Approved', 'Rejected', 'Cancelled'],
    defaultStatus: 'Draft', hasVendor: false, hasDueDate: false,
  },
  {
    key: 'quotation', label: 'Quotation', prefix: 'RFQ',
    endpoint: '/purchase-flow/quotations',
    statuses: ['Draft', 'Sent', 'Accepted', 'Rejected', 'Cancelled'],
    defaultStatus: 'Draft', hasVendor: true, hasDueDate: false,
  },
  {
    key: 'order', label: 'Purchase Order', prefix: 'PO',
    endpoint: '/purchase-flow/orders',
    statuses: ['Draft', 'Approved', 'Sent', 'Executed', 'Cancelled'],
    defaultStatus: 'Draft', hasVendor: true, hasDueDate: false,
  },
  {
    key: 'grn', label: 'Goods Received Note', prefix: 'GRN',
    endpoint: '/purchase-flow/grns',
    statuses: ['Draft', 'Received', 'Partial', 'Cancelled'],
    defaultStatus: 'Draft', hasVendor: true, hasDueDate: false,
  },
  {
    key: 'invoice', label: 'Purchase Invoice', prefix: 'PINV',
    endpoint: '/purchase-flow/invoices',
    statuses: ['Draft', 'Posted', 'Paid', 'Overdue', 'Cancelled'],
    defaultStatus: 'Draft', hasVendor: true, hasDueDate: true,
  },
  {
    key: 'debit-note', label: 'Debit Note', prefix: 'DN',
    endpoint: '/purchase-flow/debit-notes',
    statuses: ['Draft', 'Issued', 'Settled', 'Cancelled'],
    defaultStatus: 'Draft', hasVendor: true, hasDueDate: false,
  },
]

/**
 * Which earlier document each tab can be raised against. Invoices and debit notes pick it in the form:
 * an invoice against a GRN doesn't add stock again (the GRN already did); a debit note is capped at its invoice.
 */
type LinkConfig = { key: 'pqId' | 'pfPoId' | 'grnId' | 'pinvId'; label?: string; endpoint?: string; statuses?: string[]; none?: string }
const TAB_LINKS: Record<string, LinkConfig> = {
  order:        { key: 'pqId' },
  grn:          { key: 'pfPoId' },
  invoice:      { key: 'grnId', label: 'Against GRN', endpoint: '/purchase-flow/grns', statuses: ['Received', 'Partial'],
                  none: '— None: direct purchase (this invoice adds the stock) —' },
  'debit-note': { key: 'pinvId', label: 'Against Invoice', endpoint: '/purchase-flow/invoices', statuses: ['Posted', 'Paid', 'Overdue'],
                  none: '— None —' },
}

// ── Utilities ─────────────────────────────────────────────────────────────────

const INR       = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })
const today     = () => localToday()

function calcItem(
  it: { qty: number; unitPrice: number; taxPct: number },
  taxMode: 'exclusive' | 'inclusive' | 'exempt' = 'exclusive',
) {
  const amount = it.qty * it.unitPrice
  if (taxMode === 'exempt')    return { amount, taxAmount: 0, total: amount }
  if (taxMode === 'inclusive') { const tax = amount * it.taxPct / (100 + it.taxPct); return { amount, taxAmount: tax, total: amount } }
  const taxAmount = amount * it.taxPct / 100
  return { amount, taxAmount, total: amount + taxAmount }
}

function pageNums(cur: number, total: number): (number | '...')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const left = Math.max(2, cur - 1), right = Math.min(total - 1, cur + 1)
  const pages: (number | '...')[] = [1]
  if (left > 2) pages.push('...')
  for (let i = left; i <= right; i++) pages.push(i)
  if (right < total - 1) pages.push('...')
  pages.push(total)
  return pages
}

const EMPTY_ITEM_BASE = { productName: '' as string, qty: 1, unit: 'Nos', unitPrice: 0, taxPct: 18 }

function statusStyle(s: string): React.CSSProperties {
  const lo = s.toLowerCase()
  if (lo === 'approved' || lo === 'paid' || lo === 'received' || lo === 'executed' || lo === 'settled')
    return { background: '#dcfce7', color: '#166534', borderColor: '#86efac' }
  if (lo === 'posted' || lo === 'sent' || lo === 'issued' || lo === 'accepted' || lo === 'partial')
    return { background: '#dbeafe', color: '#1d4ed8', borderColor: '#93c5fd' }
  if (lo === 'cancelled' || lo === 'rejected' || lo === 'overdue')
    return { background: '#fef2f2', color: '#b91c1c', borderColor: '#fca5a5' }
  if (lo === 'pending approval')
    return { background: '#fef9c3', color: '#854d0e', borderColor: '#fde047' }
  return { background: '#f1f5f9', color: '#475569', borderColor: '#cbd5e1' }
}

// ── PurchaseTabPanel ───────────────────────────────────────────────────────────

const DOC_TYPE_MAP: Record<string, DocType> = {
  request:       'purchase-request',
  quotation:     'purchase-quotation',
  order:         'purchase-order',
  grn:           'grn',
  invoice:       'purchase-invoice',
  'debit-note':  'debit-note',
}

type PanelProps = {
  tab: TabConfig
  vendors: Vendor[]
  branches: Branch[]
  products: Product[]
  tenantId: number
  canWrite: boolean
  /** Admins: Delete all (the listed documents) */
  canBulkDelete?: boolean
  gstEnabled: boolean
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  onConvertToQuotation?: (pr: PurchaseDoc) => void
  onConvertToOrder?: (pq: PurchaseDoc) => void
  onConvertToGrn?: (po: PurchaseDoc) => void
  onConvertToInvoice?: (grn: PurchaseDoc) => void
  onConvertToDebitNote?: (inv: PurchaseDoc) => void
  prefill?: PurchaseDoc | null
  onPrefillConsumed?: () => void
  onCountsChange?: (counts: Record<string, number>) => void
}

function PurchaseTabPanel({ tab, vendors, branches, products, tenantId, canWrite, canBulkDelete = false, gstEnabled, onError, onSuccess, onConvertToQuotation, onConvertToOrder, onConvertToGrn, onConvertToInvoice, onConvertToDebitNote, prefill, onPrefillConsumed, onCountsChange }: PanelProps) {
  const [pageSize, setPageSize] = usePageSize()
  const [docs, setDocs]                 = useState<PurchaseDoc[]>([])
  const [loading, setLoading]           = useState(false)
  const [saving, setSaving]             = useState(false)
  const [search, setSearch]             = useState('')
  const [statusFilter, setStatus]       = useState<string>('All')
  const [vendorFilter, setVendor]       = useState<number | 'All'>('All')
  const [dateFrom, setDateFrom]         = useState('')
  const [dateTo, setDateTo]             = useState('')
  const [page, setPage]                 = useState(1)
  const [showDeleted, setShowDeleted]   = useState(false)
  const [showForm, setShowForm]         = useState(false)
  const [formFullPage, setFormFull]     = useState(false)
  const [editId, setEditId]             = useState<number | null>(null)
  const [form, setForm]                 = useState<FormDraft>(makeEmpty())
  const [vendorQuery, setVendorQuery]   = useState('')
  const fe = useFieldErrors(form)
  const [showDetail, setShowDetail]     = useState<PurchaseDoc | null>(null)
  const [detailFull, setDetailFull]     = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<PurchaseDoc | null>(null)
  const [logDoc, setLogDoc]               = useState<PurchaseDoc | null>(null)
  const [pdfDoc, setPdfDoc]               = useState<PurchasePdfDoc | null>(null)
  // "Sent" only after the RFQ / PO has gone out: no email in its history → ask (email now / mark anyway)
  const sentCheck = useSentMailCheck()
  const quickProduct = useQuickProduct(tenantId, `a ${tab.label.toLowerCase()}`)
  const quickVendor = useQuickVendor(tenantId, `a ${tab.label.toLowerCase()}`)
  const [markOnEmail, setMarkOnEmail] = useState<PurchaseDoc | null>(null)

  const buildPdf = (d: PurchaseDoc): PurchasePdfDoc => ({
    type: DOC_TYPE_MAP[tab.key] as PurchasePdfDoc['type'],
    docNo:      d.docNo,
    date:       d.date,
    status:     d.status,
    vendorName: tab.hasVendor ? (docVendor(d) || undefined) : undefined,
    partySnapshot: tab.hasVendor ? snapOf(d) : undefined,
    branchCode: d.branchCode || undefined,
    requester:  d.requester  || undefined,
    department: d.department || undefined,
    receiver:   d.receiver   || undefined,
    dueDate:    d.dueDate    || undefined,
    gstType:    d.gstType,
    taxMode:    d.taxMode,
    subtotal:   Number(d.subtotal)  || 0,
    totalTax:   Number(d.totalTax)  || 0,
    grandTotal: Number(d.grandTotal) || 0,
    notes:      d.notes     || undefined,
    items:      Array.isArray(d.items) ? d.items : [],
  })

  function makeEmpty(): FormDraft {
    return {
      vendorId: 0, date: today(), dueDate: '', supplierInvNo: '', supplierInvDate: '',
      branchCode: defaultBranch(branches),
      status: tab.defaultStatus,
      requester: '', department: '', receiver: '', returnStock: true,
      notes: '', internalNotes: '', gstType: 'cgst_sgst', taxMode: 'exclusive', items: [], linkId: 0,
    }
  }

  const loadDocs = (deleted = false) => {
    setLoading(true)
    api.get<PurchaseDoc[]>(deleted ? `${tab.endpoint}?deleted=true` : tab.endpoint)
      .then(data => setDocs(data))
      .catch(e => onError(String((e as Error).message ?? e)))
      .finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadDocs(showDeleted) }, [showDeleted])
  useEffect(() => { setPage(1) }, [search, statusFilter, vendorFilter, dateFrom, dateTo])

  const { sort: purchSort, onSort: onPurchSort } = useTableSort<'docNo' | 'date' | 'dueDate' | 'grandTotal' | 'status'>('date', 'desc')

  // Deleted vendors still own their old documents — keep their names on screen
  const [deletedVendors, setDeletedVendors] = useState<Vendor[]>([])
  useEffect(() => { if (tab.hasVendor) api.get<Vendor[]>('/vendors?deleted=true').then(setDeletedVendors).catch(() => {}) }, [tab.hasVendor])
  const anyVendor = (id: number | null | undefined) => vendors.find(v => v.id === id) ?? deletedVendors.find(v => v.id === id)
  /** The document's vendor has been deleted (it keeps their name) — marked after the name */
  const vendorGone = (id: number | null | undefined) => !!id && !vendors.some(v => v.id === id) && deletedVendors.some(v => v.id === id)
  /** The vendor as they were on the document (history never changes), else the record — defined before the search
   *  filter below uses it (a const used earlier in the render is not initialised yet) */
  const docVendor = (d: PurchaseDoc) => snapOf(d).name || (anyVendor(d.vendorId)?.name ?? '')
  const activeVendors = useMemo(
    () => vendors.filter(v => v.tenantId === tenantId && v.status === 'Active'),
    [vendors, tenantId],
  )

  const tenantProducts = useMemo(
    () => products.filter(p => p.tenantId === tenantId && p.status === 'Active' && !p.deletedAt),
    [products, tenantId],
  )

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return docs
      .filter(d => d.tenantId === tenantId)
      .filter(d => statusFilter === 'All' || d.status === statusFilter)
      .filter(d => vendorFilter === 'All' || !tab.hasVendor || d.vendorId === vendorFilter)
      .filter(d => !dateFrom || d.date >= dateFrom)
      .filter(d => !dateTo   || d.date <= dateTo)
      .filter(d =>
        q === '' ||
        (d.docNo ?? '').toLowerCase().includes(q) ||
        (d.requester ?? '').toLowerCase().includes(q) ||
        (d.department ?? '').toLowerCase().includes(q) ||
        docVendor(d).toLowerCase().includes(q)
      )
      .sort((a, b) => b.id - a.id)
  }, [docs, search, statusFilter, vendorFilter, dateFrom, dateTo, tenantId, vendors, tab.hasVendor])

  const sorted = useMemo(() => applySortFilter(filtered, purchSort, (a, b) => b.id - a.id), [filtered, purchSort])

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const paged      = sorted.slice((page - 1) * pageSize, page * pageSize)
  const vendorName = (id: number) => anyVendor(id)?.name ?? '—'

  const statusCounts = useMemo(() => {
    const result: Record<string, number> = { total: filtered.length }
    tab.statuses.forEach(s => { result[s] = filtered.filter(d => d.status === s).length })
    return result
  }, [filtered, tab.statuses])
  useEffect(() => { onCountsChange?.(statusCounts) }, [statusCounts, onCountsChange])

  // Documents this tab can be raised against (GRNs for an invoice, invoices for a debit note)
  const link = TAB_LINKS[tab.key]
  const [linkDocs, setLinkDocs] = useState<PurchaseDoc[]>([])
  useEffect(() => {
    if (!showForm || !link?.endpoint) return
    api.get<PurchaseDoc[]>(link.endpoint).then(setLinkDocs).catch(() => setLinkDocs([]))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showForm, tab.key])
  const linkOptions = link?.statuses
    ? linkDocs.filter(d => (!form.vendorId || d.vendorId === form.vendorId) && (link.statuses!.includes(d.status) || d.id === form.linkId))
    : []
  const editingDoc = editId !== null ? docs.find(d => d.id === editId) : undefined
  const lockedEdit = !!editingDoc && editingDoc.status !== 'Draft'

  const openAdd = () => {
    setEditId(null); setVendorQuery(''); fe.reset()
    setForm({ ...makeEmpty(), branchCode: defaultBranch(branches) })
    setFormFull(false); setShowForm(true)
  }

  const openAddWithPrefill = (pr: PurchaseDoc) => {
    setEditId(null); fe.reset()
    const vid = tab.hasVendor ? (pr.vendorId ?? 0) : 0
    setVendorQuery(tab.hasVendor && vid ? (vendors.find(v => v.id === vid)?.name ?? '') : '')
    setForm({
      vendorId:   vid,
      date:       today(),
      dueDate:    '',
      supplierInvNo: '', supplierInvDate: '',
      branchCode: pr.branchCode || defaultBranch(branches),
      status:     tab.defaultStatus,
      requester:  pr.requester  ?? '',
      department: pr.department ?? '',
      receiver:   '',
      returnStock: true,
      notes:      pr.notes      ?? '',
      internalNotes: pr.internalNotes ?? '',
      gstType:    pr.gstType    ?? 'cgst_sgst',
      taxMode:    pr.taxMode    ?? 'exclusive',
      items: Array.isArray(pr.items)
        ? pr.items.map((it, i) => ({ ...it, id: i + 1, ...calcItem(it, pr.taxMode ?? 'exclusive') }))
        : [],
      linkId: TAB_LINKS[tab.key] ? pr.id : 0,
    })
    setFormFull(false); setShowForm(true)
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (prefill) { openAddWithPrefill(prefill); onPrefillConsumed?.() } }, [])

  const openEdit = (d: PurchaseDoc) => {
    setEditId(d.id); fe.reset()
    setVendorQuery(tab.hasVendor ? docVendor(d) : '')
    setForm({
      vendorId:   d.vendorId   ?? 0,
      date:       d.date       ?? today(),
      dueDate:    d.dueDate    ?? '',
      supplierInvNo:   d.supplierInvNo ?? '',
      supplierInvDate: d.supplierInvDate ?? '',
      branchCode: d.branchCode ?? '',
      status:     d.status     ?? tab.defaultStatus,
      requester:  d.requester  ?? '',
      department: d.department ?? '',
      receiver:   d.receiver   ?? '',
      returnStock: d.returnStock !== false,
      notes:      d.notes      ?? '',
      internalNotes: d.internalNotes ?? '',
      gstType:    d.gstType    ?? 'cgst_sgst',
      taxMode:    d.taxMode    ?? 'exclusive',
      items:      Array.isArray(d.items) ? d.items.map(i => ({ ...i })) : [],
      linkId:     link ? Number(d[link.key] ?? 0) : 0,
    })
    setFormFull(false); setShowForm(true)
  }

  const handleVendorChange = (id: number) => {
    const v = vendors.find(x => x.id === id)
    setVendorQuery(v?.name ?? '')
    setForm(p => ({ ...p, vendorId: id }))
    fe.clear('vendorId')
  }

  const addItem = () => {
    const base = { ...EMPTY_ITEM_BASE, id: (form.items.at(-1)?.id ?? 0) + 1 }
    setForm(p => ({ ...p, items: [...p.items, { ...base, ...calcItem(base, p.taxMode) }] }))
    fe.clear('items')
  }

  const updateItem = (idx: number, field: string, value: string | number) => {
    setForm(p => ({
      ...p,
      items: p.items.map((it, i) => {
        if (i !== idx) return it
        const updated = { ...it, [field]: value }
        return { ...updated, ...calcItem(updated, p.taxMode) }
      }),
    }))
  }

  const removeItem = (idx: number) => setForm(p => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))

  const formTotals = useMemo(() => {
    const subtotal   = form.items.reduce((s, i) => s + i.amount, 0)
    const totalTax   = form.items.reduce((s, i) => s + i.taxAmount, 0)
    const grandTotal = form.items.reduce((s, i) => s + i.total, 0)
    return { subtotal, totalTax, grandTotal }
  }, [form.items])

  const handleSubmit = async () => {
    const filledItems = form.items.filter(i => i.productName.trim() !== '')
    if (!fe.validate({
      vendorId: tab.hasVendor && !form.vendorId && 'Please select a vendor.',
      date:     !form.date && 'Date is required.',
      dueDate:  tab.hasDueDate && !!form.dueDate && !!form.date && form.dueDate < form.date && 'Due date cannot be before the date.',
      items:    filledItems.length === 0 && 'Add at least one line item.',
    })) return
    const before = editId !== null ? docs.find(d => d.id === editId) : undefined
    let status = form.status, emailAfter = false
    if (form.status === 'Sent' && before?.status !== 'Sent') {
      const choice = await sentCheck.check(DOC_TYPE_MAP[tab.key], before?.docNo, before ? `${tab.label} ${before.docNo}` : `this new ${tab.label.toLowerCase()}`, 'vendor')
      if (choice === 'cancel') return
      // Saved with its current status; it becomes Sent once the email goes
      if (choice === 'email') { status = before?.status ?? tab.defaultStatus; emailAfter = true }
    }
    let paid: PaymentChoice | null = null
    if (movesMoney(status) && before?.status !== status) {
      paid = await askPayment(before?.docNo ?? `New ${tab.label.toLowerCase()}`, formTotals.grandTotal, form.date)
      if (!paid) return
    }
    setSaving(true)
    try {
      const payload = {
        ...(tab.hasVendor ? { vendorId: form.vendorId } : {}),
        date:       form.date,
        ...(tab.hasDueDate ? { dueDate: form.dueDate || form.date } : {}),
        ...(tab.key === 'invoice' ? { supplierInvNo: form.supplierInvNo.trim(), supplierInvDate: form.supplierInvDate || null } : {}),
        branchCode: form.branchCode,
        status,
        requester:  form.requester,
        department: form.department,
        ...(tab.key === 'grn' ? { receiver: form.receiver } : {}),
        ...(tab.key === 'debit-note' ? { returnStock: form.returnStock } : {}),
        ...(link ? { [link.key]: form.linkId || null } : {}),
        notes:      form.notes,
        internalNotes: form.internalNotes ?? '',
        gstType:    form.gstType,
        taxMode:    form.taxMode,
        items:      filledItems,
        subtotal:   formTotals.subtotal,
        totalTax:   formTotals.totalTax,
        grandTotal: formTotals.grandTotal,
        tenantId,
        ...(paid ?? {}),
      }
      if (editId !== null) {
        const orig = docs.find(d => d.id === editId)
        const updated = await api.put<PurchaseDoc>(`${tab.endpoint}/${editId}`, payload)
        setDocs(prev => prev.map(d => d.id === editId ? updated : d))
        if (emailAfter) emailThenMark(updated)
        void logActivity({ tenantId, docType: DOC_TYPE_MAP[tab.key], docId: updated.id, docNo: updated.docNo, action: 'updated',
          notes: buildDiff([
            ...(tab.hasVendor ? [['Vendor', vendorName(orig?.vendorId ?? 0), vendorName(form.vendorId)] as [string, unknown, unknown]] : []),
            ['Date', orig?.date, form.date],
            ['Status', orig?.status, form.status],
            ['Items', orig?.items?.length, filledItems.length],
            ['Total', orig?.grandTotal !== undefined ? `₹${Number(orig.grandTotal).toFixed(2)}` : undefined, `₹${formTotals.grandTotal.toFixed(2)}`],
          ]) || undefined,
        })
        onSuccess(`${updated.docNo} updated${newProductsNote(updated)}`)
      } else {
        // Numbered on the server from the organisation's number series (Business Control → Number Series)
        const created = await api.post<PurchaseDoc>(tab.endpoint, payload)
        setDocs(prev => [...prev, created])
        if (emailAfter) emailThenMark(created)
        void logActivity({ tenantId, docType: DOC_TYPE_MAP[tab.key], docId: created.id, docNo: created.docNo, action: 'created',
          notes: buildSummary([
            ...(tab.hasVendor ? [['Vendor', vendorName(form.vendorId)] as [string, unknown]] : []),
            ['Items', filledItems.length],
            ['Total', `₹${formTotals.grandTotal.toFixed(2)}`],
          ]) || undefined,
        })
        onSuccess(`${created.docNo} created${newProductsNote(created)}`)
      }
      setShowForm(false); setFormFull(false); setEditId(null); setForm(makeEmpty()); setVendorQuery('')
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally { setSaving(false) }
  }

  const handleDelete = async (d: PurchaseDoc) => {
    try {
      await api.delete(`${tab.endpoint}/${d.id}`)
      void logActivity({ tenantId, docType: DOC_TYPE_MAP[tab.key], docId: d.id, docNo: d.docNo, action: 'deleted' })
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} deleted`)
      setConfirmDelete(null)
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  /** Restore a deleted document (Show Deleted): it is back in the list; the server and this log record the restore */
  const handleRestore = async (d: PurchaseDoc) => {
    try {
      await api.patch(`${tab.endpoint}/${d.id}/restore`, {})
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} restored`)
      void logActivity({ tenantId, docType: DOC_TYPE_MAP[tab.key], docId: d.id, docNo: d.docNo, action: 'restored' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }


  const handleStatusChange = async (d: PurchaseDoc, status: string) => {
    if (status === 'Sent' && d.status !== 'Sent') {
      const choice = await sentCheck.check(DOC_TYPE_MAP[tab.key], d.docNo, `${tab.label} ${d.docNo}`, 'vendor')
      if (choice === 'cancel') return
      if (choice === 'email') { emailThenMark(d); return }
    }
    await applyStatus(d, status)
  }
  /** Open the document with the Email form; it is marked Sent once the email goes */
  const emailThenMark = (d: PurchaseDoc) => { setMarkOnEmail(d); setPdfDoc(buildPdf(d)) }

  /** Invoice Paid / debit note Settled: which cash or bank account the money went through, and when */
  const payment = usePaymentPrompt()
  const askPayment = (docNo: string, amount: number, docDate: string): Promise<PaymentChoice | null> => payment.ask(tab.key === 'invoice'
    ? { endpoint: tab.endpoint, direction: 'out', title: 'Record payment to vendor', docNo, amount, docDate }
    : { endpoint: tab.endpoint, direction: 'in', title: 'Record refund received', docNo, amount, docDate })
  const movesMoney = (status: string) => (tab.key === 'invoice' && status === 'Paid') || (tab.key === 'debit-note' && status === 'Settled')
  const applyStatus = async (d: PurchaseDoc, status: string) => {
    const p = movesMoney(status) && d.status !== status ? await askPayment(d.docNo, Number(d.grandTotal) || 0, d.date) : {}
    if (!p) return
    try {
      const updated = await api.put<PurchaseDoc>(`${tab.endpoint}/${d.id}`, { ...d, status, ...p })
      void logActivity({ tenantId, docType: DOC_TYPE_MAP[tab.key], docId: d.id, docNo: d.docNo, action: 'status_changed', notes: `${d.status} → ${status}` })
      setDocs(prev => prev.map(x => x.id === d.id ? updated : x))
      onSuccess(`${d.docNo} status changed to "${status}"${newProductsNote(updated)}`)
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  const colSpan = (base: number) => canWrite ? base + 1 : base

  // ── Items Form ───────────────────────────────────────────────────────────────

  const itemsForm = (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '1rem 0 0.4rem' }}>
        <strong style={{ fontSize: '0.83rem', color: '#0f172a' }}>Line Items {fe.errors.items && <span className="field-error" style={{ display: 'inline', marginLeft: 6 }}>— {fe.errors.items}</span>}</strong>
        <button className="coa-btn-outline" onClick={addItem} type="button" style={{ fontSize: '0.78rem' }}><Plus size={12}/> Add Item</button>
      </div>
      {form.items.length === 0 && (
        <p style={{ fontSize: '0.8rem', color: '#94a3b8', textAlign: 'center', padding: '1rem', border: `1px dashed ${fe.errors.items ? '#fca5a5' : '#e2e8f0'}`, borderRadius: 6, background: fe.errors.items ? '#fef2f2' : undefined }}>
          No items yet. Click "Add Item" to add line items.
        </p>
      )}
      {form.items.length > 0 && (
        <>
          <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: 6 }}>
            <div style={{ display: 'flex', fontWeight: 600, fontSize: '0.73rem', color: '#64748b', background: '#f8fafc', padding: '0.35rem 0.5rem', gap: '0.4rem', minWidth: 520 }}>
              <span style={{ flex: '2 1 150px', minWidth: 120 }}>Product / Service</span>
              <span style={{ flex: '0 0 58px' }}>Qty</span>
              <span style={{ flex: '0 0 58px' }}>Unit</span>
              <span style={{ flex: '1 0 80px' }}>Unit Price</span>
              <span style={{ flex: '0 0 55px' }}>Tax %</span>
              <span style={{ flex: '0 0 76px', textAlign: 'right' }}>Total</span>
              <span style={{ width: 28 }}/>
            </div>
            {form.items.map((it, idx) => (
              <div key={it.id} className="po-item-row" style={{ flexWrap: 'nowrap', minWidth: 520, gap: '0.4rem', borderTop: '1px solid #f1f5f9' }}>
                <SearchCombo
                  options={tenantProducts.map(p => ({ id: p.id, primary: p.name, secondary: p.code }))}
                  value={it.productName}
                  strict
                  onChange={v => { updateItem(idx, 'productName', v); if (fe.errors.items) fe.clear('items') }}
                  onSelect={opt => {
                    const match = tenantProducts.find(p => p.id === opt.id)
                    if (!match) return
                    updateItem(idx, 'productName', match.name)
                    updateItem(idx, 'unit',        match.unit)
                    updateItem(idx, 'unitPrice',   match.purchasePrice)
                    updateItem(idx, 'taxPct',      match.taxPct)
                    if (fe.errors.items) fe.clear('items')
                  }}
                  placeholder="Product name"
                  inputClassName="po-item-input wide"
                  wrapperStyle={{ flex: '2 1 150px', minWidth: 0 }}
                 onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/>
                <input className="po-item-input" style={{ flex: '0 0 58px' }} type="number" {...qtyProps(it.unit, true)} value={it.qty}       onChange={e => updateItem(idx, 'qty',       Number(e.target.value))}/>
                <UnitSelect className="po-item-input" style={{ flex: '0 0 74px' }} value={it.unit} onChange={v => updateItem(idx, 'unit', v)}/>
                <input className="po-item-input" style={{ flex: '1 0 80px' }} type="number" min={0} step={0.01} value={it.unitPrice} onChange={e => updateItem(idx, 'unitPrice', Number(e.target.value))}/>
                <input className="po-item-input" style={{ flex: '0 0 55px' }} type="number" min={0} max={100}   value={it.taxPct}    onChange={e => updateItem(idx, 'taxPct',    Number(e.target.value))}/>
                <span className="po-item-total" style={{ flex: '0 0 76px' }}>{INR(it.total)}</span>
                <button className="coa-btn-edit" style={{ color: '#dc2626', flexShrink: 0 }} type="button" onClick={() => removeItem(idx)}><X size={12}/></button>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.2rem', fontSize: '0.83rem', color: '#475569', marginTop: '0.6rem' }}>
            <span>Subtotal: {INR(formTotals.subtotal)}</span>
            {gstEnabled && form.taxMode !== 'exempt' && (
              form.gstType === 'igst'
                ? <span style={{ color: '#0891b2' }}>IGST: + {INR(formTotals.totalTax)}</span>
                : <><span style={{ color: '#0891b2' }}>CGST: + {INR(formTotals.totalTax / 2)}</span><span style={{ color: '#0891b2' }}>SGST: + {INR(formTotals.totalTax / 2)}</span></>
            )}
            <strong style={{ fontSize: '0.9rem', color: '#1e293b', borderTop: '1px solid #e2e8f0', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
              Grand Total: {INR(formTotals.grandTotal)}
            </strong>
          </div>
        </>
      )}
    </>
  )

  // ── Form Body ────────────────────────────────────────────────────────────────

  const formBody = (
    <div className="coa-modal-body">
      {lockedEdit && ['grn', 'invoice', 'debit-note'].includes(tab.key) && (
        <div role="note" style={{ margin: "0 0 0.75rem", padding: "0.55rem 0.75rem", borderRadius: 8, background: "#fffbeb", border: "1px solid #fde68a", color: "#92400e", fontSize: "0.8rem", lineHeight: 1.5 }}>
          {editingDoc?.docNo} is <b>{editingDoc?.status}</b> — it has already updated stock{tab.key === 'grn' ? '' : ' and accounts'}.
          Only the status{tab.hasDueDate ? ', due date' : ''} and notes can be changed. To correct it, cancel it and create a new one.
        </div>
      )}
      <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
        {tab.hasVendor && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span>Vendor <span className="req">*</span></span>
            <SearchCombo
              options={activeVendors.map(v => ({ id: v.id, primary: v.name, secondary: v.code }))}
              value={vendorQuery}
              onChange={v => { setVendorQuery(v); if (fe.errors.vendorId) fe.clear('vendorId') }}
              onSelect={opt => handleVendorChange(opt.id as number)}
              selectedId={form.vendorId || null}
              strict onClear={() => setForm(p => ({ ...p, vendorId: 0 }))}
              placeholder="Type to search vendor…"
              hasError={!!fe.errors.vendorId}
             onCreate={quickVendor.onCreate} createLabel={t => `Add vendor “${t}”`}/>
            <FieldError msg={fe.errors.vendorId}/>
          </label>
        )}
        {multiBranch() && (<label>
          Branch
          <select disabled={!canPickBranch()} value={form.branchCode} onChange={e => setForm(p => ({ ...p, branchCode: e.target.value }))}>
            <option value="">— Select Branch —</option>
            {branches.filter(b => b.tenantId === tenantId).map(b => <option key={b.code} value={b.code}>{b.code} – {b.name}</option>)}
          </select>
        </label>)}
        <label>
          Date <span className="req">*</span>
          <input className={fe.cls('date')} type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
        <FieldError msg={fe.errors.date}/></label>
        {tab.hasDueDate && (
          <label>
            Due Date
            <input className={fe.cls('dueDate')} type="date" value={form.dueDate} onChange={e => setForm(p => ({ ...p, dueDate: e.target.value }))}/>
          <FieldError msg={fe.errors.dueDate}/></label>
        )}
        {tab.key === 'invoice' && (<>
          <label title="The number on the supplier's bill — GSTR-2B lists it, so GST can match this purchase exactly">
            Supplier bill no.
            <input maxLength={40} value={form.supplierInvNo} placeholder="As printed on their bill" onChange={e => setForm(p => ({ ...p, supplierInvNo: e.target.value }))}/>
          </label>
          <label>
            Supplier bill date
            <input type="date" value={form.supplierInvDate} onChange={e => setForm(p => ({ ...p, supplierInvDate: e.target.value }))}/>
          </label>
        </>)}
        {link?.endpoint && (
          <label>
            {link.label}
            <select value={form.linkId} onChange={e => setForm(p => ({ ...p, linkId: Number(e.target.value) }))}>
              <option value={0}>{link.none}</option>
              {linkOptions.map(d => <option key={d.id} value={d.id}>{d.docNo} · {d.date} · ₹{INR(d.grandTotal)} · {d.status}</option>)}
            </select>
          </label>
        )}
        <label>
          Status
          <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value }))}>
            {tab.statuses.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label>
          Tax Treatment
          <select value={gstEnabled ? form.taxMode : 'exempt'} disabled={!gstEnabled} onChange={e => {
            const mode = e.target.value as FormDraft['taxMode']
            setForm(p => ({
              ...p,
              taxMode: mode,
              items: p.items.map(it => ({ ...it, ...calcItem(it, mode) })),
            }))
          }}>
            <option value="exclusive">Tax Exclusive (tax added on top)</option>
            <option value="inclusive">Tax Inclusive (price includes tax)</option>
            <option value="exempt">Tax Exempt (no tax)</option>
          </select>
          {!gstEnabled && <span style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: 2 }}>GST is disabled in Settings</span>}
        </label>
        {gstEnabled && form.taxMode !== 'exempt' && (
          <label>
            GST Type
            <select value={form.gstType} onChange={e => setForm(p => ({ ...p, gstType: e.target.value as 'cgst_sgst' | 'igst' }))}>
              <option value="cgst_sgst">CGST + SGST (Intra-state)</option>
              <option value="igst">IGST (Inter-state)</option>
            </select>
          </label>
        )}
        <label>
          Requester
          <input maxLength={80} placeholder="Requester name" value={form.requester} onChange={e => setForm(p => ({ ...p, requester: e.target.value }))}/>
        </label>
        <label>
          Department
          <input maxLength={80} placeholder="Department" value={form.department} onChange={e => setForm(p => ({ ...p, department: e.target.value }))}/>
        </label>
        {tab.key === 'grn' && (
          <label>
            Receiver
            <input maxLength={80} placeholder="Received by (name)" value={form.receiver} onChange={e => setForm(p => ({ ...p, receiver: e.target.value }))}/>
          </label>
        )}
        {tab.key === 'debit-note' && (
          <label style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}
            title="Ticked: the listed products leave stock (Purchase Return) when the note is issued. Untick for a price-only debit note (rate difference, short billing).">
            <input type="checkbox" style={{ width: 'auto' }} checked={form.returnStock} onChange={e => setForm(p => ({ ...p, returnStock: e.target.checked }))}/>
            Goods returned to vendor
          </label>
        )}
        <label className="coa-form-full">
          Notes
          <textarea maxLength={2000} rows={2} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}/>
        </label>
        <InternalNotesField party="vendor" value={form.internalNotes ?? ''} onChange={v => setForm(p => ({ ...p, internalNotes: v }))}/>
      </div>
      {itemsForm}
    </div>
  )

  const formFooter = (
    <div className="coa-modal-footer">
      <button className="coa-btn-outline" onClick={() => { setShowForm(false); setFormFull(false) }} disabled={saving}>Cancel</button>
      <button className="coa-btn-primary" onClick={handleSubmit} disabled={saving}>
        {saving ? 'Saving…' : editId !== null ? `Update ${tab.prefix}` : `Create ${tab.prefix}`}
      </button>
    </div>
  )

  return (
    <div>
      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder={`Search ${tab.prefix} no., requester…`} value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }}/>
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
        <select className="coa-filter-select" value={statusFilter} onChange={e => { setStatus(e.target.value); setPage(1) }}>
          <option value="All">All Statuses</option>
          {tab.statuses.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        {tab.hasVendor && (
          <SearchSelect className="coa-filter-select" style={{ minWidth: 200 }} emptyLabel="All Vendors" value={vendorFilter === 'All' ? '' : vendorFilter} onChange={v => { setVendor(v === '' ? 'All' : Number(v)); setPage(1) }} options={activeVendors.map(v => ({ value: v.id, label: v.name, hint: v.code }))}/>
        )}
        <button
          className="coa-btn-outline"
          style={{ flexShrink: 0, ...(showDeleted ? { color: '#dc2626', borderColor: '#fca5a5', background: '#fef2f2' } : {}) }}
          onClick={() => { setShowDeleted(v => !v); setPage(1) }}
        >
          <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
        </button>
        {canBulkDelete && canWrite && !showDeleted && (
          <BulkDeleteDocs path={tab.endpoint.replace(/^\//, '')} ids={filtered.map(d => d.id)}
            noun={tab.label.toLowerCase()} plural={tab.key === 'grn' ? 'goods received notes' : `${tab.label.toLowerCase()}s`}
            filtered={filtered.length !== docs.length} onDone={() => loadDocs(false)} onSuccess={onSuccess} onError={onError}/>
        )}
        {canWrite && (
          <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}>
            <Plus size={14}/> New {tab.label}
          </button>
        )}
        {tab.key === 'invoice' && (
          <button className="coa-btn-outline" style={{ flexShrink: 0 }} title="Print a one-off purchase bill (not saved)" onClick={() => window.open('/quick-invoice?type=purchase', '_blank', 'noopener,noreferrer')}>⚡ Quick Bill</button>
        )}
      </div>

      {/* Table */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <SortTh col="docNo"      label={`${tab.prefix} · ${tab.hasVendor ? 'Vendor' : 'Requester'}`} sort={purchSort} onSort={onPurchSort} style={{ width: '22%' }}/>
              <SortTh col="date"       label="Date"        sort={purchSort} onSort={onPurchSort} style={{ width: '9%' }}/>
              {tab.hasDueDate && <SortTh col="dueDate" label="Due Date" sort={purchSort} onSort={onPurchSort} style={{ width: '9%' }}/>}
              <th style={{ width: '14%' }}>Requester / Dept</th>
              <th style={{ width: '8%', textAlign: 'center' }}>Items</th>
              <SortTh col="grandTotal" label="Grand Total"  sort={purchSort} onSort={onPurchSort} style={{ width: '13%' }} align="right"/>
              <SortTh col="status"     label="Status"       sort={purchSort} onSort={onPurchSort} style={{ width: '14%' }} align="center"/>
              {canWrite && <th style={{ width: '10%', textAlign: 'center' }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 && (
              <tr><td colSpan={colSpan(tab.hasDueDate ? 7 : 6)} className="coa-empty-row">
                {loading ? 'Loading…' : `No ${tab.label.toLowerCase()}s found.`}
              </td></tr>
            )}
            {paged.map(d => {
              const isDeleted  = !!d.deletedAt
              const itemCount  = Array.isArray(d.items) ? d.items.length : 0
              const grandTotal = Number(d.grandTotal) || 0
              return (
                <tr key={d.id}
                  style={{ cursor: isDeleted ? 'default' : 'pointer', opacity: isDeleted ? 0.65 : 1, background: isDeleted ? '#fff5f5' : undefined }}
                  onClick={() => !isDeleted && setShowDetail(d)}
                >
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <span className="coa-code" style={{ fontSize: '0.72rem', textDecoration: isDeleted ? 'line-through' : undefined }}>{d.docNo}</span><BranchTag code={branchOf(d)}/>
                        {isDeleted && <span style={{ fontSize: '0.65rem', background: '#fef2f2', color: '#dc2626', borderRadius: 999, padding: '0 5px', fontWeight: 700, border: '1px solid #fca5a5' }}>Deleted</span>}
                      </div>
                      <span style={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 500, color: '#1e293b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 210 }}>
                          {tab.hasVendor ? (docVendor(d) || '—') : (d.requester || '—')}
                        </span>
                        {tab.hasVendor && vendorGone(d.vendorId) && <DeletedPartyMark kind="vendor"/>}
                      </span>
                    </div>
                  </td>
                  <td style={{ fontSize: '0.8rem', color: '#475569' }}>
                    {d.date ? new Date(d.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                  </td>
                  {tab.hasDueDate && (
                    <td style={{ fontSize: '0.8rem', color: d.dueDate ? '#475569' : '#cbd5e1' }}>
                      {d.dueDate ? new Date(d.dueDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                    </td>
                  )}
                  <td style={{ fontSize: '0.78rem', color: '#64748b' }}>
                    <div>{d.requester || '—'}</div>
                    {d.department && <div style={{ color: '#94a3b8', fontSize: '0.72rem' }}>{d.department}</div>}
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    {itemCount > 0
                      ? <span style={{ fontSize: '0.73rem', background: '#f1f5f9', color: '#475569', borderRadius: 999, padding: '1px 8px', fontWeight: 600 }}>{itemCount} item{itemCount !== 1 ? 's' : ''}</span>
                      : <span style={{ color: '#cbd5e1', fontSize: '0.73rem' }}>—</span>}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 700, color: '#1e293b', fontSize: '0.83rem' }}>
                    {grandTotal > 0 ? INR(grandTotal) : <span style={{ color: '#cbd5e1' }}>—</span>}
                  </td>
                  <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
                    {canWrite && !isDeleted ? (
                      <div style={{ position: 'relative', display: 'inline-block' }}>
                        <select
                          style={{ appearance: 'none', WebkitAppearance: 'none', border: '1.5px solid', cursor: 'pointer', borderRadius: 99, padding: '2px 22px 2px 8px', fontSize: '0.7rem', fontWeight: 700, textAlign: 'center' as const, ...statusStyle(d.status) }}
                          value={d.status}
                          onChange={e => handleStatusChange(d, e.target.value)}
                        >
                          {tab.statuses.map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                        <ChevronDown size={9} style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: statusStyle(d.status).color as string }}/>
                      </div>
                    ) : (
                      <span style={{ fontSize: '0.7rem', fontWeight: 700, borderRadius: 99, padding: '2px 10px', border: '1.5px solid', ...statusStyle(d.status) }}>{d.status}</span>
                    )}
                  </td>
                  {canWrite && (
                    <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                      {isDeleted ? (
                        <>
                          <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Restore" aria-label={`Restore ${d.docNo}`} onClick={() => void handleRestore(d)}><RotateCcw size={13}/></button>
                          <button className="coa-btn-edit" style={{ color: '#7c3aed' }} title="Activity log" aria-label={`Activity log of ${d.docNo}`} onClick={() => setLogDoc(d)}><Clock size={13}/></button>
                        </>
                      ) : (
                        <>
                          <button className="coa-btn-edit" title="Edit" onClick={() => openEdit(d)}><Pencil size={13}/></button>
                          <button className="coa-btn-edit" style={{ color: '#7c3aed' }} title="Activity Log" onClick={() => setLogDoc(d)}><Clock size={13}/></button>
                          {tab.key === 'request' && onConvertToQuotation && d.status !== 'Cancelled' && d.status !== 'Rejected' && (
                            <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="New Quotation" onClick={() => onConvertToQuotation(d)}><Send size={13}/></button>
                          )}
                          {tab.key === 'quotation' && onConvertToOrder && d.status !== 'Cancelled' && d.status !== 'Rejected' && (
                            <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="New Purchase Order" onClick={() => onConvertToOrder(d)}><ShoppingCart size={13}/></button>
                          )}
                          {tab.key === 'order' && onConvertToGrn && d.status !== 'Cancelled' && (
                            <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="New Goods Received Note" onClick={() => onConvertToGrn(d)}><Truck size={13}/></button>
                          )}
                          {tab.key === 'grn' && onConvertToInvoice && d.status !== 'Cancelled' && (
                            <button className="coa-btn-edit" style={{ color: '#7c3aed' }} title="New Purchase Invoice" onClick={() => onConvertToInvoice(d)}><Receipt size={13}/></button>
                          )}
                          {tab.key === 'invoice' && onConvertToDebitNote && d.status !== 'Cancelled' && (
                            <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="New Debit Note" onClick={() => onConvertToDebitNote(d)}><FileMinus size={13}/></button>
                          )}
                          <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setConfirmDelete(d)}><Trash2 size={13}/></button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">Page {page} of {totalPages} · {sorted.length} record{sorted.length !== 1 ? 's' : ''}</span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '...'
              ? <span key={'e' + i} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={'coa-pg-btn' + (n === page ? ' active' : '')} onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {/* Detail Modal */}
      {showDetail && (() => {
        const d           = showDetail
        const closeDetail = () => { setShowDetail(null); setDetailFull(false) }
        const grandTotal  = Number(d.grandTotal) || 0

        const detailBody = (
          <div className="coa-modal-body">
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569', alignItems: 'center' }}>
              <span style={{ fontSize: '0.7rem', fontWeight: 700, borderRadius: 99, padding: '2px 10px', border: '1.5px solid', ...statusStyle(d.status) }}>{d.status}</span>
              <span><strong>Date:</strong> {new Date(d.date).toLocaleDateString('en-IN')}</span>
              {d.dueDate && <span><strong>Due:</strong> {new Date(d.dueDate).toLocaleDateString('en-IN')}</span>}
              {d.supplierInvNo && <span><strong>Supplier bill:</strong> {d.supplierInvNo}{d.supplierInvDate ? ` · ${new Date(d.supplierInvDate).toLocaleDateString('en-IN')}` : ''}</span>}
              {d.branchCode && <span className="branch-meta"><strong>Branch:</strong> <BranchTag code={d.branchCode} always/></span>}
              {tab.hasVendor && d.vendorId && <span><strong>Vendor:</strong> {(docVendor(d) || '—')}{vendorGone(d.vendorId) && <DeletedPartyMark kind="vendor"/>}</span>}
            </div>
            {(d.requester || d.department) && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.75rem' }}>
                {d.requester && (
                  <div style={{ background: '#f8fafc', borderRadius: 6, padding: '0.5rem 0.75rem', fontSize: '0.78rem', borderLeft: '3px solid #e2e8f0' }}>
                    <strong style={{ display: 'block', color: '#475569', marginBottom: '0.15rem' }}>Requester</strong>
                    <span style={{ color: '#1e293b' }}>{d.requester}</span>
                  </div>
                )}
                {d.department && (
                  <div style={{ background: '#f8fafc', borderRadius: 6, padding: '0.5rem 0.75rem', fontSize: '0.78rem', borderLeft: '3px solid #e2e8f0' }}>
                    <strong style={{ display: 'block', color: '#475569', marginBottom: '0.15rem' }}>Department</strong>
                    <span style={{ color: '#1e293b' }}>{d.department}</span>
                  </div>
                )}
              </div>
            )}
            {Array.isArray(d.items) && d.items.length > 0 && (
              <div className="coa-table-wrap" style={{ marginBottom: '0.75rem' }}>
                <table className="coa-table">
                  <thead>
                    <tr>
                      <th>Product</th><th>Qty</th><th>Unit</th>
                      <th style={{ textAlign: 'right' }}>Price</th>
                      <th style={{ textAlign: 'right' }}>Tax%</th>
                      <th style={{ textAlign: 'right' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((it, i) => (
                      <tr key={it.id ?? i}>
                        <td>{it.productName}</td><td>{it.qty}</td><td>{it.unit}</td>
                        <td style={{ textAlign: 'right' }}>{INR(it.unitPrice)}</td>
                        <td style={{ textAlign: 'right' }}>{it.taxPct}%</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{INR(it.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {grandTotal > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.25rem', fontSize: '0.82rem', color: '#475569' }}>
                {(d.subtotal ?? 0) > 0 && <span>Subtotal: {INR(d.subtotal)}</span>}
                {gstEnabled && (d.totalTax ?? 0) > 0 && (d.gstType === 'igst'
                  ? <span style={{ color: '#0891b2' }}>IGST: + {INR(d.totalTax)}</span>
                  : <><span style={{ color: '#0891b2' }}>CGST: + {INR(d.totalTax / 2)}</span><span style={{ color: '#0891b2' }}>SGST: + {INR(d.totalTax / 2)}</span></>
                )}
                <strong style={{ fontSize: '0.9rem', color: '#0f172a', borderTop: '1px solid #e2e8f0', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
                  Grand Total: {INR(grandTotal)}
                </strong>
              </div>
            )}
            {d.notes && (
              <p style={{ marginTop: '0.6rem', fontSize: '0.8rem', color: '#64748b', fontStyle: 'italic', borderLeft: '3px solid #e2e8f0', paddingLeft: '0.75rem' }}>
                {d.notes}
              </p>
            )}
            <InternalNotesView text={d.internalNotes}/>
          </div>
        )

        const detailFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeDetail}>Close</button>
            <button className="coa-btn-outline" style={{ color: '#7c3aed', borderColor: '#7c3aed' }} onClick={() => setLogDoc(d)}>
              <Clock size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View Logs
            </button>
            <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }} onClick={() => setPdfDoc(buildPdf(d))}>
              <Printer size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View PDF
            </button>
            {tab.key === 'request' && onConvertToQuotation && !d.deletedAt && d.status !== 'Cancelled' && d.status !== 'Rejected' && (
              <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }}
                onClick={() => { onConvertToQuotation(d); closeDetail() }}>
                New Quotation
              </button>
            )}
            {tab.key === 'quotation' && onConvertToOrder && !d.deletedAt && d.status !== 'Cancelled' && d.status !== 'Rejected' && (
              <button className="coa-btn-outline" style={{ color: '#16a34a', borderColor: '#86efac' }}
                onClick={() => { onConvertToOrder(d); closeDetail() }}>
                New Purchase Order
              </button>
            )}
            {tab.key === 'order' && onConvertToGrn && !d.deletedAt && d.status !== 'Cancelled' && (
              <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }}
                onClick={() => { onConvertToGrn(d); closeDetail() }}>
                New Goods Received Note
              </button>
            )}
            {tab.key === 'grn' && onConvertToInvoice && !d.deletedAt && d.status !== 'Cancelled' && (
              <button className="coa-btn-outline" style={{ color: '#7c3aed', borderColor: '#7c3aed' }}
                onClick={() => { onConvertToInvoice(d); closeDetail() }}>
                New Purchase Invoice
              </button>
            )}
            {tab.key === 'invoice' && onConvertToDebitNote && !d.deletedAt && d.status !== 'Cancelled' && (
              <button className="coa-btn-outline" style={{ color: '#dc2626', borderColor: '#fca5a5' }}
                onClick={() => { onConvertToDebitNote(d); closeDetail() }}>
                New Debit Note
              </button>
            )}
            {canWrite && !d.deletedAt && <button className="coa-btn-danger" onClick={() => { setConfirmDelete(d); closeDetail() }}><Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Delete</button>}
            {canWrite && <button className="coa-btn-primary" onClick={() => { openEdit(d); closeDetail() }}>Edit</button>}
          </div>
        )

        if (detailFull) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeDetail}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>
                  {d.docNo}{tab.hasVendor ? ` — ${(docVendor(d) || '—')}` : (d.requester ? ` — ${d.requester}` : '')}
                  {tab.hasVendor && vendorGone(d.vendorId) && <DeletedPartyMark kind="vendor"/>}
                </h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} onClick={() => setDetailFull(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{detailBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{detailFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(680px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">
                  {d.docNo}{tab.hasVendor ? ` — ${(docVendor(d) || '—')}` : (d.requester ? ` — ${d.requester}` : '')}
                  {tab.hasVendor && vendorGone(d.vendorId) && <DeletedPartyMark kind="vendor"/>}
                </h4>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title="Expand" onClick={() => setDetailFull(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeDetail}><X size={15}/></button>
                </div>
              </div>
              {detailBody}
              {detailFooter}
            </div>
          </div>
        )
      })()}

      {/* Form Modal */}
      {showForm && (() => {
        const title = editId !== null ? `Edit ${tab.label}` : `New ${tab.label}`
        if (formFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                  onClick={() => { setShowForm(false); setFormFull(false) }}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{title}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} onClick={() => setFormFull(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{formBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{formFooter}</div>
            </div>
          )
        }
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(700px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{title}</h4>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title="Expand to full page" onClick={() => setFormFull(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={() => { setShowForm(false); setFormFull(false) }}><X size={15}/></button>
                </div>
              </div>
              {formBody}
              {formFooter}
            </div>
          </div>
        )
      })()}

      {/* Delete Confirm */}
      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete {tab.prefix}</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.88rem', color: '#475569' }}>
                Delete <strong>{confirmDelete.docNo}</strong>? This action cannot be undone.
              </p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => handleDelete(confirmDelete)}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* Activity Log Viewer */}
      {payment.dialog}
      {logDoc && (
        <ActivityLogViewer
          docType={DOC_TYPE_MAP[tab.key]}
          docId={logDoc.id}
          docNo={logDoc.docNo}
          onClose={() => setLogDoc(null)}
        />
      )}

      {/* PDF Viewer */}
      {pdfDoc && (
        <PurchasePdfViewer
          doc={pdfDoc}
          autoEmail={!!markOnEmail}
          onEmailed={markOnEmail ? () => { setMarkOnEmail(null); void applyStatus(markOnEmail, 'Sent') } : undefined}
          onClose={() => { setPdfDoc(null); setMarkOnEmail(null) }}
        />
      )}
      {sentCheck.prompt}
      {quickProduct.dialog}
      {quickVendor.dialog}
    </div>
  )
}

// ── Main PurchasesPage ─────────────────────────────────────────────────────────

type Props = {
  vendors: Vendor[]
  branches: Branch[]
  products: Product[]
  canWrite: boolean
  canBulkDelete?: boolean
  tenantId: number
  activeTab: string
  onTabChange: (tab: string) => void
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  gstEnabled?: boolean
  onGoToVendors?: () => void
}

export default function PurchasesPage({ vendors, branches, products, canWrite, canBulkDelete = false, tenantId, activeTab, onTabChange, onError, onSuccess, gstEnabled = true, onGoToVendors }: Props) {
  const currentTab = PURCHASE_TABS.find(t => t.key === activeTab) ?? PURCHASE_TABS[0]
  const canPage = usePageAccess()
  const [quotationPrefill, setQuotationPrefill] = useState<PurchaseDoc | null>(null)
  const [orderPrefill,     setOrderPrefill]     = useState<PurchaseDoc | null>(null)
  const [grnPrefill,       setGrnPrefill]       = useState<PurchaseDoc | null>(null)
  const [invoicePrefill,   setInvoicePrefill]   = useState<PurchaseDoc | null>(null)
  const [debitNotePrefill, setDebitNotePrefill] = useState<PurchaseDoc | null>(null)
  const [tabCounts,        setTabCounts]        = useState<Record<string, number>>({})

  const GREEN_STATUS: Record<string, string> = {
    request: 'Approved', quotation: 'Accepted', order: 'Executed',
    grn: 'Received', invoice: 'Paid', 'debit-note': 'Settled',
  }
  const OTHER_STATUS: Record<string, string> = {
    request: 'Pending Approval', quotation: 'Sent', order: 'Approved',
    grn: 'Partial', invoice: 'Posted', 'debit-note': 'Issued',
  }
  const TAB_LABEL: Record<string, string> = {
    request: 'request', quotation: 'quotation', order: 'purchase order',
    grn: 'GRN', invoice: 'invoice', 'debit-note': 'debit note',
  }

  // Roles & Permissions: only the documents this role may open — move to the first one it may
  const allowedTabs = Object.keys(PURCHASE_TAB_PAGE).filter(t => canPage(PURCHASE_TAB_PAGE[t]))
  const tabAllowed = allowedTabs.includes(activeTab)
  useEffect(() => { if (!tabAllowed && allowedTabs[0]) onTabChange(allowedTabs[0]) }, [tabAllowed, allowedTabs[0], onTabChange]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!tabAllowed) return (
      <div className="coa-page"><p className="notice">Your role doesn't include any purchase pages. Ask an Admin to change the role in Business Control → Roles &amp; Permissions.</p></div>
  )

  return (
    <div className="coa-page">

      {(tabCounts.total ?? 0) > 0 && (() => {
        const total      = tabCounts.total ?? 0
        const tabLabel   = TAB_LABEL[activeTab] ?? 'record'
        const greenKey   = GREEN_STATUS[activeTab]
        const otherKey   = OTHER_STATUS[activeTab]
        const greenCount = greenKey ? (tabCounts[greenKey] ?? 0) : 0
        const otherCount = otherKey ? (tabCounts[otherKey] ?? 0) : 0
        const greenBadge = greenCount > 0 ? `✓ ${greenCount} ${greenKey?.toLowerCase()}` : null
        const otherBadge = otherCount > 0 ? `${otherCount} ${otherKey?.toLowerCase()}` : null
        const isAmber    = activeTab === 'request'
        return (
          <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem' }}>
            <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
            <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
            <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
              <strong style={{ color: '#1e293b' }}>{total}</strong>
              <span style={{ color: '#6b7280', fontWeight: 400 }}> {tabLabel}{total !== 1 ? 's' : ''}</span>
            </span>
            {(greenBadge || otherBadge) && <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>}
            {greenBadge && <span className="tab-count-badge tab-count-green">{greenBadge}</span>}
            {otherBadge && <span className={`tab-count-badge ${isAmber ? 'tab-count-amber' : 'tab-count-blue'}`}>{otherBadge}</span>}
          </div>
        )
      })()}

      {vendors.filter(v => v.tenantId === tenantId).length === 0 && (
        // A notice, not a gate: existing (and deleted) documents must stay reachable
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', padding: '0.7rem 0.9rem', margin: '0 0 0.75rem', background: '#fefce8', border: '1px solid #e2e8f0', borderRadius: 8 }}>
          <Truck size={18} style={{ color: '#ca8a04', flexShrink: 0 }}/>
          <div style={{ flex: 1, minWidth: 200, fontSize: '0.82rem', color: '#475569' }}><b style={{ color: '#1e293b' }}>No vendors set up</b> — add at least one vendor before creating new purchase documents.</div>
          {onGoToVendors && <button className="coa-btn-primary" onClick={onGoToVendors} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}><Plus size={14}/> Go to Vendors</button>}
        </div>
      )}
      {(<PurchaseTabPanel
        key={currentTab.key}
        tab={currentTab}
        vendors={vendors}
        branches={branches}
        products={products}
        tenantId={tenantId}
        canWrite={canWrite}
        canBulkDelete={canBulkDelete}
        gstEnabled={gstEnabled}
        onError={onError}
        onSuccess={onSuccess}
        onConvertToQuotation={currentTab.key === 'request'
          ? pr => { setQuotationPrefill(pr); onTabChange('quotation') }
          : undefined}
        onConvertToOrder={currentTab.key === 'quotation'
          ? pq => { setOrderPrefill(pq); onTabChange('order') }
          : undefined}
        onConvertToGrn={currentTab.key === 'order'
          ? po => { setGrnPrefill(po); onTabChange('grn') }
          : undefined}
        onConvertToInvoice={currentTab.key === 'grn'
          ? grn => { setInvoicePrefill(grn); onTabChange('invoice') }
          : undefined}
        onConvertToDebitNote={currentTab.key === 'invoice'
          ? inv => { setDebitNotePrefill(inv); onTabChange('debit-note') }
          : undefined}
        prefill={
          currentTab.key === 'quotation'   ? quotationPrefill :
          currentTab.key === 'order'       ? orderPrefill :
          currentTab.key === 'grn'         ? grnPrefill :
          currentTab.key === 'invoice'     ? invoicePrefill :
          currentTab.key === 'debit-note'  ? debitNotePrefill : null
        }
        onPrefillConsumed={() => { setQuotationPrefill(null); setOrderPrefill(null); setGrnPrefill(null); setInvoicePrefill(null); setDebitNotePrefill(null) }}
        onCountsChange={setTabCounts}
      />
      )}
    </div>
  )
}
