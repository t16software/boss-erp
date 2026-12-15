/**
 * Before a sales / purchase document is marked "Sent": has it actually been emailed?
 * The document's email history (mail log, GET /api/mail/log) is checked; when nothing went out,
 * the user chooses — email it now, mark it Sent anyway (sent another way), or cancel.
 *
 *   const sentCheck = useSentMailCheck()
 *   const choice = await sentCheck.check('proposal', 'PRP-0001', 'Proposal PRP-0001', 'customer')
 *   …
 *   {sentCheck.prompt}
 */
import { useEffect, useState } from 'react'
import { Mail, Send, X } from 'lucide-react'
import { mailLog } from '../../services/mailDoc'

/** mark = set the status to Sent · email = email it first, Sent once the email goes · cancel = leave the status */
export type SentChoice = 'mark' | 'email' | 'cancel'

type Ask = { label: string; party: 'customer' | 'vendor'; resolve: (c: SentChoice) => void }

export function useSentMailCheck() {
  const [ask, setAsk] = useState<Ask | null>(null)

  /** 'mark' at once when the document has a delivered email; otherwise asks. A new document (no number yet) always asks. */
  const check = async (docType: string, docNo: string | undefined, label: string, party: 'customer' | 'vendor'): Promise<SentChoice> => {
    if (docNo) {
      try {
        const log = await mailLog(docType, docNo)
        if (log.some(r => r.status === 'Sent')) return 'mark'
      } catch { /* history unavailable — ask */ }
    }
    return new Promise<SentChoice>(resolve => setAsk({ label, party, resolve }))
  }

  const answer = (c: SentChoice) => { ask?.resolve(c); setAsk(null) }

  useEffect(() => {
    if (!ask) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { ask.resolve('cancel'); setAsk(null) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ask])

  const prompt = ask && (
    <div className="coa-modal-overlay" onClick={() => answer('cancel')}>
      <div className="coa-modal" style={{ width: 'min(460px, 95vw)' }} role="dialog" aria-modal="true" aria-label="Not emailed yet" onClick={e => e.stopPropagation()}>
        <div className="coa-modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Mail size={15}/> Not emailed yet</span>
          <button className="coa-modal-close" onClick={() => answer('cancel')} aria-label="Close"><X size={16}/></button>
        </div>
        <div className="coa-modal-body">
          <p style={{ margin: 0 }}>
            No email has been sent for <b>{ask.label}</b>, so the {ask.party} may not have received it.
          </p>
          <p style={{ margin: '0.6rem 0 0', color: '#64748b', fontSize: '0.82rem' }}>
            <b>Email now</b> opens the document with the email form; it is marked Sent once the email goes.
            If you sent it another way (by hand, WhatsApp, courier), mark it Sent without an email.
          </p>
        </div>
        <div className="coa-modal-footer">
          <button className="coa-btn-outline" onClick={() => answer('cancel')}>Cancel</button>
          <button className="coa-btn-outline" onClick={() => answer('mark')}>Mark Sent without email</button>
          <button className="coa-btn-primary" onClick={() => answer('email')} autoFocus><Send size={14}/> Email now</button>
        </div>
      </div>
    </div>
  )

  return { check, prompt }
}
