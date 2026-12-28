import { useState, useMemo, useEffect, useRef } from 'react'
import {
  Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, ChevronDown,
  X, Maximize2, Minimize2, ArrowLeft, Printer, Clock, CalendarDays, RotateCcw } from 'lucide-react'
import { statusOptions, formStatusOptions, isLocked, canDelete, lockedReason } from './salesFlow'
import { SalesTable, SalesRow, DocCell, DateCell, TextCell, ItemsCell, AmountCell, StatusCell, ActionsCell, RowAction, EmptyRow, TotalsRow } from './SalesTable'
import { branchOf } from '../shared/BranchTag'
import { SortTh, useTableSort, applySortFilter, pageNums, PAGE_SIZES, type PageSize, type SortState } from '../shared/tableUtils'
import type { Customer, Branch, Product } from '../../types'
import { api, decodeJwt, getToken } from '../../services/api'
import SearchCombo from '../shared/SearchCombo'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import SalesPdfViewer, { type PdfDocData } from '../shared/SalesPdfViewer'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { logActivity, buildDiff, buildSummary } from '../../services/activity-log'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import { fromSource, lockedTip, LOCKED_TAX_FIELDS, lockedGst, type SourcedLine } from './lineSource'
import BranchTag from '../shared/BranchTag'
import { InternalNotesField, InternalNotesView } from '../shared/InternalNotes'
import SearchSelect from '../shared/SearchSelect'
import { useQuickCustomer } from '../shared/QuickCustomer'
import { docPartyName, snapOf } from '../../services/partySnapshot'
import { useDeletedParties, DeletedPartyMark } from '../shared/DeletedParty'
import { BulkDeleteDocs } from '../shared/BulkDeleteDocs'
import { useQuickProduct } from '../shared/QuickProduct'
import { usePaymentPrompt } from '../shared/RecordPayment'
import { qtyProps } from '../../services/units'
import { UnitSelect } from '../shared/UnitSelect'

type CNStatus = 'Draft' | 'Issued' | 'Settled' | 'Cancelled'
const CN_STATUSES: CNStatus[] = ['Draft', 'Issued', 'Settled', 'Cancelled']

type CNItem = SourcedLine & {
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

export type CNDoc = {
  id: number
  docNo: string
  date: string
  partyId: number
  branchCode: string
  sinvId: number | null
  reason: string
  amount: number
  subtotal: number
  totalDiscount: number
  totalTax: number
  notes: string
  internalNotes?: string
  status: CNStatus
  updatedBy: string
  tenantId: number
  items: CNItem[]
  deletedAt?: string | null
  gstType?: 'cgst_sgst' | 'igst'
  /** The customer sent the goods back: they go back into stock when the note is issued */
  restock?: boolean
}

export type CNSeed = {
  partyId: number
  sinvId: number
  fromRef: string
  branchCode?: string
  items: CNItem[]
  gstType?: 'cgst_sgst' | 'igst'
}

const EMPTY_ITEM_BASE = {
  productName: '' as string,
  qty: 1,
  unit: 'Nos',
  unitPrice: 0,
  discountPct: 0,
  taxPct: 18,
}

function calcItem(raw: typeof EMPTY_ITEM_BASE): { amount: number; discountAmount: number; taxAmount: number; total: number } {
  const amount         = raw.qty * raw.unitPrice
  const discountAmount = (amount * raw.discountPct) / 100
  const taxable        = amount - discountAmount
  const taxAmount      = (taxable * raw.taxPct) / 100
  return { amount, discountAmount, taxAmount, total: taxable + taxAmount }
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
  sinvRef: string
  reason: string
  notes: string
  internalNotes?: string
  status: CNStatus
  gstType: 'cgst_sgst' | 'igst'
  items: CNItem[]
  restock: boolean
}

const EMPTY_FORM: FormDraft = {
  partyId: 0, date: today(), branchCode: '', sinvRef: '',
  reason: '', notes: '', internalNotes: '', status: 'Draft', gstType: 'cgst_sgst', items: [], restock: false,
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
  seed?: CNSeed | null
  onSeedConsumed?: () => void
  onCountsChange?: (counts: Record<string, number>) => void
}

export default function CreditNoteTab({ customers, branches, products, tenantId, canWrite, canBulkDelete = false, gstEnabled = true, onError, onSuccess, seed, onSeedConsumed, onCountsChange }: Props) {
  // Customers deleted since — their documents keep the name, marked as deleted
  const goneCustomers = useDeletedParties('customer')
  const [docs, setDocs]                 = useState<CNDoc[]>([])
  const [loading, setLoading]           = useState(false)
  const [saving, setSaving]             = useState(false)
  const [search, setSearch]             = useState('')
  const [statusFilters, setStatusFilters] = useState<CNStatus[]>([])
  const [showStatusDrop, setShowStatusDrop] = useState(false)
  const [dropPos, setDropPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 })
  const statusBtnRef = useRef<HTMLButtonElement>(null)
  const statusPanelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const t = e.target as Node
      if (
        statusBtnRef.current && !statusBtnRef.current.contains(t) &&
        statusPanelRef.current && !statusPanelRef.current.contains(t)
      ) setShowStatusDrop(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])
  const openStatusDrop = () => {
    if (!showStatusDrop && statusBtnRef.current) {
      const r = statusBtnRef.current.getBoundingClientRect()
      setDropPos({ top: r.bottom + 4, left: r.left })
    }
    setShowStatusDrop(v => !v)
  }
  const [customerFilter, setCustFilter] = useState<number | 'All'>('All')
  const [dateFrom, setDateFrom]         = useState('')
  const [dateTo, setDateTo]             = useState('')
  const [page, setPage]                 = useState(1)
  const [pageSize,   setPageSize]       = useState<PageSize>(25)
  const { sort, onSort }                = useTableSort<'docNo' | 'date' | 'amount' | 'status' | 'customerName'>()
  const [showForm, setShowForm]         = useState(false)
  const [fullPage, setFullPage]         = useState(false)
  const [editId, setEditId]             = useState<number | null>(null)
  const [form, setForm]                 = useState<FormDraft>(EMPTY_FORM)
  const [showDetail, setShowDetail]     = useState<CNDoc | null>(null)
  const [detailFullPage, setDetailFullPage] = useState(false)
  const [custQuery, setCustQuery]       = useState('')
  const fe = useFieldErrors(form)
  const [pdfDoc, setPdfDoc]             = useState<PdfDocData | null>(null)
  const [logDoc, setLogDoc]             = useState<CNDoc | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<CNDoc | null>(null)
  const [showDeleted, setShowDeleted]   = useState(false)

  const loadDocs = (deleted = false) => {
    setLoading(true)
    const url = deleted ? '/sales-flow/credit-notes?deleted=true' : '/sales-flow/credit-notes'
    api.get<CNDoc[]>(url)
      .then(data => setDocs(data))
      .catch(e => onError(String((e as Error).message ?? e)))
      .finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadDocs(showDeleted) }, [showDeleted])
  useEffect(() => { setPage(1) }, [search, statusFilters, customerFilter, dateFrom, dateTo, sort, pageSize])

  // Auto-open form pre-filled when seed arrives from Invoice "Create Credit Note" action
  useEffect(() => {
    if (!seed) return
    const cust = customers.find(c => c.id === seed.partyId)
    setCustQuery(cust?.name ?? '')
    setEditId(null)
    fe.reset()
    setForm({
      ...EMPTY_FORM,
      partyId:    seed.partyId,
      date:       today(),
      branchCode: seed.branchCode || defaultBranch(branches),
      sinvRef:    String(seed.sinvId),
      notes:      `From ${seed.fromRef}`,
      gstType:    seed.gstType ?? 'cgst_sgst',
      items:      seed.items,
      // Raised from an invoice: usually the goods came back
      restock:    true,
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
      .filter(d => statusFilters.length === 0 || statusFilters.includes(d.status))
      .filter(d => customerFilter === 'All' || d.partyId === customerFilter)
      .filter(d => !dateFrom || d.date >= dateFrom)
      .filter(d => !dateTo   || d.date <= dateTo)
      .filter(d =>
        q === '' ||
        d.docNo.toLowerCase().includes(q) ||
        (d.reason ?? '').toLowerCase().includes(q) ||
        docPartyName('customer', d, customers, d.partyId, '').toLowerCase().includes(q)
      )
    return applySortFilter(base, sort as SortState<string>, (a, b) => b.id - a.id)
  }, [docs, search, statusFilters, customerFilter, dateFrom, dateTo, tenantId, customers, sort])

  const totalPages   = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged        = filtered.slice((page - 1) * pageSize, page * pageSize)

  const issuedCount   = filtered.filter(d => d.status === 'Issued').length
  const settledCount  = filtered.filter(d => d.status === 'Settled').length
  useEffect(() => {
    onCountsChange?.({ total: filtered.length, issued: issuedCount, settled: settledCount })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered.length, issuedCount, settledCount])

  const formTotals = useMemo(() => {
    const subtotal      = form.items.reduce((s, i) => s + i.amount, 0)
    const totalDiscount = form.items.reduce((s, i) => s + i.discountAmount, 0)
    const totalTax      = form.items.reduce((s, i) => s + i.taxAmount, 0)
    const grandTotal    = form.items.reduce((s, i) => s + i.total, 0)
    return { subtotal, totalDiscount, totalTax, grandTotal }
  }, [form.items])

  const openAdd = () => {
    setEditId(null); setCustQuery(''); fe.reset()
    setForm({ ...EMPTY_FORM, date: today(), branchCode: defaultBranch(branches) })
    setFullPage(false); setShowForm(true)
  }

  const openEdit = (d: CNDoc) => {
    setEditId(d.id)
    setCustQuery(docPartyName('customer', d, customers, d.partyId, ''))
    fe.reset()
    setForm({
      partyId:    d.partyId,
      date:       d.date,
      branchCode: d.branchCode ?? '',
      sinvRef:    d.sinvId ? String(d.sinvId) : '',
      reason:     d.reason ?? '',
      notes:      d.notes ?? '',
      internalNotes: d.internalNotes ?? '',
      status:     d.status,
      gstType:    d.gstType ?? 'cgst_sgst',
      items:      Array.isArray(d.items) ? d.items.map(i => ({ ...i })) : [],
      restock:    d.restock === true,
    })
    setFullPage(false); setShowForm(true)
  }

  const addItem = () => {
    const base = { ...EMPTY_ITEM_BASE, id: (form.items.at(-1)?.id ?? 0) + 1 }
    setForm(p => ({ ...p, items: [...p.items, { ...base, ...calcItem(base) }] }))
    fe.clear('items')
  }

  const updateItem = (idx: number, field: string, value: string | number) => {
    setForm(p => ({
      ...p,
      items: p.items.map((it, i) => {
        if (i !== idx) return it
        // Lines carried from the invoice keep their product, unit and tax %
        if (fromSource(it) && LOCKED_TAX_FIELDS.has(field)) return it
        const updated = { ...it, [field]: value }
        return { ...updated, ...calcItem(updated) }
      }),
    }))
  }

  const removeItem = (idx: number) => setForm(p => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))

  const refund = usePaymentPrompt()
  const handleSubmit = async () => {
    const filledItems = form.items.filter(i => i.productName.trim() !== '')
    if (!fe.validate({
      partyId: !form.partyId && 'Please select a customer.',
      date: !form.date && 'Date is required.',
      items: filledItems.length === 0 && 'Add at least one line item.',
    })) return
    const payload = {
      partyId:       form.partyId,
      date:          form.date,
      branchCode:    form.branchCode,
      sinvId:        form.sinvRef ? Number(form.sinvRef) : null,
      reason:        form.reason,
      notes:         form.notes,
      internalNotes: form.internalNotes ?? '',
      status:        form.status,
      gstType:       form.gstType,
      restock:       form.restock,
      items:         filledItems,
      amount:        formTotals.grandTotal,
      subtotal:      formTotals.subtotal,
      totalDiscount: formTotals.totalDiscount,
      totalTax:      formTotals.totalTax,
      updatedBy:     currentUserEmail(),
      tenantId,
    }
    // Saved as Settled: which account the refund was paid from, and when
    const wasSettled = editId !== null && docs.find(d => d.id === editId)?.status === 'Settled'
    if (form.status === 'Settled' && !wasSettled) {
      const p = await refund.ask({ endpoint: '/sales-flow/credit-notes', direction: 'out', title: 'Record refund paid', docNo: editId !== null ? docs.find(d => d.id === editId)?.docNo ?? 'Credit note' : 'New credit note', amount: formTotals.grandTotal, docDate: form.date })
      if (!p) return
      Object.assign(payload, p)
    }
    setSaving(true)
    try {
      if (editId !== null) {
        const orig = docs.find(d => d.id === editId)
        const updated = await api.put<CNDoc>(`/sales-flow/credit-notes/${editId}`, payload)
        setDocs(prev => prev.map(d => d.id === editId ? updated : d))
        onSuccess('Credit note updated')
        void logActivity({ tenantId, docType: 'credit-note', docId: updated.id, docNo: updated.docNo, action: 'updated',
          notes: buildDiff([
            ['Customer', customerName(orig?.partyId ?? 0), customerName(form.partyId)],
            ['Date', orig?.date, form.date],
            ['Status', orig?.status, form.status],
            ['Reason', orig?.reason, form.reason],
            ['Items', orig?.items?.length, filledItems.length],
            ['Total', orig?.amount !== undefined ? `₹${Number(orig.amount).toFixed(2)}` : undefined, `₹${formTotals.grandTotal.toFixed(2)}`],
          ]) || undefined,
        })
      } else {
        // Numbered on the server from the organisation's number series (Business Control → Number Series)
        const created   = await api.post<CNDoc>('/sales-flow/credit-notes', payload)
        setDocs(prev => [...prev, created])
        onSuccess(`${created.docNo} created`)
        void logActivity({ tenantId, docType: 'credit-note', docId: created.id, docNo: created.docNo, action: 'created',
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

  const handleDelete = async (d: CNDoc) => {
    try {
      await api.delete(`/sales-flow/credit-notes/${d.id}`)
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} deleted`)
      void logActivity({ tenantId, docType: 'credit-note', docId: d.id, docNo: d.docNo, action: 'deleted' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  /** Restore a deleted document (Show Deleted): it is back in the list; the server and this log record the restore */
  const handleRestore = async (d: { id: number; docNo: string }) => {
    try {
      await api.patch(`/sales-flow/credit-notes/${d.id}/restore`, {})
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} restored`)
      void logActivity({ tenantId, docType: 'credit-note', docId: d.id, docNo: d.docNo, action: 'restored' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }


  const handleStatusChange = async (d: CNDoc, status: CNStatus) => {
    // Settled = refunded: which account it was paid from, and when
    const p = status === 'Settled' && d.status !== 'Settled'
      ? await refund.ask({ endpoint: '/sales-flow/credit-notes', direction: 'out', title: 'Record refund paid', docNo: d.docNo, amount: Number(d.amount) || 0, docDate: d.date })
      : {}
    if (!p) return
    try {
      const updated = await api.put<CNDoc>(`/sales-flow/credit-notes/${d.id}`, { ...d, status, ...p, updatedBy: currentUserEmail() })
      setDocs(prev => prev.map(x => x.id === d.id ? updated : x))
      onSuccess(`${d.docNo} → ${status}`)
      void logActivity({ tenantId, docType: 'credit-note', docId: d.id, docNo: d.docNo, action: 'status_changed', notes: `${d.status} → ${status}` })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  const badgeClass = (s: CNStatus) =>
    s === 'Settled' ? 'badge badge-ok' : s === 'Issued' ? 'badge badge-info' : s === 'Cancelled' ? 'badge badge-off' : 'badge'

  const customerName = (id: number) => customers.find(c => c.id === id)?.name ?? '—'

  const buildPdf = (d: CNDoc): PdfDocData => ({
    type: 'credit-note',
    docNo: d.docNo, date: d.date, status: d.status,
    customerName: docPartyName('customer', d, customers, d.partyId, '—'),
    partySnapshot: snapOf(d),
    branchCode: d.branchCode,
    refDocNo: d.sinvId ? `SINV-${String(d.sinvId).padStart(4,'0')}` : undefined,
    reason: d.reason,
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
  const quickCust = useQuickCustomer(tenantCustomers, id => { setCustQuery(customers.find(c => c.id === id)?.name ?? ''); setForm(p => ({ ...p, partyId: id })); fe.clear('partyId') }, tenantId)
  const quickProduct = useQuickProduct(tenantId, 'a credit note')

  return (
    <div>
      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search CN no. or customer…" value={search}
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
        <div style={{ position: 'relative', flexShrink: 0 }}>
          <button
            ref={statusBtnRef}
            className="coa-filter-select"
            style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer', userSelect: 'none', minWidth: 130, justifyContent: 'space-between' }}
            onClick={openStatusDrop}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {statusFilters.length === 0 ? 'All Status' : statusFilters.length === 1 ? statusFilters[0] : `${statusFilters.length} selected`}
            </span>
            <ChevronDown size={12} style={{ flexShrink: 0, color: '#94a3b8', transform: showStatusDrop ? 'rotate(180deg)' : undefined, transition: 'transform 0.15s' }}/>
          </button>
        </div>
        {showStatusDrop && (
          <div ref={statusPanelRef} style={{ position: 'fixed', top: dropPos.top, left: dropPos.left, zIndex: 9999, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.12)', minWidth: 160, padding: '0.3rem 0' }}>
            <div
              style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.35rem 0.75rem', cursor: 'pointer', fontSize: '0.8rem', fontWeight: statusFilters.length === 0 ? 700 : 400, color: statusFilters.length === 0 ? 'var(--bp)' : '#374151', background: statusFilters.length === 0 ? 'var(--bp-tint)' : undefined }}
              onClick={() => { setStatusFilters([]); setPage(1) }}
            >
              <span style={{ width: 14, height: 14, borderRadius: 3, border: '1.5px solid', borderColor: statusFilters.length === 0 ? 'var(--bp)' : '#cbd5e1', background: statusFilters.length === 0 ? 'var(--bp)' : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                {statusFilters.length === 0 && <svg width="9" height="9" viewBox="0 0 9 9"><polyline points="1.5,4.5 3.5,6.5 7.5,2.5" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
              </span>
              All Status
            </div>
            {CN_STATUSES.map(s => {
              const checked = statusFilters.includes(s)
              return (
                <div key={s}
                  style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.35rem 0.75rem', cursor: 'pointer', fontSize: '0.8rem', fontWeight: checked ? 600 : 400, color: checked ? 'var(--bp)' : '#374151', background: checked ? 'var(--bp-tint)' : undefined }}
                  onClick={() => { setStatusFilters(prev => checked ? prev.filter(x => x !== s) : [...prev, s]); setPage(1) }}
                >
                  <span style={{ width: 14, height: 14, borderRadius: 3, border: '1.5px solid', borderColor: checked ? 'var(--bp)' : '#cbd5e1', background: checked ? 'var(--bp)' : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    {checked && <svg width="9" height="9" viewBox="0 0 9 9"><polyline points="1.5,4.5 3.5,6.5 7.5,2.5" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                  </span>
                  {s}
                </div>
              )
            })}
          </div>
        )}
        <SearchSelect className="coa-filter-select" style={{ minWidth: 200 }} emptyLabel="All Customers" value={customerFilter === 'All' ? '' : customerFilter} onChange={v => { setCustFilter(v === '' ? 'All' : Number(v)); setPage(1) }} options={tenantCustomers.map(c => ({ value: c.id, label: c.name, hint: c.code }))}/>
        <button
          className="coa-btn-outline"
          style={{ flexShrink: 0, color: showDeleted ? '#dc2626' : '#64748b', borderColor: showDeleted ? '#fca5a5' : '#e2e8f0', background: showDeleted ? '#fef2f2' : undefined }}
          onClick={() => { setShowDeleted(v => !v); setPage(1) }}
        >
          <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
        </button>
        {canBulkDelete && canWrite && !showDeleted && (
          <BulkDeleteDocs path="sales-flow/credit-notes" ids={filtered.map(d => d.id)} noun="credit note" plural="credit notes" filtered={filtered.length !== docs.length}
            onDone={() => loadDocs(false)} onSuccess={onSuccess} onError={onError}/>
        )}
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> New Credit Note</button>}
      </div>

      {/* Table */}
      <SalesTable>
        <thead>
          <tr>
            <SortTh col="docNo"        label="Credit note · Customer" sort={sort} onSort={onSort} className="sl-c-doc"/>
            <SortTh col="date"         label="Date"        sort={sort} onSort={onSort} className="sl-c-date"/>
            <th className="sl-c-text">Reason</th>
            <th className="sl-c-items">Items</th>
            <SortTh col="amount" label="Amount" sort={sort} onSort={onSort} className="sl-c-amount" align="right"/>
            <SortTh col="status" label="Status" sort={sort} onSort={onSort} className="sl-c-status" align="center"/>
            {canWrite && <th className="sl-c-actions">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 && (
            <EmptyRow colSpan={canWrite ? 7 : 6} loading={loading}>No credit notes found. Click "New Credit Note" to create one.</EmptyRow>
          )}
          {paged.map(d => {
            const isDeleted = !!d.deletedAt
            return (
              <SalesRow key={d.id} deleted={isDeleted} onOpen={() => setShowDetail(d)}>
                <DocCell party={docPartyName('customer', d, customers, d.partyId, '—')} partyDeleted={goneCustomers.has(Number(d.partyId)) && 'customer'} no={d.docNo} branch={branchOf(d)} deleted={isDeleted}/>
                <DateCell date={d.date}/>
                <TextCell text={d.reason}/>
                <ItemsCell count={Array.isArray(d.items) ? d.items.length : 0}/>
                <AmountCell value={d.amount}/>
                <StatusCell status={d.status} options={statusOptions('creditNote', d.status)} onChange={s => handleStatusChange(d, s)} editable={canWrite && !isDeleted}/>
                {canWrite && (
                  <ActionsCell>
                    {isDeleted ? (
                      <>
                        <RowAction icon={<RotateCcw size={13}/>} label="Restore" tone="accent" onClick={() => void handleRestore(d)}/>
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(d)}/>
                      </>
                    ) : (
                      <>
                        {!isLocked('creditNote', d.status) && <RowAction icon={<Pencil size={13}/>} label="Edit" tone="primary" onClick={() => openEdit(d)}/>}
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(d)}/>
                        {canDelete('creditNote', d.status) && <RowAction icon={<Trash2 size={13}/>} label="Delete" tone="danger" onClick={() => setConfirmDelete(d)}/>}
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
            label={`${filtered.length} credit note${filtered.length !== 1 ? 's' : ''}`}
            before={4}
            amount={filtered.filter(d => d.status !== 'Cancelled').reduce((s, d) => s + (Number(d.amount) || 0), 0)}
            after={canWrite ? 2 : 1}
          />
        )}
      </SalesTable>

      {/* Pagination */}
      <div className="coa-pagination">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="coa-pg-size-label">Rows:</span>
          <select className="coa-pg-size" value={pageSize} onChange={e => { setPageSize(Number(e.target.value) as PageSize); setPage(1) }}>
            {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <span className="coa-pagination-info">
          Page {page} of {totalPages} · {filtered.length} credit note{filtered.length !== 1 ? 's' : ''}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {/* Detail Modal */}
      {showDetail && (() => {
        const closeDetail = () => { setShowDetail(null); setDetailFullPage(false) }
        const d = showDetail

        const detailBody = (
          <div className="coa-modal-body">
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569', alignItems: 'center' }}>
              <span className={badgeClass(d.status)}>{d.status}</span>
              <span><strong>Date:</strong> {new Date(d.date).toLocaleDateString('en-IN')}</span>
              {d.branchCode && <span className="branch-meta"><strong>Branch:</strong> <BranchTag code={d.branchCode} always/></span>}
              {d.updatedBy && <span style={{ color: '#94a3b8' }}>by {d.updatedBy.replace(/@.*/, '')}</span>}
            </div>
            {d.reason && (
              <div style={{ background: '#fef9c3', borderLeft: '3px solid #fbbf24', borderRadius: 4, padding: '0.5rem 0.75rem', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#78350f' }}>
                <strong>Reason: </strong>{d.reason}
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
                        <td style={{ textAlign: 'right' }}>{i.discountPct ?? 0}%</td>
                        <td style={{ textAlign: 'right' }}>{i.taxPct ?? 0}%</td>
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
              {(d.totalTax ?? 0) > 0 && d.gstType === 'igst' && <span style={{ color: '#0891b2' }}>IGST: + {INR(d.totalTax ?? 0)}</span>}
              {(d.totalTax ?? 0) > 0 && d.gstType !== 'igst' && <><span style={{ color: '#0891b2' }}>CGST: + {INR((d.totalTax ?? 0) / 2)}</span><span style={{ color: '#0891b2' }}>SGST: + {INR((d.totalTax ?? 0) / 2)}</span></>}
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
            {canWrite && !d.deletedAt && canDelete('creditNote', d.status) && <button className="coa-btn-danger" onClick={() => { setConfirmDelete(d); closeDetail() }}><Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Delete</button>}
            {canWrite && !isLocked('creditNote', d.status) && <button className="coa-btn-primary" onClick={() => { openEdit(d); closeDetail() }}>Edit</button>}
            {canWrite && isLocked('creditNote', d.status) && <span className="sl-locked-note" title={lockedReason('creditNote', d.status)}>Locked · {d.status}</span>}
          </div>
        )

        if (detailFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeDetail}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{d.docNo} — {docPartyName('customer', d, customers, d.partyId, '—')}{goneCustomers.has(Number(d.partyId)) && <DeletedPartyMark kind="customer"/>}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setDetailFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{detailBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{detailFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(640px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{d.docNo} — {docPartyName('customer', d, customers, d.partyId, '—')}{goneCustomers.has(Number(d.partyId)) && <DeletedPartyMark kind="customer"/>}</h4>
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

      {/* Form Modal */}
      {showForm && (() => {
        const closeForm = () => { setShowForm(false); setFullPage(false) }

        const formBody = (
          <div className="coa-modal-body">
            <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span>Customer <span className="req">*</span></span>
                <SearchCombo
                  options={tenantCustomers.map(c => ({ id: c.id, primary: c.name, secondary: c.code }))}
                  value={custQuery}
                  onChange={v => { setCustQuery(v); if (fe.errors.partyId) fe.clear('partyId') }}
                  onSelect={opt => {
                    const cust = customers.find(c => c.id === opt.id)
                    setCustQuery(cust?.name ?? '')
                    setForm(p => ({ ...p, partyId: opt.id as number }))
                    fe.clear('partyId')
                  }}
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
                Date <span className="req">*</span>
                <input className={fe.cls('date')} type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
              <FieldError msg={fe.errors.date}/></label>
              <label>
                Status
                <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as CNStatus }))}>
                  {formStatusOptions('creditNote', editId !== null ? docs.find(x => x.id === editId)?.status : undefined).map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label>
                Invoice Reference
                <input maxLength={255} type="text" placeholder="e.g. SINV-0001" value={form.sinvRef} onChange={e => setForm(p => ({ ...p, sinvRef: e.target.value }))}/>
              </label>
              <label>
                Reason
                <input maxLength={2000} type="text" placeholder="Reason for credit note…" value={form.reason} onChange={e => setForm(p => ({ ...p, reason: e.target.value }))}/>
              </label>
              <label style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}
                title="Ticked: the listed products go back into stock (Sales Return) when the note is issued. Leave unticked for a price-only credit (discount, rate difference).">
                <input type="checkbox" style={{ width: 'auto' }} checked={form.restock} onChange={e => setForm(p => ({ ...p, restock: e.target.checked }))}/>
                Return goods to stock
              </label>
              <label>
                GST Type
                <select value={form.gstType} disabled={!gstEnabled || !!lockedGst(form.items)} title={lockedGst(form.items) ? 'Carried from the invoice — can\'t be changed' : undefined} onChange={e => setForm(p => ({ ...p, gstType: e.target.value as FormDraft['gstType'] }))}>
                  <option value="cgst_sgst">CGST + SGST (Intra-state)</option>
                  <option value="igst">IGST (Inter-state)</option>
                </select>
                {!gstEnabled && <span style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: 2 }}>GST is disabled in Settings</span>}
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
                <span style={{ flex: '0 0 55px' }}>Disc%</span>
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
                  <input className="po-item-input" style={{ flex: '0 0 55px' }} type="number" min={0} max={100} placeholder="0"          value={it.discountPct} onChange={e => updateItem(idx, 'discountPct', Number(e.target.value))}/>
                  <input readOnly={fromSource(it)} title={fromSource(it) ? lockedTip(it) : undefined} className={`po-item-input${fromSource(it) ? ' is-locked' : ''}`} style={{ flex: '0 0 55px' }} type="number" min={0} max={100} placeholder="0"          value={it.taxPct}      onChange={e => updateItem(idx, 'taxPct',      Number(e.target.value))}/>
                  <span className="po-item-total" style={{ flex: '0 0 70px' }}>{INR(it.total)}</span>
                  <button className="coa-btn-edit" style={{ color: '#dc2626', flexShrink: 0 }} onClick={() => removeItem(idx)}><X size={12}/></button>
                </div>
              ))}
              </div>
              <div style={{ textAlign: 'right', fontSize: '0.83rem', color: '#475569', marginTop: '0.5rem', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.2rem' }}>
                <span>Subtotal: {INR(formTotals.subtotal)}</span>
                <span style={{ color: '#dc2626' }}>Discount: − {INR(formTotals.totalDiscount)}</span>
                {gstEnabled && (form.gstType === 'igst'
                  ? <span style={{ color: '#0891b2' }}>IGST: + {INR(formTotals.totalTax)}</span>
                  : <><span style={{ color: '#0891b2' }}>CGST: + {INR(formTotals.totalTax / 2)}</span><span style={{ color: '#0891b2' }}>SGST: + {INR(formTotals.totalTax / 2)}</span></>
                )}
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
              {saving ? 'Saving…' : editId ? 'Save Changes' : 'Create Credit Note'}
            </button>
          </div>
        )

        if (fullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{editId ? 'Edit Credit Note' : 'New Credit Note'}</h4>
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
                <h4 className="coa-form-title">{editId ? 'Edit Credit Note' : 'New Credit Note'}</h4>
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
      {refund.dialog}
      {logDoc && <ActivityLogViewer docType="credit-note" docId={logDoc.id} docNo={logDoc.docNo} onClose={() => setLogDoc(null)} />}

      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete Credit Note</h4>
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
