/**
 * Pay a BOSS Cloud bill (Business Control → Billing & Plan): UPI (QR with the amount and bill number filled in, or
 * "Pay with UPI app" on a phone) or bank transfer to BOSS's own account (Billing & Plan → "Where organisations pay you",
 * never an organisation's Bank Accounts) — then "I've paid" with the UTR / transaction reference (and a screenshot if
 * wanted). The bill shows "Verifying" until the platform confirms the money arrived (routes/billing.ts); a rejected
 * payment comes back as Due with the reason.
 */
import { useState } from 'react'
import { Check, Copy, CreditCard, Smartphone, Landmark, Upload, X, ShieldCheck, Info } from 'lucide-react'
import { api } from '../../services/api'
import { localToday } from '../../services/dates'

export type BillingInvoice = {
  id: number
  invoiceNo: string
  period: string
  dueDate: string
  amount: number
  currency: string
  status: 'Due' | 'Submitted' | 'Paid' | 'Cancelled'
  paidAt: string | null
  planName?: string
  reference?: string
  claimMethod?: string
  claimRef?: string
  claimDate?: string | null
  claimAmount?: number | null
  claimNote?: string
  claimedAt?: string | null
  rejectReason?: string
  hasProof?: boolean
}
/** Where to pay BOSS (GET /billing/pay-to) */
export type PayTo = { payee: string; note?: string; accounts: { bankName: string; branchName: string; accountName: string; accountNo: string; ifsc: string; upiId: string }[] }

const METHODS = ['UPI', 'Bank transfer', 'Cheque', 'Cash', 'Other'] as const
const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
const upiUrl = (vpa: string, payee: string, amount: number, note: string) =>
  `upi://pay?${new URLSearchParams({ pa: vpa, pn: payee, am: Number(amount).toFixed(2), cu: 'INR', tn: note }).toString()}`
const fmtDay = (d?: string | null) => d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''

function CopyBtn({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button type="button" className={`pb-copy${done ? ' done' : ''}`} aria-label={`Copy ${label}`} title={`Copy ${label}`}
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }).catch(() => {}) }}>
      {done ? <><Check size={13}/> Copied</> : <><Copy size={13}/> Copy</>}
    </button>
  )
}
/** One "label — value [Copy]" line */
function Row({ label, value, copy, mono }: { label: string; value: string; copy?: boolean; mono?: boolean }) {
  if (!value) return null
  return (
    <div className="pb-row">
      <span className="pb-row-label">{label}</span>
      <span className={`pb-row-value${mono ? ' mono' : ''}`}>{value}</span>
      {copy ? <CopyBtn text={value} label={label}/> : <span/>}
    </div>
  )
}

export default function PayBillDialog({ bill, payTo, canReport, onClose, onSubmitted }: {
  bill: BillingInvoice
  payTo: PayTo | null
  /** Admin / Finance Manager — may report the payment */
  canReport: boolean
  onClose: () => void
  onSubmitted: (b: BillingInvoice) => void
}) {
  const [step, setStep] = useState<'pay' | 'report'>(bill.status === 'Submitted' ? 'report' : 'pay')
  const acc = payTo?.accounts[0]
  const payee = payTo?.payee || 'BOSS Cloud'
  // Not chosen yet → UPI when BOSS takes UPI (decided once the payment details have loaded)
  const [picked, setMethod] = useState<typeof METHODS[number] | null>((bill.claimMethod as typeof METHODS[number]) || null)
  const method = picked ?? (acc?.upiId || !payTo ? 'UPI' : 'Bank transfer')
  const [reference, setReference] = useState(bill.claimRef ?? '')
  const [paidOn, setPaidOn] = useState(bill.claimDate?.slice(0, 10) || localToday())
  const [amount, setAmount] = useState(String(bill.claimAmount ?? bill.amount))
  const [note, setNote] = useState(bill.claimNote ?? '')
  const [proof, setProof] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const link = acc?.upiId ? upiUrl(acc.upiId, acc.accountName || payee, bill.amount, bill.invoiceNo) : ''
  const overdue = bill.status === 'Due' && bill.dueDate?.slice(0, 10) < localToday()

  const pickProof = (f?: File) => {
    if (!f) return
    if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) { setError('The screenshot must be a PNG, JPG or WebP image.'); return }
    if (f.size > 1_000_000) { setError('The screenshot is too large — please use an image under 1 MB.'); return }
    const r = new FileReader()
    r.onload = () => { setProof(String(r.result)); setError('') }
    r.readAsDataURL(f)
  }
  const submit = async () => {
    setBusy(true); setError('')
    try {
      const b = await api.post<BillingInvoice>(`/billing/invoices/${bill.id}/paid`, { method, reference, paidOn, amount: Number(amount), note, ...(proof ? { proof } : {}) })
      onSubmitted(b)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send the payment details.') } finally { setBusy(false) }
  }

  return (
    <div className="coa-modal-overlay pb-overlay" onClick={onClose}>
      <div className="coa-modal paybill" onClick={e => e.stopPropagation()} role="dialog" aria-label={`Pay bill ${bill.invoiceNo}`}>
        <div className="coa-modal-header">
          <h2>Pay {payee}</h2>
          <button type="button" className="coa-btn-icon" onClick={onClose} aria-label="Close"><X size={16}/></button>
        </div>
        <div className="coa-modal-body">
          <div className="pb-summary">
            <div>
              <span className="pb-summary-label">Amount to pay</span>
              <b className="pb-summary-amount">{inr(bill.amount)}</b>
            </div>
            <div className="pb-summary-meta">
              <span className="mono">{bill.invoiceNo}</span>
              <span>{bill.period}{bill.planName ? ` · ${bill.planName}` : ''}</span>
              <span className={`pb-due${overdue ? ' late' : ''}`}>{overdue ? 'Overdue · was due ' : 'Due '}{fmtDay(bill.dueDate)}</span>
            </div>
          </div>
          {bill.status === 'Due' && bill.rejectReason && (
            <p className="pb-reject" role="alert"><b>Your last payment for this bill was not accepted:</b> {bill.rejectReason}</p>
          )}

          <div className="pb-steps" role="tablist">
            <button type="button" role="tab" aria-selected={step === 'pay'} className={step === 'pay' ? 'on' : ''} onClick={() => setStep('pay')}><span>1</span> Pay</button>
            <button type="button" role="tab" aria-selected={step === 'report'} className={step === 'report' ? 'on' : ''} onClick={() => setStep('report')}><span>2</span> I've paid</button>
          </div>

          {step === 'pay' && (
            !payTo ? <p className="pb-muted">Loading payment details…</p>
            : !acc ? <p className="pb-callout"><Info size={15}/> Payment details are not set up yet — please contact the {payee} team to pay this bill.</p>
            : (<>
              {acc.upiId && (
                <section className="pb-card pb-upi">
                  <h3><Smartphone size={15}/> Pay by UPI</h3>
                  <div className="pb-upi-row">
                    <div className="pb-qr">
                      <img className="paybill-qr" width={160} height={160} alt={`UPI QR code to pay ${inr(bill.amount)}`}
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=4&data=${encodeURIComponent(link)}`}/>
                      <small>Scan to pay {inr(bill.amount)}</small>
                    </div>
                    <div className="pb-upi-side">
                      <p>Scan with GPay, PhonePe, Paytm, BHIM or your bank's app — the amount and bill number are filled in.</p>
                      <Row label="UPI ID" value={acc.upiId} copy mono/>
                      <Row label="Pay to" value={acc.accountName || payee}/>
                      <a className="coa-btn-primary pb-upi-app" href={link}><Smartphone size={14}/> Pay {inr(bill.amount)} with UPI app</a>
                    </div>
                  </div>
                </section>
              )}
              {acc.accountNo && (
                <section className="pb-card">
                  <h3><Landmark size={15}/> {acc.upiId ? 'Or bank transfer' : 'Bank transfer'} <small>NEFT · RTGS · IMPS</small></h3>
                  <Row label="Account name" value={acc.accountName || payee}/>
                  <Row label="Account no." value={acc.accountNo} copy mono/>
                  <Row label="IFSC" value={acc.ifsc} copy mono/>
                  <Row label="Bank" value={[acc.bankName, acc.branchName].filter(Boolean).join(', ')}/>
                </section>
              )}
              <div className="pb-remark">
                <span>Payment remark</span>
                <b className="mono">{bill.invoiceNo}</b>
                <CopyBtn text={bill.invoiceNo} label="bill number"/>
              </div>
              {payTo.note && <p className="pb-muted"><Info size={13}/> {payTo.note}</p>}
              <p className="pb-muted">After paying, press <b>I've paid</b> and send the UTR so we can confirm it.</p>
            </>)
          )}

          {step === 'report' && (
            !canReport ? <p className="pb-callout"><Info size={15}/> Ask your organisation's Admin or Finance Manager to report the payment.</p> : (
            <div className="paybill-form">
              {bill.status === 'Submitted' && <p className="pb-sent"><ShieldCheck size={14}/> Payment details sent{bill.claimedAt ? ` on ${new Date(bill.claimedAt).toLocaleDateString('en-IN')}` : ''} — we're verifying it. You can correct them below.</p>}
              <div className="pb-field">
                <span>How did you pay?</span>
                <div className="paybill-methods">
                  {METHODS.map(m => <button key={m} type="button" className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>{m}</button>)}
                </div>
              </div>
              <div className="paybill-grid">
                <label className="pb-field"><span>{method === 'Cheque' ? 'Cheque no.' : method === 'Cash' ? 'Receipt no. (optional)' : 'UTR / transaction ID'} {method !== 'Cash' && <span className="req">*</span>}</span>
                  <input className="coa-input mono" maxLength={60} value={reference} onChange={e => setReference(e.target.value.trimStart())}
                    placeholder={method === 'UPI' ? 'e.g. 412345678901' : method === 'Bank transfer' ? 'e.g. SBIN124123456789' : ''}/>
                </label>
                <label className="pb-field"><span>Paid on <span className="req">*</span></span>
                  <input className="coa-input" type="date" value={paidOn} max={localToday()} onChange={e => setPaidOn(e.target.value)}/>
                </label>
                <label className="pb-field"><span>Amount paid (₹) <span className="req">*</span></span>
                  <input className="coa-input" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}/>
                </label>
                <div className="pb-field"><span>Screenshot (optional)</span>
                  <span className="paybill-file">
                    <label className="coa-btn-outline paybill-file-btn"><Upload size={13}/> {proof ? 'Change' : 'Attach'}
                      <input type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e => { pickProof(e.target.files?.[0]); e.target.value = '' }}/>
                    </label>
                    {proof ? <><img src={proof} alt="Payment screenshot" className="paybill-thumb"/><button type="button" className="pb-x" aria-label="Remove screenshot" onClick={() => setProof('')}><X size={13}/></button></>
                      : bill.hasProof ? <small>One is already attached</small> : <small>PNG / JPG, under 1 MB</small>}
                  </span>
                </div>
              </div>
              <label className="pb-field"><span>Note (optional)</span>
                <input className="coa-input" maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Paid for October and November together"/>
              </label>
            </div>
            )
          )}
          {error && <p className="paybill-error" role="alert">{error}</p>}
        </div>
        <div className="coa-modal-footer">
          {step === 'pay'
            ? <>
                <button type="button" className="coa-btn-outline" onClick={onClose}>Close</button>
                <button type="button" className="coa-btn-primary" onClick={() => setStep('report')}><Check size={14}/> I've paid</button>
              </>
            : <>
                <button type="button" className="coa-btn-outline" onClick={() => setStep('pay')}>Back</button>
                {canReport && <button type="button" className="coa-btn-primary" disabled={busy} onClick={() => void submit()}><CreditCard size={14}/> {busy ? 'Sending…' : bill.status === 'Submitted' ? 'Update payment details' : 'Send payment details'}</button>}
              </>}
        </div>
      </div>
    </div>
  )
}
