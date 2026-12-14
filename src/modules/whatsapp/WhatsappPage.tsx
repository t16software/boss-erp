/**
 * WhatsApp Business (extension, module key "whatsapp") — Meta WhatsApp Cloud API, /api/whatsapp
 *   Inbox          shared two-way chats; the AI Chatbot answers first when installed
 *   Campaigns      broadcast an approved template to customers, a group, leads or a pasted list
 *   Templates      create, submit to Meta, approval status; starter templates
 *   Notifications  automatic messages on invoice, payment, overdue reminder, dispatch, booking
 *   Settings       connect the business number
 * Documents are sent from their own screens (Email dialog → WhatsApp tab).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  MessageCircle, FileText, BellRing, Settings2, Search, Send, Paperclip, Bot, UserRound, CheckCircle2, Plus, Pencil, Trash2,
  RefreshCw, Copy, AlertTriangle, Check, CheckCheck, Clock, XCircle, Upload, Sparkles, Ban, Info,
} from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, isPhone } from '../shared/fieldErrors'
import { Badge, Modal, Pagination, errMsg, fmtDateTime } from '../travel/travelUi'
import PhoneInput from '../shared/PhoneInput'
import { usePageSize, usePagedRows } from '../shared/tableUtils'

export type WaTab = 'inbox' | 'campaigns' | 'templates' | 'notifications' | 'settings'

type Rule = { on: boolean; templateId: number | null; afterDays?: number; everyDays?: number; max?: number }
type Settings = {
  phoneNumberId: string; wabaId: string; appId: string; accessTokenSet: boolean; appSecretSet: boolean; verifyToken: string; webhookUrl: string
  displayPhone: string; verifiedName: string; quality: string; status: 'New' | 'Connected' | 'Error'; lastError: string; countryCode: string; botOn: boolean
  chatbotInstalled: boolean; notify: Partial<Record<'invoice' | 'payment' | 'reminder' | 'dispatch' | 'booking', Rule>>; notifySince: string | null
}
type Template = { id: number; name: string; language: string; category: string; headerType: 'NONE' | 'TEXT' | 'DOCUMENT'; headerText: string; body: string; footer: string; examples: string[]; purpose: string; status: string; rejectedReason: string; vars: number; updatedAt: string }
type Contact = { id: number; waId: string; name: string; profileName: string; customerId: number | null; customerName: string | null; optedOut: boolean; status: 'Open' | 'Bot' | 'Closed'; unread: number; lastMessageAt: string; lastText: string; open: boolean; assignedTo: string }
type Msg = { id: number; direction: 'in' | 'out'; type: string; body: string; templateName: string; fileName: string; status: string; error: string; source: string; author: string; ref: string; createdAt: string }
type Campaign = { id: number; name: string; templateName: string; status: string; scheduledAt: string | null; total: number; sent: number; delivered: number; read: number; failed: number; createdBy: string; createdAt: string; finishedAt: string | null }

type Props = { canWrite: boolean; canAdmin: boolean; activeTab?: WaTab; onTabChange?: (t: WaTab) => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function WhatsappPage({ canWrite, canAdmin, activeTab, onTabChange, onSuccess, onError }: Props) {
  const [ownTab, setOwnTab] = useState<WaTab>('inbox')
  const tab = activeTab ?? ownTab
  const setTab = (t: WaTab) => { setOwnTab(t); onTabChange?.(t) }
  const [s, setS] = useState<Settings | null>(null)
  const [templates, setTemplates] = useState<Template[]>([])
  const load = () => Promise.all([api.get<Settings>('/whatsapp/settings'), api.get<Template[]>('/whatsapp/templates')])
    .then(([x, t]) => { setS(x); setTemplates(t) }).catch(e => onError(errMsg(e, 'Could not load WhatsApp')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  const ok = s?.status === 'Connected'
  // Not connected yet: start on Settings
  useEffect(() => { if (s && !ok && !activeTab && ownTab === 'inbox') setOwnTab('settings') }, [s]) // eslint-disable-line react-hooks/exhaustive-deps
  const approved = templates.filter(t => t.status === 'APPROVED')

  return (
    <div className="coa-page">
      <div className="wa-conn-row">{s && <span className={`wa-conn ${ok ? 'on' : ''}`}>{ok ? <><span className="wa-dot"/> {s.verifiedName || 'Connected'} · {s.displayPhone}</> : 'Not connected'}</span>}</div>
      {!s ? <p className="coa-empty-row">Loading…</p> : <>
        {!ok && tab !== 'settings' && <div className="ec-alert"><AlertTriangle size={15}/><span><b>WhatsApp is not connected.</b> {canAdmin ? 'Connect your business number in Settings.' : 'Ask an admin to connect it in Settings.'}</span>{canAdmin && <button className="coa-btn-outline" onClick={() => setTab('settings')}>Settings</button>}</div>}
        {tab === 'inbox' && <Inbox s={s} canWrite={canWrite} approved={approved} onError={onError} onSuccess={onSuccess}/>}
        {tab === 'campaigns' && <Campaigns canWrite={canWrite} approved={approved} connected={ok} onError={onError} onSuccess={onSuccess}/>}
        {tab === 'templates' && <Templates list={templates} reload={load} canAdmin={canAdmin} connected={ok} onError={onError} onSuccess={onSuccess}/>}
        {tab === 'notifications' && <Notifications s={s} approved={approved} canAdmin={canAdmin} onSaved={x => { setS(x); onSuccess('Notification settings saved') }} onError={onError} goTemplates={() => setTab('templates')}/>}
        {tab === 'settings' && <Connect s={s} canAdmin={canAdmin} onSaved={x => { setS(x); if (x.status === 'Connected') onSuccess(`Connected: ${x.verifiedName} ${x.displayPhone}`); else if (x.lastError) onError(x.lastError) }} onError={onError} onSuccess={onSuccess}/>}
      </>}
    </div>
  )
}

// ── Inbox ─────────────────────────────────────────────────────────────────────
const tick = (st: string) => st === 'read' ? <CheckCheck size={13} className="wa-tick read"/> : st === 'delivered' ? <CheckCheck size={13} className="wa-tick"/> : st === 'sent' ? <Check size={13} className="wa-tick"/> : st === 'failed' ? <XCircle size={13} className="wa-tick bad"/> : <Clock size={12} className="wa-tick"/>
const SOURCE: Record<string, string> = { notification: 'Automatic', campaign: 'Campaign', document: 'Document', bot: 'AI bot', inbox: '' }

function Inbox({ s, canWrite, approved, onError, onSuccess }: { s: Settings; canWrite: boolean; approved: Template[]; onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [list, setList] = useState<Contact[]>([])
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [sel, setSel] = useState<number | null>(null)
  const [thread, setThread] = useState<{ contact: Contact; messages: Msg[] } | null>(null)
  const [text, setText] = useState('')
  const [tpl, setTpl] = useState<{ id: string; vars: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [newChat, setNewChat] = useState<{ phone: string; name: string; id: string; vars: string[] } | null>(null)
  const tplFe = useFieldErrors(tpl), chatFe = useFieldErrors(newChat)
  const box = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const loadList = () => api.get<Contact[]>(`/whatsapp/contacts?q=${encodeURIComponent(q)}&status=${status}`).then(setList).catch(e => onError(errMsg(e, 'Could not load chats')))
  const loadThread = (id: number) => api.get<{ contact: Contact; messages: Msg[] }>(`/whatsapp/contacts/${id}/messages`).then(t => { setThread(t); setList(l => l.map(c => c.id === id ? { ...c, unread: 0 } : c)) }).catch(e => onError(errMsg(e, 'Could not open the chat')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => void loadList(), 250); return () => clearTimeout(t) }, [q, status])
  useEffect(() => { if (sel) void loadThread(sel); else setThread(null) }, [sel]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const id = setInterval(() => { void loadList(); if (sel) void loadThread(sel) }, 7000); return () => clearInterval(id) }, [sel, q, status]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [thread?.messages.length])
  const c = thread?.contact
  const act = async (fn: () => Promise<unknown>, msg = '') => { setBusy(true); try { await fn(); if (msg) onSuccess(msg); await loadList(); if (sel) await loadThread(sel) } catch (e) { onError(errMsg(e, 'Could not send')) } finally { setBusy(false) } }
  const t = approved.find(x => String(x.id) === tpl?.id)
  const send = () => c && ((!tpl && c.open) || tplFe.validate({
    id:   !t && 'Choose a template.',
    vars: !!t && !!tpl && tpl.vars.some(v => !v.trim()) && 'Fill in every template variable.',
  })) && void act(async () => {
    if (tpl) { await api.post(`/whatsapp/contacts/${c.id}/send`, { templateId: Number(tpl.id), vars: tpl.vars }); setTpl(null) }
    else { await api.post(`/whatsapp/contacts/${c.id}/send`, { text }); setText('') }
  })
  const pickFile = (f: File) => {
    if (!c) return
    if (f.size > 6_000_000) { onError('Files up to 6 MB can be sent from here.'); return }
    const r = new FileReader()
    r.onload = () => void act(() => api.post(`/whatsapp/contacts/${c.id}/file`, { fileName: f.name, mime: f.type || 'application/octet-stream', data: String(r.result).split(',')[1] ?? '', caption: text }).then(() => setText('')), `${f.name} sent`)
    r.readAsDataURL(f)
  }
  const preview = (body: string, vars: string[]) => body.replace(/\{\{(\d+)\}\}/g, (_, k) => vars[Number(k) - 1] || `{{${k}}}`)

  return (
    <div className="cb-inbox wa-inbox">
      <div className="cb-list">
        <div className="cb-list-tools">
          <div className="coa-search-wrap" style={{ flex: 1 }}><Search size={13} className="coa-search-icon"/><input maxLength={100} className="coa-search" placeholder="Name or number…" value={q} onChange={e => setQ(e.target.value)}/></div>
          <select className="coa-filter-select" style={{ flex: '0 0 108px' }} value={status} onChange={e => setStatus(e.target.value)}><option value="">All</option><option value="Open">Open</option><option value="Bot">AI bot</option><option value="Closed">Closed</option></select>
          {canWrite && <button className="coa-btn-edit" title="New chat" onClick={() => setNewChat({ phone: '', name: '', id: '', vars: [] })}><Plus size={14}/></button>}
        </div>
        {list.length === 0 && <p className="coa-empty-row" style={{ padding: '2rem 1rem' }}>No chats yet — messages to your WhatsApp number appear here.</p>}
        {list.map(cv => (
          <button key={cv.id} type="button" className={`cb-conv${sel === cv.id ? ' on' : ''}${cv.status === 'Open' && cv.unread ? ' wait' : ''}`} onClick={() => setSel(cv.id)}>
            <span className="wa-avatar">{(cv.name || cv.profileName || '#').slice(0, 1).toUpperCase()}</span>
            <span className="cb-conv-main">
              <b>{cv.name || cv.profileName || `+${cv.waId}`}{cv.unread > 0 && <i>{cv.unread}</i>}</b>
              <small>{cv.lastText}</small>
              <small>{fmtDateTime(cv.lastMessageAt)}{cv.status === 'Bot' ? ' · AI bot' : cv.status === 'Closed' ? ' · closed' : ''}{cv.optedOut ? ' · opted out' : ''}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="cb-thread">
        {!c ? <div className="cb-empty"><MessageCircle size={28}/><span>Choose a chat</span></div> : <>
          <div className="cb-thread-head">
            <div><b>{c.name || c.profileName || `+${c.waId}`}</b><small>+{c.waId}{c.customerName ? ` · customer ${c.customerName}` : ''}{c.optedOut ? ' · opted out (STOP)' : ''}</small></div>
            <span className={`wa-window ${c.open ? 'open' : ''}`} title="WhatsApp allows free messages for 24 h after the customer's last message">{c.open ? '24 h window open' : 'Template needed'}</span>
            {canWrite && c.status === 'Bot' && <button className="coa-btn-outline" disabled={busy} onClick={() => void act(() => api.post(`/whatsapp/contacts/${c.id}/status`, { status: 'Open' }), 'You took over — the AI bot is paused in this chat')}><UserRound size={13}/> Take over</button>}
            {canWrite && c.status === 'Open' && s.botOn && s.chatbotInstalled && <button className="coa-btn-outline" disabled={busy} onClick={() => void act(() => api.post(`/whatsapp/contacts/${c.id}/status`, { status: 'Bot' }), 'Handed to the AI bot')}><Bot size={13}/> Hand to bot</button>}
            {canWrite && c.status !== 'Closed' && <button className="coa-btn-outline" disabled={busy} onClick={() => void act(() => api.post(`/whatsapp/contacts/${c.id}/status`, { status: 'Closed' }), 'Chat closed')}><CheckCircle2 size={13}/> Close</button>}
          </div>
          <div className="cb-thread-msgs wa-msgs" ref={box}>
            {thread!.messages.map(m => (
              <div key={m.id} className={`wa-m ${m.direction}${m.status === 'failed' ? ' failed' : ''}`}>
                {m.direction === 'out' && (m.author || SOURCE[m.source]) && <span className="cb-who">{[SOURCE[m.source], m.author].filter(Boolean).join(' · ')}</span>}
                {m.type === 'template' && <span className="wa-chip">Template · {m.templateName}</span>}
                {m.fileName && <span className="wa-file"><FileText size={13}/> {m.fileName}</span>}
                {!m.body && m.type !== 'text' && !m.fileName && <i style={{ color: '#64748b' }}>[{m.type}]</i>}
                {m.body}
                <span className="wa-meta">{fmtDateTime(m.createdAt)}{m.direction === 'out' && <> {tick(m.status)}</>}</span>
                {m.error && <span className="wa-err">{m.error}</span>}
              </div>
            ))}
          </div>
          {canWrite ? (
            <div className="wa-compose">
              {tpl || !c.open ? (
                <div className="wa-tpl">
                  <div className="wa-tpl-row">
                    <select value={tpl?.id ?? ''} onChange={e => { const x = approved.find(a => String(a.id) === e.target.value); setTpl(x ? { id: e.target.value, vars: Array(x.vars).fill('').map((_, i) => i === 0 ? (c.name || c.profileName || '') : '') } : null) }}>
                      <option value="">{c.open ? 'Choose a template…' : 'Outside 24 h — choose an approved template…'}</option>
                      {approved.filter(a => a.headerType !== 'DOCUMENT').map(a => <option key={a.id} value={a.id}>{a.name} ({a.language})</option>)}
                    </select>
                    {c.open && <button type="button" className="coa-btn-outline" onClick={() => setTpl(null)}>Free text</button>}
                  </div>
                  {t && <>
                    <div className="wa-tpl-vars">{Array.from({ length: t.vars }, (_, i) => <input maxLength={255} key={i} value={tpl!.vars[i] ?? ''} placeholder={`{{${i + 1}}}`} onChange={e => setTpl({ ...tpl!, vars: tpl!.vars.map((v, j) => j === i ? e.target.value : v) })}/>)}</div>
                    <FieldError msg={tplFe.errors.vars}/>
                    <div className="wa-tpl-preview">{preview(t.body, tpl!.vars)}</div>
                  </>}
                  <FieldError msg={tplFe.errors.id}/>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="coa-btn-primary" disabled={busy} onClick={send}><Send size={13}/> Send Template</button></div>
                </div>
              ) : (
                <div className="cb-reply">
                  <button type="button" className="coa-btn-edit" title="Attach a file" onClick={() => fileRef.current?.click()}><Paperclip size={14}/></button>
                  <input ref={fileRef} type="file" hidden onChange={e => { const f = e.target.files?.[0]; if (f) pickFile(f); e.target.value = '' }}/>
                  <button type="button" className="coa-btn-edit" title="Use a template" onClick={() => setTpl({ id: '', vars: [] })}><FileText size={14}/></button>
                  <textarea maxLength={4096} rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="Type a message…" onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && text.trim()) { e.preventDefault(); send() } }}/>
                  <button className="coa-btn-primary" disabled={busy || !text.trim()} onClick={send}><Send size={14}/></button>
                </div>
              )}
            </div>
          ) : null}
        </>}
      </div>

      {newChat && (
        <Modal title="New WhatsApp Chat" width={520} onClose={() => !busy && setNewChat(null)} footer={<>
          <button className="coa-btn-outline" onClick={() => setNewChat(null)} disabled={busy}>Cancel</button>
          <button className="coa-btn-primary" disabled={busy} onClick={() => chatFe.validate({
            phone: !newChat.phone.trim() ? 'Enter the mobile number.' : !isPhone(newChat.phone.trim()) && 'Enter a 10-digit mobile number.',
            id:    !newChat.id && 'Choose an approved template.',
            vars:  newChat.vars.some(v => !v.trim()) && 'Fill in every template variable.',
          }) && void act(async () => {
            const r = await api.post<{ id: number }>('/whatsapp/contacts', { phone: newChat.phone, name: newChat.name, templateId: Number(newChat.id), vars: newChat.vars })
            setNewChat(null); setSel(r.id)
          }, 'Message sent')}>{busy ? 'Sending…' : 'Send'}</button>
        </>}>
          <p className="trv-help" style={{ marginTop: 0 }}>WhatsApp only lets businesses start a conversation with an approved template. Once the customer replies you can chat freely for 24 hours.</p>
          <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <label>Mobile number <span className="req">*</span><PhoneInput className={chatFe.cls('phone')} value={newChat.phone} onChange={e => setNewChat({ ...newChat, phone: e.target.value })}/><FieldError msg={chatFe.errors.phone}/></label>
            <label>Name<input maxLength={120} value={newChat.name} onChange={e => setNewChat({ ...newChat, name: e.target.value, vars: newChat.vars.map((v, i) => i === 0 && (!v || v === newChat.name) ? e.target.value : v) })}/></label>
            <label className="coa-form-full">Template <span className="req">*</span><select className={chatFe.cls('id')} value={newChat.id} onChange={e => { const x = approved.find(a => String(a.id) === e.target.value); setNewChat({ ...newChat, id: e.target.value, vars: x ? Array(x.vars).fill('').map((_, i) => i === 0 ? newChat.name : '') : [] }) }}>
              <option value="">Choose…</option>{approved.filter(a => a.headerType !== 'DOCUMENT').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select><FieldError msg={chatFe.errors.id}/></label>
            {newChat.vars.map((v, i) => <label key={i}>{`Variable {{${i + 1}}}`}<input maxLength={255} className={chatFe.errors.vars && !v.trim() ? 'input-error' : undefined} value={v} onChange={e => setNewChat({ ...newChat, vars: newChat.vars.map((x, j) => j === i ? e.target.value : x) })}/></label>)}
          </div>
          <FieldError msg={chatFe.errors.vars}/>
          {(() => { const a = approved.find(x => String(x.id) === newChat.id); return a ? <div className="wa-tpl-preview" style={{ marginTop: 10 }}>{preview(a.body, newChat.vars)}</div> : null })()}
        </Modal>
      )}
    </div>
  )
}

// ── Campaigns ─────────────────────────────────────────────────────────────────
type VarMap = { kind: 'field' | 'text'; value: string }
function Campaigns({ canWrite, approved, connected, onError, onSuccess }: { canWrite: boolean; approved: Template[]; connected: boolean; onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [pageSize, setPageSize] = usePageSize()
  const [rows, setRows] = useState<Campaign[]>([])
  const [page, setPage] = useState(1)
  const load = () => api.get<Campaign[]>('/whatsapp/campaigns').then(setRows).catch(e => onError(errMsg(e, 'Could not load campaigns')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); const id = setInterval(() => void load(), 15000); return () => clearInterval(id) }, [])
  const [form, setForm] = useState<{ name: string; templateId: string; audience: { type: 'customers' | 'group' | 'leads' | 'list'; group: string; list: string }; vars: VarMap[]; when: 'now' | 'later' | 'draft'; at: string; consent: boolean } | null>(null)
  const [groups, setGroups] = useState<{ name: string; n: number }[]>([])
  const [preview, setPreview] = useState<{ count: number; invalid: number; optedOut: number; sample: { waId: string; name: string; vars: string[] }[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const campFe = useFieldErrors(form)
  const [view, setView] = useState<Campaign | null>(null)
  const [recips, setRecips] = useState<{ waId: string; name: string; sendStatus: string; error: string; delivery: string | null; deliveryError: string | null }[]>([])
  useEffect(() => { if (form && !groups.length) api.get<{ name: string; n: number }[]>('/whatsapp/campaigns/groups').then(setGroups).catch(() => {}) }, [form]) // eslint-disable-line react-hooks/exhaustive-deps
  const tp = approved.find(a => String(a.id) === form?.templateId)
  useEffect(() => {
    setPreview(null)
    if (!form) return
    const t = setTimeout(() => api.post<typeof preview>('/whatsapp/campaigns/preview', { audience: form.audience, variables: form.vars }).then(setPreview).catch(() => {}), 500)
    return () => clearTimeout(t)
  }, [form?.audience.type, form?.audience.group, form?.audience.list, JSON.stringify(form?.vars)]) // eslint-disable-line react-hooks/exhaustive-deps
  const FIELDS = form?.audience.type === 'leads' ? [['name', 'Lead name'], ['company', 'Company']] : form?.audience.type === 'list' ? [['name', 'Name (2nd column)'], ['col3', '3rd column'], ['col4', '4th column']] : [['name', 'Contact / customer name'], ['company', 'Customer name'], ['code', 'Customer code'], ['group', 'Customer group']]
  const act = async (fn: () => Promise<unknown>, msg: string) => { setBusy(true); try { await fn(); onSuccess(msg); await load() } catch (e) { onError(errMsg(e, 'Something went wrong')) } finally { setBusy(false) } }
  const rate = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—')
  return (<>
    <div className="coa-toolbar">
      <p className="trv-help" style={{ flex: 1, margin: 0 }}>Send an approved template to many contacts. Only message people who agreed to hear from you on WhatsApp — Meta lowers your number's quality (or blocks it) when many recipients report spam.</p>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} disabled={!connected || !approved.length} title={approved.length ? '' : 'Get a template approved first'}
        onClick={() => setForm({ name: '', templateId: '', audience: { type: 'customers', group: '', list: '' }, vars: [], when: 'now', at: '', consent: false })}><Plus size={14}/> New Campaign</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Campaign</th><th>Template</th><th style={{ textAlign: 'right' }}>Recipients</th><th style={{ textAlign: 'right' }}>Delivered</th><th style={{ textAlign: 'right' }}>Read</th><th style={{ textAlign: 'right' }}>Failed</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={8} className="coa-empty-row">No campaigns yet.</td></tr>}
          {rows.slice((page - 1) * pageSize, page * pageSize).map(c => (
            <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => { setView(c); setRecips([]); void api.get<typeof recips>(`/whatsapp/campaigns/${c.id}/recipients`).then(setRecips).catch(() => {}) }}>
              <td><b>{c.name}</b><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{c.createdBy} · {fmtDateTime(c.createdAt)}{c.status === 'Scheduled' && c.scheduledAt ? ` · for ${fmtDateTime(c.scheduledAt)}` : ''}</div></td>
              <td style={{ fontSize: '0.8rem' }}>{c.templateName}</td>
              <td style={{ textAlign: 'right' }}>{c.total.toLocaleString('en-IN')}{c.status === 'Sending' && <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{c.sent + c.failed} done</div>}</td>
              <td style={{ textAlign: 'right' }}>{c.delivered.toLocaleString('en-IN')} <small style={{ color: '#94a3b8' }}>{rate(c.delivered, c.total)}</small></td>
              <td style={{ textAlign: 'right' }}>{c.read.toLocaleString('en-IN')} <small style={{ color: '#94a3b8' }}>{rate(c.read, c.total)}</small></td>
              <td style={{ textAlign: 'right', color: c.failed ? '#b91c1c' : undefined }}>{c.failed}</td>
              <td style={{ textAlign: 'center' }}><Badge s={c.status === 'Sent' ? 'Completed' : c.status === 'Sending' ? 'Active' : c.status}/></td>
              {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                {['Draft', 'Scheduled'].includes(c.status) && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Send now" disabled={busy} onClick={() => void act(() => api.post(`/whatsapp/campaigns/${c.id}/send`, {}), `${c.name} is sending`)}><Send size={13}/></button>}
                {['Draft', 'Scheduled', 'Sending'].includes(c.status) && <button className="coa-btn-edit" style={{ color: '#b45309' }} title="Cancel" disabled={busy} onClick={() => void act(() => api.post(`/whatsapp/campaigns/${c.id}/cancel`, {}), `${c.name} cancelled`)}><Ban size={13}/></button>}
                {['Draft', 'Cancelled'].includes(c.status) && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" disabled={busy} onClick={() => void act(() => api.delete(`/whatsapp/campaigns/${c.id}`), 'Deleted')}><Trash2 size={13}/></button>}
              </td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={Math.max(1, Math.ceil(rows.length / pageSize))} count={rows.length} noun="campaign" onPage={setPage}/>

    {form && (
      <Modal title="New Campaign" width={760} expandable onClose={() => !busy && setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)} disabled={busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={busy}
          onClick={() => campFe.validate({
            name:       !form.name.trim() && 'Campaign name is required.',
            templateId: !tp && 'Choose an approved template.',
            audience:   form.audience.type === 'group' && !form.audience.group ? 'Choose a customer group.'
              : form.audience.type === 'list' && !form.audience.list.trim() ? 'Paste at least one contact.'
              : !!tp && !preview?.count && 'No contacts will receive this — check who it is sent to.',
            vars:       !!tp && (form.vars.length < tp.vars || form.vars.some(v => !v.value)) && 'Fill in every template variable.',
            at:         form.when === 'later' && !form.at && 'Choose when to send.',
            consent:    !form.consent && 'Confirm these contacts agreed to receive WhatsApp messages.',
          }) && void act(async () => {
            await api.post('/whatsapp/campaigns', { name: form.name, templateId: Number(form.templateId), audience: form.audience, variables: form.vars, consent: form.consent, sendNow: form.when === 'now', scheduleAt: form.when === 'later' && form.at ? new Date(form.at).toISOString() : null })
            setForm(null)
          }, form.when === 'now' ? `Sending to ${preview?.count} contacts` : form.when === 'later' ? 'Campaign scheduled' : 'Saved as draft')}>
          {busy ? 'Saving…' : form.when === 'now' ? `Send to ${preview?.count ?? 0}` : form.when === 'later' ? 'Schedule' : 'Save Draft'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Campaign Name <span className="req">*</span><input maxLength={120} className={campFe.cls('name')} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Diwali offer 2026"/><FieldError msg={campFe.errors.name}/></label>
          <label>Template <span className="req">*</span><select className={campFe.cls('templateId')} value={form.templateId} onChange={e => { const x = approved.find(a => String(a.id) === e.target.value); setForm({ ...form, templateId: e.target.value, vars: x ? Array.from({ length: x.vars }, (_, i) => (i === 0 ? { kind: 'field', value: 'name' } : { kind: 'text', value: '' })) : [] }) }}>
            <option value="">Choose an approved template…</option>{approved.filter(a => a.headerType !== 'DOCUMENT').map(a => <option key={a.id} value={a.id}>{a.name} · {a.category.toLowerCase()}</option>)}</select><FieldError msg={campFe.errors.templateId}/></label>
          <label>Send To<select value={form.audience.type} onChange={e => setForm({ ...form, audience: { ...form.audience, type: e.target.value as typeof form.audience.type } })}>
            <option value="customers">All customers with a phone</option><option value="group">A customer group</option><option value="leads">CRM leads (open)</option><option value="list">Paste a list</option></select></label>
          {form.audience.type === 'group' ? <label>Group<select value={form.audience.group} onChange={e => setForm({ ...form, audience: { ...form.audience, group: e.target.value } })}><option value="">Choose…</option>{groups.map(g => <option key={g.name} value={g.name}>{g.name} ({g.n})</option>)}</select></label> : <span/>}
          {form.audience.type === 'list' && <label className="coa-form-full">Contacts — one per line: <i>phone, name, extra, extra</i><textarea maxLength={2000} rows={5} value={form.audience.list} onChange={e => setForm({ ...form, audience: { ...form.audience, list: e.target.value } })} placeholder={'9840012345, Ravi\n+971501234567, Fatima'}/></label>}
          {tp && <div className="coa-form-full wa-camp-vars">
            <b>Template variables</b>
            {form.vars.map((v, i) => (
              <div key={i} className="wa-camp-var"><span>{`{{${i + 1}}}`}</span>
                <select value={v.kind === 'text' ? '__text' : v.value} onChange={e => setForm({ ...form, vars: form.vars.map((x, j) => j === i ? (e.target.value === '__text' ? { kind: 'text', value: '' } : { kind: 'field', value: e.target.value }) : x) })}>
                  {FIELDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="__text">Same text for everyone…</option></select>
                {v.kind === 'text' && <input maxLength={15} value={v.value} placeholder="e.g. Diwali" onChange={e => setForm({ ...form, vars: form.vars.map((x, j) => j === i ? { kind: 'text', value: e.target.value } : x) })}/>}
              </div>
            ))}
            <FieldError msg={campFe.errors.vars}/>
            {preview?.sample[0] && <div className="wa-tpl-preview">{tp.body.replace(/\{\{(\d+)\}\}/g, (_, k) => preview.sample[0].vars[Number(k) - 1] ?? '')}</div>}
          </div>}
          <div className="coa-form-full wa-audience">{preview ? <><b>{preview.count.toLocaleString('en-IN')}</b> contacts will receive it{preview.invalid ? ` · ${preview.invalid} invalid numbers skipped` : ''}{preview.optedOut ? ` · ${preview.optedOut} opted out` : ''}</> : 'Counting…'}</div>
          {campFe.errors.audience && <span className="coa-form-full"><FieldError msg={campFe.errors.audience}/></span>}
          <label>When<select value={form.when} onChange={e => setForm({ ...form, when: e.target.value as typeof form.when })}><option value="now">Send now</option><option value="later">Schedule</option><option value="draft">Save as draft</option></select></label>
          {form.when === 'later' ? <label>Send At <span className="req">*</span><input className={campFe.cls('at')} type="datetime-local" value={form.at} onChange={e => setForm({ ...form, at: e.target.value })}/><FieldError msg={campFe.errors.at}/></label> : <span/>}
          <label className="trv-check coa-form-full"><input type="checkbox" checked={form.consent} onChange={e => setForm({ ...form, consent: e.target.checked })}/> These contacts agreed to receive WhatsApp messages from us (Meta policy). Anyone who replies STOP is left out automatically.</label>
          {campFe.errors.consent && <span className="coa-form-full"><FieldError msg={campFe.errors.consent}/></span>}
        </div>
      </Modal>
    )}

    {view && (
      <Modal title={view.name} width={720} onClose={() => setView(null)} footer={<button className="coa-btn-outline" onClick={() => setView(null)}>Close</button>}>
        <div className="fleet-kpis" style={{ marginBottom: 10 }}>
          <span><small>Recipients</small><b>{view.total}</b></span><span><small>Delivered</small><b>{view.delivered}</b></span><span><small>Read</small><b>{view.read}</b></span><span><small>Failed</small><b style={{ color: view.failed ? '#b91c1c' : undefined }}>{view.failed}</b></span>
        </div>
        <div className="coa-table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
          <table className="coa-table"><thead><tr><th>Number</th><th>Name</th><th>Status</th></tr></thead>
            <tbody>{recips.slice(0, 500).map(r => <tr key={r.waId}><td style={{ fontFamily: 'monospace', fontSize: '0.78rem' }}>+{r.waId}</td><td style={{ fontSize: '0.8rem' }}>{r.name}</td>
              <td style={{ fontSize: '0.78rem' }}>{r.delivery ?? r.sendStatus}{(r.deliveryError || r.error) && <div style={{ color: '#b91c1c' }}>{r.deliveryError || r.error}</div>}</td></tr>)}</tbody></table>
        </div>
      </Modal>
    )}
  </>)
}

// ── Templates ─────────────────────────────────────────────────────────────────
const PURPOSE: Record<string, string> = { invoice: 'Invoice ready', payment: 'Payment received', reminder: 'Payment reminder', dispatch: 'Order dispatched', booking: 'Booking confirmed', document: 'Send documents', custom: 'Other / campaigns' }
const TSTATUS: Record<string, string> = { APPROVED: 'Active', PENDING: 'Due Soon', REJECTED: 'Error', DRAFT: 'New', PAUSED: 'Paused', DISABLED: 'Cancelled', IN_APPEAL: 'Due Soon' }
const blankT = { id: 0, name: '', language: 'en', category: 'UTILITY', headerType: 'NONE' as Template['headerType'], headerText: '', body: '', footer: 'Reply STOP to unsubscribe', examples: [] as string[], purpose: 'custom', status: 'DRAFT' }

function Templates({ list, reload, canAdmin, connected, onError, onSuccess }: { list: Template[]; reload: () => Promise<void>; canAdmin: boolean; connected: boolean; onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [busy, setBusy] = useState('')
  const [form, setForm] = useState<typeof blankT | null>(null)
  const [del, setDel] = useState<Template | null>(null)
  const run = async (k: string, fn: () => Promise<string>) => { setBusy(k); try { onSuccess(await fn()); await reload() } catch (e) { onError(errMsg(e, 'Something went wrong')) } finally { setBusy('') } }
  const vars = form ? Math.max(0, ...[...form.body.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1]))) : 0
  const editable = (t: { status: string }) => ['DRAFT', 'REJECTED'].includes(t.status)
  const { paged: pagedTpl, pager: pagerTpl } = usePagedRows(list, 'template')

  return (<>
    <div className="coa-toolbar">
      <p className="trv-help" style={{ flex: 1, margin: 0 }}>WhatsApp needs a Meta-approved template to message a customer who hasn't written in 24 hours — for notifications, documents and campaigns. Approval usually takes minutes, sometimes up to a day.</p>
      {canAdmin && <>
        <button className="coa-btn-outline" style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }} disabled={!!busy || !connected} onClick={() => void run('sync', async () => { const r = await api.post<{ templates: number; added: number }>('/whatsapp/templates/sync', {}); return `Synced ${r.templates} templates from Meta${r.added ? ` (${r.added} new)` : ''}` })}><RefreshCw size={14} className={busy === 'sync' ? 'spin' : ''}/> Sync from Meta</button>
        <button className="coa-btn-outline" style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }} disabled={!!busy} onClick={() => void run('st', async () => { const r = await api.post<{ added: number }>('/whatsapp/templates/starters', {}); return r.added ? `${r.added} starter templates added — review and submit them` : 'Starter templates are already here' })}><Sparkles size={14}/> Add Starter Templates</button>
        <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => setForm({ ...blankT })}><Plus size={14}/> New Template</button>
      </>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Template</th><th>Message</th><th>Used For</th><th style={{ textAlign: 'center' }}>Status</th>{canAdmin && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={5} className="coa-empty-row">No templates yet — click “Add Starter Templates” for invoice, reminder, receipt, dispatch, booking and document messages.</td></tr>}
          {pagedTpl.map(t => (
            <tr key={t.id}>
              <td><span className="coa-code">{t.name}</span><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{t.language} · {t.category.toLowerCase()}{t.headerType === 'DOCUMENT' ? ' · with PDF' : ''}</div></td>
              <td style={{ fontSize: '0.78rem', color: '#334155', maxWidth: 420 }}><div className="cb-clip">{t.body}</div>{t.rejectedReason && <div style={{ color: '#b91c1c' }}>Rejected: {t.rejectedReason}</div>}</td>
              <td style={{ fontSize: '0.78rem' }}>{canAdmin ? <select className="ec-prod-select" value={t.purpose} onChange={e => void run(`p${t.id}`, async () => { await api.put(`/whatsapp/templates/${t.id}`, { ...t, purpose: e.target.value }); return 'Saved' })}>{Object.entries(PURPOSE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select> : PURPOSE[t.purpose]}</td>
              <td style={{ textAlign: 'center' }}><Badge s={TSTATUS[t.status] ?? t.status}/><div style={{ fontSize: '0.66rem', color: '#64748b' }}>{t.status.toLowerCase().replace('_', ' ')}</div></td>
              {canAdmin && <td className="coa-actions" style={{ justifyContent: 'center' }}>
                {editable(t) && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Submit to Meta for approval" disabled={!!busy || !connected} onClick={() => void run(`s${t.id}`, async () => { const r = await api.post<Template>(`/whatsapp/templates/${t.id}/submit`, {}); return `${t.name} submitted — ${r.status.toLowerCase()}` })}><Upload size={13}/></button>}
                {editable(t) && <button className="coa-btn-edit" title="Edit" onClick={() => setForm({ ...blankT, ...t, examples: t.examples ?? [] })}><Pencil size={13}/></button>}
                <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDel(t)}><Trash2 size={13}/></button>
              </td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pagerTpl}

    {form && (
      <Modal title={form.id ? `Edit ${form.name}` : 'New Template'} width={760} expandable onClose={() => !busy && setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)} disabled={!!busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={!!busy} onClick={() => void run('save', async () => {
          const body = { ...form, examples: form.examples.slice(0, vars) }
          if (form.id) await api.put(`/whatsapp/templates/${form.id}`, body); else await api.post('/whatsapp/templates', body)
          setForm(null); return 'Template saved — submit it to Meta when ready'
        })}>{busy === 'save' ? 'Saving…' : 'Save Draft'}</button>
      </>}>
        <div className="wa-tform">
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            <label>Name <small style={{ fontWeight: 400, color: '#94a3b8' }}>lowercase_with_underscores</small><input maxLength={120} value={form.name} disabled={form.status === 'REJECTED'} onChange={e => setForm({ ...form, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} placeholder="invoice_ready"/></label>
            <label>Language<select value={form.language} onChange={e => setForm({ ...form, language: e.target.value })}>{[['en', 'English'], ['en_US', 'English (US)'], ['hi', 'Hindi'], ['ta', 'Tamil'], ['te', 'Telugu'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['mr', 'Marathi'], ['gu', 'Gujarati'], ['bn', 'Bengali'], ['ar', 'Arabic']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label>Category<select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}><option value="UTILITY">Utility — invoices, receipts, updates</option><option value="MARKETING">Marketing — offers, campaigns</option></select></label>
            <label>Used For<select value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })}>{Object.entries(PURPOSE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label>Header<select value={form.headerType} onChange={e => setForm({ ...form, headerType: e.target.value as Template['headerType'] })}><option value="NONE">None</option><option value="TEXT">Text</option><option value="DOCUMENT">PDF document</option></select></label>
            {form.headerType === 'TEXT' ? <label>Header Text<input maxLength={60} value={form.headerText} onChange={e => setForm({ ...form, headerText: e.target.value })}/></label> : <span/>}
            <label className="coa-form-full">Message <small style={{ fontWeight: 400, color: '#94a3b8' }}>use {'{{1}}'}, {'{{2}}'} … for values filled in when sending</small>
              <textarea rows={5} maxLength={1024} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} placeholder={'Hi {{1}}, your invoice {{2}} for ₹{{3}} is ready.'}/></label>
            {vars > 0 && <div className="coa-form-full wa-camp-vars"><b>Example values (Meta reviews these)</b>
              {Array.from({ length: vars }, (_, i) => <div key={i} className="wa-camp-var"><span>{`{{${i + 1}}}`}</span><input maxLength={255} value={form.examples[i] ?? ''} onChange={e => { const ex = [...form.examples]; ex[i] = e.target.value; setForm({ ...form, examples: ex }) }} placeholder={['Ravi', 'SINV-0012', '12,500.00', '10-12-2026'][i] ?? 'example'}/></div>)}
            </div>}
            <label className="coa-form-full">Footer <small style={{ fontWeight: 400, color: '#94a3b8' }}>optional, 60 characters</small><input maxLength={60} value={form.footer} onChange={e => setForm({ ...form, footer: e.target.value })}/></label>
          </div>
          <div className="wa-phone">
            <div className="wa-phone-bubble">
              {form.headerType === 'DOCUMENT' && <div className="wa-file"><FileText size={14}/> Invoice.pdf</div>}
              {form.headerType === 'TEXT' && form.headerText && <b>{form.headerText}</b>}
              <div>{(form.body || 'Your message…').replace(/\{\{(\d+)\}\}/g, (_, k) => form.examples[Number(k) - 1] || `{{${k}}}`)}</div>
              {form.footer && <small>{form.footer}</small>}
            </div>
            <p className="trv-help"><Info size={11}/> Meta rejects templates with a variable at the very start or end, or with only variables and little text.</p>
          </div>
        </div>
      </Modal>
    )}
    {del && (
      <Modal title="Delete Template" width={420} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void run('del', async () => { await api.delete(`/whatsapp/templates/${del.id}`); setDel(null); return 'Template deleted' })}>Delete</button>
      </>}><p style={{ fontSize: '0.88rem', color: '#475569', marginTop: 0 }}>Delete <b>{del.name}</b>{del.status !== 'DRAFT' ? ' here and in your Meta account' : ''}? Meta doesn't allow re-using the same name for 30 days.</p></Modal>
    )}
  </>)
}

// ── Notifications ─────────────────────────────────────────────────────────────
const EVENTS: { k: 'invoice' | 'payment' | 'reminder' | 'dispatch' | 'booking'; label: string; when: string }[] = [
  { k: 'invoice', label: 'Invoice ready', when: 'when a sales invoice is posted (not POS)' },
  { k: 'payment', label: 'Payment received', when: 'when an invoice becomes Paid' },
  { k: 'reminder', label: 'Payment reminder', when: 'for unpaid invoices past their due date (9 am – 8 pm)' },
  { k: 'dispatch', label: 'Order dispatched', when: 'when a delivery is marked In Transit / Delivered' },
  { k: 'booking', label: 'Booking confirmed', when: 'when a cab or tour booking is confirmed (Tours & Travel)' },
]
function Notifications({ s, approved, canAdmin, onSaved, onError, goTemplates }: { s: Settings; approved: Template[]; canAdmin: boolean; onSaved: (x: Settings) => void; onError: (m: string) => void; goTemplates: () => void }) {
  const [rules, setRules] = useState(s.notify)
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(rules) !== JSON.stringify(s.notify)
  const set = (k: typeof EVENTS[number]['k'], patch: Partial<Rule>) => setRules({ ...rules, [k]: { on: false, templateId: null, ...rules[k], ...patch } })
  const usable = (k: string) => approved.filter(a => a.headerType !== 'DOCUMENT' && (a.purpose === k || a.purpose === 'custom'))
  return (
    <div className="cb-card" style={{ maxWidth: 900 }}>
      <b className="cb-h"><BellRing size={14}/> Automatic WhatsApp messages</b>
      <p className="trv-help" style={{ margin: 0 }}>Sent to the customer's phone number on record, with an approved template. Customers who reply STOP are skipped. Turning a message on does not send anything for documents that already exist — only for changes from then on.</p>
      {EVENTS.map(e => {
        const r = rules[e.k] ?? { on: false, templateId: null }
        const opts = usable(e.k)
        const auto = approved.find(a => a.purpose === e.k)
        return (
          <div key={e.k} className={`wa-rule${r.on ? ' on' : ''}`}>
            <label className="trv-check"><input type="checkbox" checked={r.on} disabled={!canAdmin} onChange={ev => set(e.k, { on: ev.target.checked })}/> <b>{e.label}</b></label>
            <small>{e.when}</small>
            <select value={r.templateId ?? ''} disabled={!canAdmin} onChange={ev => set(e.k, { templateId: Number(ev.target.value) || null })}>
              <option value="">{auto ? `Auto: ${auto.name}` : 'No approved template yet'}</option>
              {opts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            {e.k === 'reminder' && r.on && <span className="wa-rule-extra">
              after <input type="number" min={0} max={60} value={r.afterDays ?? 1} disabled={!canAdmin} onChange={ev => set('reminder', { afterDays: Number(ev.target.value) })}/> days, every
              <input type="number" min={1} max={30} value={r.everyDays ?? 3} disabled={!canAdmin} onChange={ev => set('reminder', { everyDays: Number(ev.target.value) })}/> days, at most
              <input type="number" min={1} max={10} value={r.max ?? 3} disabled={!canAdmin} onChange={ev => set('reminder', { max: Number(ev.target.value) })}/> times</span>}
            {r.on && !auto && !r.templateId && <span className="wa-rule-warn"><AlertTriangle size={12}/> Needs an approved template — <button type="button" className="cb-link" onClick={goTemplates}>Templates</button></span>}
          </div>
        )
      })}
      {canAdmin && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {dirty && <button className="coa-btn-outline" onClick={() => setRules(s.notify)}>Undo</button>}
        <button className="coa-btn-primary" disabled={busy || !dirty} onClick={() => { setBusy(true); void api.put<Settings>('/whatsapp/notify', rules).then(onSaved).catch(e => onError(errMsg(e, 'Could not save'))).finally(() => setBusy(false)) }}>{busy ? 'Saving…' : 'Save'}</button>
      </div>}
    </div>
  )
}

// ── Connection ────────────────────────────────────────────────────────────────
function Connect({ s, canAdmin, onSaved, onError, onSuccess }: { s: Settings; canAdmin: boolean; onSaved: (x: Settings) => void; onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [f, setF] = useState({ phoneNumberId: s.phoneNumberId, wabaId: s.wabaId, appId: s.appId, accessToken: '', appSecret: '', countryCode: s.countryCode, botOn: s.botOn })
  const [busy, setBusy] = useState('')
  const [to, setTo] = useState('')
  const copy = (v: string, what: string) => { void navigator.clipboard?.writeText(v); onSuccess(`${what} copied`) }
  const save = () => { setBusy('save'); void api.put<Settings>('/whatsapp/settings', f).then(x => { onSaved(x); setF(y => ({ ...y, accessToken: '', appSecret: '' })) }).catch(e => onError(errMsg(e, 'Could not save'))).finally(() => setBusy('')) }
  const steps = useMemo(() => [
    <>Go to <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">developers.facebook.com/apps</a> → <b>Create app</b> → type <b>Business</b> → add the <b>WhatsApp</b> product, and link your Meta Business account.</>,
    <>WhatsApp → <b>API Setup</b>: add and verify your business phone number. Copy the <b>Phone number ID</b> and the <b>WhatsApp Business Account ID</b>.</>,
    <>App settings → Basic: copy the <b>App ID</b> and <b>App secret</b>.</>,
    <>Business Settings → <b>System users</b> → Add (Admin) → Assign assets: your app (full control) and WhatsApp account → <b>Generate token</b> with <i>whatsapp_business_messaging</i> and <i>whatsapp_business_management</i>, expiry <b>Never</b>.</>,
    <>Paste everything below and press <b>Connect</b>. Then in WhatsApp → <b>Configuration</b> → Webhook: paste the <b>Callback URL</b> and <b>Verify token</b>, verify, and subscribe to <b>messages</b> and <b>message_template_status_update</b>.</>,
  ], [])
  return (
    <div className="cb-setup">
      <div className="cb-col">
        <div className="cb-card">
          <b className="cb-h"><Settings2 size={14}/> Connect your WhatsApp Business number</b>
          {s.status === 'Connected' && <div className="wa-ok"><CheckCircle2 size={16}/><div><b>{s.verifiedName}</b> · {s.displayPhone}<small>Quality: {s.quality || 'unknown'} · Cloud API</small></div></div>}
          {s.status === 'Error' && <div className="ec-err"><AlertTriangle size={13}/> {s.lastError}</div>}
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            <label>Phone number ID<input maxLength={40} value={f.phoneNumberId} disabled={!canAdmin} onChange={e => setF({ ...f, phoneNumberId: e.target.value })} placeholder="1234567890123456"/></label>
            <label>WhatsApp Business Account ID<input maxLength={40} value={f.wabaId} disabled={!canAdmin} onChange={e => setF({ ...f, wabaId: e.target.value })} placeholder="1029384756473829"/></label>
            <label>App ID<input maxLength={40} value={f.appId} disabled={!canAdmin} onChange={e => setF({ ...f, appId: e.target.value })}/></label>
            <label>Default country code<div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>+<input maxLength={4} value={f.countryCode} disabled={!canAdmin} onChange={e => setF({ ...f, countryCode: e.target.value.replace(/\D/g, '') })} style={{ width: 70 }}/><small style={{ color: '#94a3b8' }}>for numbers saved without it</small></div></label>
            <label className="coa-form-full">Permanent access token<input maxLength={2000} type="password" autoComplete="off" value={f.accessToken} disabled={!canAdmin} onChange={e => setF({ ...f, accessToken: e.target.value })} placeholder={s.accessTokenSet ? '•••••••• saved — leave blank to keep' : 'EAAG…'}/></label>
            <label className="coa-form-full">App secret<input maxLength={200} type="password" autoComplete="off" value={f.appSecret} disabled={!canAdmin} onChange={e => setF({ ...f, appSecret: e.target.value })} placeholder={s.appSecretSet ? '•••••••• saved — leave blank to keep' : 'verifies messages really come from Meta'}/></label>
            {s.chatbotInstalled && <label className="trv-check coa-form-full"><input type="checkbox" checked={f.botOn} disabled={!canAdmin} onChange={e => setF({ ...f, botOn: e.target.checked })}/> <Bot size={13}/> Let the AI Chatbot answer new chats first (staff can take over any time)</label>}
          </div>
          {canAdmin && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            {s.status === 'Connected' && <button className="coa-btn-outline" disabled={!!busy} onClick={() => { setBusy('dis'); void api.post<Settings>('/whatsapp/settings/disconnect', {}).then(onSaved).catch(e => onError(errMsg(e, 'Could not disconnect'))).finally(() => setBusy('')) }}>Disconnect</button>}
            <button className="coa-btn-primary" disabled={!!busy} onClick={save}>{busy === 'save' ? 'Connecting…' : s.status === 'Connected' ? 'Save' : 'Connect'}</button>
          </div>}
        </div>
        <div className="cb-card">
          <b className="cb-h">Webhook (paste in Meta → WhatsApp → Configuration)</b>
          <label className="cb-lbl">Callback URL</label>
          <div className="cb-code"><code>{s.webhookUrl}</code><button type="button" className="coa-btn-edit" onClick={() => copy(s.webhookUrl, 'Callback URL')}><Copy size={13}/></button></div>
          <label className="cb-lbl">Verify token</label>
          <div className="cb-code"><code>{s.verifyToken}</code><button type="button" className="coa-btn-edit" onClick={() => copy(s.verifyToken, 'Verify token')}><Copy size={13}/></button></div>
          {!/^https:/.test(s.webhookUrl) && <p className="trv-help" style={{ color: '#b45309', margin: 0 }}>Meta only calls https addresses — this server needs PUBLIC_API_URL set to its public https address.</p>}
        </div>
      </div>
      <div className="cb-col">
        <div className="cb-card"><b className="cb-h">Set-up steps (about 15 minutes)</b><ol className="cb-steps">{steps.map((x, i) => <li key={i}>{x}</li>)}</ol></div>
        <div className="cb-card">
          <b className="cb-h">Send a test message</b>
          <p className="trv-help" style={{ margin: 0 }}>Uses Meta's built-in <i>hello_world</i> template (English US). A test number from Meta can only message numbers added under API Setup → To.</p>
          <div style={{ display: 'flex', gap: 6 }}>
            <input maxLength={30} className="coa-search" style={{ flex: 1 }} value={to} onChange={e => setTo(e.target.value)} placeholder="98400 12345"/>
            <button className="coa-btn-outline" disabled={!canAdmin || !!busy || s.status !== 'Connected' || !to} onClick={() => { setBusy('test'); void api.post('/whatsapp/settings/test', { to }).then(() => onSuccess('Test message sent — check WhatsApp')).catch(e => onError(errMsg(e, 'Could not send'))).finally(() => setBusy('')) }}>{busy === 'test' ? 'Sending…' : 'Send'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
