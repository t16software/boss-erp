import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, Landmark, TrendingDown, CheckCircle2, AlertTriangle } from 'lucide-react'
import type { Asset, AssetStatus } from '../../types'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_ASSETS: Asset[] = [
  { id: 1, name: 'CNC Machine A1',       category: 'Machinery',     location: 'Factory Floor',    purchaseDate: '2022-06-15', purchaseValue: 850000, bookValue: 680000, status: 'Active',         serialNo: 'CNC-2022-001', tenantId: 1 },
  { id: 2, name: 'Office Laptop Fleet',   category: 'IT Equipment',  location: 'Head Office',      purchaseDate: '2023-01-10', purchaseValue: 450000, bookValue: 315000, status: 'Active',         serialNo: 'LAP-2023-015', tenantId: 1 },
  { id: 3, name: 'Conference Table Set',  category: 'Furniture',     location: 'Board Room',       purchaseDate: '2021-03-20', purchaseValue: 75000,  bookValue: 45000,  status: 'Active',         serialNo: 'FRN-2021-003', tenantId: 1 },
  { id: 4, name: 'Delivery Van MH-04',    category: 'Vehicle',       location: 'Transport Yard',   purchaseDate: '2020-08-05', purchaseValue: 620000, bookValue: 310000, status: 'In Maintenance', serialNo: 'VEH-2020-004', tenantId: 1 },
  { id: 5, name: 'Air Compressor B2',     category: 'Machinery',     location: 'Factory Floor',    purchaseDate: '2019-11-25', purchaseValue: 125000, bookValue: 25000,  status: 'Disposed',       serialNo: 'ACM-2019-002', tenantId: 1 },
  { id: 6, name: 'Server Rack Unit',      category: 'IT Equipment',  location: 'Data Centre',      purchaseDate: '2023-07-01', purchaseValue: 320000, bookValue: 256000, status: 'Active',         serialNo: 'SRV-2023-001', tenantId: 1 },
]

const ASSET_STATUSES: AssetStatus[] = ['Active', 'In Maintenance', 'Disposed', 'Transferred']
const STATUS_COLORS: Record<AssetStatus, string> = {
  Active: '#22c55e', 'In Maintenance': '#f59e0b', Disposed: '#ef4444', Transferred: '#3b82f6',
}
const CATEGORIES = ['Machinery', 'IT Equipment', 'Furniture', 'Vehicle', 'Land & Building', 'Other']

type Tab = 'assets' | 'depreciation'
let _id = 400
const nextId = () => ++_id

const blankAsset = (tenantId: number): Omit<Asset, 'id'> => ({
  name: '', category: 'IT Equipment', location: '', purchaseDate: '', purchaseValue: 0, bookValue: 0, status: 'Active', serialNo: '', tenantId,
})

function fmtCur(n: number) {
  if (n >= 100000) return '' + (n / 100000).toFixed(1) + 'L'
  if (n >= 1000)   return '' + (n / 1000).toFixed(1) + 'K'
  return '' + n.toLocaleString('en-IN')
}

export default function AssetsPage({ canWrite, tenantId, onSuccess, onError }: Props) {
  const [tab, setTab] = useState<Tab>('assets')
  const [assets, setAssets] = useState<Asset[]>(SEED_ASSETS)
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<{ open: boolean; item: Omit<Asset, 'id'> & { id?: number } } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)

  const totalAssets  = assets.length
  const activeAssets = assets.filter(a => a.status === 'Active').length
  const totalBook    = assets.reduce((s, a) => s + a.bookValue, 0)
  const inMaint      = assets.filter(a => a.status === 'In Maintenance').length

  function saveAsset(item: NonNullable<typeof modal>['item']) {
    if (!item.name.trim()) { onError('Asset name is required.'); return }
    if (item.id) {
      setAssets(p => p.map(a => a.id === item.id ? { ...item, id: item.id! } : a))
      onSuccess('Asset updated.')
    } else {
      setAssets(p => [...p, { ...item, id: nextId() }])
      onSuccess('Asset added.')
    }
    setModal(null)
  }

  const q = search.toLowerCase()
  const filtered = assets.filter(a => !q || a.name.toLowerCase().includes(q) || a.category.toLowerCase().includes(q) || a.location.toLowerCase().includes(q))
  const sortedByDepr = [...filtered].sort((a, b) => (b.purchaseValue - b.bookValue) - (a.purchaseValue - a.bookValue))

  const TABS: { key: Tab; label: string }[] = [
    { key: 'assets',       label: '🏭 Assets' },
    { key: 'depreciation', label: '📉 Depreciation' },
  ]

  const renderTable = (rows: Asset[]) => (
    <div className="assets-table-wrap">
      <table className="assets-table">
        <thead><tr><th>Name</th><th>Category</th><th>Location</th><th>Purchase Value</th><th>Book Value</th><th>Depreciation</th><th>Status</th>{canWrite && <th></th>}</tr></thead>
        <tbody>
          {rows.map(a => (
            <tr key={a.id}>
              <td><strong>{a.name}</strong><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{a.serialNo}</div></td>
              <td>{a.category}</td>
              <td>{a.location}</td>
              <td>{fmtCur(a.purchaseValue)}</td>
              <td>{fmtCur(a.bookValue)}</td>
              <td style={{ color: '#ef4444', fontWeight: 600 }}>{fmtCur(a.purchaseValue - a.bookValue)}</td>
              <td><span className="assets-badge" style={{ background: STATUS_COLORS[a.status] + '20', color: STATUS_COLORS[a.status] }}>{a.status}</span></td>
              {canWrite && (
                <td className="assets-row-actions">
                  <button className="assets-icon-btn" onClick={() => setModal({ open: true, item: { ...a } })}><Pencil size={12}/></button>
                  <button className="assets-icon-btn danger" onClick={() => setDeleteConfirm(a.id)}><Trash2 size={12}/></button>
                </td>
              )}
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={8} className="assets-empty">No assets found.</td></tr>}
        </tbody>
      </table>
    </div>
  )

  return (
    <div className="module-card assets-shell">
      <div className="assets-kpi-row">
        <div className="assets-kpi"><div className="assets-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><Landmark size={16}/></div><div><div className="assets-kpi-val">{totalAssets}</div><div className="assets-kpi-lbl">Total Assets</div></div></div>
        <div className="assets-kpi"><div className="assets-kpi-icon" style={{ background: '#dcfce7', color: '#22c55e' }}><CheckCircle2 size={16}/></div><div><div className="assets-kpi-val">{activeAssets}</div><div className="assets-kpi-lbl">Active</div></div></div>
        <div className="assets-kpi"><div className="assets-kpi-icon" style={{ background: '#f3e8ff', color: '#8b5cf6' }}><TrendingDown size={16}/></div><div><div className="assets-kpi-val">{fmtCur(totalBook)}</div><div className="assets-kpi-lbl">Book Value</div></div></div>
        <div className="assets-kpi"><div className="assets-kpi-icon" style={{ background: '#fef3c7', color: '#f59e0b' }}><AlertTriangle size={16}/></div><div><div className="assets-kpi-val">{inMaint}</div><div className="assets-kpi-lbl">Under Maintenance</div></div></div>
      </div>

      <div className="assets-toolbar">
        <div className="assets-tabs">
          {TABS.map(t => (
            <button key={t.key} className={`assets-tab${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="assets-toolbar-right">
          <div className="assets-search">
            <Search size={13} className="assets-si"/>
            <input className="assets-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="assets-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && tab === 'assets' && (
            <button className="assets-add-btn" onClick={() => setModal({ open: true, item: blankAsset(tenantId) })}>
              <Plus size={14}/> Add Asset
            </button>
          )}
        </div>
      </div>

      {tab === 'assets'       && renderTable(filtered)}
      {tab === 'depreciation' && renderTable(sortedByDepr)}

      {modal?.open && (
        <div className="assets-overlay" onClick={e => { if (e.target === e.currentTarget) setModal(null) }}>
          <div className="assets-modal">
            <div className="assets-modal-hd"><span>{modal.item.id ? 'Edit Asset' : 'New Asset'}</span><button className="coa-modal-close" onClick={() => setModal(null)}><X size={15}/></button></div>
            <div className="assets-modal-body">
              <div className="assets-form-grid">
                <label className="assets-form-full">Asset Name *<input className="assets-input" value={modal.item.name} onChange={e => setModal(p => p && { ...p, item: { ...p.item, name: e.target.value } })} /></label>
                <label>Category
                  <select className="assets-input" value={modal.item.category} onChange={e => setModal(p => p && { ...p, item: { ...p.item, category: e.target.value } })}>
                    {CATEGORIES.map(c => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <label>Serial No<input className="assets-input" value={modal.item.serialNo} onChange={e => setModal(p => p && { ...p, item: { ...p.item, serialNo: e.target.value } })} /></label>
                <label>Location<input className="assets-input" value={modal.item.location} onChange={e => setModal(p => p && { ...p, item: { ...p.item, location: e.target.value } })} /></label>
                <label>Purchase Date<input className="assets-input" type="date" value={modal.item.purchaseDate} onChange={e => setModal(p => p && { ...p, item: { ...p.item, purchaseDate: e.target.value } })} /></label>
                <label>Purchase Value<input className="assets-input" type="number" min={0} value={modal.item.purchaseValue} onChange={e => setModal(p => p && { ...p, item: { ...p.item, purchaseValue: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Book Value<input className="assets-input" type="number" min={0} value={modal.item.bookValue} onChange={e => setModal(p => p && { ...p, item: { ...p.item, bookValue: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Status
                  <select className="assets-input" value={modal.item.status} onChange={e => setModal(p => p && { ...p, item: { ...p.item, status: e.target.value as AssetStatus } })}>
                    {ASSET_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
              </div>
            </div>
            <div className="assets-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveAsset(modal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm !== null && (
        <div className="assets-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="assets-modal assets-modal-sm">
            <div className="assets-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="assets-modal-body"><p style={{ color: '#475569', margin: 0 }}>Are you sure you want to delete this asset?</p></div>
            <div className="assets-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="assets-delete-btn" onClick={() => { setAssets(p => p.filter(a => a.id !== deleteConfirm)); onSuccess('Asset deleted.'); setDeleteConfirm(null) }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
