/**
 * CRM extension — Pipeline (deals by stage), Leads, Contacts, Activities.
 * Stored on the server (/api/crm). Laid out like every other module: tab nav (moves to the
 * sidebar in Workspace mode), headline cards, toolbar, sortable table with pagination, standard modals.
 * The pipeline board (drag & drop, deal drawer, won → customer) lives in PipelineBoard.tsx.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Plus, X, Search, Pencil, Trash2, ChevronLeft, ChevronRight, UserCheck, CheckCircle2, Circle, AlertCircle, Link2, } from 'lucide-react'
import type { CrmLeadStatus, CrmDealStage, CrmActivityType } from '../../types'
import type { CrmTab } from '../../contexts/ShellContext'
import { api } from '../../services/api'
import { NOTIFICATIONS_ARRIVED, FEED_EVERY_MS } from '../../services/notificationFeed'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone } from '../shared/fieldErrors'
import { localToday } from '../../services/dates'
import { useTableSort, applySortFilter, SortTh, usePageSize, RowsSelect } from '../shared/tableUtils'
import {
  type Lead, type Deal, type Contact, type Activity, type CustomerRef, type DealPriority, type LeadChannel,
  LEAD_STATUSES, DEAL_STAGES, ACTIVITY_TYPES, SOURCES, PRIORITIES, LEAD_COLORS, TYPE_COLORS, PRIORITY_COLORS,
  day, errText, tint, fixDeal,
} from './crmShared'
import { PipelineBoard, DealPage, WonDialog, LostDialog } from './PipelineBoard'
import { LeadCapturePanel, SourceMark } from './LeadCapture'
import { CrmReports } from './CrmReports'
import PhoneInput from '../shared/PhoneInput'
import AssigneeSelect from './AssigneeSelect'
import SearchSelect from '../shared/SearchSelect'
import { RecordInternalNotes } from '../shared/InternalNotes'

type Props = {
  canWrite: boolean
  tenantId: number
  activeTab?: CrmTab
  onTabChange?: (tab: CrmTab) => void
  /** Customers of the app — a won deal is added as (or linked to) one */
  customers?: CustomerRef[]
  onCustomerCreated?: (c: CustomerRef & Record<string, unknown>) => void
  userName?: string
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const ENDPOINT: Record<CrmTab, string> = { pipeline: 'deals', leads: 'leads', contacts: 'contacts', activities: 'activities', capture: 'channels', reports: '' }

type LeadForm = Omit<Lead, 'id' | 'createdAt'> & { id?: number }
type DealForm = Omit<Deal, 'id' | 'createdAt' | 'closedAt' | 'expectedCloseDate' | 'customerId'> & { id?: number; expectedCloseDate: string }
type ContactForm = Omit<Contact, 'id' | 'createdAt'> & { id?: number }
type ActivityForm = Omit<Activity, 'id' | 'dueDate' | 'createdAt'> & { id?: number; dueDate: string }
const blankLead = (): LeadForm => ({ name: '', company: '', email: '', phone: '', source: 'Website', status: 'New', assignedTo: '', notes: '', campaign: '', message: '' })
const blankDeal = (): DealForm => ({ title: '', contactName: '', company: '', value: 0, stage: 'Prospecting', probability: 25, expectedCloseDate: '', assignedTo: '', priority: 'Medium', description: '', lostReason: '' })
const blankContact = (): ContactForm => ({ name: '', company: '', position: '', email: '', phone: '', source: 'Website', tags: [] })
const blankActivity = (): ActivityForm => ({ type: 'Call', subject: '', description: '', relatedTo: '', dueDate: localToday(), done: false, createdBy: '', dealId: null })

function pageNums(cur: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const left = Math.max(2, cur - 1), right = Math.min(total - 1, cur + 1)
  const pages: (number | '…')[] = [1]
  if (left > 2) pages.push('…')
  for (let i = left; i <= right; i++) pages.push(i)
  if (right < total - 1) pages.push('…')
  pages.push(total)
  return pages
}

/** Server fingerprint of the lead list ('' when it can't be read — the next check tries again) */
const readLeadStamp = () => api.get<{ stamp: string }>('/crm/leads/stamp').then(r => r.stamp, () => '')

export default function CrmPage({ canWrite, activeTab, onTabChange, customers = [], onCustomerCreated, userName = '', onSuccess, onError }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [localTab, setLocalTab] = useState<CrmTab>('pipeline')
  const tab = activeTab ?? localTab
  const setTab = (t: CrmTab) => {
    if (onTabChange) onTabChange(t); else setLocalTab(t)
    setSearch(''); setFilter('All'); setPage(1); setOpenDealId(null)
  }

  const [leads, setLeads] = useState<Lead[]>([])
  const [deals, setDeals] = useState<Deal[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [channels, setChannels] = useState<LeadChannel[]>([])
  const [srcFilter, setSrcFilter] = useState('All')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [page, setPage] = useState(1)

  const [leadForm, setLeadForm] = useState<LeadForm | null>(null)
  const [dealForm, setDealForm] = useState<DealForm | null>(null)
  const [contactForm, setContactForm] = useState<ContactForm | null>(null)
  // Contact added from the deal form ("+ Add contact"): picked on the deal once saved
  const [contactForDeal, setContactForDeal] = useState(false)
  const closeContactForm = () => { setContactForm(null); setContactForDeal(false) }
  const [actForm, setActForm] = useState<ActivityForm | null>(null)
  const leadFe = useFieldErrors(leadForm), dealFe = useFieldErrors(dealForm)
  const contactFe = useFieldErrors(contactForm), actFe = useFieldErrors(actForm)
  const [convert, setConvert] = useState<{ lead: Lead; createDeal: boolean; dealTitle: string; value: number } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<{ tab: CrmTab; id: number; name: string } | null>(null)
  const [openDealId, setOpenDealId] = useState<number | null>(null)
  const [wonAsk, setWonAsk] = useState<Deal | null>(null)
  const [lostAsk, setLostAsk] = useState<Deal | null>(null)
  const openDeal = deals.find(d => d.id === openDealId) ?? null

  // Fingerprint of the lead list on the server (null until the first load) — see the live check below
  const leadStamp = useRef<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setLoadError('')
    try {
      // Read before the lists: a lead arriving in between changes it, so the next live check brings it in
      const stamp = await readLeadStamp()
      const [l, d, c, a, ch] = await Promise.all([
        api.get<Lead[]>('/crm/leads'), api.get<Deal[]>('/crm/deals'), api.get<Contact[]>('/crm/contacts'), api.get<Activity[]>('/crm/activities'),
        api.get<LeadChannel[]>('/crm/channels'),
      ])
      setChannels(ch)
      setLeads(l); setDeals(d.map(fixDeal)); setContacts(c.map(x => ({ ...x, tags: x.tags ?? [] }))); setActivities(a)
      leadStamp.current = stamp
    } catch (e) { setLoadError(errText(e)) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const reloadLeads = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([api.get<Lead[]>('/crm/leads'), api.get<Activity[]>('/crm/activities')])
      setLeads(l); setActivities(a)
    } catch (e) { onError(errText(e)) }
  }, [onError])

  // Leads from the website, ads or the chatbot — or added by a colleague — appear without reloading the page:
  // the server's fingerprint is checked every 15 s while the page is visible, and at once when a notification
  // arrives; when it has changed, the leads, their call tasks and the channel counts are read again
  const [liveTick, setLiveTick] = useState(0)
  useEffect(() => {
    let busy = false
    const check = async () => {
      if (busy || leadStamp.current === null || document.visibilityState !== 'visible') return
      busy = true
      try {
        const stamp = await readLeadStamp()
        if (!stamp || stamp === leadStamp.current) return
        const [l, a, ch] = await Promise.all([api.get<Lead[]>('/crm/leads'), api.get<Activity[]>('/crm/activities'), api.get<LeadChannel[]>('/crm/channels')])
        setLeads(l); setActivities(a); setChannels(ch); setLiveTick(n => n + 1)
        leadStamp.current = stamp
      } catch { /* offline for a moment — the next check catches up */ }
      finally { busy = false }
    }
    const timer = window.setInterval(() => void check(), FEED_EVERY_MS)
    const onEvent = () => void check()
    window.addEventListener(NOTIFICATIONS_ARRIVED, onEvent)
    document.addEventListener('visibilitychange', onEvent)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener(NOTIFICATIONS_ARRIVED, onEvent)
      document.removeEventListener('visibilitychange', onEvent)
    }
  }, [])
  // A different section (tab nav or sidebar) starts with a clean search / filter
  useEffect(() => { setPage(1); setSearch(''); setFilter('All'); setSrcFilter('All'); if (tab !== 'pipeline') setOpenDealId(null) }, [tab])

  const today = localToday()

  // ── Saving ─────────────────────────────────────────────────────────────────
  async function save<T extends { id?: number }>(entity: string, form: T, label: string, apply: (row: never, isEdit: boolean) => void, close: () => void) {
    setSaving(true)
    try {
      const { id, ...body } = form
      const row = id ? await api.put(`/crm/${entity}/${id}`, body) : await api.post(`/crm/${entity}`, body)
      apply(row as never, !!id)
      onSuccess(`${label} ${id ? 'updated' : 'added'}.`)
      close()
    } catch (e) { onError(errText(e)) }
    finally { setSaving(false) }
  }
  const contactOptions = (current: string) => {
    const seen = new Set<string>()
    const opts = contacts.filter(c => c.name && !seen.has(c.name) && seen.add(c.name))
      .map(c => ({ value: c.name, label: c.name, hint: [c.company, c.position].filter(Boolean).join(' · ') }))
    if (current && !seen.has(current)) opts.unshift({ value: current, label: current, hint: 'not in contacts' })
    return opts
  }
  const upsert = <R extends { id: number }>(set: (fn: (p: R[]) => R[]) => void, fix: (r: R) => R = r => r) =>
    (row: R, isEdit: boolean) => set(p => (isEdit ? p.map(x => (x.id === row.id ? fix(row) : x)) : [fix(row), ...p]))

  /** Move a deal (board drop, drawer stage path). Lost asks for a reason; won offers to add the customer. */
  function requestMove(d: Deal, stage: CrmDealStage) {
    if (!canWrite || d.stage === stage) return
    if (stage === 'Closed Lost') { setLostAsk(d); return }
    void moveDeal(d, stage)
  }
  async function moveDeal(d: Deal, stage: CrmDealStage, lostReason?: string) {
    const prev = deals
    setDeals(p => p.map(x => (x.id === d.id ? { ...x, stage } : x)))   // move at once; undo on failure
    try {
      const r = fixDeal(await api.patch<Deal>(`/crm/deals/${d.id}/stage`, { stage, lostReason }))
      setDeals(p => p.map(x => (x.id === d.id ? r : x)))
      onSuccess(`“${d.title}” moved to ${stage}.`)
      if (stage === 'Closed Won' && !r.customerId) setWonAsk(r)
    } catch (e) { setDeals(prev); onError(errText(e)) }
  }
  function onActivity(a: Activity, isNew: boolean) {
    setActivities(p => (isNew ? [a, ...p] : p.map(x => (x.id === a.id ? a : x))))
  }
  async function toggleDone(a: Activity) {
    try { const r = await api.patch<Activity>(`/crm/activities/${a.id}/done`, { done: !a.done }); setActivities(p => p.map(x => (x.id === a.id ? r : x))) }
    catch (e) { onError(errText(e)) }
  }
  async function doConvert() {
    if (!convert) return
    setSaving(true)
    try {
      const r = await api.post<{ lead: Lead; contact: Contact; deal: Deal | null }>(`/crm/leads/${convert.lead.id}/convert`, { createDeal: convert.createDeal, dealTitle: convert.dealTitle, value: convert.value })
      setLeads(p => p.map(l => (l.id === r.lead.id ? r.lead : l)))
      setContacts(p => [{ ...r.contact, tags: r.contact.tags ?? [] }, ...p])
      if (r.deal) setDeals(p => [fixDeal(r.deal!), ...p])
      onSuccess(`${convert.lead.name} converted to a contact${r.deal ? ' and a deal' : ''}.`)
      setConvert(null)
    } catch (e) { onError(errText(e)) }
    finally { setSaving(false) }
  }
  async function doDelete() {
    if (!confirmDelete) return
    const { tab: t, id } = confirmDelete
    try {
      await api.delete(`/crm/${ENDPOINT[t]}/${id}`)
      if (t === 'pipeline') { setDeals(p => p.filter(x => x.id !== id)); setActivities(p => p.filter(a => a.dealId !== id)); setOpenDealId(null) }
      if (t === 'leads') setLeads(p => p.filter(x => x.id !== id))
      if (t === 'contacts') setContacts(p => p.filter(x => x.id !== id))
      if (t === 'activities') setActivities(p => p.filter(x => x.id !== id))
      onSuccess(`${confirmDelete.name} deleted.`)
      setConfirmDelete(null)
    } catch (e) { onError(errText(e)) }
  }

  // ── Filtering / sorting / paging ───────────────────────────────────────────
  const q = search.trim().toLowerCase()
  const has = (...v: (string | null | undefined)[]) => !q || v.some(x => (x ?? '').toLowerCase().includes(q))
  const { sort: leadSort, onSort: onLeadSort } = useTableSort<'name' | 'company' | 'status' | 'source' | 'createdAt'>('createdAt', 'desc')
  const { sort: contactSort, onSort: onContactSort } = useTableSort<'name' | 'company' | 'position' | 'createdAt'>('name', 'asc')
  const { sort: actSort, onSort: onActSort } = useTableSort<'subject' | 'type' | 'dueDate' | 'relatedTo'>('dueDate', 'asc')

  const leadRows = useMemo(() => applySortFilter(leads.filter(l => (filter === 'All' || l.status === filter) && (srcFilter === 'All' || l.source === srcFilter) && has(l.name, l.company, l.email, l.phone, l.assignedTo, l.campaign, l.source)), leadSort), [leads, filter, srcFilter, q, leadSort]) // eslint-disable-line react-hooks/exhaustive-deps
  const contactRows = useMemo(() => applySortFilter(contacts.filter(c => has(c.name, c.company, c.email, c.phone, c.position, c.tags.join(' '))), contactSort), [contacts, q, contactSort]) // eslint-disable-line react-hooks/exhaustive-deps
  const actRows = useMemo(() => applySortFilter(activities.filter(a =>
    (filter === 'All' || (filter === 'Pending' && !a.done) || (filter === 'Overdue' && !a.done && !!a.dueDate && a.dueDate.slice(0, 10) < today) || (filter === 'Done' && a.done) || filter === a.type)
    && has(a.subject, a.relatedTo, a.description, a.createdBy)), actSort), [activities, filter, q, actSort, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const dealTitle = useMemo(() => new Map(deals.map(d => [d.id, d.title])), [deals])
  const dealRows = deals.filter(d => (filter === 'All' || d.priority === filter) && has(d.title, d.company, d.contactName, d.assignedTo))

  const rows = tab === 'leads' ? leadRows : tab === 'contacts' ? contactRows : tab === 'activities' ? actRows : []
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const cur = Math.min(page, totalPages)
  const paged = <T,>(list: T[]) => list.slice((cur - 1) * pageSize, cur * pageSize)

  const openAdd = () => {
    if (tab === 'pipeline') setDealForm(blankDeal())
    if (tab === 'leads') setLeadForm(blankLead())
    if (tab === 'contacts') setContactForm(blankContact())
    if (tab === 'activities') setActForm(blankActivity())
  }
  const addLabel = tab === 'pipeline' ? 'Add Deal' : tab === 'leads' ? 'Add Lead' : tab === 'contacts' ? 'Add Contact' : 'Add Activity'
  const filterOptions = tab === 'pipeline' ? [['All', 'All Priorities'], ...PRIORITIES.map(p => [p, `${p} priority`])]
    : tab === 'leads' ? [['All', 'All Status'], ...LEAD_STATUSES.map(s => [s, s])]
    : tab === 'activities' ? [['All', 'All Activities'], ['Pending', 'Pending'], ['Overdue', 'Overdue'], ['Done', 'Done'], ...ACTIVITY_TYPES.map(t => [t, t])]
    : null

  return (
    <div className="module-card crm">

      {loadError ? (
        <div className="crm-error"><AlertCircle size={16}/> {loadError}<button className="coa-btn-outline" onClick={() => void load()}>Try again</button></div>
      ) : (<>
      {/* Toolbar (Lead Capture has its own actions) */}
      {tab !== 'capture' && tab !== 'reports' && !(tab === 'pipeline' && openDeal) && <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 200px', minWidth: 160 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}
            placeholder={tab === 'pipeline' ? 'Search deal, company, contact…' : tab === 'activities' ? 'Search subject, related to, owner…' : 'Search name, company, email, phone…'}/>
        </div>
        {filterOptions && (
          <select className="coa-filter-select" value={filter} onChange={e => { setFilter(e.target.value); setPage(1) }} aria-label="Filter">
            {filterOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
        {tab === 'leads' && (
          <select className="coa-filter-select" value={srcFilter} onChange={e => { setSrcFilter(e.target.value); setPage(1) }} aria-label="Source">
            <option value="All">All Sources</option>
            {[...new Set([...SOURCES, ...leads.map(l => l.source)])].filter(src => leads.some(l => l.source === src)).map(src => <option key={src} value={src}>{src}</option>)}
          </select>
        )}
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> {addLabel}</button>}
      </div>}

      {loading ? <div className="coa-empty-row" style={{ padding: '2.5rem', textAlign: 'center' }}>Loading…</div> : (<>
      {tab === 'reports' && <CrmReports leads={leads} deals={deals} activities={activities} channels={channels}/>}
      {tab === 'capture' && (
        <LeadCapturePanel canWrite={canWrite} channels={channels} setChannels={setChannels} leads={leads} liveTick={liveTick}
          onLeadsChanged={() => void reloadLeads()} onSuccess={onSuccess} onError={onError}/>
      )}
      {/* ── Pipeline board ── */}
      {tab === 'pipeline' && openDeal && (
        <DealPage deal={openDeal} canWrite={canWrite} contacts={contacts} customers={customers} userName={userName}
          onClose={() => setOpenDealId(null)} onMove={requestMove} onActivity={onActivity} onError={onError}
          onActivityRemoved={id => setActivities(p => p.filter(a => a.id !== id))}
          onEdit={d => setDealForm({ ...d, expectedCloseDate: d.expectedCloseDate?.slice(0, 10) ?? '' })}
          onDelete={d => setConfirmDelete({ tab: 'pipeline', id: d.id, name: d.title })}
          onAddCustomer={setWonAsk}/>
      )}
      {tab === 'pipeline' && !openDeal && (
        <PipelineBoard deals={dealRows} stages={DEAL_STAGES} canWrite={canWrite}
          activities={activities} customers={customers} onOpen={d => setOpenDealId(d.id)} onDrop={requestMove} onAddCustomer={setWonAsk}/>
      )}

      {/* ── Leads ── */}
      {tab === 'leads' && (
        <div className="coa-table-wrap">
          <table className="coa-table crm-fixed">
            <thead><tr>
              <SortTh col="name" label="Name · Company" sort={leadSort} onSort={onLeadSort} style={{ width: '15%' }}/>
              <th style={{ width: '15%' }}>Email</th><th style={{ width: '13%' }}>Phone</th>
              <SortTh col="source" label="Source · Campaign" sort={leadSort} onSort={onLeadSort} style={{ width: '15%' }}/>
              <SortTh col="status" label="Status" sort={leadSort} onSort={onLeadSort} style={{ width: '11%' }} align="center"/>
              <th style={{ width: '9%' }}>Assigned</th>
              <SortTh col="createdAt" label="Added" sort={leadSort} onSort={onLeadSort} style={{ width: '10%' }}/>
              {canWrite && <th style={{ width: '12%', textAlign: 'center' }}>Actions</th>}
            </tr></thead>
            <tbody>
              {leadRows.length === 0 && <tr><td colSpan={canWrite ? 8 : 7} className="coa-empty-row">{leads.length ? 'No leads match your search.' : 'No leads yet. Click "Add Lead" to create one.'}</td></tr>}
              {paged(leadRows).map(l => (
                <tr key={l.id}>
                  <td><div className="crm-cell-2"><span className="crm-strong">{l.name}{(l.submissions ?? 1) > 1 && <span className="badge crm-repeat" style={tint('#d97706')} title={`Enquired ${l.submissions} times`}>×{l.submissions}</span>}</span>{(l.company || !l.message) && <span className="crm-sub">{l.company || '—'}</span>}{l.message && <span className="crm-sub crm-lead-msg" title={l.message}>“{l.message}”</span>}</div></td>
                  <td className="crm-muted">{l.email ? <a href={`mailto:${l.email}`} className="crm-link">{l.email}</a> : '—'}</td>
                  <td className="crm-muted">{l.phone || '—'}</td>
                  <td><div className="crm-src-cell" title={[l.source, l.campaign, l.adName].filter(Boolean).join(' · ')}>
                    <SourceMark source={l.source} size={18}/>
                    <div className="crm-cell-2"><span className="crm-strong">{l.source}</span>{l.campaign && <span className="crm-sub">{l.campaign}</span>}</div>
                  </div></td>
                  <td style={{ textAlign: 'center' }}><span className="badge" style={tint(LEAD_COLORS[l.status])}>{l.status}</span></td>
                  <td className="crm-muted">{l.assignedTo || '—'}</td>
                  <td className="crm-muted">{day(l.createdAt)}</td>
                  {canWrite && (
                    <td><div className="coa-actions crm-actions">
                      {l.status !== 'Converted' && <button className="coa-btn-edit" style={{ color: '#7c3aed' }} title="Convert to contact / deal" onClick={() => setConvert({ lead: l, createDeal: true, dealTitle: `${l.company || l.name} – opportunity`, value: 0 })}><UserCheck size={13}/></button>}
                      <button className="coa-btn-edit" title="Edit" onClick={() => setLeadForm({ ...l })}><Pencil size={13}/></button>
                      <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setConfirmDelete({ tab: 'leads', id: l.id, name: l.name })}><Trash2 size={13}/></button>
                    </div></td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Contacts ── */}
      {tab === 'contacts' && (
        <div className="coa-table-wrap">
          <table className="coa-table">
            <thead><tr>
              <SortTh col="name" label="Name · Company" sort={contactSort} onSort={onContactSort} style={{ width: '24%' }}/>
              <SortTh col="position" label="Position" sort={contactSort} onSort={onContactSort} style={{ width: '14%' }}/>
              <th style={{ width: '19%' }}>Email</th><th style={{ width: '12%' }}>Phone</th><th style={{ width: '9%' }}>Source</th><th style={{ width: '13%' }}>Tags</th>
              {canWrite && <th style={{ width: '9%', textAlign: 'center' }}>Actions</th>}
            </tr></thead>
            <tbody>
              {contactRows.length === 0 && <tr><td colSpan={canWrite ? 7 : 6} className="coa-empty-row">{contacts.length ? 'No contacts match your search.' : 'No contacts yet. Add one, or convert a lead.'}</td></tr>}
              {paged(contactRows).map(c => (
                <tr key={c.id}>
                  <td><div className="crm-cell-2"><span className="crm-strong">{c.name}</span><span className="crm-sub">{c.company || '—'}</span></div></td>
                  <td className="crm-muted">{c.position || '—'}</td>
                  <td className="crm-muted">{c.email ? <a href={`mailto:${c.email}`} className="crm-link">{c.email}</a> : '—'}</td>
                  <td className="crm-muted">{c.phone || '—'}</td>
                  <td className="crm-muted">{c.source}</td>
                  <td>{c.tags.length ? c.tags.map(t => <span key={t} className="badge badge-info crm-tag">{t}</span>) : <span className="crm-muted">—</span>}</td>
                  {canWrite && (
                    <td><div className="coa-actions crm-actions">
                      <button className="coa-btn-edit" title="Edit" onClick={() => setContactForm({ ...c })}><Pencil size={13}/></button>
                      <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setConfirmDelete({ tab: 'contacts', id: c.id, name: c.name })}><Trash2 size={13}/></button>
                    </div></td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Activities ── */}
      {tab === 'activities' && (
        <div className="coa-table-wrap">
          <table className="coa-table">
            <thead><tr>
              <th style={{ width: '5%', textAlign: 'center' }}>Done</th>
              <SortTh col="subject" label="Subject" sort={actSort} onSort={onActSort} style={{ width: '33%' }}/>
              <SortTh col="type" label="Type" sort={actSort} onSort={onActSort} style={{ width: '10%' }} align="center"/>
              <SortTh col="relatedTo" label="Related to" sort={actSort} onSort={onActSort} style={{ width: '16%' }}/>
              <SortTh col="dueDate" label="Due" sort={actSort} onSort={onActSort} style={{ width: '13%' }}/>
              <th style={{ width: '13%' }}>Owner</th>
              {canWrite && <th style={{ width: '10%', textAlign: 'center' }}>Actions</th>}
            </tr></thead>
            <tbody>
              {actRows.length === 0 && <tr><td colSpan={canWrite ? 7 : 6} className="coa-empty-row">{activities.length ? 'No activities match your filter.' : 'No activities yet. Log a call, meeting or follow-up.'}</td></tr>}
              {paged(actRows).map(a => {
                const overdue = !a.done && !!a.dueDate && a.dueDate.slice(0, 10) < today
                return (
                  <tr key={a.id} className={a.done ? 'crm-row-done' : ''}>
                    <td style={{ textAlign: 'center' }}>
                      <button className="coa-btn-edit crm-check" disabled={!canWrite} title={a.done ? 'Mark as not done' : 'Mark as done'} onClick={() => void toggleDone(a)}>
                        {a.done ? <CheckCircle2 size={16} color="#16a34a"/> : <Circle size={16} color="#94a3b8"/>}
                      </button>
                    </td>
                    <td><div className="crm-cell-2"><span className="crm-strong">{a.subject}</span>{a.description && <span className="crm-sub">{a.description}</span>}
                      {a.dealId && dealTitle.get(a.dealId) && <button className="crm-deal-link" onClick={() => { setTab('pipeline'); setOpenDealId(a.dealId) }}><Link2 size={11}/> {dealTitle.get(a.dealId)}</button>}</div></td>
                    <td style={{ textAlign: 'center' }}><span className="badge" style={tint(TYPE_COLORS[a.type])}>{a.type}</span></td>
                    <td className="crm-muted">{a.relatedTo || '—'}</td>
                    <td className={overdue ? 'crm-overdue' : 'crm-muted'}><div className="crm-cell-2">{day(a.dueDate)}{overdue && <span className="badge crm-overdue-badge" style={tint('#dc2626')}>Overdue</span>}</div></td>
                    <td className="crm-muted">{a.createdBy || '—'}</td>
                    {canWrite && (
                      <td><div className="coa-actions crm-actions">
                        <button className="coa-btn-edit" title="Edit" onClick={() => { const { createdAt: _c, ...rest } = a; void _c; setActForm({ ...rest, dueDate: a.dueDate?.slice(0, 10) ?? '' }) }}><Pencil size={13}/></button>
                        <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setConfirmDelete({ tab: 'activities', id: a.id, name: a.subject })}><Trash2 size={13}/></button>
                      </div></td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination (tables) */}
      {(tab === 'leads' || tab === 'contacts' || tab === 'activities') && (
        <div className="coa-pagination">
          <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
          <span className="coa-pagination-info">Page {cur} of {totalPages} · {rows.length} {tab === 'leads' ? 'lead' : tab === 'contacts' ? 'contact' : 'activit'}{tab === 'activities' ? (rows.length === 1 ? 'y' : 'ies') : rows.length === 1 ? '' : 's'}</span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={cur === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setPage(Math.max(1, cur - 1))} disabled={cur === 1}><ChevronLeft size={14}/></button>
            {pageNums(cur, totalPages).map((n, i) => n === '…'
              ? <span key={'e' + i} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={'coa-pg-btn' + (n === cur ? ' active' : '')} onClick={() => setPage(n as number)}>{n}</button>)}
            <button className="coa-pg-btn" onClick={() => setPage(Math.min(totalPages, cur + 1))} disabled={cur === totalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={cur === totalPages} title="Last">»</button>
          </div>
        </div>
      )}
      </>)}
      </>)}

      {/* ── Forms ── */}
      {leadForm && (
        <FormModal title={leadForm.id ? 'Edit Lead' : 'Add Lead'} saving={saving} onClose={() => setLeadForm(null)}
          onSave={() => leadFe.validate({
            name: !leadForm.name.trim() && 'Name is required.', company: !leadForm.company.trim() && 'Company is required.',
            email: !!leadForm.email.trim() && !EMAIL_RE.test(leadForm.email.trim()) && 'Enter a valid email address.', phone: !!leadForm.phone.trim() && !isPhone(leadForm.phone.trim()) && 'Enter a 10-digit phone number.',
          }) && void save('leads', { id: leadForm.id, name: leadForm.name, company: leadForm.company, email: leadForm.email, phone: leadForm.phone, source: leadForm.source, status: leadForm.status, assignedTo: leadForm.assignedTo, notes: leadForm.notes, campaign: leadForm.campaign ?? '', message: leadForm.message ?? '' }, 'Lead', upsert(setLeads), () => setLeadForm(null))}>
          <label className="coa-label">Name <span className="req">*</span><input maxLength={120} className={leadFe.cls('name', 'coa-input')} value={leadForm.name} onChange={e => setLeadForm({ ...leadForm, name: e.target.value })} placeholder="Contact person" autoFocus/><FieldError msg={leadFe.errors.name}/></label>
          <label className="coa-label">Company <span className="req">*</span><input maxLength={160} className={leadFe.cls('company', 'coa-input')} value={leadForm.company} onChange={e => setLeadForm({ ...leadForm, company: e.target.value })} placeholder="Company name"/><FieldError msg={leadFe.errors.company}/></label>
          <label className="coa-label">Email<input maxLength={200} className={leadFe.cls('email', 'coa-input')} type="email" value={leadForm.email} onChange={e => setLeadForm({ ...leadForm, email: e.target.value })} placeholder="name@company.com"/><FieldError msg={leadFe.errors.email}/></label>
          <label className="coa-label">Phone<PhoneInput className={leadFe.cls('phone', 'coa-input')} value={leadForm.phone} onChange={e => setLeadForm({ ...leadForm, phone: e.target.value })}/><FieldError msg={leadFe.errors.phone}/></label>
          <label className="coa-label">Source<select className="coa-input" value={leadForm.source} onChange={e => setLeadForm({ ...leadForm, source: e.target.value })}>{SOURCES.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className="coa-label">Status<select className="coa-input" value={leadForm.status} onChange={e => setLeadForm({ ...leadForm, status: e.target.value as CrmLeadStatus })}>{LEAD_STATUSES.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className="coa-label">Campaign<input maxLength={160} className="coa-input" value={leadForm.campaign ?? ''} onChange={e => setLeadForm({ ...leadForm, campaign: e.target.value })} placeholder="e.g. Diwali sale – Instagram"/></label>
          <div className="coa-label">Assigned To<AssigneeSelect scope="leads" value={leadForm.assignedTo} onChange={v => setLeadForm({ ...leadForm, assignedTo: v })} placeholder="Search sales person…"/></div>
          <label className="coa-label full">Their message<textarea maxLength={2000} className="coa-input" rows={2} value={leadForm.message ?? ''} onChange={e => setLeadForm({ ...leadForm, message: e.target.value })} placeholder="What they asked for"/></label>
          <label className="coa-label full">Notes<textarea maxLength={2000} className="coa-input" rows={2} value={leadForm.notes} onChange={e => setLeadForm({ ...leadForm, notes: e.target.value })}/></label>
          <RecordInternalNotes path="crm/leads" id={leadForm.id} party="lead" readOnly={!canWrite}/>
        </FormModal>
      )}
      {dealForm && (
        <FormModal title={dealForm.id ? 'Edit Deal' : 'Add Deal'} saving={saving} onClose={() => setDealForm(null)}
          onSave={() => dealFe.validate({ title: !dealForm.title.trim() && 'Title is required.' }) && void save('deals', { ...dealForm, expectedCloseDate: dealForm.expectedCloseDate || null, lostReason: dealForm.stage === 'Closed Lost' ? dealForm.lostReason : '' }, 'Deal', upsert(setDeals, fixDeal), () => setDealForm(null))}>
          <label className="coa-label full">Title <span className="req">*</span><input maxLength={200} className={dealFe.cls('title', 'coa-input')} value={dealForm.title} onChange={e => setDealForm({ ...dealForm, title: e.target.value })} placeholder="e.g. Office furniture for new branch" autoFocus/><FieldError msg={dealFe.errors.title}/></label>
          <div className="coa-label">Contact<SearchSelect value={dealForm.contactName} options={contactOptions(dealForm.contactName)} placeholder="Search contact…" ariaLabel="Contact"
            onChange={v => {
              const c = contacts.find(x => x.name === String(v))
              setDealForm({ ...dealForm, contactName: String(v), company: c && !dealForm.company ? c.company : dealForm.company })
            }}
            onCreate={canWrite ? t => { setContactForDeal(true); setContactForm({ ...blankContact(), name: t.trim(), company: dealForm.company }) } : undefined}
            createLabel={t => `Add contact “${t.trim()}”`}/></div>
          <label className="coa-label">Company<input maxLength={160} className="coa-input" value={dealForm.company} onChange={e => setDealForm({ ...dealForm, company: e.target.value })}/></label>
          <label className="coa-label">Value (₹)<input className="coa-input" type="number" min={0} value={dealForm.value} onChange={e => setDealForm({ ...dealForm, value: Math.max(0, parseFloat(e.target.value) || 0) })}/></label>
          <label className="coa-label">Stage<select className="coa-input" value={dealForm.stage} onChange={e => setDealForm({ ...dealForm, stage: e.target.value as CrmDealStage })}>{DEAL_STAGES.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className="coa-label">Probability (%)<input className="coa-input" type="number" min={0} max={100} value={dealForm.probability} onChange={e => setDealForm({ ...dealForm, probability: Math.max(0, Math.min(100, parseInt(e.target.value) || 0)) })}/></label>
          <label className="coa-label">Expected Close<input className="coa-input" type="date" value={dealForm.expectedCloseDate} onChange={e => setDealForm({ ...dealForm, expectedCloseDate: e.target.value })}/></label>
          <div className="coa-label">Assigned To<AssigneeSelect scope="deals" value={dealForm.assignedTo} onChange={v => setDealForm({ ...dealForm, assignedTo: v })} placeholder="Search sales person…"/></div>
          <div className="coa-label">Priority
            <div className="crm-prio-pick">
              {PRIORITIES.map(p => (
                <button type="button" key={p} className={dealForm.priority === p ? 'active' : ''} style={{ '--prio': PRIORITY_COLORS[p] } as React.CSSProperties}
                  onClick={() => setDealForm({ ...dealForm, priority: p as DealPriority })}><i/>{p}</button>
              ))}
            </div>
          </div>
          <label className="coa-label full">Description<textarea maxLength={2000} className="coa-input" rows={3} value={dealForm.description} onChange={e => setDealForm({ ...dealForm, description: e.target.value })} placeholder="Requirement, scope, decision makers…"/></label>
          {dealForm.stage === 'Closed Lost' && <label className="coa-label full">Lost reason<input maxLength={200} className="coa-input" value={dealForm.lostReason} onChange={e => setDealForm({ ...dealForm, lostReason: e.target.value })}/></label>}
          <RecordInternalNotes path="crm/deals" id={dealForm.id} party="customer" readOnly={!canWrite}/>
        </FormModal>
      )}
      {contactForm && (
        <FormModal title={contactForm.id ? 'Edit Contact' : 'Add Contact'} saving={saving} onClose={closeContactForm}
          onSave={() => contactFe.validate({
            name: !contactForm.name.trim() && 'Name is required.',
            email: !!contactForm.email.trim() && !EMAIL_RE.test(contactForm.email.trim()) && 'Enter a valid email address.', phone: !!contactForm.phone.trim() && !isPhone(contactForm.phone.trim()) && 'Enter a 10-digit phone number.',
          }) && void save('contacts', contactForm, 'Contact', (row: Contact, isEdit: boolean) => {
            upsert(setContacts, (c: Contact) => ({ ...c, tags: c.tags ?? [] }))(row, isEdit)
            if (contactForDeal) setDealForm(d => d && { ...d, contactName: row.name, company: d.company || row.company })
          }, closeContactForm)}>
          <label className="coa-label">Name <span className="req">*</span><input maxLength={120} className={contactFe.cls('name', 'coa-input')} value={contactForm.name} onChange={e => setContactForm({ ...contactForm, name: e.target.value })} autoFocus/><FieldError msg={contactFe.errors.name}/></label>
          <label className="coa-label">Company<input maxLength={160} className="coa-input" value={contactForm.company} onChange={e => setContactForm({ ...contactForm, company: e.target.value })}/></label>
          <label className="coa-label">Position<input maxLength={120} className="coa-input" value={contactForm.position} onChange={e => setContactForm({ ...contactForm, position: e.target.value })} placeholder="e.g. Purchase Manager"/></label>
          <label className="coa-label">Source<select className="coa-input" value={contactForm.source} onChange={e => setContactForm({ ...contactForm, source: e.target.value })}>{SOURCES.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className="coa-label">Email<input maxLength={200} className={contactFe.cls('email', 'coa-input')} type="email" value={contactForm.email} onChange={e => setContactForm({ ...contactForm, email: e.target.value })}/><FieldError msg={contactFe.errors.email}/></label>
          <label className="coa-label">Phone<PhoneInput className={contactFe.cls('phone', 'coa-input')} value={contactForm.phone} onChange={e => setContactForm({ ...contactForm, phone: e.target.value })}/><FieldError msg={contactFe.errors.phone}/></label>
          <label className="coa-label full">Tags (comma separated)<input maxLength={255} className="coa-input" value={contactForm.tags.join(', ')} onChange={e => setContactForm({ ...contactForm, tags: e.target.value.split(',').map(t => t.trim()).filter(Boolean) })} placeholder="e.g. Key account, Decision maker"/></label>
          <RecordInternalNotes path="crm/contacts" id={contactForm.id} party="contact" readOnly={!canWrite}/>
        </FormModal>
      )}
      {actForm && (
        <FormModal title={actForm.id ? 'Edit Activity' : 'Add Activity'} saving={saving} onClose={() => setActForm(null)}
          onSave={() => actFe.validate({ subject: !actForm.subject.trim() && 'Subject is required.' }) && void save('activities', { ...actForm, dueDate: actForm.dueDate || null }, 'Activity', upsert(setActivities), () => setActForm(null))}>
          <label className="coa-label">Type<select className="coa-input" value={actForm.type} onChange={e => setActForm({ ...actForm, type: e.target.value as CrmActivityType })}>{ACTIVITY_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
          <label className="coa-label">Due Date<input className="coa-input" type="date" value={actForm.dueDate} onChange={e => setActForm({ ...actForm, dueDate: e.target.value })}/></label>
          <label className="coa-label full">Subject <span className="req">*</span><input maxLength={200} className={actFe.cls('subject', 'coa-input')} value={actForm.subject} onChange={e => setActForm({ ...actForm, subject: e.target.value })} placeholder="e.g. Follow-up call on quotation" autoFocus/><FieldError msg={actFe.errors.subject}/></label>
          <label className="coa-label full">Description<textarea maxLength={2000} className="coa-input" rows={3} value={actForm.description} onChange={e => setActForm({ ...actForm, description: e.target.value })}/></label>
          <label className="coa-label">Related To<input maxLength={160} className="coa-input" list="crm-people" value={actForm.relatedTo} onChange={e => setActForm({ ...actForm, relatedTo: e.target.value })}/></label>
          <label className="coa-label">Owner<input maxLength={120} className="coa-input" value={actForm.createdBy} onChange={e => setActForm({ ...actForm, createdBy: e.target.value })}/></label>
          <datalist id="crm-people">{[...new Set([...contacts.map(c => c.name), ...leads.map(l => l.name)])].map(n => <option key={n} value={n}/>)}</datalist>
        </FormModal>
      )}
      {convert && (
        <FormModal title={`Convert ${convert.lead.name}`} saving={saving} saveLabel="Convert" onClose={() => setConvert(null)} onSave={() => void doConvert()}>
          <p className="crm-note full">Creates a contact from this lead and marks the lead as <b>Converted</b>.</p>
          <label className="crm-checkline full"><input type="checkbox" checked={convert.createDeal} onChange={e => setConvert({ ...convert, createDeal: e.target.checked })}/> Also open a deal on the pipeline</label>
          {convert.createDeal && <>
            <label className="coa-label full">Deal title<input maxLength={255} className="coa-input" value={convert.dealTitle} onChange={e => setConvert({ ...convert, dealTitle: e.target.value })}/></label>
            <label className="coa-label">Value (₹)<input className="coa-input" type="number" min={0} value={convert.value} onChange={e => setConvert({ ...convert, value: Math.max(0, parseFloat(e.target.value) || 0) })}/></label>
          </>}
        </FormModal>
      )}

      {/* ── Pipeline: won → customer, lost reason ── */}
      {wonAsk && (
        <WonDialog deal={wonAsk} contacts={contacts} customers={customers} onClose={() => setWonAsk(null)} onError={onError}
          onDone={(d, c, created) => {
            setDeals(p => p.map(x => (x.id === d.id ? fixDeal(d) : x)))
            if (created) onCustomerCreated?.(c)
            onSuccess(created ? `Customer ${c.code} · ${c.name} created from the deal.` : `Deal linked to customer ${c.code} · ${c.name}.`)
            setWonAsk(null)
          }}/>
      )}
      {lostAsk && <LostDialog deal={lostAsk} onClose={() => setLostAsk(null)} onConfirm={reason => { void moveDeal(lostAsk, 'Closed Lost', reason); setLostAsk(null) }}/>}

      {/* ── Delete confirm ── */}
      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(440px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header"><span>Delete</span><button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={16}/></button></div>
            <div className="coa-modal-body"><p>Delete <strong>{confirmDelete.name}</strong>? This cannot be undone.</p></div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => void doDelete()}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Standard add / edit modal (two-column form grid; Esc and backdrop close it) */
function FormModal({ title, saving, saveLabel = 'Save', onClose, onSave, children }: { title: string; saving: boolean; saveLabel?: string; onClose: () => void; onSave: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const overlays = document.querySelectorAll('.coa-modal-overlay')
      if (e.key === 'Escape' && !saving && overlays[overlays.length - 1] === ref.current) onClose()
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose, saving])
  return (
    <div className="coa-modal-overlay" ref={ref}>
      <div className="coa-modal" style={{ width: 'min(600px,95vw)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="coa-modal-header"><span>{title}</span><button className="coa-modal-close" onClick={onClose} disabled={saving}><X size={16}/></button></div>
        <form className="coa-modal-body" onSubmit={e => { e.preventDefault(); onSave() }}>
          <div className="coa-form-grid crm-form" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>{children}</div>
          <button type="submit" style={{ display: 'none' }} aria-hidden tabIndex={-1}/>
        </form>
        <div className="coa-modal-footer">
          <button className="coa-btn-outline" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="coa-btn-primary" onClick={onSave} disabled={saving}>{saving ? 'Saving…' : saveLabel}</button>
        </div>
      </div>
    </div>
  )
}
