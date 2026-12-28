import { useState, useMemo, useEffect } from 'react'
import {
  Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight,
  X, FileMinus, Maximize2, Minimize2, ArrowLeft, Printer, Clock, CalendarDays, RotateCcw, Truck } from 'lucide-react'
import { statusOptions, formStatusOptions, isLocked, canDelete, lockedReason, isPastDue } from './salesFlow'
import type { InvoiceDefaults } from '../settings/InvoiceDefaultsTab'
import { SalesTable, SalesRow, DocCell, DateCell, ItemsCell, AmountCell, StatusCell, ActionsCell, RowAction, EmptyRow, TotalsRow, fmtMoney } from './SalesTable'
import { branchOf } from '../shared/BranchTag'
import type { Customer, Branch, Product } from '../../types'
import { api, decodeJwt, getToken } from '../../services/api'
import SearchCombo from '../shared/SearchCombo'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import SalesPdfViewer, { type PdfDocData } from '../shared/SalesPdfViewer'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { logActivity, buildDiff, buildSummary } from '../../services/activity-log'
import { SortTh, useTableSort, applySortFilter, pageNums, PAGE_SIZES, type PageSize } from '../shared/tableUtils'
import { useDiscountPolicy, capDiscount } from '../../services/discountPolicy'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import { fromSource, lockedTip, LOCKED_TAX_FIELDS, taxLocked, lockedGst, type SourcedLine } from './lineSource'
import BranchTag from '../shared/BranchTag'
import { InternalNotesField, InternalNotesView } from '../shared/InternalNotes'
import RecurringInvoices from './RecurringInvoices'
import SearchSelect from '../shared/SearchSelect'
import { useQuickCustomer } from '../shared/QuickCustomer'
import { docPartyName, snapOf } from '../../services/partySnapshot'
import { useDeletedParties, DeletedPartyMark } from '../shared/DeletedParty'
import { BulkDeleteDocs } from '../shared/BulkDeleteDocs'
import { useQuickProduct } from '../shared/QuickProduct'
import { usePaymentPrompt } from '../shared/RecordPayment'
import { qtyProps } from '../../services/units'
import { UnitSelect } from '../shared/UnitSelect'

type InvStatus = 'Draft' | 'Posted' | 'Paid' | 'Cancelled'
const INV_STATUSES: InvStatus[] = ['Draft', 'Posted', 'Paid', 'Cancelled']

export type InvItem = SourcedLine & {
  id: number
  productName: string
  qty: number
  unit: string
  unitPrice: number
  discountPct: number
  taxPct: number
  amount: number
  discountAmount: number
  taxAmount: number
  total: number
}

export type InvoiceDoc = {
  id: number
  docNo: string
  date: string
  partyId: number | null
  posOrderId?: number | null
  branchCode: string
  subtotal: number
  totalDiscount: number
  totalTax: number
  amount: number
  dueDate: string
  status: InvStatus
  notes: string
  internalNotes?: string
  dvId: number | null
  /** The delivery challan it was raised from */
  dvNo?: string | null
  /** What delivery challans have delivered against it (invoices of goods) */
  delivery?: InvoiceDelivery | null
  updatedBy: string
  tenantId: number
  billTo: string
  shipTo: string
  items: InvItem[]
  deletedAt?: string | null
  recurringFrequency?: string
  recurringEndDate?: string | null
  recurringMode?: 'draft' | 'email'
  recurringNextDate?: string | null
  recurringParentId?: number | null
  gstType?: 'cgst_sgst' | 'igst'
  taxMode?: 'exclusive' | 'inclusive' | 'exempt'
}

/**
 * Delivered against an invoice, per product: its goods leave stock with its delivery challans (the challan it was
 * raised from, challans made against it) — or with the invoice itself, if it was booked before challans moved stock
 */
export type InvoiceDelivery = {
  /** In transit: everything has gone out, some of it is still on the way */
  status: 'Delivered' | 'In transit' | 'Partly delivered' | 'Not delivered'
  /** delivered: sent against it (delivered or on the way); inTransit: of that, still on the way */
  lines: { productId: number; name: string; billed: number; delivered: number; inTransit?: number }[]
  challans: string[]
  /** Its goods left with the invoice itself (booked before 1.7.0) */
  self?: boolean
  /** Part of a sale with delivery challans (raised from one, or challans made against it) */
  linked: boolean
}
const qtyStr = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })
const DELIVERY_TAG = { Delivered: 'sl-tag sl-tag--success', 'In transit': 'sl-tag sl-tag--info', 'Partly delivered': 'sl-tag sl-tag--warning', 'Not delivered': 'sl-tag' } as const
/** "6 of 10 delivered", or "6 of 10 sent — 2 on the way" */
const lineSent = (l: InvoiceDelivery['lines'][number]) =>
  `${qtyStr(l.delivered)} of ${qtyStr(l.billed)} ${l.inTransit ? `sent — ${qtyStr(l.inTransit)} on the way` : 'delivered'}`
const deliveredBy = (dl: InvoiceDelivery) => [...dl.challans, ...(dl.self ? ['the invoice itself'] : [])]
const deliveryTip = (dl: InvoiceDelivery) => [
  ...dl.lines.map(l => `${l.name}: ${lineSent(l)}`),
  deliveredBy(dl).length ? `Delivered with ${deliveredBy(dl).join(', ')}` : 'Not delivered yet — the goods leave stock with a delivery challan',
].join('\n')

export type InvoiceSeed = {
  partyId: number
  fromRef: string
  dvId?: number
  /** Invoices that already bill part of that delivery — this one has what is left */
  billedOn?: string[]
  branchCode?: string
  items: InvItem[]
  taxMode?: 'exclusive' | 'inclusive' | 'exempt'
  gstType?: 'cgst_sgst' | 'igst'
  billTo?: string
  shipTo?: string
}

const EMPTY_ITEM_BASE = {
  productName: '' as string,
  qty: 1,
  unit: 'Nos',
  unitPrice: 0,
  discountPct: 0,
  taxPct: 18,
}

function calcItem(raw: typeof EMPTY_ITEM_BASE, taxMode: 'exclusive' | 'inclusive' | 'exempt' = 'exclusive'): { amount: number; discountAmount: number; taxAmount: number; total: number } {
  const amount         = raw.qty * raw.unitPrice
  const discountAmount = (amount * raw.discountPct) / 100
  const afterDiscount  = amount - discountAmount
  if (taxMode === 'exempt') {
    return { amount, discountAmount, taxAmount: 0, total: afterDiscount }
  }
  if (taxMode === 'inclusive') {
    const taxAmount = afterDiscount * raw.taxPct / (100 + raw.taxPct)
    return { amount, discountAmount, taxAmount, total: afterDiscount }
  }
  const taxAmount = afterDiscount * raw.taxPct / 100
  return { amount, discountAmount, taxAmount, total: afterDiscount + taxAmount }
}

const today = () => localToday()
const INR   = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })

function currentUserEmail(): string {
  const token = getToken()
  if (!token) return ''
  return decodeJwt<{ email?: string }>(token)?.email ?? ''
}

type FormDraft = {
  partyId: number
  date: string
  branchCode: string
  dueDate: string
  status: InvStatus
  notes: string
  internalNotes?: string
  billTo: string
  shipTo: string
  taxMode: 'exclusive' | 'inclusive' | 'exempt'
  gstType: 'cgst_sgst' | 'igst'
  recurringFrequency: 'none' | 'weekly' | 'monthly' | 'quarterly' | 'yearly'
  recurringEndDate: string
  /** What the next invoices do: saved as a draft to check, or posted and emailed to the customer */
  recurringMode: 'draft' | 'email'
  items: InvItem[]
  /** Raised from a delivery challan: its goods already left stock — only what is beyond it leaves with the invoice */
  dvId: number | null
  dvNo?: string
  billedOn?: string[]
}

const EMPTY_FORM: FormDraft = {
  partyId: 0, date: today(), branchCode: '',
  dueDate: '', status: 'Draft', notes: '', internalNotes: '',
  billTo: '', shipTo: '', taxMode: 'exclusive',
  gstType: 'cgst_sgst',
  recurringFrequency: 'none', recurringEndDate: '', recurringMode: 'draft',
  items: [], dvId: null,
}

type Props = {
  customers: Customer[]
  branches:  Branch[]
  products:  Product[]
  tenantId:  number
  canWrite:  boolean
  /** Admins: Delete all (the listed documents) */
  canBulkDelete?: boolean
  gstEnabled?: boolean
  onError:   (msg: string) => void
  onSuccess: (msg: string) => void
  onCreateCreditNote?: (inv: InvoiceDoc) => void
  /** Delivery challan for what is not delivered yet */
  onCreateDelivery?: (inv: InvoiceDoc) => void
  seed?: InvoiceSeed | null
  onSeedConsumed?: () => void
  onCountsChange?: (counts: Record<string, number>) => void
  highlightId?: number | null
}

export default function InvoiceTab({ customers, branches, products, tenantId, canWrite, canBulkDelete = false, gstEnabled = true, onError, onSuccess, onCreateCreditNote, onCreateDelivery, seed, onSeedConsumed, onCountsChange, highlightId: highlightIdProp }: Props) {
  // Customers deleted since — their documents keep the name, marked as deleted
  const goneCustomers = useDeletedParties('customer')
  // Business Control → Discounts: the Disc % field is hidden when discounts are off, and capped
  const discPolicy = useDiscountPolicy()
  const [docs, setDocs]                 = useState<InvoiceDoc[]>([])
  const [loading, setLoading]           = useState(false)
  const [saving, setSaving]             = useState(false)
  const [search, setSearch]             = useState('')
  const [statusFilter, setStatusFilter] = useState<InvStatus | 'All'>('All')
  const [customerFilter, setCustFilter] = useState<number | 'All'>('All')
  const [dateFrom, setDateFrom]         = useState('')
  const [dateTo, setDateTo]             = useState('')
  const [page, setPage]                 = useState(1)
  const [showForm, setShowForm]         = useState(false)
  const [fullPage, setFullPage]         = useState(false)
  const [editId, setEditId]             = useState<number | null>(null)
  const [form, setForm]                 = useState<FormDraft>(EMPTY_FORM)
  const [invDefaults, setInvDefaults]   = useState<InvoiceDefaults | null>(null)
  useEffect(() => {
    api.get<InvoiceDefaults>('/config/invoice-defaults').then(setInvDefaults).catch(() => {})
  }, [])
  const [showDetail, setShowDetail]     = useState<InvoiceDoc | null>(null)
  const [detailFullPage, setDetailFullPage] = useState(false)
  const [custQuery, setCustQuery]       = useState('')
  const fe = useFieldErrors(form)
  const [pdfDoc, setPdfDoc]             = useState<PdfDocData | null>(null)
  const [logDoc, setLogDoc]             = useState<InvoiceDoc | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<InvoiceDoc | null>(null)
  const [showDeleted, setShowDeleted]   = useState(false)
  const [highlightId, setHighlightId]   = useState<number | null>(highlightIdProp ?? null)
  const [idFilter,    setIdFilter]       = useState<number | null>(highlightIdProp ?? null)
  const [pageSize,    setPageSize]       = useState<PageSize>(25)
  const { sort, onSort } = useTableSort<'docNo' | 'date' | 'dueDate' | 'amount' | 'status' | 'customerName'>()

  // Effect 1: when highlightId prop arrives, filter to that invoice only + highlight it
  useEffect(() => {
    if (!highlightIdProp) return
    setIdFilter(highlightIdProp)
    setHighlightId(highlightIdProp)
    setSearch('')
    setStatusFilter('All')
    setCustFilter('All')
    setDateFrom('')
    setDateTo('')
    setPage(1)
  }, [highlightIdProp])

  // Effect 2: clear highlight after 3 s
  useEffect(() => {
    if (!highlightId) return
    const t = setTimeout(() => setHighlightId(null), 3000)
    return () => clearTimeout(t)
  }, [highlightId])

  const [showRecurring, setShowRecurring] = useState(false)
  const loadDocs = (deleted = false) => {
    setLoading(true)
    const url = deleted ? '/sales-flow/invoices?deleted=true' : '/sales-flow/invoices'
    api.get<InvoiceDoc[]>(url)
      .then(data => setDocs(data))
      .catch(e => onError(String((e as Error).message ?? e)))
      .finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadDocs(showDeleted) }, [showDeleted])

  // Reload when window regains focus (e.g. returning from POS popup)
  useEffect(() => {
    const onFocus = () => loadDocs(showDeleted)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDeleted])

  useEffect(() => { setPage(1) }, [search, statusFilter, customerFilter, dateFrom, dateTo, sort, pageSize])

  // Auto-open form pre-filled when seed arrives from Delivery or Proforma conversion
  useEffect(() => {
    if (!seed) return
    const cust = customers.find(c => c.id === seed.partyId)
    setCustQuery(cust?.name ?? '')
    setEditId(null)
    fe.reset()
    const addr = (cust as unknown as { address?: string })?.address ?? ''
    setForm({
      ...EMPTY_FORM,
      partyId:    seed.partyId,
      date:       today(),
      branchCode: seed.branchCode || defaultBranch(branches),
      notes:      `From ${seed.fromRef}`,
      taxMode:    seed.taxMode ?? 'exclusive',
      gstType:    seed.gstType ?? 'cgst_sgst',
      billTo:     seed.billTo || addr,
      shipTo:     seed.shipTo || addr,
      items:      seed.items,
      dvId:       seed.dvId ?? null,
      dvNo:       seed.dvId ? seed.fromRef : undefined,
      billedOn:   seed.billedOn,
    })
    setFullPage(false)
    setShowForm(true)
    onSeedConsumed?.()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed])

  const tenantCustomers = useMemo(() => customers.filter(c => c.tenantId === tenantId && c.status === 'Active'), [customers, tenantId])
  const tenantProducts  = useMemo(() => products.filter(p => p.tenantId === tenantId && p.status === 'Active'), [products, tenantId])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    const base = docs
      .filter(d => d.tenantId === tenantId)
      .filter(d => idFilter !== null ? d.id === idFilter : true)
      .filter(d => statusFilter === 'All' || d.status === statusFilter)
      .filter(d => customerFilter === 'All' || d.partyId === customerFilter)
      .filter(d => !dateFrom || d.date >= dateFrom)
      .filter(d => !dateTo   || d.date <= dateTo)
      .filter(d =>
        q === '' ||
        d.docNo.toLowerCase().includes(q) ||
        (d.notes ?? '').toLowerCase().includes(q) ||
        docPartyName('customer', d, customers, d.partyId, '').toLowerCase().includes(q)
      )
      .map(d => ({ ...d, customerName: docPartyName('customer', d, customers, d.partyId, '') }))
    return applySortFilter(base, sort as { col: string | null; dir: 'asc' | 'desc' }, (a, b) => b.id - a.id)
  }, [docs, search, statusFilter, customerFilter, dateFrom, dateTo, tenantId, customers, idFilter, sort])

  const totalPages   = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged        = filtered.slice((page - 1) * pageSize, page * pageSize)
  const customerName = (id: number | null | undefined) => id ? (customers.find(c => c.id === id)?.name ?? '—') : 'Walk-in Customer'

  const paidCount   = filtered.filter(d => d.status === 'Paid').length
  const postedCount = filtered.filter(d => d.status === 'Posted').length
  useEffect(() => {
    onCountsChange?.({ total: filtered.length, paid: paidCount, posted: postedCount })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered.length, paidCount, postedCount])

  // Effect 3: once filtered list is ready, jump to the page containing the highlighted row
  useEffect(() => {
    if (!highlightId || filtered.length === 0) return
    const idx = filtered.findIndex(d => d.id === highlightId)
    if (idx < 0) return
    setPage(Math.ceil((idx + 1) / pageSize))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightId, filtered])

  const openAdd = () => {
    setEditId(null); setCustQuery(''); fe.reset()
    // Settings → Invoice defaults: notes and GST type for a new invoice
    setForm({
      ...EMPTY_FORM, date: today(), branchCode: defaultBranch(branches),
      notes: invDefaults?.notes ?? '',
      // SEZ / export under LUT is an inter-state supply billed without tax
      gstType: invDefaults?.gstType === 'intra' || !invDefaults ? 'cgst_sgst' : 'igst',
      taxMode: invDefaults?.gstType === 'lut' ? 'exempt' : EMPTY_FORM.taxMode,
    })
    setFullPage(false); setShowForm(true)
  }

  const openEdit = (d: InvoiceDoc) => {
    setEditId(d.id)
    setCustQuery(docPartyName('customer', d, customers, d.partyId, ''))
    fe.reset()
    setForm({
      partyId:    d.partyId ?? 0,
      date:       d.date,
      branchCode: d.branchCode,
      dueDate:    d.dueDate ?? '',
      status:     d.status,
      notes:      d.notes ?? '',
      internalNotes: d.internalNotes ?? '',
      billTo:     d.billTo ?? '',
      shipTo:     d.shipTo ?? '',
      taxMode:    (d as InvoiceDoc & { taxMode?: 'exclusive' | 'inclusive' | 'exempt' }).taxMode ?? 'exclusive',
      gstType:    d.gstType ?? 'cgst_sgst',
      recurringFrequency: (d.recurringFrequency ?? 'none') as FormDraft['recurringFrequency'],
      recurringEndDate:   d.recurringEndDate ?? '',
      recurringMode:      d.recurringMode === 'email' ? 'email' : 'draft',
      items:      Array.isArray(d.items) ? d.items.map(i => ({ ...i })) : [],
      dvId:       d.dvId ?? null,
      dvNo:       d.dvNo ?? undefined,
    })
    setFullPage(false); setShowForm(true)
  }

  const handleCustomerChange = (id: number) => {
    const cust = customers.find(c => c.id === id)
    setCustQuery(cust?.name ?? '')
    const addr = (cust as unknown as { address?: string })?.address ?? ''
    setForm(p => ({
      ...p, partyId: id,
      billTo: p.billTo || addr,
      shipTo: p.shipTo || addr,
    }))
    fe.clear('partyId')
  }

  // GST switched off in Settings → calculate every line as tax-exempt (the server enforces the same)
  const effectiveTaxMode = (mode: FormDraft['taxMode']): FormDraft['taxMode'] => gstEnabled ? mode : 'exempt'

  const addItem = () => {
    const base = {
      ...EMPTY_ITEM_BASE, id: (form.items.at(-1)?.id ?? 0) + 1,
      unit: invDefaults?.defaultUnit || EMPTY_ITEM_BASE.unit,
      taxPct: invDefaults?.defaultTaxPct ?? EMPTY_ITEM_BASE.taxPct,
    }
    setForm(p => ({ ...p, items: [...p.items, { ...base, ...calcItem(base, effectiveTaxMode(p.taxMode)) }] }))
    fe.clear('items')
  }

  const updateItem = (idx: number, field: string, value: string | number) => {
    setForm(p => ({
      ...p,
      items: p.items.map((it, i) => {
        if (i !== idx) return it
        // Lines carried from an earlier stage keep their product, unit and tax %
        if (fromSource(it) && LOCKED_TAX_FIELDS.has(field)) return it
        const updated = { ...it, [field]: value }
        return { ...updated, ...calcItem(updated, effectiveTaxMode(p.taxMode)) }
      }),
    }))
  }

  const removeItem = (idx: number) => setForm(p => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))

  // Goods on the form (not only services): they leave stock with a delivery challan, not with the invoice
  const goodsOnForm = form.items.some(it => {
    const p = products.find(x => x.name.trim().toLowerCase() === it.productName.trim().toLowerCase())
    return !!p && p.type !== 'Service'
  })

  const formTotals = useMemo(() => {
    // Recalculate from qty / price so totals always match the tax treatment in force
    const lines = form.items.map(i => calcItem(i, gstEnabled ? form.taxMode : 'exempt'))
    const subtotal      = lines.reduce((s, i) => s + i.amount, 0)
    const totalDiscount = lines.reduce((s, i) => s + i.discountAmount, 0)
    const totalTax      = lines.reduce((s, i) => s + i.taxAmount, 0)
    const grandTotal    = lines.reduce((s, i) => s + i.total, 0)
    return { subtotal, totalDiscount, totalTax, grandTotal }
  }, [form.items, form.taxMode, gstEnabled])

  const payment = usePaymentPrompt()
  const handleSubmit = async () => {
    const filledItems = form.items.filter(i => i.productName.trim() !== '')
    if (!fe.validate({
      partyId: !form.partyId && 'Please select a customer.',
      date: !form.date && 'Invoice date is required.',
      dueDate: !!form.dueDate && !!form.date && form.dueDate < form.date && 'Due date cannot be before the invoice date.',
      items: filledItems.length === 0 && 'Add at least one line item.',
    })) return
    const payload = {
      partyId:       form.partyId,
      date:          form.date,
      branchCode:    form.branchCode,
      // Blank due date → the server applies the customer's payment terms
      dueDate:       form.dueDate || null,
      status:        form.status,
      notes:         form.notes,
      internalNotes: form.internalNotes ?? '',
      billTo:        form.billTo,
      shipTo:        form.shipTo,
      items:         filledItems,
      updatedBy:     currentUserEmail(),
      tenantId,
      subtotal:      formTotals.subtotal,
      totalDiscount: formTotals.totalDiscount,
      totalTax:      formTotals.totalTax,
      amount:        formTotals.grandTotal,
      taxMode:       effectiveTaxMode(form.taxMode),
      gstType:       form.gstType,
      recurringFrequency: form.recurringFrequency,
      recurringEndDate:   form.recurringFrequency !== 'none' ? (form.recurringEndDate || null) : null,
      recurringMode:      form.recurringMode,
      // Raised from a delivery challan — the server keeps the sale's goods out of stock once
      dvId:               form.dvId,
    }
    // Saved as Paid: which account the money came into, and when (Record payment)
    const wasPaid = editId !== null && docs.find(d => d.id === editId)?.status === 'Paid'
    if (form.status === 'Paid' && !wasPaid) {
      const p = await payment.ask({ endpoint: '/sales-flow/invoices', direction: 'in', docNo: editId !== null ? docs.find(d => d.id === editId)?.docNo ?? 'Invoice' : 'New invoice', amount: formTotals.grandTotal, docDate: form.date })
      if (!p) return
      Object.assign(payload, p)
    }
    setSaving(true)
    try {
      if (editId !== null) {
        const orig = docs.find(d => d.id === editId)
        const updated = await api.put<InvoiceDoc>(`/sales-flow/invoices/${editId}`, payload)
        setDocs(prev => prev.map(d => d.id === editId ? updated : d))
        onSuccess('Invoice updated')
        void logActivity({ tenantId, docType: 'invoice', docId: updated.id, docNo: updated.docNo, action: 'updated',
          notes: buildDiff([
            ['Customer', customerName(orig?.partyId ?? 0), customerName(form.partyId)],
            ['Date', orig?.date, form.date],
            ['Due', orig?.dueDate, form.dueDate || form.date],
            ['Status', orig?.status, form.status],
            ['Items', orig?.items?.length, filledItems.length],
            ['Total', orig?.amount !== undefined ? `₹${Number(orig.amount).toFixed(2)}` : undefined, `₹${formTotals.grandTotal.toFixed(2)}`],
          ]) || undefined,
        })
      } else {
        // Numbered on the server from the organisation's number series (Business Control → Number Series)
        const created   = await api.post<InvoiceDoc>('/sales-flow/invoices', payload)
        setDocs(prev => [...prev, created])
        onSuccess(`${created.docNo} created`)
        void logActivity({ tenantId, docType: 'invoice', docId: created.id, docNo: created.docNo, action: 'created',
          notes: buildSummary([
            ['Customer', customerName(form.partyId)],
            ['Items', filledItems.length],
            ['Total', `₹${formTotals.grandTotal.toFixed(2)}`],
          ]) || undefined,
        })
      }
      setShowForm(false); setFullPage(false); setForm(EMPTY_FORM); setEditId(null)
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally { setSaving(false) }
  }

  const handleDelete = async (d: InvoiceDoc) => {
    try {
      await api.delete(`/sales-flow/invoices/${d.id}`)
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} deleted`)
      void logActivity({ tenantId, docType: 'invoice', docId: d.id, docNo: d.docNo, action: 'deleted' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  /** Restore a deleted document (Show Deleted): it is back in the list; the server and this log record the restore */
  const handleRestore = async (d: { id: number; docNo: string }) => {
    try {
      await api.patch(`/sales-flow/invoices/${d.id}/restore`, {})
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} restored`)
      void logActivity({ tenantId, docType: 'invoice', docId: d.id, docNo: d.docNo, action: 'restored' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }


  const handleStatusChange = async (d: InvoiceDoc, status: InvStatus) => {
    // Marked Paid: which account the money came into, and when
    const p = status === 'Paid' && d.status !== 'Paid'
      ? await payment.ask({ endpoint: '/sales-flow/invoices', direction: 'in', docNo: d.docNo, amount: Number(d.amount) || 0, docDate: d.date })
      : {}
    if (!p) return
    try {
      const updated = await api.put<InvoiceDoc>(`/sales-flow/invoices/${d.id}`, { ...d, status, ...p, updatedBy: currentUserEmail() })
      setDocs(prev => prev.map(x => x.id === d.id ? updated : x))
      onSuccess(`${d.docNo} → ${status}`)
      void logActivity({ tenantId, docType: 'invoice', docId: d.id, docNo: d.docNo, action: 'status_changed', notes: `${d.status} → ${status}` })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  const badgeClass = (s: InvStatus) =>
    s === 'Paid' ? 'badge badge-ok' : s === 'Posted' ? 'badge badge-info' : s === 'Cancelled' ? 'badge badge-off' : 'badge'

  const buildPdf = (d: InvoiceDoc): PdfDocData => ({
    type: 'invoice',
    docNo: d.docNo, date: d.date, status: d.status,
    customerName: docPartyName('customer', d, customers, d.partyId, 'Walk-in Customer'),
    partySnapshot: snapOf(d),
    branchCode: d.branchCode,
    dueDate: d.dueDate, billTo: d.billTo, shipTo: d.shipTo,
    subtotal: Number(d.subtotal) || 0,
    totalDiscount: Number(d.totalDiscount) || 0,
    totalTax: Number(d.totalTax) || 0,
    grandTotal: Number(d.amount) || 0,
    gstType: d.gstType ?? 'cgst_sgst',
    notes: d.notes, updatedBy: d.updatedBy,
    items: (Array.isArray(d.items) ? d.items : []).map((it, i) => ({
      no: i + 1, name: it.productName, qty: it.qty, unit: it.unit,
      unitPrice: it.unitPrice, discountPct: it.discountPct, taxPct: it.taxPct,
      amount: it.amount, discountAmount: it.discountAmount, taxAmount: it.taxAmount, total: it.total,
    })),
  })

  // "+ Add customer" in the customer search: a short form, then the new customer is selected here
  const quickCust = useQuickCustomer(tenantCustomers, id => handleCustomerChange(id), tenantId)
  const quickProduct = useQuickProduct(tenantId, 'a sales invoice')

  return (
    <div>
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search invoice no. or customer…" value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); setIdFilter(null) }}/>
        </div>
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
          <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom} onChange={e => { setDateFrom(clampFrom(e.target.value, dateTo)); setPage(1); setIdFilter(null) }} title="From date"/>
          <span className="coa-date-range-sep">–</span>
          <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo} onChange={e => { setDateTo(clampTo(e.target.value, dateFrom)); setPage(1); setIdFilter(null) }} title="To date"/>
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo(''); setPage(1) }} title="Clear date range">
              <X size={11}/>
            </button>
          )}
        </div>
        <select className="coa-filter-select" value={statusFilter} onChange={e => { setStatusFilter(e.target.value as InvStatus | 'All'); setPage(1); setIdFilter(null) }}>
          <option value="All">All Statuses</option>
          {INV_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <SearchSelect className="coa-filter-select" style={{ minWidth: 200 }} emptyLabel="All Customers" value={customerFilter === 'All' ? '' : customerFilter} onChange={v => { setCustFilter(v === '' ? 'All' : Number(v)); setPage(1); setIdFilter(null) }} options={tenantCustomers.map(c => ({ value: c.id, label: c.name, hint: c.code }))}/>
        <button
          className="coa-btn-outline"
          style={{ flexShrink: 0, color: showDeleted ? '#dc2626' : '#64748b', borderColor: showDeleted ? '#fca5a5' : '#e2e8f0', background: showDeleted ? '#fef2f2' : undefined }}
          onClick={() => { setShowDeleted(v => !v); setPage(1) }}
          title={showDeleted ? 'Showing deleted records' : 'Show deleted records'}
        >
          <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
        </button>
        {canBulkDelete && canWrite && !showDeleted && (
          <BulkDeleteDocs path="sales-flow/invoices" ids={filtered.map(d => d.id)} noun="invoice" plural="invoices" filtered={filtered.length !== docs.length}
            onDone={() => loadDocs(false)} onSuccess={onSuccess} onError={onError}/>
        )}
        <button className="coa-btn-outline" style={{ flexShrink: 0 }} onClick={() => setShowRecurring(true)} title="Invoices that repeat: next dates, pause, stop">↻ Recurring</button>
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> New Invoice</button>}
      </div>
      {showRecurring && <RecurringInvoices canWrite={canWrite} onClose={() => setShowRecurring(false)} onChanged={() => loadDocs(showDeleted)} onSuccess={onSuccess} onError={onError}/>}

      {/* Active ID filter banner */}
      {idFilter !== null && (() => {
        const inv = docs.find(d => d.id === idFilter)
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, marginBottom: '0.4rem', fontSize: '0.81rem', color: '#1d4ed8' }}>
            <span style={{ flex: 1 }}>Showing invoice <strong>{inv?.docNo ?? `#${idFilter}`}</strong> — navigated from Customers</span>
            <button
              onClick={() => { setIdFilter(null); setHighlightId(null) }}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#1d4ed8', display: 'flex', alignItems: 'center', padding: '0 2px' }}
              title="Clear filter"
            ><X size={13}/> Show all</button>
          </div>
        )
      })()}

      <SalesTable>
        <thead>
          <tr>
            <SortTh col="docNo"        label="Invoice · Customer"  sort={sort} onSort={onSort} className="sl-c-doc"/>
            <SortTh col="date"         label="Date"     sort={sort} onSort={onSort} className="sl-c-date"/>
            <SortTh col="dueDate"      label="Due date" sort={sort} onSort={onSort} className="sl-c-date"/>
            <th className="sl-c-items">Items</th>
            <SortTh col="amount" label="Grand Total" sort={sort} onSort={onSort} className="sl-c-amount" align="right"/>
            <SortTh col="status" label="Status" sort={sort} onSort={onSort} className="sl-c-status" align="center"/>
            {canWrite && <th className="sl-c-actions">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 && (
            <EmptyRow colSpan={canWrite ? 7 : 6} loading={loading}>No invoices found. Click "New Invoice" to create one.</EmptyRow>
          )}
          {paged.map(d => {
            const isDeleted = !!d.deletedAt
            const pastDue = isPastDue(d.status, d.dueDate)
            return (
              <SalesRow key={d.id} deleted={isDeleted} highlighted={d.id === highlightId} onOpen={() => setShowDetail(d)}>
                <DocCell party={d.partyId ? docPartyName('customer', d, customers, d.partyId, 'Walk-in Customer') : 'Walk-in customer'} partyDeleted={goneCustomers.has(Number(d.partyId)) && 'customer'}
                  no={d.docNo}
                  branch={branchOf(d)}
                  deleted={isDeleted}
                  tags={<>
                    {d.posOrderId && <span className="sl-tag sl-tag--warning">POS</span>}
                    {d.dvId && <span className="sl-tag" title="Raised from this delivery challan">From {d.dvNo ?? 'delivery'}</span>}
                    {d.delivery && <span className={DELIVERY_TAG[d.delivery.status]} title={deliveryTip(d.delivery)}>{d.delivery.status}</span>}
                    {d.recurringFrequency && d.recurringFrequency !== 'none' && <span className="sl-tag sl-tag--info">↻ {d.recurringFrequency}</span>}
                    {d.recurringParentId && <span className="sl-tag sl-tag--info" title="Made automatically from a recurring invoice">↻ auto</span>}
                  </>}
                />
                <DateCell date={d.date}/>
                <DateCell
                  date={d.dueDate}
                  tone={pastDue ? 'danger' : d.status === 'Paid' || d.status === 'Cancelled' ? 'muted' : undefined}
                  note={pastDue ? 'Past due' : undefined}
                />
                <ItemsCell count={Array.isArray(d.items) ? d.items.length : 0}/>
                <AmountCell
                  value={d.amount}
                  sub={Number(d.totalTax) > 0 ? `incl. ${d.gstType === 'igst' ? 'IGST' : 'GST'} ${fmtMoney(d.totalTax)}` : undefined}
                />
                <StatusCell status={d.status} options={statusOptions('invoice', d.status)} onChange={s => handleStatusChange(d, s)} editable={canWrite && !isDeleted}/>
                {canWrite && (
                  <ActionsCell>
                    {isDeleted ? (
                      <>
                        <RowAction icon={<RotateCcw size={13}/>} label="Restore" tone="accent" onClick={() => void handleRestore(d)}/>
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(d)}/>
                      </>
                    ) : (
                      <>
                        {d.status !== 'Cancelled' && d.status !== 'Draft' && onCreateCreditNote && <RowAction icon={<FileMinus size={13}/>} label="Create credit note" tone="accent" onClick={() => onCreateCreditNote(d)}/>}
                        {onCreateDelivery && d.delivery && d.delivery.status !== 'Delivered' && <RowAction icon={<Truck size={13}/>} label="Create delivery challan" tone="accent" onClick={() => onCreateDelivery(d)}/>}
                        {!isLocked('invoice', d.status) && <RowAction icon={<Pencil size={13}/>} label="Edit" tone="primary" onClick={() => openEdit(d)}/>}
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(d)}/>
                        {canDelete('invoice', d.status) && <RowAction icon={<Trash2 size={13}/>} label="Delete" tone="danger" onClick={() => setConfirmDelete(d)}/>}
                      </>
                    )}
                  </ActionsCell>
                )}
              </SalesRow>
            )
          })}
        </tbody>
        {filtered.length > 0 && (
          <TotalsRow
            label={`${filtered.length} invoice${filtered.length !== 1 ? 's' : ''}`}
            before={4}
            amount={filtered.filter(d => d.status !== 'Cancelled').reduce((s, d) => s + (Number(d.amount) || 0), 0)}
            after={canWrite ? 2 : 1}
          />
        )}
      </SalesTable>

      <div className="coa-pagination">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="coa-pg-size-label">Rows:</span>
          <select className="coa-pg-size" value={pageSize} onChange={e => { setPageSize(Number(e.target.value) as PageSize); setPage(1) }}>
            {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <span className="coa-pagination-info">
          Page {page} of {totalPages} · {filtered.length} invoice{filtered.length !== 1 ? 's' : ''}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={'e' + i} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={'coa-pg-btn' + (n === page ? ' active' : '')} onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {showDetail && (() => {
        const closeDetail = () => { setShowDetail(null); setDetailFullPage(false) }
        const d = showDetail

        const detailBody = (
          <div className="coa-modal-body">
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569', alignItems: 'center' }}>
              <span className={badgeClass(d.status)}>{d.status}</span>
              <span><strong>Date:</strong> {new Date(d.date).toLocaleDateString('en-IN')}</span>
              {d.dueDate && <span><strong>Due:</strong> {new Date(d.dueDate).toLocaleDateString('en-IN')}</span>}
              {d.branchCode && <span className="branch-meta"><strong>Branch:</strong> <BranchTag code={d.branchCode} always/></span>}
              {d.updatedBy && <span style={{ color: '#94a3b8' }}>by {d.updatedBy.replace(/@.*/, '')}</span>}
            </div>
            {(d.billTo || d.shipTo) && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem', marginBottom: '0.75rem' }}>
                {d.billTo && (
                  <div style={{ background: '#f8fafc', borderRadius: 6, padding: '0.5rem 0.75rem', fontSize: '0.78rem', borderLeft: '3px solid #e2e8f0' }}>
                    <strong style={{ display: 'block', color: '#475569', marginBottom: '0.2rem' }}>Bill To</strong>
                    <span style={{ color: '#1e293b', whiteSpace: 'pre-line' }}>{d.billTo}</span>
                  </div>
                )}
                {d.shipTo && (
                  <div style={{ background: '#f8fafc', borderRadius: 6, padding: '0.5rem 0.75rem', fontSize: '0.78rem', borderLeft: '3px solid #e2e8f0' }}>
                    <strong style={{ display: 'block', color: '#475569', marginBottom: '0.2rem' }}>Ship To</strong>
                    <span style={{ color: '#1e293b', whiteSpace: 'pre-line' }}>{d.shipTo}</span>
                  </div>
                )}
              </div>
            )}
            {d.delivery && (
              <div className="sl-delivery">
                <div className="sl-delivery-head">
                  <strong>Delivery</strong>
                  <span className={DELIVERY_TAG[d.delivery.status]}>{d.delivery.status}</span>
                  {deliveredBy(d.delivery).length > 0
                    ? <span>with {deliveredBy(d.delivery).join(', ')}</span>
                    : <span>the goods leave stock with a delivery challan</span>}
                </div>
                {d.delivery.lines.map(l => (
                  <div key={l.productId} className="sl-delivery-line">
                    <span>{l.name}</span>
                    <span>{lineSent(l)}</span>
                  </div>
                ))}
              </div>
            )}
            {Array.isArray(d.items) && d.items.length > 0 && (
              <div className="coa-table-wrap" style={{ marginBottom: '0.75rem' }}>
                <table className="coa-table">
                  <thead>
                    <tr>
                      <th>Product</th><th>Qty</th><th>Unit</th>
                      <th style={{ textAlign: 'right' }}>Price</th>
                      <th style={{ textAlign: 'right' }}>Disc%</th>
                      <th style={{ textAlign: 'right' }}>Tax%</th>
                      <th style={{ textAlign: 'right' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((i, idx) => (
                      <tr key={i.id ?? idx}>
                        <td>{i.productName}</td>
                        <td>{i.qty}</td><td>{i.unit}</td>
                        <td style={{ textAlign: 'right' }}>{INR(i.unitPrice)}</td>
                        <td style={{ textAlign: 'right' }}>{i.discountPct}%</td>
                        <td style={{ textAlign: 'right' }}>{i.taxPct}%</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{INR(i.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.25rem', fontSize: '0.82rem', color: '#475569' }}>
              <span>Subtotal: {INR(d.subtotal ?? d.amount)}</span>
              {(d.totalDiscount ?? 0) > 0 && <span style={{ color: '#dc2626' }}>Discount: − {INR(d.totalDiscount ?? 0)}</span>}
              {gstEnabled && (d.totalTax ?? 0) > 0 && d.gstType === 'igst' && <span style={{ color: '#0891b2' }}>IGST: + {INR(d.totalTax ?? 0)}</span>}
              {gstEnabled && (d.totalTax ?? 0) > 0 && d.gstType !== 'igst' && <><span style={{ color: '#0891b2' }}>CGST: + {INR((d.totalTax ?? 0) / 2)}</span><span style={{ color: '#0891b2' }}>SGST: + {INR((d.totalTax ?? 0) / 2)}</span></>}
              <strong style={{ fontSize: '0.9rem', color: '#0f172a', borderTop: '1px solid #e2e8f0', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
                Grand Total: {INR(d.amount)}
              </strong>
            </div>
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
            {canWrite && onCreateCreditNote && d.status !== 'Cancelled' && (
              <button className="coa-btn-outline" style={{ color: '#7c3aed', borderColor: '#7c3aed' }}
                onClick={() => { onCreateCreditNote(d); closeDetail() }}>
                <FileMinus size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Create Credit Note
              </button>
            )}
            {canWrite && onCreateDelivery && !d.deletedAt && d.delivery && d.delivery.status !== 'Delivered' && (
              <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }}
                onClick={() => { onCreateDelivery(d); closeDetail() }}>
                <Truck size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Create Delivery Challan
              </button>
            )}
            {canWrite && !d.deletedAt && canDelete('invoice', d.status) && <button className="coa-btn-danger" onClick={() => { setConfirmDelete(d); closeDetail() }}><Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Delete</button>}
            {canWrite && !isLocked('invoice', d.status) && <button className="coa-btn-primary" onClick={() => { openEdit(d); closeDetail() }}>Edit</button>}
            {canWrite && isLocked('invoice', d.status) && <span className="sl-locked-note" title={lockedReason('invoice', d.status)}>Locked · {d.status}</span>}
          </div>
        )

        if (detailFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeDetail}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{d.docNo} — {docPartyName('customer', d, customers, d.partyId, 'Walk-in Customer')}{goneCustomers.has(Number(d.partyId)) && <DeletedPartyMark kind="customer"/>}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setDetailFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{detailBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{detailFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(700px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{d.docNo} — {docPartyName('customer', d, customers, d.partyId, 'Walk-in Customer')}{goneCustomers.has(Number(d.partyId)) && <DeletedPartyMark kind="customer"/>}</h4>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title="Expand" onClick={() => setDetailFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeDetail}><X size={15}/></button>
                </div>
              </div>
              {detailBody}
              {detailFooter}
            </div>
          </div>
        )
      })()}

      {showForm && (() => {
        const closeForm = () => { setShowForm(false); setFullPage(false) }

        const formBody = (
          <div className="coa-modal-body">
            {form.dvId ? (
              <div className="sl-link-note">
                <Truck size={14}/>
                <span>
                  Raised from delivery challan <strong>{form.dvNo ?? `#${form.dvId}`}</strong> — the challan took the goods out of stock;
                  an invoice bills them and doesn't move stock.
                  {form.billedOn?.length ? <> Part of it is already billed on {form.billedOn.join(', ')} — this invoice has what is left.</> : null}
                </span>
              </div>
            ) : goodsOnForm && (
              <div className="sl-link-note">
                <Truck size={14}/>
                <span>An invoice bills the goods — they leave stock with their delivery challan (<strong>Create delivery challan</strong> on the saved invoice).</span>
              </div>
            )}
            <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span>Customer <span className="req">*</span></span>
                <SearchCombo
                  options={tenantCustomers.map(c => ({ id: c.id, primary: c.name, secondary: c.code }))}
                  value={custQuery}
                  onChange={v => { setCustQuery(v); if (fe.errors.partyId) fe.clear('partyId') }}
                  onSelect={opt => handleCustomerChange(opt.id as number)}
                  selectedId={form.partyId || null}
                  strict onClear={() => setForm(p => ({ ...p, partyId: 0 }))}
                  onCreate={quickCust.onCreate} createLabel={t => `Add customer “${t}”`}
                  placeholder="Type to search customer…"
                  hasError={!!fe.errors.partyId}
                />
                <FieldError msg={fe.errors.partyId}/>
              </label>
              {multiBranch() && (<label>
                Branch
                <select disabled={!canPickBranch()} value={form.branchCode} onChange={e => setForm(p => ({ ...p, branchCode: e.target.value }))}>
                  <option value="">— Select Branch —</option>
                  {branches.filter(b => b.tenantId === tenantId).map(b => <option key={b.code} value={b.code}>{b.code} – {b.name}</option>)}
                </select>
              </label>)}
              <label>
                Invoice Date <span className="req">*</span>
                <input className={fe.cls('date')} type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
              <FieldError msg={fe.errors.date}/></label>
              <label>
                Due Date
                <input className={fe.cls('dueDate')} type="date" value={form.dueDate} onChange={e => setForm(p => ({ ...p, dueDate: e.target.value }))}/>
              <FieldError msg={fe.errors.dueDate}/></label>
              <label>
                Status
                <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as InvStatus }))}>
                  {formStatusOptions('invoice', editId !== null ? docs.find(x => x.id === editId)?.status : undefined).map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label>
                Tax Treatment
                <select value={gstEnabled ? form.taxMode : 'exempt'} disabled={!gstEnabled || taxLocked(form.items)} title={taxLocked(form.items) ? 'Carried from the source document — can\'t be changed' : undefined} onChange={e => {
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
                {gstEnabled && taxLocked(form.items) && <span className="sl-locked-hint">Tax carried from the source document</span>}
              </label>
              {gstEnabled && form.taxMode !== 'exempt' && (
                <label>
                  GST Type
                  <select value={form.gstType} disabled={!!lockedGst(form.items)} title={lockedGst(form.items) ? 'Carried from the source document — can\'t be changed' : undefined} onChange={e => setForm(p => ({ ...p, gstType: e.target.value as FormDraft['gstType'] }))}>
                    <option value="cgst_sgst">CGST + SGST (Intra-state)</option>
                    <option value="igst">IGST (Inter-state)</option>
                  </select>
                </label>
              )}
              <label>
                Recurring
                <select value={form.recurringFrequency} onChange={e => setForm(p => ({ ...p, recurringFrequency: e.target.value as FormDraft['recurringFrequency'] }))}>
                  <option value="none">One-time (not recurring)</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </label>
              {form.recurringFrequency !== 'none' && (<>
                <label>
                  Recurring End Date
                  <input type="date" value={form.recurringEndDate} onChange={e => setForm(p => ({ ...p, recurringEndDate: e.target.value }))} placeholder="Leave blank for indefinite"/>
                </label>
                <label>
                  Next invoices
                  <select value={form.recurringMode} aria-label="Next invoices" onChange={e => setForm(p => ({ ...p, recurringMode: e.target.value as FormDraft['recurringMode'] }))}>
                    <option value="draft">Save as draft for me to check</option>
                    <option value="email">Post and email to the customer</option>
                  </select>
                  <small className="inv-def-hint">Made automatically on each due date once this invoice is posted — see ↻ Recurring.</small>
                </label>
              </>)}
            </div>
            <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 1fr', marginTop: '0.5rem' }}>
              <label>
                Bill To
                <textarea maxLength={2000} rows={2} placeholder="Billing address…" value={form.billTo} onChange={e => setForm(p => ({ ...p, billTo: e.target.value }))}/>
              </label>
              <label>
                Ship To
                <textarea maxLength={2000} rows={2} placeholder="Shipping / delivery address…" value={form.shipTo} onChange={e => setForm(p => ({ ...p, shipTo: e.target.value }))}/>
              </label>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.75rem 0 0.3rem' }}>
              <strong style={{ fontSize: '0.82rem', color: '#0f172a' }}>Line Items <span className='req'>*</span></strong>
              <button className="coa-btn-outline" onClick={addItem}><Plus size={12}/> Add Item</button>
            </div>
            {form.items.length === 0 && (
              <p style={{ fontSize: '0.8rem', color: fe.errors.items ? '#ef4444' : '#94a3b8', textAlign: 'center', padding: '0.75rem', border: fe.errors.items ? '1px solid #fca5a5' : '1px dashed #e2e8f0', borderRadius: 6 }}>
                No items yet. Click "Add Item" to add products.
              </p>
            )}
            <FieldError msg={fe.errors.items}/>
            {form.items.length > 0 && (
              <>
              <div style={{ overflowX: 'auto' }}>
              <div className="po-item-row" style={{ fontWeight: 600, fontSize: '0.74rem', color: '#64748b', background: '#f8fafc', border: 'none', borderRadius: '4px 4px 0 0', padding: '0.3rem 0.4rem', marginBottom: '0.2rem', alignItems: 'center', flexWrap: 'nowrap', minWidth: 620 }}>
                <span style={{ flex: '2 1 160px', minWidth: 140 }}>Product</span>
                <span style={{ flex: '0 0 58px' }}>Qty</span>
                <span style={{ flex: '0 0 58px' }}>Unit</span>
                <span style={{ flex: '1 0 80px', minWidth: 80 }}>Unit Price</span>
                {discPolicy.salesEnabled && <span style={{ flex: '0 0 55px' }} title={`Up to ${discPolicy.salesMaxPct}%`}>Disc%</span>}
                <span style={{ flex: '0 0 55px' }}>Tax%</span>
                <span style={{ flex: '0 0 70px', textAlign: 'right' }}>Total</span>
                <span style={{ width: '24px' }}/>
              </div>
            {form.items.map((it, idx) => (
              <div key={it.id} className="po-item-row" style={{ flexWrap: 'nowrap', minWidth: 620 }}>
                {fromSource(it) ? (
                  <input className="po-item-input wide is-locked" style={{ flex: '2 1 160px', minWidth: 0 }} value={it.productName} readOnly aria-readonly title={lockedTip(it)}/>
                ) : (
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
                      updateItem(idx, 'unitPrice',   match.sellingPrice)
                      updateItem(idx, 'taxPct',      match.taxPct)
                      fe.clear('items')
                    }}
                    placeholder="Product name"
                    inputClassName="po-item-input wide"
                    wrapperStyle={{ flex: '2 1 160px', minWidth: 0 }}
                   onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/>
                )}
                <input className="po-item-input" style={{ flex: '0 0 58px' }} type="number" {...qtyProps(it.unit, true)} placeholder="Qty"   value={it.qty}         onChange={e => updateItem(idx, 'qty',         Number(e.target.value))}/>
                <UnitSelect disabled={fromSource(it)} title={fromSource(it) ? lockedTip(it) : undefined} className={`po-item-input${fromSource(it) ? ' is-locked' : ''}`} style={{ flex: '0 0 74px' }} value={it.unit} onChange={v => updateItem(idx, 'unit', v)}/>
                <input className="po-item-input" style={{ flex: '1 0 80px' }} type="number" min={0}       step={0.01} placeholder="Price" value={it.unitPrice}   onChange={e => updateItem(idx, 'unitPrice',   Number(e.target.value))}/>
                {discPolicy.salesEnabled && <input className="po-item-input" style={{ flex: '0 0 55px' }} type="number" min={0} max={discPolicy.salesMaxPct} placeholder="0" title={`Up to ${discPolicy.salesMaxPct}%`} value={it.discountPct} onChange={e => updateItem(idx, 'discountPct', capDiscount(Number(e.target.value), discPolicy.salesMaxPct))}/>}
                <input readOnly={fromSource(it)} title={fromSource(it) ? lockedTip(it) : undefined} className={`po-item-input${fromSource(it) ? ' is-locked' : ''}`} style={{ flex: '0 0 55px' }} type="number" min={0} max={100} placeholder="0"          value={it.taxPct}      onChange={e => updateItem(idx, 'taxPct',      Number(e.target.value))}/>
                <span className="po-item-total" style={{ flex: '0 0 70px' }}>{INR(it.total)}</span>
                <button className="coa-btn-edit" style={{ color: '#dc2626', flexShrink: 0 }} onClick={() => removeItem(idx)}><X size={12}/></button>
              </div>
            ))}
              </div>
              <div style={{ textAlign: 'right', fontSize: '0.83rem', color: '#475569', marginTop: '0.5rem', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.2rem' }}>
                <span>Subtotal: {INR(formTotals.subtotal)}</span>
                <span style={{ color: '#dc2626' }}>Discount: − {INR(formTotals.totalDiscount)}</span>
                {form.gstType === 'igst'
                  ? <span style={{ color: '#0891b2' }}>IGST: + {INR(formTotals.totalTax)}</span>
                  : <><span style={{ color: '#0891b2' }}>CGST: + {INR(formTotals.totalTax / 2)}</span><span style={{ color: '#0891b2' }}>SGST: + {INR(formTotals.totalTax / 2)}</span></>
                }
                <strong style={{ fontSize: '0.9rem', color: '#1e293b', borderTop: '1px solid #e2e8f0', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
                  Grand Total: {INR(formTotals.grandTotal)}
                </strong>
              </div>
              </>
            )}
            <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr', marginTop: '0.75rem' }}>
              <label>
                Notes
                <textarea maxLength={2000} rows={2} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}/>
              </label>
              <InternalNotesField party="customer" value={form.internalNotes ?? ''} onChange={v => setForm(p => ({ ...p, internalNotes: v }))}/>
            </div>
          </div>
        )

        const formFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeForm} disabled={saving}>Cancel</button>
            <button className="coa-btn-primary" onClick={handleSubmit} disabled={saving}>
              {saving ? 'Saving…' : editId ? 'Save Changes' : 'Create Invoice'}
            </button>
          </div>
        )

        if (fullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{editId ? 'Edit Invoice' : 'New Sales Invoice'}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{formBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{formFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(900px,97vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{editId ? 'Edit Invoice' : 'New Sales Invoice'}</h4>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title={fullPage ? 'Minimize' : 'Expand'} onClick={() => setFullPage(p => !p)}>
                    {fullPage ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}
                  </button>
                  <button className="coa-modal-close" onClick={closeForm}><X size={15}/></button>
                </div>
              </div>
              {formBody}
              {formFooter}
            </div>
          </div>
        )
      })()}

      {pdfDoc && <SalesPdfViewer doc={pdfDoc} onClose={() => setPdfDoc(null)} />}
      {payment.dialog}
      {logDoc && <ActivityLogViewer docType="invoice" docId={logDoc.id} docNo={logDoc.docNo} onClose={() => setLogDoc(null)} />}

      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete Invoice</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{confirmDelete.docNo}</strong>? This action cannot be undone.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => { void handleDelete(confirmDelete); setConfirmDelete(null) }}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {quickCust.dialog}
      {quickProduct.dialog}
    </div>
  )
}


