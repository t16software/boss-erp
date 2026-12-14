import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2 } from 'lucide-react'
import type { Ticket, TicketStatus, TicketPriority } from '../../types'
import { localToday } from '../../services/dates'
import { usePagedRows } from '../shared/tableUtils'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_TICKETS: Ticket[] = [
  { id: 1, subject: 'Unable to login to portal',      customer: 'Arjun Mehta',   agent: 'Support A', status: 'Open',        priority: 'High',     category: 'Access',       createdAt: '2026-04-20', slaHours: 4,  tenantId: 1 },
  { id: 2, subject: 'Invoice not generating',          customer: 'Priya Sharma',  agent: 'Support B', status: 'In Progress', priority: 'Critical', category: 'Billing',      createdAt: '2026-04-19', slaHours: 2,  tenantId: 1 },
  { id: 3, subject: 'Report download broken',          customer: 'Kiran Rao',     agent: 'Support A', status: 'Resolved',    priority: 'Medium',   category: 'Reports',      createdAt: '2026-04-18', resolvedAt: '2026-04-19', slaHours: 8, tenantId: 1 },
  { id: 4, subject: 'Change billing address',          customer: 'Neha Iyer',     agent: 'Support C', status: 'Closed',      priority: 'Low',      category: 'Account',      createdAt: '2026-04-15', resolvedAt: '2026-04-16', slaHours: 24, tenantId: 1 },
  { id: 5, subject: 'API integration failing',         customer: 'Rahul Gupta',   agent: 'Support B', status: 'Open',        priority: 'High',     category: 'Integration',  createdAt: '2026-04-21', slaHours: 4,  tenantId: 1 },
  { id: 6, subject: 'Payslip PDF not downloading',     customer: 'Meena Reddy',   agent: 'Support C', status: 'In Progress', priority: 'Medium',   category: 'Payroll',      createdAt: '2026-04-21', slaHours: 8,  tenantId: 1 },
]

const TICKET_STATUSES: TicketStatus[]  = ['Open', 'In Progress', 'Resolved', 'Closed']
const TICKET_PRIORITIES: TicketPriority[] = ['Low', 'Medium', 'High', 'Critical']
const CATEGORIES = ['Access', 'Billing', 'Reports', 'Account', 'Integration', 'Payroll', 'Other']

const STATUS_COLORS: Record<TicketStatus, string> = {
  Open: '#3b82f6', 'In Progress': '#f59e0b', Resolved: '#22c55e', Closed: '#94a3b8',
}
const PRIORITY_COLORS: Record<TicketPriority, string> = {
  Low: '#22c55e', Medium: '#f59e0b', High: '#ef4444', Critical: '#7c3aed',
}

type Tab = 'tickets' | 'overview'
let _id = 700
const nextId = () => ++_id

const blankTicket = (tenantId: number): Omit<Ticket, 'id'> => ({
  subject: '', customer: '', agent: '', status: 'Open', priority: 'Medium', category: 'Other',
  createdAt: localToday(), slaHours: 8, tenantId,
})

export default function HelpdeskPage({ canWrite, tenantId, onSuccess }: Props) {
  const [tab, setTab] = useState<Tab>('tickets')
  const [tickets, setTickets] = useState<Ticket[]>(SEED_TICKETS)
  const [search, setSearch]   = useState('')
  const [modal, setModal]     = useState<{ open: boolean; item: Omit<Ticket, 'id'> & { id?: number } } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)

  const openCount     = tickets.filter(t => t.status === 'Open').length
  const inProgress    = tickets.filter(t => t.status === 'In Progress').length
  const resolvedToday = tickets.filter(t => t.resolvedAt === localToday()).length
  const avgSla        = tickets.length > 0 ? Math.round(tickets.reduce((s, t) => s + t.slaHours, 0) / tickets.length) : 0

  function saveTicket(item: NonNullable<typeof modal>['item']) {
    if (item.id) {
      setTickets(p => p.map(t => t.id === item.id ? { ...item, id: item.id! } : t))
      onSuccess('Ticket updated.')
    } else {
      setTickets(p => [...p, { ...item, id: nextId() }])
      onSuccess('Ticket created.')
    }
    setModal(null)
  }

  const q = search.toLowerCase()
  const filtered = tickets.filter(t => !q || t.subject.toLowerCase().includes(q) || t.customer.toLowerCase().includes(q) || t.agent.toLowerCase().includes(q))

  const TABS: { key: Tab; label: string }[] = [
    { key: 'tickets',  label: 'Tickets' },
    { key: 'overview', label: 'Overview' },
  ]

  const statusGroups: Record<TicketStatus, number> = {
    Open: tickets.filter(t => t.status === 'Open').length,
    'In Progress': tickets.filter(t => t.status === 'In Progress').length,
    Resolved: tickets.filter(t => t.status === 'Resolved').length,
    Closed: tickets.filter(t => t.status === 'Closed').length,
  }
  const priorityGroups: Record<TicketPriority, number> = {
    Low: tickets.filter(t => t.priority === 'Low').length,
    Medium: tickets.filter(t => t.priority === 'Medium').length,
    High: tickets.filter(t => t.priority === 'High').length,
    Critical: tickets.filter(t => t.priority === 'Critical').length,
  }

  const { paged, pager } = usePagedRows(filtered, 'ticket')

  return (
    <div className="coa-page">
      {/* Tab nav */}
      <div className="coa-tab-nav">
        {TABS.map(t => (
          <button key={t.key} className={`coa-tab-btn${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Status summary bar */}
      <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem' }}>
        <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
          <strong style={{ color: '#1e293b' }}>{tickets.length}</strong>
          <span style={{ color: '#6b7280', fontWeight: 400 }}> ticket{tickets.length !== 1 ? 's' : ''}</span>
        </span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        {openCount > 0     && <span className="tab-count-badge tab-count-blue">{openCount} open</span>}
        {inProgress > 0    && <span className="tab-count-badge tab-count-amber">{inProgress} in progress</span>}
        {resolvedToday > 0 && <span className="tab-count-badge tab-count-green">✓ {resolvedToday} resolved today</span>}
        <span style={{ marginLeft: 'auto', fontSize: '0.75rem', color: '#94a3b8', whiteSpace: 'nowrap' }}>Avg SLA {avgSla}h</span>
      </div>

      {tab === 'tickets' && (
        <>
          {/* Toolbar */}
          <div className="coa-toolbar">
            <div className="coa-search-wrap">
              <Search size={14} className="coa-search-icon"/>
              <input maxLength={100} className="coa-search" placeholder="Search tickets…"
                value={search} onChange={e => setSearch(e.target.value)}/>
            </div>
            {canWrite && (
              <button className="coa-btn-primary" onClick={() => setModal({ open: true, item: blankTicket(tenantId) })}>
                <Plus size={14}/> New Ticket
              </button>
            )}
          </div>

          <div className="coa-table-wrap">
            <table className="coa-table">
              <thead>
                <tr>
                  <th>#</th><th>Subject</th><th>Customer</th><th>Agent</th>
                  <th>Priority</th><th>Status</th><th>Created</th>
                  {canWrite && <th></th>}
                </tr>
              </thead>
              <tbody>
                {paged.map(t => (
                  <tr key={t.id}>
                    <td>#{t.id}</td>
                    <td>
                      <strong>{t.subject}</strong>
                      <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{t.category}</div>
                    </td>
                    <td>{t.customer}</td>
                    <td>{t.agent}</td>
                    <td><span className="badge" style={{ background: PRIORITY_COLORS[t.priority] + '20', color: PRIORITY_COLORS[t.priority] }}>{t.priority}</span></td>
                    <td><span className="badge" style={{ background: STATUS_COLORS[t.status] + '20', color: STATUS_COLORS[t.status] }}>{t.status}</span></td>
                    <td>{t.createdAt}</td>
                    {canWrite && (
                      <td>
                        <div style={{ display: 'flex', gap: '0.25rem' }}>
                          <button className="coa-icon-btn" onClick={() => setModal({ open: true, item: { ...t } })}><Pencil size={12}/></button>
                          <button className="coa-icon-btn coa-icon-btn--danger" onClick={() => setDeleteConfirm(t.id)}><Trash2 size={12}/></button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={8} style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8' }}>No tickets found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {pager}
        </>
      )}

      {tab === 'overview' && (
        <div style={{ padding: '1rem 0', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div>
            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#475569', marginBottom: '0.6rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>By Status</div>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              {TICKET_STATUSES.map(s => (
                <div key={s} style={{ flex: '1 1 120px', padding: '0.9rem 1.1rem', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
                  <div style={{ fontSize: '1.5rem', fontWeight: 800, color: STATUS_COLORS[s] }}>{statusGroups[s]}</div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, marginTop: 2 }}>{s}</div>
                </div>
              ))}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#475569', marginBottom: '0.6rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>By Priority</div>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              {TICKET_PRIORITIES.map(p => (
                <div key={p} style={{ flex: '1 1 120px', padding: '0.9rem 1.1rem', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
                  <div style={{ fontSize: '1.5rem', fontWeight: 800, color: PRIORITY_COLORS[p] }}>{priorityGroups[p]}</div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, marginTop: 2 }}>{p}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* New / Edit Ticket modal */}
      {modal?.open && (
        <div className="coa-modal-overlay" onClick={e => { if (e.target === e.currentTarget) setModal(null) }}>
          <div className="coa-modal">
            <div className="coa-modal-header">
              <span>{modal.item.id ? 'Edit Ticket' : 'New Ticket'}</span>
              <button className="coa-modal-close" onClick={() => setModal(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid">
                <label className="coa-form-full">Subject *
                  <input maxLength={255} value={modal.item.subject} onChange={e => setModal(p => p && { ...p, item: { ...p.item, subject: e.target.value } })} />
                </label>
                <label>Customer
                  <input maxLength={255} value={modal.item.customer} onChange={e => setModal(p => p && { ...p, item: { ...p.item, customer: e.target.value } })} />
                </label>
                <label>Agent
                  <input maxLength={255} value={modal.item.agent} onChange={e => setModal(p => p && { ...p, item: { ...p.item, agent: e.target.value } })} />
                </label>
                <label>Category
                  <select value={modal.item.category} onChange={e => setModal(p => p && { ...p, item: { ...p.item, category: e.target.value } })}>
                    {CATEGORIES.map(c => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <label>Priority
                  <select value={modal.item.priority} onChange={e => setModal(p => p && { ...p, item: { ...p.item, priority: e.target.value as TicketPriority } })}>
                    {TICKET_PRIORITIES.map(p => <option key={p}>{p}</option>)}
                  </select>
                </label>
                <label>Status
                  <select value={modal.item.status} onChange={e => setModal(p => p && { ...p, item: { ...p.item, status: e.target.value as TicketStatus } })}>
                    {TICKET_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>SLA Hours
                  <input type="number" min={1} value={modal.item.slaHours} onChange={e => setModal(p => p && { ...p, item: { ...p.item, slaHours: parseInt(e.target.value) || 8 } })} />
                </label>
                <label>Created At
                  <input type="date" value={modal.item.createdAt} onChange={e => setModal(p => p && { ...p, item: { ...p.item, createdAt: e.target.value } })} />
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-secondary" onClick={() => setModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveTicket(modal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirm */}
      {deleteConfirm !== null && (
        <div className="coa-modal-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="coa-modal" style={{ maxWidth: 380 }}>
            <div className="coa-modal-header">
              <span>Confirm Delete</span>
              <button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ color: '#475569', margin: 0 }}>Are you sure you want to delete this ticket?</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => { setTickets(p => p.filter(t => t.id !== deleteConfirm)); onSuccess('Ticket deleted.'); setDeleteConfirm(null) }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
