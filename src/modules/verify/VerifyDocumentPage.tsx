/**
 * Public document verification — /verify/<org code>?doc=<document no>&type=<document type> (no sign-in).
 * Reached from the "Verify" QR printed on letters, invoices, delivery challans and other documents,
 * or by typing the address.
 *
 *   1. Document number  → looked up among the organisation's documents (choose one if two share it)
 *   2. Your details     → name, email, phone, why you are verifying
 *   3. Email code       → 6-digit code sent to that email
 *   4. Result           → the document's public details (server: routes/docVerify.ts)
 *
 * A plain, classic page: the organisation's name and logo, one column, serif headings, black and
 * grey, buttons in the primary blue — no colour bands or decoration.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Building2, Loader2, Check, ShieldCheck, Lock } from 'lucide-react'
import './VerifyDocumentPage.css'

const API = `${import.meta.env.VITE_API_BASE_URL ?? '/api'}/public/verify`

type Org = { code: string; name: string; tagline: string; logoUrl: string; color: string; types: string[] }
type Match = { type: string; label: string; docNo: string }
type Result = {
  status: 'valid' | 'void'; verificationId: string; verifiedAt: string
  document: {
    docNo: string; type: string; date: string | null; status: string; valid: boolean
    partyLabel: string; party: string; amount?: number | null; items?: number | null
    subject?: string; signedBy?: string; signedByTitle?: string
  }
  company: { name: string; tagline: string; address: string; phone: string; email: string; website: string; gstNo: string; logoUrl: string }
}
type Step = 'doc' | 'details' | 'code' | 'done'

const PURPOSES = ['Employment background check', 'Bank / loan verification', 'Payment / accounts check', 'Visa / immigration', 'Vendor / business verification', 'Education / admission', 'Legal / compliance']

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error((data as { error?: string }).error || 'Something went wrong. Please try again.'), { data })
  return data as T
}
const longDate = (s: string | null | undefined) => {
  if (!s) return '—'
  const d = new Date(s.length === 10 ? `${s}T00:00:00` : s)
  return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}
const dateTime = (s: string) => new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const rupees = (n: number) => `₹ ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Round rubber-stamp seal: VERIFIED (or CANCELLED) in the middle, the company round the top, the date round the bottom */
function SealStamp({ ok, company, date }: { ok: boolean; company: string; date: string }) {
  const top = (company.length > 32 ? `${company.slice(0, 31)}…` : company).toUpperCase()
  const day = new Date(date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase()
  return (
    <svg className={`vf-stamp ${ok ? 'is-ok' : 'is-void'}`} viewBox="0 0 160 160" role="img" aria-label={`${ok ? 'Verified' : 'Cancelled'} stamp, ${day}`}>
      <defs>
        <filter id="vf-ink" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="grain"/>
          <feDisplacementMap in="SourceGraphic" in2="grain" scale="1.6" xChannelSelector="R" yChannelSelector="G" result="rough"/>
          <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="3" seed="3" result="blot"/>
          <feColorMatrix in="blot" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.3 1.55" result="inkMask"/>
          <feComposite in="rough" in2="inkMask" operator="in"/>
        </filter>
        <path id="vf-arc-top" d="M 29.3 61.5 A 54 54 0 0 1 130.7 61.5"/>
        <path id="vf-arc-bottom" d="M 25.5 99.8 A 58 58 0 0 0 134.5 99.8"/>
      </defs>
      <g filter="url(#vf-ink)">
      <circle cx="80" cy="80" r="76" fill="none" strokeWidth="3"/>
      <circle cx="80" cy="80" r="69" fill="none" strokeWidth="1.2"/>
      <circle cx="80" cy="80" r="44" fill="none" strokeWidth="1.2"/>
      <text className="vf-stamp-arc"><textPath href="#vf-arc-top" startOffset="50%" textAnchor="middle" {...(top.length > 18 ? { textLength: 126, lengthAdjust: 'spacingAndGlyphs' } : {})}>{top}</textPath></text>
      <text className="vf-stamp-arc"><textPath href="#vf-arc-bottom" startOffset="50%" textAnchor="middle">{day}</textPath></text>
      <text x="13" y="84" className="vf-stamp-star">★</text>
      <text x="147" y="84" className="vf-stamp-star" textAnchor="end">★</text>
      <rect x="14" y="66" width="132" height="28" rx="2"/>
      <text x="80" y="87" className="vf-stamp-word" textAnchor="middle">{ok ? 'VERIFIED' : 'CANCELLED'}</text>
      </g>
    </svg>
  )
}

/** Rosette seal: a scalloped badge with a check (or a cross when the document is cancelled) */
function RosetteBadge({ ok }: { ok: boolean }) {
  const pts = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2, r = i % 2 ? 21.5 : 24
    return `${(24 + r * Math.sin(a)).toFixed(2)},${(24 - r * Math.cos(a)).toFixed(2)}`
  }).join(' ')
  const id = ok ? 'vf-ros-ok' : 'vf-ros-bad'
  return (
    <svg className="vf-rosette" viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={ok ? '#2f9e57' : '#d64545'}/>
          <stop offset="1" stopColor={ok ? '#14632f' : '#8f1d1d'}/>
        </linearGradient>
      </defs>
      <polygon points={pts} fill={`url(#${id})`}/>
      <circle cx="24" cy="24" r="17" fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="1" strokeDasharray="1.6 1.6"/>
      <ellipse cx="24" cy="15" rx="12" ry="6" fill="rgba(255,255,255,0.14)"/>
      {ok
        ? <path d="M16.5 24.5 l5 5 l10 -11" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"/>
        : <path d="M18 18 l12 12 M30 18 l-12 12" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round"/>}
    </svg>
  )
}

/** Status in plain coloured text: green when it stands, amber while in progress, red when cancelled */
function StatusBadge({ status, valid }: { status: string; valid: boolean }) {
  const tone = !valid ? 'bad' : /^(draft|pending|open|in transit|partial|sent|unpaid|overdue)/i.test(status) ? 'warn' : 'ok'
  return <span className={`vf-status is-${tone}`}>{status}</span>
}

/** Six boxes for the email code; typing, backspace and pasting the whole code all work */
function CodeBoxes({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([])
  useEffect(() => { refs.current[0]?.focus() }, [])
  const set = (i: number, raw: string) => {
    const digits = raw.replace(/\D/g, '')
    if (digits.length > 1) {   // pasted or autofilled
      const next = (value.slice(0, i) + digits).slice(0, 6)
      onChange(next); refs.current[Math.min(next.length, 5)]?.focus(); return
    }
    const arr = value.padEnd(6, ' ').split('')
    arr[i] = digits || ' '
    onChange(arr.join('').replace(/\s+$/, '').replace(/ /g, ''))
    if (digits && i < 5) refs.current[i + 1]?.focus()
  }
  return (
    <div className="vf-otp" role="group" aria-label="6-digit code">
      {Array.from({ length: 6 }, (_, i) => (
        <input key={i} ref={el => { refs.current[i] = el }} value={value[i] ?? ''} disabled={disabled}
          inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={i === 0 ? 6 : 1} aria-label={`Digit ${i + 1}`}
          onChange={e => set(i, e.target.value)}
          onKeyDown={e => { if (e.key === 'Backspace' && !value[i] && i > 0) refs.current[i - 1]?.focus() }}
          onFocus={e => e.target.select()}/>
      ))}
    </div>
  )
}

export default function VerifyDocumentPage({ orgCode }: { orgCode: string }) {
  const params = useMemo(() => new URLSearchParams(window.location.search), [])
  const [org, setOrg] = useState<Org | null>(null)
  const [orgError, setOrgError] = useState('')
  const [step, setStep] = useState<Step>('doc')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [docNo, setDocNo] = useState(params.get('doc') ?? '')
  const [matches, setMatches] = useState<Match[]>([])
  const [pick, setPick] = useState<Match | null>(null)
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [phone, setPhone] = useState('')
  const [purposeSel, setPurposeSel] = useState(''), [purposeText, setPurposeText] = useState('')
  const [agree, setAgree] = useState(false)
  const [req, setReq] = useState<{ requestId: string; emailHint: string; minutes: number } | null>(null)
  const [code, setCode] = useState('')
  const [resendIn, setResendIn] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const base = `${API}/${encodeURIComponent(orgCode)}`
  const purpose = purposeSel === 'Other' ? purposeText.trim() : purposeSel

  useEffect(() => {
    document.title = 'Verify a document'
    fetch(base).then(async r => { if (!r.ok) throw new Error(); setOrg(await r.json()) })
      .catch(() => setOrgError('This verification link is not valid. Check the address printed on the document.'))
  }, [base])
  useEffect(() => { if (org) document.title = `Verify a document — ${org.name}` }, [org])
  useEffect(() => {
    if (resendIn <= 0) return
    const t = window.setTimeout(() => setResendIn(s => s - 1), 1000)
    return () => window.clearTimeout(t)
  }, [resendIn])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const lookup = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    const r = await post<{ found: Match[] }>(`${base}/lookup`, { docNo })
    const want = params.get('type')
    setMatches(r.found)
    setPick(r.found.length === 1 ? r.found[0] : r.found.find(m => m.type === want) ?? null)
    setDocNo(r.found[0].docNo); setStep('details')
  }) }
  const sendCode = (e?: FormEvent) => { e?.preventDefault(); void run(async () => {
    if (!pick) throw new Error('Choose which document you are verifying.')
    if (!purpose) throw new Error('Choose why you are verifying this document.')
    if (!agree) throw new Error('Please confirm that you are verifying this document for the purpose given.')
    const r = await post<{ requestId: string; emailHint: string; minutes: number }>(`${base}/start`, { docNo: pick.docNo, docType: pick.type, name, email, phone, purpose })
    setReq(r); setCode(''); setResendIn(45); setStep('code')
  }) }
  const confirm = (e?: FormEvent) => { e?.preventDefault(); void run(async () => {
    try {
      setResult(await post<Result>(`${base}/confirm`, { requestId: req?.requestId, code })); setStep('done')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      if ((err as { data?: { expired?: boolean } }).data?.expired) setResendIn(0)
      setCode('')
      throw err
    }
  }) }
  // The sixth digit sends the code
  useEffect(() => { if (step === 'code' && code.length === 6 && !busy) confirm() }, [code])   // eslint-disable-line react-hooks/exhaustive-deps
  const restart = () => { setStep('doc'); setDocNo(''); setResult(null); setReq(null); setMatches([]); setPick(null); setError(''); setCode('') }

  const steps: [Step, string][] = [['doc', 'Document'], ['details', 'Your details'], ['code', 'Email code'], ['done', 'Result']]
  const at = step === 'done' ? steps.length : steps.findIndex(s => s[0] === step)
  const err = error && <p className="vf-error" role="alert">{error}</p>

  return (
    <div className={`vf${step === 'done' && result ? ' vf--wide' : ''}`}>
      <header className="vf-head">
        <div className="vf-head-in vf-brand">
          {org?.logoUrl ? <img className="vf-logo" src={org.logoUrl} alt=""/> : <span className="vf-logo vf-logo--blank"><Building2 size={22}/></span>}
          <div>
            <strong>{org?.name || (orgError ? 'Document verification' : ' ')}</strong>
            {org?.tagline && <span>{org.tagline}</span>}
          </div>
        </div>
      </header>

      <main className="vf-page">
        <p className="vf-kicker"><ShieldCheck size={16}/><span>Secure document verification</span></p>

        {orgError ? (
          <section className="vf-box"><h1>Link not valid</h1><p className="vf-lead">{orgError}</p></section>
        ) : step === 'done' && result ? (
          <section className={`vf-box vf-result ${result.status === 'valid' ? 'is-ok' : 'is-void'}`}>
            <div className="vf-verdict">
              <RosetteBadge ok={result.status === 'valid'}/>
              <div>
                <h1>{result.status === 'valid' ? 'Genuine document' : 'Document cancelled'}</h1>
                <p>{result.status === 'valid'
                  ? <>This document was issued by {result.company.name} and is on record.</>
                  : <>{result.company.name} has marked this document as {result.document.status}. It is no longer valid.</>}</p>
              </div>
              <SealStamp ok={result.status === 'valid'} company={result.company.name} date={result.verifiedAt}/>
            </div>

            <div className="vf-cols">
            <div>
            <div className="vf-tbl">
            <h2>Document details</h2>
            <table className="vf-table">
              <tbody>
                <tr><th>Document</th><td>{result.document.type}</td></tr>
                <tr><th>Number</th><td><b>{result.document.docNo}</b></td></tr>
                <tr><th>Date of issue</th><td>{longDate(result.document.date)}</td></tr>
                <tr><th>Status</th><td><StatusBadge status={result.document.status} valid={result.document.valid}/></td></tr>
                {result.document.amount != null && <tr><th>Document value</th><td>{rupees(result.document.amount)}</td></tr>}
                {result.document.party && <tr><th>{result.document.partyLabel}</th><td>{result.document.party}</td></tr>}
                {result.document.items != null && result.document.items > 0 && <tr><th>Line items</th><td>{result.document.items}</td></tr>}
                {result.document.subject && <tr><th>Subject</th><td>{result.document.subject}</td></tr>}
                {pick?.type === 'letter' && <tr><th>Signed by</th><td>{result.document.signedBy || 'Authorised Signatory'}{result.document.signedByTitle && <>, {result.document.signedByTitle}</>}</td></tr>}
              </tbody>
            </table>
            </div>
            </div>

            <div>
            <div className="vf-tbl">
            <h2>Issued by</h2>
            <table className="vf-table">
              <tbody>
                <tr><th>Company</th><td><b>{result.company.name}</b></td></tr>
                {result.company.gstNo && <tr><th>GSTIN</th><td>{result.company.gstNo}</td></tr>}
                {result.company.address && <tr><th>Address</th><td>{result.company.address}</td></tr>}
                {result.company.phone && <tr><th>Phone</th><td>{result.company.phone}</td></tr>}
                {result.company.email && <tr><th>Email</th><td>{result.company.email}</td></tr>}
                {result.company.website && <tr><th>Website</th><td>{result.company.website}</td></tr>}
              </tbody>
            </table>
            </div>
            </div>
            </div>

            <p className="vf-receipt">Verification {result.verificationId}, {dateTime(result.verifiedAt)}. Only the details above are shared; the contents of the document remain private.</p>
            <div className="vf-actions">
              <button type="button" className="vf-btn vf-btn--ghost" onClick={() => window.print()}>Print</button>
              <button type="button" className="vf-btn" onClick={restart}>Verify another document</button>
            </div>
          </section>
        ) : (
          <section className="vf-box">
            <div className="vf-steps"><span>Step {at + 1} of 4 — {steps[at][1]}</span><i style={{ width: `${((at + 1) / 4) * 100}%` }}/></div>

            {step === 'doc' && (
              <form onSubmit={lookup}>
                <h1>Verify a document</h1>
                <p className="vf-lead">Enter the number printed on the document issued by {org?.name || 'the organisation'} — for example the invoice number, delivery challan number or letter Ref No.</p>
                <label className="vf-field">Document number
                  <input value={docNo} onChange={e => setDocNo(e.target.value)} placeholder="e.g. INV-0001" maxLength={60} autoFocus required autoComplete="off" spellCheck={false}/>
                </label>
                {err}
                <button className="vf-btn vf-btn--block" disabled={busy || !docNo.trim() || !org}>{busy && <Loader2 size={16} className="vf-spin"/>} Continue</button>
                {!!org?.types?.length && <p className="vf-note">Documents you can verify: {org.types.join(', ')}.</p>}
              </form>
            )}

            {step === 'details' && (
              <form onSubmit={sendCode}>
                <h1>Your details</h1>
                {matches.length > 1 ? (
                  <fieldset className="vf-choose">
                    <legend>More than one document has this number. Which one do you hold?</legend>
                    {matches.map(m => (
                      <label key={m.type}>
                        <input type="radio" name="doc" checked={pick?.type === m.type} onChange={() => setPick(m)}/>
                        <span>{m.label} {m.docNo}</span>
                      </label>
                    ))}
                  </fieldset>
                ) : pick && (
                  <p className="vf-found"><Check size={16} strokeWidth={3}/> {pick.label} <b>{pick.docNo}</b> was found.</p>
                )}
                <p className="vf-lead">Tell us who is verifying this document. A one-time code will be sent to your email.</p>
                <div className="vf-form-grid">
                <label className="vf-field">Full name<input value={name} onChange={e => setName(e.target.value)} maxLength={120} required autoComplete="name"/></label>
                <label className="vf-field">Email<input value={email} onChange={e => setEmail(e.target.value)} maxLength={200} required type="email" autoComplete="email"/></label>
                <label className="vf-field">Phone<input value={phone} onChange={e => setPhone(e.target.value)} maxLength={20} required type="tel" autoComplete="tel" placeholder="+91 98765 43210"/></label>
                <label className="vf-field">Purpose of verification
                  <select value={purposeSel} onChange={e => setPurposeSel(e.target.value)} required>
                    <option value="" disabled>Select…</option>
                    {PURPOSES.map(p => <option key={p}>{p}</option>)}
                    <option>Other</option>
                  </select>
                </label>
                </div>
                {purposeSel === 'Other' && <label className="vf-field">Please describe<input value={purposeText} onChange={e => setPurposeText(e.target.value)} maxLength={300} required autoFocus/></label>}
                <label className="vf-check"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)}/>
                  <span>I confirm I am verifying this document for the purpose stated, and agree that my details are shared with {org?.name || 'the issuing organisation'}.</span></label>
                {err}
                <div className="vf-actions">
                  <button type="button" className="vf-btn vf-btn--ghost" onClick={() => { setStep('doc'); setError('') }}>Back</button>
                  <button className="vf-btn" disabled={busy}>{busy && <Loader2 size={16} className="vf-spin"/>} Send code</button>
                </div>
              </form>
            )}

            {step === 'code' && req && (
              <form onSubmit={confirm}>
                <h1>Enter the code</h1>
                <p className="vf-lead">A 6-digit code has been sent to <b>{req.emailHint}</b>. It is valid for {req.minutes} minutes.</p>
                <CodeBoxes value={code} onChange={setCode} disabled={busy}/>
                {err}
                <button className="vf-btn vf-btn--block" disabled={busy || code.length !== 6}>{busy && <Loader2 size={16} className="vf-spin"/>} Verify</button>
                <p className="vf-note vf-center">
                  Did not receive it? Check your spam folder, or {resendIn > 0 ? <>request a new code in {resendIn}s</> : <button type="button" className="vf-link" onClick={() => sendCode()} disabled={busy}>send a new code</button>}.
                  {' '}<button type="button" className="vf-link" onClick={() => { setStep('details'); setError('') }}>Change email</button>
                </p>
              </form>
            )}
          </section>
        )}

        <p className="vf-foot"><Lock size={13}/> Your details are used only to record this verification for {org?.name || 'the issuing organisation'}.</p>
      </main>
    </div>
  )
}
