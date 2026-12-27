/** Fleet → Fuel & Expenses: fuel fills (litres, full tank), tolls, repairs … per vehicle, with mileage and cost per km */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Pencil, Trash2, Fuel } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, Pagination, Segmented, errMsg, fmtDate } from '../travel/travelUi'
import { fromMax, clampFrom, clampTo, localToday } from '../../services/dates'
import { usePageSize } from '../shared/tableUtils'
import { PaymentAccountSelect } from '../shared/RecordPayment'

type Expense = {
  id: number; vehicleId: number; regNo: string; tripId: number | null; date: string; category: string; amount: number; litres: number | null
  odometer: number | null; fullTank: boolean; vendor: string; notes: string; createdBy: string
  /** The cash / bank account it was paid from (in the books as voucher FLX-<id>) */
  paidFrom?: string | null
}
type Summary = { vehicleId: number; regNo: string; name: string; type: string; litres: number; fuelCost: number; otherCost: number; serviceCost: number; totalCost: number; km: number; kmpl: number | null; costPerKm: number | null }
type Vehicle = { id: number; regNo: string; name: string; odometer: number; status: string }

const CATEGORIES = ['Fuel', 'Repair', 'Toll', 'Parking', 'Fine', 'Insurance', 'Other']
const today = () => new Date().toISOString().slice(0, 10)
const monthStart = () => `${today().slice(0, 8)}01`
const blank = () => ({ vehicleId: '', date: today(), category: 'Fuel', amount: '', litres: '', fullTank: true, odometer: '', vendor: '', notes: '', paidFrom: '' })

type Props = { vehicles: Vehicle[]; canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void; onVehiclesChanged: () => void }

export default function FleetExpenses({ vehicles, canWrite, onSuccess, onError, onVehiclesChanged }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [view, setView] = useState<'entries' | 'summary'>('entries')
  const [from, setFrom] = useState(monthStart)
  const [to, setTo] = useState(today)
  const [rows, setRows] = useState<Expense[]>([])
  const [summary, setSummary] = useState<Summary[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [vFilter, setVFilter] = useState('All')
  const [cFilter, setCFilter] = useState('All')
  const [page, setPage] = useState(1)

  const load = () => Promise.all([api.get<Expense[]>(`/fleet/expenses?from=${from}&to=${to}`), api.get<{ vehicles: Summary[] }>(`/fleet/expenses/summary?from=${from}&to=${to}`)])
    .then(([e, s]) => { setRows(e); setSummary(s.vehicles) }).catch(e => onError(errMsg(e, 'Could not load expenses'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [from, to])
  useEffect(() => { setPage(1) }, [view, search, vFilter, cFilter])

  const q = search.trim().toLowerCase()
  const fRows = useMemo(() => rows.filter(r => (vFilter === 'All' || String(r.vehicleId) === vFilter) && (cFilter === 'All' || r.category === cFilter)
    && (!q || [r.regNo, r.vendor, r.notes, r.category].some(x => (x ?? '').toLowerCase().includes(q)))), [rows, vFilter, cFilter, q])
  const fSum = useMemo(() => summary.filter(s => (vFilter === 'All' || String(s.vehicleId) === vFilter) && (!q || [s.regNo, s.name].some(x => (x ?? '').toLowerCase().includes(q)))), [summary, vFilter, q])
  const list = view === 'entries' ? fRows : fSum
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const total = fRows.reduce((s, r) => s + Number(r.amount), 0)
  const fuel = fRows.filter(r => r.category === 'Fuel')

  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null)
  const [edit, setEdit] = useState<number | null>(null)
  const fe = useFieldErrors(form)
  const [del, setDel] = useState<Expense | null>(null)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    if (!form) return
    if (!fe.validate({
      vehicleId: !form.vehicleId && 'Choose a vehicle.',
      amount:    !(Number(form.amount) > 0) && 'Enter the amount.',
    })) return
    setSaving(true)
    try {
      const body = { ...form, vehicleId: Number(form.vehicleId), odometer: form.odometer === '' ? null : Number(form.odometer) }
      if (edit) await api.put(`/fleet/expenses/${edit}`, body); else await api.post('/fleet/expenses', body)
      onSuccess(`${form.category} ${INR(form.amount)} ${edit ? 'updated' : 'added'}`); setForm(null); await load(); onVehiclesChanged()
    } catch (e) { onError(errMsg(e, 'Could not save')) } finally { setSaving(false) }
  }
  const remove = async () => {
    if (!del) return
    try { await api.delete(`/fleet/expenses/${del.id}`); onSuccess('Expense deleted'); setDel(null); await load() } catch (e) { onError(errMsg(e, 'Could not delete')) }
  }
  const pricePerL = form && form.category === 'Fuel' && Number(form.litres) > 0 && Number(form.amount) > 0 ? Number(form.amount) / Number(form.litres) : null

  return (<>
    <Segmented value={view} onChange={setView} options={[{ key: 'entries', label: 'Entries', count: rows.length }, { key: 'summary', label: 'Per Vehicle · Mileage' }]}/>
    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 160px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder="Search vehicle, vendor…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      <input max={fromMax(to)} type="date" className="coa-filter-select" value={from} onChange={e => clampFrom(e.target.value, to) && setFrom(clampFrom(e.target.value, to))} title="From"/>
      <input min={from || undefined} max={localToday()} type="date" className="coa-filter-select" value={to} onChange={e => clampTo(e.target.value, from) && setTo(clampTo(e.target.value, from))} title="To"/>
      <select className="coa-filter-select" value={vFilter} onChange={e => setVFilter(e.target.value)}>
        <option value="All">All Vehicles</option>{vehicles.map(v => <option key={v.id} value={v.id}>{v.regNo}</option>)}
      </select>
      {view === 'entries' && <select className="coa-filter-select" value={cFilter} onChange={e => setCFilter(e.target.value)}><option value="All">All Categories</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>}
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} disabled={!vehicles.length} onClick={() => { setEdit(null); setForm({ ...blank(), vehicleId: vFilter !== 'All' ? vFilter : '' }) }}><Plus size={14}/> Add Expense</button>}
    </div>

    {view === 'entries' && fRows.length > 0 && (
      <div className="fleet-kpis">
        <span><small>Total</small><b>{INR(total)}</b></span>
        <span><small>Fuel</small><b>{INR(fuel.reduce((s, r) => s + Number(r.amount), 0))}</b></span>
        <span><small>Litres</small><b>{fuel.reduce((s, r) => s + (Number(r.litres) || 0), 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} L</b></span>
        <span><small>Other</small><b>{INR(fRows.filter(r => r.category !== 'Fuel').reduce((s, r) => s + Number(r.amount), 0))}</b></span>
      </div>
    )}

    <div className="coa-table-wrap">
      <table className="coa-table">
        {view === 'entries' ? (<>
          <thead><tr><th>Date</th><th>Vehicle</th><th style={{ textAlign: 'center' }}>Category</th><th>Details</th><th style={{ textAlign: 'right' }}>Odometer</th><th style={{ textAlign: 'right' }}>Amount</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
          <tbody>
            {fRows.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : rows.length ? 'No expenses match.' : 'No expenses in this period — log fuel fills to get mileage (km/l).'}</td></tr>}
            {fRows.slice((page - 1) * pageSize, page * pageSize).map(r => (
              <tr key={r.id}>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{fmtDate(r.date)}</td>
                <td><span className="coa-code">{r.regNo}</span></td>
                <td style={{ textAlign: 'center' }}><Badge s={r.category}/></td>
                <td style={{ fontSize: '0.8rem' }}>
                  {r.category === 'Fuel' && r.litres != null && <span>{Number(r.litres)} L{Number(r.litres) > 0 && <span style={{ color: '#94a3b8' }}> @ ₹{(Number(r.amount) / Number(r.litres)).toFixed(2)}</span>}{r.fullTank && <span className="fleet-chip">Full tank</span>}</span>}
                  {r.vendor && <div style={{ color: '#475569' }}>{r.vendor}</div>}
                  {r.notes && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{r.notes}</div>}
                </td>
                <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{r.odometer != null ? `${r.odometer.toLocaleString('en-IN')} km` : '—'}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(r.amount)}</td>
                {canWrite && (
                  <td className="coa-actions" style={{ justifyContent: 'center' }}>
                    <button className="coa-btn-edit" title="Edit" onClick={() => { setEdit(r.id); setForm({ vehicleId: String(r.vehicleId), date: r.date.slice(0, 10), category: r.category, amount: String(r.amount), litres: r.litres != null ? String(r.litres) : '', fullTank: r.fullTank, odometer: r.odometer != null ? String(r.odometer) : '', vendor: r.vendor, notes: r.notes, paidFrom: r.paidFrom ?? '' }) }}><Pencil size={13}/></button>
                    <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDel(r)}><Trash2 size={13}/></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </>) : (<>
          <thead><tr><th>Vehicle</th><th style={{ textAlign: 'right' }}>Km Driven</th><th style={{ textAlign: 'right' }}>Fuel</th><th style={{ textAlign: 'right' }}>Mileage</th><th style={{ textAlign: 'right' }}>Other + Service</th><th style={{ textAlign: 'right' }}>Total Cost</th><th style={{ textAlign: 'right' }}>Cost / km</th></tr></thead>
          <tbody>
            {fSum.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : 'No vehicles.'}</td></tr>}
            {fSum.slice((page - 1) * pageSize, page * pageSize).map(s => (
              <tr key={s.vehicleId}>
                <td><div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}><span className="coa-code">{s.regNo}</span><span style={{ fontSize: '0.78rem', color: '#64748b' }}>{s.name || s.type}</span></div></td>
                <td style={{ textAlign: 'right' }}>{s.km ? `${s.km.toLocaleString('en-IN')} km` : '—'}</td>
                <td style={{ textAlign: 'right' }}>{INR(s.fuelCost)}{s.litres > 0 && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{s.litres} L</div>}</td>
                <td style={{ textAlign: 'right', fontWeight: 600, color: s.kmpl ? '#047857' : '#94a3b8' }} title={s.kmpl ? 'Between full-tank fills' : 'Needs two full-tank fills with odometer readings'}>{s.kmpl ? `${s.kmpl} km/l` : '—'}</td>
                <td style={{ textAlign: 'right' }}>{INR(s.otherCost + s.serviceCost)}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(s.totalCost)}</td>
                <td style={{ textAlign: 'right' }}>{s.costPerKm != null ? `₹${s.costPerKm.toFixed(2)}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </>)}
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun={view === 'entries' ? 'expense' : 'vehicle'} onPage={setPage}/>

    {form && (
      <Modal title={edit ? 'Edit Expense' : 'Add Expense'} width={640} expandable onClose={() => !saving && setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : edit ? 'Update' : 'Add Expense'}</button>
      </>}>
        <div className="fleet-cat-pick">
          {CATEGORIES.map(c => <button key={c} type="button" className={form.category === c ? 'on' : ''} onClick={() => setForm({ ...form, category: c })}>{c === 'Fuel' && <Fuel size={12}/>}{c}</button>)}
        </div>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Vehicle <span className="req">*</span>
            <select className={fe.cls('vehicleId')} value={form.vehicleId} onChange={e => setForm({ ...form, vehicleId: e.target.value })}><option value="">Choose…</option>{vehicles.map(v => <option key={v.id} value={v.id}>{v.regNo}{v.name ? ` · ${v.name}` : ''}</option>)}</select><FieldError msg={fe.errors.vehicleId}/></label>
          <label>Date<input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })}/></label>
          <label>Amount (₹) <span className="req">*</span><input className={fe.cls('amount')} type="number" min={0} step="0.01" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })}/><FieldError msg={fe.errors.amount}/></label>
          <label>Odometer (km)<input type="number" min={0} value={form.odometer} onChange={e => setForm({ ...form, odometer: e.target.value })} placeholder={vehicles.find(v => String(v.id) === form.vehicleId)?.odometer?.toString()}/></label>
          {form.category === 'Fuel' && (<>
            <label>Litres<input type="number" min={0} step="0.01" value={form.litres} onChange={e => setForm({ ...form, litres: e.target.value })}/></label>
            <label className="trv-check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={form.fullTank} onChange={e => setForm({ ...form, fullTank: e.target.checked })}/> Filled to full tank{pricePerL && <span style={{ color: '#94a3b8', marginLeft: 'auto' }}>₹{pricePerL.toFixed(2)}/L</span>}</label>
          </>)}
          <label>{form.category === 'Fuel' ? 'Fuel Station' : 'Paid To'}<input maxLength={120} value={form.vendor} onChange={e => setForm({ ...form, vendor: e.target.value })}/></label>
          <label>Notes<input maxLength={500} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}/></label>
          <PaymentAccountSelect endpoint="/fleet/expenses" remember="fleet" value={form.paidFrom} onChange={code => setForm(f => (f ? { ...f, paidFrom: code } : f))}/>
        </div>
        {form.category === 'Fuel' && <p className="trv-help">Mileage (km/l) is worked out between two full-tank fills that have odometer readings.</p>}
      </Modal>
    )}

    {del && (
      <Modal title="Delete Expense" width={400} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void remove()}>Delete</button>
      </>}><p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{del.category} {INR(del.amount)}</strong> for {del.regNo} on {fmtDate(del.date)}?</p></Modal>
    )}
  </>)
}
