/**
 * AI Chatbot (extension, module key "chatbot") — /api/ai
 *   Setup          bot name, greeting, instructions, what it may do, website widget code, try it
 *   Knowledge      FAQs, notes, web pages and documents the bot answers from
 *   Conversations  website and WhatsApp chats: read, reply as staff, take over / hand back
 * WhatsApp chats are answered through the WhatsApp Business extension (its Inbox).
 * The in-app assistant for ERP users is AssistantPanel.tsx (floating button).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Bot, BookOpen, MessagesSquare, Copy, RefreshCw, Plus, Pencil, Trash2, Globe, FileText, HelpCircle, StickyNote, Send, UserRound, CheckCircle2, AlertTriangle, RotateCcw, ExternalLink } from 'lucide-react'
import { api } from '../../services/api'
import { Badge, Modal, Pagination, PAGE_SIZE, Segmented, errMsg, fmtDateTime } from '../travel/travelUi'

export type ChatTab = 'setup' | 'knowledge' | 'conversations'
const SECTIONS: { tab: ChatTab; label: string; icon: ReactNode }[] = [
  { tab: 'setup', label: 'Bot Setup', icon: <Bot size={13}/> }, { tab: 'knowledge', label: 'Knowledge', icon: <BookOpen size={13}/> },
  { tab: 'conversations', label: 'Conversations', icon: <MessagesSquare size={13}/> },
]

type Settings = {
  botName: string; greeting: string; instructions: string; colour: string; websiteOn: boolean; allowedDomains: string; useProducts: boolean; showStock: boolean
  useTravel: boolean; captureLeads: boolean; takeBookings: boolean; handoffEmail: string; assistantOn: boolean
  widget: { key: string; snippet: string }
}
type Status = { configured: boolean; model: string; usage: { month: string; messages: number; limit: number; tokensIn: number; tokensOut: number } }
type Know = { id: number; kind: 'faq' | 'note' | 'page' | 'file'; title: string; content: string; url: string; active: boolean; status: 'Ready' | 'Error'; error: string; chars: number; chunks: number; fetchedAt: string | null; updatedAt: string }
type Conv = { id: number; channel: 'website'; visitorKey: string; name: string; email: string; phone: string; leadId: number | null; status: 'Bot' | 'Human' | 'Closed'; page: string; summary: string; unread: number; lastMessageAt: string; messages: number }
type ChatMsg = { id: number; role: 'user' | 'assistant' | 'staff' | 'system'; content: string; author: string; createdAt: string }

type Props = { canAdmin: boolean; canReply: boolean; travelOn: boolean; activeTab?: ChatTab; onTabChange?: (t: ChatTab) => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function ChatbotPage({ canAdmin, canReply, travelOn, activeTab, onTabChange, onSuccess, onError }: Props) {
  const [ownTab, setOwnTab] = useState<ChatTab>('setup')
  const tab = activeTab ?? ownTab
  const setTab = (t: ChatTab) => { setOwnTab(t); onTabChange?.(t) }
  const [settings, setSettings] = useState<Settings | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [waiting, setWaiting] = useState(0)
  const loadAll = () => Promise.all([api.get<Settings>('/ai/settings'), api.get<Status>('/ai/status')])
    .then(([s, st]) => { setSettings(s); setStatus(st) }).catch(e => onError(errMsg(e, 'Could not load the chatbot')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadAll() }, [])
  useEffect(() => {
    if (!canReply) return
    const f = () => api.get<Conv[]>('/ai/conversations').then(l => setWaiting(l.filter(c => c.status === 'Human' && c.unread > 0).length)).catch(() => {})
    void f(); const id = setInterval(f, 30000); return () => clearInterval(id)
  }, [canReply])

  return (
    <div className="coa-page">
      <div className="coa-tab-nav" style={{ alignItems: 'center' }}>
        {SECTIONS.filter(s => s.tab !== 'conversations' || canReply).map(s => (
          <button key={s.tab} className={`coa-tab-btn${tab === s.tab ? ' active' : ''}`} onClick={() => setTab(s.tab)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {s.icon} {s.label}
            {s.tab === 'conversations' && waiting > 0 && <span className="tab-count-badge tab-count-amber">{waiting}</span>}
          </button>
        ))}
      </div>
      {status && !status.configured && (
        <div className="ec-alert"><AlertTriangle size={15}/><span><b>AI is not set up on this server.</b> The platform administrator must set ANTHROPIC_API_KEY — until then the bot can't reply.</span></div>
      )}
      {!settings ? <p className="coa-empty-row">Loading…</p> : <>
        {tab === 'setup' && <Setup s={settings} status={status} canAdmin={canAdmin} travelOn={travelOn} onSaved={s => { setSettings(s); onSuccess('Chatbot settings saved') }} reload={loadAll} onError={onError} onSuccess={onSuccess}/>}
        {tab === 'knowledge' && <Knowledge canAdmin={canAdmin} onError={onError} onSuccess={onSuccess}/>}
        {tab === 'conversations' && canReply && <Conversations onError={onError} onSuccess={onSuccess}/>}
      </>}
    </div>
  )
}

// ── Setup ─────────────────────────────────────────────────────────────────────
function Setup({ s, status, canAdmin, travelOn, onSaved, reload, onError, onSuccess }: { s: Settings; status: Status | null; canAdmin: boolean; travelOn: boolean; onSaved: (s: Settings) => void; reload: () => Promise<void>; onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [f, setF] = useState(s)
  const [saving, setSaving] = useState(false)
  useEffect(() => setF(s), [s])
  const save = async () => {
    setSaving(true)
    try { onSaved(await api.put<Settings>('/ai/settings', f)) } catch (e) { onError(errMsg(e, 'Could not save')) } finally { setSaving(false) }
  }
  const dirty = JSON.stringify(f) !== JSON.stringify(s)
  const pct = status ? Math.min(100, Math.round((status.usage.messages / status.usage.limit) * 100)) : 0
  const chk = (k: keyof Settings, label: ReactNode, disabled = false) => (
    <label className="trv-check"><input type="checkbox" checked={!!f[k]} disabled={!canAdmin || disabled} onChange={e => setF({ ...f, [k]: e.target.checked })}/> {label}</label>
  )
  return (
    <div className="cb-setup">
      <div className="cb-col">
        <div className="cb-card">
          <b className="cb-h">The bot</b>
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            <label>Bot Name<input value={f.botName} disabled={!canAdmin} onChange={e => setF({ ...f, botName: e.target.value })}/></label>
            <label>Colour<div style={{ display: 'flex', gap: 6 }}><input type="color" value={f.colour} disabled={!canAdmin} onChange={e => setF({ ...f, colour: e.target.value })} style={{ width: 44, padding: 2 }}/><input value={f.colour} disabled={!canAdmin} onChange={e => setF({ ...f, colour: e.target.value })}/></div></label>
            <label className="coa-form-full">Greeting<input value={f.greeting} disabled={!canAdmin} onChange={e => setF({ ...f, greeting: e.target.value })}/></label>
            <label className="coa-form-full">Instructions for the bot <small style={{ fontWeight: 400, color: '#94a3b8' }}>tone, what to promote, what never to say</small>
              <textarea rows={4} value={f.instructions} disabled={!canAdmin} onChange={e => setF({ ...f, instructions: e.target.value })} placeholder={'e.g. Be warm and brief. Mention free delivery above ₹999.\nNever promise delivery dates — say the team will confirm.'}/></label>
          </div>
        </div>
        <div className="cb-card">
          <b className="cb-h">What it may use and do</b>
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            {chk('useProducts', 'Answer about products and prices')}
            {chk('showStock', 'Say whether products are in stock', !f.useProducts)}
            {chk('useTravel', <>Tour packages &amp; cab plans{!travelOn && <small style={{ color: '#94a3b8' }}> (Tours &amp; Travel not installed)</small>}</>, !travelOn)}
            {chk('takeBookings', 'Take tour / cab booking enquiries', !travelOn || !f.useTravel)}
            {chk('captureLeads', 'Collect name & phone as CRM leads')}
            {chk('assistantOn', 'In-app assistant for staff (✨ button)')}
            <label className="coa-form-full">Hand-off email <small style={{ fontWeight: 400, color: '#94a3b8' }}>when a visitor asks for a person (uses your email settings)</small>
              <input type="email" value={f.handoffEmail} disabled={!canAdmin} onChange={e => setF({ ...f, handoffEmail: e.target.value })} placeholder="sales@yourcompany.com"/></label>
          </div>
        </div>
        <div className="cb-card">
          <b className="cb-h"><Globe size={14}/> Website chat</b>
          <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
            {chk('websiteOn', 'Show the chat on my website')}
            <label>Allowed websites <small style={{ fontWeight: 400, color: '#94a3b8' }}>blank = any site; e.g. mycompany.com, shop.mycompany.com</small>
              <input value={f.allowedDomains} disabled={!canAdmin} onChange={e => setF({ ...f, allowedDomains: e.target.value })} placeholder="mycompany.com"/></label>
            <div>
              <span className="cb-lbl">Paste this just before &lt;/body&gt; on every page (WordPress: a header/footer plugin; Shopify: theme.liquid; Wix: Custom code)</span>
              <div className="cb-code"><code>{s.widget.snippet}</code><button type="button" className="coa-btn-edit" title="Copy" onClick={() => { void navigator.clipboard?.writeText(s.widget.snippet); onSuccess('Widget code copied') }}><Copy size={13}/></button></div>
              {canAdmin && <button type="button" className="cb-link" onClick={() => void api.post<Settings>('/ai/settings/rotate-widget-key', {}).then(() => reload()).then(() => onSuccess('New widget code — replace it on your website')).catch(e => onError(errMsg(e, 'Could not change the key')))}><RotateCcw size={11}/> Issue a new code (the old one stops working)</button>}
            </div>
          </div>
        </div>
        {canAdmin && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {dirty && <button className="coa-btn-outline" onClick={() => setF(s)} disabled={saving}>Undo changes</button>}
          <button className="coa-btn-primary" disabled={saving || !dirty} onClick={() => void save()}>{saving ? 'Saving…' : 'Save Settings'}</button>
        </div>}
      </div>
      <div className="cb-col">
        {status && <div className="cb-card">
          <b className="cb-h">This month</b>
          <div className="cb-usage"><div style={{ width: `${pct}%`, background: pct > 90 ? '#dc2626' : pct > 70 ? '#d97706' : f.colour }}/></div>
          <small style={{ color: '#64748b' }}>{status.usage.messages.toLocaleString('en-IN')} of {status.usage.limit.toLocaleString('en-IN')} AI replies used · model {status.model}</small>
        </div>}
        <TryIt colour={f.colour} botName={f.botName} greeting={f.greeting} canAdmin={canAdmin} unsaved={dirty} onError={onError}/>
      </div>
    </div>
  )
}

function TryIt({ colour, botName, greeting, canAdmin, unsaved, onError }: { colour: string; botName: string; greeting: string; canAdmin: boolean; unsaved: boolean; onError: (m: string) => void }) {
  const [msgs, setMsgs] = useState<{ role: 'user' | 'bot'; text: string }[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [msgs, busy])
  const send = async () => {
    const t = text.trim(); if (!t || busy) return
    setText(''); setMsgs(m => [...m, { role: 'user', text: t }]); setBusy(true)
    try { const r = await api.post<{ reply: string }>('/ai/test', { message: t }); setMsgs(m => [...m, { role: 'bot', text: r.reply }]) }
    catch (e) { onError(errMsg(e, 'The bot could not reply')) } finally { setBusy(false) }
  }
  return (
    <div className="cb-card cb-try">
      <div className="cb-try-head" style={{ background: colour }}><b>{botName}</b><small>Try it — this is what visitors see</small>
        {msgs.length > 0 && <button type="button" title="Start over" onClick={() => { setMsgs([]); void api.post('/ai/test', { reset: true }).catch(() => {}) }}><RotateCcw size={13}/></button>}</div>
      <div className="cb-try-msgs" ref={box}>
        <div className="cb-m bot">{greeting}</div>
        {msgs.map((m, i) => <div key={i} className={`cb-m ${m.role}`} style={m.role === 'user' ? { background: colour } : undefined}>{m.text}</div>)}
        {busy && <div className="cb-typing">{botName} is typing…</div>}
      </div>
      {canAdmin ? (
        <div className="cb-try-bar">
          <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void send() }} placeholder={unsaved ? 'Save settings first to test them…' : 'Ask something a customer would…'}/>
          <button type="button" disabled={busy || !text.trim()} style={{ background: colour }} onClick={() => void send()}><Send size={14}/></button>
        </div>
      ) : <p className="trv-help" style={{ padding: 10 }}>Only admins can test the bot.</p>}
    </div>
  )
}

// ── Knowledge ─────────────────────────────────────────────────────────────────
const KIND: Record<Know['kind'], { label: string; icon: ReactNode }> = {
  faq: { label: 'FAQ', icon: <HelpCircle size={13}/> }, note: { label: 'Note', icon: <StickyNote size={13}/> },
  page: { label: 'Web page', icon: <Globe size={13}/> }, file: { label: 'Document', icon: <FileText size={13}/> },
}
function Knowledge({ canAdmin, onError, onSuccess }: { canAdmin: boolean; onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [rows, setRows] = useState<Know[]>([])
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<'all' | Know['kind']>('all')
  const [page, setPage] = useState(1)
  const load = () => api.get<Know[]>('/ai/knowledge').then(setRows).catch(e => onError(errMsg(e, 'Could not load knowledge'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  useEffect(() => setPage(1), [view])
  const list = rows.filter(r => view === 'all' || r.kind === view)
  const [form, setForm] = useState<{ id: number | null; kind: Know['kind']; title: string; content: string; active: boolean } | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [del, setDel] = useState<Know | null>(null)
  const run = async (k: string, fn: () => Promise<string>) => { setBusy(k); try { onSuccess(await fn()); await load() } catch (e) { onError(errMsg(e, 'Something went wrong')) } finally { setBusy('') } }
  const readFile = (file: File) => {
    if (file.size > 2_000_000) { onError('That file is over 2 MB — paste the important part as a note instead.'); return }
    if (!/\.(txt|md|csv|html?|json)$/i.test(file.name)) { onError('Upload a text file (.txt, .md, .csv, .html). For PDF or Word, copy the text into a note.'); return }
    const r = new FileReader()
    r.onload = () => { let t = String(r.result ?? ''); if (/\.html?$/i.test(file.name)) t = new DOMParser().parseFromString(t, 'text/html').body.innerText; setForm({ id: null, kind: 'file', title: file.name.replace(/\.[^.]+$/, ''), content: t, active: true }) }
    r.readAsText(file)
  }
  const counts = useMemo(() => Object.fromEntries((['faq', 'note', 'page', 'file'] as const).map(k => [k, rows.filter(r => r.kind === k).length])), [rows])
  return (<>
    <div className="coa-toolbar">
      <Segmented value={view} onChange={setView} options={[{ key: 'all', label: 'All', count: rows.length }, { key: 'faq', label: 'FAQs', count: counts.faq }, { key: 'note', label: 'Notes', count: counts.note }, { key: 'page', label: 'Web pages', count: counts.page }, { key: 'file', label: 'Documents', count: counts.file }]}/>
      <span style={{ flex: 1 }}/>
      {canAdmin && <>
        <button className="coa-btn-outline" style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={() => setUrl('')}><Globe size={14}/> Add Web Page</button>
        <label className="coa-btn-outline cb-upload" style={{ flexShrink: 0 }}><FileText size={14}/> Upload Text File<input type="file" accept=".txt,.md,.csv,.html,.htm,.json" onChange={e => { const fl = e.target.files?.[0]; if (fl) readFile(fl); e.target.value = '' }}/></label>
        <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => setForm({ id: null, kind: 'faq', title: '', content: '', active: true })}><Plus size={14}/> Add FAQ / Note</button>
      </>}
    </div>
    <p className="trv-help" style={{ margin: 0 }}>FAQs and notes are always known to the bot. Web pages and documents are searched when a question needs them. Products{' '}and tour packages are read live — no need to copy them here.</p>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Type</th><th>Title / Question</th><th>Content</th><th style={{ textAlign: 'center' }}>Status</th>{canAdmin && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={5} className="coa-empty-row">{loading ? 'Loading…' : 'Nothing here yet — start with your 5–10 most common customer questions.'}</td></tr>}
          {list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(k => (
            <tr key={k.id} style={k.active ? undefined : { opacity: 0.55 }}>
              <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}><span className="cb-kind">{KIND[k.kind].icon} {KIND[k.kind].label}</span></td>
              <td style={{ fontWeight: 500, maxWidth: 260 }}>{k.title}{k.url && <div><a href={k.url} target="_blank" rel="noreferrer" className="cb-url"><ExternalLink size={10}/> {k.url.replace(/^https?:\/\//, '').slice(0, 50)}</a></div>}</td>
              <td style={{ fontSize: '0.78rem', color: '#475569', maxWidth: 380 }}><div className="cb-clip">{k.content}</div>{(k.kind === 'page' || k.kind === 'file') && <small style={{ color: '#94a3b8' }}>{k.chars.toLocaleString('en-IN')} characters · {k.chunks} parts{k.fetchedAt ? ` · read ${fmtDateTime(k.fetchedAt)}` : ''}</small>}</td>
              <td style={{ textAlign: 'center' }}>{k.status === 'Error' ? <span title={k.error}><Badge s="Error"/></span> : <Badge s={k.active ? 'Active' : 'Paused'}/>}</td>
              {canAdmin && <td className="coa-actions" style={{ justifyContent: 'center' }}>
                {k.kind === 'page' && <button className="coa-btn-edit" title="Read the page again" disabled={!!busy} onClick={() => void run(`r${k.id}`, async () => { await api.post(`/ai/knowledge/${k.id}/refresh`, {}); return `${k.title} refreshed` })}><RefreshCw size={13} className={busy === `r${k.id}` ? 'spin' : ''}/></button>}
                <button className="coa-btn-edit" title="Edit" onClick={() => setForm({ id: k.id, kind: k.kind, title: k.title, content: k.kind === 'page' ? '' : k.content, active: k.active })}><Pencil size={13}/></button>
                <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDel(k)}><Trash2 size={13}/></button>
              </td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination page={page} total={Math.max(1, Math.ceil(list.length / PAGE_SIZE))} count={list.length} noun="item" onPage={setPage}/>

    {form && (
      <Modal title={form.id ? `Edit ${KIND[form.kind].label}` : form.kind === 'file' ? 'Add Document' : 'Add FAQ or Note'} width={680} expandable onClose={() => !busy && setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)} disabled={!!busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={!!busy} onClick={() => void run('save', async () => {
          const body = { kind: form.kind, title: form.title, content: form.content, active: form.active }
          if (form.id) await api.put(`/ai/knowledge/${form.id}`, body); else await api.post('/ai/knowledge', body)
          setForm(null); return 'Knowledge saved — the bot uses it straight away'
        })}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
      </>}>
        {!form.id && form.kind !== 'file' && <Segmented value={form.kind as 'faq' | 'note'} onChange={k => setForm({ ...form, kind: k })} options={[{ key: 'faq', label: 'FAQ (question & answer)' }, { key: 'note', label: 'Note (any information)' }]}/>}
        <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr', marginTop: 10 }}>
          <label>{form.kind === 'faq' ? 'Question' : 'Title'}<input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder={form.kind === 'faq' ? 'Do you deliver outside Chennai?' : 'Return policy'}/></label>
          {form.kind !== 'page' && <label>{form.kind === 'faq' ? 'Answer' : 'Text'}<textarea rows={form.kind === 'file' ? 14 : 7} value={form.content} onChange={e => setForm({ ...form, content: e.target.value })}
            placeholder={form.kind === 'faq' ? 'Yes — across Tamil Nadu in 2–3 days and the rest of India in 4–6 days.' : 'Opening hours, address, policies, offers…'}/></label>}
          {form.kind === 'page' && <p className="trv-help">Web page text is read from the address; use Refresh to update it.</p>}
          <label className="trv-check"><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })}/> Active (the bot may use it)</label>
        </div>
      </Modal>
    )}
    {url !== null && (
      <Modal title="Add a Web Page" width={560} onClose={() => !busy && setUrl(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setUrl(null)} disabled={!!busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={!!busy || !url.trim()} onClick={() => void run('page', async () => {
          const r = await api.post<{ title: string; chunks: number }>('/ai/knowledge/page', { url: url.trim() })
          setUrl(null); return `Read “${r.title}” (${r.chunks} part${r.chunks === 1 ? '' : 's'})`
        })}>{busy === 'page' ? 'Reading…' : 'Read Page'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
          <label>Page address<input autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder="https://mycompany.com/faq"/></label>
        </div>
        <p className="trv-help">Good pages to add: FAQ, shipping &amp; returns, about us, services, pricing, contact. One page at a time; pages that need JavaScript to show text can't be read — copy their text into a note instead.</p>
      </Modal>
    )}
    {del && (
      <Modal title="Delete" width={400} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void run('del', async () => { await api.delete(`/ai/knowledge/${del.id}`); setDel(null); return 'Deleted' })}>Delete</button>
      </>}><p style={{ fontSize: '0.88rem', color: '#475569', marginTop: 0 }}>Delete <b>{del.title}</b>? The bot will stop using it.</p></Modal>
    )}
  </>)
}

// ── Conversations ─────────────────────────────────────────────────────────────
function Conversations({ onError, onSuccess }: { onError: (m: string) => void; onSuccess: (m: string) => void }) {
  const [rows, setRows] = useState<Conv[]>([])
  const [filter, setFilter] = useState('All')
  const [sel, setSel] = useState<number | null>(null)
  const [thread, setThread] = useState<{ conversation: Conv; messages: ChatMsg[] } | null>(null)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const load = () => api.get<Conv[]>('/ai/conversations').then(setRows).catch(e => onError(errMsg(e, 'Could not load conversations')))
  const open = (id: number) => api.get<{ conversation: Conv; messages: ChatMsg[] }>(`/ai/conversations/${id}`).then(t => { setThread(t); setRows(l => l.map(c => c.id === id ? { ...c, unread: 0 } : c)) }).catch(e => onError(errMsg(e, 'Could not open the chat')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  // Live-ish: refresh the list and the open thread every 8 s
  useEffect(() => {
    const id = setInterval(() => { void load(); if (sel) void open(sel) }, 8000)
    return () => clearInterval(id)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel])
  useEffect(() => { if (sel) void open(sel); else setThread(null) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel])
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [thread?.messages.length])
  const list = rows.filter(c => filter === 'All' || (filter === 'Waiting' ? c.status === 'Human' : c.status === filter))
  const act = async (fn: () => Promise<unknown>, msg: string) => { setBusy(true); try { await fn(); if (msg) onSuccess(msg); await load(); if (sel) await open(sel) } catch (e) { onError(errMsg(e, 'Could not update the chat')) } finally { setBusy(false) } }
  const c = thread?.conversation
  return (
    <div className="cb-inbox">
      <div className="cb-list">
        <div className="cb-list-tools">
          <select className="coa-filter-select" value={filter} onChange={e => setFilter(e.target.value)}><option value="All">All chats</option><option value="Waiting">Needs a person</option><option value="Bot">Bot answering</option><option value="Closed">Closed</option></select>
        </div>
        {list.length === 0 && <p className="coa-empty-row" style={{ padding: '2rem 1rem' }}>No conversations yet.</p>}
        {list.map(cv => (
          <button key={cv.id} type="button" className={`cb-conv${sel === cv.id ? ' on' : ''}${cv.status === 'Human' ? ' wait' : ''}`} onClick={() => setSel(cv.id)}>
            <span className="cb-ch website"><Globe size={12}/></span>
            <span className="cb-conv-main">
              <b>{cv.name || cv.phone || 'Website visitor'}{cv.unread > 0 && <i>{cv.unread}</i>}</b>
              <small>{cv.summary || '…'}</small>
              <small>{fmtDateTime(cv.lastMessageAt)} · {cv.status === 'Human' ? 'needs a person' : cv.status === 'Bot' ? 'bot' : 'closed'}{cv.leadId ? ' · lead saved' : ''}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="cb-thread">
        {!c ? <div className="cb-empty"><MessagesSquare size={26}/><span>Choose a conversation</span></div> : <>
          <div className="cb-thread-head">
            <div><b>{c.name || c.phone || 'Website visitor'}</b><small>{[c.phone, c.email].filter(Boolean).join(' · ') || c.page || 'website'}</small></div>
            <Badge s={c.status === 'Human' ? 'Needs a person' : c.status === 'Bot' ? 'Bot answering' : 'Closed'}/>
            {c.status !== 'Human' && c.status !== 'Closed' && <button className="coa-btn-outline" disabled={busy} onClick={() => void act(() => api.post(`/ai/conversations/${c.id}/status`, { status: 'Human' }), 'You took over — the bot is paused in this chat')}><UserRound size={13}/> Take over</button>}
            {c.status === 'Human' && <button className="coa-btn-outline" disabled={busy} onClick={() => void act(() => api.post(`/ai/conversations/${c.id}/status`, { status: 'Bot' }), 'Handed back to the bot')}><Bot size={13}/> Hand back to bot</button>}
            {c.status !== 'Closed' && <button className="coa-btn-outline" disabled={busy} onClick={() => void act(() => api.post(`/ai/conversations/${c.id}/status`, { status: 'Closed' }), 'Chat closed')}><CheckCircle2 size={13}/> Close</button>}
          </div>
          <div className="cb-thread-msgs" ref={box}>
            {thread!.messages.map(m => m.role === 'system'
              ? <div key={m.id} className="cb-sys">{m.content} · {fmtDateTime(m.createdAt)}</div>
              : <div key={m.id} className={`cb-m ${m.role === 'user' ? 'visitor' : m.role}`}>
                  <span className="cb-who">{m.role === 'user' ? (c.name || 'Visitor') : m.role === 'assistant' ? 'Bot' : m.author || 'Team'} · {fmtDateTime(m.createdAt)}</span>{m.content}
                </div>)}
          </div>
          {c.status !== 'Closed' && (
            <div className="cb-reply">
              <textarea rows={2} value={reply} onChange={e => setReply(e.target.value)} placeholder="Reply — the visitor sees it in the chat window"
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && reply.trim()) { e.preventDefault(); void act(() => api.post(`/ai/conversations/${c.id}/reply`, { text: reply }).then(() => setReply('')), '') } }}/>
              <button className="coa-btn-primary" disabled={busy || !reply.trim()} onClick={() => void act(() => api.post(`/ai/conversations/${c.id}/reply`, { text: reply }).then(() => setReply('')), '')}><Send size={14}/> Send</button>
            </div>
          )}
        </>}
      </div>
    </div>
  )
}
