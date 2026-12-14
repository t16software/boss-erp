/**
 * In-app AI assistant: a floating ✨ button opening a chat drawer. Answers questions about the
 * organisation's own data with read-only tools (server: lib/ai/assistant.ts), within the user's
 * permissions. The conversation lives in this tab (sessionStorage), not on the server.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Sparkles, X, Send, RotateCcw } from 'lucide-react'
import { api } from '../../services/api'

type M = { role: 'user' | 'assistant'; content: string; error?: boolean }
const KEY = 'boss_assistant_chat'
const SUGGEST = ['How were sales this month?', 'Which invoices are overdue?', 'What stock is running low?', 'Top 5 customers this year', 'Cash and bank balances']

/** Small, safe formatter: **bold**, bullet lines and pipe tables — text only, no HTML injection */
function Rich({ text }: { text: string }) {
  const lines = text.split('\n')
  const out: ReactNode[] = []
  const bold = (s: string, k: string | number) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => p.startsWith('**') && p.endsWith('**') ? <b key={`${k}-${i}`}>{p.slice(2, -2)}</b> : <span key={`${k}-${i}`}>{p}</span>)
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows: string[][] = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().slice(1, -1).split('|').map(c => c.trim()))
        i++
      }
      i--
      out.push(<table key={i} className="as-table"><tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => ri === 0 ? <th key={ci}>{bold(c, ci)}</th> : <td key={ci}>{bold(c, ci)}</td>)}</tr>)}</tbody></table>)
    } else if (/^\s*[-*•]\s+/.test(l)) out.push(<div key={i} className="as-li">• {bold(l.replace(/^\s*[-*•]\s+/, ''), i)}</div>)
    else if (/^#{1,4}\s/.test(l)) out.push(<div key={i} className="as-h">{bold(l.replace(/^#+\s/, ''), i)}</div>)
    else out.push(<div key={i} style={l.trim() ? undefined : { height: 6 }}>{bold(l, i)}</div>)
  }
  return <>{out}</>
}

export default function AssistantPanel({ userName }: { userName: string }) {
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState<M[]>(() => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') } catch { return [] } })
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-40))) } catch { /* private mode */ } }, [msgs])
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [msgs, busy, open])
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 60) }, [open])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); setOpen(o => !o) } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])

  const ask = async (q: string) => {
    const t = q.trim(); if (!t || busy) return
    const next: M[] = [...msgs.filter(m => !m.error), { role: 'user', content: t }]
    setMsgs(next); setText(''); setBusy(true)
    try {
      const r = await api.post<{ reply: string }>('/ai/assistant', { messages: next.map(({ role, content }) => ({ role, content })) })
      setMsgs(m => [...m, { role: 'assistant', content: r.reply }])
    } catch (e) { setMsgs(m => [...m, { role: 'assistant', content: e instanceof Error ? e.message : 'Something went wrong.', error: true }]) }
    finally { setBusy(false) }
  }

  return (<>
    <button type="button" className={`as-fab${open ? ' on' : ''}`} title="Ask AI (Ctrl+J)" onClick={() => setOpen(o => !o)}><Sparkles size={20}/></button>
    {open && (
      <div className="as-panel" role="dialog" aria-label="AI assistant">
        <div className="as-head">
          <Sparkles size={16}/><b>Ask BOSS AI</b><small>read-only · your data</small>
          {msgs.length > 0 && <button type="button" title="New chat" onClick={() => setMsgs([])}><RotateCcw size={14}/></button>}
          <button type="button" title="Close (Esc)" onClick={() => setOpen(false)}><X size={16}/></button>
        </div>
        <div className="as-msgs" ref={box}>
          {msgs.length === 0 && (
            <div className="as-hello">
              <b>Hi {userName.split(' ')[0]} 👋</b>
              <span>Ask about sales, invoices, stock, customers, cash or bookings. I only read your data — I can't change anything.</span>
              <div className="as-sugg">{SUGGEST.map(s => <button key={s} type="button" onClick={() => void ask(s)}>{s}</button>)}</div>
            </div>
          )}
          {msgs.map((m, i) => <div key={i} className={`as-m ${m.role}${m.error ? ' err' : ''}`}>{m.role === 'assistant' ? <Rich text={m.content}/> : m.content}</div>)}
          {busy && <div className="as-typing"><span/><span/><span/></div>}
        </div>
        <div className="as-bar">
          <textarea maxLength={2000} ref={input} rows={1} value={text} placeholder="Ask a question…" onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(text) } }}/>
          <button type="button" disabled={busy || !text.trim()} onClick={() => void ask(text)}><Send size={15}/></button>
        </div>
      </div>
    )}
  </>)
}
