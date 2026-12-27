/** Fleet → Maintenance: service schedules (every N km / N days) with due status, and service history */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Pencil, Trash2, Wrench } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, Pagination, Segmented, errMsg, fmtDate } from '../travel/travelUi'
import { usePageSize } from '../shared/tableUtils'
import { PaymentAccountSelect } from '../shared/RecordPayment'

type Schedule = {
  id: number; vehicleId: number; regNo: string; vehicleName: string; odometer: number; name: string; everyKm: number | null; everyDays: number | null
  lastKm: number | null; lastDate: string | null; nextKm: number | null; nextDate: string | null; kmLeft: number | null; daysLeft: number | null
  due: 'Overdue' | 'Due Soon' | 'OK' | 'Paused'; active: boolean; notes: string
}
type Record_ = { id: number; vehicleId: number; regNo: string; scheduleId: number | null; date: string; odometer: number | null; name: string; cost: number; vendor: string; notes: string; createdBy: string }
type Vehicle = { id: number; regNo: string; name: string; odometer: number; status: string }

const today = () => new Date().toISOString().slice(0, 10)
const PRESETS = [
  { name: 'Engine oil & filter', everyKm: 10000, everyDays: 180 }, { name: 'Tyre rotation', everyKm: 10000, everyDays: '' },
  { name: 'Brake inspection', everyKm: 20000, everyDays: 365 }, { name: 'AC service', everyKm: '', everyDays: 180 },
  { name: 'Insurance renewal', everyKm: '', everyDays: 365 }, { name: 'PUC certificate', everyKm: '', everyDays: 180 },
]

type Props = { vehicles: Vehicle[]; canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void; onVehiclesChanged: () => void }

export default function FleetService({ vehicles, canWrite, onSuccess, onError, onVehiclesChanged }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [view, setView] = useState<'schedules' | 'history'>('schedules')
  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [records, setRecords] = useState<Record_[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [page, setPage] = useState(1)

  const load = () => Promise.all([api.get<Schedule[]>('/fleet/services'), api.get<Record_[]>('/fleet/service-records')])
    .then(([s, r]) => { setSchedules(s); setRecords(r) }).catch(e => onError(errMsg(e, 'Could not load maintenance'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  useEffect(() => { setPage(1); setSearch(''); setFilter('All') }, [view])

  const q = search.trim().toLowerCase()
  const order = { Overdue: 0, 'Due Soon': 1, OK: 2, Paused: 3 }
  const fS = useMemo(() => schedules.filter(s => (filter === 'All' || s.due === filter) && (!q || [s.regNo, s.name].some(x => x.toLowerCase().includes(q))))
    .sort((a, b) => order[a.due] - order[b.due]), [schedules, filter, q]) // eslint-disable-line react-hooks/exhaustive-deps
  const fR = useMemo(() => records.filter(r => (filter === 'All' || String(r.vehicleId) === filter) && (!q || [r.regNo, r.name, r.vendor].some(x => x.toLowerCase().includes(q)))), [records, filter, q])
  const list = view === 'schedules' ? fS : fR
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const slice = <T,>(l: T[]) => l.slice((page - 1) * pageSize, page * pageSize)
  const due = { overdue: schedules.filter(s => s.due === 'Overdue').length, soon: schedules.filter(s => s.due === 'Due Soon').length }

  // ── Forms ───────────────────────────────────────────────────────────────────
  const [sForm, setSForm] = useState<{ vehicleId: string; name: string; everyKm: string; everyDays: string; lastKm: string; lastDate: string; active: boolean; notes: string } | null>(null)
  const [sEdit, setSEdit] = useState<number | null>(null)
  const sFe = useFieldErrors(sForm)
  const [done, setDone] = useState<{ s: Schedule; date: string; odometer: string; cost: string; vendor: string; notes: string; paidFrom?: string } | null>(null)
  const [rForm, setRForm] = useState<{ vehicleId: string; name: string; date: string; odometer: string; cost: string; vendor: string; notes: string; paidFrom?: string } | null>(null)
  const rFe = useFieldErrors(rForm)
  const [del, setDel] = useState<{ kind: 'schedule' | 'record'; id: number; label: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const run = async (fn: () => Promise<unknown>, msg: string, close: () => void) => {
    setSaving(true)
    try { await fn(); onSuccess(msg); close(); await load(); onVehiclesChanged() } catch (e) { onError(errMsg(e, 'Could not save')) } finally { setSaving(false) }
  }
  const vehicleOpts = vehicles.filter(v => v.status !== 'Inactive')

  return (<>
    <Segmented value={view} onChange={setView} options={[
      { key: 'schedules', label: 'Service Schedules', count: due.overdue + due.soon || undefined },
      { key: 'history', label: 'Service History', count: records.length },
    ]}/>
    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder="Search vehicle or service…" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
      </div>
      <select className="coa-filter-select" value={filter} onChange={e => { setFilter(e.target.value); setPage(1) }}>
        {view === 'schedules'
          ? <><option value="All">All Statuses</option>{['Overdue', 'Due Soon', 'OK', 'Paused'].map(s => <option key={s}>{s}</option>)}</>
          : <><option value="All">All Vehicles</option>{vehicles.map(v => <option key={v.id} value={v.id}>{v.regNo}</option>)}</>}
      </select>
      {canWrite && view === 'schedules' && <button className="coa-btn-primary" style={{ flexShrink: 0 }} disabled={!vehicleOpts.length} onClick={() => { setSEdit(null); setSForm({ vehicleId: '', name: '', everyKm: '', everyDays: '', lastKm: '', lastDate: today(), active: true, notes: '' }) }}><Plus size={14}/> New Schedule</button>}
      {canWrite && view === 'history' && <button className="coa-btn-primary" style={{ flexShrink: 0 }} disabled={!vehicleOpts.length} onClick={() => setRForm({ vehicleId: '', name: '', date: today(), odometer: '', cost: '', vendor: '', notes: '' })}><Plus size={14}/> Log Repair / Service</button>}
    </div>

    <div className="coa-table-wrap">
      <table className="coa-table">
        {view === 'schedules' ? (<>
          <thead><tr><th>Vehicle · Service</th><th>Every</th><th>Last Done</th><th>Next Due</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
          <tbody>
            {fS.length === 0 && <tr><td colSpan={6} className="coa-empty-row">{loading ? 'Loading…' : schedules.length ? 'No schedules match.' : 'No service schedules yet — e.g. engine oil every 10,000 km or 6 months.'}</td></tr>}
            {slice(fS).map(s => (
              <tr key={s.id}>
                <td><div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}><span className="coa-code">{s.regNo}</span><span style={{ fontSize: '0.82rem', fontWeight: 500 }}>{s.name}</span></div></td>
                <td style={{ fontSize: '0.8rem' }}>{[s.everyKm ? `${s.everyKm.toLocaleString('en-IN')} km` : '', s.everyDays ? `${s.everyDays} days` : ''].filter(Boolean).join(' or ')}</td>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{s.lastDate ? fmtDate(s.lastDate) : '—'}{s.lastKm != null && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>at {s.lastKm.toLocaleString('en-IN')} km</div>}</td>
                <td style={{ fontSize: '0.8rem' }}>
                  {s.nextKm != null && <div>{s.nextKm.toLocaleString('en-IN')} km <span style={{ color: (s.kmLeft ?? 1) <= 0 ? '#b91c1c' : '#94a3b8' }}>({(s.kmLeft ?? 0) <= 0 ? `${Math.abs(s.kmLeft ?? 0).toLocaleString('en-IN')} km over` : `${s.kmLeft!.toLocaleString('en-IN')} km left`})</span></div>}
                  {s.nextDate && <div>{fmtDate(s.nextDate)} <span style={{ color: (s.daysLeft ?? 1) <= 0 ? '#b91c1c' : '#94a3b8' }}>({(s.daysLeft ?? 0) <= 0 ? `${Math.abs(s.daysLeft ?? 0)} days late` : `in ${s.daysLeft} days`})</span></div>}
                </td>
                <td style={{ textAlign: 'center' }}><Badge s={s.due}/></td>
                {canWrite && (
                  <td className="coa-actions" style={{ justifyContent: 'center' }}>
                    <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Mark done" onClick={() => setDone({ s, date: today(), odometer: String(s.odometer), cost: '', vendor: '', notes: '' })}><Wrench size={13}/></button>
                    <button className="coa-btn-edit" title="Edit" onClick={() => { setSEdit(s.id); setSForm({ vehicleId: String(s.vehicleId), name: s.name, everyKm: s.everyKm ? String(s.everyKm) : '', everyDays: s.everyDays ? String(s.everyDays) : '', lastKm: s.lastKm != null ? String(s.lastKm) : '', lastDate: s.lastDate?.slice(0, 10) ?? '', active: s.active, notes: s.notes }) }}><Pencil size={13}/></button>
                    <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDel({ kind: 'schedule', id: s.id, label: `${s.regNo} · ${s.name}` })}><Trash2 size={13}/></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </>) : (<>
          <thead><tr><th>Date</th><th>Vehicle · Work</th><th style={{ textAlign: 'right' }}>Odometer</th><th>Vendor</th><th style={{ textAlign: 'right' }}>Cost</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
          <tbody>
            {fR.length === 0 && <tr><td colSpan={6} className="coa-empty-row">{loading ? 'Loading…' : 'No service history yet.'}</td></tr>}
            {slice(fR).map(r => (
              <tr key={r.id}>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{fmtDate(r.date)}</td>
                <td><div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}><span className="coa-code">{r.regNo}</span><span style={{ fontSize: '0.82rem', fontWeight: 500 }}>{r.name}</span>{r.notes && <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{r.notes}</span>}</div></td>
                <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{r.odometer != null ? `${r.odometer.toLocaleString('en-IN')} km` : '—'}</td>
                <td style={{ fontSize: '0.8rem' }}>{r.vendor || '—'}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(r.cost)}</td>
                {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }}><button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDel({ kind: 'record', id: r.id, label: `${r.regNo} · ${r.name} on ${fmtDate(r.date)}` })}><Trash2 size={13}/></button></td>}
              </tr>
            ))}
          </tbody>
        </>)}
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun={view === 'schedules' ? 'schedule' : 'record'} onPage={setPage}/>

    {sForm && (
      <Modal title={sEdit ? 'Edit Service Schedule' : 'New Service Schedule'} width={640} expandable onClose={() => !saving && setSForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setSForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" disabled={saving} onClick={() => {
          if (!sFe.validate({
            vehicleId: !sForm.vehicleId && 'Choose a vehicle.',
            name:      !sForm.name.trim() && 'Service name is required.',
            everyKm:   !(Number(sForm.everyKm) > 0) && !(Number(sForm.everyDays) > 0) && 'Set a km or days interval.',
          })) return
          const body = { ...sForm, vehicleId: Number(sForm.vehicleId) }
          void run(() => sEdit ? api.put(`/fleet/service-schedules/${sEdit}`, body) : api.post('/fleet/service-schedules', body), `Schedule "${sForm.name}" saved`, () => setSForm(null))
        }}>{saving ? 'Saving…' : sEdit ? 'Update' : 'Add Schedule'}</button>
      </>}>
        {!sEdit && (
          <div className="fleet-presets">
            <span>Quick pick:</span>
            {PRESETS.map(p => <button key={p.name} type="button" onClick={() => setSForm({ ...sForm, name: p.name, everyKm: String(p.everyKm), everyDays: String(p.everyDays) })}>{p.name}</button>)}
          </div>
        )}
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Vehicle <span className="req">*</span>
            <select className={sFe.cls('vehicleId')} value={sForm.vehicleId} disabled={!!sEdit} onChange={e => { const v = vehicles.find(x => String(x.id) === e.target.value); setSForm({ ...sForm, vehicleId: e.target.value, lastKm: sForm.lastKm || (v ? String(v.odometer) : '') }) }}>
              <option value="">Choose…</option>{vehicleOpts.map(v => <option key={v.id} value={v.id}>{v.regNo}{v.name ? ` · ${v.name}` : ''}</option>)}
            </select><FieldError msg={sFe.errors.vehicleId}/></label>
          <label>Service <span className="req">*</span><input maxLength={80} className={sFe.cls('name')} value={sForm.name} onChange={e => setSForm({ ...sForm, name: e.target.value })} placeholder="Engine oil & filter"/><FieldError msg={sFe.errors.name}/></label>
          <label>Every (km)<input className={sFe.cls('everyKm')} type="number" min={0} value={sForm.everyKm} onChange={e => setSForm({ ...sForm, everyKm: e.target.value })} placeholder="10000"/><FieldError msg={sFe.errors.everyKm}/></label>
          <label>Every (days)<input type="number" min={0} value={sForm.everyDays} onChange={e => setSForm({ ...sForm, everyDays: e.target.value })} placeholder="180"/></label>
          <label>Last Done at (km)<input type="number" min={0} value={sForm.lastKm} onChange={e => setSForm({ ...sForm, lastKm: e.target.value })}/></label>
          <label>Last Done On<input type="date" value={sForm.lastDate} onChange={e => setSForm({ ...sForm, lastDate: e.target.value })}/></label>
          <label>Status<select value={sForm.active ? 'Active' : 'Paused'} onChange={e => setSForm({ ...sForm, active: e.target.value === 'Active' })}><option>Active</option><option>Paused</option></select></label>
          <p className="trv-help" style={{ alignSelf: 'end' }}>Due when either limit is reached; “due soon” within 500 km or 7 days.</p>
          <label className="coa-form-full">Notes<textarea maxLength={500} rows={2} value={sForm.notes} onChange={e => setSForm({ ...sForm, notes: e.target.value })}/></label>
        </div>
      </Modal>
    )}

    {done && (
      <Modal title={`Service Done · ${done.s.regNo} · ${done.s.name}`} width={520} onClose={() => !saving && setDone(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDone(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" disabled={saving} onClick={() => void run(() => api.post(`/fleet/service-schedules/${done.s.id}/done`, { ...done, odometer: done.odometer === '' ? null : Number(done.odometer) }), `${done.s.name} done — next one scheduled`, () => setDone(null))}>{saving ? 'Saving…' : 'Save'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Date<input type="date" value={done.date} onChange={e => setDone({ ...done, date: e.target.value })}/></label>
          <label>Odometer (km)<input type="number" min={0} value={done.odometer} onChange={e => setDone({ ...done, odometer: e.target.value })}/></label>
          <label>Cost (₹)<input type="number" min={0} value={done.cost} onChange={e => setDone({ ...done, cost: e.target.value })}/></label>
          <label>Garage / Vendor<input maxLength={120} value={done.vendor} onChange={e => setDone({ ...done, vendor: e.target.value })}/></label>
          {Number(done.cost) > 0 && <PaymentAccountSelect endpoint="/fleet/expenses" remember="fleet" value={done.paidFrom ?? ''} onChange={code => setDone(d => (d ? { ...d, paidFrom: code } : d))}/>}
          <label className="coa-form-full">Notes<textarea maxLength={500} rows={2} value={done.notes} onChange={e => setDone({ ...done, notes: e.target.value })}/></label>
        </div>
      </Modal>
    )}

    {rForm && (
      <Modal title="Log Repair / Service" width={600} onClose={() => !saving && setRForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setRForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" disabled={saving} onClick={() => {
          if (!rFe.validate({
            vehicleId: !rForm.vehicleId && 'Choose a vehicle.',
            name:      !rForm.name.trim() && 'Describe the work done.',
          })) return
          void run(() => api.post('/fleet/service-records', { ...rForm, vehicleId: Number(rForm.vehicleId), odometer: rForm.odometer === '' ? null : Number(rForm.odometer) }), 'Service logged', () => setRForm(null))
        }}>{saving ? 'Saving…' : 'Save'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Vehicle <span className="req">*</span><select className={rFe.cls('vehicleId')} value={rForm.vehicleId} onChange={e => setRForm({ ...rForm, vehicleId: e.target.value })}><option value="">Choose…</option>{vehicleOpts.map(v => <option key={v.id} value={v.id}>{v.regNo}</option>)}</select><FieldError msg={rFe.errors.vehicleId}/></label>
          <label>Work Done <span className="req">*</span><input maxLength={120} className={rFe.cls('name')} value={rForm.name} onChange={e => setRForm({ ...rForm, name: e.target.value })} placeholder="Brake pads replaced"/><FieldError msg={rFe.errors.name}/></label>
          <label>Date<input type="date" value={rForm.date} onChange={e => setRForm({ ...rForm, date: e.target.value })}/></label>
          <label>Odometer (km)<input type="number" min={0} value={rForm.odometer} onChange={e => setRForm({ ...rForm, odometer: e.target.value })}/></label>
          <label>Cost (₹)<input type="number" min={0} value={rForm.cost} onChange={e => setRForm({ ...rForm, cost: e.target.value })}/></label>
          <label>Garage / Vendor<input maxLength={120} value={rForm.vendor} onChange={e => setRForm({ ...rForm, vendor: e.target.value })}/></label>
          {Number(rForm.cost) > 0 && <PaymentAccountSelect endpoint="/fleet/expenses" remember="fleet" value={rForm.paidFrom ?? ''} onChange={code => setRForm(f => (f ? { ...f, paidFrom: code } : f))}/>}
          <label className="coa-form-full">Notes<textarea maxLength={500} rows={2} value={rForm.notes} onChange={e => setRForm({ ...rForm, notes: e.target.value })}/></label>
        </div>
      </Modal>
    )}

    {del && (
      <Modal title="Delete" width={400} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void run(() => api.delete(del.kind === 'schedule' ? `/fleet/service-schedules/${del.id}` : `/fleet/service-records/${del.id}`), 'Deleted', () => setDel(null))}>Delete</button>
      </>}><p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{del.label}</strong>? This cannot be undone.</p></Modal>
    )}
  </>)
}
