/** Tours & Travel → Price Plans (tariffs used to price cab bookings) */
import { useMemo, useState } from 'react'
import { Plus, Search, Pencil, Trash2 } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, Pagination, errMsg } from './travelUi'
import { usePageSize } from '../shared/tableUtils'

export type PlanType = 'local' | 'outstation' | 'transfer' | 'daily'
export type Tariff = {
  id: number; name: string; planType: PlanType; vehicleType: string; baseFare: number; includedKm: number; includedHours: number
  perKm: number; perHour: number; minKmPerDay: number; driverAllowance: number; nightCharge: number; gstPct: number; active: boolean; notes: string
}
export const PLAN_LABEL: Record<PlanType, string> = { local: 'Local package', outstation: 'Outstation', transfer: 'Transfer', daily: 'Daily rental' }
const PLAN_HELP: Record<PlanType, string> = {
  local: 'A package fare covers the first hours and km (e.g. 4 h / 40 km); extra km and extra hours are charged on top.',
  outstation: 'Charged per km on the larger of the km driven or the minimum km per day × days, plus a driver allowance per day.',
  transfer: 'A flat fare for airport / station drops covering some km; extra km on top.',
  daily: 'A rental per day that includes some km per day; extra km and a driver allowance per day on top.',
}
const VEHICLE_TYPES = ['Car', 'SUV', 'MUV', 'Tempo Traveller', 'Mini Bus', 'Bus', 'Van', 'Other']
const num = (v: unknown) => Number(v) || 0

/** One-line summary of a plan's rates */
export function rateSummary(t: Tariff): string {
  switch (t.planType) {
    case 'local': return `${INR(t.baseFare)} for ${num(t.includedHours)} h / ${num(t.includedKm)} km · +${INR(t.perKm)}/km · +${INR(t.perHour)}/h`
    case 'outstation': return `${INR(t.perKm)}/km · min ${num(t.minKmPerDay)} km/day · DA ${INR(t.driverAllowance)}/day`
    case 'transfer': return `${INR(t.baseFare)} up to ${num(t.includedKm)} km · +${INR(t.perKm)}/km`
    case 'daily': return `${INR(t.baseFare)}/day incl. ${num(t.includedKm)} km · +${INR(t.perKm)}/km · DA ${INR(t.driverAllowance)}/day`
  }
}

const blank = { name: '', planType: 'local' as PlanType, vehicleType: 'Car', baseFare: '', includedKm: '', includedHours: '', perKm: '', perHour: '', minKmPerDay: '', driverAllowance: '', nightCharge: '', gstPct: '5', active: true, notes: '' }

type Props = { tariffs: Tariff[]; setTariffs: (f: (l: Tariff[]) => Tariff[]) => void; canWrite: boolean; loading: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function PricePlans({ tariffs, setTariffs, canWrite, loading, onSuccess, onError }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('All')
  const [page, setPage] = useState(1)
  const [form, setForm] = useState<typeof blank | null>(null)
  const [editId, setEditId] = useState<number | null>(null)
  const fe = useFieldErrors(form)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<Tariff | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return tariffs.filter(t => (typeFilter === 'All' || t.planType === typeFilter) && (!q || [t.name, t.vehicleType].some(s => s.toLowerCase().includes(q))))
  }, [tariffs, search, typeFilter])
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const open = (t?: Tariff) => {
    setEditId(t?.id ?? null)
    setForm(t ? { ...blank, ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, typeof v === 'number' ? String(v) : v])), active: t.active, planType: t.planType } as typeof blank : { ...blank })
  }
  const save = async () => {
    if (!form) return
    if (!fe.validate({ name: !form.name.trim() && 'Plan name is required.' })) return
    setSaving(true)
    try {
      const saved = editId ? await api.put<Tariff>(`/travel/tariffs/${editId}`, form) : await api.post<Tariff>('/travel/tariffs', form)
      setTariffs(l => editId ? l.map(x => x.id === saved.id ? saved : x) : [...l, saved])
      setForm(null); onSuccess(`Price plan "${saved.name}" ${editId ? 'updated' : 'added'}`)
    } catch (e) { onError(errMsg(e, 'Could not save the price plan')) } finally { setSaving(false) }
  }
  const remove = async (t: Tariff) => {
    try { await api.delete(`/travel/tariffs/${t.id}`); setTariffs(l => l.filter(x => x.id !== t.id)); onSuccess(`"${t.name}" deleted`); setConfirmDelete(null) }
    catch (e) { onError(errMsg(e, 'Could not delete')); setConfirmDelete(null) }
  }

  const f = form
  const field = (key: keyof typeof blank, label: string, hint?: string) => f && (
    <label>{label}{hint && <small style={{ fontWeight: 400, color: '#94a3b8' }}> {hint}</small>}
      <input type="number" min={0} step="any" value={String(f[key])} onChange={e => setForm({ ...f, [key]: e.target.value })}/>
    </label>
  )

  return (<>
    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder="Search plan or vehicle type…" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
      </div>
      <select className="coa-filter-select" value={typeFilter} onChange={e => { setTypeFilter(e.target.value); setPage(1) }}>
        <option value="All">All Plan Types</option>
        {(Object.keys(PLAN_LABEL) as PlanType[]).map(k => <option key={k} value={k}>{PLAN_LABEL[k]}</option>)}
      </select>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => open()}><Plus size={14}/> New Price Plan</button>}
    </div>

    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Plan</th><th>Type</th><th>Vehicle</th><th>Rates</th><th style={{ textAlign: 'right' }}>Night</th><th style={{ textAlign: 'right' }}>GST</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {paged.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : tariffs.length ? 'No plans match.' : 'No price plans yet — add your local, outstation, transfer and daily rates.'}</td></tr>}
          {paged.map(t => (
            <tr key={t.id} style={{ cursor: canWrite ? 'pointer' : undefined, opacity: t.active ? 1 : 0.6 }} onClick={() => canWrite && open(t)}>
              <td style={{ fontWeight: 600 }}>{t.name}</td>
              <td><span className={`trv-type trv-type--${t.planType}`}>{PLAN_LABEL[t.planType]}</span></td>
              <td style={{ fontSize: '0.8rem' }}>{t.vehicleType}</td>
              <td style={{ fontSize: '0.78rem', color: '#475569' }}>{rateSummary(t)}</td>
              <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{num(t.nightCharge) ? INR(t.nightCharge) : '—'}</td>
              <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{num(t.gstPct)}%</td>
              <td style={{ textAlign: 'center' }}><Badge s={t.active ? 'Active' : 'Inactive'}/></td>
              {canWrite && (
                <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                  <button className="coa-btn-edit" title="Edit" onClick={() => open(t)}><Pencil size={13}/></button>
                  <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setConfirmDelete(t)}><Trash2 size={13}/></button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={filtered.length} noun="plan" onPage={setPage}/>

    {f && (
      <Modal title={editId ? 'Edit Price Plan' : 'New Price Plan'} width={760} expandable onClose={() => !saving && setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : editId ? 'Update' : 'Add Plan'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <label style={{ gridColumn: 'span 2' }}>Plan Name <span className="req">*</span>
            <input maxLength={100} value={f.name} onChange={e => setForm({ ...f, name: e.target.value })} placeholder="e.g. Sedan Local 4h/40km" className={fe.cls('name')}/><FieldError msg={fe.errors.name}/></label>
          <label>Vehicle Type<select value={f.vehicleType} onChange={e => setForm({ ...f, vehicleType: e.target.value })}>{VEHICLE_TYPES.map(v => <option key={v}>{v}</option>)}</select></label>
          <label>Plan Type <span className="req">*</span>
            <select value={f.planType} onChange={e => setForm({ ...f, planType: e.target.value as PlanType })}>
              {(Object.keys(PLAN_LABEL) as PlanType[]).map(k => <option key={k} value={k}>{PLAN_LABEL[k]}</option>)}
            </select></label>
          <p className="coa-form-full trv-help" style={{ gridColumn: 'span 2' }}>{PLAN_HELP[f.planType]}</p>

          {f.planType === 'local' && <>{field('baseFare', 'Package Fare (₹)')}{field('includedHours', 'Included Hours')}{field('includedKm', 'Included Km')}{field('perKm', 'Extra per Km (₹)')}{field('perHour', 'Extra per Hour (₹)')}</>}
          {f.planType === 'outstation' && <>{field('perKm', 'Rate per Km (₹)')}{field('minKmPerDay', 'Minimum Km per Day')}{field('driverAllowance', 'Driver Allowance / Day (₹)')}{field('baseFare', 'Base Fare (₹)', 'optional')}</>}
          {f.planType === 'transfer' && <>{field('baseFare', 'Transfer Fare (₹)')}{field('includedKm', 'Included Km')}{field('perKm', 'Extra per Km (₹)')}</>}
          {f.planType === 'daily' && <>{field('baseFare', 'Rental per Day (₹)')}{field('includedKm', 'Included Km per Day')}{field('perKm', 'Extra per Km (₹)')}{field('driverAllowance', 'Driver Allowance / Day (₹)')}</>}
          {field('nightCharge', 'Night Charge (₹)', 'per night, 10 pm – 6 am')}
          {field('gstPct', 'GST %')}
          <label>Status<select value={f.active ? 'Active' : 'Inactive'} onChange={e => setForm({ ...f, active: e.target.value === 'Active' })}><option>Active</option><option>Inactive</option></select></label>
          <label className="coa-form-full">Notes<textarea maxLength={1000} rows={2} value={f.notes} onChange={e => setForm({ ...f, notes: e.target.value })} placeholder="Terms shown to staff, e.g. tolls & parking extra"/></label>
        </div>
      </Modal>
    )}

    {confirmDelete && (
      <Modal title="Delete Price Plan" width={400} onClose={() => setConfirmDelete(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void remove(confirmDelete)}>Delete</button>
      </>}>
        <p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{confirmDelete.name}</strong>? Plans already used by bookings can only be set to Inactive.</p>
      </Modal>
    )}
  </>)
}
