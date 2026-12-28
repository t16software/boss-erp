import { useState, useMemo, useEffect, useCallback } from 'react'
import { api } from '../../services/api'
import {
  Plus, Pencil, Trash2, X, Search, Clock,
  ChevronLeft, ChevronRight,
  Warehouse, Store, Package, Truck,
  Map as MapIcon, MapPin,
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
  InventoryData, StockLocation, StockLocationStatus,
  WarehouseZone, ZoneType,
  WarehouseAisle, AisleType,
  WarehouseRack, WarehouseBin,
} from '../../types'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { logActivity, buildSummary } from '../../services/activity-log'
import { useTableSort, applySortFilter, SortTh, usePageSize, RowsSelect } from '../shared/tableUtils'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { usePageAccess, WAREHOUSE_TAB_PAGE } from '../../services/rolePermissions'
import { nextInSeries } from '../../services/autoCode'
import { stockByBin } from '../../services/binStock'

type LocType = StockLocation['type']
const LOC_TYPES: LocType[] = ['Warehouse', 'Store', 'Godown', 'Transit']
const ZONE_TYPES: ZoneType[] = ['Fast Moving', 'Cold Storage', 'Bulk', 'Fragile', 'Hazardous', 'Standard']
const AISLE_TYPES: AisleType[] = ['Walking', 'Vehicle']
const STATUSES = ['Active', 'Inactive'] as const

const LOC_COLORS: Record<LocType, { bg: string; color: string }> = {
  'Warehouse': { bg: '#dbeafe', color: '#1d4ed8' },
  'Store':     { bg: '#dcfce7', color: '#15803d' },
  'Godown':    { bg: '#fef9c3', color: '#a16207' },
  'Transit':   { bg: '#f3e8ff', color: '#7e22ce' },
}
const LOC_ICONS: Record<LocType, React.ReactNode> = {
  'Warehouse': <Warehouse size={13}/>,
  'Store':     <Store size={13}/>,
  'Godown':    <Package size={13}/>,
  'Transit':   <Truck size={13}/>,
}
const ZONE_COLORS: Record<ZoneType, { bg: string; color: string }> = {
  'Fast Moving':  { bg: '#dcfce7', color: '#15803d' },
  'Cold Storage': { bg: '#dbeafe', color: '#1d4ed8' },
  'Bulk':         { bg: '#fef9c3', color: '#a16207' },
  'Fragile':      { bg: '#fee2e2', color: '#dc2626' },
  'Hazardous':    { bg: '#fce7f3', color: '#be185d' },
  'Standard':     { bg: '#f1f5f9', color: '#475569' },
}

type WHTab = 'locations' | 'zones' | 'aisles' | 'racks' | 'bins'


const StatusBadge = ({ active }: { active: boolean }) =>
  active
    ? <span style={{ fontSize:'0.7rem', fontWeight:700, borderRadius:99, padding:'2px 10px', border:'1.5px solid', background:'#dcfce7', color:'#166534', borderColor:'#86efac' }}>Active</span>
    : <span style={{ fontSize:'0.7rem', fontWeight:700, borderRadius:99, padding:'2px 10px', border:'1.5px solid', background:'#f1f5f9', color:'#475569', borderColor:'#cbd5e1' }}>Inactive</span>



interface Props {
  /** Current tab — owned by the app shell so the Workspace sidebar can switch it */
  activeTab?: WHTab
  onTabChange?: (tab: WHTab) => void
  data: InventoryData
  onDirectUpdate: (data: InventoryData) => void
  canWrite: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

export default function WarehousePage({ data, onDirectUpdate, canWrite, tenantId, onError, onSuccess, activeTab = 'locations', onTabChange }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const tab = activeTab
  const setTab = (t: WHTab) => onTabChange?.(t)
  // Roles & Permissions: each tab is a page (Warehouse → Locations, Zones, …) with its own add / edit / delete
  const canPage = usePageAccess()
  const tabPage = WAREHOUSE_TAB_PAGE[tab]
  const canCreate = canWrite && canPage(tabPage, 'create'), canEdit = canWrite && canPage(tabPage, 'edit'), canDelete = canWrite && canPage(tabPage, 'delete')
  const canAct = canEdit || canDelete
  const [search, setSearch] = useState('')
  const [filterA, setFilterA] = useState('')
  const [filterB, setFilterB] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState<number | null>(null)
  const [form, setForm] = useState<Record<string, string | number>>({})
  const fe = useFieldErrors(form)
  const [deleteId, setDeleteId] = useState<number | null>(null)
  const [logItem, setLogItem] = useState<{ id: number; code: string } | null>(null)
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [filterC, setFilterC] = useState('')  // locationId for cross-tab drill-down from Locations tab

  const tabDocType = (t: WHTab) =>
    t === 'locations' ? 'warehouse-location' as const :
    t === 'zones'     ? 'warehouse-zone'     as const :
    t === 'aisles'    ? 'warehouse-aisle'    as const :
    t === 'racks'     ? 'warehouse-rack'     as const :
                        'warehouse-bin'      as const

  const switchTab = (t: WHTab) => { setTab(t); setSearch(''); setFilterA(''); setFilterB(''); setFilterC(''); setStatusFilter(''); setSelectedId(null); setPage(1) }
  const jumpToTab     = (t: WHTab, parentId: number)   => { setTab(t); setSearch(''); setFilterA(''); setFilterB(String(parentId)); setFilterC(''); setStatusFilter(''); setSelectedId(null); setPage(1) }
  const jumpToTabByLoc = (t: WHTab, locationId: number) => { setTab(t); setSearch(''); setFilterA(''); setFilterB(''); setFilterC(String(locationId)); setStatusFilter(''); setSelectedId(null); setPage(1) }

  useEffect(() => { setPage(1) }, [search, filterA, filterB, filterC, statusFilter, tab])

  const setF = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm(p => ({ ...p, [k]: e.target.value }))
  }

  // A new location / zone / aisle / rack / bin starts with the next code of its level (WH-01, Z-01, A-01, R-01, B-01)
  const LEVEL_PREFIX: Record<WHTab, string> = { locations: 'WH-', zones: 'Z-', aisles: 'A-', racks: 'R-', bins: 'B-' }
  const openCreate = () => {
    const codes = (data[tab] as { code?: string }[]).map(r => String(r.code ?? ''))
    setEditId(null); setForm({ status: 'Active', code: nextInSeries(codes, LEVEL_PREFIX[tab], 2) }); fe.reset(); setShowForm(true)
  }
  const openEdit = (row: Record<string, unknown>) => {
    const safe: Record<string, string | number> = {}
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === 'string' || typeof v === 'number') safe[k] = v
    }
    setEditId(safe.id as number); setForm(safe); fe.reset(); setShowForm(true)
  }

  const save = useCallback(async () => {
    const code = String(form.code ?? '').trim()
    const name = String(form.name ?? '').trim()
    if (!fe.validate({
      code:       !code && 'Code is required.',
      name:       !name && 'Name is required.',
      locationId: tab === 'zones'  && !form.locationId && 'Select a location.',
      zoneId:     tab === 'aisles' && !form.zoneId     && 'Select a zone.',
      aisleId:    tab === 'racks'  && !form.aisleId    && 'Select an aisle.',
      rackId:     tab === 'bins'   && !form.rackId     && 'Select a rack.',
    })) return

    try {
      let newData: InventoryData
      let savedId: number

      if (tab === 'locations') {
        const payload = { code, name, type: (form.type as StockLocation['type']) || 'Warehouse', address: String(form.address ?? ''), status: (form.status as StockLocationStatus) || 'Active', tenantId }
        if (editId !== null) {
          const updated = await api.put<StockLocation>(`/inventory/locations/${editId}`, payload)
          newData = { ...data, locations: data.locations.map(l => l.id === editId ? updated : l) }
          savedId = editId
        } else {
          const created = await api.post<StockLocation>('/inventory/locations', payload)
          newData = { ...data, locations: [...data.locations, created] }
          savedId = created.id
        }
      } else if (tab === 'zones') {
        const payload: Omit<WarehouseZone, 'id'> = { code, name, locationId: Number(form.locationId), zoneType: (form.zoneType as ZoneType) || 'Standard', description: String(form.description ?? ''), status: (form.status as 'Active' | 'Inactive') || 'Active', tenantId }
        if (editId !== null) {
          const updated = await api.put<WarehouseZone>(`/inventory/zones/${editId}`, payload)
          newData = { ...data, zones: data.zones.map(z => z.id === editId ? updated : z) }
          savedId = editId
        } else {
          const created = await api.post<WarehouseZone>('/inventory/zones', payload)
          newData = { ...data, zones: [...data.zones, created] }
          savedId = created.id
        }
      } else if (tab === 'aisles') {
        const payload: Omit<WarehouseAisle, 'id'> = { code, name, zoneId: Number(form.zoneId), aisleType: (form.aisleType as AisleType) || 'Walking', status: (form.status as 'Active' | 'Inactive') || 'Active', tenantId }
        if (editId !== null) {
          const updated = await api.put<WarehouseAisle>(`/inventory/aisles/${editId}`, payload)
          newData = { ...data, aisles: data.aisles.map(a => a.id === editId ? updated : a) }
          savedId = editId
        } else {
          const created = await api.post<WarehouseAisle>('/inventory/aisles', payload)
          newData = { ...data, aisles: [...data.aisles, created] }
          savedId = created.id
        }
      } else if (tab === 'racks') {
        const payload: Omit<WarehouseRack, 'id'> = { code, name, aisleId: Number(form.aisleId), levels: Number(form.levels) || 1, status: (form.status as 'Active' | 'Inactive') || 'Active', tenantId }
        if (editId !== null) {
          const updated = await api.put<WarehouseRack>(`/inventory/racks/${editId}`, payload)
          newData = { ...data, racks: data.racks.map(r => r.id === editId ? updated : r) }
          savedId = editId
        } else {
          const created = await api.post<WarehouseRack>('/inventory/racks', payload)
          newData = { ...data, racks: [...data.racks, created] }
          savedId = created.id
        }
      } else {
        const payload: Omit<WarehouseBin, 'id'> = { code, name, rackId: Number(form.rackId), capacity: Number(form.capacity) || 0, status: (form.status as 'Active' | 'Inactive') || 'Active', tenantId }
        if (editId !== null) {
          const updated = await api.put<WarehouseBin>(`/inventory/bins/${editId}`, payload)
          newData = { ...data, bins: data.bins.map(b => b.id === editId ? updated : b) }
          savedId = editId
        } else {
          const created = await api.post<WarehouseBin>('/inventory/bins', payload)
          newData = { ...data, bins: [...data.bins, created] }
          savedId = created.id
        }
      }

      onDirectUpdate(newData)
      void logActivity({ tenantId, docType: tabDocType(tab), docId: savedId, docNo: code, action: editId !== null ? 'updated' : 'created', notes: buildSummary([['Name', name]]) })
      onSuccess(editId !== null ? 'Updated successfully' : 'Created successfully')
      setShowForm(false)
    } catch (err) {
      onError((err as Error).message ?? 'Failed to save')
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, tab, editId, data, tenantId])

  const doDelete = async () => {
    if (deleteId === null) return
    const endpoint = tab === 'locations' ? 'locations' : tab === 'zones' ? 'zones' : tab === 'aisles' ? 'aisles' : tab === 'racks' ? 'racks' : 'bins'
    const delArr = tab === 'locations' ? data.locations : tab === 'zones' ? data.zones : tab === 'aisles' ? data.aisles : tab === 'racks' ? data.racks : data.bins
    const delItem = delArr.find(x => x.id === deleteId) as { code: string } | undefined
    try {
      await api.delete<void>(`/inventory/${endpoint}/${deleteId}`)
      let newData: InventoryData
      if      (tab === 'locations') newData = { ...data, locations: data.locations.filter(x => x.id !== deleteId) }
      else if (tab === 'zones')     newData = { ...data, zones:     data.zones.filter(x => x.id !== deleteId) }
      else if (tab === 'aisles')    newData = { ...data, aisles:    data.aisles.filter(x => x.id !== deleteId) }
      else if (tab === 'racks')     newData = { ...data, racks:     data.racks.filter(x => x.id !== deleteId) }
      else                          newData = { ...data, bins:      data.bins.filter(x => x.id !== deleteId) }
      onDirectUpdate(newData)
      if (delItem) void logActivity({ tenantId, docType: tabDocType(tab), docId: deleteId, docNo: delItem.code, action: 'deleted' })
      onSuccess('Deleted')
    } catch (err) {
      onError((err as Error).message ?? 'Failed to delete')
    }
    setDeleteId(null)
  }

  const locMap   = useMemo(() => new Map(data.locations.map(l => [l.id, l])), [data.locations])
  const zoneMap  = useMemo(() => new Map(data.zones.map(z => [z.id, z])),     [data.zones])
  const aisleMap = useMemo(() => new Map(data.aisles.map(a => [a.id, a])),    [data.aisles])
  const rackMap  = useMemo(() => new Map(data.racks.map(r => [r.id, r])),     [data.racks])
  // What each bin holds (every stock movement is in a bin)
  const binStock = useMemo(() => stockByBin(data.movements), [data.movements])
  const productNames = useMemo(() => new Map(data.movements.map(m => [m.productId, m.productName])), [data.movements])
  const binTotal = (binId: number) => [...(binStock.get(binId)?.values() ?? [])].reduce((s, q) => s + q, 0)
  const binTip = (binId: number) => [...(binStock.get(binId) ?? [])].filter(([, q]) => Math.abs(q) > 0.0005)
    .map(([p, q]) => `${productNames.get(p) ?? `#${p}`}: ${q.toLocaleString('en-IN')}`).join('\n')

  const filteredLocs   = useMemo(() => { const q = search.toLowerCase(); return data.locations.filter(l => (!q || l.code.toLowerCase().includes(q) || l.name.toLowerCase().includes(q) || l.address.toLowerCase().includes(q)) && (!filterA || l.type === filterA) && (!statusFilter || l.status === statusFilter)) }, [data.locations, search, filterA, statusFilter])
  const filteredZones  = useMemo(() => { const q = search.toLowerCase(); return data.zones.filter(z => (!q || z.code.toLowerCase().includes(q) || z.name.toLowerCase().includes(q)) && (!filterA || z.zoneType === filterA) && (!filterB || String(z.locationId) === filterB) && (!statusFilter || z.status === statusFilter)) }, [data.zones, search, filterA, filterB, statusFilter])
  const filteredAisles = useMemo(() => {
    const q = search.toLowerCase()
    const locZoneIds = filterC ? new Set(data.zones.filter(z => String(z.locationId) === filterC).map(z => z.id)) : null
    return data.aisles.filter(a =>
      (!q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))
      && (!filterA || a.aisleType === filterA)
      && (!filterB || String(a.zoneId) === filterB)
      && (!filterC || (locZoneIds?.has(a.zoneId) ?? false))
      && (!statusFilter || a.status === statusFilter)
    )
  }, [data.aisles, data.zones, search, filterA, filterB, filterC, statusFilter])
  const filteredRacks = useMemo(() => {
    const q = search.toLowerCase()
    let locAisleIds: Set<number> | null = null
    if (filterC) {
      const locZoneIds = new Set(data.zones.filter(z => String(z.locationId) === filterC).map(z => z.id))
      locAisleIds = new Set(data.aisles.filter(a => locZoneIds.has(a.zoneId)).map(a => a.id))
    }
    return data.racks.filter(r =>
      (!q || r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))
      && (!filterB || String(r.aisleId) === filterB)
      && (!filterC || (locAisleIds?.has(r.aisleId) ?? false))
      && (!statusFilter || r.status === statusFilter)
    )
  }, [data.racks, data.aisles, data.zones, search, filterB, filterC, statusFilter])
  const filteredBins = useMemo(() => {
    const q = search.toLowerCase()
    let locRackIds: Set<number> | null = null
    if (filterC) {
      const locZoneIds = new Set(data.zones.filter(z => String(z.locationId) === filterC).map(z => z.id))
      const locAisleIds = new Set(data.aisles.filter(a => locZoneIds.has(a.zoneId)).map(a => a.id))
      locRackIds = new Set(data.racks.filter(r => locAisleIds.has(r.aisleId)).map(r => r.id))
    }
    return data.bins.filter(b =>
      (!q || b.code.toLowerCase().includes(q) || b.name.toLowerCase().includes(q))
      && (!filterB || String(b.rackId) === filterB)
      && (!filterC || (locRackIds?.has(b.rackId) ?? false))
      && (!statusFilter || b.status === statusFilter)
    )
  }, [data.bins, data.racks, data.aisles, data.zones, search, filterB, filterC, statusFilter])

  const activeFiltered = tab === 'locations' ? filteredLocs : tab === 'zones' ? filteredZones : tab === 'aisles' ? filteredAisles : tab === 'racks' ? filteredRacks : filteredBins

  const { sort: locSort,   onSort: onLocSort   } = useTableSort<'code'|'name'|'type'|'status'>('code', 'asc')
  const { sort: zoneSort,  onSort: onZoneSort  } = useTableSort<'code'|'name'|'zoneType'|'status'>('code', 'asc')
  const { sort: aisleSort, onSort: onAisleSort } = useTableSort<'code'|'name'|'aisleType'|'status'>('code', 'asc')
  const { sort: rackSort,  onSort: onRackSort  } = useTableSort<'code'|'name'|'status'>('code', 'asc')
  const { sort: binSort,   onSort: onBinSort   } = useTableSort<'code'|'name'|'status'>('code', 'asc')

  const sortedLocs   = useMemo(() => applySortFilter(filteredLocs,   locSort   as import('../shared/tableUtils').SortState<string>, (a, b) => a.code.localeCompare(b.code)), [filteredLocs,   locSort])
  const sortedZones  = useMemo(() => applySortFilter(filteredZones,  zoneSort  as import('../shared/tableUtils').SortState<string>, (a, b) => a.code.localeCompare(b.code)), [filteredZones,  zoneSort])
  const sortedAisles = useMemo(() => applySortFilter(filteredAisles, aisleSort as import('../shared/tableUtils').SortState<string>, (a, b) => a.code.localeCompare(b.code)), [filteredAisles, aisleSort])
  const sortedRacks  = useMemo(() => applySortFilter(filteredRacks,  rackSort  as import('../shared/tableUtils').SortState<string>, (a, b) => a.code.localeCompare(b.code)), [filteredRacks,  rackSort])
  const sortedBins   = useMemo(() => applySortFilter(filteredBins,   binSort   as import('../shared/tableUtils').SortState<string>, (a, b) => a.code.localeCompare(b.code)), [filteredBins,   binSort])

  const totalPages = Math.max(1, Math.ceil(activeFiltered.length / pageSize))
  const pagedLocs   = useMemo(() => sortedLocs.slice((page - 1) * pageSize, page * pageSize),   [sortedLocs, page, pageSize])
  const pagedZones  = useMemo(() => sortedZones.slice((page - 1) * pageSize, page * pageSize),  [sortedZones, page, pageSize])
  const pagedAisles = useMemo(() => sortedAisles.slice((page - 1) * pageSize, page * pageSize), [sortedAisles, page, pageSize])
  const pagedRacks  = useMemo(() => sortedRacks.slice((page - 1) * pageSize, page * pageSize),  [sortedRacks, page, pageSize])
  const pagedBins   = useMemo(() => sortedBins.slice((page - 1) * pageSize, page * pageSize),   [sortedBins, page, pageSize])

  const tabLabel = tab === 'locations' ? 'location' : tab === 'zones' ? 'zone' : tab === 'aisles' ? 'aisle' : tab === 'racks' ? 'rack' : 'bin'

  const summaryData = useMemo(() => {
    const total = activeFiltered.length
    const active =
      tab === 'locations' ? filteredLocs.filter(x => x.status === 'Active').length :
      tab === 'zones'     ? filteredZones.filter(x => x.status === 'Active').length :
      tab === 'aisles'    ? filteredAisles.filter(x => x.status === 'Active').length :
      tab === 'racks'     ? filteredRacks.filter(x => x.status === 'Active').length :
                            filteredBins.filter(x => x.status === 'Active').length
    return { total, active, inactive: total - active }
  }, [tab, activeFiltered, filteredLocs, filteredZones, filteredAisles, filteredRacks, filteredBins])

  const Pagination = () => (
    <div className="coa-pagination">
      <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
      <span className="coa-pagination-info">Page {page} of {totalPages} · {activeFiltered.length} {tabLabel}{activeFiltered.length !== 1 ? 's' : ''}</span>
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

  const deleteLabel = () => {
    if (deleteId === null) return ''
    const arr = tab === 'locations' ? data.locations : tab === 'zones' ? data.zones : tab === 'aisles' ? data.aisles : tab === 'racks' ? data.racks : data.bins
    return (arr.find(x => x.id === deleteId) as { name: string } | undefined)?.name ?? ''
  }
  const emptyHint = (total: number, hint: string) => total === 0 ? hint : 'No results match the current filters.'

  return (
    <div className="coa-page">

      {data.locations.length > 0 && (
        <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
          <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
          <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
            <strong style={{ color: '#1e293b' }}>{summaryData.total}</strong>
            <span style={{ color: '#6b7280', fontWeight: 400 }}> {tabLabel}{summaryData.total !== 1 ? 's' : ''}</span>
          </span>
          {(summaryData.active > 0 || summaryData.inactive > 0) && <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>}
          {summaryData.active > 0 && <span className="tab-count-badge tab-count-green">✓ {summaryData.active} active</span>}
          {summaryData.inactive > 0 && <span className="tab-count-badge tab-count-amber">{summaryData.inactive} inactive</span>}
        </div>
      )}

      {/* ── Empty state: no locations exist yet ── */}
      {data.locations.length === 0 && tab === 'locations' && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '4rem 1rem', gap: '1.2rem', textAlign: 'center' }}>
          <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#f0fdf4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <MapPin size={26} style={{ color: '#16a34a' }}/>
          </div>
          <div>
            <h3 style={{ margin: '0 0 0.35rem', fontSize: '1rem', color: '#1e293b', fontWeight: 600 }}>No warehouse locations yet</h3>
            <p style={{ margin: 0, fontSize: '0.86rem', color: '#6b7280', maxWidth: 380 }}>
              Create your first location (Warehouse, Store, Godown or Transit) to start managing zones, aisles, racks and bins.
            </p>
          </div>
          {canCreate && (
            <button
              className="coa-btn-primary"
              style={{ display: 'flex', alignItems: 'center', gap: 7 }}
              onClick={openCreate}
            >
              <Plus size={15}/> Create First Location
            </button>
          )}
        </div>
      )}

      {data.locations.length === 0 && tab !== 'locations' && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '4rem 1rem', gap: '1.2rem', textAlign: 'center' }}>
          <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#fef9c3', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Warehouse size={24} style={{ color: '#ca8a04' }}/>
          </div>
          <div>
            <h3 style={{ margin: '0 0 0.35rem', fontSize: '1rem', color: '#1e293b', fontWeight: 600 }}>No locations set up</h3>
            <p style={{ margin: 0, fontSize: '0.86rem', color: '#6b7280', maxWidth: 380 }}>
              {tab === 'zones' ? 'Zones' : tab === 'aisles' ? 'Aisles' : tab === 'racks' ? 'Racks' : 'Bins'} require at least one warehouse location to be created first.
            </p>
          </div>
          {canPage(WAREHOUSE_TAB_PAGE.locations) && (
            <button
              className="coa-btn-secondary"
              style={{ display: 'flex', alignItems: 'center', gap: 7 }}
              onClick={() => switchTab('locations')}
            >
              <MapPin size={15}/> Go to Locations
            </button>
          )}
        </div>
      )}

      {data.locations.length > 0 && <div className="coa-toolbar" style={{ flexWrap:'wrap' }}>
        <div className="coa-search-wrap" style={{ flex:'1 1 180px', minWidth:140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search code, name…" value={search} onChange={e => setSearch(e.target.value)}/>
        </div>
        {tab === 'zones' && <><select className="coa-filter-select" value={filterB} onChange={e => setFilterB(e.target.value)}><option value="">All Locations</option>{data.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select><select className="coa-filter-select" value={filterA} onChange={e => setFilterA(e.target.value)}><option value="">All Zone Types</option>{ZONE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></>}
        {tab === 'aisles' && <><select className="coa-filter-select" value={filterB} onChange={e => { setFilterB(e.target.value); setFilterC('') }}><option value="">All Zones</option>{data.zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}</select><select className="coa-filter-select" value={filterA} onChange={e => setFilterA(e.target.value)}><option value="">All Aisle Types</option>{AISLE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select>{filterC && <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:'0.78rem', color:'#4f46e5', background:'#ede9fe', padding:'2px 8px', borderRadius:20, fontWeight:500, whiteSpace:'nowrap' }}><MapIcon size={11}/>{locMap.get(Number(filterC))?.name ?? 'Location'}<button onClick={() => setFilterC('')} style={{ background:'none', border:'none', padding:0, cursor:'pointer', color:'#7c3aed', display:'flex', alignItems:'center' }}><X size={11}/></button></span>}</>}
        {(tab === 'racks' || tab === 'bins') && filterC && <span style={{ display:'inline-flex', alignItems:'center', gap:4, fontSize:'0.78rem', color:'#4f46e5', background:'#ede9fe', padding:'2px 8px', borderRadius:20, fontWeight:500, whiteSpace:'nowrap' }}><MapIcon size={11}/>{locMap.get(Number(filterC))?.name ?? 'Location'}<button onClick={() => setFilterC('')} style={{ background:'none', border:'none', padding:0, cursor:'pointer', color:'#7c3aed', display:'flex', alignItems:'center' }}><X size={11}/></button></span>}
        {tab === 'racks' && <select className="coa-filter-select" value={filterB} onChange={e => setFilterB(e.target.value)}><option value="">All Aisles</option>{data.aisles.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        {tab === 'bins' && <select className="coa-filter-select" value={filterB} onChange={e => setFilterB(e.target.value)}><option value="">All Racks</option>{data.racks.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
        <select className="coa-filter-select" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="">All Status</option><option value="Active">Active</option><option value="Inactive">Inactive</option></select>
        {canCreate && <button className="coa-btn-primary" onClick={openCreate} style={{ display:'flex', alignItems:'center', gap:'0.35rem', flexShrink:0 }}><Plus size={14}/>{tab === 'locations' ? 'Add Location' : tab === 'zones' ? 'Add Zone' : tab === 'aisles' ? 'Add Aisle' : tab === 'racks' ? 'Add Rack' : 'Add Bin'}</button>}
      </div>}

      {data.locations.length > 0 && tab === 'locations' && (
        <><div className="coa-table-wrap"><table className="coa-table">
          <thead><tr>
            <SortTh col="code"   label="Code"    sort={locSort} onSort={onLocSort}/>
            <SortTh col="name"   label="Name"    sort={locSort} onSort={onLocSort}/>
            <SortTh col="type"   label="Type"    sort={locSort} onSort={onLocSort}/>
            <th>Address</th>
            <th style={{ textAlign:'right' }}>Zones</th>
            <th style={{ textAlign:'right' }}>Aisles</th>
            <th style={{ textAlign:'right' }}>Racks</th>
            <th style={{ textAlign:'right' }}>Bins</th>
            <th style={{ textAlign:'right' }}>Movements</th>
            <SortTh col="status" label="Status"  sort={locSort} onSort={onLocSort}/>
            {canAct && <th style={{ textAlign:'center' }}>Actions</th>}
          </tr></thead>
          <tbody>
            {pagedLocs.length === 0 && <tr><td colSpan={canAct ? 11 : 10} className="coa-empty-row">{emptyHint(data.locations.length, 'No locations yet — click "Add Location" to create one.')}</td></tr>}
            {pagedLocs.map(loc => {
              const locZoneIds = data.zones.filter(z => z.locationId === loc.id).map(z => z.id)
              const locAisleIds = data.aisles.filter(a => locZoneIds.includes(a.zoneId)).map(a => a.id)
              const locRackIds  = data.racks.filter(r => locAisleIds.includes(r.aisleId)).map(r => r.id)
              const nZones  = locZoneIds.length
              const nAisles = locAisleIds.length
              const nRacks  = locRackIds.length
              const nBins   = data.bins.filter(b => locRackIds.includes(b.rackId)).length
              const isSelected = selectedId === loc.id
              return (
              <tr key={loc.id} style={{ cursor:'pointer', background: isSelected ? 'var(--bp-tint)' : undefined, outline: isSelected ? '1px solid var(--bp-light)' : undefined, outlineOffset:'-1px' }} onClick={() => setSelectedId(isSelected ? null : loc.id)}>
                <td style={{ borderLeft: isSelected ? '3px solid var(--bp)' : '3px solid transparent' }}><span className="coa-code">{loc.code}</span></td>
                <td style={{ fontWeight:500 }}>{loc.name}</td>
                <td><span style={{ display:'inline-flex', alignItems:'center', gap:'0.3rem', padding:'2px 8px', borderRadius:20, fontSize:'0.72rem', fontWeight:600, background:LOC_COLORS[loc.type].bg, color:LOC_COLORS[loc.type].color }}>{LOC_ICONS[loc.type]}{loc.type}</span></td>
                <td style={{ color:'#64748b', fontSize:'0.82rem', maxWidth:200, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{loc.address || '—'}</td>
                <td style={{ textAlign:'right' }} onClick={e => e.stopPropagation()}>{nZones > 0 ? <button onClick={() => jumpToTab('zones', loc.id)} style={{ background:'none', border:'none', cursor:'pointer', color:'#4f46e5', fontWeight:600, fontSize:'0.82rem', padding:0 }}>{nZones}</button> : <span style={{ color:'#94a3b8', fontSize:'0.82rem' }}>0</span>}</td>
                <td style={{ textAlign:'right' }} onClick={e => e.stopPropagation()}>{nAisles > 0 ? <button onClick={() => jumpToTabByLoc('aisles', loc.id)} style={{ background:'none', border:'none', cursor:'pointer', color:'#4f46e5', fontWeight:600, fontSize:'0.82rem', padding:0 }}>{nAisles}</button> : <span style={{ color:'#94a3b8', fontSize:'0.82rem' }}>0</span>}</td>
                <td style={{ textAlign:'right' }} onClick={e => e.stopPropagation()}>{nRacks > 0 ? <button onClick={() => jumpToTabByLoc('racks', loc.id)} style={{ background:'none', border:'none', cursor:'pointer', color:'#4f46e5', fontWeight:600, fontSize:'0.82rem', padding:0 }}>{nRacks}</button> : <span style={{ color:'#94a3b8', fontSize:'0.82rem' }}>0</span>}</td>
                <td style={{ textAlign:'right' }} onClick={e => e.stopPropagation()}>{nBins > 0 ? <button onClick={() => jumpToTabByLoc('bins', loc.id)} style={{ background:'none', border:'none', cursor:'pointer', color:'#4f46e5', fontWeight:600, fontSize:'0.82rem', padding:0 }}>{nBins}</button> : <span style={{ color:'#94a3b8', fontSize:'0.82rem' }}>0</span>}</td>
                <td style={{ textAlign:'right', fontSize:'0.82rem', color:'#475569' }}>{data.movements.filter(m => m.fromLocationId === loc.id || m.toLocationId === loc.id).length}</td>
                <td><StatusBadge active={loc.status === 'Active'}/></td>
                {canAct && <td className="coa-actions" style={{ justifyContent:'center' }} onClick={e => e.stopPropagation()}><button className="coa-btn-edit" style={{ color:'#7c3aed' }} onClick={() => setLogItem({ id: loc.id, code: loc.code })} title="Activity Log"><Clock size={13}/></button>{canEdit && <button className="coa-btn-edit" onClick={() => openEdit(loc as unknown as Record<string, unknown>)}><Pencil size={13}/></button>}{canDelete && <button className="coa-btn-edit" style={{ color:'#dc2626' }} onClick={() => setDeleteId(loc.id)}><Trash2 size={13}/></button>}</td>}
              </tr>
            )})}
          </tbody>
        </table></div><Pagination /></>)
      }

      {data.locations.length > 0 && tab === 'zones' && (
        <><div className="coa-table-wrap"><table className="coa-table">
          <thead><tr>
            <SortTh col="code"     label="Code"      sort={zoneSort} onSort={onZoneSort}/>
            <SortTh col="name"     label="Name"      sort={zoneSort} onSort={onZoneSort}/>
            <SortTh col="zoneType" label="Zone Type" sort={zoneSort} onSort={onZoneSort}/>
            <th>Location</th><th>Description</th>
            <th style={{ textAlign:'right' }}>Aisles</th>
            <SortTh col="status"   label="Status"    sort={zoneSort} onSort={onZoneSort}/>
            {canAct && <th style={{ textAlign:'center' }}>Actions</th>}
          </tr></thead>
          <tbody>
            {pagedZones.length === 0 && <tr><td colSpan={canAct ? 8 : 7} className="coa-empty-row">{emptyHint(data.zones.length, 'No zones yet — add a location first.')}</td></tr>}
            {pagedZones.map(z => { const c = ZONE_COLORS[z.zoneType]; const isSelected = selectedId === z.id; return (
              <tr key={z.id} style={{ cursor:'pointer', background: isSelected ? 'var(--bp-tint)' : undefined, outline: isSelected ? '1px solid var(--bp-light)' : undefined, outlineOffset:'-1px' }} onClick={() => setSelectedId(isSelected ? null : z.id)}>
                <td style={{ borderLeft: isSelected ? '3px solid var(--bp)' : '3px solid transparent' }}><span className="coa-code">{z.code}</span></td>
                <td style={{ fontWeight:500 }}>{z.name}</td>
                <td><span style={{ padding:'2px 8px', borderRadius:20, fontSize:'0.72rem', fontWeight:600, background:c.bg, color:c.color }}>{z.zoneType}</span></td>
                <td style={{ color:'#64748b', fontSize:'0.82rem' }}>{locMap.get(z.locationId)?.name ?? '—'}</td>
                <td style={{ color:'#64748b', fontSize:'0.82rem', maxWidth:180, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{z.description || '—'}</td>
                <td style={{ textAlign:'right' }} onClick={e => e.stopPropagation()}>{(() => { const n = data.aisles.filter(a => a.zoneId === z.id).length; return n > 0 ? <button onClick={() => jumpToTab('aisles', z.id)} style={{ background:'none', border:'none', cursor:'pointer', color:'#4f46e5', fontWeight:600, fontSize:'0.82rem', padding:0 }}>{n}</button> : <span style={{ color:'#94a3b8', fontSize:'0.82rem' }}>0</span> })()}</td>
                <td><StatusBadge active={z.status === 'Active'}/></td>
                {canAct && <td className="coa-actions" style={{ justifyContent:'center' }} onClick={e => e.stopPropagation()}><button className="coa-btn-edit" style={{ color:'#7c3aed' }} onClick={() => setLogItem({ id: z.id, code: z.code })} title="Activity Log"><Clock size={13}/></button>{canEdit && <button className="coa-btn-edit" onClick={() => openEdit(z as unknown as Record<string, unknown>)}><Pencil size={13}/></button>}{canDelete && <button className="coa-btn-edit" style={{ color:'#dc2626' }} onClick={() => setDeleteId(z.id)}><Trash2 size={13}/></button>}</td>}
              </tr>
            )})}
          </tbody>
        </table></div><Pagination /></>)
      }

      {data.locations.length > 0 && tab === 'aisles' && (
        <><div className="coa-table-wrap"><table className="coa-table">
          <thead><tr>
            <SortTh col="code"      label="Code"       sort={aisleSort} onSort={onAisleSort}/>
            <SortTh col="name"      label="Name"       sort={aisleSort} onSort={onAisleSort}/>
            <SortTh col="aisleType" label="Aisle Type" sort={aisleSort} onSort={onAisleSort}/>
            <th>Zone</th><th>Location</th>
            <th style={{ textAlign:'right' }}>Racks</th>
            <SortTh col="status"    label="Status"     sort={aisleSort} onSort={onAisleSort}/>
            {canAct && <th style={{ textAlign:'center' }}>Actions</th>}
          </tr></thead>
          <tbody>
            {pagedAisles.length === 0 && <tr><td colSpan={canAct ? 8 : 7} className="coa-empty-row">{emptyHint(data.aisles.length, 'No aisles yet — create zones first.')}</td></tr>}
            {pagedAisles.map(a => { const zone = zoneMap.get(a.zoneId); const isSelected = selectedId === a.id; return (
              <tr key={a.id} style={{ cursor:'pointer', background: isSelected ? 'var(--bp-tint)' : undefined, outline: isSelected ? '1px solid var(--bp-light)' : undefined, outlineOffset:'-1px' }} onClick={() => setSelectedId(isSelected ? null : a.id)}>
                <td style={{ borderLeft: isSelected ? '3px solid var(--bp)' : '3px solid transparent' }}><span className="coa-code">{a.code}</span></td>
                <td style={{ fontWeight:500 }}>{a.name}</td>
                <td><span style={{ padding:'2px 8px', borderRadius:20, fontSize:'0.72rem', fontWeight:600, background: a.aisleType === 'Vehicle' ? '#fef9c3' : '#f1f5f9', color: a.aisleType === 'Vehicle' ? '#a16207' : '#475569' }}>{a.aisleType}</span></td>
                <td style={{ color:'#64748b', fontSize:'0.82rem' }}>{zone?.name ?? '—'}</td>
                <td style={{ color:'#94a3b8', fontSize:'0.78rem' }}>{zone ? (locMap.get(zone.locationId)?.name ?? '—') : '—'}</td>
                <td style={{ textAlign:'right' }} onClick={e => e.stopPropagation()}>{(() => { const n = data.racks.filter(r => r.aisleId === a.id).length; return n > 0 ? <button onClick={() => jumpToTab('racks', a.id)} style={{ background:'none', border:'none', cursor:'pointer', color:'#4f46e5', fontWeight:600, fontSize:'0.82rem', padding:0 }}>{n}</button> : <span style={{ color:'#94a3b8', fontSize:'0.82rem' }}>0</span> })()}</td>
                <td><StatusBadge active={a.status === 'Active'}/></td>
                {canAct && <td className="coa-actions" style={{ justifyContent:'center' }} onClick={e => e.stopPropagation()}><button className="coa-btn-edit" style={{ color:'#7c3aed' }} onClick={() => setLogItem({ id: a.id, code: a.code })} title="Activity Log"><Clock size={13}/></button>{canEdit && <button className="coa-btn-edit" onClick={() => openEdit(a as unknown as Record<string, unknown>)}><Pencil size={13}/></button>}{canDelete && <button className="coa-btn-edit" style={{ color:'#dc2626' }} onClick={() => setDeleteId(a.id)}><Trash2 size={13}/></button>}</td>}
              </tr>
            )})}
          </tbody>
        </table></div><Pagination /></>)
      }

      {data.locations.length > 0 && tab === 'racks' && (
        <><div className="coa-table-wrap"><table className="coa-table">
          <thead><tr>
            <SortTh col="code"   label="Code"         sort={rackSort} onSort={onRackSort}/>
            <SortTh col="name"   label="Name"         sort={rackSort} onSort={onRackSort}/>
            <th>Aisle</th><th>Zone</th>
            <th style={{ textAlign:'right' }}>Shelf Levels</th>
            <th style={{ textAlign:'right' }}>Bins</th>
            <SortTh col="status" label="Status"       sort={rackSort} onSort={onRackSort}/>
            {canAct && <th style={{ textAlign:'center' }}>Actions</th>}
          </tr></thead>
          <tbody>
            {pagedRacks.length === 0 && <tr><td colSpan={canAct ? 8 : 7} className="coa-empty-row">{emptyHint(data.racks.length, 'No racks yet — create aisles first.')}</td></tr>}
            {pagedRacks.map(r => { const aisle = aisleMap.get(r.aisleId); const isSelected = selectedId === r.id; return (
              <tr key={r.id} style={{ cursor:'pointer', background: isSelected ? 'var(--bp-tint)' : undefined, outline: isSelected ? '1px solid var(--bp-light)' : undefined, outlineOffset:'-1px' }} onClick={() => setSelectedId(isSelected ? null : r.id)}>
                <td style={{ borderLeft: isSelected ? '3px solid var(--bp)' : '3px solid transparent' }}><span className="coa-code">{r.code}</span></td>
                <td style={{ fontWeight:500 }}>{r.name}</td>
                <td style={{ color:'#64748b', fontSize:'0.82rem' }}>{aisle?.name ?? '—'}</td>
                <td style={{ color:'#94a3b8', fontSize:'0.78rem' }}>{aisle ? (zoneMap.get(aisle.zoneId)?.name ?? '—') : '—'}</td>
                <td style={{ textAlign:'right', fontSize:'0.82rem', color:'#475569' }}>{r.levels}</td>
                <td style={{ textAlign:'right' }} onClick={e => e.stopPropagation()}>{(() => { const n = data.bins.filter(b => b.rackId === r.id).length; return n > 0 ? <button onClick={() => jumpToTab('bins', r.id)} style={{ background:'none', border:'none', cursor:'pointer', color:'#4f46e5', fontWeight:600, fontSize:'0.82rem', padding:0 }}>{n}</button> : <span style={{ color:'#94a3b8', fontSize:'0.82rem' }}>0</span> })()}</td>
                <td><StatusBadge active={r.status === 'Active'}/></td>
                {canAct && <td className="coa-actions" style={{ justifyContent:'center' }} onClick={e => e.stopPropagation()}><button className="coa-btn-edit" style={{ color:'#7c3aed' }} onClick={() => setLogItem({ id: r.id, code: r.code })} title="Activity Log"><Clock size={13}/></button>{canEdit && <button className="coa-btn-edit" onClick={() => openEdit(r as unknown as Record<string, unknown>)}><Pencil size={13}/></button>}{canDelete && <button className="coa-btn-edit" style={{ color:'#dc2626' }} onClick={() => setDeleteId(r.id)}><Trash2 size={13}/></button>}</td>}
              </tr>
            )})}
          </tbody>
        </table></div><Pagination /></>)
      }

      {data.locations.length > 0 && tab === 'bins' && (
        <><div className="coa-table-wrap"><table className="coa-table">
          <thead><tr>
            <SortTh col="code"   label="Code"         sort={binSort} onSort={onBinSort}/>
            <SortTh col="name"   label="Name"         sort={binSort} onSort={onBinSort}/>
            <th>Rack</th><th>Aisle</th><th>Zone</th>
            <th style={{ textAlign:'right' }}>Capacity</th>
            <th style={{ textAlign:'right' }}>Stock</th>
            <SortTh col="status" label="Status"       sort={binSort} onSort={onBinSort}/>
            {canAct && <th style={{ textAlign:'center' }}>Actions</th>}
          </tr></thead>
          <tbody>
            {pagedBins.length === 0 && <tr><td colSpan={canAct ? 9 : 8} className="coa-empty-row">{emptyHint(data.bins.length, 'No bins yet — create racks first.')}</td></tr>}
            {pagedBins.map(b => { const rack = rackMap.get(b.rackId); const aisle = rack ? aisleMap.get(rack.aisleId) : undefined; const zone = aisle ? zoneMap.get(aisle.zoneId) : undefined; const isSelected = selectedId === b.id; return (
              <tr key={b.id} style={{ cursor:'pointer', background: isSelected ? 'var(--bp-tint)' : undefined, outline: isSelected ? '1px solid var(--bp-light)' : undefined, outlineOffset:'-1px' }} onClick={() => setSelectedId(isSelected ? null : b.id)}>
                <td style={{ borderLeft: isSelected ? '3px solid var(--bp)' : '3px solid transparent' }}><span className="coa-code">{b.code}</span></td>
                <td style={{ fontWeight:500 }}>{b.name}{b.isDefault && <span title="Stock is kept here unless another bin is chosen" style={{ marginLeft:6, padding:'1px 6px', borderRadius:999, background:'#eff6ff', color:'#1d4ed8', fontSize:'0.66rem', fontWeight:700 }}>Default</span>}</td>
                <td style={{ color:'#64748b', fontSize:'0.82rem' }}>{rack?.name ?? '—'}</td>
                <td style={{ color:'#64748b', fontSize:'0.82rem' }}>{aisle?.name ?? '—'}</td>
                <td style={{ color:'#94a3b8', fontSize:'0.78rem' }}>{zone?.name ?? '—'}</td>
                <td style={{ textAlign:'right', fontSize:'0.82rem', color:'#475569' }}>{b.capacity > 0 ? b.capacity.toLocaleString('en-IN') : 'Unlimited'}</td>
                <td style={{ textAlign:'right', fontSize:'0.82rem', color: binTotal(b.id) ? '#1e293b' : '#94a3b8', fontWeight: binTotal(b.id) ? 600 : 400 }} title={binTip(b.id) || 'Empty'}>
                  {binTotal(b.id) ? `${binTotal(b.id).toLocaleString('en-IN')} · ${[...(binStock.get(b.id)?.values() ?? [])].filter(q => Math.abs(q) > 0.0005).length} product(s)` : 'Empty'}
                </td>
                <td><StatusBadge active={b.status === 'Active'}/></td>
                {canAct && <td className="coa-actions" style={{ justifyContent:'center' }} onClick={e => e.stopPropagation()}><button className="coa-btn-edit" style={{ color:'#7c3aed' }} onClick={() => setLogItem({ id: b.id, code: b.code })} title="Activity Log"><Clock size={13}/></button>{canEdit && <button className="coa-btn-edit" onClick={() => openEdit(b as unknown as Record<string, unknown>)}><Pencil size={13}/></button>}{canDelete && <button className="coa-btn-edit" style={{ color:'#dc2626' }} onClick={() => setDeleteId(b.id)}><Trash2 size={13}/></button>}</td>}
              </tr>
            )})}
          </tbody>
        </table></div><Pagination /></>)
      }

      {showForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width:'min(520px,96vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title">{editId !== null ? 'Edit' : 'Create'} {tab === 'locations' ? 'Location' : tab === 'zones' ? 'Zone' : tab === 'aisles' ? 'Aisle' : tab === 'racks' ? 'Rack / Shelf' : 'Bin'}</span>
              <button className="coa-modal-close" onClick={() => setShowForm(false)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns:'1fr 1fr' }}>
                <label>Code <span className="req">*</span><input maxLength={20} value={String(form.code ?? '')} onChange={setF('code')} placeholder="e.g. WH-01" className={fe.cls('code')}/><FieldError msg={fe.errors.code}/></label>
                <label>Name <span className="req">*</span><input maxLength={80} value={String(form.name ?? '')} onChange={setF('name')} placeholder="Display name" className={fe.cls('name')}/><FieldError msg={fe.errors.name}/></label>
              </div>
              {tab === 'locations' && (
                <div className="coa-form-grid" style={{ gridTemplateColumns:'1fr 1fr', marginTop:'0.75rem' }}>
                  <label>Type<select value={String(form.type ?? 'Warehouse')} onChange={setF('type')}>{LOC_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
                  <label>Status<select value={String(form.status ?? 'Active')} onChange={setF('status')}>{STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
                  <label style={{ gridColumn:'span 2' }}>Address<input maxLength={2000} value={String(form.address ?? '')} onChange={setF('address')} placeholder="Street, City, State, PIN"/></label>
                </div>
              )}
              {tab === 'zones' && (
                <div className="coa-form-grid" style={{ gridTemplateColumns:'1fr 1fr', marginTop:'0.75rem' }}>
                  <label>Location <span className="req">*</span><select value={String(form.locationId ?? '')} onChange={setF('locationId')} className={fe.cls('locationId')}><option value="">— Select Location —</option>{data.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select><FieldError msg={fe.errors.locationId}/></label>
                  <label>Zone Type<select value={String(form.zoneType ?? 'Standard')} onChange={setF('zoneType')}>{ZONE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
                  <label>Status<select value={String(form.status ?? 'Active')} onChange={setF('status')}>{STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
                  <label style={{ gridColumn:'span 2' }}>Description<input maxLength={2000} value={String(form.description ?? '')} onChange={setF('description')} placeholder="Optional"/></label>
                </div>
              )}
              {tab === 'aisles' && (
                <div className="coa-form-grid" style={{ gridTemplateColumns:'1fr 1fr', marginTop:'0.75rem' }}>
                  <label>Zone <span className="req">*</span><select value={String(form.zoneId ?? '')} onChange={setF('zoneId')} className={fe.cls('zoneId')}><option value="">— Select Zone —</option>{data.zones.map(z => <option key={z.id} value={z.id}>{z.name} ({locMap.get(z.locationId)?.name ?? '?'})</option>)}</select><FieldError msg={fe.errors.zoneId}/></label>
                  <label>Aisle Type<select value={String(form.aisleType ?? 'Walking')} onChange={setF('aisleType')}>{AISLE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
                  <label>Status<select value={String(form.status ?? 'Active')} onChange={setF('status')}>{STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
                </div>
              )}
              {tab === 'racks' && (
                <div className="coa-form-grid" style={{ gridTemplateColumns:'1fr 1fr', marginTop:'0.75rem' }}>
                  <label>Aisle <span className="req">*</span><select value={String(form.aisleId ?? '')} onChange={setF('aisleId')} className={fe.cls('aisleId')}><option value="">— Select Aisle —</option>{data.aisles.map(a => <option key={a.id} value={a.id}>{a.name} ({zoneMap.get(a.zoneId)?.name ?? '?'})</option>)}</select><FieldError msg={fe.errors.aisleId}/></label>
                  <label>Shelf Levels<input type="number" min={1} max={20} value={String(form.levels ?? 1)} onChange={setF('levels')}/></label>
                  <label>Status<select value={String(form.status ?? 'Active')} onChange={setF('status')}>{STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
                </div>
              )}
              {tab === 'bins' && (
                <div className="coa-form-grid" style={{ gridTemplateColumns:'1fr 1fr', marginTop:'0.75rem' }}>
                  <label>Rack <span className="req">*</span><select value={String(form.rackId ?? '')} onChange={setF('rackId')} className={fe.cls('rackId')}><option value="">— Select Rack —</option>{data.racks.map(r => <option key={r.id} value={r.id}>{r.name} ({aisleMap.get(r.aisleId)?.name ?? '?'})</option>)}</select><FieldError msg={fe.errors.rackId}/></label>
                  <label>Capacity (units, 0 = unlimited)<input type="number" min={0} value={String(form.capacity ?? 0)} onChange={setF('capacity')}/></label>
                  <label>Status<select value={String(form.status ?? 'Active')} onChange={setF('status')}>{STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
                </div>
              )}
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => { void save() }}>{editId !== null ? 'Save Changes' : 'Create'}</button>
            </div>
          </div>
        </div>
      )}

      {logItem && <ActivityLogViewer docType={tabDocType(tab)} docId={logItem.id} docNo={logItem.code} onClose={() => setLogItem(null)} />}

      {deleteId !== null && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width:'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete {tab === 'locations' ? 'Location' : tab === 'zones' ? 'Zone' : tab === 'aisles' ? 'Aisle' : tab === 'racks' ? 'Rack' : 'Bin'}</h4>
              <button className="coa-modal-close" onClick={() => setDeleteId(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize:'0.88rem', color:'#475569' }}>Delete <strong>{deleteLabel()}</strong>? This action cannot be undone.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setDeleteId(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => { void doDelete() }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
