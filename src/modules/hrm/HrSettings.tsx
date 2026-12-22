/** HRMS → Settings: weekly offs, unmarked days, leave year, leave types, holiday calendar */
import { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2, Save } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, Modal, errMsg, fmtDate } from '../travel/travelUi'
import { MONTHS, WEEKDAYS, num, type LeaveType } from './hrTypes'
import { usePagedRows } from '../shared/tableUtils'
import { codeFromName } from '../../services/autoCode'

type Settings = { weekOffs: number[]; unmarkedPresent: boolean; leaveYearStart: number }
type Holiday = { id: number; date: string; name: string; optional: boolean }

export default function HrSettings({ canWrite, onSuccess, onError }: { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [s, setS] = useState<Settings | null>(null)
  const [types, setTypes] = useState<LeaveType[]>([])
  const [year, setYear] = useState(new Date().getFullYear())
  const [hols, setHols] = useState<Holiday[]>([])
  const loadTypes = () => api.get<LeaveType[]>('/hrm/leave-types').then(setTypes).catch(e => onError(errMsg(e, 'Could not load leave types')))
  const loadHols = (y = year) => api.get<Holiday[]>(`/hrm/holidays?year=${y}`).then(setHols).catch(e => onError(errMsg(e, 'Could not load holidays')))
  useEffect(() => {
    api.get<Settings>('/hrm/settings').then(setS).catch(e => onError(errMsg(e, 'Could not load settings')))
    void loadTypes()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadHols(year) }, [year])

  const saveSettings = async () => {
    if (!s) return
    try { setS(await api.put<Settings>('/hrm/settings', s)); onSuccess('HR settings saved') } catch (e) { onError(errMsg(e, 'Could not save')) }
  }

  const [typeForm, setTypeForm] = useState<{ id?: number; code: string; name: string; annualQuota: string; paid: boolean; carryForwardMax: string; active: boolean } | null>(null)
  const typeFe = useFieldErrors(typeForm)
  const saveType = async () => {
    if (!typeForm || !typeFe.validate({
      code: !typeForm.code.trim() && 'Code is required.',
      name: !typeForm.name.trim() && 'Name is required.',
    })) return
    try {
      const body = { ...typeForm, annualQuota: Number(typeForm.annualQuota) || 0, carryForwardMax: Number(typeForm.carryForwardMax) || 0 }
      if (typeForm.id) await api.put(`/hrm/leave-types/${typeForm.id}`, body); else await api.post('/hrm/leave-types', body)
      setTypeForm(null); await loadTypes(); onSuccess('Leave type saved')
    } catch (e) { onError(errMsg(e, 'Could not save')) }
  }
  const removeType = async (t: LeaveType) => {
    try { const r = await api.delete<{ deactivated?: boolean } | undefined>(`/hrm/leave-types/${t.id}`); await loadTypes(); onSuccess(r?.deactivated ? `${t.name} is in use, so it was switched off` : `${t.name} deleted`) } catch (e) { onError(errMsg(e, 'Could not delete')) }
  }

  const [hol, setHol] = useState<{ date: string; name: string; optional: boolean } | null>(null)
  const holFe = useFieldErrors(hol)
  const saveHol = async () => {
    if (!hol || !holFe.validate({
      date: !hol.date && 'Date is required.',
      name: !hol.name.trim() && 'Holiday name is required.',
    })) return
    try { await api.post('/hrm/holidays', hol); setHol(null); await loadHols(); onSuccess('Holiday saved') } catch (e) { onError(errMsg(e, 'Could not save')) }
  }
  const todayIso = new Date().toISOString().slice(0, 10)
  const nextHoliday = hols.find(h => h.date >= todayIso && !h.optional)
  const removeHol = async (h: Holiday) => { try { await api.delete(`/hrm/holidays/${h.id}`); await loadHols() } catch (e) { onError(errMsg(e, 'Could not delete')) } }

  const { paged: pagedHols, pager: pagerHols } = usePagedRows(hols, 'holiday')

  return (
    <div className="hr-settings hr-settings-split">
      <section className="hr-card">
        <div className="hr-card-head"><b>Working week & leave year</b>{canWrite && s && <button className="coa-btn-primary" onClick={() => void saveSettings()}><Save size={14}/> Save</button>}</div>
        {s && (<fieldset disabled={!canWrite} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="hr-field-label">Weekly off days</div>
          <div className="hr-days">
            {WEEKDAYS.map((d, i) => (
              <button key={d} type="button" className={s.weekOffs.includes(i) ? 'on' : ''} onClick={() => setS({ ...s, weekOffs: s.weekOffs.includes(i) ? s.weekOffs.filter(x => x !== i) : [...s.weekOffs, i].sort() })}>{d}</button>
            ))}
          </div>
          <label className="trv-check" style={{ marginTop: 12 }}><input type="checkbox" checked={s.unmarkedPresent} onChange={e => setS({ ...s, unmarkedPresent: e.target.checked })}/> Count working days that aren't marked as present</label>
          <p className="trv-help" style={{ marginLeft: 22 }}>On: you only mark absences and leave. Off: every day must be marked present, or it is treated as absent (loss of pay).</p>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.82rem', color: '#334155' }}>Leave year starts in
            <select className="coa-filter-select" value={s.leaveYearStart} onChange={e => setS({ ...s, leaveYearStart: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          </label>
        </fieldset>)}
      </section>

      <section className="hr-card">
        <div className="hr-card-head"><b>Leave types</b>{canWrite && <button className="coa-btn-outline" onClick={() => setTypeForm({ code: '', name: '', annualQuota: '', paid: true, carryForwardMax: '', active: true })}><Plus size={14}/> Add</button>}</div>
        <div className="coa-table-wrap">
          <table className="coa-table hr-compact">
            <thead><tr><th>Leave Type</th><th style={{ textAlign: 'right' }}>Days / Year</th><th style={{ textAlign: 'right' }}>Carry Forward</th><th style={{ textAlign: 'center' }}>Pay</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th/>}</tr></thead>
            <tbody>
              {types.map(t => (
                <tr key={t.id} style={{ opacity: t.active ? 1 : 0.55 }}>
                  <td><span className="hr-type"><span className="coa-code">{t.code}</span>{t.name}</span></td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{t.paid ? num(t.annualQuota) : '—'}</td>
                  <td style={{ textAlign: 'right', color: '#64748b' }}>{t.paid ? (num(t.carryForwardMax) ? `up to ${num(t.carryForwardMax)}` : 'Lapses') : '—'}</td>
                  <td style={{ textAlign: 'center' }}><span className={`hr-pay ${t.paid ? 'paid' : 'unpaid'}`}>{t.paid ? 'Paid' : 'Unpaid'}</span></td><td style={{ textAlign: 'center' }}><Badge s={t.active ? 'Active' : 'Off'}/></td>
                  {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }}>
                    <button className="coa-btn-edit" title="Edit" onClick={() => setTypeForm({ id: t.id, code: t.code, name: t.name, annualQuota: String(num(t.annualQuota)), paid: t.paid, carryForwardMax: String(num(t.carryForwardMax)), active: t.active })}><Pencil size={13}/></button>
                    <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => void removeType(t)}><Trash2 size={13}/></button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="trv-help" style={{ marginTop: 6 }}>Someone joining mid-year gets the yearly quota pro-rata for the months left. Unused paid leave carries forward up to the limit.</p>
      </section>

      <section className="hr-card hr-card-wide">
        <div className="hr-card-head">
          <b>Holidays</b>
          <span style={{ display: 'flex', gap: 8 }}>
            <select className="coa-filter-select" value={year} onChange={e => setYear(Number(e.target.value))}>{[year - 1, year, year + 1].map(y => <option key={y}>{y}</option>)}</select>
            {canWrite && <button className="coa-btn-outline" onClick={() => setHol({ date: `${year}-01-26`, name: '', optional: false })}><Plus size={14}/> Add Holiday</button>}
          </span>
        </div>
        <div className="coa-table-wrap">
          <table className="coa-table hr-compact">
            <thead><tr><th>Date</th><th>Day</th><th>Holiday</th><th style={{ textAlign: 'center' }}>Type</th>{canWrite && <th/>}</tr></thead>
            <tbody>
              {hols.length === 0 && <tr><td colSpan={5} className="coa-empty-row">No holidays for {year} yet.</td></tr>}
              {pagedHols.map(h => {
                const past = h.date < todayIso, next = h.id === nextHoliday?.id
                return (
                  <tr key={h.id} className={past ? 'hr-past' : undefined}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(h.date)}</td><td style={{ color: '#64748b' }}>{WEEKDAYS[new Date(`${h.date}T00:00:00`).getDay()]}</td>
                    <td>{h.name}{next && <span className="hr-next">Next holiday</span>}</td>
                    <td style={{ textAlign: 'center' }}><span className={`hr-pay ${h.optional ? 'optional' : 'paid'}`}>{h.optional ? 'Optional' : 'Holiday'}</span></td>
                    {canWrite && <td style={{ textAlign: 'right' }}><button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => void removeHol(h)}><Trash2 size={13}/></button></td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {pagerHols}
        <p className="trv-help" style={{ marginTop: 6 }}>Holidays are paid days off and aren't counted in leave. Optional holidays are only a reminder.</p>
      </section>

      {typeForm && (
        <Modal title={typeForm.id ? 'Edit Leave Type' : 'New Leave Type'} width={520} onClose={() => setTypeForm(null)} footer={<>
          <button className="coa-btn-outline" onClick={() => setTypeForm(null)}>Cancel</button><button className="coa-btn-primary" onClick={() => void saveType()}>Save</button>
        </>}>
          <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 2fr' }}>
            <label>Code <span className="req">*</span><input className={typeFe.cls('code')} value={typeForm.code} maxLength={10} onChange={e => setTypeForm({ ...typeForm, code: e.target.value.toUpperCase() })} placeholder="CL"/><FieldError msg={typeFe.errors.code}/></label>
            <label>Name <span className="req">*</span><input maxLength={80} className={typeFe.cls('name')} value={typeForm.name} onChange={e => { const name = e.target.value, taken = types.map(t => t.code); const follow = !typeForm.id && (!typeForm.code || typeForm.code === codeFromName(typeForm.name, taken, 3)); setTypeForm({ ...typeForm, name, ...(follow ? { code: codeFromName(name, taken, 3) } : {}) }) }} placeholder="Casual Leave"/><FieldError msg={typeFe.errors.name}/></label>
            <label className="trv-check coa-form-full"><input type="checkbox" checked={typeForm.paid} onChange={e => setTypeForm({ ...typeForm, paid: e.target.checked })}/> Paid leave (unpaid leave is deducted from salary)</label>
            {typeForm.paid && <>
              <label>Days per year<input type="number" min={0} step={0.5} value={typeForm.annualQuota} onChange={e => setTypeForm({ ...typeForm, annualQuota: e.target.value })}/></label>
              <label>Carry forward up to (days)<input type="number" min={0} step={0.5} value={typeForm.carryForwardMax} onChange={e => setTypeForm({ ...typeForm, carryForwardMax: e.target.value })} placeholder="0 = lapses"/></label>
            </>}
            <label>Status<select value={typeForm.active ? 'Active' : 'Inactive'} onChange={e => setTypeForm({ ...typeForm, active: e.target.value === 'Active' })}><option>Active</option><option>Inactive</option></select></label>
          </div>
        </Modal>
      )}
      {hol && (
        <Modal title="Add Holiday" width={440} onClose={() => setHol(null)} footer={<>
          <button className="coa-btn-outline" onClick={() => setHol(null)}>Cancel</button><button className="coa-btn-primary" onClick={() => void saveHol()}>Save</button>
        </>}>
          <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
            <label>Date <span className="req">*</span><input className={holFe.cls('date')} type="date" value={hol.date} onChange={e => setHol({ ...hol, date: e.target.value })}/><FieldError msg={holFe.errors.date}/></label>
            <label>Name <span className="req">*</span><input maxLength={120} className={holFe.cls('name')} value={hol.name} onChange={e => setHol({ ...hol, name: e.target.value })} placeholder="Republic Day"/><FieldError msg={holFe.errors.name}/></label>
            <label className="trv-check"><input type="checkbox" checked={hol.optional} onChange={e => setHol({ ...hol, optional: e.target.checked })}/> Optional holiday (still a working day)</label>
          </div>
        </Modal>
      )}
    </div>
  )
}
