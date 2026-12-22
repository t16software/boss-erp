/** Tours & Travel → Offers & Coupons: discount codes for cab bookings, tour packages and bus tickets */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Pencil, Trash2, Copy } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, Pagination, errMsg, fmtDate } from './travelUi'
import { usePageSize } from '../shared/tableUtils'
import { randomCode } from '../../services/autoCode'

type Coupon = {
  id: number; code: string; kind: 'pct' | 'flat'; value: number; maxDiscount: number; minAmount: number; appliesTo: 'all' | 'cab' | 'tour' | 'bus'
  validFrom: string | null; validTo: string | null; maxUses: number; usedCount: number; active: boolean
}
const SCOPE: Record<Coupon['appliesTo'], string> = { all: 'All bookings', cab: 'Cab bookings', tour: 'Tour packages', bus: 'Bus tickets' }
const blank = { code: '', kind: 'pct' as 'pct' | 'flat', value: '', maxDiscount: '', minAmount: '', appliesTo: 'all' as Coupon['appliesTo'], validFrom: '', validTo: '', maxUses: '', active: true }
const today = () => new Date().toISOString().slice(0, 10)

/** Live state of a coupon for the list */
function state(c: Coupon) {
  if (!c.active) return 'Paused'
  if (c.validTo && c.validTo < today()) return 'Expired'
  if (c.validFrom && c.validFrom > today()) return 'Scheduled'
  if (c.maxUses > 0 && c.usedCount >= c.maxUses) return 'Used Up'
  return 'Active'
}

type Props = { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function Coupons({ canWrite, onSuccess, onError }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [rows, setRows] = useState<Coupon[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [page, setPage] = useState(1)
  const load = () => api.get<Coupon[]>('/travel/coupons').then(setRows).catch(e => onError(errMsg(e, 'Could not load coupons'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  useEffect(() => setPage(1), [search, filter])

  const list = useMemo(() => rows.filter(c => (filter === 'All' || state(c) === filter) && (!search.trim() || c.code.toLowerCase().includes(search.trim().toLowerCase()))), [rows, filter, search])
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))

  const [form, setForm] = useState<typeof blank | null>(null)
  const [edit, setEdit] = useState<number | null>(null)
  const fe = useFieldErrors(form)
  const [del, setDel] = useState<Coupon | null>(null)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    if (!form) return
    if (!fe.validate({
      code:    !form.code.trim() && 'Coupon code is required.',
      value:   !(Number(form.value) > 0) ? 'Enter the discount.' : form.kind === 'pct' && Number(form.value) > 100 && 'Percentage cannot exceed 100.',
      validTo: !!form.validFrom && !!form.validTo && form.validTo < form.validFrom && 'Valid To must be on or after Valid From.',
    })) return
    setSaving(true)
    try {
      const body = { ...form, value: Number(form.value), maxDiscount: Number(form.maxDiscount) || 0, minAmount: Number(form.minAmount) || 0, maxUses: Number(form.maxUses) || 0 }
      const saved = edit ? await api.put<Coupon>(`/travel/coupons/${edit}`, body) : await api.post<Coupon>('/travel/coupons', body)
      setRows(l => edit ? l.map(x => x.id === saved.id ? saved : x) : [saved, ...l])
      setForm(null); onSuccess(`Coupon ${saved.code} ${edit ? 'updated' : 'created'}`)
    } catch (e) { onError(errMsg(e, 'Could not save the coupon')) } finally { setSaving(false) }
  }
  const remove = async (c: Coupon) => {
    try { await api.delete(`/travel/coupons/${c.id}`); setRows(l => l.filter(x => x.id !== c.id)); onSuccess(`${c.code} deleted`) } catch (e) { onError(errMsg(e, 'Could not delete')) } finally { setDel(null) }
  }
  const offText = (c: { kind: string; value: number | string; maxDiscount: number | string }) =>
    c.kind === 'pct' ? `${Number(c.value)}% off${Number(c.maxDiscount) > 0 ? ` (up to ${INR(c.maxDiscount)})` : ''}` : `${INR(c.value)} off`

  return (<>
    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder="Search code…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      <select className="coa-filter-select" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="All">All Coupons</option>{['Active', 'Scheduled', 'Expired', 'Used Up', 'Paused'].map(s => <option key={s}>{s}</option>)}
      </select>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => { setEdit(null); setForm({ ...blank, code: randomCode('DEAL') }) }}><Plus size={14}/> New Coupon</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Code</th><th>Discount</th><th>For</th><th>Valid</th><th style={{ textAlign: 'right' }}>Used</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : rows.length ? 'No coupons match.' : 'No coupons yet — create one for a festival offer, e.g. DIWALI10.'}</td></tr>}
          {list.slice((page - 1) * pageSize, page * pageSize).map(c => (
            <tr key={c.id}>
              <td><span className="coa-code" style={{ letterSpacing: '0.04em' }}>{c.code}</span>
                <button className="coa-btn-edit" style={{ marginLeft: 6, width: 22, height: 22 }} title="Copy code" onClick={() => { void navigator.clipboard?.writeText(c.code); onSuccess(`${c.code} copied`) }}><Copy size={11}/></button></td>
              <td style={{ fontWeight: 600, color: '#047857' }}>{offText(c)}{Number(c.minAmount) > 0 && <div style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 400 }}>on {INR(c.minAmount)} or more</div>}</td>
              <td style={{ fontSize: '0.8rem' }}>{SCOPE[c.appliesTo]}</td>
              <td style={{ fontSize: '0.8rem', color: '#475569' }}>{c.validFrom || c.validTo ? `${c.validFrom ? fmtDate(c.validFrom) : '…'} – ${c.validTo ? fmtDate(c.validTo) : '…'}` : 'Always'}</td>
              <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{c.usedCount}{c.maxUses > 0 ? ` / ${c.maxUses}` : ''}</td>
              <td style={{ textAlign: 'center' }}><Badge s={state(c)}/></td>
              {canWrite && (
                <td className="coa-actions" style={{ justifyContent: 'center' }}>
                  <button className="coa-btn-edit" title="Edit" onClick={() => { setEdit(c.id); setForm({ code: c.code, kind: c.kind, value: String(Number(c.value)), maxDiscount: Number(c.maxDiscount) ? String(Number(c.maxDiscount)) : '', minAmount: Number(c.minAmount) ? String(Number(c.minAmount)) : '', appliesTo: c.appliesTo, validFrom: c.validFrom ?? '', validTo: c.validTo ?? '', maxUses: c.maxUses ? String(c.maxUses) : '', active: c.active }) }}><Pencil size={13}/></button>
                  <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDel(c)}><Trash2 size={13}/></button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun="coupon" onPage={setPage}/>

    {form && (
      <Modal title={edit ? 'Edit Coupon' : 'New Coupon'} width={620} expandable onClose={() => !saving && setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : edit ? 'Update' : 'Create Coupon'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Code <span className="req">*</span><input maxLength={30} value={form.code} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') })} placeholder="DIWALI10" className={fe.cls('code')} style={{ letterSpacing: '0.05em', fontWeight: 600 }}/><FieldError msg={fe.errors.code}/></label>
          <label>For<select value={form.appliesTo} onChange={e => setForm({ ...form, appliesTo: e.target.value as Coupon['appliesTo'] })}>{Object.entries(SCOPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Type<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as 'pct' | 'flat' })}><option value="pct">Percentage off</option><option value="flat">Flat amount off</option></select></label>
          <label>{form.kind === 'pct' ? 'Percentage (%)' : 'Amount (₹)'} <span className="req">*</span><input type="number" min={0} max={form.kind === 'pct' ? 100 : undefined} className={fe.cls('value')} value={form.value} onChange={e => setForm({ ...form, value: e.target.value })}/><FieldError msg={fe.errors.value}/></label>
          {form.kind === 'pct' && <label>Max Discount (₹)<input type="number" min={0} value={form.maxDiscount} placeholder="no cap" onChange={e => setForm({ ...form, maxDiscount: e.target.value })}/></label>}
          <label>Minimum Booking (₹)<input type="number" min={0} value={form.minAmount} placeholder="any amount" onChange={e => setForm({ ...form, minAmount: e.target.value })}/></label>
          <label>Valid From<input type="date" value={form.validFrom} onChange={e => setForm({ ...form, validFrom: e.target.value })}/></label>
          <label>Valid To<input type="date" className={fe.cls('validTo')} value={form.validTo} min={form.validFrom || undefined} onChange={e => setForm({ ...form, validTo: e.target.value })}/><FieldError msg={fe.errors.validTo}/></label>
          <label>Max Uses<input type="number" min={0} value={form.maxUses} placeholder="unlimited" onChange={e => setForm({ ...form, maxUses: e.target.value })}/></label>
          <label>Status<select value={form.active ? 'Active' : 'Paused'} onChange={e => setForm({ ...form, active: e.target.value === 'Active' })}><option>Active</option><option>Paused</option></select></label>
        </div>
        {Number(form.value) > 0 && <p className="trv-help" style={{ marginTop: 10 }}>Customers get <b>{offText(form)}</b> on {SCOPE[form.appliesTo].toLowerCase()}{Number(form.minAmount) > 0 ? ` of ${INR(form.minAmount)} or more` : ''}. The discount is taken before GST.</p>}
      </Modal>
    )}
    {del && (
      <Modal title="Delete Coupon" width={400} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void remove(del)}>Delete</button>
      </>}><p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete coupon <strong>{del.code}</strong>? Bookings that used it keep their discount.{del.usedCount ? ' To stop new use but keep history, set it to Paused instead.' : ''}</p></Modal>
    )}
  </>)
}
