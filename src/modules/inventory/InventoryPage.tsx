import { Fragment, useState, useMemo, useEffect } from 'react'
import {
  ArrowRightLeft, ClipboardList, Plus, Search, Check, X,
  Package, CalendarDays, Clock,
  Maximize2, Minimize2, ArrowLeft, ChevronDown, ChevronRight, ChevronLeft,
} from 'lucide-react'

function pageNums(cur: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const left  = Math.max(2, cur - 1)
  const right = Math.min(total - 1, cur + 1)
  const pages: (number | '…')[] = [1]
  if (left > 2) pages.push('…')
  for (let i = left; i <= right; i++) pages.push(i)
  if (right < total - 1) pages.push('…')
  pages.push(total)
  return pages
}
import type {
  InventoryData,
  StockAdjustmentItem, MovementType, AdjustmentReason, ValuationMethod,
} from '../../types'
import type { Product, StockMovement } from '../../types'
import StockLedger from '../shared/StockLedger'
import * as InventoryService from '../../services/inventory.service'
import { api } from '../../services/api'
import { logActivity, buildSummary } from '../../services/activity-log'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import SearchCombo from '../shared/SearchCombo'
import { useTableSort, applySortFilter, SortTh, usePageSize, RowsSelect } from '../shared/tableUtils'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { defaultBranch, multiBranch } from '../../services/branchScope'
import { RecordInternalNotes } from '../shared/InternalNotes'
import { useQuickProduct } from '../shared/QuickProduct'
import { stockByBin, binsOfProduct, binPath, binLocation, binLabel } from '../../services/binStock'
import { qtyProps } from '../../services/units'

type Tab = 'stocks' | 'movements' | 'adjustments' | 'valuation'


const MOVEMENT_TYPES: MovementType[] = [
  'Purchase Receipt','Sales Delivery','Transfer In','Transfer Out',
  'Opening Stock','Adjustment In','Adjustment Out','Production In','Production Out','Purchase Return','Sales Return',
]
/**
 * Movements that can be entered by hand — the rest come from GRNs, invoices, deliveries, credit / debit
 * notes and adjustments. A Transfer is saved as a Transfer Out + Transfer In pair, so total stock is unchanged.
 */
type ManualMovementType = 'Opening Stock' | 'Transfer' | 'Production In' | 'Production Out'
const MANUAL_MOVEMENT_TYPES: ManualMovementType[] = ['Opening Stock', 'Transfer', 'Production In', 'Production Out']
const MANUAL_HINT: Record<ManualMovementType, string> = {
  'Opening Stock':  'Adds stock the business already had before it started using the system.',
  Transfer:         'Moves goods from one location to another — total stock does not change.',
  'Production In':  'Adds finished goods made outside a work order.',
  'Production Out': 'Takes out materials used up outside a work order.',
}
const ADJ_REASONS: AdjustmentReason[] = [
  'Physical Count','Damage / Expiry','Theft / Loss','Correction','Opening Balance','Other',
]
const VALUATION_METHODS: ValuationMethod[] = ['FIFO','Weighted Average','Standard Cost']

const MOVTYPE_COLOR: Record<string, string> = {
  'Purchase Receipt': '#10b981',
  'Sales Delivery':   '#3b82f6',
  'Transfer In':      '#8b5cf6',
  'Transfer Out':     '#f59e0b',
  'Opening Stock':    '#6366f1',
  'Adjustment In':    '#22c55e',
  'Adjustment Out':   '#ef4444',
  'Production In':    '#009970',
  'Production Out':   '#f97316',
  'Purchase Return':  '#e11d48',
  'Sales Return':     '#0ea5e9',
}

const ADJSTATUS_COLOR: Record<string, string> = {
  Draft:    '#94a3b8',
  Posted:   '#10b981',
  Rejected: '#ef4444',
}

interface Props {
  data: InventoryData
  products: Product[]
  onUpdate: (d: InventoryData) => void
  /** Re-load movements, adjustments and product stock from the server (after it changed them) */
  onReload: () => Promise<void>
  canWrite: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  activeTab?: Tab
  onTabChange?: (tab: string) => void
  onGoToProducts?: () => void
  /** Open this product's stock detail (e.g. "Open in Inventory" from the product view) */
  focusProductId?: number | null
  onFocusConsumed?: () => void
}


type MovementForm = {
  date: string; type: ManualMovementType; productId: number
  qty: number; unitCost: number; fromLocationId: number | null
  toLocationId: number | null; referenceNo: string; branchCode: string; notes: string
  /** A transfer between bins (of one store or two); none = the product's home bin / where the goods are */
  fromBinId?: number | null; toBinId?: number | null
}

export default function InventoryPage({ data, products, onUpdate, onReload, canWrite, tenantId, onError, onSuccess, activeTab: activeTabProp, onGoToProducts, focusProductId, onFocusConsumed }: Props) {
  const quickProduct = useQuickProduct(tenantId, 'a stock movement')
  const [pageSize, setPageSize] = usePageSize()
  const [tab, setTabInternal] = useState<Tab>(activeTabProp ?? 'stocks')

  // Sync when parent changes activeTab (e.g. sidebar flyout click)
  useEffect(() => {
    if (activeTabProp) setTabInternal(activeTabProp)
  }, [activeTabProp])
  const [movSearch, setMovSearch] = useState('')
  const [movTypeFilter, setMovTypeFilter] = useState('')
  const [movDateFrom, setMovDateFrom] = useState('')
  const [movDateTo,   setMovDateTo]   = useState('')
  const [adjSearch, setAdjSearch] = useState('')
  const [adjStatusFilter, setAdjStatusFilter] = useState('')
  const [adjDateFrom, setAdjDateFrom] = useState('')
  const [adjDateTo,   setAdjDateTo]   = useState('')
  const [logAdj, setLogAdj] = useState<{ id: number; adjNo: string } | null>(null)
  const [valSearch, setValSearch] = useState('')
  const [valStatusFilter, setValStatusFilter] = useState('')
  const [selectedStockId, setSelectedStockId] = useState<number | null>(null)
  const [detailFullPage, setDetailFullPage] = useState(false)
  const [detailTab, setDetailTab] = useState<'movements' | 'adjustments' | 'valuation'>('movements')
  const [detailMovSearch, setDetailMovSearch] = useState('')
  const [detailMovTypeFilter, setDetailMovTypeFilter] = useState('')
  const [detailAdjSearch, setDetailAdjSearch] = useState('')
  useEffect(() => {
    if (!focusProductId) return
    setTabInternal('stocks'); setSelectedStockId(focusProductId); setDetailTab('movements')
    setDetailMovSearch(''); setDetailMovTypeFilter(''); setDetailAdjSearch('')
    onFocusConsumed?.()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusProductId])

  // movement form
  const [showMovForm, setShowMovForm] = useState(false)
  const [movFullPage, setMovFullPage] = useState(false)
  const [movProductQuery, setMovProductQuery] = useState('')
  const [movForm, setMovForm] = useState<MovementForm>({
    date: localToday(),
    type: 'Opening Stock', productId: products[0]?.id ?? 0,
    qty: 0, unitCost: 0, fromLocationId: null, toLocationId: null,
    referenceNo: '', branchCode: '', notes: '', fromBinId: null, toBinId: null,
  })
  const movFe = useFieldErrors(movForm)
  // Where each product's stock is: every movement is in a bin
  const binStock = useMemo(() => stockByBin(data.movements), [data.movements])
  const productBins = useMemo(() => binsOfProduct(binStock), [binStock])
  const binName = (id: number | null | undefined) => data.bins.find(b => b.id === id)?.name ?? ''
  /** Bins of a location (all, when none is chosen) for the transfer form */
  const binsIn = (loc: number | null) => data.bins.filter(b => b.status === 'Active' && (!loc || binLocation(data, b.id) === loc))

  // adjustment form
  const [showAdjForm, setShowAdjForm] = useState(false)
  const [adjFullPage, setAdjFullPage] = useState(false)
  const [adjForm, setAdjForm] = useState({
    date: localToday(),
    locationId: data.locations[0]?.id ?? 0,
    reason: 'Physical Count' as AdjustmentReason,
    notes: '',
    branchCode: defaultBranch(),
    items: [] as StockAdjustmentItem[],
  })
  const adjFe = useFieldErrors(adjForm)
  const [adjSearchProduct, setAdjSearchProduct] = useState('')
  const [expandedAdjId, setExpandedAdjId] = useState<number | null>(null)
  const [page, setPage] = useState(1)

  const valRows = useMemo(() => InventoryService.computeValuation(products, data.movements), [products, data.movements])
  const lastMovByProduct = useMemo(() => {
    const map = new Map<number, string>()
    for (const m of data.movements) {
      const prev = map.get(m.productId)
      if (!prev || m.date > prev) map.set(m.productId, m.date)
    }
    return map
  }, [data.movements])

  // ── Movement helpers ──────────────────────────────────────────────────────
  const saveMovement = async () => {
    const prod = products.find(p => p.id === movForm.productId)
    if (!movFe.validate({
      date:      !movForm.date && 'Date is required.',
      productId: !prod && 'Select a product.',
      qty:       !(movForm.qty > 0) && 'Quantity must be greater than 0.',
      unitCost:  movForm.unitCost < 0 && 'Unit cost cannot be negative.',
      fromLocationId: movForm.type === 'Transfer' && !movForm.fromLocationId && 'Choose where the goods leave from.',
      toLocationId:   movForm.type === 'Transfer' && (!movForm.toLocationId ? 'Choose where the goods go.'
        : movForm.toLocationId === movForm.fromLocationId && (!movForm.fromBinId || !movForm.toBinId || movForm.fromBinId === movForm.toBinId)
          && 'Choose a different location, or two different bins of it.'),
    }) || !prod) return
    try {
      const saved = await api.post<{ movNo: string }>('/inventory/movements', { ...movForm, productCode: prod.code, productName: prod.name, unit: prod.unit })
      await onReload()
      onSuccess(`${saved.movNo} recorded — stock updated`)
    } catch (err) { onError(err instanceof Error ? err.message : String(err)); return }
    setShowMovForm(false)
    movFe.reset()
  }

  // ── Adjustment helpers ────────────────────────────────────────────────────
  const addAdjItem = (prod: Product) => {
    if (adjForm.items.some(i => i.productId === prod.id)) return
    const item = InventoryService.buildAdjustmentItem(prod, prod.stockQty)
    setAdjForm(f => ({ ...f, items: [...f.items, item] }))
  }
  const updateAdjItemPhysical = (productId: number, physicalQty: number) => {
    setAdjForm(f => ({
      ...f,
      items: f.items.map(i => {
        if (i.productId !== productId) return i
        const variance = physicalQty - i.systemQty
        return { ...i, physicalQty, variance, varianceCost: variance * i.unitCost }
      }),
    }))
  }
  const removeAdjItem = (productId: number) => {
    setAdjForm(f => ({ ...f, items: f.items.filter(i => i.productId !== productId) }))
  }
  const saveAdj = async () => {
    if (!adjFe.validate({
      date:       !adjForm.date && 'Date is required.',
      locationId: data.locations.length > 0 && !adjForm.locationId && 'Location is required.',
      items:      adjForm.items.length === 0 && 'Add at least one product.',
    })) return
    const result = InventoryService.addAdjustment(data, {
      ...adjForm,
      status: 'Draft',
      tenantId,
    })
    if (!result.ok) { onError(result.error); return }
    const draft = result.data.adjustments[0]
    let created: { id: number; adjNo: string } | null = null
    try {
      const { id: _localId, ...body } = draft
      created = await api.post<{ id: number; adjNo: string }>('/inventory/adjustments', body)
      await onReload()
    } catch (err) { onError(err instanceof Error ? err.message : String(err)); return }
    if (created) {
      void logActivity({ tenantId, docType: 'stock-adjustment', docId: created.id, docNo: created.adjNo, action: 'created',
        notes: buildSummary([['Reason', adjForm.reason], ['Date', adjForm.date], ['Items', adjForm.items.length]]) })
    }
    onSuccess('Stock adjustment created as Draft')
    setShowAdjForm(false)
    setAdjForm({ date: localToday(), locationId: data.locations[0]?.id ?? 0, reason: 'Physical Count', notes: '', branchCode: defaultBranch(), items: [] })
  }
  /** Draft → Posted (server moves the stock and books the value) or → Rejected */
  const setAdjStatus = async (id: number, status: 'Posted' | 'Rejected') => {
    const adj = data.adjustments.find(a => a.id === id)
    if (!adj) return false
    try {
      await api.put(`/inventory/adjustments/${id}`, { ...adj, status })
      await onReload()
      return true
    } catch (err) { onError(err instanceof Error ? err.message : String(err)); return false }
  }
  const postAdj = async (id: number) => {
    const adj = data.adjustments.find(a => a.id === id)
    if (adj?.status !== 'Draft') { onError('Only Draft adjustments can be posted'); return }
    if (!await setAdjStatus(id, 'Posted')) return
    if (adj) void logActivity({ tenantId, docType: 'stock-adjustment', docId: id, docNo: adj.adjNo, action: 'status_changed',
      notes: buildSummary([['Status', 'Draft → Posted']]) })
    onSuccess(`${adj.adjNo} posted — stock updated`)
  }
  const rejectAdj = async (id: number) => {
    const adj = data.adjustments.find(a => a.id === id)
    if (adj?.status !== 'Draft') { onError('Only Draft adjustments can be rejected'); return }
    if (!await setAdjStatus(id, 'Rejected')) return
    if (adj) void logActivity({ tenantId, docType: 'stock-adjustment', docId: id, docNo: adj.adjNo, action: 'status_changed',
      notes: buildSummary([['Status', 'Draft → Rejected']]) })
    onSuccess('Adjustment rejected')
  }

  // ── Filtered data ─────────────────────────────────────────────────────────
  useEffect(() => { setPage(1) }, [tab, movSearch, movTypeFilter, movDateFrom, movDateTo, adjSearch, adjStatusFilter, adjDateFrom, adjDateTo, valSearch, valStatusFilter])

  const { sort: stockSort, onSort: onStockSort } = useTableSort<'productCode'|'productName'|'stockQty'|'reorderLevel'|'avgCost'|'totalValue'|'status'>('productCode', 'asc')
  const { sort: movSort,   onSort: onMovSort   } = useTableSort<'movNo'|'date'|'type'|'productName'|'qty'|'unitCost'|'totalCost'>('date', 'desc')
  const { sort: adjSort,   onSort: onAdjSort   } = useTableSort<'adjNo'|'date'|'reason'|'status'>('date', 'desc')
  const { sort: valSort,   onSort: onValSort   } = useTableSort<'productCode'|'productName'|'stockQty'|'reorderLevel'|'avgCost'|'totalValue'|'unitsSold'|'cogsAmount'|'status'>('productCode', 'asc')

  const filteredMovs = data.movements.filter(m => {
    const matchSearch = !movSearch || m.productName.toLowerCase().includes(movSearch.toLowerCase()) || m.movNo.toLowerCase().includes(movSearch.toLowerCase()) || m.referenceNo.toLowerCase().includes(movSearch.toLowerCase())
    const matchType   = !movTypeFilter || m.type === movTypeFilter
    const matchFrom   = !movDateFrom  || m.date >= movDateFrom
    const matchTo     = !movDateTo    || m.date <= movDateTo
    return matchSearch && matchType && matchFrom && matchTo
  }).slice()

  const filteredAdjs = data.adjustments.filter(a => {
    const matchSearch = !adjSearch || a.adjNo.toLowerCase().includes(adjSearch.toLowerCase())
    const matchStatus = !adjStatusFilter || a.status === adjStatusFilter
    const matchFrom   = !adjDateFrom  || a.date >= adjDateFrom
    const matchTo     = !adjDateTo    || a.date <= adjDateTo
    return matchSearch && matchStatus && matchFrom && matchTo
  }).slice()

  const filteredValRows = valRows.filter(r => {
    const matchSearch = !valSearch || r.productName.toLowerCase().includes(valSearch.toLowerCase()) || r.productCode.toLowerCase().includes(valSearch.toLowerCase())
    const matchStatus = !valStatusFilter || r.status === valStatusFilter
    return matchSearch && matchStatus
  })

  const sortedMovs          = applySortFilter(filteredMovs, movSort, (a, b) => b.date.localeCompare(a.date))
  const sortedAdjs          = applySortFilter(filteredAdjs, adjSort, (a, b) => b.date.localeCompare(a.date))
  const sortedValRowsStocks = applySortFilter(filteredValRows, stockSort, (a, b) => a.productCode.localeCompare(b.productCode))
  const sortedValRows       = applySortFilter(filteredValRows, valSort,   (a, b) => a.productCode.localeCompare(b.productCode))

  const activeCount = tab === 'stocks' ? filteredValRows.length : tab === 'movements' ? filteredMovs.length : tab === 'adjustments' ? filteredAdjs.length : filteredValRows.length
  const totalPages = Math.max(1, Math.ceil(activeCount / pageSize))
  const pagedValRowsStocks = useMemo(() => sortedValRowsStocks.slice((page - 1) * pageSize, page * pageSize), [sortedValRowsStocks, page, pageSize])
  const pagedMovs          = useMemo(() => sortedMovs.slice((page - 1) * pageSize, page * pageSize),          [sortedMovs, page, pageSize])
  const pagedAdjs          = useMemo(() => sortedAdjs.slice((page - 1) * pageSize, page * pageSize),          [sortedAdjs, page, pageSize])
  const pagedValRows       = useMemo(() => sortedValRows.slice((page - 1) * pageSize, page * pageSize),       [sortedValRows, page, pageSize])

  const paginationBar = (label: string) => (
    <div className="coa-pagination">
      <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
      <span className="coa-pagination-info">Page {page} of {totalPages} · {activeCount} {label}{activeCount !== 1 ? 's' : ''}</span>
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
  )

  const locName = (id: number | null) => id ? (data.locations.find(l => l.id === id)?.name ?? '—') : '—'

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="coa-page">
      {/* Tab bar */}

      {products.filter(p => p.tenantId === tenantId && !p.deletedAt).length === 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', gap: '1rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#f0fdf4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Package size={28} style={{ color: '#16a34a' }}/>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1e293b', marginBottom: '0.35rem' }}>No products set up</div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Add products before managing inventory</div>
          </div>
          {onGoToProducts && <button className="coa-btn-primary" onClick={onGoToProducts} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Plus size={14}/> Go to Products</button>}
        </div>
      ) : (<>

      {/* ── STOCKS tab ────────────────────────────────────────────── */}
      {tab === 'stocks' && (
        <div>
          {/* Summary strip */}
          <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
              <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
              <span style={{ fontSize: '0.8rem' }}><strong style={{ color: '#1e293b' }}>{filteredValRows.length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> SKUs</span></span>
              {(() => { const oos = filteredValRows.filter(r => r.status === 'Out of Stock').length; return oos > 0 ? (<><span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/><span style={{ fontSize: '0.78rem' }}><span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: '#ef4444', marginRight: 4, verticalAlign: 'middle' }}/><strong style={{ color: '#1e293b' }}>{oos}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> out of stock</span></span></>) : null })()}
              {(() => { const low = filteredValRows.filter(r => r.status === 'Low Stock').length; return low > 0 ? (<><span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/><span style={{ fontSize: '0.78rem' }}><span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: '#f59e0b', marginRight: 4, verticalAlign: 'middle' }}/><strong style={{ color: '#1e293b' }}>{low}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> low stock</span></span></>) : null })()}
              <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
              <span style={{ fontSize: '0.78rem' }}><span style={{ color: '#6b7280', fontWeight: 400 }}>Value </span><strong style={{ color: '#1e293b' }}>₹{filteredValRows.reduce((s, r) => s + r.totalValue, 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
            </div>
          
          <div className="coa-toolbar">
            <div className="coa-search-wrap">
              <Search size={13} className="coa-search-icon"/>
              <input maxLength={100} className="coa-search" placeholder="Search products…" value={valSearch} onChange={e => setValSearch(e.target.value)}/>
            </div>
            <select style={{ fontSize: '0.82rem', padding: '0.35rem 0.6rem', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff' }} value={valStatusFilter} onChange={e => setValStatusFilter(e.target.value)}>
              <option value="">All Status</option>
              <option value="OK">OK</option>
              <option value="Low Stock">Low Stock</option>
              <option value="Out of Stock">Out of Stock</option>
            </select>
          </div>
          <div className="coa-table-wrap">
            <table className="coa-table">
              <thead>
                <tr>
                  <SortTh col="productCode"  label="Code"           sort={stockSort} onSort={onStockSort}/>
                  <SortTh col="productName"  label="Product"         sort={stockSort} onSort={onStockSort}/>
                  <th>Type</th>
                  <th>Unit</th>
                  <SortTh col="stockQty"     label="Stock Qty"       sort={stockSort} onSort={onStockSort} align="right"/>
                  <th>Bins</th>
                  <SortTh col="reorderLevel" label="Reorder Lvl"     sort={stockSort} onSort={onStockSort} align="right"/>
                  <SortTh col="avgCost"      label="Purchase Price"  sort={stockSort} onSort={onStockSort} align="right"/>
                  <th style={{ textAlign: 'right' }}>Selling Price</th>
                  <SortTh col="totalValue"   label="Stock Value"     sort={stockSort} onSort={onStockSort} align="right"/>
                  <th>Last Movement</th>
                  <SortTh col="status"       label="Status"          sort={stockSort} onSort={onStockSort}/>
                  {canWrite && <th style={{ width: 72, textAlign: 'center' }}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {pagedValRowsStocks.map(r => {
                  const prod = products.find(p => p.id === r.productId)
                  const lastMov = lastMovByProduct.get(r.productId)
                  const isSelected = selectedStockId === r.productId
                  return (
                    <tr
                      key={r.productId}
                      style={{ cursor: 'pointer', background: isSelected ? 'var(--bp-tint)' : undefined, outline: isSelected ? '1px solid var(--bp-mid)' : undefined, outlineOffset: '-1px' }}
                      onClick={() => { setSelectedStockId(r.productId); setDetailTab('movements'); setDetailMovSearch(''); setDetailMovTypeFilter(''); setDetailAdjSearch('') }}
                    >
                      <td className="inv-mono" style={{ borderLeft: isSelected ? '3px solid var(--bp)' : '3px solid transparent' }}>{r.productCode}</td>
                      <td style={{ fontWeight: isSelected ? 600 : undefined, color: isSelected ? 'var(--bp)' : undefined }}>{r.productName}</td>
                      <td><span style={{ fontSize: '0.75rem', padding: '1px 6px', borderRadius: 4, background: '#f1f5f9', color: '#475569' }}>{prod?.type ?? '—'}</span></td>
                      <td>{r.unit}</td>
                      <td className="inv-num">{r.stockQty.toLocaleString('en-IN')}</td>
                      <td style={{ fontSize: '0.78rem' }} title={(productBins.get(r.productId) ?? []).map(x => `${binPath(data, x.binId)}: ${x.qty.toLocaleString('en-IN')}`).join('\n') || (prod?.binId ? `Home bin: ${binPath(data, prod.binId)}` : '')}>
                        {(productBins.get(r.productId) ?? []).length
                          ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, minWidth: 110 }}>
                              {(productBins.get(r.productId) ?? []).map(x => (
                                <span key={x.binId} style={{ whiteSpace: 'nowrap', padding: '1px 7px', borderRadius: 999, background: x.qty < 0 ? '#fef2f2' : '#f1f5f9', color: x.qty < 0 ? '#dc2626' : '#334155' }}>
                                  {binName(x.binId)} <strong>{x.qty.toLocaleString('en-IN')}</strong>
                                </span>
                              ))}
                            </div>
                          : <span style={{ color: '#94a3b8', whiteSpace: 'nowrap' }}>{binName(prod?.binId) || '—'}</span>}
                      </td>
                      <td className="inv-num">{r.reorderLevel.toLocaleString('en-IN')}</td>
                      <td className="inv-num">₹{r.avgCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td className="inv-num">₹{(prod?.sellingPrice ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td className="inv-num" style={{ fontWeight: 600 }}>₹{r.totalValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td style={{ fontSize: '0.78rem', color: lastMov ? '#475569' : '#94a3b8' }}>{lastMov ?? '—'}</td>
                      <td>
                        <span className={`inv-stock-status ${r.status === 'OK' ? 'ok' : r.status === 'Low Stock' ? 'low' : 'out'}`}>
                          {r.status}
                        </span>
                      </td>
                      {canWrite && (
                        <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                          <button className="coa-btn-edit" title="New Movement" onClick={() => {
                            setMovForm(f => ({ ...f, productId: r.productId, unitCost: prod?.purchasePrice ?? 0, qty: 0 }))
                            setMovProductQuery(prod?.name ?? '')
                            movFe.reset()
                            setShowMovForm(true)
                          }}><ArrowRightLeft size={13}/></button>
                          <button className="coa-btn-edit" title="New Adjustment" onClick={() => {
                            if (prod) {
                              const item = InventoryService.buildAdjustmentItem(prod, prod.stockQty)
                              setAdjForm(f => ({ ...f, items: [item] }))
                            }
                            adjFe.reset()
                            setShowAdjForm(true)
                          }}><ClipboardList size={13}/></button>
                        </td>
                      )}
                    </tr>
                  )
                })}
                {pagedValRowsStocks.length === 0 && (
                  <tr><td colSpan={canWrite ? 13 : 12} className="coa-empty-row">No stock data found</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {paginationBar('product')}
        </div>
      )}

      {/* ── STOCK DETAIL MODAL ────────────────────────────────────── */}
      {selectedStockId !== null && (() => {
        const selRow = valRows.find(r => r.productId === selectedStockId)
        const selProd = products.find(p => p.id === selectedStockId)
        if (!selRow || !selProd) return null
        const closeDetail = () => { setSelectedStockId(null); setDetailFullPage(false) }
        const movFilter = (m: StockMovement) =>
          (!detailMovSearch || m.movNo.toLowerCase().includes(detailMovSearch.toLowerCase()) || m.referenceNo.toLowerCase().includes(detailMovSearch.toLowerCase()))
          && (!detailMovTypeFilter || m.type === detailMovTypeFilter)
        const detailMovs = data.movements.filter(m => m.productId === selectedStockId && movFilter(m))
        const detailAdjs = data.adjustments
          .filter(a => a.items.some(i => i.productId === selectedStockId)
            && (!detailAdjSearch || a.adjNo.toLowerCase().includes(detailAdjSearch.toLowerCase())))
          .slice().sort((a, b) => b.date.localeCompare(a.date))

        const detailBody = (
          <div className="coa-modal-body">
            {/* KPI strip */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 0, border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden', marginBottom: '0.75rem' }}>
              {[
                { label: 'Stock Qty',      value: selRow.stockQty.toLocaleString('en-IN') + ' ' + selRow.unit, highlight: false },
                { label: 'Purchase Price', value: '₹' + selRow.avgCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), highlight: false },
                { label: 'Selling Price',  value: '₹' + selProd.sellingPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), highlight: false },
                { label: 'Stock Value',    value: '₹' + selRow.totalValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), highlight: true },
                { label: 'Status',         value: selRow.status, highlight: false, badge: true },
                { label: 'Reorder Level',  value: selRow.reorderLevel.toLocaleString('en-IN') + ' ' + selRow.unit, highlight: false },
                { label: 'Tax %',          value: selProd.taxPct + '%', highlight: false },
                { label: 'Type',           value: selProd.type, highlight: false },
              ].map(k => (
                <div key={k.label} style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '0.55rem 0.85rem', borderRight: '1px solid #f1f5f9', borderBottom: '1px solid #f1f5f9' }}>
                  <span style={{ fontSize: '0.67rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{k.label}</span>
                  {k.badge ? (
                    <span className={`inv-stock-status ${selRow.status === 'OK' ? 'ok' : selRow.status === 'Low Stock' ? 'low' : 'out'}`} style={{ marginTop: 2, alignSelf: 'flex-start' }}>{selRow.status}</span>
                  ) : (
                    <span style={{ fontSize: '0.88rem', fontWeight: k.highlight ? 700 : 600, color: k.highlight ? '#4f46e5' : '#1e293b' }}>{k.value}</span>
                  )}
                </div>
              ))}
            </div>
            {/* Inner tabs */}
            <div className="coa-tab-nav" style={{ marginBottom: '0.6rem' }}>
              {(['movements', 'adjustments', 'valuation'] as const).map(dt => (
                <button key={dt} className={`coa-tab-btn${detailTab === dt ? ' active' : ''}`} onClick={() => setDetailTab(dt)}>
                  {dt === 'movements' ? `Movements (${detailMovs.length})` : dt === 'adjustments' ? `Adjustments (${detailAdjs.length})` : 'Valuation'}
                </button>
              ))}
            </div>
            {/* Movements tab */}
            {detailTab === 'movements' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <div className="coa-search-wrap" style={{ flex: 1, minWidth: 140 }}>
                    <Search size={12} className="coa-search-icon"/>
                    <input maxLength={100} className="coa-search" placeholder="Search mov no / ref…" value={detailMovSearch} onChange={e => setDetailMovSearch(e.target.value)}/>
                  </div>
                  <select style={{ fontSize: '0.82rem', padding: '0.35rem 0.6rem', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff' }} value={detailMovTypeFilter} onChange={e => setDetailMovTypeFilter(e.target.value)}>
                    <option value="">All Types</option>
                    {MOVEMENT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <StockLedger movements={data.movements} product={selProd} filter={movFilter}/>
              </div>
            )}
            {/* Adjustments tab */}
            {detailTab === 'adjustments' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <div className="coa-search-wrap">
                  <Search size={12} className="coa-search-icon"/>
                  <input maxLength={100} className="coa-search" placeholder="Search adj no…" value={detailAdjSearch} onChange={e => setDetailAdjSearch(e.target.value)}/>
                </div>
                {detailAdjs.length === 0 ? (
                  <div style={{ textAlign: 'center', color: '#94a3b8', padding: '2rem 0', fontSize: '0.82rem' }}>No adjustments found</div>
                ) : (
                  <div className="coa-table-wrap">
                    <table className="coa-table">
                      <thead><tr><th>Date</th><th>Adj No</th><th>Reason</th><th style={{ textAlign: 'right' }}>System Qty</th><th style={{ textAlign: 'right' }}>Physical</th><th style={{ textAlign: 'right' }}>Variance</th><th>Status</th></tr></thead>
                      <tbody>
                        {detailAdjs.map(a => {
                          const item = a.items.find(i => i.productId === selectedStockId)
                          return (
                            <tr key={a.id}>
                              <td style={{ color: '#475569' }}>{a.date}</td>
                              <td className="inv-mono">{a.adjNo}</td>
                              <td>{a.reason}</td>
                              <td className="inv-num">{item?.systemQty.toLocaleString('en-IN') ?? '—'}</td>
                              <td className="inv-num">{item?.physicalQty.toLocaleString('en-IN') ?? '—'}</td>
                              <td className="inv-num" style={{ color: (item?.variance ?? 0) < 0 ? '#ef4444' : (item?.variance ?? 0) > 0 ? '#10b981' : '#94a3b8', fontWeight: 600 }}>
                                {item ? (item.variance > 0 ? '+' : '') + item.variance.toLocaleString('en-IN') : '—'}
                              </td>
                              <td><span style={{ fontSize: '0.72rem', fontWeight: 600, padding: '2px 7px', borderRadius: 10, background: a.status === 'Posted' ? '#dcfce7' : a.status === 'Rejected' ? '#fef2f2' : '#f1f5f9', color: ADJSTATUS_COLOR[a.status] }}>{a.status}</span></td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
            {/* Valuation tab */}
            {detailTab === 'valuation' && (
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '0.85rem 1rem' }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 10 }}>Valuation Method: <span style={{ color: '#4f46e5' }}>{data.valuationMethod}</span></div>
                <table style={{ width: '100%', fontSize: '0.82rem', borderCollapse: 'collapse' }}>
                  <tbody>
                    {([
                      ['Product Code',      selRow.productCode],
                      ['Product Name',      selRow.productName],
                      ['Unit',              selRow.unit],
                      ['Type',              selProd.type],
                      ['HSN Code',          selProd.hsn || '—'],
                      ['Tax %',             `${selProd.taxPct}%`],
                      ['Stock Qty',         selRow.stockQty.toLocaleString('en-IN') + ' ' + selRow.unit],
                      ['Reorder Level',     selRow.reorderLevel.toLocaleString('en-IN') + ' ' + selRow.unit],
                      ['Purchase Price',    `₹${selRow.avgCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
                      ['Selling Price',     `₹${selProd.sellingPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
                      ['Gross Margin',      selProd.sellingPrice > 0 ? `${(((selProd.sellingPrice - selRow.avgCost) / selProd.sellingPrice) * 100).toFixed(1)}%` : '—'],
                      ['Total Stock Value', `₹${selRow.totalValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
                      ['Total Movements',   data.movements.filter(m => m.productId === selectedStockId).length.toString()],
                      ['Total Adjustments', data.adjustments.filter(a => (a.items ?? []).some(i => i.productId === selectedStockId)).length.toString()],
                      ['Status',            selRow.status],
                    ] as [string, string][]).map(([label, value]) => (
                      <tr key={label} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '5px 0', color: '#6b7280', width: '45%', fontWeight: 500 }}>{label}</td>
                        <td style={{ padding: '5px 0', color: '#1e293b', fontWeight: label === 'Total Stock Value' ? 700 : 400 }}>{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )

        const detailFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeDetail}>Close</button>
          </div>
        )

        if (detailFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeDetail}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{selRow.productCode} — {selRow.productName}</h4>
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
                <h4 className="coa-form-title">{selRow.productCode} — {selRow.productName}</h4>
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

      {/* ── MOVEMENTS tab ─────────────────────────────────────────── */}
      {tab === 'movements' && (
        <div>
          {/* Summary */}
          <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
            <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
            <span style={{ fontSize: '0.8rem' }}><strong style={{ color: '#1e293b' }}>{filteredMovs.length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> movements</span></span>
            {(['Purchase Receipt', 'Sales Delivery', 'Adjustment In', 'Adjustment Out'] as const).map(t => {
              const count = filteredMovs.filter(m => m.type === t).length
              return count > 0 ? (
                <Fragment key={t}><span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
                <span key={t} style={{ fontSize: '0.78rem' }}>
                  <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: MOVTYPE_COLOR[t] ?? '#94a3b8', marginRight: 4, verticalAlign: 'middle' }}/>
                  <strong style={{ color: '#1e293b' }}>{count}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> {t}</span>
                </span></Fragment>
              ) : null
            })}
          </div>
          
          <div className="coa-toolbar">
            <div className="coa-search-wrap">
              <Search size={13} className="coa-search-icon"/>
              <input maxLength={100} className="coa-search" placeholder="Search movements…" value={movSearch} onChange={e => setMovSearch(e.target.value)}/>
            </div>
            <select style={{ fontSize: '0.82rem', padding: '0.35rem 0.6rem', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff' }} value={movTypeFilter} onChange={e => setMovTypeFilter(e.target.value)}>
              <option value="">All Types</option>
              {MOVEMENT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <div className="coa-date-range">
              <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
              <input max={fromMax(movDateTo)} type="date" className="coa-date-range-input" value={movDateFrom}
                onChange={e => setMovDateFrom(clampFrom(e.target.value, movDateTo))} title="From date"/>
              <span className="coa-date-range-sep">–</span>
              <input min={movDateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={movDateTo}
                onChange={e => setMovDateTo(clampTo(e.target.value, movDateFrom))} title="To date"/>
              {(movDateFrom || movDateTo) && (
                <button className="coa-date-range-clear" onClick={() => { setMovDateFrom(''); setMovDateTo('') }} title="Clear"><X size={11}/></button>
              )}
            </div>
            {canWrite && (
              <button className="coa-btn-primary" onClick={() => { movFe.reset(); setShowMovForm(true) }}><Plus size={14}/> Record Movement</button>
            )}
          </div>
          <div className="coa-table-wrap">
            <table className="coa-table">
              <thead>
                <tr>
                  <SortTh col="movNo"      label="Mov No"     sort={movSort} onSort={onMovSort}/>
                  <SortTh col="date"       label="Date"        sort={movSort} onSort={onMovSort}/>
                  <SortTh col="type"       label="Type"        sort={movSort} onSort={onMovSort}/>
                  <SortTh col="productName" label="Product"    sort={movSort} onSort={onMovSort}/>
                  <SortTh col="qty"        label="Qty"         sort={movSort} onSort={onMovSort}/>
                  <SortTh col="unitCost"   label="Unit Cost"   sort={movSort} onSort={onMovSort}/>
                  <SortTh col="totalCost"  label="Total Cost"  sort={movSort} onSort={onMovSort}/>
                  <th>From</th><th>To</th><th>Bin</th><th>Reference</th>
                </tr>
              </thead>
              <tbody>
                {pagedMovs.map(m => (
                  <tr key={m.id}>
                    <td className="inv-mono">{m.movNo}</td>
                    <td>{m.date}</td>
                    <td>
                      <span className="inv-type-badge" style={{ background: (MOVTYPE_COLOR[m.type] ?? '#94a3b8') + '20', color: MOVTYPE_COLOR[m.type] ?? '#64748b' }}>
                        {m.type}
                      </span>
                    </td>
                    <td><span className="inv-mono">{m.productCode}</span> {m.productName}</td>
                    <td className="inv-num">{m.qty.toLocaleString()} {m.unit}</td>
                    <td className="inv-num">&#8377;{m.unitCost.toLocaleString('en-IN')}</td>
                    <td className="inv-num">&#8377;{m.totalCost.toLocaleString('en-IN')}</td>
                    <td>{m.fromLocationId ? locName(m.fromLocationId) : '—'}</td>
                    <td>{m.toLocationId ? locName(m.toLocationId) : '—'}</td>
                    <td style={{ fontSize: '0.78rem' }} title={binPath(data, m.binId)}>{binName(m.binId) || '—'}</td>
                    <td className="inv-mono">{m.referenceNo || '—'}</td>
                  </tr>
                ))}
                {pagedMovs.length === 0 && (
                  <tr><td colSpan={10} className="coa-empty-row">No movements found</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {paginationBar('movement')}
        </div>
      )}

      {/* ── ADJUSTMENTS tab ───────────────────────────────────────── */}
      {tab === 'adjustments' && (
        <div>
          {/* Summary */}
          <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
            <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
            <span style={{ fontSize: '0.8rem' }}><strong style={{ color: '#1e293b' }}>{filteredAdjs.length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> adjustments</span></span>
            <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
            <span style={{ fontSize: '0.8rem' }}><strong style={{ color: '#94a3b8' }}>{filteredAdjs.filter(a => a.status === 'Draft').length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> draft</span></span>
            <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
            <span style={{ fontSize: '0.8rem' }}><strong style={{ color: '#10b981' }}>{filteredAdjs.filter(a => a.status === 'Posted').length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> posted</span></span>
            <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
            <span style={{ fontSize: '0.8rem' }}><strong style={{ color: '#ef4444' }}>{filteredAdjs.filter(a => a.status === 'Rejected').length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> rejected</span></span>
          </div>
          
          <div className="coa-toolbar">
            <div className="coa-search-wrap">
              <Search size={13} className="coa-search-icon"/>
              <input maxLength={100} className="coa-search" placeholder="Search adjustments…" value={adjSearch} onChange={e => setAdjSearch(e.target.value)}/>
            </div>
            <select style={{ fontSize: '0.82rem', padding: '0.35rem 0.6rem', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff' }} value={adjStatusFilter} onChange={e => setAdjStatusFilter(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="Draft">Draft</option>
              <option value="Posted">Posted</option>
              <option value="Rejected">Rejected</option>
            </select>
            <div className="coa-date-range">
              <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
              <input max={fromMax(adjDateTo)} type="date" className="coa-date-range-input" value={adjDateFrom}
                onChange={e => setAdjDateFrom(clampFrom(e.target.value, adjDateTo))} title="From date"/>
              <span className="coa-date-range-sep">–</span>
              <input min={adjDateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={adjDateTo}
                onChange={e => setAdjDateTo(clampTo(e.target.value, adjDateFrom))} title="To date"/>
              {(adjDateFrom || adjDateTo) && (
                <button className="coa-date-range-clear" onClick={() => { setAdjDateFrom(''); setAdjDateTo('') }} title="Clear"><X size={11}/></button>
              )}
            </div>
            {canWrite && (
              <button className="coa-btn-primary" onClick={() => { adjFe.reset(); setShowAdjForm(true) }}><Plus size={14}/> New Adjustment</button>
            )}
          </div>
          <div className="coa-table-wrap">
            <table className="coa-table">
              <thead>
                <tr>
                  <th style={{ width: 24 }}></th>
                  <SortTh col="adjNo"  label="Adj No"        sort={adjSort} onSort={onAdjSort}/>
                  <SortTh col="date"   label="Date"           sort={adjSort} onSort={onAdjSort}/>
                  <SortTh col="reason" label="Reason"         sort={adjSort} onSort={onAdjSort}/>
                  <SortTh col="status" label="Status"         sort={adjSort} onSort={onAdjSort}/>
                  <th>Location</th>
                  <th style={{ textAlign: 'right' }}>Items</th>
                  <th style={{ textAlign: 'right' }}>Variance Cost</th>
                  {canWrite && <th style={{ width: 120, textAlign: 'center' }}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {pagedAdjs.map(adj => {
                  const loc = data.locations.find(l => l.id === adj.locationId)
                  const isExpanded = expandedAdjId === adj.id
                  return (
                    <Fragment key={adj.id}>
                      <tr key={adj.id} style={{ cursor: 'pointer', background: isExpanded ? 'var(--bp-tint)' : undefined }}
                        onClick={() => setExpandedAdjId(isExpanded ? null : adj.id)}>
                        <td style={{ padding: '0 6px', color: '#94a3b8' }}>
                          {isExpanded ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
                        </td>
                        <td className="inv-mono" style={{ fontWeight: 600, color: '#3b82f6' }}>{adj.adjNo}</td>
                        <td>{adj.date}</td>
                        <td>{adj.reason}</td>
                        <td>
                          <span style={{ padding: '2px 8px', borderRadius: 20, fontSize: '0.72rem', fontWeight: 600, background: (ADJSTATUS_COLOR[adj.status] ?? '#94a3b8') + '20', color: ADJSTATUS_COLOR[adj.status] ?? '#64748b' }}>
                            {adj.status}
                          </span>
                        </td>
                        <td style={{ color: '#64748b', fontSize: '0.82rem' }}>{loc?.name ?? '—'}</td>
                        <td className="inv-num">{(adj.items ?? []).length}</td>
                        <td className={`inv-num ${adj.totalVarianceCost < 0 ? 'inv-neg' : adj.totalVarianceCost > 0 ? 'inv-pos' : ''}`} style={{ fontWeight: 600 }}>
                          {adj.totalVarianceCost > 0 ? '+' : ''}₹{adj.totalVarianceCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        {canWrite && (
                          <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                            {adj.status === 'Draft' && (
                              <>
                                <button className="coa-btn-edit" style={{ color: '#10b981' }} title="Post" onClick={() => postAdj(adj.id)}><Check size={13}/></button>
                                <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Reject" onClick={() => rejectAdj(adj.id)}><X size={13}/></button>
                              </>
                            )}
                            <button className="coa-btn-edit" style={{ color: '#7c3aed' }} title="Activity Log" onClick={() => setLogAdj({ id: adj.id, adjNo: adj.adjNo })}><Clock size={13}/></button>
                          </td>
                        )}
                      </tr>
                      {isExpanded && (
                        <tr key={`${adj.id}-items`}>
                          <td colSpan={canWrite ? 9 : 8} style={{ padding: 0, background: '#f8fafc' }}>
                            <div style={{ padding: '0.5rem 1rem 0' }}><RecordInternalNotes path="inventory/adjustments" id={adj.id} party="customer or vendor" readOnly={!canWrite}/></div>
                            {adj.notes && (
                              <div style={{ padding: '0.4rem 1rem', fontSize: '0.78rem', color: '#64748b', background: '#fffbeb', borderBottom: '1px solid #fef3c7' }}>
                                Notes: {adj.notes}
                              </div>
                            )}
                            <table className="coa-table" style={{ margin: 0, borderRadius: 0 }}>
                              <thead>
                                <tr style={{ background: '#f1f5f9' }}>
                                  <th>Code</th><th>Product</th><th>Unit</th>
                                  <th style={{ textAlign: 'right' }}>System Qty</th>
                                  <th style={{ textAlign: 'right' }}>Physical Qty</th>
                                  <th style={{ textAlign: 'right' }}>Variance</th>
                                  <th style={{ textAlign: 'right' }}>Unit Cost</th>
                                  <th style={{ textAlign: 'right' }}>Variance Cost</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(adj.items ?? []).map(item => (
                                  <tr key={item.id}>
                                    <td className="inv-mono">{item.productCode}</td>
                                    <td>{item.productName}</td>
                                    <td style={{ color: '#64748b', fontSize: '0.78rem' }}>{item.unit}</td>
                                    <td className="inv-num">{item.systemQty}</td>
                                    <td className="inv-num">{item.physicalQty}</td>
                                    <td className={`inv-num ${item.variance < 0 ? 'inv-neg' : item.variance > 0 ? 'inv-pos' : ''}`}>{item.variance > 0 ? '+' : ''}{item.variance}</td>
                                    <td className="inv-num">₹{item.unitCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                                    <td className={`inv-num ${item.varianceCost < 0 ? 'inv-neg' : item.varianceCost > 0 ? 'inv-pos' : ''}`}>₹{item.varianceCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            {adj.approvedBy && (
                              <div style={{ padding: '0.35rem 1rem', fontSize: '0.75rem', color: '#16a34a', background: '#f0fdf4', borderTop: '1px solid #bbf7d0' }}>
                                Approved by: {adj.approvedBy}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
                {pagedAdjs.length === 0 && (
                  <tr><td colSpan={canWrite ? 9 : 8} className="coa-empty-row">No adjustments found</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {paginationBar('adjustment')}
        </div>
      )}

      {/* ── VALUATION tab ─────────────────────────────────────────── */}
      {tab === 'valuation' && (
        <div>
          <div className="coa-toolbar">
            <div className="coa-search-wrap">
              <Search size={13} className="coa-search-icon"/>
              <input maxLength={100} className="coa-search" placeholder="Search products…" value={valSearch} onChange={e => setValSearch(e.target.value)}/>
            </div>
            <select style={{ fontSize: '0.82rem', padding: '0.35rem 0.6rem', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff' }} value={valStatusFilter} onChange={e => setValStatusFilter(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="OK">OK</option>
              <option value="Low Stock">Low Stock</option>
              <option value="Out of Stock">Out of Stock</option>
            </select>
            {canWrite && (
              <select
                style={{ fontSize: '0.82rem', padding: '0.35rem 0.6rem', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff' }}
                value={data.valuationMethod}
                onChange={e => onUpdate(InventoryService.setValuationMethod(data, e.target.value as typeof data.valuationMethod))}
              >
                {VALUATION_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            )}
          </div>
          {/* Summary strip */}
          {(() => {
            const totalInventoryValue = filteredValRows.reduce((s, r) => s + r.totalValue, 0)
            const totalCOGS           = filteredValRows.reduce((s, r) => s + r.cogsAmount, 0)
            const totalUnitsSold      = filteredValRows.reduce((s, r) => s + r.unitsSold, 0)
            return (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 14px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.6rem', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', flexShrink: 0 }}>
                  {data.valuationMethod}
                </span>
                <span style={{ width: 1, height: 14, background: '#e2e8f0', flexShrink: 0 }}/>
                <span style={{ fontSize: '0.8rem' }}>
                  <span style={{ color: '#6b7280' }}>Stock Value </span>
                  <strong style={{ color: '#1e293b' }}>₹{totalInventoryValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                </span>
                <span style={{ width: 1, height: 14, background: '#e2e8f0', flexShrink: 0 }}/>
                <span style={{ fontSize: '0.8rem' }}>
                  <span style={{ color: '#6b7280' }}>Units Sold </span>
                  <strong style={{ color: '#1e293b' }}>{totalUnitsSold.toLocaleString('en-IN')}</strong>
                </span>
                <span style={{ width: 1, height: 14, background: '#e2e8f0', flexShrink: 0 }}/>
                <span style={{ fontSize: '0.8rem' }}>
                  <span style={{ color: '#6b7280' }}>COGS </span>
                  <strong style={{ color: '#0369a1' }}>₹{totalCOGS.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                </span>
                {totalInventoryValue > 0 && totalCOGS > 0 && (
                  <>
                    <span style={{ width: 1, height: 14, background: '#e2e8f0', flexShrink: 0 }}/>
                    <span style={{ fontSize: '0.78rem' }}>
                      <span style={{ color: '#6b7280' }}>Gross Margin </span>
                      <strong style={{ color: '#16a34a' }}>
                        {(((totalCOGS - totalInventoryValue) / totalCOGS) * 100).toFixed(1)}%
                      </strong>
                    </span>
                  </>
                )}
              </div>
            )
          })()}
          <div className="coa-table-wrap">
            <table className="coa-table">
              <thead>
                <tr>
                  <SortTh col="productCode"  label="Code"        sort={valSort} onSort={onValSort}/>
                  <SortTh col="productName"  label="Product"      sort={valSort} onSort={onValSort}/>
                  <th>Unit</th>
                  <SortTh col="stockQty"     label="Stock Qty"    sort={valSort} onSort={onValSort} align="right"/>
                  <SortTh col="reorderLevel" label="Reorder Lvl"  sort={valSort} onSort={onValSort} align="right"/>
                  <SortTh col="avgCost"      label="Avg Cost"     sort={valSort} onSort={onValSort} align="right"/>
                  <SortTh col="totalValue"   label="Stock Value"  sort={valSort} onSort={onValSort} align="right"/>
                  <SortTh col="unitsSold"    label="Units Sold"   sort={valSort} onSort={onValSort} align="right"/>
                  <SortTh col="cogsAmount"   label="COGS"         sort={valSort} onSort={onValSort} align="right"/>
                  <SortTh col="status"       label="Status"       sort={valSort} onSort={onValSort}/>
                </tr>
              </thead>
              <tbody>
                {pagedValRows.map(r => (
                  <tr key={r.productId}>
                    <td className="inv-mono">{r.productCode}</td>
                    <td>{r.productName}</td>
                    <td style={{ color: '#64748b', fontSize: '0.78rem' }}>{r.unit}</td>
                    <td className="inv-num">{r.stockQty.toLocaleString('en-IN')}</td>
                    <td className="inv-num">{r.reorderLevel.toLocaleString('en-IN')}</td>
                    <td className="inv-num">₹{r.avgCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                    <td className="inv-num"><strong>₹{r.totalValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></td>
                    <td className="inv-num">{r.unitsSold > 0 ? r.unitsSold.toLocaleString('en-IN') : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                    <td className="inv-num" style={{ fontWeight: 600, color: r.cogsAmount > 0 ? '#0369a1' : '#cbd5e1' }}>
                      {r.cogsAmount > 0 ? `₹${r.cogsAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                    </td>
                    <td>
                      <span className={`inv-stock-status ${r.status === 'OK' ? 'ok' : r.status === 'Low Stock' ? 'low' : 'out'}`}>
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {pagedValRows.length === 0 && (
                  <tr><td colSpan={10} className="coa-empty-row">No products found</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {paginationBar('product')}
        </div>
      )}

      {/* ── Movement Modal ─────────────────────────────────────────── */}
      {showMovForm && (() => {
        const closeMovForm = () => { setShowMovForm(false); setMovFullPage(false); movFe.reset(); setMovProductQuery('') }
        const movBody = (
          <div className="coa-modal-body">
            <div className="inv-form-row">
              <label>
                <span>Date <span className="req">*</span></span>
                <input
                  type="date"
                  value={movForm.date}
                  className={movFe.cls('date')}
                  onChange={e => setMovForm(f => ({ ...f, date: e.target.value }))}
                />
                <FieldError msg={movFe.errors.date}/>
              </label>
              <label>
                <span>Movement Type <span className="req">*</span></span>
                <select value={movForm.type} onChange={e => setMovForm(f => ({ ...f, type: e.target.value as ManualMovementType }))}>
                  {MANUAL_MOVEMENT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
            </div>
            <p style={{ margin: '-0.2rem 0 0.6rem', fontSize: '0.75rem', color: '#64748b' }}>
              {MANUAL_HINT[movForm.type]} Sales, purchases, returns and stock counts move stock from their own documents.
            </p>
            <div className="inv-form-row">
              <label style={{ flex: '2 1 200px' }}>
                <span>Product <span className="req">*</span></span>
                <SearchCombo
                  options={products.filter(p => p.status === 'Active' && p.type !== 'Service').map(p => ({ id: p.id, primary: p.name, secondary: p.code }))}
                  value={movProductQuery}
                  onChange={v => setMovProductQuery(v)}
                  onSelect={opt => {
                    const p = products.find(pr => pr.id === opt.id)
                    setMovForm(f => ({ ...f, productId: opt.id as number, unitCost: p?.purchasePrice ?? 0 }))
                    setMovProductQuery(opt.primary)
                  }}
                  selectedId={movForm.productId || null}
                  strict onClear={() => setMovForm(f => ({ ...f, productId: 0 }))}
                  placeholder="Type to search product…"
                  hasError={!!movFe.errors.productId}
                 onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/>
                <FieldError msg={movFe.errors.productId}/>
              </label>
            </div>
            <div className="inv-form-row">
              <label>
                <span>Quantity <span className="req">*</span></span>
                <input
                  type="number" {...qtyProps(products.find(p => p.id === movForm.productId)?.unit, true)}
                  value={movForm.qty}
                  className={movFe.cls('qty')}
                  onChange={e => setMovForm(f => ({ ...f, qty: Number(e.target.value) }))}
                />
                <FieldError msg={movFe.errors.qty}/>
              </label>
              <label>
                <span>Unit Cost (₹)</span>
                <input
                  type="number" min={0} step={0.01}
                  value={movForm.unitCost}
                  className={movFe.cls('unitCost')}
                  onChange={e => setMovForm(f => ({ ...f, unitCost: Number(e.target.value) }))}
                />
                <FieldError msg={movFe.errors.unitCost}/>
              </label>
              <label>
                <span>Total Value</span>
                <input readOnly value={'₹' + (movForm.qty * movForm.unitCost).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} style={{ background: '#f8fafc', color: '#64748b', fontWeight: 600 }}/>
              </label>
            </div>
            <div className="inv-form-row">
              {movForm.type !== 'Opening Stock' && movForm.type !== 'Production In' && (<label>
                <span>From Location {movForm.type === 'Transfer' && <span className="req">*</span>}</span>
                <select className={movFe.cls('fromLocationId')} value={movForm.fromLocationId ?? ''} onChange={e => setMovForm(f => ({ ...f, fromLocationId: e.target.value ? Number(e.target.value) : null }))}>
                  <option value="">— None —</option>
                  {data.locations.map(l => <option key={l.id} value={l.id}>{l.code} – {l.name}</option>)}
                </select>
                <FieldError msg={movFe.errors.fromLocationId}/>
              </label>)}
              {movForm.type !== 'Production Out' && (<label>
                <span>To Location {movForm.type === 'Transfer' && <span className="req">*</span>}</span>
                <select className={movFe.cls('toLocationId')} value={movForm.toLocationId ?? ''} onChange={e => setMovForm(f => ({ ...f, toLocationId: e.target.value ? Number(e.target.value) : null }))}>
                  <option value="">— None —</option>
                  {data.locations.map(l => <option key={l.id} value={l.id}>{l.code} – {l.name}</option>)}
                </select>
                <FieldError msg={movFe.errors.toLocationId}/>
              </label>)}
            </div>
            {movForm.type === 'Transfer' && (
              <div className="inv-form-row">
                <label>
                  <span>From Bin</span>
                  <select value={movForm.fromBinId ?? ''} onChange={e => setMovForm(f => ({ ...f, fromBinId: e.target.value ? Number(e.target.value) : null }))}>
                    <option value="">— Where the goods are —</option>
                    {binsIn(movForm.fromLocationId).map(b => <option key={b.id} value={b.id}>{binLabel(binPath(data, b.id))}</option>)}
                  </select>
                </label>
                <label>
                  <span>To Bin</span>
                  <select value={movForm.toBinId ?? ''} onChange={e => setMovForm(f => ({ ...f, toBinId: e.target.value ? Number(e.target.value) : null }))}>
                    <option value="">— The product's home bin —</option>
                    {binsIn(movForm.toLocationId).map(b => <option key={b.id} value={b.id}>{binLabel(binPath(data, b.id))}</option>)}
                  </select>
                </label>
              </div>
            )}
            <div className="inv-form-row">
              <label>
                <span>Reference No</span>
                <input maxLength={60} value={movForm.referenceNo} onChange={e => setMovForm(f => ({ ...f, referenceNo: e.target.value }))} placeholder="PO / SO / Transfer ref"/>
              </label>
              {multiBranch() && (<label>
                <span>Branch Code</span>
                <input maxLength={20} value={movForm.branchCode} onChange={e => setMovForm(f => ({ ...f, branchCode: e.target.value.toUpperCase() }))} placeholder="e.g. CHN"/>
              </label>)}
            </div>
            <label className="inv-form-full">
              <span>Notes</span>
              <input maxLength={2000} value={movForm.notes} onChange={e => setMovForm(f => ({ ...f, notes: e.target.value }))} placeholder="Optional notes…"/>
            </label>
          </div>
        )
        const movFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeMovForm}>Cancel</button>
            <button className="coa-btn-primary" onClick={saveMovement}><Check size={14}/> Save</button>
          </div>
        )
        if (movFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeMovForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>Record Stock Movement</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setMovFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{movBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{movFooter}</div>
            </div>
          )
        }
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(600px, 96vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <span className="coa-form-title">Record Stock Movement</span>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title="Expand" onClick={() => setMovFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeMovForm}><X size={15}/></button>
                </div>
              </div>
              {movBody}
              {movFooter}
            </div>
          </div>
        )
      })()}

      {/* ── Adjustment Modal ───────────────────────────────────────── */}
      {showAdjForm && (() => {
        const closeAdjForm = () => { setShowAdjForm(false); setAdjFullPage(false) }
        const adjBody = (
          <div className="coa-modal-body">
            {/* Header fields */}
            <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
              <label>
                <span>Date <span className="req">*</span></span>
                <input type="date" className={adjFe.cls('date')} value={adjForm.date} onChange={e => setAdjForm(f => ({ ...f, date: e.target.value }))}/>
                <FieldError msg={adjFe.errors.date}/>
              </label>
              <label>
                <span>Location <span className="req">*</span></span>
                <select className={adjFe.cls('locationId')} value={adjForm.locationId} onChange={e => setAdjForm(f => ({ ...f, locationId: Number(e.target.value) }))}>
                  {data.locations.length === 0 && <option value={0}>Main Store (set up on save)</option>}
                  {data.locations.map(l => <option key={l.id} value={l.id}>{l.code} – {l.name}</option>)}
                </select>
                <FieldError msg={adjFe.errors.locationId}/>
              </label>
              <label>
                <span>Reason <span className="req">*</span></span>
                <select value={adjForm.reason} onChange={e => setAdjForm(f => ({ ...f, reason: e.target.value as AdjustmentReason }))}>
                  {ADJ_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </label>
              <label className="coa-form-full">
                <span>Notes</span>
                <input maxLength={2000} value={adjForm.notes} onChange={e => setAdjForm(f => ({ ...f, notes: e.target.value }))} placeholder="Optional notes…"/>
              </label>
            </div>

            {/* Product picker */}
            <div style={{ marginTop: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                <strong style={{ fontSize: '0.82rem', color: '#0f172a' }}>Products <span className="req">*</span></strong>
                <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{adjForm.items.length} item{adjForm.items.length !== 1 ? 's' : ''} added</span>
              </div>
              <div className="coa-search-wrap" style={{ marginBottom: '0.4rem' }}>
                <Search size={13} className="coa-search-icon"/>
                <input maxLength={100} className={adjFe.cls('items', 'coa-search')} placeholder="Search product to add…" value={adjSearchProduct} onChange={e => setAdjSearchProduct(e.target.value)}/>
              </div>
              <FieldError msg={adjFe.errors.items}/>
              {adjSearchProduct.trim() && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 140, overflowY: 'auto', marginBottom: adjForm.items.length > 0 ? '0.6rem' : 0 }}>
                {products
                  .filter(p => p.type !== 'Service' && p.status === 'Active' && !adjForm.items.some(i => i.productId === p.id))
                  .filter(p => !adjSearchProduct || p.name.toLowerCase().includes(adjSearchProduct.toLowerCase()) || p.code.toLowerCase().includes(adjSearchProduct.toLowerCase()))
                  .slice(0, 8)
                  .map(p => (
                    <button key={p.id} onClick={() => { addAdjItem(p); setAdjSearchProduct('') }}
                      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0.4rem 0.7rem', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: '0.8rem', color: '#1e293b', cursor: 'pointer', textAlign: 'left', transition: 'background .12s' }}
                      onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--bp-tint)'; (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--bp-mid)' }}
                      onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = '#f8fafc'; (e.currentTarget as HTMLButtonElement).style.borderColor = '#e2e8f0' }}
                    >
                      <span style={{ fontFamily: 'monospace', fontSize: '0.75rem', color: '#64748b', fontWeight: 600, minWidth: 60 }}>{p.code}</span>
                      <span style={{ flex: 1 }}>{p.name}</span>
                      <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{p.unit}</span>
                      <Plus size={12} style={{ color: 'var(--bp)', flexShrink: 0 }}/>
                    </button>
                  ))}
                {products.filter(p => p.type !== 'Service' && p.status === 'Active' && !adjForm.items.some(i => i.productId === p.id)).filter(p => p.name.toLowerCase().includes(adjSearchProduct.toLowerCase()) || p.code.toLowerCase().includes(adjSearchProduct.toLowerCase())).length === 0 && (
                  <p style={{ fontSize: '0.78rem', color: '#94a3b8', textAlign: 'center', padding: '0.5rem', margin: 0 }}>
                    No products match your search
                  </p>
                )}
              </div>
              )}
            </div>

            {/* Items table */}
            {adjForm.items.length > 0 && (
              <div style={{ overflowX: 'auto' }}>
                <table className="coa-table inv-adj-input-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Unit</th>
                      <th style={{ textAlign: 'right' }}>System Qty</th>
                      <th style={{ textAlign: 'right' }}>Physical Qty</th>
                      <th style={{ textAlign: 'right' }}>Variance</th>
                      <th style={{ textAlign: 'right' }}>Unit Cost</th>
                      <th style={{ textAlign: 'right' }}>Variance Cost</th>
                      <th style={{ width: 32 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {adjForm.items.map(item => (
                      <tr key={item.productId}>
                        <td style={{ fontWeight: 500 }}>{item.productName}</td>
                        <td style={{ color: '#64748b', fontSize: '0.78rem' }}>{item.unit}</td>
                        <td className="inv-num">{item.systemQty}</td>
                        <td>
                          <input
                            type="number" {...qtyProps(item.unit)}
                            className="inv-qty-input"
                            value={item.physicalQty}
                            onChange={e => updateAdjItemPhysical(item.productId, Number(e.target.value))}
                          />
                        </td>
                        <td className={`inv-num ${item.variance < 0 ? 'inv-neg' : item.variance > 0 ? 'inv-pos' : ''}`}>
                          {item.variance > 0 ? '+' : ''}{item.variance}
                        </td>
                        <td className="inv-num">₹{item.unitCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                        <td className={`inv-num ${item.varianceCost < 0 ? 'inv-neg' : item.varianceCost > 0 ? 'inv-pos' : ''}`}>
                          ₹{item.varianceCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td>
                          <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => removeAdjItem(item.productId)}><X size={12}/></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {adjForm.items.length === 0 && (
              <p style={{ fontSize: '0.8rem', color: '#94a3b8', textAlign: 'center', padding: '0.75rem', border: '1px dashed #e2e8f0', borderRadius: 6, margin: 0 }}>
                Search and add products above to begin adjustment
              </p>
            )}
          </div>
        )
        const adjFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeAdjForm}>Cancel</button>
            <button className="coa-btn-primary" onClick={saveAdj}><Check size={14}/> Save Draft</button>
          </div>
        )
        if (adjFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeAdjForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>New Stock Adjustment</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setAdjFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{adjBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{adjFooter}</div>
            </div>
          )
        }
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(780px, 96vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <span className="coa-form-title">New Stock Adjustment</span>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title="Expand" onClick={() => setAdjFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeAdjForm}><X size={15}/></button>
                </div>
              </div>
              {adjBody}
              {adjFooter}
            </div>
          </div>
        )
      })()}
      {/* Activity Log */}
      {logAdj && (
        <ActivityLogViewer
          docType="stock-adjustment"
          docId={logAdj.id}
          docNo={logAdj.adjNo}
          onClose={() => setLogAdj(null)}
        />
      )}
      </>)}
      {quickProduct.dialog}
    </div>
  )
}
