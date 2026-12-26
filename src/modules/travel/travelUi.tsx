/**
 * Shared building blocks for the Tours & Travel pages — all follow DESIGN-CONTEXT.md:
 * modal with expand-to-full-page, status badge colours, pagination, money and dates.
 */
import { useState, type CSSProperties, type ReactNode } from 'react'
import { X, Maximize2, Minimize2, ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { pageNums, RowsSelect } from '../shared/tableUtils'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'

export const PAGE_SIZE = 10
export const INR = (n: number | string | null | undefined) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const fmtDate = (d: string | null | undefined) => d ? new Date(d.length <= 10 ? `${d}T00:00:00` : d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
export const fmtDateTime = (d: string | null | undefined) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'
/** ISO → value for <input type="datetime-local"> in local time */
export const toLocalInput = (iso: string | null | undefined) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16) }
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null)
export const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback)

export function statusStyle(s: string): CSSProperties {
  const lo = s.toLowerCase()
  if (['completed', 'confirmed', 'booked', 'active', 'open', 'departed', 'ok', 'invoiced', 'connected', 'linked', 'bot answering', 'approved', 'paid', 'finalised', 'present'].includes(lo)) return { background: '#dcfce7', color: '#166534', borderColor: '#86efac' }
  if (['assigned', 'closed', 'refunded', 'new', 'in progress', 'released'].includes(lo)) return { background: '#dbeafe', color: '#1d4ed8', borderColor: '#93c5fd' }
  if (['enquiry', 'due soon', 'needs mapping', 'part refunded', 'not linked', 'needs a person', 'pending', 'draft', 'on notice', 'planned'].includes(lo)) return { background: '#fef9c3', color: '#854d0e', borderColor: '#fde047' }
  if (['cancelled', 'overdue', 'error', 'failed', 'rejected', 'exited'].includes(lo)) return { background: '#fef2f2', color: '#b91c1c', borderColor: '#fca5a5' }
  return { background: '#f1f5f9', color: '#475569', borderColor: '#cbd5e1' }
}
export const Badge = ({ s }: { s: string }) => (
  <span style={{ fontSize: '0.7rem', fontWeight: 700, borderRadius: 99, padding: '2px 10px', border: '1.5px solid', whiteSpace: 'nowrap', ...statusStyle(s) }}>{s}</span>
)

/** Two-line first column: code on top (brand colour), name under it */
export const CodeCell = ({ code, name, strike }: { code: string; name?: ReactNode; strike?: boolean }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
    <span className="coa-code" style={strike ? { textDecoration: 'line-through' } : undefined}>{code}</span>
    {name !== undefined && <span style={{ fontSize: '0.82rem', fontWeight: 500 }}>{name || '—'}</span>}
  </div>
)

export function Pagination({ page, total, count, noun, onPage, pageSize, onPageSize }: {
  page: number; total: number; count: number; noun: string; onPage: (p: number) => void
  /** Rows per page — shows the standard Rows selector (changing it goes back to page 1) */
  pageSize?: number; onPageSize?: (n: number) => void
}) {
  return (
    <div className="coa-pagination">
      {pageSize !== undefined && onPageSize && <RowsSelect value={pageSize} onChange={n => { onPageSize(n); onPage(1) }}/>}
      <span className="coa-pagination-info">Page {page} of {total} · {count} {noun}{count !== 1 ? 's' : ''}</span>
      <div className="coa-pagination-controls">
        <button className="coa-pg-btn" onClick={() => onPage(1)} disabled={page === 1} title="First">«</button>
        <button className="coa-pg-btn" onClick={() => onPage(Math.max(1, page - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
        {pageNums(page, total).map((n, i) => n === '…'
          ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
          : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => onPage(n as number)}>{n}</button>)}
        <button className="coa-pg-btn" onClick={() => onPage(Math.min(total, page + 1))} disabled={page === total}><ChevronRight size={14}/></button>
        <button className="coa-pg-btn" onClick={() => onPage(total)} disabled={page === total} title="Last">»</button>
      </div>
    </div>
  )
}

/** Standard modal; with `expandable`, the ⤢ button switches to the full-page layout (same body / footer) */
export function Modal({ title, width = 700, onClose, footer, children, expandable, zIndex }: {
  title: ReactNode; width?: number; onClose: () => void; footer?: ReactNode; children: ReactNode; expandable?: boolean; zIndex?: number
}) {
  const [full, setFull] = useState(false)
  if (full) {
    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={onClose}><ArrowLeft size={14}/> Back</button>
          <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{title}</h4>
          <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to popup" onClick={() => setFull(false)}><Minimize2 size={14}/></button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{children}</div>
        {footer && <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}><div className="coa-modal-footer" style={{ border: 'none', padding: 0 }}>{footer}</div></div>}
      </div>
    )
  }
  return (
    <div className="coa-modal-overlay" style={zIndex ? { zIndex } : undefined}>
      <div className="coa-modal" role="dialog" aria-modal="true" style={{ width: `min(${width}px,95vw)` }} onClick={e => e.stopPropagation()}>
        <div className="coa-modal-header">
          <h4 className="coa-form-title">{title}</h4>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            {expandable && <button className="coa-modal-close" title="Expand" onClick={() => setFull(true)}><Maximize2 size={14}/></button>}
            <button className="coa-modal-close" onClick={onClose} aria-label="Close"><X size={15}/></button>
          </div>
        </div>
        <div className="coa-modal-body">{children}</div>
        {footer && <div className="coa-modal-footer">{footer}</div>}
      </div>
    </div>
  )
}

/** Confirm-with-reason modal (cancel booking / ticket …) */
export function ReasonModal({ title, message, busy, onClose, onConfirm, confirmLabel = 'Cancel Booking' }: {
  title: string; message: ReactNode; busy?: boolean; onClose: () => void; onConfirm: (reason: string) => void; confirmLabel?: string
}) {
  const [reason, setReason] = useState('')
  const fe = useFieldErrors({ reason })
  return (
    <Modal title={title} width={420} onClose={() => !busy && onClose()} zIndex={1050} footer={<>
      <button className="coa-btn-outline" onClick={onClose} disabled={busy}>Back</button>
      <button className="coa-btn-danger" disabled={busy} onClick={() => { if (fe.validate({ reason: !reason.trim() && 'Give a reason.' })) onConfirm(reason.trim()) }}>{busy ? 'Saving…' : confirmLabel}</button>
    </>}>
      <p style={{ fontSize: '0.86rem', color: '#475569', marginTop: 0 }}>{message}</p>
      <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
        <label className="coa-form-full">Reason <span className="req">*</span>
          <input maxLength={300} autoFocus className={fe.cls('reason')} value={reason} onChange={e => setReason(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && fe.validate({ reason: !reason.trim() && 'Give a reason.' })) onConfirm(reason.trim()) }} placeholder="e.g. Customer changed plans"/>
          <FieldError msg={fe.errors.reason}/>
        </label>
      </div>
    </Modal>
  )
}

/** Segmented switch inside a section (e.g. Packages | Bookings) */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { key: T; label: string; count?: number }[]; onChange: (v: T) => void }) {
  return (
    <div className="trv-seg" role="tablist">
      {options.map(o => (
        <button key={o.key} type="button" role="tab" aria-selected={value === o.key} className={value === o.key ? 'on' : ''} onClick={() => onChange(o.key)}>
          {o.label}{o.count != null && <span>{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** Discount on a booking form: none, % off, ₹ off, or a coupon code (checked by the server) */
export type DiscountValue = { discountType: 'none' | 'pct' | 'flat'; discountValue: string; couponCode: string }
export const NO_DISCOUNT: DiscountValue = { discountType: 'none', discountValue: '', couponCode: '' }
export function DiscountPicker({ value, onChange, hint }: { value: DiscountValue; onChange: (v: DiscountValue) => void; hint?: ReactNode }) {
  const [coupon, setCoupon] = useState(!!value.couponCode)
  const mode = coupon ? 'coupon' : value.discountType
  return (
    <label className="coa-form-full">Discount
      <div className="trv-disc">
        <select value={mode} onChange={e => {
          const m = e.target.value
          setCoupon(m === 'coupon')
          onChange(m === 'coupon' ? { discountType: 'none', discountValue: '', couponCode: value.couponCode } : { discountType: m as DiscountValue['discountType'], discountValue: m === 'none' ? '' : value.discountValue, couponCode: '' })
        }}>
          <option value="none">No discount</option><option value="pct">% off</option><option value="flat">₹ off</option><option value="coupon">Coupon code</option>
        </select>
        {mode === 'coupon' && <input maxLength={30} value={value.couponCode} placeholder="e.g. DIWALI10" onChange={e => onChange({ ...value, couponCode: e.target.value.toUpperCase().replace(/\s+/g, '') })}/>}
        {(mode === 'pct' || mode === 'flat') && <input type="number" min={0} max={mode === 'pct' ? 100 : undefined} value={value.discountValue} placeholder={mode === 'pct' ? '10' : '500'} onChange={e => onChange({ ...value, discountValue: e.target.value })}/>}
        {hint && <span className="trv-disc-hint">{hint}</span>}
      </div>
    </label>
  )
}

/** Cancel with a reason and an optional cancellation charge (refund = advance − charge) */
export function CancelModal({ title, message, advance, busy, onClose, onConfirm }: {
  title: string; message: ReactNode; advance: number; busy?: boolean; onClose: () => void; onConfirm: (reason: string, charge: number) => void
}) {
  const [reason, setReason] = useState('')
  const fe = useFieldErrors({ reason })
  const [charge, setCharge] = useState('')
  const c = Math.max(0, Number(charge) || 0)
  return (
    <Modal title={title} width={460} onClose={() => !busy && onClose()} zIndex={1050} footer={<>
      <button className="coa-btn-outline" onClick={onClose} disabled={busy}>Back</button>
      <button className="coa-btn-danger" disabled={busy} onClick={() => { if (fe.validate({ reason: !reason.trim() && 'Give a reason.' })) onConfirm(reason.trim(), c) }}>{busy ? 'Saving…' : 'Cancel Booking'}</button>
    </>}>
      <p style={{ fontSize: '0.86rem', color: '#475569', marginTop: 0 }}>{message}</p>
      <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
        <label className="coa-form-full">Reason <span className="req">*</span>
          <input maxLength={300} autoFocus className={fe.cls('reason')} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Customer changed plans"/><FieldError msg={fe.errors.reason}/></label>
        <label>Cancellation Charge (₹)<input type="number" min={0} value={charge} onChange={e => setCharge(e.target.value)} placeholder="0"/></label>
        <div className="trv-refund"><span>Advance {INR(advance)}</span><b>Refund {INR(Math.max(0, advance - c))}</b>{c > advance && <small>Charge exceeds the advance by {INR(c - advance)} — bill it as an invoice.</small>}</div>
      </div>
    </Modal>
  )
}
