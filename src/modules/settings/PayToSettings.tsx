/**
 * Billing & Plan (platform Super Admin) → "Where organisations pay you": BOSS's own UPI ID and bank account, shown on
 * every organisation's bill (Pay bill) with a UPI QR for the exact amount. Kept apart from any organisation's Bank
 * Accounts (routes/billing.ts). Fields are checked as they are typed; a typed IFSC fills the bank and branch.
 */
import { useEffect, useMemo, useState } from 'react'
import { Landmark, Smartphone, Save, RotateCcw, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react'
import { api } from '../../services/api'
import { useLatest } from '../../services/useLatest'

type PayTo = { payee: string; upiId: string; bankName: string; branchName: string; accountName: string; accountNo: string; ifsc: string; note: string }
const EMPTY: PayTo = { payee: 'BOSS Cloud', upiId: '', bankName: '', branchName: '', accountName: '', accountNo: '', ifsc: '', note: '' }
const UPI_RE = /^[a-z0-9._-]{2,}@[a-z][a-z0-9.-]{1,}$/i
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/

/** What is wrong with each field ('' = fine) — the same rules the server applies */
function problems(f: PayTo, confirmNo: string): Partial<Record<keyof PayTo | 'confirm' | 'form', string>> {
  const e: Partial<Record<keyof PayTo | 'confirm' | 'form', string>> = {}
  if (!f.payee.trim()) e.payee = 'Enter the name organisations see.'
  if (f.upiId && !UPI_RE.test(f.upiId)) e.upiId = 'A UPI ID looks like name@bank — e.g. bosscloud@okhdfcbank.'
  const anyBank = !!(f.accountNo || f.ifsc || f.bankName || f.accountName)
  if (anyBank) {
    if (!f.accountName.trim()) e.accountName = 'Enter the account holder\'s name, as in the bank.'
    if (!/^[0-9]{6,18}$/.test(f.accountNo)) e.accountNo = 'An account number has 6–18 digits.'
    if (!IFSC_RE.test(f.ifsc)) e.ifsc = 'An IFSC has 11 characters — 4 letters, 0, then 6 letters or digits (e.g. HDFC0001234).'
    if (!f.bankName.trim()) e.bankName = 'Enter the bank\'s name.'
  }
  if (confirmNo !== null && f.accountNo && confirmNo !== f.accountNo) e.confirm = 'The two account numbers don\'t match.'
  if (!f.upiId && !f.accountNo) e.form = 'Add a UPI ID or a bank account — organisations need one to pay.'
  return e
}

export default function PayToSettings({ onSuccess, onError }: { onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [f, setF] = useState<PayTo | null>(null)
  const [saved, setSaved] = useState<PayTo | null>(null)
  const [confirmNo, setConfirmNo] = useState('')
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [ifscState, setIfscState] = useState<'' | 'looking' | 'found' | 'unknown'>('')
  // Loaded once — not again after a toast (onError changes on every render), which would wipe what is typed
  const onErrorRef = useLatest(onError)
  useEffect(() => {
    api.get<PayTo>('/billing/pay-to/settings').then(r => { const v = { ...EMPTY, ...r }; setF(v); setSaved(v); setConfirmNo(v.accountNo) })
      .catch(e => { setF(p => p ?? EMPTY); setSaved(p => p ?? EMPTY); onErrorRef.current(e instanceof Error ? e.message : 'Could not load the payment details') })
  }, [onErrorRef])

  // A complete IFSC fills the bank and branch (public IFSC directory); only empty fields are filled
  const ifsc = f?.ifsc ?? ''
  useEffect(() => {
    if (!IFSC_RE.test(ifsc)) { setIfscState(''); return }
    let live = true
    setIfscState('looking')
    fetch(`https://ifsc.razorpay.com/${ifsc}`).then(r => r.ok ? r.json() : null).then((d: { BANK?: string; BRANCH?: string } | null) => {
      if (!live) return
      if (!d?.BANK) { setIfscState('unknown'); return }
      setIfscState('found')
      setF(p => p && ({ ...p, bankName: p.bankName || d.BANK || '', branchName: p.branchName || (d.BRANCH ?? '') }))
    }).catch(() => { if (live) setIfscState('') })
    return () => { live = false }
  }, [ifsc])

  const errs = useMemo(() => f ? problems(f, confirmNo) : {}, [f, confirmNo])
  if (!f || !saved) return null
  const set = (k: keyof PayTo, v: string) => { setF(p => p && ({ ...p, [k]: v })); setJustSaved(false) }
  const touch = (k: string) => setTouched(t => t.has(k) ? t : new Set(t).add(k))
  const show = (k: keyof typeof errs) => (tried || touched.has(k)) ? errs[k] : ''
  const dirty = JSON.stringify(f) !== JSON.stringify(saved)
  const isSetUp = !!(saved.upiId || saved.accountNo)
  const save = async () => {
    setTried(true)
    if (Object.keys(errs).length) return
    setBusy(true)
    try {
      const r = await api.put<PayTo>('/billing/pay-to/settings', f)
      const v = { ...EMPTY, ...r }
      setF(v); setSaved(v); setConfirmNo(v.accountNo); setTried(false); setTouched(new Set()); setJustSaved(true)
      onSuccess('Payment details saved — organisations see them on their bills.')
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save') }   // what was typed stays
    finally { setBusy(false) }
  }
  const undo = () => { setF(saved); setConfirmNo(saved.accountNo); setTried(false); setTouched(new Set()) }
  const field = (k: keyof PayTo, label: string, input: React.ReactNode, hint?: React.ReactNode) => (
    <label className={`payto-field${show(k) ? ' bad' : ''}`}>
      <span className="payto-label">{label}</span>
      {input}
      {show(k) ? <span className="payto-err">{show(k)}</span> : hint ? <span className="payto-hint">{hint}</span> : null}
    </label>
  )
  const upi = f.upiId && UPI_RE.test(f.upiId) ? `upi://pay?${new URLSearchParams({ pa: f.upiId, pn: f.payee || 'BOSS Cloud', am: '1.00', cu: 'INR', tn: 'Test' }).toString()}` : ''

  return (
    <section className="payto">
      <header className="payto-head">
        <div>
          <h3>Where organisations pay you</h3>
          <p>Your UPI ID and bank account appear on every organisation's bill, with a UPI QR for the exact amount. These are BOSS's own details — separate from any organisation's Bank Accounts.</p>
        </div>
        {isSetUp
          ? <span className="payto-status ok"><CheckCircle2 size={14}/> Set up</span>
          : <span className="payto-status warn"><AlertTriangle size={14}/> Not set up — bills can't be paid yet</span>}
      </header>

      <div className="payto-body">
        <div className="payto-form">
          {field('payee', 'Pay to — the name organisations see',
            <input className="coa-input" maxLength={120} value={f.payee} onChange={e => set('payee', e.target.value)} onBlur={() => touch('payee')} placeholder="e.g. BOSS Cloud"/>)}

          <fieldset className="payto-box">
            <legend><Smartphone size={14}/> UPI</legend>
            {field('upiId', 'UPI ID',
              <input className="coa-input mono" maxLength={80} value={f.upiId} onChange={e => set('upiId', e.target.value.trim().toLowerCase())} onBlur={() => touch('upiId')} placeholder="e.g. yourname@okhdfcbank" autoComplete="off"/>,
              'Find it in your UPI app under Profile. Leave empty to take bank transfers only.')}
          </fieldset>

          <fieldset className="payto-box">
            <legend><Landmark size={14}/> Bank account <small>NEFT · RTGS · IMPS</small></legend>
            <div className="payto-grid">
              {field('accountName', 'Account holder name',
                <input className="coa-input" maxLength={120} value={f.accountName} onChange={e => set('accountName', e.target.value)} onBlur={() => touch('accountName')} placeholder="e.g. BOSS Cloud Technologies Pvt Ltd"/>)}
              {field('ifsc', 'IFSC',
                <span className="payto-ifsc">
                  <input className="coa-input mono" maxLength={11} value={f.ifsc} onChange={e => set('ifsc', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} onBlur={() => touch('ifsc')} placeholder="e.g. HDFC0001234" autoComplete="off"/>
                  {ifscState === 'looking' && <Loader2 size={14} className="payto-spin" aria-label="Looking up the IFSC"/>}
                  {ifscState === 'found' && <CheckCircle2 size={14} className="payto-ok" aria-label="IFSC found"/>}
                </span>,
                ifscState === 'unknown' ? 'This IFSC was not found in the bank directory — please check it.' : 'The bank and branch fill in from the IFSC.')}
              {field('accountNo', 'Account number',
                <input className="coa-input mono" maxLength={18} inputMode="numeric" value={f.accountNo} onChange={e => set('accountNo', e.target.value.replace(/[^0-9]/g, ''))} onBlur={() => touch('accountNo')} placeholder="6–18 digits" autoComplete="off"/>)}
              <label className={`payto-field${(tried || touched.has('confirm')) && errs.confirm ? ' bad' : ''}`}>
                <span className="payto-label">Confirm account number</span>
                <input className="coa-input mono" maxLength={18} inputMode="numeric" value={confirmNo} onChange={e => { setConfirmNo(e.target.value.replace(/[^0-9]/g, '')); setJustSaved(false) }} onBlur={() => touch('confirm')}
                  onPaste={e => e.preventDefault()} placeholder="Type it again" autoComplete="off"/>
                {(tried || touched.has('confirm')) && errs.confirm && <span className="payto-err">{errs.confirm}</span>}
              </label>
              {field('bankName', 'Bank',
                <input className="coa-input" maxLength={120} value={f.bankName} onChange={e => set('bankName', e.target.value)} onBlur={() => touch('bankName')} placeholder="e.g. HDFC Bank"/>)}
              {field('branchName', 'Branch (optional)',
                <input className="coa-input" maxLength={120} value={f.branchName} onChange={e => set('branchName', e.target.value)} placeholder="e.g. Anna Nagar, Chennai"/>)}
            </div>
          </fieldset>

          {field('note', 'Note on the bill (optional)',
            <input className="coa-input" maxLength={300} value={f.note} onChange={e => set('note', e.target.value)} placeholder="e.g. Your GST invoice is emailed once the payment is confirmed"/>)}
          {tried && errs.form && <p className="payto-err payto-form-err" role="alert">{errs.form}</p>}
        </div>

        <aside className="payto-preview" aria-label="What organisations see">
          <span className="payto-preview-label">Organisations see</span>
          <div className="payto-preview-card">
            <b className="payto-preview-payee">Pay {f.payee || 'BOSS Cloud'}</b>
            {upi
              ? <img width={140} height={140} alt="UPI QR preview" src={`https://api.qrserver.com/v1/create-qr-code/?size=140x140&margin=4&data=${encodeURIComponent(upi)}`}/>
              : <div className="payto-noqr">{f.upiId ? 'Check the UPI ID' : 'No UPI ID — bank transfer only'}</div>}
            {f.upiId && <div className="payto-preview-row"><span>UPI ID</span><b className="mono">{f.upiId}</b></div>}
            {f.accountNo && <div className="payto-preview-row"><span>Account</span><b className="mono">{f.accountNo}</b></div>}
            {f.ifsc && <div className="payto-preview-row"><span>IFSC</span><b className="mono">{f.ifsc}</b></div>}
            {f.bankName && <div className="payto-preview-row"><span>Bank</span><b>{[f.bankName, f.branchName].filter(Boolean).join(', ')}</b></div>}
          </div>
          {upi && <small>Scan the QR with your own UPI app — it should show your account's name (the preview asks for ₹1; you don't need to pay).</small>}
        </aside>
      </div>

      <footer className="payto-actions">
        {justSaved && !dirty && <span className="payto-saved"><CheckCircle2 size={14}/> Saved</span>}
        {dirty && <button type="button" className="coa-btn-outline" onClick={undo} disabled={busy}><RotateCcw size={14}/> Undo changes</button>}
        <button type="button" className="coa-btn-primary" disabled={!dirty || busy} onClick={() => void save()}><Save size={14}/> {busy ? 'Saving…' : 'Save payment details'}</button>
      </footer>
    </section>
  )
}
