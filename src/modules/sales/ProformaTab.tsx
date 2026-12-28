import { useState, useMemo, useEffect } from 'react'
import {
  Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight,
  X, Maximize2, Minimize2, ArrowLeft, Printer, Clock, ArrowRight, CalendarDays, RotateCcw } from 'lucide-react'
import { statusOptions, formStatusOptions, isLocked, canDelete, lockedReason } from './salesFlow'
import { SalesTable, SalesRow, DocCell, DateCell, ItemsCell, AmountCell, StatusCell, ActionsCell, RowAction, EmptyRow, TotalsRow } from './SalesTable'
import { branchOf } from '../shared/BranchTag'
import { SortTh, useTableSort, applySortFilter, pageNums, PAGE_SIZES, type PageSize } from '../shared/tableUtils'
import type { Customer, Branch, Product } from '../../types'
import { api } from '../../services/api'
import { useDiscountPolicy, capDiscount } from '../../services/discountPolicy'
import SearchCombo from '../shared/SearchCombo'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import SalesPdfViewer, { type PdfDocData } from '../shared/SalesPdfViewer'
import { useSentMailCheck } from '../shared/SentMailCheck'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { logActivity, buildDiff, buildSummary } from '../../services/activity-log'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import BranchTag from '../shared/BranchTag'
import { InternalNotesField, InternalNotesView } from '../shared/InternalNotes'
import SearchSelect from '../shared/SearchSelect'
import { useQuickCustomer } from '../shared/QuickCustomer'
import { docPartyName, snapOf } from '../../services/partySnapshot'
import { useDeletedParties, DeletedPartyMark } from '../shared/DeletedParty'
import { BulkDeleteDocs } from '../shared/BulkDeleteDocs'
import { useQuickProduct } from '../shared/QuickProduct'
import { qtyProps } from '../../services/units'
import { UnitSelect } from '../shared/UnitSelect'

type PIStatus = 'Draft' | 'Sent' | 'Converted' | 'Cancelled'
const PI_STATUSES: PIStatus[] = ['Draft', 'Sent', 'Converted', 'Cancelled']

export type PIItem = {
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

export type ProformaDoc = {
  id: number
  docNo: string
  date: string
  partyId: number
  branchCode: string
  subtotal: number
  totalDiscount: number
  totalTax: number
  amount: number
  status: PIStatus
  notes: string
  internalNotes?: string
  proposalId: number | null
  tenantId: number
  taxMode?: 'exclusive' | 'inclusive' | 'exempt'
  gstType?: 'cgst_sgst' | 'igst'
  deletedAt?: string | null
  items: PIItem[]
}

const EMPTY_ITEM_BASE = {
  productName: '' as string,
  qty: 1,
  unit: 'Nos',
  unitPrice: 0,
  discountPct: 0,
  taxPct: 18,
}

function calcItem(
  raw: typeof EMPTY_ITEM_BASE,
  taxMode: 'exclusive' | 'inclusive' | 'exempt' = 'exclusive',
): { amount: number; discountAmount: number; taxAmount: number; total: number } {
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

type FormDraft = {
  partyId: number
  date: string
  branchCode: string
  status: PIStatus
  notes: string
  internalNotes?: string
  taxMode: 'exclusive' | 'inclusive' | 'exempt'
  gstType: 'cgst_sgst' | 'igst'
  items: PIItem[]
}

const EMPTY_FORM: FormDraft = {
  partyId: 0, date: today(), branchCode: '',
  status: 'Draft', notes: '', internalNotes: '', taxMode: 'exclusive',
  gstType: 'cgst_sgst', items: [],
}

type Props = {
  customers:  Customer[]
  branches:   Branch[]
  products:   Product[]
  tenantId:   number
  canWrite:   boolean
  /** Admins: Delete all (the listed documents) */
  canBulkDelete?: boolean
  gstEnabled?: boolean
  onError:    (msg: string) => void
  onSuccess:  (msg: string) => void
  onConvertToInvoice?: (pi: ProformaDoc) => void
  onCountsChange?: (counts: Record<string, number>) => void
}

export default function ProformaTab({ customers, branches, products, tenantId, canWrite, canBulkDelete = false, gstEnabled = true, onError, onSuccess, onConvertToInvoice, onCountsChange }: Props) {
  // Customers deleted since — their documents keep the name, marked as deleted
  const goneCustomers = useDeletedParties('customer')
  // Business Control → Discounts: the Disc % field is hidden when discounts are off, and capped
  const discPolicy = useDiscountPolicy()
  const [docs, setDocs]                 = useState<ProformaDoc[]>([])
  const [loading, setLoading]           = useState(false)
  const [saving, setSaving]             = useState(false)
  const [search, setSearch]             = useState('')
  const [statusFilter, setStatusFilter] = useState<PIStatus | 'All'>('All')
  const [customerFilter, setCustFilter] = useState<number | 'All'>('All')
  const [dateFrom, setDateFrom]         = useState('')
  const [dateTo, setDateTo]             = useState('')
  const [page, setPage]                 = useState(1)
  const [pageSize, setPageSize]         = useState<PageSize>(25)
  const { sort, onSort }                = useTableSort<'docNo' | 'date' | 'amount' | 'status' | 'customerName'>()
  const [showForm, setShowForm]         = useState(false)
  const [fullPage, setFullPage]         = useState(false)
  const [editId, setEditId]             = useState<number | null>(null)
  const [form, setForm]                 = useState<FormDraft>(EMPTY_FORM)
  const [showDetail, setShowDetail]     = useState<ProformaDoc | null>(null)
  const [detailFullPage, setDetailFullPage] = useState(false)
  const [custQuery, setCustQuery]       = useState('')
  const fe = useFieldErrors(form)
  const [pdfDoc, setPdfDoc]             = useState<PdfDocData | null>(null)
  // "Sent" only after the proforma has gone out: no email in its history → ask (email now / mark anyway)
  const sentCheck = useSentMailCheck()
  const [markOnEmail, setMarkOnEmail] = useState<ProformaDoc | null>(null)
  const [logDoc, setLogDoc]             = useState<ProformaDoc | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<ProformaDoc | null>(null)
  const [showDeleted, setShowDeleted]   = useState(false)

  const loadDocs = (deleted = false) => {
    setLoading(true)
    const url = deleted ? '/sales-flow/proforma?deleted=true' : '/sales-flow/proforma'
    api.get<ProformaDoc[]>(url)
      .then(data => setDocs(data))
      .catch(e => onError(String((e as Error).message ?? e)))
      .finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadDocs(showDeleted) }, [showDeleted])
  useEffect(() => { setPage(1) }, [search, statusFilter, customerFilter, dateFrom, dateTo, sort, pageSize])

  const tenantCustomers = useMemo(() => customers.filter(c => c.tenantId === tenantId && c.status === 'Active'), [customers, tenantId])
  const tenantProducts  = useMemo(() => products.filter(p => p.tenantId === tenantId && p.status === 'Active'), [products, tenantId])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    const base = docs
      .filter(d => d.tenantId === tenantId)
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
  }, [docs, search, statusFilter, customerFilter, dateFrom, dateTo, tenantId, customers, sort])

  const totalPages   = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged        = filtered.slice((page - 1) * pageSize, page * pageSize)
  const customerName = (id: number) => customers.find(c => c.id === id)?.name ?? '—'

  const convertedCount = filtered.filter(d => d.status === 'Converted').length
  const sentCount      = filtered.filter(d => d.status === 'Sent').length
  useEffect(() => {
    onCountsChange?.({ total: filtered.length, converted: convertedCount, sent: sentCount })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered.length, convertedCount, sentCount])

  const openAdd = () => {
    setEditId(null); setCustQuery(''); fe.reset()
    setForm({ ...EMPTY_FORM, date: today(), branchCode: defaultBranch(branches) })
    setFullPage(false); setShowForm(true)
  }

  const openEdit = (d: ProformaDoc) => {
    setEditId(d.id)
    setCustQuery(docPartyName('customer', d, customers, d.partyId, ''))
    fe.reset()
    setForm({
      partyId:    d.partyId,
      date:       d.date,
      branchCode: d.branchCode,
      status:     d.status,
      notes:      d.notes ?? '',
      internalNotes: d.internalNotes ?? '',
      taxMode:    d.taxMode ?? 'exclusive',
      gstType:    d.gstType ?? 'cgst_sgst',
      items:      Array.isArray(d.items) ? d.items.map(i => ({ ...i })) : [],
    })
    setFullPage(false); setShowForm(true)
  }

  const handleCustomerChange = (id: number) => {
    const cust = customers.find(c => c.id === id)
    setCustQuery(cust?.name ?? '')
    setForm(p => ({ ...p, partyId: id }))
    fe.clear('partyId')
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
    const subtotal      = form.items.reduce((s, i) => s + i.amount, 0)
    const totalDiscount = form.items.reduce((s, i) => s + i.discountAmount, 0)
    const totalTax      = form.items.reduce((s, i) => s + i.taxAmount, 0)
    const grandTotal    = form.items.reduce((s, i) => s + i.total, 0)
    return { subtotal, totalDiscount, totalTax, grandTotal }
  }, [form.items])

  const handleSubmit = async () => {
    const filledItems = form.items.filter(i => i.productName.trim() !== '')
    if (!fe.validate({
      partyId: !form.partyId && 'Please select a customer.',
      date: !form.date && 'Date is required.',
      items: filledItems.length === 0 && 'Add at least one line item.',
    })) return
    const before = editId !== null ? docs.find(d => d.id === editId) : undefined
    let status: PIStatus = form.status, emailAfter = false
    if (form.status === 'Sent' && before?.status !== 'Sent') {
      const choice = await sentCheck.check('proforma', before?.docNo, before ? `Proforma ${before.docNo}` : 'this new proforma', 'customer')
      if (choice === 'cancel') return
      // Saved with its current status; it becomes Sent once the email goes
      if (choice === 'email') { status = before?.status ?? 'Draft'; emailAfter = true }
    }
    const payload = {
      partyId:       form.partyId,
      date:          form.date,
      branchCode:    form.branchCode,
      status,
      notes:         form.notes,
      internalNotes: form.internalNotes ?? '',
      taxMode:       form.taxMode,
      gstType:       form.gstType,
      items:         filledItems,
      tenantId,
      subtotal:      formTotals.subtotal,
      totalDiscount: formTotals.totalDiscount,
      totalTax:      formTotals.totalTax,
      amount:        formTotals.grandTotal,
    }
    setSaving(true)
    try {
      if (editId !== null) {
        const orig = docs.find(d => d.id === editId)
        const updated = await api.put<ProformaDoc>(`/sales-flow/proforma/${editId}`, payload)
        setDocs(prev => prev.map(d => d.id === editId ? updated : d))
        if (emailAfter) emailThenMark(updated)
        onSuccess('Proforma updated')
        void logActivity({ tenantId, docType: 'proforma', docId: updated.id, docNo: updated.docNo, action: 'updated',
          notes: buildDiff([
            ['Customer', customerName(orig?.partyId ?? 0), customerName(form.partyId)],
            ['Date', orig?.date, form.date],
            ['Status', orig?.status, form.status],
            ['Items', orig?.items?.length, filledItems.length],
            ['Total', orig?.amount !== undefined ? `₹${Number(orig.amount).toFixed(2)}` : undefined, `₹${formTotals.grandTotal.toFixed(2)}`],
          ]) || undefined,
        })
      } else {
        // Numbered on the server from the organisation's number series (Business Control → Number Series)
        const created   = await api.post<ProformaDoc>('/sales-flow/proforma', payload)
        setDocs(prev => [...prev, created])
        if (emailAfter) emailThenMark(created)
        onSuccess(`${created.docNo} created`)
        void logActivity({ tenantId, docType: 'proforma', docId: created.id, docNo: created.docNo, action: 'created',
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

  const handleDelete = async (d: ProformaDoc) => {
    try {
      await api.delete(`/sales-flow/proforma/${d.id}`)
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} deleted`)
      void logActivity({ tenantId, docType: 'proforma', docId: d.id, docNo: d.docNo, action: 'deleted' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  /** Restore a deleted document (Show Deleted): it is back in the list; the server and this log record the restore */
  const handleRestore = async (d: { id: number; docNo: string }) => {
    try {
      await api.patch(`/sales-flow/proforma/${d.id}/restore`, {})
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} restored`)
      void logActivity({ tenantId, docType: 'proforma', docId: d.id, docNo: d.docNo, action: 'restored' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }


  const handleStatusChange = async (d: ProformaDoc, status: PIStatus) => {
    if (status === 'Sent' && d.status !== 'Sent') {
      const choice = await sentCheck.check('proforma', d.docNo, `Proforma ${d.docNo}`, 'customer')
      if (choice === 'cancel') return
      if (choice === 'email') { emailThenMark(d); return }
    }
    await applyStatus(d, status)
  }
  /** Open the proforma with the Email form; it is marked Sent once the email goes */
  const emailThenMark = (d: ProformaDoc) => { setMarkOnEmail(d); setPdfDoc(buildPdf(d)) }

  const applyStatus = async (d: ProformaDoc, status: PIStatus) => {
    try {
      const updated = await api.patch<ProformaDoc>(`/sales-flow/proforma/${d.id}/status`, { status })
      setDocs(prev => prev.map(x => x.id === d.id ? updated : x))
      onSuccess(`${d.docNo} → ${status}`)
      void logActivity({ tenantId, docType: 'proforma', docId: d.id, docNo: d.docNo, action: 'status_changed', notes: `${d.status} → ${status}` })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  const handleConvert = async (d: ProformaDoc) => {
    try {
      // Mark proforma as Converted
      const updated = await api.put<ProformaDoc>(`/sales-flow/proforma/${d.id}`, { ...d, status: 'Converted' })
      setDocs(prev => prev.map(x => x.id === d.id ? updated : x))
      void logActivity({ tenantId, docType: 'proforma', docId: d.id, docNo: d.docNo, action: 'status_changed', notes: 'Draft → Converted' })
      if (onConvertToInvoice) onConvertToInvoice(updated)
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }

  const badgeClass = (s: PIStatus) =>
    s === 'Converted' ? 'badge badge-ok' : s === 'Sent' ? 'badge badge-info' : s === 'Cancelled' ? 'badge badge-off' : 'badge'

  const buildPdf = (d: ProformaDoc): PdfDocData => ({
    type: 'proforma',
    docNo: d.docNo, date: d.date, status: d.status,
    customerName: docPartyName('customer', d, customers, d.partyId, '—'),
    partySnapshot: snapOf(d),
    branchCode: d.branchCode,
    subtotal: Number(d.subtotal) || 0,
    totalDiscount: Number(d.totalDiscount) || 0,
    totalTax: Number(d.totalTax) || 0,
    grandTotal: Number(d.amount) || 0,
    taxMode: d.taxMode,
    gstType: d.gstType ?? 'cgst_sgst',
    notes: d.notes,
    items: (Array.isArray(d.items) ? d.items : []).map((it, i) => ({
      no: i + 1, name: it.productName, qty: it.qty, unit: it.unit,
      unitPrice: it.unitPrice, discountPct: it.discountPct, taxPct: it.taxPct,
      amount: it.amount, discountAmount: it.discountAmount, taxAmount: it.taxAmount, total: it.total,
    })),
  })

  const taxModeLabel = (mode?: string) => {
    if (mode === 'inclusive') return { text: 'Tax Inclusive', color: '#7c3aed', bg: '#f5f3ff' }
    if (mode === 'exempt')    return { text: 'Tax Exempt', color: '#92400e', bg: '#fffbeb' }
    return null
  }

  // "+ Add customer" in the customer search: a short form, then the new customer is selected here
  const quickCust = useQuickCustomer(tenantCustomers, id => handleCustomerChange(id), tenantId)
  const quickProduct = useQuickProduct(tenantId, 'a proforma invoice')

  return (
    <div>
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search proforma no. or customer…" value={search}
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
        <select className="coa-filter-select" value={statusFilter} onChange={e => { setStatusFilter(e.target.value as PIStatus | 'All'); setPage(1) }}>
          <option value="All">All Statuses</option>
          {PI_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <SearchSelect className="coa-filter-select" style={{ minWidth: 200 }} emptyLabel="All Customers" value={customerFilter === 'All' ? '' : customerFilter} onChange={v => { setCustFilter(v === '' ? 'All' : Number(v)); setPage(1) }} options={tenantCustomers.map(c => ({ value: c.id, label: c.name, hint: c.code }))}/>
        <button
          className="coa-btn-outline"
          style={{ flexShrink: 0, color: showDeleted ? '#dc2626' : '#64748b', borderColor: showDeleted ? '#fca5a5' : '#e2e8f0', background: showDeleted ? '#fef2f2' : undefined }}
          onClick={() => { setShowDeleted(v => !v); setPage(1) }}
          title={showDeleted ? 'Showing deleted records' : 'Show deleted records'}
        >
          <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
        </button>
        {canBulkDelete && canWrite && !showDeleted && (
          <BulkDeleteDocs path="sales-flow/proforma" ids={filtered.map(d => d.id)} noun="proforma invoice" plural="proforma invoices" filtered={filtered.length !== docs.length}
            onDone={() => loadDocs(false)} onSuccess={onSuccess} onError={onError}/>
        )}
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> New Proforma</button>}
      </div>

      <SalesTable>
        <thead>
          <tr>
            <SortTh col="docNo"        label="Proforma · Customer" sort={sort} onSort={onSort} className="sl-c-doc"/>
            <SortTh col="date"         label="Date"     sort={sort} onSort={onSort} className="sl-c-date"/>
            <th className="sl-c-text">Tax treatment</th>
            <th className="sl-c-items">Items</th>
            <SortTh col="amount" label="Grand Total" sort={sort} onSort={onSort} className="sl-c-amount" align="right"/>
            <SortTh col="status" label="Status" sort={sort} onSort={onSort} className="sl-c-status" align="center"/>
            {canWrite && <th className="sl-c-actions">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 && (
            <EmptyRow colSpan={canWrite ? 7 : 6} loading={loading}>No proforma invoices found. Click "New Proforma" to create one.</EmptyRow>
          )}
          {paged.map(d => {
            const isDeleted = !!d.deletedAt
            return (
              <SalesRow key={d.id} deleted={isDeleted} onOpen={() => setShowDetail(d)}>
                <DocCell party={docPartyName('customer', d, customers, d.partyId, '—')} partyDeleted={goneCustomers.has(Number(d.partyId)) && 'customer'} no={d.docNo} branch={branchOf(d)} deleted={isDeleted}/>
                <DateCell date={d.date}/>
                <td className="sl-c-text">
                  {d.taxMode === 'inclusive' ? <span className="sl-tag sl-tag--info">Tax inclusive</span>
                    : d.taxMode === 'exempt' ? <span className="sl-tag sl-tag--warning">Tax exempt</span>
                    : <span className="sl-tag">Tax exclusive</span>}
                </td>
                <ItemsCell count={Array.isArray(d.items) ? d.items.length : 0}/>
                <AmountCell value={d.amount}/>
                <StatusCell status={d.status} options={statusOptions('proforma', d.status)} onChange={s => handleStatusChange(d, s)} editable={canWrite && !isDeleted}/>
                {canWrite && (
                  <ActionsCell>
                    {isDeleted ? (
                      <>
                        <RowAction icon={<RotateCcw size={13}/>} label="Restore" tone="accent" onClick={() => void handleRestore(d)}/>
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(d)}/>
                      </>
                    ) : (
                      <>
                        {d.status !== 'Converted' && d.status !== 'Cancelled' && onConvertToInvoice && <RowAction icon={<ArrowRight size={13}/>} label="Convert to invoice" tone="accent" onClick={() => handleConvert(d)}/>}
                        {!isLocked('proforma', d.status) && <RowAction icon={<Pencil size={13}/>} label="Edit" tone="primary" onClick={() => openEdit(d)}/>}
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(d)}/>
                        {canDelete('proforma', d.status) && <RowAction icon={<Trash2 size={13}/>} label="Delete" tone="danger" onClick={() => setConfirmDelete(d)}/>}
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
            label={`${filtered.length} proforma invoice${filtered.length !== 1 ? 's' : ''}`}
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
          Page {page} of {totalPages} · {filtered.length} proforma{filtered.length !== 1 ? 's' : ''}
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

      {/* ── Detail Modal ── */}
      {showDetail && (() => {
        const closeDetail = () => { setShowDetail(null); setDetailFullPage(false) }
        const d = showDetail
        const taxBadge = taxModeLabel(d.taxMode)

        const detailBody = (
          <div className="coa-modal-body">
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569', alignItems: 'center' }}>
              <span className={badgeClass(d.status)}>{d.status}</span>
              <span><strong>Date:</strong> {new Date(d.date).toLocaleDateString('en-IN')}</span>
              {d.branchCode && <span className="branch-meta"><strong>Branch:</strong> <BranchTag code={d.branchCode} always/></span>}
              {taxBadge && (
                <span style={{ fontSize: '0.72rem', background: taxBadge.bg, color: taxBadge.color, borderRadius: 999, padding: '1px 8px', fontWeight: 700 }}>{taxBadge.text}</span>
              )}
            </div>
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
            <div style={{ marginTop: '1rem', padding: '0.6rem 0.75rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 6, fontSize: '0.75rem', color: '#92400e' }}>
              This is a Proforma Invoice and not a demand for payment.
            </div>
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
            {canWrite && d.status !== 'Converted' && d.status !== 'Cancelled' && onConvertToInvoice && (
              <button className="coa-btn-outline" style={{ color: '#16a34a', borderColor: '#16a34a' }}
                onClick={() => { handleConvert(d); closeDetail() }}>
                <ArrowRight size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Convert to Invoice
              </button>
            )}
            {canWrite && !d.deletedAt && canDelete('proforma', d.status) && <button className="coa-btn-danger" onClick={() => { setConfirmDelete(d); closeDetail() }}><Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Delete</button>}
            {canWrite && !isLocked('proforma', d.status) && <button className="coa-btn-primary" onClick={() => { openEdit(d); closeDetail() }}>Edit</button>}
            {canWrite && isLocked('proforma', d.status) && <span className="sl-locked-note" title={lockedReason('proforma', d.status)}>Locked · {d.status}</span>}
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
            <div className="coa-modal" style={{ width: 'min(700px,95vw)' }} onClick={e => e.stopPropagation()}>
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

      {/* ── Form Modal ── */}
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
                Date <span className="req">*</span>
                <input className={fe.cls('date')} type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
              <FieldError msg={fe.errors.date}/></label>
              <label>
                Status
                <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as PIStatus }))}>
                  {formStatusOptions('proforma', editId !== null ? docs.find(x => x.id === editId)?.status : undefined).map(s => <option key={s} value={s}>{s}</option>)}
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
                  <select value={form.gstType} onChange={e => setForm(p => ({ ...p, gstType: e.target.value as FormDraft['gstType'] }))}>
                    <option value="cgst_sgst">CGST + SGST (Intra-state)</option>
                    <option value="igst">IGST (Inter-state)</option>
                  </select>
                </label>
              )}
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
                <span style={{ flex: '1 0 80px', minWidth: 80 }}>Unit Price{form.taxMode === 'inclusive' ? ' (incl. tax)' : ''}</span>
                {discPolicy.salesEnabled && <span style={{ flex: '0 0 55px' }} title={`Up to ${discPolicy.salesMaxPct}%`}>Disc%</span>}
                <span style={{ flex: '0 0 55px' }}>{form.taxMode === 'exempt' ? 'Tax%' : 'Tax%'}</span>
                <span style={{ flex: '0 0 70px', textAlign: 'right' }}>Total</span>
                <span style={{ width: '24px' }}/>
              </div>
              {form.items.map((it, idx) => (
                <div key={it.id} className="po-item-row" style={{ flexWrap: 'nowrap', minWidth: 620 }}>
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
                  <input className="po-item-input" style={{ flex: '0 0 58px' }} type="number" {...qtyProps(it.unit, true)} placeholder="Qty"   value={it.qty}         onChange={e => updateItem(idx, 'qty',         Number(e.target.value))}/>
                  <UnitSelect className="po-item-input" style={{ flex: '0 0 74px' }} value={it.unit} onChange={v => updateItem(idx, 'unit', v)}/>
                  <input className="po-item-input" style={{ flex: '1 0 80px' }} type="number" min={0}       step={0.01} placeholder="Price" value={it.unitPrice}   onChange={e => updateItem(idx, 'unitPrice',   Number(e.target.value))}/>
                  {discPolicy.salesEnabled && <input className="po-item-input" style={{ flex: '0 0 55px' }} type="number" min={0} max={discPolicy.salesMaxPct} placeholder="0" title={`Up to ${discPolicy.salesMaxPct}%`} value={it.discountPct} onChange={e => updateItem(idx, 'discountPct', capDiscount(Number(e.target.value), discPolicy.salesMaxPct))}/>}
                  <input className="po-item-input" style={{ flex: '0 0 55px' }} type="number" min={0} max={100} placeholder="0"          value={it.taxPct}      onChange={e => updateItem(idx, 'taxPct',      Number(e.target.value))} disabled={form.taxMode === 'exempt'}/>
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
              {saving ? 'Saving…' : editId ? 'Save Changes' : 'Create Proforma'}
            </button>
          </div>
        )

        if (fullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{editId ? 'Edit Proforma' : 'New Proforma Invoice'}</h4>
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
                <h4 className="coa-form-title">{editId ? 'Edit Proforma' : 'New Proforma Invoice'}</h4>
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

      {pdfDoc && <SalesPdfViewer doc={pdfDoc} autoEmail={!!markOnEmail}
        onEmailed={markOnEmail ? () => { setMarkOnEmail(null); void applyStatus(markOnEmail, 'Sent') } : undefined}
        onClose={() => { setPdfDoc(null); setMarkOnEmail(null) }} />}
      {sentCheck.prompt}
      {logDoc && <ActivityLogViewer docType="proforma" docId={logDoc.id} docNo={logDoc.docNo} onClose={() => setLogDoc(null)} />}

      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete Proforma</h4>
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
