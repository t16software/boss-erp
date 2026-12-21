/**
 * Super Admin → Error Log: server and browser errors from every organisation, kept in the
 * platform (master) database. Repeats of the same problem are one entry with a count; resolve
 * an entry once fixed — if it happens again it comes back as a new open entry.
 */
import { Fragment, useCallback, useEffect, useState } from 'react'
import {
  AlertOctagon, Server, Monitor, Building2, RefreshCw, Search, CheckCircle2, RotateCcw, Trash2, ChevronLeft, ChevronRight, X,
} from 'lucide-react'
import { api } from '../../services/api'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
import { useLatest } from '../../services/useLatest'
import '../shared/DashboardPage.css'   // standard headline cards (db-stat)

type ErrorRow = {
  id: number; source: 'server' | 'browser'; level: 'error' | 'fatal' | 'warning'; message: string; errorName: string; code: string
  status: number | null; method: string; path: string; stack: string; tenantId: number | null; tenantName: string | null; tenantCode: string | null
  userEmail: string; userAgent: string; context: Record<string, unknown>; occurrences: number; firstSeen: string; lastSeen: string
  resolvedAt: string | null; resolvedBy: string; note: string
}
type Summary = { open: number; openServer: number; openBrowser: number; last24h: number; tenants: number; resolved: number; latest: string | null }
type Status = 'open' | 'resolved' | 'all'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}
const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

export default function ErrorLogsPage({ onError, onSuccess }: { onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [rows, setRows] = useState<ErrorRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState<Status>('open')
  const [source, setSource] = useState('')
  const [tenant, setTenant] = useState('')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = usePageSize(25)
  const [openId, setOpenId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [tenants, setTenants] = useState<{ id: number; name: string }[]>([])
  const [confirmClear, setConfirmClear] = useState(false)

  // A failed load must not loop: onError changes on every render, so it is read through a ref
  const onErrorRef = useLatest(onError)
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const p = new URLSearchParams({ status, limit: String(pageSize), offset: String((page - 1) * pageSize) })
      if (source) p.set('source', source)
      if (tenant) p.set('tenantId', tenant)
      if (query) p.set('q', query)
      const [list, sum] = await Promise.all([
        api.get<{ total: number; rows: ErrorRow[] }>(`/errors?${p}`),
        api.get<Summary>('/errors/summary'),
      ])
      setRows(list.rows); setTotal(list.total); setSummary(sum)
    } catch (e) { onErrorRef.current(errText(e)) }
    finally { setLoading(false) }
  }, [status, source, tenant, query, page, pageSize, onErrorRef])
  useEffect(() => { void load() }, [load])
  useEffect(() => { api.get<{ id: number; name: string }[]>('/tenants').then(t => setTenants(Array.isArray(t) ? t : [])).catch(() => {}) }, [])
  // Search as you type (short pause)
  useEffect(() => { const t = setTimeout(() => { setQuery(q.trim()); setPage(1) }, 350); return () => clearTimeout(t) }, [q])

  async function setResolved(r: ErrorRow, resolved: boolean) {
    setBusy(true)
    try {
      await api.patch(`/errors/${r.id}`, { resolved })
      onSuccess(resolved ? 'Marked as resolved.' : 'Reopened.')
      setOpenId(null); await load()
    } catch (e) { onError(errText(e)) }
    finally { setBusy(false) }
  }
  async function clearResolved() {
    setBusy(true)
    try {
      const r = await api.delete<{ removed: number }>('/errors/resolved')
      onSuccess(`${r?.removed ?? 0} resolved entr${r?.removed === 1 ? 'y' : 'ies'} removed.`)
      setConfirmClear(false); await load()
    } catch (e) { onError(errText(e)) }
    finally { setBusy(false) }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize))
  const cards = [
    { tone: 'rose', icon: <AlertOctagon size={16}/>, label: 'Open errors', value: summary?.open ?? '—', sub: summary?.latest ? `Latest ${ago(summary.latest)}` : 'Nothing logged yet' },
    { tone: 'amber', icon: <RefreshCw size={16}/>, label: 'Occurrences (24 h)', value: summary?.last24h ?? '—', sub: 'Times an error happened today' },
    { tone: 'indigo', icon: <Server size={16}/>, label: 'Server · Browser', value: summary ? `${summary.openServer} · ${summary.openBrowser}` : '—', sub: 'Open errors by where they happened' },
    { tone: 'violet', icon: <Building2 size={16}/>, label: 'Organisations affected', value: summary?.tenants ?? '—', sub: `${summary?.resolved ?? 0} resolved so far` },
  ]

  return (
    <div className="module-card errlog">
      <div className="errlog-head">
        <div><h2>Error Log</h2><p>Server and browser errors from every organisation. Only the platform Super Admin can see this page.</p></div>
        <div className="errlog-head-actions">
          <button className="coa-btn-outline" onClick={() => void load()} disabled={loading}><RefreshCw size={13}/> Refresh</button>
          {(summary?.resolved ?? 0) > 0 && <button className="coa-btn-outline errlog-danger" onClick={() => setConfirmClear(true)} disabled={busy}><Trash2 size={13}/> Clear resolved</button>}
        </div>
      </div>

      <div className="db-stats errlog-stats">
        {cards.map(c => (
          <div key={c.label} className={`db-stat tone-${c.tone}`}>
            <div className="db-stat-head"><span className="db-stat-icon">{c.icon}</span><span className="db-stat-label">{c.label}</span></div>
            <div className="db-stat-value">{c.value}</div>
            <div className="db-stat-foot"><div className="db-stat-meta"><span className="db-stat-sub">{c.sub}</span></div></div>
          </div>
        ))}
      </div>

      <div className="coa-tab-nav">
        {(['open', 'resolved', 'all'] as Status[]).map(s => (
          <button key={s} className={`coa-tab-btn${status === s ? ' active' : ''}`} onClick={() => { setStatus(s); setPage(1) }}>
            {s === 'open' ? 'Open' : s === 'resolved' ? 'Resolved' : 'All'}
          </button>
        ))}
      </div>

      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 220px', minWidth: 180 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search message, path, user, code…"/>
        </div>
        <select className="coa-filter-select" value={source} onChange={e => { setSource(e.target.value); setPage(1) }} aria-label="Source">
          <option value="">Server &amp; browser</option><option value="server">Server</option><option value="browser">Browser</option>
        </select>
        <select className="coa-filter-select" value={tenant} onChange={e => { setTenant(e.target.value); setPage(1) }} aria-label="Organisation">
          <option value="">All organisations</option>
          {tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      <div className="coa-table-wrap">
        <table className="coa-table errlog-table">
          <thead><tr>
            <th style={{ width: '13%' }}>Last seen</th><th style={{ width: '9%' }}>Source</th><th style={{ width: '36%' }}>Error</th>
            <th style={{ width: '18%' }}>Where</th><th style={{ width: '16%' }}>Organisation · user</th><th style={{ width: '8%', textAlign: 'right' }}>Count</th>
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={6} className="coa-empty-row">Loading…</td></tr>}
            {!loading && rows.length === 0 && <tr><td colSpan={6} className="coa-empty-row">{status === 'open' ? 'No open errors — all clear.' : 'Nothing matches these filters.'}</td></tr>}
            {!loading && rows.map(r => (
              <Fragment key={r.id}>
                <tr className={`errlog-row${openId === r.id ? ' open' : ''}${r.resolvedAt ? ' resolved' : ''}`} onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                  <td><div className="errlog-cell"><b>{ago(r.lastSeen)}</b><small>{when(r.lastSeen)}</small></div></td>
                  <td>
                    <span className={`errlog-src ${r.source}`}>{r.source === 'server' ? <Server size={11}/> : <Monitor size={11}/>}{r.source === 'server' ? 'Server' : 'Browser'}</span>
                    {r.level === 'fatal' && <span className="errlog-fatal">Fatal</span>}
                  </td>
                  <td><div className="errlog-cell">
                    <b className="errlog-msg">{r.message}</b>
                    <small>{[r.errorName, r.code && `code ${r.code}`, r.status && `HTTP ${r.status}`].filter(Boolean).join(' · ') || '—'}{r.resolvedAt && <span className="errlog-resolved-tag"><CheckCircle2 size={10}/> Resolved</span>}</small>
                  </div></td>
                  <td><div className="errlog-cell"><code>{r.method ? `${r.method} ` : ''}{r.path || '—'}</code></div></td>
                  <td><div className="errlog-cell"><b>{r.tenantName ?? (r.tenantId ? `Org #${r.tenantId}` : 'Not signed in')}</b><small>{r.userEmail || '—'}</small></div></td>
                  <td style={{ textAlign: 'right' }}><span className={`errlog-count${r.occurrences > 9 ? ' hot' : ''}`}>{r.occurrences}</span></td>
                </tr>
                {openId === r.id && (
                  <tr className="errlog-detail"><td colSpan={6}>
                    <div className="errlog-detail-grid">
                      <div>
                        <div className="errlog-detail-title">Stack trace</div>
                        <pre className="errlog-stack">{r.stack || 'No stack trace was captured.'}</pre>
                      </div>
                      <dl className="errlog-facts">
                        <div><dt>First seen</dt><dd>{when(r.firstSeen)}</dd></div>
                        <div><dt>Last seen</dt><dd>{when(r.lastSeen)}</dd></div>
                        <div><dt>Occurrences</dt><dd>{r.occurrences}</dd></div>
                        <div><dt>Organisation</dt><dd>{r.tenantName ? `${r.tenantName} (${r.tenantCode})` : '—'}</dd></div>
                        <div><dt>User</dt><dd>{r.userEmail || '—'}</dd></div>
                        <div className="full"><dt>Browser / client</dt><dd>{r.userAgent || '—'}</dd></div>
                        {Object.keys(r.context ?? {}).length > 0 && <div className="full"><dt>Context</dt><dd><pre>{JSON.stringify(r.context, null, 2)}</pre></dd></div>}
                        {r.resolvedAt && <div className="full"><dt>Resolved</dt><dd>{when(r.resolvedAt)}{r.resolvedBy && ` by ${r.resolvedBy}`}</dd></div>}
                      </dl>
                    </div>
                    <div className="errlog-detail-actions">
                      {r.resolvedAt
                        ? <button className="coa-btn-outline" disabled={busy} onClick={() => void setResolved(r, false)}><RotateCcw size={13}/> Reopen</button>
                        : <button className="coa-btn-primary" disabled={busy} onClick={() => void setResolved(r, true)}><CheckCircle2 size={13}/> Mark as resolved</button>}
                    </div>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">Page {page} of {pages} · {total} entr{total === 1 ? 'y' : 'ies'}</span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          <button className="coa-pg-btn active">{page}</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(pages, p + 1))} disabled={page >= pages}><ChevronRight size={14}/></button>
        </div>
      </div>

      {confirmClear && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(440px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header"><span>Clear resolved errors</span><button className="coa-modal-close" onClick={() => setConfirmClear(false)}><X size={16}/></button></div>
            <div className="coa-modal-body"><p>Permanently remove the {summary?.resolved} resolved entr{summary?.resolved === 1 ? 'y' : 'ies'}? Open errors are kept.</p></div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmClear(false)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => void clearResolved()} disabled={busy}>Remove</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
