/**
 * Tenant Management → Controls → "Delete all business data" (testing). Super Admin only.
 *   1 · the warning: what is deleted (with counts) and what stays; tick "I understand" and type the organisation code
 *   2 · two email codes — one sent to the platform's email, one to the business email — both needed to delete
 *   3 · what was deleted
 * Server: /api/tenants/:id/data-wipe (routes/tenants.ts, lib/dataWipe.ts).
 */
import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Mail, ShieldAlert, Trash2, X } from 'lucide-react'
import type { Tenant } from '../../types'
import { api } from '../../services/api'

type Preview = {
  groups: { label: string; count: number }[]; total: number; kept: string[]
  emails: { platform: string; business: string }; notTouched: string[]
  lastWipe: { requestedBy: string; doneAt: string } | null
}
type Result = { groups: { label: string; count: number }[]; total: number }
const errText = (e: unknown, fb: string) => e instanceof Error ? e.message : fb
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6)

export default function TenantDataWipe({ tenant, onClose, onDone }: { tenant: Tenant; onClose: () => void; onDone: (r: Result) => void }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [step, setStep] = useState<'warn' | 'codes' | 'done'>('warn')
  const [agree, setAgree] = useState(false)
  const [typed, setTyped] = useState('')
  const [request, setRequest] = useState<{ requestId: string; emails: Preview['emails']; minutes: number } | null>(null)
  const [pc, setPc] = useState('')
  const [bc, setBc] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.get<Preview>(`/tenants/${tenant.id}/data-wipe`).then(setPreview).catch(e => setError(errText(e, 'Could not load the organisation’s data')))
  }, [tenant.id])

  const sendCodes = async () => {
    setBusy(true); setError('')
    try {
      const r = await api.post<{ requestId: string; emails: Preview['emails']; minutes: number }>(`/tenants/${tenant.id}/data-wipe/start`, { code: typed.trim() })
      setRequest(r); setPc(''); setBc(''); setStep('codes')
    } catch (e) { setError(errText(e, 'Could not send the codes')) } finally { setBusy(false) }
  }
  const wipe = async () => {
    if (!request) return
    setBusy(true); setError('')
    try {
      const r = await api.post<Result>(`/tenants/${tenant.id}/data-wipe/confirm`, { requestId: request.requestId, platformCode: pc, businessCode: bc })
      setResult(r); setStep('done'); onDone(r)
    } catch (e) { setError(errText(e, 'The data was not deleted')) } finally { setBusy(false) }
  }

  const noBusinessEmail = preview && !preview.emails.business
  return (
    <div className="coa-modal-backdrop">
      <div className="coa-modal dw-modal" role="dialog" aria-modal="true" aria-label={`Delete all business data of ${tenant.name}`} onClick={e => e.stopPropagation()}>
        <div className="coa-modal-header dw-head">
          <span className="coa-form-title"><ShieldAlert size={17}/> Delete all business data</span>
          <button className="coa-modal-close" onClick={onClose} disabled={busy} aria-label="Close"><X size={16}/></button>
        </div>

        <div className="coa-modal-body dw-body">
          {step !== 'done' && (
            <div className="dw-warning" role="alert">
              <AlertTriangle size={26}/>
              <div>
                <strong>Warning — this permanently deletes {tenant.name}’s data</strong>
                <span>For organisations used for testing only. Everything below is deleted for good and cannot be restored — not from Show Deleted, not by support. Export anything you need first.</span>
              </div>
            </div>
          )}

          {step === 'warn' && (<>
            {!preview && !error && <p className="dw-muted">Loading…</p>}
            {preview && (<>
              <div className="dw-cols">
                <div className="dw-list dw-list--del">
                  <h5><Trash2 size={13}/> Deleted ({preview.total.toLocaleString('en-IN')} records)</h5>
                  <ul>{preview.groups.map(g => <li key={g.label}><span>{g.label}</span><b>{g.count.toLocaleString('en-IN')}</b></li>)}</ul>
                </div>
                <div className="dw-list dw-list--keep">
                  <h5><CheckCircle2 size={13}/> Kept</h5>
                  <ul>{preview.kept.map(k => <li key={k}><span>{k}</span></li>)}</ul>
                  <p className="dw-muted">Document numbers start again from each series’ start number.</p>
                </div>
              </div>
              {preview.lastWipe && <p className="dw-muted">Last deleted {new Date(preview.lastWipe.doneAt).toLocaleString('en-IN')} by {preview.lastWipe.requestedBy}.</p>}
              <div className="dw-steps">
                <p><b>Confirmation 1 of 2.</b> Then a code goes to each of these emails, and both are needed:</p>
                <p className="dw-mails"><Mail size={13}/> Platform: <b>{preview.emails.platform}</b> <Mail size={13}/> Business: <b>{preview.emails.business || 'not set'}</b></p>
                {noBusinessEmail && <p className="field-error">{tenant.name} has no business email. Add it to the organisation first.</p>}
                <label className="dw-check">
                  <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)}/>
                  I understand all business data of <b>{tenant.name}</b> is deleted permanently and this is only for testing.
                </label>
                <label className="dw-type">Type the organisation code <b>{tenant.code}</b> to continue
                  <input className="coa-input" maxLength={40} value={typed} onChange={e => setTyped(e.target.value)} placeholder={tenant.code} autoComplete="off"/>
                </label>
              </div>
            </>)}
          </>)}

          {step === 'codes' && request && (
            <div className="dw-steps">
              <p><b>Confirmation 2 of 2.</b> Enter both 6-digit codes. They work for {request.minutes} minutes.</p>
              <div className="dw-codes">
                <label>Code sent to the platform email
                  <small>{request.emails.platform}</small>
                  <input className="coa-input dw-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={pc} onChange={e => setPc(digits(e.target.value))} placeholder="••••••" autoFocus aria-label="Platform email code"/>
                </label>
                <label>Code sent to the business email
                  <small>{request.emails.business}</small>
                  <input className="coa-input dw-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={bc} onChange={e => setBc(digits(e.target.value))} placeholder="••••••" aria-label="Business email code"/>
                </label>
              </div>
              <button type="button" className="dw-link" disabled={busy} onClick={() => void sendCodes()}>Didn’t get them? Send new codes</button>
            </div>
          )}

          {step === 'done' && result && (
            <div className="dw-done">
              <CheckCircle2 size={30}/>
              <strong>{result.total.toLocaleString('en-IN')} records deleted from {tenant.name}</strong>
              <ul>{result.groups.filter(g => g.count > 0).map(g => <li key={g.label}><span>{g.label}</span><b>{g.count.toLocaleString('en-IN')}</b></li>)}</ul>
              <p className="dw-muted">The business profile, settings and users are as they were. The organisation can start again.</p>
            </div>
          )}

          {error && <p className="field-error" role="alert" style={{ marginTop: '0.7rem' }}>{error}</p>}
        </div>

        <div className="coa-modal-footer">
          {step === 'done' ? (
            <button className="coa-btn-primary" onClick={onClose}>Close</button>
          ) : (<>
            <button className="coa-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
            {step === 'warn' && (
              <button className="coa-btn-primary tu-danger-btn" disabled={busy || !preview || !agree || typed.trim() !== tenant.code || !!noBusinessEmail} onClick={() => void sendCodes()}>
                {busy ? 'Sending…' : 'Send the 2 email codes'}
              </button>
            )}
            {step === 'codes' && (
              <button className="coa-btn-primary tu-danger-btn" disabled={busy || pc.length !== 6 || bc.length !== 6} onClick={() => void wipe()}>
                <Trash2 size={14}/> {busy ? 'Deleting…' : 'Delete all data permanently'}
              </button>
            )}
          </>)}
        </div>
      </div>
    </div>
  )
}
