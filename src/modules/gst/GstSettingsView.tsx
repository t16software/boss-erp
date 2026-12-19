/**
 * GST → Settings: GST on / off (tax on invoices), and how the organisation files — business type, monthly or
 * quarterly (QRMP) returns, composition rate, HSN rules, e-invoicing and reverse charge. The GSTIN comes from
 * Business Control → Company Profile (one value for the whole app).
 */
import { useState } from 'react'
import { AlertTriangle, BadgePercent, Building2, Check, FileClock, Info } from 'lucide-react'
import type { SystemConfig } from '../../types'
import { api } from '../../services/api'
import { gstinStatus, stateName, stateOfGstin } from '../../services/gstin'
import { usePageAccess } from '../../services/rolePermissions'
import { Panel, ErrorNote } from './gstUi'
import { localToday } from '../../services/dates'
import { errText, fmtDate, DEFAULT_GST_SETTINGS, type GstSettings } from './gstShared'

const COMPOSITION_RATES = [{ rate: 1, label: '1% — manufacturers and traders' }, { rate: 5, label: '5% — restaurants' }, { rate: 6, label: '6% — service providers' }]

export default function GstSettingsView({ sysConfig, onConfigChange, canWrite: canWriteIn }: {
  sysConfig: SystemConfig; onConfigChange: (c: SystemConfig) => void; canWrite: boolean
}) {
  const can = usePageAccess()
  const canWrite = canWriteIn && can('gst.setup', 'edit')
  const saved: GstSettings = { ...DEFAULT_GST_SETTINGS, ...(sysConfig.gstSettings ?? {}) }
  const [draft, setDraft] = useState<GstSettings>(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const savedJson = JSON.stringify(saved)
  // Saved elsewhere (or just saved): start again from what is stored
  const [seen, setSeen] = useState(savedJson)
  if (seen !== savedJson) { setSeen(savedJson); setDraft(JSON.parse(savedJson)) }
  const dirty = JSON.stringify(draft) !== savedJson
  const set = <K extends keyof GstSettings>(k: K, v: GstSettings[K]) => { setDraft(d => ({ ...d, [k]: v })); setDone(false) }
  const composition = draft.businessType === 'composition'

  const gstin = sysConfig.gstin ?? ''
  const gs = gstinStatus(gstin)

  const save = async () => {
    setBusy(true); setError('')
    try {
      const s = await api.put<GstSettings>('/gst/settings', draft)
      onConfigChange({ ...sysConfig, gstSettings: s })
      setDone(true)
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }

  return (
    <div className="gst-view gst-settings">
      <Panel title="GST on invoices" icon={<BadgePercent size={16}/>}
        extra={<span className={`gst-tag ${sysConfig.gstEnabled ? 'green' : 'slate'}`}>{sysConfig.gstEnabled ? 'On' : 'Off'}</span>}>
        <label className="gst-switch-row">
          <span className="gst-switch">
            <input type="checkbox" checked={sysConfig.gstEnabled} disabled={!canWrite} onChange={e => onConfigChange({ ...sysConfig, gstEnabled: e.target.checked })}/>
            <span/>
          </span>
          <span>
            <b>{sysConfig.gstEnabled ? 'GST is charged on invoices' : 'GST is off — invoices are saved without tax'}</b>
            <small>Turning it off affects new documents only; returns still show the GST already booked.</small>
          </span>
        </label>
      </Panel>

      <Panel title="Registration" icon={<Building2 size={16}/>}>
        <div className="gst-reg">
          <div>
            <small>GSTIN</small>
            <b className="mono">{gstin || 'Not set'}</b>
            {gs === 'valid' ? <span className="gst-tag green"><Check size={12}/> Valid</span>
              : gs === 'none' ? <span className="gst-tag amber">Needed for returns</span>
              : <span className="gst-tag red"><AlertTriangle size={12}/> {gs === 'checksum' ? 'Typing mistake' : 'Not a valid GSTIN'}</span>}
          </div>
          <div><small>State</small><b>{stateName(stateOfGstin(gstin)) || '—'}</b></div>
          <p className="gst-muted">Kept in <b>Business Control → Company Profile</b>. The state decides IGST (other states) or CGST + SGST (your state).</p>
        </div>
      </Panel>

      <Panel title="How you file" icon={<FileClock size={16}/>}>
        <div className="gst-form">
          <label>GST registered from
            <input type="date" value={draft.registeredFrom ?? ''} max={localToday()} disabled={!canWrite}
              onChange={e => set('registeredFrom', e.target.value || null)}/>
            <small className="gst-field-hint">{draft.registeredFrom ? `Returns and checks start on ${fmtDate(draft.registeredFrom)}; earlier sales are left out.` : 'Empty: registered for all your books.'}</small>
          </label>
          <span/>
          <label>Business type
            <select value={draft.businessType} disabled={!canWrite} onChange={e => set('businessType', e.target.value as GstSettings['businessType'])}>
              <option value="regular">Regular taxpayer</option>
              <option value="composition">Composition scheme</option>
              <option value="sez">SEZ unit / developer</option>
              <option value="unregistered">Not registered</option>
            </select>
          </label>
          {composition ? (
            <label>Composition rate
              <select value={draft.compositionRate} disabled={!canWrite} onChange={e => set('compositionRate', Number(e.target.value))}>
                {COMPOSITION_RATES.map(r => <option key={r.rate} value={r.rate}>{r.label}</option>)}
                {!COMPOSITION_RATES.some(r => r.rate === draft.compositionRate) && <option value={draft.compositionRate}>{draft.compositionRate}%</option>}
              </select>
            </label>
          ) : (
            <label>Returns
              <select value={draft.filingFrequency} disabled={!canWrite} onChange={e => set('filingFrequency', e.target.value as GstSettings['filingFrequency'])}>
                <option value="monthly">Monthly — GSTR-1 by the 11th, GSTR-3B by the 20th</option>
                <option value="quarterly">Quarterly (QRMP) — GSTR-1 by the 13th, GSTR-3B by the 22nd / 24th</option>
              </select>
            </label>
          )}
        </div>
        <p className="gst-hint"><Info size={13}/>
          {composition ? 'Composition dealers pay tax on turnover with CMP-08 by the 18th after each quarter and file GSTR-4 once a year. No input tax credit.'
            : draft.filingFrequency === 'quarterly' ? 'QRMP is for turnover up to ₹5 crore. Pay the first two months of each quarter with PMT-06 by the 25th; GSTR-3B is due on the 22nd or 24th depending on your state.'
            : 'Monthly returns: GSTR-1 (sales) by the 11th and GSTR-3B (summary and payment) by the 20th of the next month.'}
        </p>

        <div className="gst-toggles">
          <Toggle label="Turnover above ₹5 crore" hint="HSN codes need 6 digits (else 4); e-invoicing usually applies" checked={draft.turnoverAbove5Cr} disabled={!canWrite} onChange={v => set('turnoverAbove5Cr', v)}/>
          <Toggle label="HSN / SAC code required" hint="A line without an HSN code is an error in the checks before filing" checked={draft.hsnMandatory} disabled={!canWrite} onChange={v => set('hsnMandatory', v)}/>
          <Toggle label="E-invoicing applies" hint="B2B invoices need an IRN from the invoice registration portal" checked={draft.eInvoicing} disabled={!canWrite} onChange={v => set('eInvoicing', v)}/>
          <Toggle label="Reverse charge purchases" hint="You buy services or goods on which you pay the GST yourself" checked={draft.reverseCharge} disabled={!canWrite} onChange={v => set('reverseCharge', v)}/>
        </div>

        {error && <ErrorNote text={error}/>}
        <div className="gst-actions">
          {!canWrite ? <span className="gst-muted">Only roles allowed to change GST settings can edit these.</span>
            : done && !dirty ? <span className="gst-saved"><Check size={14}/> Saved</span> : <span/>}
          {canWrite && <button type="button" className="coa-btn-primary gst-btn" disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Saving…' : 'Save settings'}</button>}
        </div>
      </Panel>
    </div>
  )
}

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="gst-switch-row">
      <span className="gst-switch"><input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)}/><span/></span>
      <span><b>{label}</b><small>{hint}</small></span>
    </label>
  )
}
