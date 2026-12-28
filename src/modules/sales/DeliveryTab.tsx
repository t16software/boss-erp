import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, Receipt, Maximize2, Minimize2, ArrowLeft, Printer, Clock, CalendarDays, RotateCcw, Truck } from 'lucide-react'
import { statusOptions, formStatusOptions, isLocked, canDelete, lockedReason } from './salesFlow'
import { SalesTable, SalesRow, DocCell, DateCell, TextCell, ItemsCell, NumCell, StatusCell, ActionsCell, RowAction, EmptyRow } from './SalesTable'
import { branchOf } from '../shared/BranchTag'
import { SortTh, useTableSort, applySortFilter, pageNums, PAGE_SIZES, type PageSize } from '../shared/tableUtils'
import type { Customer, Branch, Product } from '../../types'
import { api, decodeJwt, getToken } from '../../services/api'
import SearchCombo from '../shared/SearchCombo'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import SalesPdfViewer, { type PdfDocData } from '../shared/SalesPdfViewer'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { logActivity, buildDiff, buildSummary } from '../../services/activity-log'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import { fromSource, lockedTip, LOCKED_FIELDS, type SourcedLine } from './lineSource'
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

type DVStatus = 'Draft' | 'In Transit' | 'Delivered' | 'Cancelled'
const DV_STATUSES: DVStatus[] = ['Draft', 'In Transit', 'Delivered', 'Cancelled']

export type DVItem = SourcedLine & {
  id: number
  productName: string
  qty: number
  unit: string
  remarks: string
}

export type DVDoc = {
  id: number
  dvNo: string
  date: string
  customerId: number
  plId: number | null
  /** The invoice it delivers (made against it) */
  sinvId?: number | null
  sinvNo?: string | null
  /** Invoices raised from it */
  billedOn?: string[]
  branchCode: string
  deliveryAddress: string
  notes: string
  internalNotes?: string
  status: DVStatus
  amount: number
  items: DVItem[]
  updatedBy: string
  tenantId: number
  deletedAt?: string | null
}

export type DVSeed = {
  customerId: number
  plRef: string
  plId?: number
  /** Made against an invoice: what it has not delivered yet */
  sinvId?: number
  sinvNo?: string
  branchCode: string
  deliveryAddress: string
  notes: string
  internalNotes?: string
  items: DVItem[]
}

const EMPTY_ITEM: DVItem = { id: 0, productName: '', qty: 1, unit: 'Nos', remarks: '' }

const today = () => localToday()

type FormDraft = {
  customerId: number
  plRef: string
  plId: number | null
  /** Against an invoice: the sale's goods leave stock once (what the invoice took doesn't leave again) */
  sinvId: number | null
  sinvNo?: string
  date: string
  branchCode: string
  deliveryAddress: string
  status: DVStatus
  items: DVItem[]
  notes: string
  internalNotes?: string
}

const EMPTY_FORM: FormDraft = {
  customerId: 0, plRef: '', plId: null, sinvId: null, date: today(), branchCode: '',
  deliveryAddress: '', status: 'Draft', items: [], notes: '', internalNotes: '',
}

function currentUserEmail(): string {
  const token = getToken()
  if (!token) return ''
  const payload = decodeJwt<{ email?: string }>(token)
  return payload?.email ?? ''
}

type Props = {
  customers: Customer[]
  branches:  Branch[]
  products:  Product[]
  tenantId:  number
  canWrite:  boolean
  /** Admins: Delete all (the listed documents) */
  canBulkDelete?: boolean
  onError:   (msg: string) => void
  onSuccess: (msg: string) => void
  onCreateInvoice?: (dv: DVDoc) => void
  seed?: DVSeed | null
  onSeedConsumed?: () => void
  onCountsChange?: (counts: Record<string, number>) => void
}

export default function DeliveryTab({ customers, branches, products, tenantId, canWrite, canBulkDelete = false, onError, onSuccess, onCreateInvoice, seed, onSeedConsumed, onCountsChange }: Props) {
  // Customers deleted since — their documents keep the name, marked as deleted
  const goneCustomers = useDeletedParties('customer')
  const [docs, setDocs]               = useState<DVDoc[]>([])
  const [loading, setLoading]         = useState(false)
  const [saving, setSaving]           = useState(false)
  const [search, setSearch]           = useState('')
  const [statusFilter, setStatusFilter] = useState<DVStatus | 'All'>('All')
  const [customerFilter, setCustFilter] = useState<number | 'All'>('All')
  const [dateFrom, setDateFrom]       = useState('')
  const [dateTo, setDateTo]           = useState('')
  const [page, setPage]               = useState(1)
  const [pageSize, setPageSize]        = useState<PageSize>(25)
  const { sort, onSort }               = useTableSort<'dvNo' | 'date' | 'status' | 'customerName'>()
  const [showForm, setShowForm]        = useState(false)
  const [fullPage, setFullPage]       = useState(false)
  const [editId, setEditId]           = useState<number | null>(null)
  const [form, setForm]               = useState<FormDraft>(EMPTY_FORM)
  const [showDetail, setShowDetail]   = useState<DVDoc | null>(null)
  const [detailFullPage, setDetailFullPage] = useState(false)
  const [custQuery, setCustQuery]     = useState('')
  const fe = useFieldErrors(form)
  const [pdfDoc, setPdfDoc]           = useState<PdfDocData | null>(null)
  const [logDoc, setLogDoc]           = useState<DVDoc | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<DVDoc | null>(null)
  const [showDeleted, setShowDeleted] = useState(false)

  const loadDocs = (deleted = false) => {
    setLoading(true)
    const url = deleted ? '/sales-flow/delivery-vouchers?deleted=true' : '/sales-flow/delivery-vouchers'
    api.get<DVDoc[]>(url)
      .then(data => setDocs(data))
      .catch(e => onError(String((e as Error).message ?? e)))
      .finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadDocs(showDeleted) }, [showDeleted])
  useEffect(() => { setPage(1) }, [search, statusFilter, customerFilter, dateFrom, dateTo, sort, pageSize])

  // Auto-open form with pre-filled data when seed arrives from Packing List dispatch or an invoice
  useEffect(() => {
    if (!seed) return
    const cust = customers.find(c => c.id === seed.customerId)
    setCustQuery(cust?.name ?? '')
    setEditId(null)
    fe.reset()
    setForm({
      ...EMPTY_FORM,
      customerId:      seed.customerId,
      plRef:           seed.plRef,
      plId:            seed.plId ?? null,
      sinvId:          seed.sinvId ?? null,
      sinvNo:          seed.sinvNo,
      branchCode:      seed.branchCode || defaultBranch(branches),
      deliveryAddress: seed.deliveryAddress || (cust as unknown as { address?: string })?.address || '',
      date:            today(),
      notes:           seed.notes,
      items:           seed.items,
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
      .filter(d => statusFilter === 'All' || d.status === statusFilter)
      .filter(d => customerFilter === 'All' || d.customerId === customerFilter)
      .filter(d => !dateFrom || d.date >= dateFrom)
      .filter(d => !dateTo   || d.date <= dateTo)
      .filter(d =>
        q === '' ||
        d.dvNo.toLowerCase().includes(q) ||
        d.deliveryAddress.toLowerCase().includes(q) ||
        docPartyName('customer', d, customers, d.customerId, '').toLowerCase().includes(q)
      )
      .map(d => ({ ...d, customerName: docPartyName('customer', d, customers, d.customerId, '') }))
    return applySortFilter(base, sort as { col: string | null; dir: 'asc' | 'desc' }, (a, b) => b.id - a.id)
  }, [docs, search, statusFilter, customerFilter, dateFrom, dateTo, tenantId, customers, sort])

  const totalPages   = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged        = filtered.slice((page - 1) * pageSize, page * pageSize)

  const deliveredCount = filtered.filter(d => d.status === 'Delivered').length
  const inTransitCount = filtered.filter(d => d.status === 'In Transit').length
  useEffect(() => {
    onCountsChange?.({ total: filtered.length, delivered: deliveredCount, inTransit: inTransitCount })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered.length, deliveredCount, inTransitCount])
  const openAdd = () => {
    setEditId(null)
    setCustQuery('')
    fe.reset()
    setForm({ ...EMPTY_FORM, branchCode: defaultBranch(branches), date: today() })
    setFullPage(false)
    setShowForm(true)
  }

  const openEdit = (d: DVDoc) => {
    setEditId(d.id)
    setCustQuery(docPartyName('customer', d, customers, d.customerId, ''))
    setForm({
      customerId:      d.customerId,
      plRef:           d.plId ? String(d.plId) : '',
      plId:            d.plId ?? null,
      sinvId:          d.sinvId ?? null,
      sinvNo:          d.sinvNo ?? undefined,
      date:            d.date,
      branchCode:      d.branchCode,
      deliveryAddress: d.deliveryAddress,
      status:          d.status,
      items:           Array.isArray(d.items) ? d.items.map(i => ({ ...i })) : [],
      notes:           d.notes,
      internalNotes:   d.internalNotes ?? '',
    })
    fe.reset()
    setFullPage(false)
    setShowForm(true)
  }

  const handleCustomerChange = (id: number) => {
    const cust = customers.find(c => c.id === id)
    setCustQuery(cust?.name ?? '')
    setForm(p => ({ ...p, customerId: id, deliveryAddress: cust?.address ?? p.deliveryAddress }))
  }

  const addItem = () => setForm(p => ({
    ...p, items: [...p.items, { ...EMPTY_ITEM, id: (p.items.at(-1)?.id ?? 0) + 1 }],
  }))

  const updateItem = (idx: number, field: keyof DVItem, value: string | number) =>
    // Lines from the packing list keep their product and unit
    setForm(p => ({ ...p, items: p.items.map((it, i) => i !== idx || (fromSource(it) && LOCKED_FIELDS.has(field)) ? it : { ...it, [field]: value }) }))

  const removeItem = (idx: number) => setForm(p => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))

  const handleSubmit = async () => {
    const filledItems = form.items.filter(i => i.productName.trim() !== '')
    if (!fe.validate({
      customerId: !form.customerId && 'Please select a customer.',
      date: !form.date && 'Date is required.',
      items: filledItems.length === 0 && 'Add at least one delivery item.',
    })) return
    const updatedBy   = currentUserEmail()
    const payload = {
      customerId:      form.customerId,
      plId:            form.plId ?? null,
      sinvId:          form.sinvId ?? null,
      date:            form.date,
      branchCode:      form.branchCode,
      deliveryAddress: form.deliveryAddress,
      status:          form.status,
      notes:           form.notes,
      internalNotes: form.internalNotes ?? '',
      items:           filledItems,
      updatedBy,
      tenantId,
    }
    setSaving(true)
    try {
      if (editId !== null) {
        const orig = docs.find(d => d.id === editId)
        const updated = await api.put<DVDoc>(`/sales-flow/delivery-vouchers/${editId}`, payload)
        setDocs(prev => prev.map(d => d.id === editId ? updated : d))
        onSuccess('Delivery Voucher updated')
        void logActivity({ tenantId, docType: 'delivery', docId: updated.id, docNo: updated.dvNo, action: 'updated',
          notes: buildDiff([
            ['Customer', customerName(orig?.customerId ?? 0), customerName(form.customerId)],
            ['Date', orig?.date, form.date],
            ['Status', orig?.status, form.status],
            ['Items', orig?.items?.length, filledItems.length],
          ]) || undefined,
        })
      } else {
        // Numbered on the server from the organisation's number series (Business Control → Number Series)
        const created   = await api.post<DVDoc>('/sales-flow/delivery-vouchers', payload)
        setDocs(prev => [...prev, created])
        onSuccess(`${created.dvNo} created`)
        void logActivity({ tenantId, docType: 'delivery', docId: created.id, docNo: created.dvNo, action: 'created',
          notes: buildSummary([
            ['Customer', customerName(form.customerId)],
            ['Items', filledItems.length],
          ]) || undefined,
        })
      }
      setShowForm(false); setFullPage(false); setForm(EMPTY_FORM); setEditId(null)
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (d: DVDoc) => {
    try {
      await api.delete(`/sales-flow/delivery-vouchers/${d.id}`)
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.dvNo} deleted`)
      void logActivity({ tenantId, docType: 'delivery', docId: d.id, docNo: d.dvNo, action: 'deleted' })
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  /** Restore a deleted document (Show Deleted): it is back in the list; the server and this log record the restore */
  const handleRestore = async (d: { id: number; dvNo: string }) => {
    try {
      await api.patch(`/sales-flow/delivery-vouchers/${d.id}/restore`, {})
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.dvNo} restored`)
      void logActivity({ tenantId, docType: 'delivery', docId: d.id, docNo: d.dvNo, action: 'restored' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }


  const handleStatusChange = async (d: DVDoc, status: DVStatus) => {
    try {
      const updated = await api.put<DVDoc>(`/sales-flow/delivery-vouchers/${d.id}`, { ...d, status, updatedBy: currentUserEmail() })
      setDocs(prev => prev.map(x => x.id === d.id ? updated : x))
      onSuccess(`${d.dvNo} → ${status}`)
      void logActivity({ tenantId, docType: 'delivery', docId: d.id, docNo: d.dvNo, action: 'status_changed', notes: `${d.status} → ${status}` })
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  const badgeStyle = (s: DVStatus): string => {
    if (s === 'Delivered')  return 'badge badge-ok'
    if (s === 'In Transit') return 'badge badge-info'
    if (s === 'Cancelled')  return 'badge badge-off'
    return 'badge'
  }

  const customerName = (id: number) => customers.find(c => c.id === id)?.name ?? '—'

  const buildPdf = (d: DVDoc): PdfDocData => ({
    type: 'delivery',
    docNo: d.dvNo, date: d.date, status: d.status,
    customerName: docPartyName('customer', d, customers, d.customerId, '—'),
    partySnapshot: snapOf(d),
    branchCode: d.branchCode,
    deliveryAddress: d.deliveryAddress,
    notes: d.notes, updatedBy: d.updatedBy,
    items: (Array.isArray(d.items) ? d.items : []).map((it, i) => ({
      no: i + 1, name: it.productName, qty: it.qty, unit: it.unit, remarks: it.remarks,
    })),
  })

  // ── render ──────────────────────────────────────────────────────────────
  // "+ Add customer" in the customer search: a short form, then the new customer is selected here
  const quickCust = useQuickCustomer(tenantCustomers, id => { handleCustomerChange(id); fe.clear('customerId') }, tenantId)
  const quickProduct = useQuickProduct(tenantId, 'a delivery challan')

  return (
    <div>
      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search DV no. or customer…" value={search} onChange={e => setSearch(e.target.value)}/>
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
        <select className="coa-filter-select" value={statusFilter} onChange={e => setStatusFilter(e.target.value as DVStatus | 'All')}>
          <option value="All">All Statuses</option>
          {DV_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <SearchSelect className="coa-filter-select" style={{ minWidth: 200 }} emptyLabel="All Customers" value={customerFilter === 'All' ? '' : customerFilter}
          onChange={v => setCustFilter(v === '' ? 'All' : Number(v))}
          options={tenantCustomers.map(c => ({ value: c.id, label: c.name, hint: c.code }))}/>
        <button
          className="coa-btn-outline"
          style={{ flexShrink: 0, color: showDeleted ? '#dc2626' : '#64748b', borderColor: showDeleted ? '#fca5a5' : '#e2e8f0', background: showDeleted ? '#fef2f2' : undefined }}
          onClick={() => { setShowDeleted(v => !v); setPage(1) }}
        >
          <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
        </button>
        {canBulkDelete && canWrite && !showDeleted && (
          <BulkDeleteDocs path="sales-flow/delivery-vouchers" ids={filtered.map(d => d.id)} noun="delivery challan" plural="delivery challans" filtered={filtered.length !== docs.length}
            onDone={() => loadDocs(false)} onSuccess={onSuccess} onError={onError}/>
        )}
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> New Delivery</button>}
      </div>

      {/* Table */}
      <SalesTable>
        <thead>
          <tr>
            <SortTh col="dvNo"         label="Delivery · Customer" sort={sort} onSort={onSort} className="sl-c-doc"/>
            <SortTh col="date"         label="Date"     sort={sort} onSort={onSort} className="sl-c-date"/>
            <th className="sl-c-text">Delivery address</th>
            <th className="sl-c-items">Items</th>
            <th className="sl-c-num">Qty</th>
            <SortTh col="status" label="Status" sort={sort} onSort={onSort} className="sl-c-status" align="center"/>
            {canWrite && <th className="sl-c-actions">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 && (
            <EmptyRow colSpan={canWrite ? 7 : 6} loading={loading}>No delivery vouchers found.</EmptyRow>
          )}
          {paged.map(d => {
            const isDeleted = !!d.deletedAt
            const items = Array.isArray(d.items) ? d.items : []
            const totalQty = items.reduce((s, i) => s + (Number(i.qty) || 0), 0)
            return (
              <SalesRow key={d.id} deleted={isDeleted} onOpen={() => setShowDetail(d)}>
                <DocCell party={docPartyName('customer', d, customers, d.customerId, '—')} partyDeleted={goneCustomers.has(Number(d.customerId)) && 'customer'} no={d.dvNo} branch={branchOf(d)} deleted={isDeleted} sub={d.notes || undefined}
                  tags={<>
                    {d.sinvNo && <span className="sl-tag" title="Delivers this invoice">For {d.sinvNo}</span>}
                    {d.billedOn && d.billedOn.length > 0 && <span className="sl-tag sl-tag--success" title={`Invoiced on ${d.billedOn.join(', ')}`}>Invoiced{d.billedOn.length > 1 ? ` ×${d.billedOn.length}` : ` · ${d.billedOn[0]}`}</span>}
                  </>}
                />
                <DateCell date={d.date}/>
                <TextCell text={d.deliveryAddress}/>
                <ItemsCell count={items.length}/>
                <NumCell>{totalQty ? totalQty.toLocaleString('en-IN') : <span className="sl-muted">—</span>}</NumCell>
                <StatusCell status={d.status} options={statusOptions('delivery', d.status)} onChange={s => handleStatusChange(d, s)} editable={canWrite && !isDeleted}/>
                {canWrite && (
                  <ActionsCell>
                    {isDeleted ? (
                      <>
                        <RowAction icon={<RotateCcw size={13}/>} label="Restore" tone="accent" onClick={() => void handleRestore(d)}/>
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(d)}/>
                      </>
                    ) : (
                      <>
                        {d.status !== 'Cancelled' && onCreateInvoice && <RowAction icon={<Receipt size={13}/>} label="Create invoice" tone="accent" onClick={() => onCreateInvoice(d)}/>}
                        {!isLocked('delivery', d.status) && <RowAction icon={<Pencil size={13}/>} label="Edit" tone="primary" onClick={() => openEdit(d)}/>}
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(d)}/>
                        {canDelete('delivery', d.status) && <RowAction icon={<Trash2 size={13}/>} label="Delete" tone="danger" onClick={() => setConfirmDelete(d)}/>}
                      </>
                    )}
                  </ActionsCell>
                )}
              </SalesRow>
            )
          })}
        </tbody>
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
          Page {page} of {totalPages} · {filtered.length} delivery{filtered.length !== 1 ? ' vouchers' : ' voucher'}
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
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569' }}>
              <span className={badgeStyle(d.status)}>{d.status}</span>
              <span><strong>Date:</strong> {new Date(d.date).toLocaleDateString('en-IN')}</span>
              {d.branchCode && <span className="branch-meta"><strong>Branch:</strong> <BranchTag code={d.branchCode} always/></span>}
              {d.updatedBy && <span style={{ color: '#94a3b8' }}>Updated by: {d.updatedBy}</span>}
              {d.sinvNo && <span><strong>Against invoice:</strong> {d.sinvNo}</span>}
              {d.billedOn && d.billedOn.length > 0 && <span><strong>Invoiced on:</strong> {d.billedOn.join(', ')}</span>}
            </div>
            {d.deliveryAddress && (
              <div style={{ marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569', background: '#f8fafc', borderRadius: 6, padding: '0.5rem 0.75rem', borderLeft: '3px solid #e2e8f0' }}>
                <strong>Delivery Address:</strong> {d.deliveryAddress}
              </div>
            )}
            {Array.isArray(d.items) && d.items.length > 0 && (
              <div className="coa-table-wrap" style={{ marginBottom: '0.6rem' }}>
                <table className="coa-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th style={{ textAlign: 'right' }}>Qty</th>
                      <th>Unit</th>
                      <th>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((i, idx) => (
                      <tr key={i.id ?? idx}>
                        <td>{i.productName}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{i.qty}</td>
                        <td>{i.unit}</td>
                        <td style={{ fontSize: '0.78rem', color: '#64748b' }}>{i.remarks}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {d.notes && (
              <p style={{ fontSize: '0.8rem', color: '#64748b', fontStyle: 'italic', marginTop: '0.5rem' }}>{d.notes}</p>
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
            {canWrite && onCreateInvoice && d.status !== 'Cancelled' && (
              <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }} onClick={() => { onCreateInvoice(d); closeDetail() }}>
                <Receipt size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Create Invoice
              </button>
            )}
            {canWrite && !d.deletedAt && canDelete('delivery', d.status) && <button className="coa-btn-danger" onClick={() => { setConfirmDelete(d); closeDetail() }}><Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Delete</button>}
            {canWrite && !isLocked('delivery', d.status) && <button className="coa-btn-primary" onClick={() => { openEdit(d); closeDetail() }}>Edit</button>}
            {canWrite && isLocked('delivery', d.status) && <span className="sl-locked-note" title={lockedReason('delivery', d.status)}>Locked · {d.status}</span>}
          </div>
        )

        if (detailFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeDetail}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{d.dvNo} — {docPartyName('customer', d, customers, d.customerId, '—')}{goneCustomers.has(Number(d.customerId)) && <DeletedPartyMark kind="customer"/>}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setDetailFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{detailBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{detailFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{d.dvNo} — {docPartyName('customer', d, customers, d.customerId, '—')}{goneCustomers.has(Number(d.customerId)) && <DeletedPartyMark kind="customer"/>}</h4>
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

      {/* Form Modal / Full-page */}
      {showForm && (() => {
        const closeForm = () => { setShowForm(false); setFullPage(false) }

        const formHeader = (
          <div className="coa-modal-header">
            <h4 className="coa-form-title">{editId ? 'Edit Delivery Voucher' : 'New Delivery Voucher'}</h4>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <button className="coa-modal-close" title={fullPage ? 'Back to modal' : 'Expand'} onClick={() => setFullPage(p => !p)}>
                {fullPage ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}
              </button>
              <button className="coa-modal-close" onClick={closeForm}><X size={15}/></button>
            </div>
          </div>
        )

        const formBody = (
          <div className="coa-modal-body">
            {/* Header fields */}
            {form.sinvId && (
              <div className="sl-link-note">
                <Truck size={14}/>
                <span>
                  Against invoice <strong>{form.sinvNo ?? `#${form.sinvId}`}</strong> — its goods leave stock, and their cost is booked,
                  when this challan goes out (In Transit or Delivered). The invoice itself doesn't move stock.
                </span>
              </div>
            )}
            <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span>Customer <span className="req">*</span></span>
                <SearchCombo
                  options={tenantCustomers.map(c => ({ id: c.id, primary: c.name, secondary: c.code }))}
                  value={custQuery}
                  onChange={v => { setCustQuery(v); if (fe.errors.customerId) fe.clear('customerId') }}
                  onSelect={opt => { handleCustomerChange(opt.id as number); fe.clear('customerId') }}
                  selectedId={form.customerId || null}
                  strict onClear={() => setForm(p => ({ ...p, customerId: 0 }))}
                  onCreate={quickCust.onCreate} createLabel={t => `Add customer “${t}”`}
                  placeholder="Type to search customer…"
                  hasError={!!fe.errors.customerId}
                />
                <FieldError msg={fe.errors.customerId}/>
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
                <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as DVStatus }))}>
                  {formStatusOptions('delivery', editId !== null ? docs.find(x => x.id === editId)?.status : undefined).map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <span className="sl-locked-hint">In Transit or Delivered: the goods leave stock. A challan that went out and is cancelled brings them back.</span>
              </label>
              <label>
                Packing List Ref.
                <input maxLength={255} type="text" placeholder="e.g. PL-0001" value={form.plRef} onChange={e => setForm(p => ({ ...p, plRef: e.target.value }))}/>
              </label>
              <label className="coa-form-full">
                Delivery Address
                <textarea maxLength={2000} rows={2} placeholder="Full delivery address…" value={form.deliveryAddress} onChange={e => setForm(p => ({ ...p, deliveryAddress: e.target.value }))}/>
              </label>
            </div>

            {/* Line Items */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.75rem 0 0.3rem' }}>
              <strong style={{ fontSize: '0.82rem', color: '#0f172a' }}>Delivery Items <span className="req">*</span></strong>
              <button className="coa-btn-outline" onClick={() => { addItem(); fe.clear('items') }}><Plus size={12}/> Add Item</button>
            </div>

            {form.items.length === 0 && (
              <p style={{ fontSize: '0.8rem', color: fe.errors.items ? '#ef4444' : '#94a3b8', textAlign: 'center', padding: '0.75rem', border: fe.errors.items ? '1px solid #fca5a5' : '1px dashed #e2e8f0', borderRadius: 6 }}>
                No items yet. Click "Add Item" to add delivered products.
              </p>
            )}
            <FieldError msg={fe.errors.items}/>

            {form.items.length > 0 && (
              <>
                <div className="po-item-row" style={{ fontWeight: 600, fontSize: '0.74rem', color: '#64748b', background: '#f8fafc', border: 'none', borderRadius: '4px 4px 0 0', padding: '0.3rem 0.4rem', marginBottom: '0.2rem' }}>
                  <span style={{ flex: '2 1 160px', minWidth: 0 }}>Product Name</span>
                  <span style={{ flex: '0 0 65px', textAlign: 'right' }}>Qty</span>
                  <span style={{ flex: '0 0 58px' }}>Unit</span>
                  <span style={{ flex: '1 0 90px', minWidth: 0 }}>Remarks</span>
                  <span style={{ width: '24px' }}/>
                </div>
                {form.items.map((it, idx) => (
                  <div key={it.id} className="po-item-row">
                    {fromSource(it) ? (
                      <input className="po-item-input wide is-locked" style={{ flex: '2 1 160px', minWidth: 0 }} value={it.productName} readOnly aria-readonly title={lockedTip(it)}/>
                    ) : (
                      <SearchCombo
                        options={tenantProducts.map(p => ({ id: p.id, primary: p.name, secondary: p.code }))}
                        value={it.productName}
                        strict
                        onChange={v => updateItem(idx, 'productName', v)}
                        onSelect={opt => {
                          const match = tenantProducts.find(p => p.id === opt.id)
                          updateItem(idx, 'productName', opt.primary)
                          if (match) updateItem(idx, 'unit', match.unit)
                        }}
                        placeholder="Product name"
                        inputClassName="po-item-input wide"
                        wrapperStyle={{ flex: '2 1 160px', minWidth: 0 }}
                       onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/>
                    )}
                    <input className="po-item-input narrow" style={{ flex: '0 0 65px', textAlign: 'right' }} type="number" {...qtyProps(it.unit)} placeholder="Qty" value={it.qty} onChange={e => updateItem(idx, 'qty', Number(e.target.value))}/>
                    <UnitSelect disabled={fromSource(it)} title={fromSource(it) ? lockedTip(it) : undefined} className={`po-item-input narrow${fromSource(it) ? ' is-locked' : ''}`} style={{ flex: '0 0 74px' }} value={it.unit} onChange={v => updateItem(idx, 'unit', v)}/>
                    <input maxLength={2000} className="po-item-input wide" style={{ flex: '1 0 90px' }} placeholder="Remarks" value={it.remarks} onChange={e => updateItem(idx, 'remarks', e.target.value)}/>
                    <button className="coa-btn-edit" style={{ color: '#dc2626', flexShrink: 0 }} onClick={() => removeItem(idx)}><X size={12}/></button>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.4rem', fontSize: '0.82rem', color: '#475569' }}>
                  Total items: <strong style={{ marginLeft: '0.4rem', color: '#1e293b' }}>{form.items.filter(i => i.productName.trim()).length}</strong>
                </div>
              </>
            )}

            {/* Notes */}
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
              {saving ? 'Saving…' : editId ? 'Save Changes' : 'Create Delivery Voucher'}
            </button>
          </div>
        )

        if (fullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{editId ? 'Edit Delivery Voucher' : 'New Delivery Voucher'}</h4>
                <button className="coa-modal-close" style={{ position: 'static', transform: 'none', background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b' }} title="Back to modal" onClick={() => setFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 500px))' }}>
                {formBody}
              </div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>
                {formFooter}
              </div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(760px,95vw)' }} onClick={e => e.stopPropagation()}>
              {formHeader}
              {formBody}
              {formFooter}
            </div>
          </div>
        )
      })()}

      {pdfDoc && <SalesPdfViewer doc={pdfDoc} onClose={() => setPdfDoc(null)} />}
      {logDoc && <ActivityLogViewer docType="delivery" docId={logDoc.id} docNo={logDoc.dvNo} onClose={() => setLogDoc(null)} />}

      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete Delivery Voucher</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{confirmDelete.dvNo}</strong>? This action cannot be undone.</p>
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
