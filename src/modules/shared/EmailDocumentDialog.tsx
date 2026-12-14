/**
 * "Email" dialog for any printable document: To / CC / Subject / Message, the document attached as
 * a self-contained HTML file, sent through the organisation's SMTP (Business Control → Email).
 * Shows a set-up prompt when email isn't configured, and the document's earlier sends.
 * With the WhatsApp Business extension installed, a second tab sends the same PDF on WhatsApp.
 */
import { useEffect, useState } from 'react'
import { Mail, Paperclip, Send, X, CheckCircle2, AlertTriangle, Clock, MessageCircle } from 'lucide-react'
import { attachmentName, mailLog, mailStatus, partyEmail, sendMail, type MailLogRow, type MailStatus } from '../../services/mailDoc'
import { useShellMaybe } from '../../contexts/ShellContext'
import WhatsAppDocPanel from '../whatsapp/WhatsAppDocPanel'
import { useFieldErrors, FieldError, EMAIL_RE } from './fieldErrors'

export type EmailDocumentProps = {
  /** e.g. 'Tax Invoice', 'Purchase Order' — used in the subject and file name */
  title: string
  docType: string
  docNo: string
  /** Recipient: an address, or a customer / vendor whose email is looked up */
  to?: string
  party?: { kind: 'customer' | 'vendor'; name: string }
  companyName: string
  /** Extra line for the default message, e.g. "dated 08-12-2026 for ₹ 2,950.00" */
  summary?: string
  /** Builds the attachment when Send is pressed (null = send without one) */
  getAttachmentHtml: () => string | null
  onClose: () => void
  onSent?: (message: string) => void
}

export default function EmailDocumentDialog({ title, docType, docNo, to: toProp, party, companyName, summary, getAttachmentHtml, onClose, onSent }: EmailDocumentProps) {
  const docLabel = `${title}${docNo ? ` ${docNo}` : ''}`
  const [status, setStatus] = useState<MailStatus | null>(null)
  const [to, setTo] = useState(toProp ?? '')
  const [cc, setCc] = useState('')
  const [subject, setSubject] = useState(`${docLabel}${companyName ? ` from ${companyName}` : ''}`)
  const [message, setMessage] = useState(
    `Dear ${party?.name || 'Sir/Madam'},\n\nPlease find attached ${docLabel}${summary ? ` ${summary}` : ''}.\n\nFor any questions, simply reply to this email.\n\nRegards,\n${companyName || ''}`.trim())
  const [history, setHistory] = useState<MailLogRow[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const fe = useFieldErrors({ to, cc, subject })
  const [done, setDone] = useState('')

  useEffect(() => {
    mailStatus().then(setStatus).catch(() => setStatus({ ready: false, fromEmail: '', fromName: '' }))
    if (docNo) mailLog(docType, docNo).then(setHistory).catch(() => {})
    if (!toProp && party?.name) partyEmail(party.kind, party.name).then(e => { if (e) setTo(t => t || e) })
  }, [docType, docNo, toProp, party?.kind, party?.name])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sending) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, sending])

  const waOn = !!useShellMaybe()?.moduleAccess?.whatsapp
  const [channel, setChannel] = useState<'email' | 'whatsapp'>('email')
  const filename = attachmentName(docLabel)
  const badAddress = (list: string) => list.split(/[,;]/).map(x => x.trim()).filter(Boolean).find(x => !EMAIL_RE.test(x))
  const send = async () => {
    if (sending) return
    setError('')
    const badTo = badAddress(to), badCc = badAddress(cc)
    if (!fe.validate({
      to:      !to.trim() ? 'Enter the recipient email address.' : !!badTo && `"${badTo}" is not a valid email address.`,
      cc:      !!badCc && `"${badCc}" is not a valid email address.`,
      subject: !subject.trim() && 'Enter a subject.',
    })) return
    setSending(true)
    try {
      const html = getAttachmentHtml()
      const r = await sendMail({ to, cc, subject, message, docType, docNo, attachment: html ? { filename, html } : undefined })
      setDone(r.message)
      onSent?.(r.message)
      setTimeout(onClose, 1400)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the email')
      if (docNo) mailLog(docType, docNo).then(setHistory).catch(() => {})
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="coa-modal-overlay mail-overlay" onMouseDown={e => { if (e.target === e.currentTarget && !sending) onClose() }}>
      <div className="coa-modal mail-modal" role="dialog" aria-modal="true" aria-label={`${channel === 'whatsapp' ? 'WhatsApp' : 'Email'} ${docLabel}`}>
        <div className="coa-modal-header">
          <h4 className="coa-form-title">{channel === 'whatsapp' ? <MessageCircle size={16}/> : <Mail size={16}/>} {channel === 'whatsapp' ? 'Send' : 'Email'} {docLabel}</h4>
          <button type="button" className="coa-modal-close" onClick={onClose} disabled={sending} aria-label="Close"><X size={15}/></button>
        </div>
        {waOn && (
          <div className="mail-channels" role="tablist">
            <button type="button" role="tab" aria-selected={channel === 'email'} className={channel === 'email' ? 'on' : ''} onClick={() => setChannel('email')} disabled={sending}><Mail size={13}/> Email</button>
            <button type="button" role="tab" aria-selected={channel === 'whatsapp'} className={channel === 'whatsapp' ? 'on wa' : 'wa'} onClick={() => setChannel('whatsapp')} disabled={sending}><MessageCircle size={13}/> WhatsApp</button>
          </div>
        )}

        {channel === 'whatsapp' ? (
          <WhatsAppDocPanel title={title} docNo={docNo} party={party} companyName={companyName} summary={summary} getAttachmentHtml={getAttachmentHtml} onClose={onClose} onSent={onSent}/>
        ) : <>
        <div className="coa-modal-body mail-body">
          {status && !status.ready ? (
            <div className="mail-setup">
              <AlertTriangle size={18}/>
              <div>
                <b>Email is not set up yet</b>
                <p>Add your company's mail server (SMTP) once in <b>Business Control → Email</b>, then send documents straight from here.</p>
                <a className="coa-btn-primary mail-setup-link" href="/email">Set up email</a>
              </div>
            </div>
          ) : done ? (
            <div className="mail-done"><CheckCircle2 size={20}/> {done}</div>
          ) : (
            <>
              {status && <div className="mail-from">From <b>{status.fromName ? `${status.fromName} <${status.fromEmail}>` : status.fromEmail}</b></div>}
              <label className="mail-field">To
                <input maxLength={500} className={fe.cls('to')} value={to} onChange={e => setTo(e.target.value)} placeholder="customer@example.com (separate several with commas)" autoFocus disabled={sending}/>
              <FieldError msg={fe.errors.to}/></label>
              <label className="mail-field">CC
                <input maxLength={500} className={fe.cls('cc')} value={cc} onChange={e => setCc(e.target.value)} placeholder="optional" disabled={sending}/>
              <FieldError msg={fe.errors.cc}/></label>
              <label className="mail-field">Subject
                <input className={fe.cls('subject')} value={subject} onChange={e => setSubject(e.target.value)} maxLength={200} disabled={sending}/>
              <FieldError msg={fe.errors.subject}/></label>
              <label className="mail-field">Message
                <textarea rows={7} value={message} onChange={e => setMessage(e.target.value)} maxLength={5000} disabled={sending}/>
              </label>
              <div className="mail-attachment"><Paperclip size={13}/> {filename.replace(/\.html$/, '.pdf')}<span>PDF · A4, exactly as printed</span></div>
              {error && <div className="mail-error">{error}</div>}
              {history.length > 0 && (
                <div className="mail-history">
                  <div className="mail-history-title"><Clock size={12}/> Sent before</div>
                  {history.slice(0, 3).map(h => (
                    <div key={h.id} className={`mail-history-row ${h.status === 'Sent' ? 'ok' : 'bad'}`}>
                      <span>{new Date(h.sentAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                      <span className="mail-history-to">{h.toAddrs}</span>
                      <span>{h.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {status?.ready && !done && (
          <div className="coa-modal-footer">
            <button type="button" className="coa-btn-outline" onClick={onClose} disabled={sending}>Cancel</button>
            <button type="button" className="coa-btn-primary mail-send-btn" onClick={() => void send()} disabled={sending}>
              <Send size={13}/> {sending ? 'Sending…' : 'Send'}
            </button>
          </div>
        )}
        </>}
      </div>
    </div>
  )
}
