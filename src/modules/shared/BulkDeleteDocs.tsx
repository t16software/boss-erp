/**
 * "Delete all" for a sales / purchase document list (Admins): deletes the documents the list shows now
 * (its search and filters apply), through POST /api/<path>/bulk-delete (server/routes/docBulkDelete.ts).
 * Every document goes through its normal delete, so posted / delivered / received ones and ones with linked
 * documents stay — the result lists them with the reason. Deleted ones can be restored from Show Deleted.
 */
import { useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { api } from '../../services/api'

type Result = { documents: number; skipped: { id: number; docNo: string; reason: string }[] }

export function BulkDeleteDocs({ path, ids, noun, plural, filtered, onDone, onSuccess, onError }: {
  /** list address without /api, e.g. "sales-flow/invoices" */
  path: string
  /** the documents shown now */
  ids: number[]
  noun: string; plural?: string
  /** a search or filter narrows the list (the dialog says so) */
  filtered?: boolean
  onDone: () => void
  onSuccess: (m: string) => void
  onError: (m: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const many = plural ?? `${noun}s`
  const n = ids.length
  const ready = !busy && n > 0 && typed.trim().toUpperCase() === 'DELETE'
  const close = () => { if (!busy) { setOpen(false); setTyped(''); setResult(null) } }
  const run = async () => {
    setBusy(true)
    try {
      const r = await api.post<Result>(`/${path}/bulk-delete`, { ids })
      onDone()
      if (r.skipped.length) setResult(r)
      else { setOpen(false); setTyped('') }
      onSuccess(r.documents
        ? `Deleted ${r.documents} ${r.documents === 1 ? noun : many}${r.skipped.length ? ` — ${r.skipped.length} kept (see why)` : ''}. Restore from Show Deleted if needed.`
        : `Nothing deleted — ${r.skipped.length} ${r.skipped.length === 1 ? noun : many} must be cancelled first.`)
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Could not delete.')
    } finally { setBusy(false) }
  }

  return (
    <>
      <button type="button" className="coa-btn-outline prod-bulk-all" style={{ flexShrink: 0 }} disabled={n === 0}
        onClick={() => setOpen(true)} title={`Delete all ${filtered ? 'listed ' : ''}${many} (Admins)`}>
        <Trash2 size={13}/> Delete all
      </button>
      {open && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(520px,95vw)' }} role="dialog" aria-modal="true" aria-label={`Delete all ${many}`} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>{result ? 'Delete all — result' : `Delete all ${many}`}</span>
              <button className="coa-modal-close" onClick={close} disabled={busy} aria-label="Close"><X size={16}/></button>
            </div>
            {result ? (
              <>
                <div className="coa-modal-body prod-bulk-body">
                  <p><strong>{result.documents}</strong> deleted · <strong>{result.skipped.length}</strong> kept — these need attention first:</p>
                  <ul className="bulkdel-skipped">
                    {result.skipped.slice(0, 50).map(s => <li key={s.id}><b>{s.docNo}</b> — {s.reason}</li>)}
                    {result.skipped.length > 50 && <li>… and {result.skipped.length - 50} more</li>}
                  </ul>
                </div>
                <div className="coa-modal-footer"><button className="coa-btn-primary" onClick={close}>Done</button></div>
              </>
            ) : (
              <>
                <div className="coa-modal-body prod-bulk-body">
                  <p><strong>{n}</strong> {n === 1 ? noun : many} will be deleted{filtered ? ' — the ones listed now (your search / filters apply)' : ' — every one in this list'}.</p>
                  <ul>
                    <li>They move to <b>Show Deleted</b> and can be restored.</li>
                    <li>Posted, delivered or received ones, and ones with linked documents, are <b>kept</b> — cancel them first. You'll see which and why.</li>
                    <li>Stock and accounts are not changed by deleting.</li>
                  </ul>
                  <label className="prod-bulk-type">
                    <span>Type <b>DELETE</b> to confirm</span>
                    <input className="coa-input" value={typed} onChange={e => setTyped(e.target.value)} autoFocus placeholder="DELETE"
                      onKeyDown={e => { if (e.key === 'Enter' && ready) void run() }}/>
                  </label>
                </div>
                <div className="coa-modal-footer">
                  <button className="coa-btn-outline" onClick={close} disabled={busy}>Cancel</button>
                  <button className="coa-btn-primary" style={{ background: '#dc2626', borderColor: '#dc2626' }} disabled={!ready} onClick={() => void run()}>
                    <Trash2 size={14}/> {busy ? 'Deleting…' : `Delete ${n} ${n === 1 ? noun : many}`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
