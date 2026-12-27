/**
 * Record payment — asked when a document is marked Paid (sales / purchase invoice) or Settled (credit / debit note
 * refund): which cash or bank account the money went through, and when. The server books the receipt / payment
 * on that account (lib/sales-effects.ts moneyAccount); nothing chosen there would mean Cash in Hand.
 *
 *   const pay = usePaymentPrompt()
 *   const p = await pay.ask({ endpoint: '/sales-flow/invoices', direction: 'in', docNo, amount, docDate })
 *   if (!p) return                        // cancelled — the status is not changed
 *   api.put(…, { ...doc, status: 'Paid', ...p })   // p = { paidAccount, paidDate }
 *   {pay.dialog}
 */
import { useEffect, useRef, useState } from 'react'
import { Landmark, Wallet } from 'lucide-react'
import { api } from '../../services/api'
import { Modal, errMsg } from '../travel/travelUi'

type Account = { code: string; name: string; isDefault: boolean; cash: boolean }
export type PaymentChoice = { paidAccount: string; paidDate: string }
type Ask = {
  /** The document list's API path — its /payment-accounts lists the cash and bank accounts */
  endpoint: string
  /** in: money received (invoice paid by a customer, refund from a vendor); out: money paid out */
  direction: 'in' | 'out'
  docNo: string; amount: number; docDate: string
  /** Heading, e.g. "Record payment received" */
  title?: string
}
const REMEMBER = 'boss.paymentAccount'
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const inr = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function PaymentDialog({ ask, onDone }: { ask: Ask; onDone: (p: PaymentChoice | null) => void }) {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [account, setAccount] = useState('')
  const today = localToday()
  const [date, setDate] = useState(today)
  const [error, setError] = useState('')
  useEffect(() => {
    api.get<Account[]>(`${ask.endpoint}/payment-accounts`).then(list => {
      setAccounts(list)
      let last = ''
      try { last = localStorage.getItem(`${REMEMBER}.${ask.direction}`) ?? '' } catch { /* private mode */ }
      // Last one used for this kind of payment, else cash in hand, else the default bank account
      setAccount((list.find(a => a.code === last) ?? list.find(a => a.cash) ?? list.find(a => a.isDefault) ?? list[0])?.code ?? '')
    }).catch(e => { setAccounts([]); setError(errMsg(e, 'Could not load the cash and bank accounts.')) })
  }, [ask.endpoint, ask.direction])

  const minDate = String(ask.docDate ?? '').slice(0, 10)
  const save = () => {
    if (!account) { setError('Choose the cash or bank account.'); return }
    if (!date || date > today) { setError('The payment date can\'t be in the future.'); return }
    if (minDate && date < minDate) { setError(`The payment date can't be before the document date (${minDate}).`); return }
    try { localStorage.setItem(`${REMEMBER}.${ask.direction}`, account) } catch { /* private mode */ }
    onDone({ paidAccount: account, paidDate: date })
  }
  const inMoney = ask.direction === 'in'
  return (
    <Modal title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Wallet size={17}/> {ask.title ?? (inMoney ? 'Record payment received' : 'Record payment made')}</span>}
      width={440} zIndex={1300} onClose={() => onDone(null)}
      footer={<>
        <button type="button" className="coa-btn-outline" onClick={() => onDone(null)}>Cancel</button>
        <button type="button" className="coa-btn-primary" onClick={save} disabled={!accounts?.length}>{inMoney ? 'Record receipt' : 'Record payment'}</button>
      </>}>
      <p className="rp-summary"><b>{ask.docNo}</b><span>{inr(ask.amount)}</span></p>
      <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
        <label>{inMoney ? 'Received in' : 'Paid from'} <span className="req">*</span>
          {accounts === null ? <span className="rp-loading">Loading accounts…</span> : (
            <select className="coa-input" value={account} onChange={e => setAccount(e.target.value)} aria-label={inMoney ? 'Received in' : 'Paid from'}>
              {accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}{a.isDefault ? ' (default bank)' : ''}</option>)}
            </select>
          )}
          <small className="rp-hint">{accounts?.find(a => a.code === account)?.cash ? <><Wallet size={12}/> Cash</> : <><Landmark size={12}/> Bank — card, UPI, transfer or cheque</>}</small>
        </label>
        <label>Date <span className="req">*</span>
          <input type="date" className="coa-input" value={date} min={minDate || undefined} max={today} onChange={e => setDate(e.target.value)} aria-label="Payment date"/>
        </label>
      </div>
      {error && <p className="field-error" role="alert" style={{ marginTop: '0.5rem' }}>{error}</p>}
    </Modal>
  )
}

/**
 * "Paid from" inside a form (a fleet expense, a service with a cost): the cash and bank accounts from
 * `${endpoint}/payment-accounts`; starts on the last one used here, else cash in hand.
 */
export function PaymentAccountSelect({ endpoint, value, onChange, label = 'Paid from', remember = 'out' }: {
  endpoint: string; value: string; onChange: (code: string) => void; label?: string; remember?: string
}) {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const pick = useRef(onChange)
  useEffect(() => { pick.current = onChange })
  useEffect(() => {
    api.get<Account[]>(`${endpoint}/payment-accounts`).then(list => {
      setAccounts(list)
      if (value && list.some(a => a.code === value)) return
      let last = ''
      try { last = localStorage.getItem(`${REMEMBER}.${remember}`) ?? '' } catch { /* private mode */ }
      const first = (list.find(a => a.code === last) ?? list.find(a => a.cash) ?? list[0])?.code
      if (first) pick.current(first)
    }).catch(() => setAccounts([]))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint])
  return (
    <label>{label}
      <select value={value} onChange={e => { onChange(e.target.value); try { localStorage.setItem(`${REMEMBER}.${remember}`, e.target.value) } catch { /* private mode */ } }} aria-label={label} disabled={!accounts?.length}>
        {accounts === null && <option value="">Loading…</option>}
        {accounts?.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
      </select>
    </label>
  )
}

/** Ask for the account and date; resolves null when cancelled */
export function usePaymentPrompt() {
  const [ask, setAsk] = useState<Ask | null>(null)
  const resolver = useRef<((p: PaymentChoice | null) => void) | null>(null)
  return {
    ask: (a: Ask) => new Promise<PaymentChoice | null>(resolve => { resolver.current?.(null); resolver.current = resolve; setAsk(a) }),
    dialog: ask ? <PaymentDialog ask={ask} onDone={p => { resolver.current?.(p); resolver.current = null; setAsk(null) }}/> : null,
  }
}
