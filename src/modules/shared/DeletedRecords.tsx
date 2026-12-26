import { useEffect, useState, type ReactNode } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { api } from '../../services/api'
import { logActivity, type DocType } from '../../services/activity-log'
import { usePagedRows } from './tableUtils'

// ── Deleted (soft-deleted) records: toolbar toggle + restorable list ───────────
// Lists whose rows are soft-deleted on the server (crudRouter softDelete) use these so
// deleted data can always be found and restored — even when the live list is empty.

/** "Show Deleted / Hide Deleted" toolbar button (same look on every list) */
export function ShowDeletedToggle({ on, onToggle, noun }: { on: boolean; onToggle: () => void; noun: string }) {
  return (
    <button className="coa-btn-outline" type="button" onClick={onToggle}
      style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4, ...(on ? { color: '#dc2626', borderColor: '#fca5a5', background: '#fef2f2' } : {}) }}
      title={on ? `Back to active ${noun}` : `Show deleted ${noun}`}>
      <Trash2 size={13}/> {on ? 'Hide Deleted' : 'Show Deleted'}
    </button>
  )
}

export type DeletedColumn<T> = { label: string; render: (row: T) => ReactNode; align?: 'right' }

type Props<T> = {
  /** API list endpoint, e.g. '/customers/groups' — rows come from `${endpoint}?deleted=true` */
  endpoint: string
  tenantId: number
  noun: string
  columns: DeletedColumn<T>[]
  canWrite: boolean
  /** Called after a restore so the page can reload its live list from the server */
  onRestored: (row: T) => void
  onSuccess: (m: string) => void
  onError: (m: string) => void
  label: (row: T) => string
  /** Also write the restore to the record's own Activity log (records that have one) */
  logAs?: { docType: DocType; docNo: (row: T) => string }
}

export default function DeletedRecords<T extends { id: number; tenantId?: number; deletedAt?: string | null }>(
  { endpoint, tenantId, noun, columns, canWrite, onRestored, onSuccess, onError, label, logAs }: Props<T>,
) {
  const [rows, setRows] = useState<T[] | null>(null)
  const [busy, setBusy] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    api.get<T[]>(`${endpoint}?deleted=true`)
      .then(r => { if (live) setRows(r.filter(x => x.tenantId === undefined || x.tenantId === tenantId)) })
      .catch(e => { if (live) { setRows([]); onError(e instanceof Error ? e.message : `Could not load deleted ${noun}`) } })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, tenantId])

  const restore = async (row: T) => {
    setBusy(row.id)
    try {
      await api.patch(`${endpoint}/${row.id}/restore`, {})
      setRows(p => (p ?? []).filter(x => x.id !== row.id))
      onRestored(row)
      onSuccess(`"${label(row)}" restored`)
      if (logAs) void logActivity({ tenantId, docType: logAs.docType, docId: row.id, docNo: logAs.docNo(row), action: 'restored' })
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Restore failed')
    } finally { setBusy(null) }
  }

  const { paged, pager } = usePagedRows(rows ?? [], 'record')

  return (
    <>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead>
          <tr>
            {columns.map(c => <th key={c.label} className={c.align === 'right' ? 'coa-th-right' : undefined}>{c.label}</th>)}
            <th>Deleted On</th>
            {canWrite && <th style={{ width: 90, textAlign: 'center' }}>Restore</th>}
          </tr>
        </thead>
        <tbody>
          {rows === null ? (
            <tr><td colSpan={columns.length + 2} className="coa-empty-row">Loading…</td></tr>
          ) : rows.length === 0 ? (
            <tr><td colSpan={columns.length + 2} className="coa-empty-row">No deleted {noun}.</td></tr>
          ) : paged.map(r => (
            <tr key={r.id} style={{ opacity: 0.8 }}>
              {columns.map(c => <td key={c.label} className={c.align === 'right' ? 'coa-bal' : undefined}>{c.render(r)}</td>)}
              <td style={{ fontSize: '0.78rem', color: '#64748b' }}>{r.deletedAt ? new Date(r.deletedAt).toLocaleDateString('en-IN') : '—'}</td>
              {canWrite && (
                <td style={{ textAlign: 'center' }}>
                  <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Restore" disabled={busy === r.id} onClick={() => void restore(r)}>
                    <RotateCcw size={13}/>
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pager}
    </>
  )
}
