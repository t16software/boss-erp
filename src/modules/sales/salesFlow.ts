/**
 * Sales document lifecycle rules shared by the sales tabs.
 *
 * The server enforces the same transitions for documents with side effects
 * (delivery → stock, invoice / credit note → ledger); see server/lib/sales-rules.ts.
 */

import { localDay } from '../../services/sales-flow.service'

export type SalesDocKind = 'proposal' | 'packingList' | 'delivery' | 'invoice' | 'creditNote' | 'proforma'

/** Allowed next statuses from each status (excluding staying put) */
export const TRANSITIONS: Record<SalesDocKind, Record<string, string[]>> = {
  proposal: {
    Draft:     ['Sent', 'Accepted', 'Rejected', 'Cancelled'],
    Sent:      ['Accepted', 'Rejected', 'Draft', 'Cancelled'],
    Accepted:  ['Cancelled'],
    Rejected:  ['Draft', 'Cancelled'],
    Cancelled: ['Draft'],
  },
  packingList: {
    Draft:      ['Packed', 'Dispatched', 'Cancelled'],
    Packed:     ['Dispatched', 'Draft', 'Cancelled'],
    Dispatched: ['Cancelled'],
    Cancelled:  ['Draft'],
  },
  delivery: {
    Draft:        ['In Transit', 'Delivered', 'Cancelled'],
    'In Transit': ['Delivered', 'Draft', 'Cancelled'],
    Delivered:    ['Cancelled'],
    Cancelled:    [],
  },
  invoice: {
    Draft:     ['Posted', 'Paid', 'Cancelled'],
    Posted:    ['Paid', 'Overdue', 'Cancelled'],
    Overdue:   ['Paid', 'Posted', 'Cancelled'],
    Paid:      ['Posted'],
    Cancelled: [],
  },
  creditNote: {
    Draft:     ['Issued', 'Settled', 'Cancelled'],
    Issued:    ['Settled', 'Cancelled'],
    Settled:   ['Issued', 'Cancelled'],
    Cancelled: [],
  },
  proforma: {
    Draft:     ['Sent', 'Converted', 'Cancelled'],
    Sent:      ['Converted', 'Draft', 'Cancelled'],
    Converted: [],
    Cancelled: ['Draft'],
  },
}

/** Statuses a brand-new document may be saved with */
export const CREATE_STATUSES: Record<SalesDocKind, string[]> = {
  proposal:    ['Draft', 'Sent'],
  packingList: ['Draft', 'Packed'],
  delivery:    ['Draft', 'In Transit', 'Delivered'],
  invoice:     ['Draft', 'Posted'],
  creditNote:  ['Draft', 'Issued'],
  proforma:    ['Draft', 'Sent'],
}

/** Options for a status dropdown: the current status first, then allowed moves */
export function statusOptions<S extends string>(kind: SalesDocKind, current: S): S[] {
  return [current, ...((TRANSITIONS[kind][current] ?? []) as S[])]
}

/** Options for the status field in the create / edit form */
export function formStatusOptions<S extends string>(kind: SalesDocKind, originalStatus: S | undefined): S[] {
  return originalStatus === undefined
    ? CREATE_STATUSES[kind] as S[]
    : statusOptions(kind, originalStatus)
}

/**
 * Once a document has stock or ledger effects (or is closed), its content is frozen.
 * Only the status (and, for invoices, due date / notes) can change afterwards.
 */
export function isLocked(kind: SalesDocKind, status: string): boolean {
  switch (kind) {
    case 'invoice':     return status !== 'Draft'
    case 'creditNote':  return status !== 'Draft'
    case 'delivery':    return status === 'In Transit' || status === 'Delivered' || status === 'Cancelled'
    case 'packingList': return status === 'Dispatched' || status === 'Cancelled'
    case 'proposal':    return status === 'Accepted' || status === 'Cancelled'
    case 'proforma':    return status === 'Converted' || status === 'Cancelled'
  }
}

/** Documents with effects must be cancelled (which reverses them) before deletion */
export function canDelete(kind: SalesDocKind, status: string): boolean {
  switch (kind) {
    case 'invoice':    return status === 'Draft' || status === 'Cancelled'
    case 'creditNote': return status === 'Draft' || status === 'Cancelled'
    case 'delivery':   return status === 'Draft' || status === 'Cancelled'   // a challan that went out: cancel it (goods back) first
    default:           return true
  }
}

export const lockedReason = (kind: SalesDocKind, status: string) =>
  kind === 'invoice' || kind === 'creditNote'
    ? `${status} documents are in the ledger. Cancel it and create a new one to make changes.`
    : kind === 'delivery' && (status === 'Delivered' || status === 'In Transit')
      ? `${status === 'Delivered' ? 'Delivered challans' : 'Challans in transit'} have taken the goods out of stock. Cancel it${status === 'In Transit' ? ' (or set it back to Draft)' : ''} to bring them back and start again.`
      : `${status} documents can't be edited.`

/** Invoice is past due and still unpaid */
export const isPastDue = (status: string, dueDate: string | null | undefined, today = localDay(new Date())) =>
  (status === 'Posted' || status === 'Overdue') && !!dueDate && localDay(dueDate) < today
