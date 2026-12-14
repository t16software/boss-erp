import { useState, useMemo } from 'react'
import { Search, ChevronLeft, ChevronRight } from 'lucide-react'
import type { Notification } from '../../types'
import { usePageSize, RowsSelect } from '../shared/tableUtils'

type Props = { notifications: Notification[] }

const channelColor: Record<Notification['channel'], string> = {
  Email: '#3b82f6',
  SMS: '#f59e0b',
  WhatsApp: '#22c55e',
  'In-App': '#8b5cf6',
}

const statusBadge: Record<Notification['status'], string> = {
  Sent: 'badge-ok',
  Pending: 'badge-warn',
  Failed: 'badge-off',
}

const CHANNELS: Array<Notification['channel'] | 'All'> = ['All', 'Email', 'SMS', 'WhatsApp', 'In-App']
const STATUSES: Array<Notification['status'] | 'All'> = ['All', 'Sent', 'Pending', 'Failed']

export default function NotificationsPage({ notifications }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [search, setSearch] = useState('')
  const [channelFilter, setChannelFilter] = useState<Notification['channel'] | 'All'>('All')
  const [statusFilter, setStatusFilter] = useState<Notification['status'] | 'All'>('All')
  const [page, setPage] = useState(1)

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return notifications.filter(n =>
      (channelFilter === 'All' || n.channel === channelFilter) &&
      (statusFilter === 'All' || n.status === statusFilter) &&
      (q === '' || n.subject.toLowerCase().includes(q) || n.recipient.toLowerCase().includes(q))
    )
  }, [notifications, channelFilter, statusFilter, search])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  return (
    <div className="coa-page">
      {/* Channel breakdown */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.5rem' }}>
        <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>By Channel</span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        {(['Email', 'SMS', 'WhatsApp', 'In-App'] as Notification['channel'][]).map(ch => (
          <span key={ch} className="tab-count-badge" style={{ background: channelColor[ch] + '18', color: channelColor[ch], border: `1px solid ${channelColor[ch]}33` }}>
            {ch} {notifications.filter(n => n.channel === ch).length}
          </span>
        ))}
      </div>

      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search subject or recipient…"
            value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
        </div>
        <select className="coa-filter-select" value={channelFilter}
          onChange={e => { setChannelFilter(e.target.value as typeof channelFilter); setPage(1) }}>
          {CHANNELS.map(c => <option key={c} value={c}>{c === 'All' ? 'All Channels' : c}</option>)}
        </select>
        <select className="coa-filter-select" value={statusFilter}
          onChange={e => { setStatusFilter(e.target.value as typeof statusFilter); setPage(1) }}>
          {STATUSES.map(s => <option key={s} value={s}>{s === 'All' ? 'All Statuses' : s}</option>)}
        </select>
      </div>

      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr><th>Channel</th><th>Subject</th><th>Recipient</th><th>Status</th><th>Sent At</th></tr>
          </thead>
          <tbody>
            {paged.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8' }}>No notifications found.</td></tr>
            ) : paged.map(n => (
              <tr key={n.id}>
                <td><span className="badge" style={{ background: channelColor[n.channel] + '22', color: channelColor[n.channel] }}>{n.channel}</span></td>
                <td>{n.subject}</td>
                <td>{n.recipient}</td>
                <td><span className={`badge ${statusBadge[n.status]}`}>{n.status}</span></td>
                <td>{n.sentAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">
          {filtered.length === 0 ? 'No notifications' : `Showing ${(page-1)*pageSize+1}–${Math.min(page*pageSize, filtered.length)} of ${filtered.length}`}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" disabled={page === 1} onClick={() => setPage(1)}>«</button>
          <button className="coa-pg-btn" disabled={page === 1} onClick={() => setPage(p => p-1)}><ChevronLeft size={14}/></button>
          <span className="coa-page-info" style={{ padding: '0 0.4rem' }}>Page {page} of {totalPages}</span>
          <button className="coa-pg-btn" disabled={page === totalPages} onClick={() => setPage(p => p+1)}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" disabled={page === totalPages} onClick={() => setPage(totalPages)}>»</button>
        </div>
      </div>
    </div>
  )
}
