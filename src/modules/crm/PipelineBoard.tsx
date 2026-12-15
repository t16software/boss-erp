/**
 * CRM pipeline — drag-and-drop board, deal window (stage path, follow-ups, activity log) and the
 * won / lost dialogs. Won deals can become a customer of the app in one step.
 */
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react'
import {
  X, Pencil, Trash2, Building2, User, Calendar, Flame, MessageSquare, Phone, Mail, Users, StickyNote, ListTodo,
  CheckCircle2, Circle, UserPlus, Link2, ArrowRight, Trophy, XCircle, Clock, Sparkles, RotateCcw,
  Activity as ActivityIcon, CalendarClock, Hourglass, Search, ArrowLeft, ChevronRight,
} from 'lucide-react'
import type { CrmActivityType, CrmDealStage } from '../../types'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone, GST_RE } from '../shared/fieldErrors'
import { localToday } from '../../services/dates'
import {
  type Deal, type Activity, type Contact, type CustomerRef, type StageMove,
  DEAL_STAGES, OPEN_STAGES, STAGE_COLORS, PRIORITY_COLORS, TYPE_COLORS, LOST_REASONS, STAGE_PROBABILITY,
  inr, short, day, dayShort, errText, tint, initials, isOpen, closeState,
} from './crmShared'
import PhoneInput from '../shared/PhoneInput'

const TYPE_ICONS: Record<CrmActivityType, ReactNode> = {
  Note: <StickyNote size={13}/>, Call: <Phone size={13}/>, Email: <Mail size={13}/>, Meeting: <Users size={13}/>, Task: <ListTodo size={13}/>,
}
const CLOSE_LABEL = { overdue: 'Overdue', soon: 'Closing soon', ok: '', none: '' }
/** Only priorities worth flagging get a tag on the card */
const flagged = (d: Deal) => d.priority === 'Hot' || d.priority === 'High'
/** Contact person, plus the company when the deal title does not already say it */
function who(d: Deal) {
  const co = d.company.trim()
  const inTitle = co && d.title.toLowerCase().includes(co.toLowerCase().split(/\s+/).slice(0, 2).join(' '))
  return [d.contactName, inTitle ? '' : co].filter(Boolean).join(' · ')
}
/** The one useful extra line under a stage's name */
function sub(stage: CrmDealStage, list: Deal[], weighted: number): string {
  if (!list.length) return ''
  if (OPEN_STAGES.includes(stage)) return `Weighted ${short(weighted)}`
  // Closed stages: only say something the cards don't already show
  if (stage === 'Closed Won') { const n = list.filter(d => !d.customerId).length; return n ? `${n} not added as customer yet` : '' }
  if (list.length < 2) return ''
  const reasons = new Map<string, number>()
  for (const d of list) if (d.lostReason) reasons.set(d.lostReason, (reasons.get(d.lostReason) ?? 0) + 1)
  const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0]
  return top ? `Mostly: ${top[0]}` : ''
}

// ═════════════════════════════════════════════════════════════════════════════
// Board
// ═════════════════════════════════════════════════════════════════════════════
export function PipelineBoard({ deals, stages, canWrite, activities, customers, onOpen, onDrop, onAddCustomer }: {
  deals: Deal[]
  stages: CrmDealStage[]
  canWrite: boolean
  activities: Activity[]
  customers: CustomerRef[]
  onOpen: (d: Deal) => void
  onDrop: (d: Deal, stage: CrmDealStage) => void
  onAddCustomer: (d: Deal) => void
}) {
  const [dragId, setDragId] = useState<number | null>(null)
  const [over, setOver] = useState<CrmDealStage | null>(null)
  const dragging = deals.find(d => d.id === dragId) ?? null
  const notes = useMemo(() => {
    const m = new Map<number, number>()
    for (const a of activities) if (a.dealId) m.set(a.dealId, (m.get(a.dealId) ?? 0) + 1)
    return m
  }, [activities])
  const custById = useMemo(() => new Map(customers.map(c => [c.id, c])), [customers])
  // Owner avatars only help when deals are split between people
  const multiOwner = useMemo(() => new Set(deals.map(d => d.assignedTo).filter(Boolean)).size > 1, [deals])

  const drop = (e: DragEvent, stage: CrmDealStage) => {
    e.preventDefault()
    const d = dragging
    setDragId(null); setOver(null)
    if (d && d.stage !== stage) onDrop(d, stage)
  }

  return (<>
    <div className={`crm-board${dragging ? ' is-dragging' : ''}`}>
      {stages.map(stage => {
        const list = deals.filter(d => d.stage === stage)
        const total = list.reduce((s, d) => s + d.value, 0)
        const weighted = list.reduce((s, d) => s + d.value * d.probability / 100, 0)
        const canDrop = !!dragging && dragging.stage !== stage
        return (
          <div key={stage} className={`crm-col${over === stage && canDrop ? ' drop-over' : ''}${canDrop ? ' drop-ok' : ''}`}
            style={{ '--stage': STAGE_COLORS[stage] } as React.CSSProperties}
            onDragOver={e => { if (canDrop) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== stage) setOver(stage) } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(o => (o === stage ? null : o)) }}
            onDrop={e => drop(e, stage)}>
            <div className="crm-col-top">
            <div className="crm-col-head">
              <span className="crm-col-title">{stage}</span>
              <span className="crm-col-count">{list.length}</span>
              <span className="crm-col-total">{short(total)}</span>
            </div>
            {sub(stage, list, weighted) && <div className="crm-col-sub">{sub(stage, list, weighted)}</div>}
            </div>
            <div className="crm-col-body">
              {list.map(d => {
                const cs = closeState(d)
                const n = notes.get(d.id) ?? 0
                const cust = d.customerId ? custById.get(d.customerId) : null
                return (
                  <div key={d.id} className={`crm-card${dragId === d.id ? ' dragging' : ''}`} style={{ '--prio': PRIORITY_COLORS[d.priority] } as React.CSSProperties}
                    draggable={canWrite} role="button" tabIndex={0}
                    onDragStart={e => { setDragId(d.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(d.id)) }}
                    onDragEnd={() => { setDragId(null); setOver(null) }}
                    onClick={() => onOpen(d)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(d) } }}>
                    {(flagged(d) || (multiOwner && d.assignedTo)) && (
                      <div className="crm-card-top">
                        {flagged(d) ? <span className="crm-prio" style={tint(PRIORITY_COLORS[d.priority])}>{d.priority === 'Hot' ? <Flame size={11}/> : <i/>}{d.priority}</span> : <span/>}
                        {multiOwner && d.assignedTo && <span className="crm-avatar" title={d.assignedTo}>{initials(d.assignedTo)}</span>}
                      </div>
                    )}
                    <div className="crm-card-title">{d.title}</div>
                    {who(d) && <div className="crm-card-meta">{d.contactName ? <User size={12}/> : <Building2 size={12}/>}<span className="crm-ellipsis">{who(d)}</span></div>}
                    {d.stage === 'Closed Lost' && d.lostReason && <div className="crm-card-meta crm-lost-reason"><XCircle size={12}/> {d.lostReason}</div>}
                    <div className="crm-card-foot">
                      <span className="crm-card-value">{inr(d.value)}</span>
                      {isOpen(d) && d.probability !== STAGE_PROBABILITY[d.stage] && <span className="crm-card-prob" title="Win chance set by hand">{d.probability}%</span>}
                      {d.expectedCloseDate && isOpen(d) && (
                        <span className={`crm-close crm-close-${cs}`} title={CLOSE_LABEL[cs] || 'Expected close'}><Calendar size={11}/>{dayShort(d.expectedCloseDate)}</span>
                      )}
                      {n > 0 && <span className="crm-card-notes" title={`${n} note${n === 1 ? '' : 's'} & activities`}><MessageSquare size={11}/>{n}</span>}
                    </div>
                    {d.stage === 'Closed Won' && (cust
                      ? <div className="crm-card-cust"><CheckCircle2 size={12}/> Customer {cust.code}</div>
                      : canWrite && <button className="crm-card-addcust" onClick={e => { e.stopPropagation(); onAddCustomer(d) }}><UserPlus size={12}/> Add as customer</button>)}
                  </div>
                )
              })}
              {canDrop && over === stage && <div className="crm-drop-ghost">Drop to move to {stage}</div>}
              {list.length === 0 && !(canDrop && over === stage) && <div className="crm-col-empty">{canWrite ? 'Drop deals here' : 'No deals'}</div>}
            </div>
          </div>
        )
      })}
    </div>
  </>)
}

// ═════════════════════════════════════════════════════════════════════════════
// Deal page (full page in the Pipeline tab) — hero with stage path and pulse figures, side panel with deal facts and
// stage journey, main area with composer, follow-ups and the full activity log
// ═════════════════════════════════════════════════════════════════════════════
type LogFilter = 'All' | CrmActivityType | 'Stage'
const LOG_FILTERS: { key: LogFilter; label: string; icon: ReactNode }[] = [
  { key: 'All', label: 'All', icon: <ActivityIcon size={13}/> },
  { key: 'Note', label: 'Notes', icon: TYPE_ICONS.Note },
  { key: 'Call', label: 'Calls', icon: TYPE_ICONS.Call },
  { key: 'Email', label: 'Emails', icon: TYPE_ICONS.Email },
  { key: 'Meeting', label: 'Meetings', icon: TYPE_ICONS.Meeting },
  { key: 'Task', label: 'Tasks', icon: TYPE_ICONS.Task },
  { key: 'Stage', label: 'Stage changes', icon: <ArrowRight size={13}/> },
]
const DAY_MS = 864e5
const daysBetween = (a: number, b: number) => Math.max(0, Math.floor((b - a) / DAY_MS))
function ago(iso: string) {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 6e4)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const h = Math.round(mins / 60)
  if (h < 24) return `${h} hr${h === 1 ? '' : 's'} ago`
  const d = Math.round(h / 24)
  return d < 31 ? `${d} day${d === 1 ? '' : 's'} ago` : day(iso)
}
function dayLabel(key: string) {
  const today = localToday()
  const y = new Date(Date.now() - DAY_MS)
  const yest = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`
  if (key === today) return 'Today'
  if (key === yest) return 'Yesterday'
  return new Date(`${key}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
}
const localKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function DealPage({ deal, canWrite, contacts, customers, userName, onClose, onMove, onEdit, onDelete, onAddCustomer, onActivity, onActivityRemoved, onError }: {
  deal: Deal
  canWrite: boolean
  contacts: Contact[]
  customers: CustomerRef[]
  userName: string
  onClose: () => void
  onMove: (d: Deal, stage: CrmDealStage) => void
  onEdit: (d: Deal) => void
  onDelete: (d: Deal) => void
  onAddCustomer: (d: Deal) => void
  onActivity: (a: Activity, isNew: boolean) => void
  onActivityRemoved: (id: number) => void
  onError: (msg: string) => void
}) {
  const [history, setHistory] = useState<StageMove[]>([])
  const [acts, setActs] = useState<Activity[]>([])
  const [loading, setLoading] = useState(true)
  const [note, setNote] = useState<{ type: CrmActivityType; subject: string; text: string; due: string }>({ type: 'Note', subject: '', text: '', due: '' })
  const noteFe = useFieldErrors(note)
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState<LogFilter>('All')
  const [q, setQ] = useState('')
  const [askDelete, setAskDelete] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    setLoading(true)
    api.get<{ history: StageMove[]; activities: Activity[] }>(`/crm/deals/${deal.id}/timeline`)
      .then(r => { if (live) { setHistory(r.history); setActs(r.activities) } })
      .catch(e => { if (live) onError(errText(e)) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  // Re-read when the deal's stage changes so the move shows in the log
  }, [deal.id, deal.stage]) // eslint-disable-line react-hooks/exhaustive-deps

  // A new deal page starts at the top
  useEffect(() => { document.querySelector('.page-content')?.scrollTo({ top: 0 }) }, [deal.id])

  const contact = contacts.find(c => c.name === deal.contactName)
  const cust = deal.customerId ? customers.find(c => c.id === deal.customerId) : null
  const cs = closeState(deal)
  const needsDate = note.type === 'Task' || note.type === 'Call' || note.type === 'Meeting'
  const today = localToday()
  const now = Date.now()

  // ── Pulse figures ──
  const moves = [...history].sort((a, b) => a.changedAt.localeCompare(b.changedAt))
  const lastMove = moves[moves.length - 1]
  const daysInStage = daysBetween(Date.parse(lastMove?.changedAt ?? deal.createdAt), now)
  const age = daysBetween(Date.parse(deal.createdAt), now)
  // The usual next step: the following open stage, or Won once in Negotiation (closed deals use Reopen)
  const openIdx = OPEN_STAGES.indexOf(deal.stage)
  const nextStage: CrmDealStage | null = openIdx < 0 ? null : (OPEN_STAGES[openIdx + 1] ?? 'Closed Won')
  const lastAct = acts.reduce<Activity | null>((m, a) => (!m || a.createdAt > m.createdAt ? a : m), null)
  const followUps = acts.filter(a => !a.done && a.type !== 'Note').sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))
  const nextUp = followUps[0]
  const overdueCount = followUps.filter(a => a.dueDate && a.dueDate.slice(0, 10) < today).length

  // ── Stage journey: time spent in each stage ──
  const journey = DEAL_STAGES.map(s => ({ stage: s, days: 0, visited: false }))
  moves.forEach((m, i) => {
    const end = i + 1 < moves.length ? Date.parse(moves[i + 1]!.changedAt) : now
    const j = journey.find(x => x.stage === m.toStage)!
    j.days += (end - Date.parse(m.changedAt)) / DAY_MS
    j.visited = true
  })
  const maxDays = Math.max(1, ...journey.map(j => j.days))

  // ── Log ──
  type Item = { at: string; key: string; kind: LogFilter; text: string; node: ReactNode }
  const items: Item[] = [
    ...history.map(h => ({ at: h.changedAt, key: 'h' + h.id, kind: 'Stage' as LogFilter, text: `${h.fromStage ?? ''} ${h.toStage} ${h.changedBy}`, node: (
      <div className="crm-log-item">
        <span className="crm-log-icon" style={{ background: STAGE_COLORS[h.toStage] }}>{h.fromStage ? <ArrowRight size={13}/> : <Sparkles size={13}/>}</span>
        <div className="crm-log-stage">
          {h.fromStage
            ? <>Stage changed <b style={tint(STAGE_COLORS[h.fromStage])} className="crm-log-chip">{h.fromStage}</b> → <b style={tint(STAGE_COLORS[h.toStage])} className="crm-log-chip">{h.toStage}</b></>
            : <>Deal created in <b style={tint(STAGE_COLORS[h.toStage])} className="crm-log-chip">{h.toStage}</b></>}
          <span className="crm-log-meta">{new Date(h.changedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}{h.changedBy && ` · ${h.changedBy}`}</span>
        </div>
      </div>) })),
    ...acts.map(a => {
      const overdue = !a.done && !!a.dueDate && a.dueDate.slice(0, 10) < today
      return { at: a.createdAt, key: 'a' + a.id, kind: a.type as LogFilter, text: `${a.subject} ${a.description} ${a.createdBy}`, node: (
        <div className={`crm-log-item${a.done ? ' done' : ''}`}>
          <span className="crm-log-icon" style={{ background: TYPE_COLORS[a.type] }}>{TYPE_ICONS[a.type]}</span>
          <div className="crm-log-card" style={{ '--type': TYPE_COLORS[a.type] } as React.CSSProperties}>
            <div className="crm-log-head">
              <span className="badge" style={tint(TYPE_COLORS[a.type])}>{a.type}</span>
              <span className="crm-log-subject">{a.subject}</span>
              {a.type !== 'Note' && (a.done
                ? <span className="crm-close crm-close-ok"><CheckCircle2 size={11}/> Done</span>
                : a.dueDate ? <span className={`crm-close crm-close-${overdue ? 'overdue' : 'soon'}`}><Clock size={11}/>{overdue ? 'Overdue · ' : 'Due '}{dayShort(a.dueDate)}</span>
                : <span className="crm-close crm-close-soon"><Clock size={11}/> Open</span>)}
              {canWrite && (
                <span className="crm-log-tools">
                  {a.type !== 'Note' && <button title={a.done ? 'Mark as not done' : 'Mark as done'} onClick={() => void toggle(a)}>{a.done ? <RotateCcw size={13}/> : <CheckCircle2 size={14}/>}</button>}
                  {askDelete === a.id
                    ? <><button className="danger" onClick={() => void remove(a)}>Delete</button><button onClick={() => setAskDelete(null)}>Keep</button></>
                    : <button title="Delete" onClick={() => setAskDelete(a.id)}><Trash2 size={13}/></button>}
                </span>
              )}
            </div>
            {a.description && <div className="crm-log-text">{a.description}</div>}
            <div className="crm-log-meta">{new Date(a.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}{a.createdBy && ` · ${a.createdBy}`}{a.relatedTo && ` · with ${a.relatedTo}`}</div>
          </div>
        </div>) }
    }),
  ].sort((x, y) => y.at.localeCompare(x.at))
  const counts = new Map<LogFilter, number>([['All', items.length]])
  for (const i of items) counts.set(i.kind, (counts.get(i.kind) ?? 0) + 1)
  const ql = q.trim().toLowerCase()
  const shown = items.filter(i => (filter === 'All' || i.kind === filter) && (!ql || i.text.toLowerCase().includes(ql)))
  const groups: { key: string; items: Item[] }[] = []
  for (const i of shown) {
    const k = localKey(i.at)
    if (groups[groups.length - 1]?.key === k) groups[groups.length - 1]!.items.push(i)
    else groups.push({ key: k, items: [i] })
  }

  async function addNote() {
    const text = note.text.trim()
    const subject = note.subject.trim() || text.split('\n')[0]!.slice(0, 120)
    if (!noteFe.validate({ [note.type === 'Note' ? 'text' : 'subject']: !subject && (note.type === 'Note' ? 'Write a note first.' : 'Enter a subject.') })) return
    setSaving(true)
    try {
      // A note or email is a record of what happened; a call / meeting / task with a date is a follow-up to do
      const done = note.type === 'Note' || note.type === 'Email' || !note.due
      const a = await api.post<Activity>('/crm/activities', {
        type: note.type, subject, description: note.subject.trim() ? text : text.split('\n').slice(1).join('\n').trim(),
        relatedTo: deal.contactName || deal.company, dealId: deal.id, dueDate: note.due || null, done, createdBy: userName,
      })
      setActs(p => [a, ...p]); onActivity(a, true)
      setNote({ type: note.type, subject: '', text: '', due: '' })
    } catch (e) { onError(errText(e)) }
    finally { setSaving(false) }
  }
  async function toggle(a: Activity) {
    try {
      const r = await api.patch<Activity>(`/crm/activities/${a.id}/done`, { done: !a.done })
      setActs(p => p.map(x => (x.id === a.id ? r : x))); onActivity(r, false)
    } catch (e) { onError(errText(e)) }
  }
  async function remove(a: Activity) {
    try {
      await api.delete(`/crm/activities/${a.id}`)
      setActs(p => p.filter(x => x.id !== a.id)); onActivityRemoved(a.id); setAskDelete(null)
    } catch (e) { onError(errText(e)) }
  }

  return (
    <div className="crm-dp" aria-label={deal.title}>
      <div className="crm-dp-bar">
        <button className="coa-btn-outline crm-btn-sm" onClick={onClose}><ArrowLeft size={14}/> Back to pipeline</button>
        <span className="crm-dp-crumb"><button onClick={onClose}>Pipeline</button><ChevronRight size={13}/><span style={{ color: STAGE_COLORS[deal.stage] }}>{deal.stage}</span><ChevronRight size={13}/><b>{deal.title}</b></span>
      </div>
      <div className="crm-dm crm-dp-card">

        {/* Hero: title, actions, stage path, pulse */}
        <div className="crm-dm-hero">
          <div className="crm-dm-titlerow">
            <div className="crm-dm-title">
              <h2>{deal.title}</h2>
              <div className="crm-drawer-badges">
                <span className="badge" style={tint(STAGE_COLORS[deal.stage])}>{deal.stage}</span>
                <span className="badge" style={tint(PRIORITY_COLORS[deal.priority])}>{deal.priority === 'Hot' && <Flame size={11}/>} {deal.priority} priority</span>
                {cust && <span className="badge" style={tint('#16a34a')}><CheckCircle2 size={11}/> Customer {cust.code} · {cust.name}</span>}
                {deal.company && <span className="crm-dm-sub"><Building2 size={12}/> {deal.company}</span>}
              </div>
            </div>
            {canWrite && (
              <div className="crm-dm-actions">
                {deal.stage === 'Closed Won' && !deal.customerId && <button className="coa-btn-primary" onClick={() => onAddCustomer(deal)}><UserPlus size={13}/> Add as customer</button>}
                {!isOpen(deal) && <button className="coa-btn-outline" onClick={() => onMove(deal, 'Negotiation')}><RotateCcw size={13}/> Reopen</button>}
                <button className="coa-btn-outline" onClick={() => onEdit(deal)}><Pencil size={13}/> Edit</button>
                <button className="coa-btn-outline crm-danger-outline" onClick={() => onDelete(deal)}><Trash2 size={13}/> Delete</button>
              </div>
            )}
          </div>
          {/* Stage path: shows where the deal is (read-only) — the stage is changed with the bar below */}
          <div className="crm-path" role="list" aria-label={`Stage: ${deal.stage}`}>
            {OPEN_STAGES.map((s, i) => {
              const reached = deal.stage === 'Closed Won' || (DEAL_STAGES.indexOf(deal.stage) >= i && deal.stage !== 'Closed Lost')
              return (
                <span key={s} role="listitem" aria-current={deal.stage === s ? 'step' : undefined}
                  className={`crm-path-step${deal.stage === s ? ' current' : ''}${reached ? ' reached' : ''}`}
                  style={{ '--stage': STAGE_COLORS[s] } as React.CSSProperties}>{s}</span>
              )
            })}
            <span role="listitem" aria-current={deal.stage === 'Closed Won' ? 'step' : undefined} className={`crm-path-step won${deal.stage === 'Closed Won' ? ' current reached' : ''}`}><Trophy size={12}/> Won</span>
            <span role="listitem" aria-current={deal.stage === 'Closed Lost' ? 'step' : undefined} className={`crm-path-step lost${deal.stage === 'Closed Lost' ? ' current reached' : ''}`}><XCircle size={12}/> Lost</span>
          </div>
          {/* Second way to change the stage (besides clicking the path): next step, or pick any stage */}
          {canWrite && (
            <div className="crm-stage-bar">
              <span className="crm-stage-now">
                Current stage <b style={{ color: STAGE_COLORS[deal.stage] }}>{deal.stage}</b>
              </span>
              <div className="crm-stage-tools">
                {nextStage && (
                  <button className={nextStage === 'Closed Won' ? 'coa-btn-primary crm-stage-next won' : 'coa-btn-primary crm-stage-next'}
                    style={{ '--stage': STAGE_COLORS[nextStage] } as React.CSSProperties} onClick={() => onMove(deal, nextStage)}>
                    {nextStage === 'Closed Won' ? <><Trophy size={13}/> Mark as Won</> : <>Next: {nextStage} <ArrowRight size={13}/></>}
                  </button>
                )}
                <label className="crm-stage-pick">
                  <span>Change stage</span>
                  <select className="coa-select" value={deal.stage} aria-label="Change stage"
                    onChange={e => onMove(deal, e.target.value as CrmDealStage)}>
                    {DEAL_STAGES.map(s => <option key={s} value={s}>{s === 'Closed Won' ? 'Won' : s === 'Closed Lost' ? 'Lost' : s}</option>)}
                  </select>
                </label>
              </div>
            </div>
          )}
          <div className="crm-pulse">
            <div><span className="crm-pulse-icon" style={tint('#2563eb')}><ActivityIcon size={15}/></span><div><small>Activities</small><b>{acts.length}</b><em>{lastAct ? `Last entry ${ago(lastAct.createdAt)}` : 'Nothing logged yet'}</em></div></div>
            <div><span className="crm-pulse-icon" style={tint(overdueCount ? '#dc2626' : '#d97706')}><CalendarClock size={15}/></span><div><small>Next follow-up</small><b className={nextUp?.dueDate && nextUp.dueDate.slice(0, 10) < today ? 'bad' : ''}>{nextUp ? (nextUp.dueDate ? dayShort(nextUp.dueDate) : 'No date') : '—'}</b><em>{nextUp ? nextUp.subject : 'None scheduled'}</em></div></div>
            <div><span className="crm-pulse-icon" style={tint(STAGE_COLORS[deal.stage])}><Hourglass size={15}/></span><div><small>In this stage</small><b>{daysInStage} day{daysInStage === 1 ? '' : 's'}</b><em>since {day(lastMove?.changedAt ?? deal.createdAt)}</em></div></div>
            <div><span className="crm-pulse-icon" style={tint('#7c3aed')}><Clock size={15}/></span><div><small>Deal age</small><b>{age} day{age === 1 ? '' : 's'}</b><em>Created {day(deal.createdAt)}</em></div></div>
          </div>
        </div>

        <div className="crm-dm-body">
          {/* Side: facts */}
          <aside className="crm-dm-side">
            <div className="crm-kpis">
              <div><span>Deal value</span><strong>{inr(deal.value)}</strong></div>
              <div><span>Win chance</span><strong>{deal.probability}%</strong><small>Weighted {short(deal.value * deal.probability / 100)}</small></div>
              <div className="full"><span>Expected close</span><strong className={`crm-kpi-${cs}`}>{day(deal.expectedCloseDate)}</strong>{cs === 'overdue' ? <small className="crm-kpi-overdue">Overdue</small> : cs === 'soon' ? <small className="crm-kpi-soon">Closing within 7 days</small> : null}</div>
            </div>

            <div className="crm-section-title">Contact</div>
            <div className="crm-dm-contact">
              <span className="crm-avatar lg">{initials(deal.contactName || deal.company || '?')}</span>
              <div>
                <b>{deal.contactName || '—'}</b>
                <small>{[contact?.position, deal.company].filter(Boolean).join(' · ') || '—'}</small>
              </div>
            </div>
            <dl className="crm-details one">
              {contact?.email && <div><dt><Mail size={12}/> Email</dt><dd><a href={`mailto:${contact.email}`}>{contact.email}</a></dd></div>}
              {contact?.phone && <div><dt><Phone size={12}/> Phone</dt><dd><a href={`tel:${contact.phone}`}>{contact.phone}</a></dd></div>}
              <div><dt><User size={12}/> Owner</dt><dd>{deal.assignedTo || '—'}</dd></div>
              {deal.closedAt && <div><dt><Calendar size={12}/> Closed on</dt><dd>{day(deal.closedAt)}</dd></div>}
              {deal.description && <div><dt>Description</dt><dd className="crm-pre">{deal.description}</dd></div>}
              {deal.stage === 'Closed Lost' && <div><dt>Lost reason</dt><dd className="crm-bad">{deal.lostReason || '—'}</dd></div>}
            </dl>

            <div className="crm-section-title">Stage journey</div>
            <div className="crm-journey">
              {journey.filter(j => j.visited || OPEN_STAGES.includes(j.stage)).map(j => (
                <div key={j.stage} className={`crm-journey-row${deal.stage === j.stage ? ' current' : ''}${j.visited ? '' : ' skipped'}`} style={{ '--stage': STAGE_COLORS[j.stage] } as React.CSSProperties}>
                  <span className="crm-journey-name"><i/>{j.stage}</span>
                  <span className="crm-journey-bar"><i style={{ width: `${j.visited ? Math.max(4, (j.days / maxDays) * 100) : 0}%` }}/></span>
                  <span className="crm-journey-days">{j.visited ? (j.days < 1 ? '< 1 d' : `${Math.round(j.days)} d`) : '—'}</span>
                </div>
              ))}
            </div>
          </aside>

          {/* Main: composer, follow-ups, log */}
          <section className="crm-dm-main">
            {canWrite && (
              <div className="crm-composer">
                <div className="crm-composer-types" role="tablist">
                  {(['Note', 'Call', 'Email', 'Meeting', 'Task'] as CrmActivityType[]).map(t => (
                    <button key={t} role="tab" aria-selected={note.type === t} className={note.type === t ? 'active' : ''}
                      style={{ '--type': TYPE_COLORS[t] } as React.CSSProperties} onClick={() => setNote({ ...note, type: t })}>{TYPE_ICONS[t]} {t}</button>
                  ))}
                </div>
                {note.type !== 'Note' && (
                  <input maxLength={200} className={noteFe.cls('subject', 'coa-input')} value={note.subject} onChange={e => setNote({ ...note, subject: e.target.value })}
                    placeholder={note.type === 'Call' ? 'Call about… (e.g. Pricing follow-up)' : note.type === 'Email' ? 'Email subject' : note.type === 'Meeting' ? 'Meeting topic' : 'What needs to be done?'}/>
                )}
                <FieldError msg={noteFe.errors.subject}/>
                <textarea maxLength={2000} className={noteFe.cls('text', 'coa-input')} rows={3} value={note.text} onChange={e => setNote({ ...note, text: e.target.value })}
                  placeholder={note.type === 'Note' ? 'Write a note about this deal — first line becomes the title…' : 'Details (optional)'}
                  onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void addNote() }}/>
                <FieldError msg={noteFe.errors.text}/>
                <div className="crm-composer-foot">
                  {needsDate && <label className="crm-composer-date"><Calendar size={13}/> Follow-up
                    <input className="coa-input" type="date" value={note.due} onChange={e => setNote({ ...note, due: e.target.value })}/></label>}
                  <span className="crm-composer-hint">Ctrl + Enter to save</span>
                  <button className="coa-btn-primary" disabled={saving} onClick={() => void addNote()}>
                    {saving ? 'Saving…' : note.type === 'Note' ? 'Add note' : needsDate && note.due ? `Schedule ${note.type.toLowerCase()}` : `Log ${note.type.toLowerCase()}`}
                  </button>
                </div>
              </div>
            )}

            {followUps.length > 0 && (
              <div className="crm-followups">
                <div className="crm-followups-head"><CalendarClock size={14}/> Follow-ups <span className="badge" style={tint(overdueCount ? '#dc2626' : '#d97706')}>{followUps.length} open{overdueCount ? ` · ${overdueCount} overdue` : ''}</span></div>
                {followUps.map(a => {
                  const overdue = !!a.dueDate && a.dueDate.slice(0, 10) < today
                  const isToday = a.dueDate?.slice(0, 10) === today
                  return (
                    <div key={a.id} className={`crm-fu${overdue ? ' overdue' : isToday ? ' today' : ''}`}>
                      {canWrite
                        ? <button className="crm-fu-check" title="Mark as done" onClick={() => void toggle(a)}><Circle size={16}/></button>
                        : <Circle size={16} color="#94a3b8"/>}
                      <span className="crm-fu-type" style={{ color: TYPE_COLORS[a.type] }}>{TYPE_ICONS[a.type]}</span>
                      <span className="crm-fu-subject">{a.subject}</span>
                      <span className="crm-fu-due">{a.dueDate ? (overdue ? `Overdue · ${dayShort(a.dueDate)}` : isToday ? 'Today' : dayShort(a.dueDate)) : 'No date'}</span>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="crm-log-bar">
              <div className="crm-log-filters">
                {LOG_FILTERS.filter(f => f.key === 'All' || counts.get(f.key)).map(f => (
                  <button key={f.key} className={filter === f.key ? 'active' : ''} onClick={() => setFilter(f.key)}>{f.icon} {f.label} <em>{counts.get(f.key) ?? 0}</em></button>
                ))}
              </div>
              <div className="coa-search-wrap crm-log-search">
                <Search size={13} className="coa-search-icon"/>
                <input maxLength={100} className="coa-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search the log…"/>
              </div>
            </div>

            {loading ? <p className="crm-muted">Loading…</p>
              : shown.length === 0 ? <div className="crm-log-empty">{items.length ? 'Nothing matches this filter.' : 'No activity yet — add a note, log a call or schedule a meeting above.'}</div>
              : (
                <div className="crm-log">
                  {groups.map(g => (
                    <div key={g.key} className="crm-log-day">
                      <div className="crm-log-dayhead"><span>{dayLabel(g.key)}</span><em>{g.items.length} entr{g.items.length === 1 ? 'y' : 'ies'}</em></div>
                      {g.items.map(i => <div key={i.key}>{i.node}</div>)}
                    </div>
                  ))}
                </div>
              )}
          </section>
        </div>
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Won → customer
// ═════════════════════════════════════════════════════════════════════════════
export function WonDialog({ deal, contacts, customers, onClose, onDone, onError }: {
  deal: Deal
  contacts: Contact[]
  customers: CustomerRef[]
  onClose: () => void
  onDone: (deal: Deal, customer: CustomerRef & Record<string, unknown>, created: boolean) => void
  onError: (msg: string) => void
}) {
  const contact = contacts.find(c => c.name === deal.contactName)
  const name = deal.company || deal.contactName
  const match = customers.find(c => c.name.trim().toLowerCase() === name.trim().toLowerCase())
  const [mode, setMode] = useState<'new' | 'link'>(match ? 'link' : 'new')
  const [linkId, setLinkId] = useState<number | ''>(match?.id ?? '')
  const [groups, setGroups] = useState<string[]>(['Retail', 'Wholesale'])
  const [f, setF] = useState({ name, contact: deal.contactName, phone: contact?.phone ?? '', email: contact?.email ?? '', gstNo: '', address: '', group: 'Retail' })
  const [saving, setSaving] = useState(false)
  const fe = useFieldErrors({ ...f, linkId })

  useEffect(() => {
    api.get<{ name: string }[]>('/customers/groups').then(g => { if (g.length) setGroups(g.map(x => x.name)) }).catch(() => {})
  }, [])

  async function save() {
    if (!fe.validate(mode === 'link' ? { linkId: !linkId && 'Select a customer.' } : {
      name:  !f.name.trim() && 'Customer name is required.',
      phone: !!f.phone.trim() && !isPhone(f.phone.trim()) && 'Enter a 10-digit phone number.',
      email: !!f.email.trim() && !EMAIL_RE.test(f.email.trim()) && 'Enter a valid email address.',
      gstNo: !!f.gstNo.trim() && !GST_RE.test(f.gstNo.trim()) && 'GST must be 15-char format (e.g. 33AABCS0001N1Z2).',
    })) return
    setSaving(true)
    try {
      const r = await api.post<{ deal: Deal; customer: CustomerRef & Record<string, unknown> }>(`/crm/deals/${deal.id}/customer`, mode === 'link' ? { customerId: linkId } : f)
      onDone(r.deal, r.customer, mode === 'new')
    } catch (e) { onError(errText(e)) }
    finally { setSaving(false) }
  }

  return (
    <div className="coa-modal-overlay" onClick={() => { if (!saving) onClose() }}>
      <div className="coa-modal" style={{ width: 'min(560px,95vw)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Deal won">
        <div className="coa-modal-header"><span>Deal won — add the customer</span><button className="coa-modal-close" onClick={onClose} disabled={saving}><X size={16}/></button></div>
        <div className="coa-modal-body">
          <div className="crm-won-banner">
            <span className="crm-won-icon"><Trophy size={20}/></span>
            <div><b>{deal.title}</b><span>{inr(deal.value)} won{deal.company && ` · ${deal.company}`}</span></div>
          </div>
          <div className="crm-seg">
            <button className={mode === 'new' ? 'active' : ''} onClick={() => { setMode('new'); fe.reset() }}><UserPlus size={13}/> Create new customer</button>
            <button className={mode === 'link' ? 'active' : ''} onClick={() => { setMode('link'); fe.reset() }} disabled={!customers.length}><Link2 size={13}/> Link existing customer</button>
          </div>
          {mode === 'link' ? (
            <label className="coa-label">Customer <span className="req">*</span>
              <select className={fe.cls('linkId', 'coa-input')} value={linkId} onChange={e => setLinkId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">Select a customer…</option>
                {customers.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
              <FieldError msg={fe.errors.linkId}/>
              {match && <small className="crm-muted">“{match.name}” already exists, so it is selected.</small>}
            </label>
          ) : (
            <div className="coa-form-grid crm-form" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
              <label className="coa-label full">Customer name <span className="req">*</span><input maxLength={120} className={fe.cls('name', 'coa-input')} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoFocus/><FieldError msg={fe.errors.name}/></label>
              <label className="coa-label">Contact person<input maxLength={120} className="coa-input" value={f.contact} onChange={e => setF({ ...f, contact: e.target.value })}/></label>
              <label className="coa-label">Group<select className="coa-input" value={f.group} onChange={e => setF({ ...f, group: e.target.value })}>{groups.map(g => <option key={g}>{g}</option>)}</select></label>
              <label className="coa-label">Phone<PhoneInput className={fe.cls('phone', 'coa-input')} value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })}/><FieldError msg={fe.errors.phone}/></label>
              <label className="coa-label">Email<input maxLength={120} className={fe.cls('email', 'coa-input')} type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })}/><FieldError msg={fe.errors.email}/></label>
              <label className="coa-label">GST number<input maxLength={15} className={fe.cls('gstNo', 'coa-input')} value={f.gstNo} onChange={e => setF({ ...f, gstNo: e.target.value.toUpperCase() })} placeholder="Optional"/><FieldError msg={fe.errors.gstNo}/></label>
              <label className="coa-label full">Address<textarea maxLength={2000} className="coa-input" rows={2} value={f.address} onChange={e => setF({ ...f, address: e.target.value })}/></label>
              <p className="crm-note full">A customer code is given automatically. You can bill this customer from Sales straight away.</p>
            </div>
          )}
        </div>
        <div className="coa-modal-footer">
          <button className="coa-btn-outline" onClick={onClose} disabled={saving}>Not now</button>
          <button className="coa-btn-primary" onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : mode === 'link' ? 'Link customer' : 'Create customer'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Lost → reason
// ═════════════════════════════════════════════════════════════════════════════
export function LostDialog({ deal, onClose, onConfirm }: { deal: Deal; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  const final = reason === 'Other' ? other.trim() : reason
  const fe = useFieldErrors({ reason, other })
  const confirm = () => {
    if (fe.validate({
      reason: !reason && 'Pick a reason.',
      other:  reason === 'Other' && !other.trim() && 'Describe the reason.',
    })) onConfirm(final)
  }
  return (
    <div className="coa-modal-overlay" onClick={onClose}>
      <div className="coa-modal" style={{ width: 'min(480px,95vw)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Mark deal as lost">
        <div className="coa-modal-header"><span>Mark “{deal.title}” as lost</span><button className="coa-modal-close" onClick={onClose}><X size={16}/></button></div>
        <div className="coa-modal-body">
          <p className="crm-note" style={{ marginBottom: '0.7rem' }}>Why was it lost? This helps the team see patterns later.</p>
          <div className="crm-reasons">
            {[...LOST_REASONS, 'Other'].map(r => (
              <button key={r} className={reason === r ? 'active' : ''} onClick={() => setReason(r)}>{r}</button>
            ))}
          </div>
          <FieldError msg={fe.errors.reason}/>
          {reason === 'Other' && <input className={fe.cls('other', 'coa-input')} style={{ marginTop: '0.6rem' }} value={other} onChange={e => setOther(e.target.value)} placeholder="Describe the reason" autoFocus maxLength={200}/>}
          <FieldError msg={fe.errors.other}/>
        </div>
        <div className="coa-modal-footer">
          <button className="coa-btn-outline" onClick={onClose}>Cancel</button>
          <button className="coa-btn-danger" onClick={confirm}>Mark as lost</button>
        </div>
      </div>
    </div>
  )
}

