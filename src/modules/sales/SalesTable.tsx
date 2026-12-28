/**
 * Shared list-table building blocks for the sales tabs.
 * Same look as the Purchases page tables (global .coa-table styles); column order on
 * every tab: No. · Customer · Date · <tab column> · Items · Grand Total · Status · Actions.
 */
import type { ReactNode } from 'react'
import BranchTag from '../shared/BranchTag'
import { ChevronDown } from 'lucide-react'
import { DeletedPartyMark, type PartyKind } from '../shared/DeletedParty'

export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

export const fmtMoney = (n: number | string | null | undefined) =>
  '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Colour family for every sales status (see .sl-status[data-tone]) */
const STATUS_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  Draft: 'neutral',
  Sent: 'info', Packed: 'info', 'In Transit': 'info', Posted: 'info', Issued: 'info',
  Accepted: 'success', Dispatched: 'success', Delivered: 'success', Paid: 'success', Settled: 'success', Converted: 'success',
  Overdue: 'warning',
  Rejected: 'danger', Cancelled: 'danger',
}
export const statusTone = (s: string) => STATUS_TONE[s] ?? 'neutral'

export function SalesTable({ children }: { children: ReactNode }) {
  return (
    <div className="coa-table-wrap sl-table-wrap">
      <table className="coa-table sl-table">{children}</table>
    </div>
  )
}

/** Row with the shared deleted / highlighted treatment; clicking opens the detail view */
export function SalesRow({ deleted, highlighted, onOpen, children }: {
  deleted?: boolean; highlighted?: boolean; onOpen: () => void; children: ReactNode
}) {
  return (
    <tr
      className={`sl-row${deleted ? ' is-deleted' : ''}${highlighted ? ' is-highlighted' : ''}`}
      onClick={() => { if (!deleted) onOpen() }}
      tabIndex={deleted ? -1 : 0}
      onKeyDown={e => { if (!deleted && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onOpen() } }}
    >
      {children}
    </tr>
  )
}

/** "No. · Customer" cell: document number (+ tags), customer below, optional third line */
export function DocCell({ no, party, sub, tags, deleted, branch, partyDeleted }: {
  no: string; party: string; sub?: ReactNode; tags?: ReactNode; deleted?: boolean
  /** The document's branch — shown to users who see every branch */
  branch?: string | null
  /** The party has been deleted (the document keeps its name): marked after the name */
  partyDeleted?: PartyKind | false | null
}) {
  return (
    <td className="sl-c-doc">
      <div className="sl-doc">
        <span className="coa-code sl-doc-no">{no}</span>
        <BranchTag code={branch}/>
        {deleted && <span className="sl-tag sl-tag--danger">Deleted</span>}
        {tags}
      </div>
      {partyDeleted
        ? <div className="sl-party-line"><span className="sl-party" title={party}>{party}</span><DeletedPartyMark kind={partyDeleted}/></div>
        : <div className="sl-party" title={party}>{party}</div>}
      {sub && <div className="sl-sub">{sub}</div>}
    </td>
  )
}

export function DateCell({ date, note, tone }: { date: string | null | undefined; note?: ReactNode; tone?: 'danger' | 'muted' }) {
  return (
    <td className={`sl-c-date${tone ? ` is-${tone}` : ''}${date ? '' : ' is-empty'}`}>
      <div>{fmtDate(date)}</div>
      {note && <div className="sl-sub">{note}</div>}
    </td>
  )
}

/** Free-text column (address, reason…) — clipped to one line with the full text on hover */
export function TextCell({ text }: { text?: string | null }) {
  return (
    <td className="sl-c-text">
      {text ? <div className="sl-clip" title={text}>{text}</div> : <span className="sl-muted">—</span>}
    </td>
  )
}

export function ItemsCell({ count }: { count: number }) {
  return (
    <td className="sl-c-items">
      {count > 0
        ? <span className="sl-items">{count} item{count !== 1 ? 's' : ''}</span>
        : <span className="sl-muted">—</span>}
    </td>
  )
}

export function NumCell({ children }: { children: ReactNode }) {
  return <td className="sl-c-num">{children}</td>
}

export function AmountCell({ value, sub }: { value: number | string | null | undefined; sub?: ReactNode }) {
  return (
    <td className="sl-c-amount">
      <div>{fmtMoney(value)}</div>
      {sub && <div className="sl-sub">{sub}</div>}
    </td>
  )
}

/** Status pill — a dropdown of the allowed next statuses when editable, a plain pill otherwise */
export function StatusCell<S extends string>({ status, options, onChange, editable }: {
  status: S; options: S[]; onChange: (s: S) => void; editable: boolean
}) {
  const tone = statusTone(status)
  return (
    <td className="sl-c-status" onClick={e => e.stopPropagation()}>
      {editable && options.length > 1 ? (
        <span className="sl-status sl-status--select" data-tone={tone}>
          <select value={status} onChange={e => onChange(e.target.value as S)} aria-label="Change status">
            {options.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <ChevronDown size={9} aria-hidden/>
        </span>
      ) : (
        <span className="sl-status" data-tone={tone}>{status}</span>
      )}
    </td>
  )
}

export function ActionsCell({ children }: { children: ReactNode }) {
  return (
    <td className="sl-c-actions" onClick={e => e.stopPropagation()}>
      <div className="sl-actions">{children}</div>
    </td>
  )
}

/** Row action button — same bordered icon buttons as the Purchases page */
const ACTION_COLOR = { primary: undefined, accent: '#0891b2', success: '#16a34a', danger: '#dc2626', log: '#7c3aed' } as const
export function RowAction({ icon, label, onClick, tone = 'primary' }: {
  icon: ReactNode; label: string; onClick: () => void; tone?: keyof typeof ACTION_COLOR
}) {
  return (
    <button type="button" className="coa-btn-edit" style={{ color: ACTION_COLOR[tone] }} onClick={onClick} title={label} aria-label={label}>
      {icon}
    </button>
  )
}

export function EmptyRow({ colSpan, loading, children }: { colSpan: number; loading?: boolean; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="coa-empty-row">{loading ? 'Loading…' : children}</td>
    </tr>
  )
}

/** Footer with the count and the amount total of all filtered rows (not just this page) */
export function TotalsRow({ label, before, amount, after }: { label: string; before: number; amount: number; after: number }) {
  return (
    <tfoot>
      <tr className="sl-totals">
        <td colSpan={before}>{label}</td>
        <td className="sl-c-amount">{fmtMoney(amount)}</td>
        {after > 0 && <td colSpan={after}/>}
      </tr>
    </tfoot>
  )
}
