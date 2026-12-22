/**
 * "Fill from GST records" — type the GSTIN, Fetch details, and the form is filled with the registered name,
 * address and state (services/gstLookup.ts). Shown only when the platform has set up the GST lookup.
 *
 *   <GstinFetch gstin={form.gstNo} onGstinChange={v => set('gstNo', v)} onFill={tp => …}/>
 */
import { useEffect, useState } from 'react'
import { BadgeCheck, Loader2, Search, AlertTriangle, RefreshCw } from 'lucide-react'
import { gstLookupEnabled, lookupGstin, type Taxpayer } from '../../services/gstLookup'
import { gstinProblem } from '../../services/gstin'
import './GstinFetch.css'

export default function GstinFetch({ gstin, onGstinChange, onFill, who = 'customer' }: {
  gstin: string
  onGstinChange: (v: string) => void
  /** Fill the form from the taxpayer's details; `name` is the name to use (trade name, or the legal name) */
  onFill: (tp: Taxpayer, name: string) => void
  who?: string
}) {
  const party = who === 'vendor' ? 'vendors' : 'customers'
  const [on, setOn] = useState(false)
  useEffect(() => { let live = true; void gstLookupEnabled(party).then(v => { if (live) setOn(v) }); return () => { live = false } }, [party])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tp, setTp] = useState<Taxpayer | null>(null)
  const [usedName, setUsedName] = useState('')

  if (!on) return null

  const fetchNow = async (refresh = false) => {
    const problem = gstinProblem(gstin)
    if (!gstin.trim()) { setError(`Type the ${who}'s GSTIN first.`); return }
    if (problem) { setError(problem); return }
    setBusy(true); setError('')
    try {
      const r = await lookupGstin(gstin, refresh, party)
      const name = r.tradeName || r.legalName
      setTp(r); setUsedName(name)
      onFill(r, name)
    } catch (err) {
      setTp(null)
      setError(err instanceof Error ? err.message : 'The GST lookup failed — please try again.')
    } finally { setBusy(false) }
  }
  const otherName = tp && tp.tradeName && tp.legalName && tp.tradeName.toLowerCase() !== tp.legalName.toLowerCase()
    ? (usedName === tp.tradeName ? tp.legalName : tp.tradeName) : ''

  return (
    <div className="gf-bar">
      <div className="gf-head"><BadgeCheck size={15}/> Fill from GST records</div>
      <div className="gf-row">
        <input className="coa-input mono gf-input" value={gstin} maxLength={15} placeholder={`${who[0].toUpperCase()}${who.slice(1)}'s GSTIN, e.g. 33AABCS0001N1ZU`}
          aria-label="GSTIN to fetch"
          onChange={e => { onGstinChange(e.target.value.toUpperCase().replace(/\s+/g, '')); setError('') }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void fetchNow() } }}/>
        <button type="button" className="coa-btn-primary gf-btn" onClick={() => void fetchNow()} disabled={busy}>
          {busy ? <Loader2 size={14} className="gf-spin"/> : <Search size={14}/>} {busy ? 'Fetching…' : 'Fetch details'}
        </button>
      </div>
      {error && <div className="gf-error" role="alert"><AlertTriangle size={14}/> {error}</div>}
      {tp && !error && (
        <div className={`gf-result${tp.active ? '' : ' is-inactive'}`} role="status">
          <div className="gf-result-top">
            <span className={`gf-status${tp.active ? '' : ' bad'}`}>{tp.status || 'Unknown'}</span>
            <b>{tp.legalName}</b>
            {tp.tradeName && tp.tradeName !== tp.legalName && <span className="gf-muted">trading as {tp.tradeName}</span>}
          </div>
          <div className="gf-meta">
            {[tp.constitution, tp.taxpayerType, tp.registeredOn && `registered ${tp.registeredOn}`, tp.cancelledOn && `cancelled ${tp.cancelledOn}`].filter(Boolean).join(' · ')}
          </div>
          {!tp.active && <div className="gf-warn"><AlertTriangle size={13}/> This GST registration is not active — check with the {who} before billing them with GST.</div>}
          <div className="gf-filled">
            Filled name, address and state.
            {otherName && <button type="button" className="gf-link" onClick={() => { setUsedName(otherName); onFill(tp, otherName) }}>Use “{otherName}” as the name</button>}
            <button type="button" className="gf-link" onClick={() => void fetchNow(true)} title="Ask the GST records again (not the saved answer)"><RefreshCw size={11}/> Refresh</button>
          </div>
        </div>
      )}
    </div>
  )
}
