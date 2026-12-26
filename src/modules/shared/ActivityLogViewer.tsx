/**
 * ActivityLogViewer — shows the activity/audit trail for a sales document.
 *
 * Usage:
 *   <ActivityLogViewer docType="invoice" docId={5} docNo="SINV-0001" onClose={() => setLogDoc(null)} />
 */
import { useState, useEffect } from 'react'
import { X, Clock, Pencil, Plus, Trash2, RefreshCw, ChevronDown, RotateCcw } from 'lucide-react'
import { api } from '../../services/api'

export type ActivityLogEntry = {
  id: number
  tenantId: number
  docType: string
  docId: number
  docNo: string
  action: string
  notes: string
  userEmail: string
  createdAt: string
}

type Props = {
  docType: string
  docId: number
  docNo: string
  onClose: () => void
}

const ACTION_ICON: Record<string, React.ReactNode> = {
  created:        <Plus size={13}/>,
  updated:        <Pencil size={13}/>,
  status_changed: <RefreshCw size={13}/>,
  deleted:        <Trash2 size={13}/>,
  restored:       <RotateCcw size={13}/>,
}

const ACTION_COLOR: Record<string, string> = {
  created:        '#16a34a',
  updated:        '#0891b2',
  status_changed: '#7c3aed',
  deleted:        '#dc2626',
  restored:       '#059669',
}

const ACTION_LABEL: Record<string, string> = {
  created:        'Created',
  updated:        'Updated',
  status_changed: 'Status Changed',
  deleted:        'Deleted',
  restored:       'Restored',
}
/** Entries written by the server ("Created", "Edited", "Restored", "Status changed" …) on the screen's labels */
const actionKey = (a: string) => {
  const k = a.toLowerCase().replace(/ /g, '_')
  return k === 'edited' ? 'updated' : k === 'bulk_deleted' ? 'deleted' : k
}

const fmtTs = (ts: string) => {
  try {
    return new Date(ts).toLocaleString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    })
  } catch {
    return ts
  }
}

export default function ActivityLogViewer({ docType, docId, docNo, onClose }: Props) {
  const [logs, setLogs]   = useState<ActivityLogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)

  const load = () => {
    setLoading(true)
    setError(null)
    api.get<ActivityLogEntry[]>(`/doc-history?docType=${encodeURIComponent(docType)}&docId=${docId}`)
      .then(data => setLogs(data))
      .catch(e => {
        const msg = (e as Error).message
        // fetch() itself failed: the request never reached the server
        setError(/failed to fetch|networkerror|load failed/i.test(msg)
          ? "Couldn't reach the server. Check your connection, or a browser extension that blocks requests, then retry."
          : msg)
      })
      .finally(() => setLoading(false))
  }

  useEffect(load, [docType, docId])

  const docLabel = docType.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())

  return (
    <div className="coa-modal-overlay" style={{ zIndex: 1300 }}>
      <div className="coa-modal" style={{ width: 'min(560px,95vw)' }} onClick={e => e.stopPropagation()}>
        <div className="coa-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Clock size={16}/>
            <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#fff' }}>
              Activity Log — {docNo}
            </span>
          </div>
          <button className="coa-modal-close" onClick={onClose}><X size={15}/></button>
        </div>

        <div className="coa-modal-body" style={{ maxHeight: '65vh', overflowY: 'auto', padding: '1.25rem' }}>
          <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: '1rem' }}>
            {docLabel} · {docNo}
          </div>

          {loading && (
            <div style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8', fontSize: '0.85rem' }}>
              Loading…
            </div>
          )}

          {!loading && error && (
            <div style={{ padding: '0.75rem', background: '#fef2f2', color: '#dc2626', borderRadius: 6, fontSize: '0.83rem', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
              <span style={{ flex: 1 }}>{error}</span>
              <button className="coa-btn-outline" style={{ flexShrink: 0 }} onClick={load}>Retry</button>
            </div>
          )}

          {!loading && !error && logs.length === 0 && (
            <div style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8', fontSize: '0.85rem' }}>
              No activity recorded yet.
            </div>
          )}

          {!loading && !error && logs.length > 0 && (
            <div style={{ position: 'relative' }}>
              {/* Timeline spine */}
              <div style={{ position: 'absolute', left: 15, top: 0, bottom: 0, width: 2, background: '#f1f5f9', zIndex: 0 }}/>

              {logs.map((log, idx) => {
                const key   = actionKey(log.action)
                const color = ACTION_COLOR[key] ?? '#64748b'
                const icon  = ACTION_ICON[key] ?? <ChevronDown size={13}/>
                const label = ACTION_LABEL[key] ?? log.action.replace(/_/g, ' ')
                const isLast = idx === logs.length - 1

                return (
                  <div key={log.id} style={{ display: 'flex', gap: '0.75rem', marginBottom: isLast ? 0 : '1rem', position: 'relative', zIndex: 1 }}>
                    {/* Icon dot */}
                    <div style={{
                      width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
                      background: color + '18', color, border: `2px solid ${color}30`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {icon}
                    </div>

                    {/* Content */}
                    <div style={{ flex: 1, paddingTop: '0.3rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, fontSize: '0.82rem', color }}>{label}</span>
                        {log.userEmail
                          ? <span style={{ background: '#f1f5f9', borderRadius: 99, padding: '1px 8px', fontSize: '0.72rem', fontWeight: 600, color: '#475569' }}>{log.userEmail.replace(/@.*/, '')}</span>
                          : <span style={{ fontSize: '0.72rem', color: '#cbd5e1' }}>system</span>}
                        {log.notes && <span style={{ fontSize: '0.76rem', color: '#475569' }}>{log.notes}</span>}
                        <span style={{ fontSize: '0.72rem', color: '#94a3b8', marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                          {fmtTs(log.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="coa-modal-footer">
          <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{logs.length} event{logs.length !== 1 ? 's' : ''}</span>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button className="coa-btn-outline" onClick={load} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <RefreshCw size={13}/> Refresh
            </button>
            <button className="coa-btn-outline" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </div>
  )
}
