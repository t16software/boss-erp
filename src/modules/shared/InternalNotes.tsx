/**
 * Internal notes on a document — for the team only: never printed on the PDF, never in emails / WhatsApp to the
 * customer or vendor (the "Notes" field is the one that prints). Saved by the server with the document
 * (server/lib/internalNotes.ts).
 */
import { useEffect, useState } from 'react'
import { Check, Lock } from 'lucide-react'
import { api } from '../../services/api'
import './InternalNotes.css'

/** The form field */
export function InternalNotesField({ value, onChange, party = 'customer' }: { value: string; onChange: (v: string) => void; party?: string }) {
  return (
    <label className="inotes-field" style={{ gridColumn: '1/-1' }}>
      <span className="inotes-label"><Lock size={12}/> Internal notes <em>only for your team — not printed, not sent to the {party}</em></span>
      <textarea maxLength={4000} rows={2} value={value} placeholder="e.g. Agreed extra 2% discount on phone; follow up on 15th" onChange={e => onChange(e.target.value)}/>
    </label>
  )
}

/** Shown on the document's detail view (inside the app only) */
export function InternalNotesView({ text }: { text?: string | null }) {
  if (!text?.trim()) return null
  return (
    <div className="inotes-view" title="Only for your team — not printed or sent">
      <span className="inotes-label"><Lock size={12}/> Internal note</span>
      <p>{text}</p>
    </div>
  )
}

/**
 * Internal notes on any other record (customer, vendor, product, voucher, letter, CRM, employee, asset …): the same
 * team-only note as on invoices, saved on its own at /api/<path>/<id>/internal-notes (server/routes/recordNotes.ts).
 * Shows nothing until the record is saved (no id yet), and nothing when the role may not see the record.
 * `path` is the module's API path without /api, e.g. "customers", "crm/deals", "hrm/employees".
 */
export function RecordInternalNotes({ path, id, party = 'customer or vendor', readOnly = false }: { path: string; id?: number | null; party?: string; readOnly?: boolean }) {
  const [saved, setSaved] = useState<{ body: string; updatedBy: string; updatedAt: string | null } | null>(null)
  const [text, setText] = useState('')
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle')
  const [error, setError] = useState('')
  const url = id ? `/${path}/${id}/internal-notes` : ''
  useEffect(() => {
    if (!url) return
    let live = true
    setSaved(null); setText(''); setState('idle')
    api.get<{ body: string; updatedBy: string; updatedAt: string | null }>(url)
      .then(n => { if (live) { setSaved(n); setText(n.body) } })
      .catch(() => { if (live) setSaved(null) })
    return () => { live = false }
  }, [url])
  if (!url || !saved) return null
  const dirty = text !== saved.body
  const save = async () => {
    setState('saving'); setError('')
    try {
      const n = await api.put<{ body: string; updatedBy: string; updatedAt: string | null }>(url, { body: text })
      setSaved(n); setText(n.body); setState('done')
      window.setTimeout(() => setState(s => (s === 'done' ? 'idle' : s)), 2000)
    } catch (err) { setState('error'); setError(err instanceof Error ? err.message : 'Could not save the note') }
  }
  const when = saved.updatedAt ? new Date(saved.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
  return (
    <div className="inotes-field inotes-record" style={{ gridColumn: '1/-1' }}>
      <span className="inotes-label"><Lock size={12}/> Internal notes <em>only for your team — not printed, not sent to the {party}</em></span>
      {readOnly
        ? (saved.body.trim() ? <p className="inotes-ro">{saved.body}</p> : <p className="inotes-ro inotes-empty">No internal note.</p>)
        : <textarea maxLength={4000} rows={2} value={text} placeholder="e.g. Prefers calls after 4 pm; agreed 30-day credit on phone" onChange={e => setText(e.target.value)}/>}
      <div className="inotes-foot">
        <small>{saved.updatedBy ? `Last changed by ${saved.updatedBy}${when ? ` · ${when}` : ''}` : (readOnly ? '' : 'Saved separately from the form')}</small>
        {!readOnly && (state === 'done'
          ? <span className="inotes-saved"><Check size={13}/> Saved</span>
          : <button type="button" className="inotes-save" disabled={!dirty || state === 'saving'} onClick={() => void save()}>{state === 'saving' ? 'Saving…' : 'Save note'}</button>)}
      </div>
      {state === 'error' && <small className="inotes-error">{error}</small>}
    </div>
  )
}
