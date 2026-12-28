/**
 * A deleted customer / vendor still names the documents made with them (party snapshots, services/partySnapshot.ts).
 * DeletedPartyMark says so next to the name — in document lists, document headers and the dashboard: hover for the
 * reason, or tap it (phones). Only parties the server lists as deleted are marked: a party of another branch, which a
 * branch user can't see, is not "deleted".
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { UserX } from 'lucide-react'
import { api } from '../../services/api'
import './DeletedParty.css'

export type PartyKind = 'customer' | 'vendor'

/** Ids of the organisation's deleted customers / vendors, loaded when the screen opens */
export function useDeletedParties(kind: PartyKind, enabled = true): ReadonlySet<number> {
  const [ids, setIds] = useState<ReadonlySet<number>>(() => new Set())
  useEffect(() => {
    if (!enabled) return
    let live = true
    api.get<{ id: number }[]>(`/${kind === 'customer' ? 'customers' : 'vendors'}?deleted=true`)
      .then(rows => { if (live) setIds(new Set((rows ?? []).map(r => Number(r.id)))) })
      .catch(() => {})
    return () => { live = false }
  }, [kind, enabled])
  return ids
}

const REASON: Record<PartyKind, string> = {
  customer: 'This customer has been deleted. The document keeps the name and details it was made with.',
  vendor:   'This vendor has been deleted. The document keeps the name and details it was made with.',
}

/** The mark after a deleted party's name */
export function DeletedPartyMark({ kind }: { kind: PartyKind }) {
  const btn = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  // The reason stays a few seconds, or until the next tap / scroll elsewhere
  useEffect(() => {
    if (!at) return
    const hide = (e: Event) => { if (!(e.target instanceof Node && btn.current?.contains(e.target))) setAt(null) }
    const t = setTimeout(() => setAt(null), 5000)
    window.addEventListener('pointerdown', hide, true)
    window.addEventListener('scroll', hide, true)
    return () => { clearTimeout(t); window.removeEventListener('pointerdown', hide, true); window.removeEventListener('scroll', hide, true) }
  }, [at])
  return (
    <>
      <button ref={btn} type="button" className="party-deleted" title={REASON[kind]} aria-label={REASON[kind]}
        onClick={e => {
          e.stopPropagation()   // a row opens its document on click — the mark only explains itself
          const r = e.currentTarget.getBoundingClientRect()
          setAt(a => a ? null : { left: Math.max(8, Math.min(r.left - 8, window.innerWidth - 268)), top: r.bottom + 6 })
        }}>
        <UserX size={12} aria-hidden="true"/>
      </button>
      {at && createPortal(<span className="party-deleted-tip" role="tooltip" style={at}>{REASON[kind]}</span>, document.body)}
    </>
  )
}
