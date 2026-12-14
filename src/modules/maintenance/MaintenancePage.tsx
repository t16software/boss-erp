import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, Wrench, Clock, CheckCircle2, IndianRupee } from 'lucide-react'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import type { MaintenanceRequest, MaintenancePriority, MaintenanceStatus } from '../../types'
import { localToday } from '../../services/dates'
import { usePagedRows } from '../shared/tableUtils'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED: MaintenanceRequest[] = [
  { id: 1, title: 'AC Unit Not Cooling',         location: 'Floor 3 - Conference Room', category: 'HVAC',       priority: 'High',   status: 'In Progress', cost: 4500,  reportedAt: '2026-04-18', tenantId: 1 },
  { id: 2, title: 'Office Printer Jam',           location: 'Floor 2 - Workstation',     category: 'Equipment',  priority: 'Medium', status: 'Open',        cost: 0,     reportedAt: '2026-04-19', tenantId: 1 },
  { id: 3, title: 'Leaking Pipe in Washroom',     location: 'Ground Floor',              category: 'Plumbing',   priority: 'High',   status: 'Completed',   cost: 2200,  reportedAt: '2026-04-15', tenantId: 1 },
  { id: 4, title: 'Broken Window Latch',          location: 'Floor 1 - Cabin A',         category: 'Carpentry',  priority: 'Low',    status: 'Open',        cost: 0,     reportedAt: '2026-04-20', tenantId: 1 },
  { id: 5, title: 'Server Room UPS Battery Swap', location: 'Server Room B2',            category: 'Electrical', priority: 'Critical', status: 'Completed', cost: 18000, reportedAt: '2026-04-10', tenantId: 1 },
]

const PRIORITIES: MaintenancePriority[] = ['Low', 'Medium', 'High', 'Critical']
const STATUSES: MaintenanceStatus[] = ['Open', 'In Progress', 'Completed', 'Cancelled']
const CATEGORIES = ['Electrical', 'Plumbing', 'HVAC', 'Carpentry', 'Equipment', 'IT', 'Other']

const PRIORITY_COLORS: Record<MaintenancePriority, string> = {
  Low: '#22c55e', Medium: '#f59e0b', High: '#f97316', Critical: '#ef4444',
}
const STATUS_COLORS: Record<MaintenanceStatus, string> = {
  Open: '#3b82f6', 'In Progress': '#f59e0b', Completed: '#22c55e', Cancelled: '#94a3b8',
}

type Tab = 'requests' | 'schedule'
let _id = 1100
const nextId = () => ++_id

const blank = (tenantId: number): Omit<MaintenanceRequest, 'id'> => ({
  title: '', location: '', category: 'Equipment', priority: 'Medium', status: 'Open', cost: 0,
  reportedAt: localToday(), tenantId,
})

export default function MaintenancePage({ canWrite, tenantId, onSuccess }: Props) {
  const [tab,      setTab]      = useState<Tab>('requests')
  const [requests, setRequests] = useState<MaintenanceRequest[]>(SEED)
  const [search,   setSearch]   = useState('')
  const [modal,    setModal]    = useState<{ open: boolean; item: Omit<MaintenanceRequest, 'id'> & { id?: number } } | null>(null)
  const fe = useFieldErrors(modal?.item)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)

  const open        = requests.filter(r => r.status === 'Open').length
  const inProgress  = requests.filter(r => r.status === 'In Progress').length
  const completed   = requests.filter(r => r.status === 'Completed').length
  const totalCost   = requests.reduce((s, r) => s + r.cost, 0)

  function save(item: NonNullable<typeof modal>['item']) {
    if (!fe.validate({
      title: !item.title.trim() && 'Title is required.',
    })) return
    if (item.id) {
      setRequests(p => p.map(r => r.id === item.id ? { ...item, id: item.id! } : r))
      onSuccess('Request updated.')
    } else {
      setRequests(p => [...p, { ...item, id: nextId() }])
      onSuccess('Request created.')
    }
    setModal(null)
  }

  function confirmDelete() {
    if (deleteConfirm === null) return
    setRequests(p => p.filter(r => r.id !== deleteConfirm))
    onSuccess('Request deleted.')
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filtered = requests.filter(r => !q || r.title.toLowerCase().includes(q) || r.location.toLowerCase().includes(q) || r.category.toLowerCase().includes(q))

  // schedule = open/in-progress sorted by priority
  const priorityOrder: Record<MaintenancePriority, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 }
  const scheduled = requests
    .filter(r => r.status !== 'Completed' && r.status !== 'Cancelled')
    .sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority])

  const { paged, pager } = usePagedRows(filtered, 'request')

  const { paged: pagedSched, pager: pagerSched } = usePagedRows(scheduled, 'schedule')

  return (
    <div className="module-card maintenance-shell">
      <div className="maintenance-kpi-row">
        <div className="maintenance-kpi"><div className="maintenance-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><Wrench size={16}/></div><div><div className="maintenance-kpi-val">{open}</div><div className="maintenance-kpi-lbl">Open Requests</div></div></div>
        <div className="maintenance-kpi"><div className="maintenance-kpi-icon" style={{ background: '#fef9c3', color: '#ca8a04' }}><Clock size={16}/></div><div><div className="maintenance-kpi-val">{inProgress}</div><div className="maintenance-kpi-lbl">In Progress</div></div></div>
        <div className="maintenance-kpi"><div className="maintenance-kpi-icon" style={{ background: '#f0fdf4', color: '#22c55e' }}><CheckCircle2 size={16}/></div><div><div className="maintenance-kpi-val">{completed}</div><div className="maintenance-kpi-lbl">Completed</div></div></div>
        <div className="maintenance-kpi"><div className="maintenance-kpi-icon" style={{ background: '#f3e8ff', color: '#7c3aed' }}><IndianRupee size={16}/></div><div><div className="maintenance-kpi-val">{totalCost.toLocaleString()}</div><div className="maintenance-kpi-lbl">Total Cost</div></div></div>
      </div>

      <div className="maintenance-toolbar">
        <div className="maintenance-tabs">
          {([['requests', '🔧 Requests'], ['schedule', '📅 Schedule']] as const).map(([k, l]) => (
            <button key={k} className={`maintenance-tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
        <div className="maintenance-toolbar-right">
          <div className="maintenance-search">
            <Search size={13} className="maintenance-si"/>
            <input maxLength={100} className="maintenance-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="maintenance-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && tab === 'requests' && (
            <button className="maintenance-add-btn" onClick={() => setModal({ open: true, item: blank(tenantId) })}>
              <Plus size={14}/> New Request
            </button>
          )}
        </div>
      </div>

      {tab === 'requests' && (
        <>
        <div className="maintenance-table-wrap">
          <table className="maintenance-table">
            <thead><tr><th>Title</th><th>Location</th><th>Category</th><th>Priority</th><th>Status</th><th>Cost</th><th>Reported</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {paged.map(r => (
                <tr key={r.id}>
                  <td><strong>{r.title}</strong></td>
                  <td>{r.location}</td>
                  <td>{r.category}</td>
                  <td><span className="maintenance-badge" style={{ background: PRIORITY_COLORS[r.priority] + '20', color: PRIORITY_COLORS[r.priority] }}>{r.priority}</span></td>
                  <td><span className="maintenance-badge" style={{ background: STATUS_COLORS[r.status] + '20', color: STATUS_COLORS[r.status] }}>{r.status}</span></td>
                  <td>{r.cost > 0 ? r.cost.toLocaleString() : '—'}</td>
                  <td>{r.reportedAt}</td>
                  {canWrite && (
                    <td className="maintenance-row-actions">
                      <button className="maintenance-icon-btn" onClick={() => setModal({ open: true, item: { ...r } })}><Pencil size={12}/></button>
                      <button className="maintenance-icon-btn danger" onClick={() => setDeleteConfirm(r.id)}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={8} className="maintenance-empty">No maintenance requests found.</td></tr>}
            </tbody>
          </table>
        </div>
        {pager}
        </>
      )}

      {tab === 'schedule' && (
        <>
        <div className="maintenance-table-wrap">
          <table className="maintenance-table">
            <thead><tr><th>Priority</th><th>Title</th><th>Location</th><th>Category</th><th>Status</th><th>Reported</th></tr></thead>
            <tbody>
              {pagedSched.map(r => (
                <tr key={r.id}>
                  <td><span className="maintenance-badge" style={{ background: PRIORITY_COLORS[r.priority] + '20', color: PRIORITY_COLORS[r.priority] }}>{r.priority}</span></td>
                  <td><strong>{r.title}</strong></td>
                  <td>{r.location}</td>
                  <td>{r.category}</td>
                  <td><span className="maintenance-badge" style={{ background: STATUS_COLORS[r.status] + '20', color: STATUS_COLORS[r.status] }}>{r.status}</span></td>
                  <td>{r.reportedAt}</td>
                </tr>
              ))}
              {scheduled.length === 0 && <tr><td colSpan={6} className="maintenance-empty">No pending work orders.</td></tr>}
            </tbody>
          </table>
        </div>
        {pagerSched}
        </>
      )}

      {modal?.open && (
        <div className="maintenance-overlay" onClick={e => { if (e.target === e.currentTarget) setModal(null) }}>
          <div className="maintenance-modal">
            <div className="maintenance-modal-hd"><span>{modal.item.id ? 'Edit Request' : 'New Maintenance Request'}</span><button className="coa-modal-close" onClick={() => setModal(null)}><X size={15}/></button></div>
            <div className="maintenance-modal-body">
              <div className="maintenance-form-grid">
                <label className="maintenance-form-full">Title <span className="req">*</span><input maxLength={255} className={fe.cls('title', 'maintenance-input')} value={modal.item.title} onChange={e => setModal(p => p && { ...p, item: { ...p.item, title: e.target.value } })} /><FieldError msg={fe.errors.title}/></label>
                <label>Location<input maxLength={255} className="maintenance-input" value={modal.item.location} onChange={e => setModal(p => p && { ...p, item: { ...p.item, location: e.target.value } })} /></label>
                <label>Category
                  <select className="maintenance-input" value={modal.item.category} onChange={e => setModal(p => p && { ...p, item: { ...p.item, category: e.target.value } })}>
                    {CATEGORIES.map(c => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <label>Priority
                  <select className="maintenance-input" value={modal.item.priority} onChange={e => setModal(p => p && { ...p, item: { ...p.item, priority: e.target.value as MaintenancePriority } })}>
                    {PRIORITIES.map(p => <option key={p}>{p}</option>)}
                  </select>
                </label>
                <label>Status
                  <select className="maintenance-input" value={modal.item.status} onChange={e => setModal(p => p && { ...p, item: { ...p.item, status: e.target.value as MaintenanceStatus } })}>
                    {STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Cost<input className="maintenance-input" type="number" min={0} value={modal.item.cost} onChange={e => setModal(p => p && { ...p, item: { ...p.item, cost: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Reported At<input className="maintenance-input" type="date" value={modal.item.reportedAt} onChange={e => setModal(p => p && { ...p, item: { ...p.item, reportedAt: e.target.value } })} /></label>
              </div>
            </div>
            <div className="maintenance-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => save(modal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm !== null && (
        <div className="maintenance-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="maintenance-modal maintenance-modal-sm">
            <div className="maintenance-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="maintenance-modal-body"><p style={{ color: '#475569', margin: 0 }}>Delete this maintenance request?</p></div>
            <div className="maintenance-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="maintenance-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
