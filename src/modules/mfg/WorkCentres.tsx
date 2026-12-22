/** Manufacturing → Work Centres: machines, lines and labour with a cost per hour (used for routing and job cards) */
import { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2 } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, errMsg } from '../travel/travelUi'
import { n, type WorkCentre } from './mfgTypes'
import { usePagedRows } from '../shared/tableUtils'
import { codeFromName } from '../../services/autoCode'

type Props = { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }
const blank = { code: '', name: '', kind: 'Machine', costPerHour: '', hoursPerDay: '8', active: true, notes: '' }

export default function WorkCentres({ canWrite, onSuccess, onError }: Props) {
  const [rows, setRows] = useState<WorkCentre[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<typeof blank | null>(null)
  const [edit, setEdit] = useState<number | null>(null)
  const fe = useFieldErrors(form)
  const load = () => api.get<WorkCentre[]>('/mfg/work-centres').then(setRows).catch(e => onError(errMsg(e, 'Could not load work centres'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  const save = async () => {
    if (!form || !fe.validate({
      code:        !form.code.trim() && 'Code is required.',
      name:        !form.name.trim() && 'Name is required.',
      hoursPerDay: !!form.hoursPerDay && !(Number(form.hoursPerDay) > 0 && Number(form.hoursPerDay) <= 24) && 'Hours per day must be between 1 and 24.',
    })) return
    try {
      const body = { ...form, costPerHour: Number(form.costPerHour) || 0, hoursPerDay: Number(form.hoursPerDay) || 8 }
      if (edit) await api.put(`/mfg/work-centres/${edit}`, body); else await api.post('/mfg/work-centres', body)
      setForm(null); await load(); onSuccess('Work centre saved')
    } catch (e) { onError(errMsg(e, 'Could not save')) }
  }
  const remove = async (w: WorkCentre) => {
    try { const r = await api.delete<{ deactivated?: boolean } | undefined>(`/mfg/work-centres/${w.id}`); await load(); onSuccess(r?.deactivated ? `${w.name} is used in routings, so it was switched off` : `${w.name} deleted`) } catch (e) { onError(errMsg(e, 'Could not delete')) }
  }
  const { paged, pager } = usePagedRows(rows, 'work centre')

  return (<>
    <div className="coa-toolbar">
      <p className="trv-help" style={{ flex: 1 }}>Each operation in a routing runs on a work centre; its hourly cost puts labour and machine time into the product cost.</p>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => { setEdit(null); setForm({ ...blank }) }}><Plus size={14}/> Add Work Centre</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Code</th><th>Name</th><th>Type</th><th style={{ textAlign: 'right' }}>Cost / Hour</th><th style={{ textAlign: 'right' }}>Hours / Day</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : 'No work centres yet — add your machines, lines and benches.'}</td></tr>}
          {paged.map(w => (
            <tr key={w.id} style={{ opacity: w.active ? 1 : 0.55 }}>
              <td><span className="coa-code">{w.code}</span></td><td><b style={{ fontSize: '0.84rem' }}>{w.name}</b>{w.notes && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{w.notes}</div>}</td>
              <td style={{ fontSize: '0.8rem' }}>{w.kind}</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(w.costPerHour)}</td><td style={{ textAlign: 'right' }}>{n(w.hoursPerDay)}</td>
              <td style={{ textAlign: 'center' }}><Badge s={w.active ? 'Active' : 'Off'}/></td>
              {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }}>
                <button className="coa-btn-edit" title="Edit" onClick={() => { setEdit(w.id); setForm({ code: w.code, name: w.name, kind: w.kind, costPerHour: String(n(w.costPerHour)), hoursPerDay: String(n(w.hoursPerDay)), active: w.active, notes: w.notes }) }}><Pencil size={13}/></button>
                <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => void remove(w)}><Trash2 size={13}/></button>
              </td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pager}
    {form && (
      <Modal title={edit ? 'Edit Work Centre' : 'New Work Centre'} width={560} onClose={() => setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)}>Cancel</button><button className="coa-btn-primary" onClick={() => void save()}>Save</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 2fr' }}>
          <label>Code <span className="req">*</span><input className={fe.cls('code')} value={form.code} maxLength={20} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="CUT"/><FieldError msg={fe.errors.code}/></label>
          <label>Name <span className="req">*</span><input maxLength={120} className={fe.cls('name')} value={form.name} onChange={e => { const name = e.target.value, taken = rows.map(r => r.code); const follow = edit === null && (!form.code || form.code === codeFromName(form.name, taken)); setForm({ ...form, name, ...(follow ? { code: codeFromName(name, taken) } : {}) }) }} placeholder="Panel saw"/><FieldError msg={fe.errors.name}/></label>
          <label>Type<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}><option>Machine</option><option>Line</option><option>Labour</option></select></label>
          <label>Cost per hour (₹)<input type="number" min={0} value={form.costPerHour} onChange={e => setForm({ ...form, costPerHour: e.target.value })} placeholder="machine + operator"/></label>
          <label>Hours per day<input className={fe.cls('hoursPerDay')} type="number" min={1} max={24} value={form.hoursPerDay} onChange={e => setForm({ ...form, hoursPerDay: e.target.value })}/><FieldError msg={fe.errors.hoursPerDay}/></label>
          <label>Status<select value={form.active ? 'Active' : 'Inactive'} onChange={e => setForm({ ...form, active: e.target.value === 'Active' })}><option>Active</option><option>Inactive</option></select></label>
          <label className="coa-form-full">Notes<input maxLength={500} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}/></label>
        </div>
      </Modal>
    )}
  </>)
}
