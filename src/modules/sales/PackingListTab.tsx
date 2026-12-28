import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, Package, Truck, Maximize2, Minimize2, ArrowLeft, FileText, Printer, Clock, CalendarDays, RotateCcw } from 'lucide-react'
import { statusOptions, formStatusOptions, isLocked, canDelete, lockedReason } from './salesFlow'
import { SalesTable, SalesRow, DocCell, DateCell, TextCell, ItemsCell, NumCell, StatusCell, ActionsCell, RowAction, EmptyRow } from './SalesTable'
import { branchOf } from '../shared/BranchTag'
import { SortTh, useTableSort, applySortFilter, pageNums, PAGE_SIZES, type PageSize } from '../shared/tableUtils'
import type { Customer, Branch, Product, StockLocation, InventoryData } from '../../types'
import { api } from '../../services/api'
import SearchCombo from '../shared/SearchCombo'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import SalesPdfViewer, { type PdfDocData } from '../shared/SalesPdfViewer'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { logActivity, buildDiff, buildSummary } from '../../services/activity-log'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import { fromSource, withSource, lockedTip, LOCKED_FIELDS, type SourcedLine } from './lineSource'
import BranchTag from '../shared/BranchTag'
import { InternalNotesField, InternalNotesView } from '../shared/InternalNotes'
import SearchSelect from '../shared/SearchSelect'
import { useQuickCustomer } from '../shared/QuickCustomer'
import { docPartyName, snapOf } from '../../services/partySnapshot'
import { useDeletedParties, DeletedPartyMark } from '../shared/DeletedParty'
import { BulkDeleteDocs } from '../shared/BulkDeleteDocs'
import { useQuickProduct } from '../shared/QuickProduct'

type PLStatus = 'Draft' | 'Packed' | 'Dispatched' | 'Cancelled'
const STATUSES: PLStatus[] = ['Draft', 'Packed', 'Dispatched', 'Cancelled']

type PLItem = SourcedLine & {
  id: number
  productName: string
  orderedQty: number
  packedQty: number
  unit: string
  weightKg: number
  remarks: string
}

type PLDoc = {
  id: number
  plNo: string
  date: string
  customerId: number
  soRef: string
  proposalId: number | null
  fromLocationId: number
  branchCode: string
  deliveryAddress: string
  carrier: string
  trackingNo: string
  status: PLStatus
  items: PLItem[]
  totalPackedQty: number
  totalWeightKg: number
  packingNotes: string
  notes: string
  internalNotes?: string
  tenantId: number
  deletedAt?: string | null
}

const EMPTY_ITEM: PLItem = {
  id: 0, productName: '', orderedQty: 0, packedQty: 0, unit: 'Nos', weightKg: 0, remarks: '',
}

const today = () => localToday()

type FormDraft = {
  customerId: number
  soRef: string
  proposalId: number | null
  fromLocationId: number
  date: string
  branchCode: string
  deliveryAddress: string
  carrier: string
  trackingNo: string
  status: PLStatus
  items: PLItem[]
  packingNotes: string
  notes: string
  internalNotes?: string
}

const EMPTY_FORM: FormDraft = {
  customerId: 0, soRef: '', proposalId: null, fromLocationId: 0, date: today(), branchCode: '',
  deliveryAddress: '', carrier: '', trackingNo: '',
  status: 'Draft', items: [], packingNotes: '', notes: '', internalNotes: '',
}

type Props = {
  customers: Customer[]
  branches: Branch[]
  products: Product[]
  locations: StockLocation[]
  inventoryData?: InventoryData
  onInventoryUpdate?: (data: InventoryData) => void  // unused: stock moves on delivery (server)
  tenantId: number
  canWrite: boolean
  /** Admins: Delete all (the listed documents) */
  canBulkDelete?: boolean
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  seed?: { customerId: number; soRef: string; proposalId?: number; items: Array<{ productName: string; orderedQty: number; unit: string }> } | null
  onSeedConsumed?: () => void
  onNavigateToDelivery?: (seed: {
    customerId: number; plRef: string; plId: number; branchCode: string
    deliveryAddress: string; notes: string
    items: Array<{ id: number; productName: string; qty: number; unit: string; remarks: string }>
  }) => void
  onCountsChange?: (counts: Record<string, number>) => void
}

export default function PackingListTab({ customers, branches, products, locations, tenantId, canWrite, canBulkDelete = false, onError, onSuccess, seed, onSeedConsumed, onNavigateToDelivery, onCountsChange }: Props) {
  // Customers deleted since — their documents keep the name, marked as deleted
  const goneCustomers = useDeletedParties('customer')
  const [lists, setLists]             = useState<PLDoc[]>([])
  const [loading, setLoading]         = useState(false)
  const [saving, setSaving]           = useState(false)
  const [search, setSearch]           = useState('')
  const [statusFilter, setStatus]     = useState<PLStatus | 'All'>('All')
  const [customerFilter, setCustomer] = useState<number | 'All'>('All')
  const [dateFrom, setDateFrom]       = useState('')
  const [dateTo, setDateTo]           = useState('')
  const [page, setPage]               = useState(1)
  const [pageSize, setPageSize]        = useState<PageSize>(25)
  const { sort, onSort }               = useTableSort<'plNo' | 'date' | 'status' | 'customerName'>()
  const [showForm, setShowForm]       = useState(false)
  const [fullPage, setFullPage]       = useState(false)
  const [editId, setEditId]           = useState<number | null>(null)
  const [form, setForm]               = useState<FormDraft>(EMPTY_FORM)
  const [showDetail, setShowDetail]   = useState<PLDoc | null>(null)
  const [detailFullPage, setDetailFullPage] = useState(false)
  const [custQuery, setCustQuery]     = useState('')
  const fe = useFieldErrors(form)
  const [pdfDoc, setPdfDoc]           = useState<PdfDocData | null>(null)
  const [logDoc, setLogDoc]           = useState<PLDoc | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<PLDoc | null>(null)
  const [showDeleted, setShowDeleted] = useState(false)

  const loadLists = (deleted = false) => {
    setLoading(true)
    const url = deleted ? '/sales-flow/packing-lists?deleted=true' : '/sales-flow/packing-lists'
    api.get<PLDoc[]>(url)
      .then(data => setLists(data))
      .catch(e => onError(String((e as Error).message ?? e)))
      .finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadLists(showDeleted) }, [showDeleted])
  const tenantCustomers = useMemo(() => customers.filter(c => c.tenantId === tenantId && c.status === 'Active'), [customers, tenantId])
  const tenantProducts  = useMemo(() => products.filter(p => p.tenantId === tenantId && p.status === 'Active'), [products, tenantId])

  // Auto-open form with pre-filled data when seed arrives from a Proposal
  useEffect(() => {
    if (!seed) return
    const cust = customers.find(c => c.id === seed.customerId)
    setCustQuery(cust?.name ?? '')
    setEditId(null)
    setForm({
      ...EMPTY_FORM,
      customerId: seed.customerId,
      soRef: seed.soRef,
      proposalId: seed.proposalId ?? null,
      branchCode: defaultBranch(branches),
      deliveryAddress: cust?.address ?? '',
      date: today(),
      items: seed.items.map((si, idx) => ({
        ...EMPTY_ITEM,
        id: idx + 1,
        productName: si.productName,
        orderedQty: si.orderedQty,
        unit: si.unit || 'Nos',
        src: seed.soRef,      // from the proposal: product / unit stay as quoted
      })),
    })
    setFullPage(false)
    setShowForm(true)
    onSeedConsumed?.()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    const base = lists
      .filter(l => l.tenantId === tenantId)
      .filter(l => statusFilter === 'All' || l.status === statusFilter)
      .filter(l => customerFilter === 'All' || l.customerId === customerFilter)
      .filter(l => !dateFrom || l.date >= dateFrom)
      .filter(l => !dateTo   || l.date <= dateTo)
      .filter(l =>
        q === '' ||
        l.plNo.toLowerCase().includes(q) ||
        l.soRef.toLowerCase().includes(q) ||
        l.carrier.toLowerCase().includes(q) ||
        docPartyName('customer', l, customers, l.customerId, '').toLowerCase().includes(q)
      )
      .map(l => ({ ...l, customerName: docPartyName('customer', l, customers, l.customerId, '') }))
    return applySortFilter(base, sort as { col: string | null; dir: 'asc' | 'desc' }, (a, b) => b.id - a.id)
  }, [lists, search, statusFilter, customerFilter, dateFrom, dateTo, tenantId, customers, sort])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)
  const customerName = (id: number) => customers.find(c => c.id === id)?.name ?? '—'

  const dispatchedCount = filtered.filter(l => l.status === 'Dispatched').length
  const packedCount     = filtered.filter(l => l.status === 'Packed').length
  useEffect(() => {
    onCountsChange?.({ total: filtered.length, dispatched: dispatchedCount, packed: packedCount })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered.length, dispatchedCount, packedCount])

  // ── form helpers ──────────────────────────────────────────────────────────
  const openAdd = () => {
    setEditId(null)
    setCustQuery('')
    fe.reset()
    setForm({
      ...EMPTY_FORM,
      branchCode: defaultBranch(branches),
      date: today(),
    })
    setFullPage(false)
    setShowForm(true)
  }

  const openEdit = (l: PLDoc) => {
    setEditId(l.id)
    setCustQuery(docPartyName('customer', l, customers, l.customerId, ''))
    setForm({
      customerId: l.customerId, soRef: l.soRef, proposalId: l.proposalId ?? null,
      fromLocationId: l.fromLocationId ?? 0,
      date: l.date, branchCode: l.branchCode, deliveryAddress: l.deliveryAddress,
      carrier: l.carrier, trackingNo: l.trackingNo, status: l.status,
      items: l.items.map(i => ({ ...i })),
      packingNotes: l.packingNotes, notes: l.notes, internalNotes: l.internalNotes ?? '',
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

  const addItem = () => {
    setForm(p => ({
      ...p,
      items: [...p.items, { ...EMPTY_ITEM, id: (p.items.at(-1)?.id ?? 0) + 1 }],
    }))
  }

  const updateItem = (idx: number, field: keyof PLItem, value: string | number) => {
    setForm(p => ({
      ...p,
      // Lines from the proposal keep their product and unit
      items: p.items.map((it, i) => i !== idx || (fromSource(it) && LOCKED_FIELDS.has(field)) ? it : { ...it, [field]: value }),
    }))
  }

  const removeItem = (idx: number) => setForm(p => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))

  const formSummary = useMemo(() => ({
    totalPackedQty: form.items.reduce((s, i) => s + Number(i.packedQty), 0),
    totalWeightKg:  form.items.reduce((s, i) => s + (Number(i.weightKg) || 0), 0),
  }), [form.items])

  const handleSubmit = async () => {
    const filledItems = form.items.filter(i => i.productName.trim() !== '')
    if (!fe.validate({
      customerId: !form.customerId && 'Please select a customer.',
      date: !form.date && 'Date is required.',
      items: filledItems.length === 0 && 'Add at least one item with a product name.',
    })) return

    const cleanForm = { ...form, items: filledItems, fromLocationId: form.fromLocationId || null }
    const totals = {
      totalPackedQty: filledItems.reduce((s, i) => s + Number(i.packedQty), 0),
      totalWeightKg:  filledItems.reduce((s, i) => s + (Number(i.weightKg) || 0), 0),
    }
    setSaving(true)
    try {
      if (editId !== null) {
        const orig = lists.find(l => l.id === editId)
        const updated = await api.put<PLDoc>(`/sales-flow/packing-lists/${editId}`, { ...cleanForm, ...totals, tenantId })
        setLists(prev => prev.map(l => l.id === editId ? updated : l))
        onSuccess('Packing list updated')
        void logActivity({ tenantId, docType: 'packing-list', docId: updated.id, docNo: updated.plNo, action: 'updated',
          notes: buildDiff([
            ['Customer', customerName(orig?.customerId ?? 0), customerName(form.customerId)],
            ['Date', orig?.date, form.date],
            ['Status', orig?.status, form.status],
            ['Items', orig?.items?.length, filledItems.length],
          ]) || undefined,
        })
      } else {
        // Numbered on the server from the organisation's number series (Business Control → Number Series)
        const created = await api.post<PLDoc>('/sales-flow/packing-lists', { ...cleanForm, ...totals, plNo: undefined, tenantId })
        setLists(prev => [...prev, created])
        onSuccess(`${created.plNo} created`)
        void logActivity({ tenantId, docType: 'packing-list', docId: created.id, docNo: created.plNo, action: 'created',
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

  const createDeliveryVoucher = (pl: PLDoc) => {
    onNavigateToDelivery?.({
      customerId:      pl.customerId,
      plRef:           pl.plNo,
      plId:            pl.id,
      branchCode:      pl.branchCode,
      deliveryAddress: pl.deliveryAddress,
      notes:           `From ${pl.plNo}${pl.soRef ? ` · ${pl.soRef}` : ''}`,
      items:           withSource(pl.items.map((i, idx) => ({ id: idx + 1, productName: i.productName, qty: Number(i.packedQty) || Number(i.orderedQty), unit: i.unit, remarks: i.remarks })), pl.plNo),
    })
  }

  const handleDelete = async (l: PLDoc) => {
    try {
      await api.delete(`/sales-flow/packing-lists/${l.id}`)
      setLists(prev => prev.filter(x => x.id !== l.id))
      onSuccess(`${l.plNo} deleted`)
      void logActivity({ tenantId, docType: 'packing-list', docId: l.id, docNo: l.plNo, action: 'deleted' })
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  /** Restore a deleted document (Show Deleted): it is back in the list; the server and this log record the restore */
  const handleRestore = async (l: { id: number; plNo: string }) => {
    try {
      await api.patch(`/sales-flow/packing-lists/${l.id}/restore`, {})
      setLists(prev => prev.filter(x => x.id !== l.id))
      onSuccess(`${l.plNo} restored`)
      void logActivity({ tenantId, docType: 'packing-list', docId: l.id, docNo: l.plNo, action: 'restored' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }


  const handleStatus = async (l: PLDoc, status: PLStatus) => {
    try {
      const updated = await api.patch<PLDoc>(`/sales-flow/packing-lists/${l.id}/status`, { status })
      setLists(prev => prev.map(x => x.id === l.id ? updated : x))
      onSuccess(`${l.plNo} → ${status}`)
      void logActivity({ tenantId, docType: 'packing-list', docId: l.id, docNo: l.plNo, action: 'status_changed', notes: `${l.status} → ${status}` })
      // When transitioning to Dispatched, open pre-filled Delivery form
      if (status === 'Dispatched' && l.status !== 'Dispatched') {
        createDeliveryVoucher(updated)
      }
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  const statusBadge = (s: PLStatus) => {
    const cls = s === 'Dispatched' ? 'badge badge-ok' : s === 'Packed' ? 'badge badge-info' : s === 'Cancelled' ? 'badge badge-off' : 'badge'
    const icon = s === 'Dispatched' ? <Truck size={10}/> : <Package size={10}/>
    return <span className={cls} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>{icon}{s}</span>
  }

  const buildPdf = (l: PLDoc): PdfDocData => ({
    type: 'packing-list',
    docNo: l.plNo, date: l.date, status: l.status,
    customerName: docPartyName('customer', l, customers, l.customerId, '—'),
    partySnapshot: snapOf(l),
    branchCode: l.branchCode,
    soRef: l.soRef, carrier: l.carrier, trackingNo: l.trackingNo,
    deliveryAddress: l.deliveryAddress, packingNotes: l.packingNotes,
    totalPackedQty: l.totalPackedQty, totalWeightKg: l.totalWeightKg,
    notes: l.notes,
    items: (Array.isArray(l.items) ? l.items : []).map((it, i) => ({
      no: i + 1, name: it.productName, orderedQty: it.orderedQty, packedQty: it.packedQty,
      unit: it.unit, weightKg: it.weightKg, remarks: it.remarks,
    })),
  })

  // ── render ────────────────────────────────────────────────────────────────
  // "+ Add customer" in the customer search: a short form, then the new customer is selected here
  const quickCust = useQuickCustomer(tenantCustomers, id => { handleCustomerChange(id); fe.clear('customerId') }, tenantId)
  const quickProduct = useQuickProduct(tenantId, 'a packing list')

  return (
    <div>
      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search PL No., ref. no., carrier or customer…" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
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
        <select className="coa-filter-select" value={statusFilter} onChange={e => { setStatus(e.target.value as PLStatus | 'All'); setPage(1) }}>
          <option value="All">All Statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <SearchSelect className="coa-filter-select" style={{ minWidth: 200 }} emptyLabel="All Customers" value={customerFilter === 'All' ? '' : customerFilter} onChange={v => { setCustomer(v === '' ? 'All' : Number(v)); setPage(1) }} options={tenantCustomers.map(c => ({ value: c.id, label: c.name, hint: c.code }))}/>
        <button
          className="coa-btn-outline"
          style={{ flexShrink: 0, color: showDeleted ? '#dc2626' : '#64748b', borderColor: showDeleted ? '#fca5a5' : '#e2e8f0', background: showDeleted ? '#fef2f2' : undefined }}
          onClick={() => { setShowDeleted(v => !v); setPage(1) }}
        >
          <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
        </button>
        {canBulkDelete && canWrite && !showDeleted && (
          <BulkDeleteDocs path="sales-flow/packing-lists" ids={filtered.map(d => d.id)} noun="packing list" plural="packing lists" filtered={filtered.length !== lists.length}
            onDone={() => loadLists(false)} onSuccess={onSuccess} onError={onError}/>
        )}
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> New Packing List</button>}
      </div>

      {/* Table */}
      <SalesTable>
        <thead>
          <tr>
            <SortTh col="plNo"         label="Packing list · Customer" sort={sort} onSort={onSort} className="sl-c-doc"/>
            <SortTh col="date"         label="Date"         sort={sort} onSort={onSort} className="sl-c-date"/>
            <th className="sl-c-text">Ship to</th>
            <th className="sl-c-items">Items</th>
            <th className="sl-c-num">Weight (kg)</th>
            <SortTh col="status" label="Status" sort={sort} onSort={onSort} className="sl-c-status" align="center"/>
            {canWrite && <th className="sl-c-actions">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 && (
            <EmptyRow colSpan={canWrite ? 7 : 6} loading={loading}>No packing lists found. Click "New Packing List" to create one.</EmptyRow>
          )}
          {paged.map(l => {
            const isDeleted = !!l.deletedAt
            const ref = [l.soRef, l.carrier].filter(Boolean).join(' · ')
            return (
              <SalesRow key={l.id} deleted={isDeleted} onOpen={() => setShowDetail(l)}>
                <DocCell party={docPartyName('customer', l, customers, l.customerId, '—')} partyDeleted={goneCustomers.has(Number(l.customerId)) && 'customer'} no={l.plNo} branch={branchOf(l)} deleted={isDeleted} sub={ref || 'No reference'}/>
                <DateCell date={l.date}/>
                <TextCell text={l.deliveryAddress}/>
                <ItemsCell count={l.items.length}/>
                <NumCell>{Number(l.totalWeightKg) ? Number(l.totalWeightKg).toFixed(2) : <span className="sl-muted">—</span>}</NumCell>
                <StatusCell status={l.status} options={statusOptions('packingList', l.status)} onChange={s => handleStatus(l, s)} editable={canWrite && !isDeleted}/>
                {canWrite && (
                  <ActionsCell>
                    {isDeleted ? (
                      <>
                        <RowAction icon={<RotateCcw size={13}/>} label="Restore" tone="accent" onClick={() => void handleRestore(l)}/>
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(l)}/>
                      </>
                    ) : (
                      <>
                        {l.status !== 'Cancelled' && <RowAction icon={<Truck size={13}/>} label="Create delivery voucher" tone="accent" onClick={() => createDeliveryVoucher(l)}/>}
                        {!isLocked('packingList', l.status) && <RowAction icon={<Pencil size={13}/>} label="Edit" tone="primary" onClick={() => openEdit(l)}/>}
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(l)}/>
                        {canDelete('packingList', l.status) && <RowAction icon={<Trash2 size={13}/>} label="Delete" tone="danger" onClick={() => setConfirmDelete(l)}/>}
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
          Page {page} of {totalPages} · {filtered.length} packing list{filtered.length !== 1 ? 's' : ''}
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
        const l = showDetail

        const detailBody = (
          <div className="coa-modal-body">
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569' }}>
              {statusBadge(l.status)}
              <span><strong>Date:</strong> {new Date(l.date).toLocaleDateString('en-IN')}</span>
              {l.branchCode && <span className="branch-meta"><strong>Branch:</strong> <BranchTag code={l.branchCode} always/></span>}
              {l.soRef && <span><strong>Ref:</strong> {l.soRef}</span>}
              {l.fromLocationId ? <span><strong>Warehouse:</strong> {locations.find(loc => loc.id === l.fromLocationId)?.name ?? l.fromLocationId}</span> : null}
              {l.carrier && <span><strong>Carrier:</strong> {l.carrier}</span>}
              {l.trackingNo && <span><strong>Tracking:</strong> {l.trackingNo}</span>}
            </div>
            {l.deliveryAddress && (
              <div style={{ marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569' }}>
                <strong>Delivery Address:</strong> {l.deliveryAddress}
              </div>
            )}
            <div className="coa-table-wrap">
              <table className="coa-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="coa-th-right">Ordered Qty</th>
                    <th className="coa-th-right">Packed Qty</th>
                    <th>Unit</th>
                    <th className="coa-th-right">Weight (kg)</th>
                    <th>Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {l.items.map(i => (
                    <tr key={i.id}>
                      <td>{i.productName}</td>
                      <td className="coa-bal">{i.orderedQty}</td>
                      <td className="coa-bal">{i.packedQty}</td>
                      <td>{i.unit}</td>
                      <td className="coa-bal">{(Number(i.weightKg) || 0).toFixed(2)}</td>
                      <td style={{ fontSize: '0.78rem', color: '#64748b' }}>{i.remarks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', gap: '1.5rem', justifyContent: 'flex-end', marginTop: '0.6rem', fontSize: '0.83rem', color: '#475569' }}>
              <span>Total Packed: <strong style={{ color: '#1e293b' }}>{l.totalPackedQty}</strong></span>
              <span>Total Weight: <strong style={{ color: '#1e293b' }}>{(Number(l.totalWeightKg) || 0).toFixed(2)} kg</strong></span>
            </div>
            {l.packingNotes && (
              <div style={{ marginTop: '0.75rem', padding: '0.6rem 0.8rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.78rem', color: '#64748b', borderLeft: '3px solid #e2e8f0' }}>
                <strong style={{ display: 'block', marginBottom: '0.2rem', color: '#475569' }}>Packing Notes</strong>
                {l.packingNotes}
              </div>
            )}
            {l.notes && (
              <p style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: '#64748b', fontStyle: 'italic' }}>{l.notes}</p>
            )}
            <InternalNotesView text={l.internalNotes}/>
          </div>
        )

        const detailFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeDetail}>Close</button>
            <button className="coa-btn-outline" style={{ color: '#7c3aed', borderColor: '#7c3aed' }} onClick={() => setLogDoc(l)}>
              <Clock size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View Logs
            </button>
            <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }} onClick={() => setPdfDoc(buildPdf(l))}>
              <Printer size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View PDF
            </button>
            {canWrite && l.status !== 'Cancelled' && (
              <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }} onClick={() => { createDeliveryVoucher(l); closeDetail() }}>
                <FileText size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Create Delivery
              </button>
            )}
            {canWrite && !l.deletedAt && canDelete('packingList', l.status) && <button className="coa-btn-danger" onClick={() => { setConfirmDelete(l); closeDetail() }}><Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Delete</button>}
            {canWrite && !isLocked('packingList', l.status) && <button className="coa-btn-primary" onClick={() => { openEdit(l); closeDetail() }}>Edit</button>}
            {canWrite && isLocked('packingList', l.status) && <span className="sl-locked-note" title={lockedReason('packingList', l.status)}>Locked · {l.status}</span>}
          </div>
        )

        if (detailFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeDetail}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{l.plNo} — {docPartyName('customer', l, customers, l.customerId, '—')}{goneCustomers.has(Number(l.customerId)) && <DeletedPartyMark kind="customer"/>}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setDetailFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{detailBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{detailFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(760px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{l.plNo} — {docPartyName('customer', l, customers, l.customerId, '—')}{goneCustomers.has(Number(l.customerId)) && <DeletedPartyMark kind="customer"/>}</h4>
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
            <h4 className="coa-form-title">{editId ? 'Edit Packing List' : 'New Packing List'}</h4>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <button className="coa-modal-close" title={fullPage ? 'Back to modal' : 'Open in full page'} onClick={() => setFullPage(p => !p)}>
                {fullPage ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}
              </button>
              <button className="coa-modal-close" onClick={closeForm}><X size={15}/></button>
            </div>
          </div>
        )

        const formBody = (
          <div className="coa-modal-body">
            {/* Header fields */}
            <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span>Customer <span className="req">*</span></span>
                <SearchCombo
                  options={tenantCustomers.map(c => ({ id: c.id, primary: c.name, secondary: c.code }))}
                  value={custQuery}
                  onChange={(v) => { setCustQuery(v); if (fe.errors.customerId) fe.clear('customerId') }}
                  onSelect={(opt) => { handleCustomerChange(opt.id as number); fe.clear('customerId') }}
                  selectedId={form.customerId || null}
                  strict onClear={() => setForm(p => ({ ...p, customerId: 0 }))}
                  onCreate={quickCust.onCreate} createLabel={t => `Add customer “${t}”`}
                  placeholder="Type to search customer..."
                  hasError={!!fe.errors.customerId}
                />
                <FieldError msg={fe.errors.customerId}/>
              </label>
              {multiBranch() && (<label>
                Branch
                <select disabled={!canPickBranch()} value={form.branchCode} onChange={e => setForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.filter(b => b.tenantId === tenantId).map(b => <option key={b.code} value={b.code}>{b.code} – {b.name}</option>)}
                </select>
              </label>)}
              <label>
                Date <span className="req">*</span>
                <input className={fe.cls('date')} type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
              <FieldError msg={fe.errors.date}/></label>
              <label>
                Status
                <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as PLStatus }))}>
                  {formStatusOptions('packingList', editId !== null ? lists.find(x => x.id === editId)?.status : undefined).map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label>
                Reference No.
                <input maxLength={40} type="text" placeholder="e.g. SP-0001, SO-0001, INV-0001" value={form.soRef} onChange={e => setForm(p => ({ ...p, soRef: e.target.value }))}/>
              </label>
              <label>
                Dispatch From (Warehouse)
                <select value={form.fromLocationId} onChange={e => setForm(p => ({ ...p, fromLocationId: Number(e.target.value) }))}>
                  <option value={0}>— Not selected —</option>
                  {locations.filter(l => l.tenantId === tenantId && l.status === 'Active').map(l => (
                    <option key={l.id} value={l.id}>{l.code} – {l.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Carrier / Transporter
                <input maxLength={80} type="text" placeholder="e.g. FedEx, BlueDart" value={form.carrier} onChange={e => setForm(p => ({ ...p, carrier: e.target.value }))}/>
              </label>
              <label>
                Tracking No.
                <input maxLength={80} type="text" placeholder="AWB / Docket No." value={form.trackingNo} onChange={e => setForm(p => ({ ...p, trackingNo: e.target.value }))}/>
              </label>
              <label className="coa-form-full">
                Delivery Address
                <textarea maxLength={2000} rows={2} placeholder="Full delivery address…" value={form.deliveryAddress} onChange={e => setForm(p => ({ ...p, deliveryAddress: e.target.value }))}/>
              </label>
            </div>

            {/* Line Items */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.75rem 0 0.3rem' }}>
              <strong style={{ fontSize: '0.82rem', color: '#0f172a' }}>Packed Items <span className="req">*</span></strong>
              <button className="coa-btn-outline" onClick={() => { addItem(); fe.clear('items') }}><Plus size={12}/> Add Item</button>
            </div>

            {form.items.length === 0 && (
              <p style={{ fontSize: '0.8rem', color: fe.errors.items ? '#ef4444' : '#94a3b8', textAlign: 'center', padding: '0.75rem', border: fe.errors.items ? '1px solid #fca5a5' : '1px dashed #e2e8f0', borderRadius: 6 }}>No items yet. Click "Add Item".</p>
            )}
            <FieldError msg={fe.errors.items}/>

            {form.items.length > 0 && (
              <>
                {/* Column headers */}
                <div className="po-item-row" style={{ fontWeight: 600, fontSize: '0.74rem', color: '#64748b', background: '#f8fafc', border: 'none', borderRadius: '4px 4px 0 0', padding: '0.3rem 0.4rem', marginBottom: '0.2rem' }}>
                  <span style={{ flex: '2 1 160px', minWidth: 0 }}>Product Name</span>
                  <span style={{ flex: '1 0 60px', minWidth: 0, textAlign: 'right' }}>Ord. Qty</span>
                  <span style={{ flex: '1 0 60px', minWidth: 0, textAlign: 'right' }}>Packed Qty</span>
                  <span style={{ flex: '0 0 58px', minWidth: 0 }}>Unit</span>
                  <span style={{ flex: '0 0 58px', minWidth: 0, textAlign: 'right' }}>Wt (kg)</span>
                  <span style={{ flex: '1 0 80px', minWidth: 0 }}>Remarks</span>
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
                        onChange={(v) => updateItem(idx, 'productName', v)}
                        onSelect={(opt) => {
                          const match = tenantProducts.find(p => p.id === opt.id)
                          updateItem(idx, 'productName', opt.primary)
                          if (match) updateItem(idx, 'unit', match.unit)
                        }}
                        placeholder="Product name"
                        inputClassName="po-item-input wide"
                        wrapperStyle={{ flex: '2 1 160px', minWidth: 0 }}
                       onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/>
                    )}
                    <input className="po-item-input narrow" style={{ flex: '1 0 60px', textAlign: 'right' }} type="number" min={0} placeholder="Ord." value={it.orderedQty} onChange={e => updateItem(idx, 'orderedQty', Number(e.target.value))}/>
                    <input className="po-item-input narrow" style={{ flex: '1 0 60px', textAlign: 'right' }} type="number" min={0} placeholder="Packed" value={it.packedQty} onChange={e => updateItem(idx, 'packedQty', Number(e.target.value))}/>
                    <input readOnly={fromSource(it)} title={fromSource(it) ? lockedTip(it) : undefined} maxLength={20} className={`po-item-input narrow${fromSource(it) ? ' is-locked' : ''}`} style={{ flex: '0 0 58px' }} placeholder="Unit" value={it.unit} onChange={e => updateItem(idx, 'unit', e.target.value)}/>
                    <input className="po-item-input narrow" style={{ flex: '0 0 58px', textAlign: 'right' }} type="number" min={0} step="0.01" placeholder="kg" value={it.weightKg} onChange={e => updateItem(idx, 'weightKg', Number(e.target.value))}/>
                    <input maxLength={2000} className="po-item-input wide" style={{ flex: '1 0 80px' }} placeholder="Remarks" value={it.remarks} onChange={e => updateItem(idx, 'remarks', e.target.value)}/>
                    <button className="coa-btn-edit" style={{ color: '#dc2626', flexShrink: 0 }} onClick={() => removeItem(idx)}><X size={12}/></button>
                  </div>
                ))}

                {/* Summary row */}
                <div style={{ display: 'flex', gap: '1.5rem', justifyContent: 'flex-end', marginTop: '0.4rem', fontSize: '0.83rem', color: '#475569' }}>
                  <span>Total Packed Qty: <strong style={{ color: '#1e293b' }}>{formSummary.totalPackedQty}</strong></span>
                  <span>Total Weight: <strong style={{ color: '#1e293b' }}>{formSummary.totalWeightKg.toFixed(2)} kg</strong></span>
                </div>
              </>
            )}

            {/* Notes */}
            <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr', marginTop: '0.75rem' }}>
              <label>
                Packing Notes
                <textarea maxLength={2000} rows={2} placeholder="Special packing instructions, handling notes…" value={form.packingNotes} onChange={e => setForm(p => ({ ...p, packingNotes: e.target.value }))}/>
              </label>
              <label>
                Internal Notes
                <textarea maxLength={2000} rows={2} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}/>
              </label>
              <InternalNotesField party="customer" value={form.internalNotes ?? ''} onChange={v => setForm(p => ({ ...p, internalNotes: v }))}/>
            </div>
          </div>
        )

        const formFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeForm} disabled={saving}>Cancel</button>
            <button className="coa-btn-primary" onClick={handleSubmit} disabled={saving}>{saving ? 'Saving…' : editId ? 'Save Changes' : 'Create Packing List'}</button>
          </div>
        )

        if (fullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{editId ? 'Edit Packing List' : 'New Packing List'}</h4>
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
            <div className="coa-modal" style={{ width: 'min(800px,95vw)' }} onClick={e => e.stopPropagation()}>
              {formHeader}
              {formBody}
              {formFooter}
            </div>
          </div>
        )
      })()}

      {pdfDoc && <SalesPdfViewer doc={pdfDoc} onClose={() => setPdfDoc(null)} />}
      {logDoc && <ActivityLogViewer docType="packing-list" docId={logDoc.id} docNo={logDoc.plNo} onClose={() => setLogDoc(null)} />}

      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete Packing List</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{confirmDelete.plNo}</strong>? This action cannot be undone.</p>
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
