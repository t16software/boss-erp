/**
 * Support Portal — tickets between an organisation and the BOSS ERP support team (/api/support).
 * Organisations see their own tickets; the platform (Super Admin) sees every organisation's,
 * replies as "BOSS ERP Support" and sets the status.
 */
import { useEffect, useState } from 'react'
import {
  Plus, Search, ArrowLeft, Send,
  CheckCircle2, Clock, AlertCircle, XCircle, X,
} from 'lucide-react'
import type { SupportTicket, TicketStatus, TicketPriority } from '../../types'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { usePagedRows } from '../shared/tableUtils'

type Props = {
  canWrite: boolean
  tenantId: number
  activeUserName: string
  /** Platform support team (Super Admin): sees all organisations, answers and sets status */
  isPlatform?: boolean
  onSuccess: (msg: string) => void
  onError:   (msg: string) => void
}

type Ticket = SupportTicket & { tenantName?: string }

const CATEGORIES = ['Bug', 'How To', 'Integration', 'Feature Request', 'Website Request', 'Billing', 'Account', 'Other']
const PRIORITIES: TicketPriority[] = ['Low', 'Medium', 'High', 'Critical']
const STATUSES: TicketStatus[] = ['Open', 'In Progress', 'Resolved', 'Closed']

const STATUS_ICON: Record<TicketStatus, React.ReactNode> = {
  Open:          <AlertCircle size={13}/>,
  'In Progress': <Clock size={13}/>,
  Resolved:      <CheckCircle2 size={13}/>,
  Closed:        <XCircle size={13}/>,
}
const STATUS_CLASS: Record<TicketStatus, string> = {
  Open: 'support-status-open', 'In Progress': 'support-status-inprog',
  Resolved: 'support-status-resolved', Closed: 'support-status-closed',
}
const PRIORITY_CLASS: Record<TicketPriority, string> = {
  Low: 'badge-ok', Medium: 'badge-warn', High: 'badge-danger', Critical: 'badge-danger',
}

/** 2026-12-07T17:05:00Z → 07 Dec 2026, 10:35 pm (local) */
const when = (iso?: string, withTime = false) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-IN', withTime
    ? { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { day: '2-digit', month: 'short', year: 'numeric' })
}

const blank = () => ({ subject: '', description: '', category: 'How To', priority: 'Medium' as TicketPriority })

export default function SupportPage({ canWrite, isPlatform = false, onSuccess, onError }: Props) {
  const [tickets, setTickets]   = useState<Ticket[]>([])
  const [loading, setLoading]   = useState(true)
  const [detail, setDetail]     = useState<Ticket | null>(null)
  const [search, setSearch]     = useState('')
  const [filterStatus, setFilterStatus] = useState<TicketStatus | 'All'>('All')
  const [showModal, setShowModal] = useState(false)
  const [draft, setDraft]       = useState(blank())
  const fe = useFieldErrors(draft)
  const [replyText, setReplyText] = useState('')
  const [busy, setBusy]         = useState(false)

  useEffect(() => {
    api.get<Ticket[]>('/support/tickets')
      .then(setTickets)
      .catch(err => onError(err instanceof Error ? err.message : 'Could not load tickets'))
      .finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Put a fresh copy of a ticket into the list (and the open detail view) */
  const upsert = (t: Ticket) => {
    setTickets(prev => [t, ...prev.filter(x => x.id !== t.id)])
    setDetail(d => d && d.id === t.id ? t : d)
  }

  const filtered = tickets.filter(t => {
    const q = search.toLowerCase()
    const matchSearch = t.subject.toLowerCase().includes(q) || t.ticketNo.toLowerCase().includes(q) ||
      (t.tenantName ?? '').toLowerCase().includes(q)
    const matchStatus = filterStatus === 'All' || t.status === filterStatus
    return matchSearch && matchStatus
  })

  const { paged, pager } = usePagedRows(filtered, 'ticket')

  const openCount     = tickets.filter(t => t.status === 'Open').length
  const inProgCount   = tickets.filter(t => t.status === 'In Progress').length
  const resolvedCount = tickets.filter(t => t.status === 'Resolved').length
  const closedCount   = tickets.filter(t => t.status === 'Closed').length

  const handleCreate = async () => {
    if (busy || !fe.validate({
      subject:     !draft.subject.trim() && 'Subject is required.',
      description: !draft.description.trim() && 'Describe the issue.',
    })) return
    setBusy(true)
    try {
      const t = await api.post<Ticket>('/support/tickets', draft)
      upsert(t)
      setShowModal(false)
      setDraft(blank())
      onSuccess(`Ticket ${t.ticketNo} raised — our team will reply here`)
      setDetail(t)
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not raise the ticket') }
    finally { setBusy(false) }
  }

  const handleReply = async () => {
    if (!replyText.trim() || !detail || busy) return
    setBusy(true)
    try {
      upsert(await api.post<Ticket>(`/support/tickets/${detail.id}/replies`, { message: replyText.trim() }))
      setReplyText('')
      onSuccess('Reply sent')
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not send the reply') }
    finally { setBusy(false) }
  }

  const setStatus = async (status: TicketStatus) => {
    if (!detail) return
    try {
      upsert(await api.patch<Ticket>(`/support/tickets/${detail.id}/status`, { status }))
      onSuccess(`Ticket marked ${status}`)
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not change the status') }
  }

  // ── Detail View ────────────────────────────────────────────────────────────
  if (detail) {
    const ticket = tickets.find(t => t.id === detail.id) ?? detail
    return (
      <div className="support-page">
        <div className="support-detail-topbar">
          <button type="button" className="support-back-btn" onClick={() => setDetail(null)}>
            <ArrowLeft size={15}/> All Tickets
          </button>
          <div className="support-detail-meta">
            <span className="support-ticket-no">{ticket.ticketNo}</span>
            <span className={`support-status-badge ${STATUS_CLASS[ticket.status]}`}>
              {STATUS_ICON[ticket.status]} {ticket.status}
            </span>
            <span className={`badge ${PRIORITY_CLASS[ticket.priority]}`} style={{ fontSize: '0.72rem' }}>
              {ticket.priority}
            </span>
          </div>
        </div>

        <div className="support-detail-body">
          {/* Left: info card */}
          <div className="support-detail-info">
            <h2 className="support-detail-title">{ticket.subject}</h2>
            <div className="support-info-grid">
              {isPlatform && <>
                <span className="support-info-label">Organisation</span><span className="support-info-val">{ticket.tenantName}</span>
              </>}
              <span className="support-info-label">Category</span><span className="support-info-val">{ticket.category}</span>
              <span className="support-info-label">Created By</span><span className="support-info-val">{ticket.createdBy}</span>
              <span className="support-info-label">Created On</span><span className="support-info-val">{when(ticket.createdAt, true)}</span>
              <span className="support-info-label">Last Updated</span><span className="support-info-val">{when(ticket.updatedAt, true)}</span>
              {ticket.resolvedAt && <>
                <span className="support-info-label">Resolved On</span><span className="support-info-val">{when(ticket.resolvedAt, true)}</span>
              </>}
            </div>
            {isPlatform ? (
              <label className="support-status-control">
                <span className="support-info-label">Status</span>
                <select value={ticket.status} onChange={e => void setStatus(e.target.value as TicketStatus)}>
                  {STATUSES.map(st => <option key={st} value={st}>{st}</option>)}
                </select>
              </label>
            ) : canWrite && ticket.status !== 'Closed' && (
              <button type="button" className="coa-btn-outline support-close-btn" onClick={() => void setStatus('Closed')}>
                <XCircle size={13}/> Close ticket
              </button>
            )}
          </div>

          {/* Right: thread */}
          <div className="support-thread">
            <h4 className="support-thread-title">Conversation</h4>
            <div className="support-thread-list">
              {ticket.replies.map(r => (
                <div key={r.id} className={`support-reply ${r.from === 'tenant' ? 'support-reply-tenant' : 'support-reply-support'}`}>
                  <div className="support-reply-header">
                    <span className="support-reply-author">{r.author}</span>
                    <span className={`support-reply-role-badge ${r.from === 'support' ? 'support-team-badge' : ''}`}>
                      {r.from === 'support' ? 'Support' : isPlatform ? 'Customer' : 'You'}
                    </span>
                    <span className="support-reply-time">{when(r.createdAt, true)}</span>
                  </div>
                  <p className="support-reply-body">{r.message}</p>
                </div>
              ))}
            </div>

            {/* Reply box — only if not closed/resolved */}
            {(canWrite || isPlatform) && ticket.status !== 'Closed' && (
              <div className="support-reply-box">
                <textarea maxLength={2000}
                  className="support-reply-input"
                  placeholder={isPlatform ? 'Reply to the customer…' : ticket.status === 'Resolved' ? 'Still need help? Reply to reopen this ticket…' : 'Type your follow-up message…'}
                  rows={3}
                  value={replyText}
                  onChange={e => setReplyText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && e.ctrlKey) void handleReply() }}
                />
                <div className="support-reply-actions">
                  <span className="support-reply-hint">Ctrl+Enter to send</span>
                  <button type="button" className="support-send-btn" onClick={() => void handleReply()} disabled={!replyText.trim() || busy}>
                    <Send size={14}/> Send Reply
                  </button>
                </div>
              </div>
            )}
            {ticket.status === 'Closed' && (
              <p className="support-closed-notice">
                <CheckCircle2 size={14}/> This ticket is closed. Raise a new ticket if you need further help.
              </p>
            )}
          </div>
        </div>
      </div>
    )
  }

  // ── List View ──────────────────────────────────────────────────────────────
  return (
    <div className="coa-page">

      {/* Summary bar */}
      <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem' }}>
        <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
          <strong style={{ color: '#1e293b' }}>{tickets.length}</strong>
          <span style={{ color: '#6b7280', fontWeight: 400 }}> ticket{tickets.length !== 1 ? 's' : ''}</span>
        </span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        {openCount > 0     && <span className="tab-count-badge tab-count-blue">{openCount} open</span>}
        {inProgCount > 0   && <span className="tab-count-badge tab-count-amber">{inProgCount} in progress</span>}
        {resolvedCount > 0 && <span className="tab-count-badge tab-count-green">{resolvedCount} resolved</span>}
        {closedCount > 0   && <span className="tab-count-badge" style={{ background: '#f1f5f9', color: '#64748b', fontWeight: 600, fontSize: '0.72rem', padding: '2px 8px', borderRadius: 99 }}>{closedCount} closed</span>}
      </div>

      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search tickets…" value={search} onChange={e => setSearch(e.target.value)}/>
        </div>
        <select value={filterStatus} onChange={e => setFilterStatus(e.target.value as TicketStatus | 'All')}>
          <option value="All">All Statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        {canWrite && (
          <button className="coa-btn-primary" type="button" onClick={() => { fe.reset(); setShowModal(true) }}>
            <Plus size={14}/> New Ticket
          </button>
        )}
      </div>

      {/* Ticket table */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th>Ticket #</th>{isPlatform && <th>Organisation</th>}<th>Subject</th><th>Category</th>
              <th>Priority</th><th>Status</th><th>Created</th><th>Last Updated</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0
              ? <tr><td colSpan={isPlatform ? 8 : 7} style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8' }}>
                  {loading ? 'Loading tickets…' : tickets.length === 0 ? 'No tickets yet. Need help? Click "New Ticket" and our support team will reply here.' : 'No tickets match your search.'}
                </td></tr>
              : paged.map(t => (
                  <tr key={t.id} style={{ cursor: 'pointer' }} onClick={() => setDetail(t)}>
                    <td><span className="support-ticket-no">{t.ticketNo}</span></td>
                    {isPlatform && <td>{t.tenantName}</td>}
                    <td className="support-subject">{t.subject}</td>
                    <td><span className="badge badge-info">{t.category}</span></td>
                    <td><span className={`badge ${PRIORITY_CLASS[t.priority]}`}>{t.priority}</span></td>
                    <td>
                      <span className={`support-status-badge ${STATUS_CLASS[t.status]}`}>
                        {STATUS_ICON[t.status]} {t.status}
                      </span>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{when(t.createdAt)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{when(t.updatedAt, true)}</td>
                  </tr>
                ))
            }
          </tbody>
        </table>
      </div>
      {pager}

      {/* New Ticket Modal */}
      {showModal && (
        <div className="coa-modal-overlay" onClick={e => { if (e.target === e.currentTarget) setShowModal(false) }}>
          <div className="coa-modal">
            <div className="coa-modal-header">
              <span>New Support Ticket</span>
              <button className="coa-modal-close" type="button" onClick={() => setShowModal(false)}><X size={14}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-full">
                <label>Subject <span className="req">*</span></label>
                <input
                  className={fe.cls('subject')}
                  type="text"
                  placeholder="Brief description of the issue"
                  value={draft.subject}
                  onChange={e => setDraft(p => ({ ...p, subject: e.target.value }))}
                  maxLength={200}
                />
                <FieldError msg={fe.errors.subject}/>
              </div>
              <div className="coa-form-grid">
                <div>
                  <label>Category</label>
                  <select value={draft.category} onChange={e => setDraft(p => ({ ...p, category: e.target.value }))}>
                    {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label>Priority</label>
                  <select value={draft.priority} onChange={e => setDraft(p => ({ ...p, priority: e.target.value as TicketPriority }))}>
                    {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
              </div>
              <div className="coa-form-full">
                <label>Description <span className="req">*</span></label>
                <textarea
                  className={fe.cls('description', 'support-textarea')}
                  placeholder="Describe the issue in detail — steps to reproduce, expected vs actual behaviour, error messages..."
                  rows={5}
                  value={draft.description}
                  maxLength={5000}
                  onChange={e => setDraft(p => ({ ...p, description: e.target.value }))}
                />
                <FieldError msg={fe.errors.description}/>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button type="button" className="coa-btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
              <button
                type="button"
                className="coa-btn-primary"
                disabled={busy}
                onClick={() => void handleCreate()}
              >
                <Send size={13}/> Submit Ticket
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
