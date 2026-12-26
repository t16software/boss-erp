/**
 * The customer / vendor as they were on a document (party_snapshot, migration 0113). History never
 * changes: a document shows the name and details it was made with, even after the party is deleted,
 * renamed or re-addressed. The live record is only a fallback for documents without a snapshot.
 *
 * Screens that only have a party id (search boxes, pickers) still find deleted parties: every
 * document list loaded here remembers its parties' names (rememberParties).
 */
export type PartySnapshot = {
  id?: number; code?: string; name?: string; gstNo?: string; phone?: string; email?: string
  address?: string; stateCode?: string; contact?: string
}
type Named = { id: number; name: string }

export const snapOf = (doc: unknown): PartySnapshot =>
  ((doc as { partySnapshot?: PartySnapshot } | null | undefined)?.partySnapshot ?? {})

/** id → name from document snapshots, per kind — fills in deleted parties for id-only lookups */
const known = { customer: new Map<number, string>(), vendor: new Map<number, string>() }
export function rememberParties(kind: 'customer' | 'vendor', docs: readonly unknown[] | undefined) {
  for (const d of docs ?? []) {
    const s = snapOf(d)
    if (s.id && s.name) known[kind].set(Number(s.id), s.name)
  }
}

/** A party's name by id: the live record, else the name it had on its documents */
export function partyNameById(kind: 'customer' | 'vendor', list: readonly Named[], id: number | null | undefined, missing = '—'): string {
  if (!id) return missing
  return list.find(p => p.id === id)?.name ?? known[kind].get(Number(id)) ?? missing
}

/** The party's name on a document: as it was on the document, else the record by id */
export function docPartyName(kind: 'customer' | 'vendor', doc: unknown, list: readonly Named[], id: number | null | undefined, missing = '—'): string {
  return snapOf(doc).name || partyNameById(kind, list, id, missing)
}

/** Fields for a printed sheet (InvoiceSheet): the party's details as they were on the document */
export function sheetPartyDetails(doc: unknown): { partyGstin?: string; partyPhone?: string; partyAddress?: string } {
  const s = snapOf(doc)
  if (!s.name) return {}
  return { partyGstin: s.gstNo ?? '', partyPhone: s.phone ?? '', ...(s.address ? { partyAddress: s.address } : {}) }
}
