/**
 * Business Control → Activity log (Admins): what everyone in the organisation did, and when they signed in.
 *   Actions   every change, recorded by the server (server/lib/audit.ts): who, what, which record, when, IP
 *   Sign-ins  sign-ins, sign-outs and failed sign-ins, with the device and IP
 * The period at a glance (cards), filters (period, user, area, action, search), entries grouped by day,
 * export of what is loaded to Excel / CSV.
 */
import { useEffect, useMemo, useState } from 'react'
import { Activity, ChevronDown, Download, Filter, LogIn, LogOut, Monitor, RefreshCw, Search, ShieldAlert, Smartphone, Trash2, Users, X } from 'lucide-react'
import { api } from '../../services/api'
import { saveTable } from '../../services/dataFileFormats'
import './ActivityLogPage.css'

type ActionRow = { id: number; createdAt: string; userName: string; userEmail: string; action: string; area: string; docId: number | null; docNo: string; notes: string; ip: string }
type SignRow = { id: number; createdAt: string; name: string; email: string; event: 'sign_in' | 'sign_out' | 'failed'; detail: string; ip: string; userAgent: string }
type Filters = { users: { name: string; email: string }[]; areas: string[]; actions: string[] }
type Stats = { actions: number; people: number; deletions: number; signIns: number; failed: number }
type Cursor = { at: string; id: number } | null
type Period = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom'

const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Today' }, { key: 'yesterday', label: 'Yesterday' }, { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' }, { key: 'month', label: 'This month' }, { key: 'custom', label: 'Custom dates' },
]
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** Period → [from, to) in the user's own days */
function rangeOf(p: Period, from: string, to: string): { from: string; to: string } {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  const plus = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
  switch (p) {
    case 'today': return { from: start.toISOString(), to: plus(start, 1).toISOString() }
    case 'yesterday': return { from: plus(start, -1).toISOString(), to: start.toISOString() }
    case '7d': return { from: plus(start, -6).toISOString(), to: plus(start, 1).toISOString() }
    case '30d': return { from: plus(start, -29).toISOString(), to: plus(start, 1).toISOString() }
    case 'month': return { from: new Date(start.getFullYear(), start.getMonth(), 1).toISOString(), to: plus(start, 1).toISOString() }
    default: return {
      from: from ? new Date(`${from}T00:00:00`).toISOString() : '',
      to: to ? plus(new Date(`${to}T00:00:00`), 1).toISOString() : '',
    }
  }
}
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
/** "Today", "Yesterday", or "Mon, 16 Dec 2026" */
function dayLabel(iso: string): string {
  const d = new Date(iso); const k = day(d)
  const today = new Date(); const y = new Date(); y.setDate(y.getDate() - 1)
  const long = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  return k === day(today) ? `Today · ${long}` : k === day(y) ? `Yesterday · ${long}` : long
}
/** Rows grouped by the user's local day, newest first */
function byDay<T extends { createdAt: string }>(rows: T[]): { key: string; label: string; rows: T[] }[] {
  const out: { key: string; label: string; rows: T[] }[] = []
  for (const r of rows) {
    const k = day(new Date(r.createdAt))
    const last = out[out.length - 1]
    if (last?.key === k) last.rows.push(r)
    else out.push({ key: k, label: dayLabel(r.createdAt), rows: [r] })
  }
  return out
}
const initials = (name: string, email: string) => (name || email).split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?'
const AVATAR = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#0891b2', '#16a34a', '#ca8a04', '#4f46e5']
const avatarColor = (s: string) => AVATAR[[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR.length]
/** "Chrome on Android" (+ whether it was the installed app, and a phone / computer icon) */
function device(ua: string): { text: string; mobile: boolean; app: boolean } {
  const os = /Android/i.test(ua) ? 'Android' : /iPhone/i.test(ua) ? 'iPhone' : /iPad/i.test(ua) ? 'iPad' : /Windows/i.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : ''
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : ''
  return { text: [br, os].filter(Boolean).join(' on ') || 'Unknown device', mobile: /Android|iPhone|iPad|Mobile/i.test(ua), app: /\[installed app\]/.test(ua) }
}
const tone = (a: string) => /delet/i.test(a) ? 'red' : /creat|import|restor/i.test(a) ? 'green' : /void|cancel|reject/i.test(a) ? 'amber' : /approv|payment|post|complete/i.test(a) ? 'violet' : 'blue'
const EVENT: Record<SignRow['event'], { label: string; cls: string }> = {
  sign_in: { label: 'Signed in', cls: 'green' }, sign_out: { label: 'Signed out', cls: 'slate' }, failed: { label: 'Failed sign-in', cls: 'red' },
}

function Who({ name, email }: { name: string; email: string }) {
  return (
    <div className="alog-who" title={email}>
      <span className="alog-avatar" style={{ background: avatarColor(email || name) }}>{initials(name, email)}</span>
      <span className="alog-who-text"><b>{name || email}</b>{name && <small>{email}</small>}</span>
    </div>
  )
}

export default function ActivityLogPage() {
  const [tab, setTab] = useState<'actions' | 'signins'>('actions')
  const [period, setPeriod] = useState<Period>('7d')
  const [from, setFrom] = useState(day(new Date(Date.now() - 6 * 864e5)))
  const [to, setTo] = useState(day(new Date()))
  const [user, setUser] = useState('')
  const [area, setArea] = useState('')
  const [action, setAction] = useState('')
  const [event, setEvent] = useState('')
  const [q, setQ] = useState('')
  const [qLive, setQLive] = useState('')
  const [filters, setFilters] = useState<Filters>({ users: [], areas: [], actions: [] })
  const [stats, setStats] = useState<Stats | null>(null)
  const [actions, setActions] = useState<ActionRow[]>([])
  const [signins, setSignins] = useState<SignRow[]>([])
  const [next, setNext] = useState<Cursor>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [showFilters, setShowFilters] = useState(false)   // phones: filters fold away
  const [exportOpen, setExportOpen] = useState(false)

  useEffect(() => { api.get<Filters>('/activity-logs/filters').then(setFilters).catch(() => {}) }, [reload])
  // Search waits for a pause in typing
  useEffect(() => { const t = window.setTimeout(() => setQ(qLive.trim()), 350); return () => window.clearTimeout(t) }, [qLive])

  const params = () => {
    const r = rangeOf(period, from, to)
    const p = new URLSearchParams()
    if (r.from) p.set('from', r.from)
    if (r.to) p.set('to', r.to)
    if (user) p.set('user', user)
    return p
  }
  useEffect(() => {
    api.get<Stats>(`/activity-logs/stats?${params()}`).then(setStats).catch(() => setStats(null))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, from, to, user, reload])

  const load = async (append: boolean) => {
    setLoading(true); setError('')
    try {
      const p = params(); p.set('limit', '100')
      if (tab === 'actions') { if (area) p.set('area', area); if (action) p.set('action', action); if (q) p.set('q', q) }
      else if (event) p.set('event', event)
      if (append && next) { p.set('beforeAt', next.at); p.set('beforeId', String(next.id)) }
      if (tab === 'actions') {
        const r = await api.get<{ rows: ActionRow[]; more: boolean; next: Cursor }>(`/activity-logs/feed?${p}`)
        setActions(prev => append ? [...prev, ...r.rows] : r.rows); setNext(r.more ? r.next : null)
      } else {
        const r = await api.get<{ rows: SignRow[]; more: boolean; next: Cursor }>(`/activity-logs/sign-ins?${p}`)
        setSignins(prev => append ? [...prev, ...r.rows] : r.rows); setNext(r.more ? r.next : null)
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the activity log.') }
    finally { setLoading(false) }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(false) }, [tab, period, from, to, user, area, action, event, q, reload])

  const rows = tab === 'actions' ? actions : signins
  const groups = useMemo(() => tab === 'actions' ? byDay(actions) : byDay(signins), [tab, actions, signins])
  const activeFilters = [user, tab === 'actions' ? area : '', tab === 'actions' ? action : '', tab === 'signins' ? event : '', tab === 'actions' ? q : ''].filter(Boolean).length
  const clear = () => { setUser(''); setArea(''); setAction(''); setEvent(''); setQLive(''); setQ('') }

  const exportAs = async (format: 'xlsx' | 'csv') => {
    setExportOpen(false)
    const stamp = day(new Date())
    const dt = (iso: string) => { const d = new Date(iso); return [d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })] }
    if (tab === 'actions') {
      await saveTable([['Date', 'Time', 'User', 'Email', 'Action', 'Area', 'Record', 'Details', 'IP'],
        ...actions.map(r => [...dt(r.createdAt), r.userName, r.userEmail, r.action, r.area, r.docNo || (r.docId ? `#${r.docId}` : ''), r.notes, r.ip])],
        `activity-log-${stamp}`, format, 'Activity')
    } else {
      await saveTable([['Date', 'Time', 'User', 'Email', 'Event', 'Details', 'Device', 'IP'],
        ...signins.map(r => { const d = device(r.userAgent); return [...dt(r.createdAt), r.name, r.email, EVENT[r.event].label, r.detail, d.text + (d.app ? ' (installed app)' : ''), r.ip] })],
        `sign-ins-${stamp}`, format, 'Sign-ins')
    }
  }

  return (
    <div className="module-card alog">
      {/* Tabs + tools */}
      <div className="alog-head">
        <div className="alog-tabs" role="tablist" aria-label="Activity">
          <button role="tab" aria-selected={tab === 'actions'} className={tab === 'actions' ? 'on' : ''} onClick={() => setTab('actions')}><Activity size={14}/> Actions</button>
          <button role="tab" aria-selected={tab === 'signins'} className={tab === 'signins' ? 'on' : ''} onClick={() => setTab('signins')}><LogIn size={14}/> Sign-ins</button>
        </div>
        <div className="alog-tools">
          <button className="coa-btn-outline alog-filters-btn" onClick={() => setShowFilters(s => !s)} aria-expanded={showFilters}>
            <Filter size={14}/> Filters{activeFilters > 0 && <em>{activeFilters}</em>}
          </button>
          <button className="coa-btn-outline alog-icon" onClick={() => setReload(x => x + 1)} title="Refresh" aria-label="Refresh"><RefreshCw size={14}/></button>
          <div className="alog-export">
            <button className="coa-btn-outline" disabled={!rows.length} onClick={() => setExportOpen(o => !o)} aria-expanded={exportOpen}>
              <Download size={14}/> Export <ChevronDown size={13}/>
            </button>
            {exportOpen && (<>
              <div className="alog-backdrop" onClick={() => setExportOpen(false)}/>
              <div className="alog-menu" role="menu">
                <button role="menuitem" onClick={() => void exportAs('xlsx')}>Excel (.xlsx)</button>
                <button role="menuitem" onClick={() => void exportAs('csv')}>CSV (.csv)</button>
              </div>
            </>)}
          </div>
        </div>
      </div>

      {/* The period at a glance */}
      <div className="alog-cards">
        <div className="alog-card"><span className="alog-card-icon blue"><Activity size={16}/></span><div><b>{stats?.actions ?? '–'}</b><small>Actions</small></div></div>
        <div className="alog-card"><span className="alog-card-icon violet"><Users size={16}/></span><div><b>{stats?.people ?? '–'}</b><small>People active</small></div></div>
        <div className="alog-card"><span className="alog-card-icon red"><Trash2 size={16}/></span><div><b>{stats?.deletions ?? '–'}</b><small>Deletions</small></div></div>
        <button type="button" className={`alog-card alog-card-btn${stats?.failed ? ' warn' : ''}`} onClick={() => { setTab('signins'); setEvent('failed') }} title="Show the failed sign-ins">
          <span className="alog-card-icon amber"><ShieldAlert size={16}/></span><div><b>{stats?.failed ?? '–'}</b><small>Failed sign-ins</small></div>
        </button>
      </div>

      {/* Filters (folded away on phones) */}
      <div className={`alog-filters${showFilters ? ' open' : ''}`}>
        <select className="coa-filter-select" value={period} onChange={e => setPeriod(e.target.value as Period)} aria-label="Period">
          {PERIODS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        {period === 'custom' && (
          <div className="coa-date-range">
            <input type="date" className="coa-date-range-input" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} aria-label="From"/>
            <span className="coa-date-range-sep">–</span>
            <input type="date" className="coa-date-range-input" value={to} min={from || undefined} max={day(new Date())} onChange={e => setTo(e.target.value)} aria-label="To"/>
          </div>
        )}
        <select className="coa-filter-select" value={user} onChange={e => setUser(e.target.value)} aria-label="User">
          <option value="">Everyone</option>
          {filters.users.map(u => <option key={u.email} value={u.email}>{u.name}</option>)}
        </select>
        {tab === 'actions' ? (<>
          <select className="coa-filter-select" value={area} onChange={e => setArea(e.target.value)} aria-label="Area">
            <option value="">All areas</option>
            {filters.areas.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <select className="coa-filter-select" value={action} onChange={e => setAction(e.target.value)} aria-label="Action">
            <option value="">All actions</option>
            {filters.actions.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <div className="coa-search-wrap alog-search">
            <Search size={14} className="coa-search-icon"/>
            <input className="coa-search" maxLength={100} placeholder="Search record, details, person…" value={qLive} onChange={e => setQLive(e.target.value)}/>
          </div>
        </>) : (
          <select className="coa-filter-select" value={event} onChange={e => setEvent(e.target.value)} aria-label="Event">
            <option value="">All events</option>
            <option value="sign_in">Signed in</option>
            <option value="sign_out">Signed out</option>
            <option value="failed">Failed sign-ins</option>
          </select>
        )}
        {activeFilters > 0 && <button className="alog-clear" onClick={clear}><X size={13}/> Clear filters</button>}
      </div>

      {/* Entries, by day */}
      {error ? <div className="rpt-error">{error}</div> : (
        <div className="alog-list" role="list">
          {!loading && !rows.length && (
            <div className="alog-empty">
              {tab === 'actions' ? <Activity size={28}/> : <LogIn size={28}/>}
              <b>{activeFilters ? 'Nothing matches these filters' : tab === 'actions' ? 'No activity in this period' : 'No sign-ins in this period'}</b>
              <span>{activeFilters ? 'Try clearing a filter or choosing a longer period.' : 'Try a longer period.'}</span>
            </div>
          )}
          {loading && !rows.length && <div className="alog-empty"><span>Loading…</span></div>}
          {groups.map(g => (
            <section key={g.key} className="alog-day">
              <h3 className="alog-day-head"><span>{g.label}</span><em>{g.rows.length}</em></h3>
              {tab === 'actions' ? (g.rows as ActionRow[]).map(r => (
                <div key={r.id} className="alog-row" role="listitem">
                  <time className="alog-time" dateTime={r.createdAt}>{time(r.createdAt)}</time>
                  <Who name={r.userName} email={r.userEmail}/>
                  <span className="alog-act"><span className={`alog-badge ${tone(r.action)}`}>{r.action}</span></span>
                  <div className="alog-main">
                    <div className="alog-what">
                      <span>{r.area}</span>
                      {(r.docNo || r.docId) && <code className="alog-doc">{r.docNo || `#${r.docId}`}</code>}
                    </div>
                    {r.notes && <div className="alog-notes">{r.notes}</div>}
                  </div>
                  <span className="alog-ip" title="IP address">{r.ip}</span>
                </div>
              )) : (g.rows as SignRow[]).map(r => {
                const d = device(r.userAgent)
                const ev = EVENT[r.event]
                return (
                  <div key={r.id} className={`alog-row${r.event === 'failed' ? ' failed' : ''}`} role="listitem">
                    <time className="alog-time" dateTime={r.createdAt}>{time(r.createdAt)}</time>
                    <Who name={r.name} email={r.email}/>
                    <span className="alog-act">
                      <span className={`alog-badge ${ev.cls}`}>{r.event === 'sign_out' ? <LogOut size={11}/> : r.event === 'failed' ? <ShieldAlert size={11}/> : <LogIn size={11}/>} {ev.label}</span>
                    </span>
                    <div className="alog-main">
                      <div className="alog-what alog-device">
                        {d.mobile ? <Smartphone size={13}/> : <Monitor size={13}/>}<span>{d.text}</span>
                        {d.app && <code className="alog-doc">installed app</code>}
                      </div>
                      {r.detail && <div className="alog-notes">{r.detail}</div>}
                    </div>
                    <span className="alog-ip" title="IP address">{r.ip}</span>
                  </div>
                )
              })}
            </section>
          ))}
        </div>
      )}
      {next && <div className="alog-more"><button className="coa-btn-outline" disabled={loading} onClick={() => void load(true)}>{loading ? 'Loading…' : 'Load older entries'}</button></div>}
    </div>
  )
}
