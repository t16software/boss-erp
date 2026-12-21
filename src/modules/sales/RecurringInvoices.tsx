/**
 * Sales → Invoice → Recurring: every repeating invoice (SaaS plans, AMC, support, rent …) with its next date,
 * end date and what the next one does — saved as a draft to check, or posted and emailed to the customer.
 * Pause, resume or stop a schedule, or make the due invoices now (server: lib/recurringInvoices.ts, hourly).
 */
import { useEffect, useState } from 'react'
import { Pause, Play, Square, RefreshCw, AlertTriangle, Mail, FileText, X } from 'lucide-react'
import { api } from '../../services/api'
import { localToday } from '../../services/dates'

type Schedule = {
  id: number; sinvNo: string; date: string; grandTotal: number; status: string; customerName: string; customerEmail: string
  recurringFrequency: string; recurringEndDate: string | null; recurringMode: 'draft' | 'email'; recurringNextDate: string | null
  recurringPaused: boolean; recurringCount: number; recurringLastError: string; lastNo: string | null; lastDate: string | null; lastStatus: string | null
}
type Made = { scheduleNo: string; sinvNo: string; date: string; status: string; note: string }

const day = (d?: string | null) => d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const daysTo = (d: string) => Math.round((new Date(`${d.slice(0, 10)}T00:00:00`).getTime() - new Date(`${localToday()}T00:00:00`).getTime()) / 86_400_000)

export default function RecurringInvoices({ canWrite, onClose, onChanged, onSuccess, onError }: {
  canWrite: boolean; onClose: () => void; onChanged: () => void; onSuccess: (m: string) => void; onError: (m: string) => void
}) {
  const [rows, setRows] = useState<Schedule[] | null>(null)
  const [busy, setBusy] = useState('')
  const load = () => api.get<Schedule[]>('/sales-flow/invoices/recurring').then(setRows).catch(e => onError(e instanceof Error ? e.message : 'Could not load'))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])

  const act = async (s: Schedule, action: 'pause' | 'resume' | 'stop' | 'draft' | 'email') => {
    if (action === 'stop' && !window.confirm(`Stop repeating ${s.sinvNo} for ${s.customerName}? Invoices already made stay as they are.`)) return
    setBusy(`${s.id}:${action}`)
    try {
      await api.put(`/sales-flow/invoices/recurring/${s.id}/${action}`, {})
      onSuccess(action === 'stop' ? `${s.sinvNo} no longer repeats` : action === 'pause' ? `${s.sinvNo} paused` : action === 'resume' ? `${s.sinvNo} resumed`
        : action === 'email' ? `Next invoices of ${s.sinvNo} will be posted and emailed` : `Next invoices of ${s.sinvNo} will be saved as drafts`)
      await load()
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not change it') } finally { setBusy('') }
  }
  const runNow = async () => {
    setBusy('run')
    try {
      const r = await api.post<{ made: Made[] }>('/sales-flow/invoices/recurring/run', {})
      if (!r.made.length) onSuccess('Nothing is due today')
      else {
        onSuccess(`Made ${r.made.length} invoice(s): ${r.made.map(m => `${m.sinvNo} (${m.status === 'Posted' ? 'posted' : 'draft'})`).join(', ')}`)
        const notes = r.made.filter(m => m.note)
        if (notes.length) onError(notes.map(m => `${m.sinvNo}: ${m.note}`).join(' · '))
      }
      onChanged(); await load()
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not make the invoices') } finally { setBusy('') }
  }
  const active = (rows ?? []).filter(s => s.recurringNextDate)
  const ended = (rows ?? []).filter(s => !s.recurringNextDate)
  const dueNow = active.some(s => !s.recurringPaused && s.status !== 'Draft' && s.recurringNextDate! <= localToday())

  return (
    <div className="coa-modal-overlay" onClick={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="coa-modal rec-modal" role="dialog" aria-label="Recurring invoices">
        <div className="coa-modal-header">
          <span className="coa-modal-title">↻ Recurring invoices</span>
          <button className="coa-modal-close" onClick={onClose} aria-label="Close"><X size={15}/></button>
        </div>
        <div className="coa-modal-body rec-body">
          <p className="rec-help">Each one makes its next invoice on the due date — the same customer, lines and prices. Choose per invoice: <b>Draft</b> (you check and post it) or <b>Post &amp; email</b> (sent to the customer as a PDF). Repeating starts once the first invoice is posted.</p>
          {rows === null ? <p className="rec-empty">Loading…</p> : rows.length === 0 ? (
            <p className="rec-empty">No recurring invoices yet. In a new invoice, set <b>Recurring</b> to Monthly, Yearly … and choose what the next invoices do.</p>
          ) : (<>
            <div className="rec-list">
              {active.map(s => {
                const ends = s.recurringEndDate ? daysTo(s.recurringEndDate) : null
                const waiting = s.status === 'Draft'
                return (
                  <div key={s.id} className={`rec-card${s.recurringPaused ? ' paused' : ''}`}>
                    <div className="rec-main">
                      <div className="rec-who"><b>{s.customerName}</b><span>{s.sinvNo} · {inr(s.grandTotal)} · <span className="rec-freq">↻ {s.recurringFrequency}</span></span></div>
                      <div className="rec-next">
                        <span>Next</span>
                        <b>{s.recurringPaused ? 'Paused' : waiting ? 'After posting' : day(s.recurringNextDate)}</b>
                        <small>{s.recurringEndDate ? `ends ${day(s.recurringEndDate)}` : 'no end date'}</small>
                      </div>
                    </div>
                    <div className="rec-meta">
                      <span className={`rec-mode ${s.recurringMode}`}>{s.recurringMode === 'email' ? <><Mail size={12}/> Post &amp; email{s.customerEmail ? ` to ${s.customerEmail}` : ''}</> : <><FileText size={12}/> Save as draft to check</>}</span>
                      <span>{s.recurringCount} made{s.lastNo ? ` · last ${s.lastNo} on ${day(s.lastDate)} (${s.lastStatus})` : ''}</span>
                      {ends !== null && ends >= 0 && ends <= 30 && <span className="rec-warn">Contract ends in {ends} day(s) — renew?</span>}
                      {waiting && <span className="rec-warn">Post {s.sinvNo} to start repeating</span>}
                      {s.recurringMode === 'email' && !s.customerEmail && <span className="rec-warn">The customer has no email — invoices will be posted but not sent</span>}
                    </div>
                    {s.recurringLastError && <p className="rec-err"><AlertTriangle size={12}/> {s.recurringLastError}</p>}
                    {canWrite && (
                      <div className="rec-actions">
                        <select value={s.recurringMode} disabled={!!busy} aria-label={`Next invoices of ${s.sinvNo}`} onChange={e => void act(s, e.target.value as 'draft' | 'email')}>
                          <option value="draft">Next: save as draft</option>
                          <option value="email">Next: post &amp; email</option>
                        </select>
                        {s.recurringPaused
                          ? <button className="coa-btn-outline" disabled={!!busy} onClick={() => void act(s, 'resume')}><Play size={13}/> Resume</button>
                          : <button className="coa-btn-outline" disabled={!!busy} onClick={() => void act(s, 'pause')}><Pause size={13}/> Pause</button>}
                        <button className="coa-btn-outline rec-stop" disabled={!!busy} onClick={() => void act(s, 'stop')}><Square size={12}/> Stop</button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            {ended.length > 0 && <p className="rec-ended">Ended: {ended.map(s => `${s.sinvNo} (${s.customerName})`).join(', ')}</p>}
          </>)}
        </div>
        <div className="coa-modal-footer">
          <button className="coa-btn-outline" onClick={onClose} disabled={!!busy}>Close</button>
          {canWrite && <button className="coa-btn-primary" onClick={() => void runNow()} disabled={!!busy || !dueNow} title={dueNow ? 'Make the invoices that are due now' : 'Nothing is due yet — they are made automatically on their date'}>
            <RefreshCw size={14}/> {busy === 'run' ? 'Making…' : 'Make due invoices now'}
          </button>}
        </div>
      </div>
    </div>
  )
}
