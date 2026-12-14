/**
 * "WhatsApp" side of the document dialog (EmailDocumentDialog): sends the printed document as a
 * PDF to the customer's WhatsApp. Shows up front whether it goes directly (customer wrote in the
 * last 24 h) or through the approved "document" template.
 */
import { useEffect, useState } from 'react'
import { Send, CheckCircle2, AlertTriangle, FileText, Info } from 'lucide-react'
import { api } from '../../services/api'
import PhoneInput from '../shared/PhoneInput'

type Window = { valid: boolean; open?: boolean; optedOut?: boolean; documentTemplate?: { id: number; name: string } | null; connected?: boolean }
type Props = {
  title: string; docNo: string; party?: { kind: 'customer' | 'vendor'; name: string }; companyName: string; summary?: string
  getAttachmentHtml: () => string | null; onClose: () => void; onSent?: (m: string) => void
}

/** Phone of a customer / vendor by name (for the default number) */
async function partyPhone(kind: 'customer' | 'vendor', name: string): Promise<string> {
  try {
    const r = await api.get<{ name: string; phone?: string }[] | { data: { name: string; phone?: string }[] }>(`/${kind === 'customer' ? 'customers' : 'vendors'}?search=${encodeURIComponent(name)}`)
    const list = Array.isArray(r) ? r : r.data
    return list.find(x => x.name.toLowerCase() === name.toLowerCase())?.phone ?? ''
  } catch { return '' }
}

export default function WhatsAppDocPanel({ title, docNo, party, companyName, summary, getAttachmentHtml, onClose, onSent }: Props) {
  const label = `${title}${docNo ? ` ${docNo}` : ''}`
  const [phone, setPhone] = useState('')
  const [message, setMessage] = useState(`Dear ${party?.name || 'Sir/Madam'}, please find attached ${label}${summary ? ` ${summary}` : ''}. — ${companyName}`)
  const [win, setWin] = useState<Window | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  useEffect(() => { if (party?.name) void partyPhone(party.kind, party.name).then(p => setPhone(x => x || p)) }, [party?.kind, party?.name])
  useEffect(() => {
    setWin(null)
    if (phone.replace(/\D/g, '').length < 10) return
    const t = setTimeout(() => api.get<Window>(`/whatsapp/window?phone=${encodeURIComponent(phone)}`).then(setWin).catch(() => setWin(null)), 350)
    return () => clearTimeout(t)
  }, [phone])

  const canSend = !!win?.valid && win.connected && !win.optedOut && (win.open || !!win.documentTemplate)
  const send = async () => {
    setError('')
    const html = getAttachmentHtml()
    if (!html) { setError('Nothing to send.'); return }
    setSending(true)
    try {
      const r = await api.post<{ via: string }>('/whatsapp/send-document', { to: phone, name: party?.name ?? '', html, title, docNo, message })
      const msg = `${label} sent on WhatsApp${r.via === 'template' ? ' (template)' : ''}`
      setDone(msg); onSent?.(msg); setTimeout(onClose, 1400)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send on WhatsApp') } finally { setSending(false) }
  }

  if (done) return <div className="coa-modal-body mail-body"><div className="mail-done"><CheckCircle2 size={20}/> {done}</div></div>
  return (<>
    <div className="coa-modal-body mail-body">
      <label className="mail-field">WhatsApp number
        <PhoneInput value={phone} onChange={e => setPhone(e.target.value)} autoFocus disabled={sending}/>
      </label>
      {win && !win.connected && <div className="mail-error"><AlertTriangle size={13}/> WhatsApp is not connected — WhatsApp → Settings.</div>}
      {win?.connected && !win.valid && <div className="mail-error">That doesn't look like a mobile number.</div>}
      {win?.connected && win.valid && (
        win.optedOut ? <div className="mail-error">This customer opted out of WhatsApp messages (sent STOP).</div>
        : win.open ? <div className="wa-hint ok"><Info size={13}/> The customer wrote in the last 24 hours — the PDF goes directly with your message.</div>
        : win.documentTemplate ? <div className="wa-hint"><Info size={13}/> Sent with your approved template <b>{win.documentTemplate.name}</b> (WhatsApp rule: no free messages 24 h after the customer last wrote). Your message below is not used.</div>
        : <div className="mail-error">The customer hasn't messaged you in 24 hours, and no “document” template is approved yet (WhatsApp → Templates → starter template <b>document_share</b> → Submit).</div>
      )}
      <label className="mail-field">Message
        <textarea rows={5} value={message} onChange={e => setMessage(e.target.value)} maxLength={1000} disabled={sending || (!!win && !win.open && !!win.documentTemplate)}/>
      </label>
      <div className="mail-attachment"><FileText size={13}/> {label.replace(/[^\w .()&-]+/g, '-')}.pdf<span>PDF · A4, exactly as printed</span></div>
      {error && <div className="mail-error">{error}</div>}
    </div>
    <div className="coa-modal-footer">
      <button type="button" className="coa-btn-outline" onClick={onClose} disabled={sending}>Cancel</button>
      <button type="button" className="coa-btn-primary wa-send-btn" onClick={() => void send()} disabled={sending || !canSend}><Send size={13}/> {sending ? 'Sending…' : 'Send on WhatsApp'}</button>
    </div>
  </>)
}
