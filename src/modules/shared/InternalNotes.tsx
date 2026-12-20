/**
 * Internal notes on a document — for the team only: never printed on the PDF, never in emails / WhatsApp to the
 * customer or vendor (the "Notes" field is the one that prints). Saved by the server with the document
 * (server/lib/internalNotes.ts).
 */
import { Lock } from 'lucide-react'
import './InternalNotes.css'

/** The form field */
export function InternalNotesField({ value, onChange, party = 'customer' }: { value: string; onChange: (v: string) => void; party?: 'customer' | 'vendor' }) {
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
