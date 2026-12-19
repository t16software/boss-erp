/**
 * GST module — building blocks that render: the period bar, panel, stat card, notes, amount cell, action menu,
 * and the filing status chip with its "mark as filed" dialog (PUT / DELETE /api/gst/filings).
 */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, CalendarCheck2, Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, RotateCcw, X } from 'lucide-react'
import { api } from '../../services/api'
import { localToday } from '../../services/dates'
import {
  convertPeriod, errText, fmtDate, inr, monthPeriod, periodChoices, periodName, periodText, quarterPeriod, shiftPeriod, statusText,
  type Freq, type Inactive, type Period, type PeriodMode, type Ret, type ReturnStatus,
} from './gstShared'

const MODE_LABEL: Record<PeriodMode, string> = { month: 'Month', quarter: 'Quarter', fy: 'Financial year', custom: 'Custom dates' }

/** Period bar: [Month ▾] [‹] [November 2026 ▾] [›]  (custom: two dates) */
export function PeriodBar({ value, onChange, modes = ['month', 'quarter', 'fy', 'custom'] }: {
  value: Period; onChange: (p: Period) => void; modes?: PeriodMode[]
}) {
  const list = periodChoices(value.mode)
  const atEnd = value.mode !== 'custom' && list[0] && value.from >= list[0].from
  return (
    <div className="gst-period">
      <select className="gst-period-mode" value={value.mode} onChange={e => onChange(convertPeriod(value, e.target.value as PeriodMode))} aria-label="Period type">
        {modes.map(m => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
      </select>
      {value.mode === 'custom' ? (
        <div className="gst-period-dates">
          <input type="date" value={value.from} max={value.to} onChange={e => e.target.value && onChange({ ...value, from: e.target.value })} aria-label="From"/>
          <span>to</span>
          <input type="date" value={value.to} min={value.from} onChange={e => e.target.value && onChange({ ...value, to: e.target.value })} aria-label="To"/>
        </div>
      ) : (
        <div className="gst-period-step">
          <button type="button" className="gst-icon-btn" onClick={() => onChange(shiftPeriod(value, -1))} aria-label="Previous"><ChevronLeft size={16}/></button>
          <select value={value.from} onChange={e => { const p = list.find(x => x.from === e.target.value); if (p) onChange(p) }} aria-label="Period">
            {!list.some(x => x.from === value.from) && <option value={value.from}>{periodText(value)}</option>}
            {list.map(p => <option key={p.from} value={p.from}>{periodText(p)}</option>)}
          </select>
          <button type="button" className="gst-icon-btn" onClick={() => onChange(shiftPeriod(value, 1))} disabled={!!atEnd} aria-label="Next"><ChevronRight size={16}/></button>
        </div>
      )}
    </div>
  )
}

export function Panel({ title, icon, extra, children, className = '', flush = false }: {
  title?: ReactNode; icon?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string; flush?: boolean
}) {
  return (
    <section className={`gst-panel ${className}`}>
      {(title || extra) && (
        <header className="gst-panel-head">
          {icon && <span className="gst-panel-icon">{icon}</span>}
          <h3>{title}</h3>
          {extra && <div className="gst-panel-extra">{extra}</div>}
        </header>
      )}
      <div className={flush ? '' : 'gst-panel-body'}>{children}</div>
    </section>
  )
}

export function Stat({ label, value, hint, tone = 'slate', icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'slate'; icon?: ReactNode }) {
  return (
    <div className={`gst-stat tone-${tone}`}>
      {icon && <span className="gst-stat-icon">{icon}</span>}
      <div>
        <small>{label}</small>
        <b>{value}</b>
        {hint && <em>{hint}</em>}
      </div>
    </div>
  )
}

export function Loading({ text = 'Working it out from your books…' }: { text?: string }) {
  return <div className="gst-loading"><Loader2 size={18} className="gst-spin"/> {text}</div>
}
export function ErrorNote({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="gst-note error">
      <AlertTriangle size={15}/> <span>{text}</span>
      {onRetry && <button type="button" className="gst-link" onClick={onRetry}>Try again</button>}
    </div>
  )
}
/** Nothing to report: GST is not set up, or the dates are before the GST registration */
export function NotRegistered({ info, onSettings }: { info: Inactive; onSettings?: () => void }) {
  const TEXT: Record<Inactive['reason'], [string, string]> = {
    off: ['GST is turned off', 'Invoices carry no GST, so there are no returns to prepare. Turn GST on in GST → Settings once you are registered.'],
    'no-gstin': ['No GSTIN yet', 'Returns start once the business is registered. Enter your GSTIN in Business Control → Company Profile.'],
    unregistered: ['Not registered for GST', 'The business is set as not registered, so there are no GST returns. Change it in GST → Settings when you register.'],
    before: ['Before your GST registration', `You are registered for GST from ${fmtDate(info.registeredFrom)}. There is nothing to file for these dates — choose a later period.`],
  }
  const [title, text] = TEXT[info.reason]
  return (
    <div className="gst-upload gst-notreg">
      <span className="gst-upload-icon"><CalendarCheck2 size={26}/></span>
      <b>{title}</b>
      <p className="gst-muted">{text}</p>
      {onSettings && info.reason !== 'no-gstin' && info.reason !== 'before' && <button type="button" className="coa-btn-outline gst-btn" onClick={onSettings}>Open GST settings</button>}
    </div>
  )
}
export function Empty({ title, text }: { title: string; text?: string }) {
  return <div className="gst-empty"><b>{title}</b>{text && <span>{text}</span>}</div>
}

/** Amount cell: a dash for zero (tables of returns read better), red for negative */
export function Amt({ v, strong = false, zero = '–' }: { v: number; strong?: boolean; zero?: string }) {
  const n = Number(v) || 0
  return <td className={`num${n < 0 ? ' neg' : ''}${strong ? ' strong' : ''}`}>{n === 0 ? <span className="zero">{zero}</span> : inr(n)}</td>
}

/** A small dropdown of actions (Download ▾) */
export function MenuButton({ label, icon, items, disabled = false, primary = false }: {
  label: string; icon?: ReactNode; disabled?: boolean; primary?: boolean
  items: { label: string; hint?: string; onClick: () => void; disabled?: boolean }[]
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="gst-menu-wrap">
      <button type="button" className={primary ? 'coa-btn-primary gst-btn' : 'coa-btn-outline gst-btn'} disabled={disabled} onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}>
        {icon}{label}<ChevronDown size={14}/>
      </button>
      {open && <>
        <div className="gst-menu-backdrop" onClick={() => setOpen(false)}/>
        <div className="gst-menu" role="menu">
          {items.map(it => (
            <button key={it.label} type="button" role="menuitem" disabled={it.disabled} onClick={() => { setOpen(false); it.onClick() }}>
              <span>{it.label}</span>{it.hint && <small>{it.hint}</small>}
            </button>
          ))}
        </div>
      </>}
    </div>
  )
}

// ── Filing status ────────────────────────────────────────────────────────────

const TONE = { filed: 'green', open: 'slate', due: 'amber', overdue: 'red' } as const

/** A return's status; click to mark it filed (or see / undo the filing) */
export function ReturnChip({ r, period, freq, canFile, onChanged, compact = false }: {
  r: ReturnStatus; period: string; freq: Freq; canFile: boolean; onChanged: () => void; compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={`gst-chip tone-${TONE[r.status]}${compact ? ' compact' : ''}`} onClick={() => setOpen(true)}
        title={r.filing?.arn ? `ARN ${r.filing.arn}` : r.status === 'filed' ? 'Filed' : canFile ? 'Mark as filed' : `Due ${fmtDate(r.due)}`}>
        {r.status === 'filed' ? <Check size={13}/> : r.status === 'overdue' ? <AlertTriangle size={13}/> : <CalendarCheck2 size={13}/>}
        {!compact && <b>{r.label}</b>}
        <span>{statusText(r)}</span>
      </button>
      {open && <FilingDialog r={r} period={period} freq={freq} canFile={canFile} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onChanged() }}/>}
    </>
  )
}

function FilingDialog({ r, period, freq, canFile, onClose, onSaved }: {
  r: ReturnStatus; period: string; freq: Freq; canFile: boolean; onClose: () => void; onSaved: () => void
}) {
  const [filedOn, setFiledOn] = useState(r.filing?.filedOn ?? localToday())
  const [arn, setArn] = useState(r.filing?.arn ?? '')
  const [notes, setNotes] = useState(r.filing?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    setBusy(true); setError('')
    try { await api.put('/gst/filings', { returnType: r.type, period, filedOn, arn: arn.trim(), notes: notes.trim() }); onSaved() }
    catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  const undo = async () => {
    if (!r.filing) return
    setBusy(true); setError('')
    try { await api.delete(`/gst/filings/${r.filing.id}`); onSaved() }
    catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="coa-modal-overlay" onClick={onClose}>
      <div className="coa-modal gst-dialog" onClick={e => e.stopPropagation()} role="dialog" aria-label={`${r.label} filing`}>
        <div className="coa-modal-header">
          <h2>{r.label} · {periodName(period, freq)}</h2>
          <button className="coa-btn-icon" onClick={onClose} aria-label="Close"><X size={16}/></button>
        </div>
        <div className="coa-modal-body gst-dialog-body">
          <p className="gst-dialog-due">
            Due <b>{fmtDate(r.due)}</b>
            {r.status === 'filed' && r.filing ? <> · filed {fmtDate(r.filing.filedOn)}{r.filing.filedBy ? ` by ${r.filing.filedBy}` : ''}</> : <> · {statusText(r)}</>}
          </p>
          {canFile ? <>
            <label className="coa-label">Filed on
              <input className="coa-input" type="date" value={filedOn} max={localToday()} onChange={e => setFiledOn(e.target.value)}/>
            </label>
            <label className="coa-label">ARN <span className="gst-optional">(acknowledgement number from the portal)</span>
              <input className="coa-input mono" value={arn} maxLength={20} placeholder="e.g. AA3312260012345" onChange={e => setArn(e.target.value.toUpperCase().replace(/\s+/g, ''))}/>
            </label>
            <label className="coa-label">Notes
              <textarea className="coa-input" rows={2} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)}/>
            </label>
          </> : r.filing ? (
            <dl className="gst-dl">
              {r.filing.arn && <><dt>ARN</dt><dd className="mono">{r.filing.arn}</dd></>}
              {r.filing.notes && <><dt>Notes</dt><dd>{r.filing.notes}</dd></>}
            </dl>
          ) : <p className="gst-muted">Not marked as filed yet.</p>}
          {error && <ErrorNote text={error}/>}
        </div>
        <div className="coa-modal-footer gst-dialog-foot">
          {canFile && r.filing && <button className="coa-btn-outline gst-btn gst-danger" disabled={busy} onClick={undo}><RotateCcw size={14}/> Not filed</button>}
          <span className="gst-grow"/>
          <button className="coa-btn-outline" onClick={onClose} disabled={busy}>{canFile ? 'Cancel' : 'Close'}</button>
          {canFile && <button className="coa-btn-primary gst-btn" disabled={busy || !filedOn} onClick={save}><Check size={14}/> {r.filing ? 'Save' : 'Mark as filed'}</button>}
        </div>
      </div>
    </div>
  )
}

/** Header strip of a return view: which return period the dates are, its due date / status, and a warning when
 *  the dates are not exactly one return period (the JSON is then not ready to upload) */
export function ReturnStrip({ ret, canFile, onChanged, onUsePeriod }: {
  ret: Ret; canFile: boolean; onChanged: () => void; onUsePeriod: (p: Period) => void
}) {
  return (
    <div className="gst-retstrip">
      <div className="gst-retstrip-main">
        <span className="gst-retstrip-label">Return period</span>
        <b>{periodName(ret.period, ret.frequency)}</b>
        <span className="gst-retstrip-fp mono" title="The period code on the portal">{ret.fp}</span>
      </div>
      {ret.filing && <ReturnChip r={ret.filing} period={ret.period} freq={ret.frequency} canFile={canFile} onChanged={onChanged}/>}
      {!ret.exact && (
        <div className="gst-note warn gst-retstrip-warn">
          <AlertTriangle size={14}/>
          <span>The dates are not exactly one return period — fine for checking, but file a whole {ret.frequency === 'quarterly' ? 'quarter' : 'month'}.</span>
          <button type="button" className="gst-link" onClick={() => onUsePeriod(ret.frequency === 'quarterly' ? quarterPeriod(ret.period) : monthPeriod(ret.period))}>
            Use {periodName(ret.period, ret.frequency)}
          </button>
        </div>
      )}
    </div>
  )
}
