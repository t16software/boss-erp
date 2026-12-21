/**
 * PlanUpgradeLogsPage — Audit trail of all tenant plan changes.
 * Visible to Super Admin only.
 */
import { useState, useEffect, useCallback } from 'react'
import { RefreshCw, TrendingUp, ArrowRight, Calendar, User, Building2 } from 'lucide-react'
import { api } from '../../services/api'
import type { PlanUpgradeLog } from '../../types'
import { usePagedRows } from '../shared/tableUtils'
import { useLatest } from '../../services/useLatest'

type Props = {
  onError: (msg: string) => void
}

function fmt(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

export default function PlanUpgradeLogsPage({ onError }: Props) {
  const [logs, setLogs] = useState<PlanUpgradeLog[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  // A failed load must not loop: onError changes on every render, so it is read through a ref
  const onErrorRef = useLatest(onError)
  const loadLogs = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<PlanUpgradeLog[]>('/tenants/upgrade-logs')
      setLogs(data)
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : 'Failed to load upgrade logs')
    } finally {
      setLoading(false)
    }
  }, [onErrorRef])

  useEffect(() => { void loadLogs() }, [loadLogs])

  const filtered = search.trim()
    ? logs.filter(l =>
        l.tenantName?.toLowerCase().includes(search.toLowerCase()) ||
        l.toPlanName?.toLowerCase().includes(search.toLowerCase()) ||
        l.fromPlanName?.toLowerCase().includes(search.toLowerCase()) ||
        l.upgradedByEmail?.toLowerCase().includes(search.toLowerCase())
      )
    : logs

  const { paged, pager } = usePagedRows(filtered, 'log')

  return (
    <div className="module-card pul-page">
      {/* Header */}
      <div className="pul-header">
        <div className="pul-header-left">
          <TrendingUp size={20} className="pul-header-icon"/>
          <div>
            <h2 className="pul-title">Plan Upgrade Logs</h2>
            <p className="pul-subtitle">Full audit trail of all tenant plan changes</p>
          </div>
        </div>
        <div className="pul-header-right">
          <input maxLength={100}
            className="pul-search"
            type="text"
            placeholder="Search tenant, plan, user…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <button className="pul-refresh-btn" onClick={loadLogs} disabled={loading} title="Refresh">
            <RefreshCw size={15} className={loading ? 'spin' : ''}/>
          </button>
        </div>
      </div>

      {/* Stats bar */}
      <div className="pul-stats">
        <div className="pul-stat">
          <span className="pul-stat-value">{logs.length}</span>
          <span className="pul-stat-label">Total upgrades</span>
        </div>
        <div className="pul-stat">
          <span className="pul-stat-value">{new Set(logs.map(l => l.tenantId)).size}</span>
          <span className="pul-stat-label">Tenants upgraded</span>
        </div>
        <div className="pul-stat">
          <span className="pul-stat-value">{logs[0] ? fmt(logs[0].createdAt) : '—'}</span>
          <span className="pul-stat-label">Last upgrade</span>
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div className="pul-loading">
          <RefreshCw size={24} className="spin"/>
          <span>Loading logs…</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="pul-empty">
          <TrendingUp size={36}/>
          <p>{search ? 'No logs match your search.' : 'No plan upgrades recorded yet.'}</p>
        </div>
      ) : (
        <>
        <div className="pul-table-wrap">
          <table className="pul-table">
            <thead>
              <tr>
                <th><Calendar size={13}/> Date &amp; Time</th>
                <th><Building2 size={13}/> Tenant</th>
                <th>Plan Change</th>
                <th><User size={13}/> Changed By</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {paged.map(log => (
                <tr key={log.id}>
                  <td className="pul-td-date">{fmt(log.createdAt)}</td>
                  <td className="pul-td-tenant">
                    <span className="pul-tenant-name">{log.tenantName}</span>
                    {log.tenantCode && (
                      <span className="pul-tenant-code">{log.tenantCode}</span>
                    )}
                  </td>
                  <td className="pul-td-plan">
                    <span className={`pul-plan-chip ${log.fromPlanId ? '' : 'no-plan'}`}>
                      {log.fromPlanName || 'No Plan'}
                    </span>
                    <ArrowRight size={13} className="pul-arrow"/>
                    <span className="pul-plan-chip to">
                      {log.toPlanName}
                    </span>
                  </td>
                  <td className="pul-td-by">
                    <span className="pul-by-name">{log.upgradedByName || log.upgradedByEmail}</span>
                    {log.upgradedByName && log.upgradedByEmail && (
                      <span className="pul-by-email">{log.upgradedByEmail}</span>
                    )}
                  </td>
                  <td className="pul-td-notes">
                    {log.notes || <span className="pul-no-notes">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pager}
        </>
      )}
    </div>
  )
}
