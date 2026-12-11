/** Payroll → Settings: PF, ESI, Professional Tax (state slabs, editable) and TDS */
import { useEffect, useState } from 'react'
import { Save, Plus, Trash2, Info } from 'lucide-react'
import { api } from '../../services/api'
import { INR, errMsg } from '../travel/travelUi'

type Slab = { upTo: number | null; amount: number }
type S = {
  pfEnabled: boolean; pfWageCeiling: number; pfOnFullBasic: boolean; pfAdminCharges: boolean
  esiEnabled: boolean; esiCeiling: number; ptEnabled: boolean; ptState: string; ptSlabs: Slab[]; ptFebruaryExtra: number; tdsEnabled: boolean
}
type PtState = { key: string; name: string; slabs: Slab[]; februaryExtra?: number }

export default function PayrollSettings({ canWrite, onSuccess, onError }: { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [s, setS] = useState<S | null>(null)
  const [states, setStates] = useState<PtState[]>([])
  const [taxYear, setTaxYear] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.get<{ settings: S; ptStates: PtState[]; taxYear: string }>('/payroll/settings').then(r => { setS(r.settings); setStates(r.ptStates); setTaxYear(r.taxYear) }).catch(e => onError(errMsg(e, 'Could not load settings')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!s) return <p className="trv-help">Loading…</p>
  const set = <K extends keyof S>(k: K, v: S[K]) => setS({ ...s, [k]: v })
  const stateDef = states.find(x => x.key === s.ptState)
  const customised = s.ptState === 'custom' || s.ptSlabs.length > 0
  const slabs = customised ? s.ptSlabs : stateDef?.slabs ?? []
  const editSlabs = (next: Slab[]) => setS({ ...s, ptSlabs: next })

  const save = async () => {
    setBusy(true)
    try { const r = await api.put<{ settings: S }>('/payroll/settings', s); setS(r.settings); onSuccess('Payroll settings saved — they apply to draft and new pay runs') }
    catch (e) { onError(errMsg(e, 'Could not save')) } finally { setBusy(false) }
  }

  return (
    <fieldset disabled={!canWrite} style={{ border: 0, padding: 0, margin: 0 }}>
      <div className="hr-settings">
        <section className="hr-card">
          <div className="hr-card-head"><b>Provident Fund (PF)</b><label className="trv-check"><input type="checkbox" checked={s.pfEnabled} onChange={e => set('pfEnabled', e.target.checked)}/> On</label></div>
          <p className="trv-help">Employee 12% of Basic; employer 12% split as EPS 8.33% (on wages up to ₹15,000) and EPF 3.67%.</p>
          <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 8 }}>
            <label>Wage ceiling (₹ / month)<input type="number" min={0} value={s.pfWageCeiling} onChange={e => set('pfWageCeiling', Number(e.target.value))}/></label>
            <div/>
            <label className="trv-check coa-form-full"><input type="checkbox" checked={s.pfOnFullBasic} onChange={e => set('pfOnFullBasic', e.target.checked)}/> Contribute on full Basic (above the ceiling)</label>
            <label className="trv-check coa-form-full"><input type="checkbox" checked={s.pfAdminCharges} onChange={e => set('pfAdminCharges', e.target.checked)}/> Add employer admin (0.5%) and EDLI (0.5%) charges</label>
          </div>
        </section>

        <section className="hr-card">
          <div className="hr-card-head"><b>ESI</b><label className="trv-check"><input type="checkbox" checked={s.esiEnabled} onChange={e => set('esiEnabled', e.target.checked)}/> On</label></div>
          <p className="trv-help">Employee 0.75% and employer 3.25% of gross, for employees whose monthly gross is within the limit. Bonus is not counted.</p>
          <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 8 }}>
            <label>Gross limit (₹ / month)<input type="number" min={0} value={s.esiCeiling} onChange={e => set('esiCeiling', Number(e.target.value))}/></label>
          </div>
        </section>

        <section className="hr-card">
          <div className="hr-card-head"><b>Professional Tax</b><label className="trv-check"><input type="checkbox" checked={s.ptEnabled} onChange={e => set('ptEnabled', e.target.checked)}/> On</label></div>
          <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <label>State<select value={s.ptState} onChange={e => setS({ ...s, ptState: e.target.value, ptSlabs: e.target.value === 'custom' ? (stateDef?.slabs ?? [{ upTo: null, amount: 0 }]) : [] })}>
              {states.map(x => <option key={x.key} value={x.key}>{x.name}</option>)}<option value="custom">Custom slabs</option>
            </select></label>
            <label>February extra (₹)<input type="number" min={0} value={customised ? s.ptFebruaryExtra : stateDef?.februaryExtra ?? 0} disabled={!customised} onChange={e => set('ptFebruaryExtra', Number(e.target.value))}/></label>
          </div>
          <table className="coa-table" style={{ marginTop: 10 }}>
            <thead><tr><th>Monthly gross up to</th><th style={{ textAlign: 'right' }}>PT per month</th>{customised && <th/>}</tr></thead>
            <tbody>
              {slabs.map((sl, i) => (
                <tr key={i}>
                  <td>{customised ? <input type="number" min={0} className="coa-search" style={{ paddingLeft: 8, height: 30 }} value={sl.upTo ?? ''} placeholder="and above" onChange={e => editSlabs(slabs.map((x, j) => j === i ? { ...x, upTo: e.target.value === '' ? null : Number(e.target.value) } : x))}/>
                    : sl.upTo === null ? 'Above' : INR(sl.upTo)}</td>
                  <td style={{ textAlign: 'right' }}>{customised ? <input type="number" min={0} className="coa-search" style={{ paddingLeft: 8, height: 30, textAlign: 'right' }} value={sl.amount} onChange={e => editSlabs(slabs.map((x, j) => j === i ? { ...x, amount: Number(e.target.value) } : x))}/> : INR(sl.amount)}</td>
                  {customised && <td><button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => editSlabs(slabs.filter((_, j) => j !== i))}><Trash2 size={13}/></button></td>}
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            {customised ? <button type="button" className="coa-btn-outline" onClick={() => editSlabs([...slabs, { upTo: null, amount: 0 }])}><Plus size={14}/> Add slab</button>
              : <button type="button" className="coa-btn-outline" onClick={() => setS({ ...s, ptSlabs: [...slabs], ptFebruaryExtra: stateDef?.februaryExtra ?? 0 })}>Edit these slabs</button>}
            {customised && s.ptState !== 'custom' && <button type="button" className="coa-btn-outline" onClick={() => setS({ ...s, ptSlabs: [] })}>Use the standard {stateDef?.name} slabs</button>}
          </div>
          <p className="trv-help" style={{ marginTop: 6 }}><Info size={12} style={{ verticalAlign: -2 }}/> States revise these — check your state's current notification. Half-yearly states are shown as the monthly equivalent.</p>
        </section>

        <section className="hr-card">
          <div className="hr-card-head"><b>Income tax (TDS on salary)</b><label className="trv-check"><input type="checkbox" checked={s.tdsEnabled} onChange={e => set('tdsEnabled', e.target.checked)}/> On</label></div>
          <p className="trv-help">Each month the year's salary is projected, tax is worked out for the employee's regime ({taxYear} slabs, standard deduction, rebate up to ₹12 lakh in the new regime, 4% cess), and the remaining tax is spread over the months left. You can override TDS on any payslip.</p>
          <p className="trv-help" style={{ marginTop: 6 }}>For the old regime, enter each employee's declared deductions (80C, 80D, HRA exemption …) on their record.</p>
        </section>

        <section className="hr-card hr-card-wide">
          <div className="hr-card-head"><b>Accounts used when a run is finalised</b></div>
          <p className="trv-help">Found in your chart of accounts by name, or created the first time: Salaries & Wages · Employer PF & ESI Contribution (expenses) · Salaries Payable · PF Payable · ESI Payable · Professional Tax Payable · TDS Payable (Salary) · Payroll Deductions Payable · Employee Advances. Salary payment goes from your bank (or cash) account. Vouchers: SAL-YYYY-MM (salaries) and SALP-YYYY-MM (payment).</p>
        </section>
      </div>
      {canWrite && <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}><button className="coa-btn-primary" disabled={busy} onClick={() => void save()}><Save size={14}/> {busy ? 'Saving…' : 'Save Settings'}</button></div>}
    </fieldset>
  )
}
