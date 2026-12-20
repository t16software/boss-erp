/** Assets → Categories: default depreciation method, life, WDV rate, salvage % and ledger account (new assets copy these) */
import { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2 } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, Modal, errMsg } from '../travel/travelUi'
import { n, methodLabel, type Category, type Lookups } from './assetTypes'
import { usePagedRows } from '../shared/tableUtils'
import SearchSelect from '../shared/SearchSelect'

type Props = { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }
const blank = { name: '', method: 'SLM', usefulLifeMonths: '60', wdvRatePct: '', salvagePct: '5', assetCoaCode: '', active: true }

export default function Categories({ canWrite, onSuccess, onError }: Props) {
  const [rows, setRows] = useState<Category[]>([])
  const [accounts, setAccounts] = useState<Lookups['assetAccounts']>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<typeof blank | null>(null)
  const [edit, setEdit] = useState<number | null>(null)
  const fe = useFieldErrors(form)
  const load = () => api.get<Category[]>('/assets/categories').then(setRows).catch(e => onError(errMsg(e, 'Could not load categories'))).finally(() => setLoading(false))
  useEffect(() => {
    void load()
    api.get<Lookups>('/assets/lookups').then(l => setAccounts(l.assetAccounts)).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const save = async () => {
    if (!form || !fe.validate({
      name:             !form.name.trim() && 'Category name is required.',
      usefulLifeMonths: form.method === 'SLM' && !(Number(form.usefulLifeMonths) > 0 && Number(form.usefulLifeMonths) <= 1200) && 'Useful life must be between 1 and 1200 months.',
      wdvRatePct:       form.method === 'WDV' && !(Number(form.wdvRatePct) > 0 && Number(form.wdvRatePct) <= 100) && 'WDV rate must be between 0 and 100%.',
      salvagePct:       (Number(form.salvagePct) < 0 || Number(form.salvagePct) > 100) && 'Salvage % must be between 0 and 100.',
    })) return
    try {
      const body = { ...form, usefulLifeMonths: Number(form.usefulLifeMonths) || 0, wdvRatePct: Number(form.wdvRatePct) || 0, salvagePct: Number(form.salvagePct) || 0 }
      if (edit) await api.put(`/assets/categories/${edit}`, body); else await api.post('/assets/categories', body)
      setForm(null); await load(); onSuccess('Category saved')
    } catch (e) { onError(errMsg(e, 'Could not save')) }
  }
  const remove = async (c: Category) => {
    try { const r = await api.delete<{ deactivated?: boolean } | undefined>(`/assets/categories/${c.id}`); await load(); onSuccess(r?.deactivated ? `${c.name} has assets, so it was switched off` : `${c.name} deleted`) }
    catch (e) { onError(errMsg(e, 'Could not delete')) }
  }
  const { paged, pager } = usePagedRows(rows, 'category')

  return (<>
    <div className="coa-toolbar">
      <p className="trv-help" style={{ flex: 1 }}>New assets take these defaults (you can change them per asset). Lives and WDV rates follow Companies Act Schedule II. The ledger account is where the asset's cost is posted.</p>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => { setEdit(null); setForm({ ...blank }) }}><Plus size={14}/> Add Category</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Category</th><th>Default method</th><th style={{ textAlign: 'right' }}>WDV rate</th><th style={{ textAlign: 'right' }}>Salvage</th><th>Ledger account</th><th style={{ textAlign: 'right' }}>Assets</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : 'No categories.'}</td></tr>}
          {paged.map(c => (
            <tr key={c.id} style={{ opacity: c.active ? 1 : 0.55 }}>
              <td><b style={{ fontSize: '0.84rem' }}>{c.name}</b></td><td style={{ fontSize: '0.8rem' }}>{methodLabel(c)}</td>
              <td style={{ textAlign: 'right' }}>{n(c.wdvRatePct) ? `${n(c.wdvRatePct)}%` : '—'}</td><td style={{ textAlign: 'right' }}>{n(c.salvagePct)}%</td>
              <td style={{ fontSize: '0.8rem' }}>{c.assetCoaCode ? <><span className="coa-code">{c.assetCoaCode}</span> {c.coaName}</> : <span style={{ color: '#94a3b8' }}>Other Fixed Assets (auto)</span>}</td>
              <td style={{ textAlign: 'right' }}>{c.assetCount}</td><td style={{ textAlign: 'center' }}><Badge s={c.active ? 'Active' : 'Off'}/></td>
              {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }}>
                <button className="coa-btn-edit" title="Edit" onClick={() => { setEdit(c.id); setForm({ name: c.name, method: c.method, usefulLifeMonths: String(c.usefulLifeMonths), wdvRatePct: String(n(c.wdvRatePct)), salvagePct: String(n(c.salvagePct)), assetCoaCode: c.assetCoaCode, active: c.active }) }}><Pencil size={13}/></button>
                <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => void remove(c)}><Trash2 size={13}/></button>
              </td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pager}
    {form && (
      <Modal title={edit ? 'Edit Category' : 'New Category'} width={600} onClose={() => setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)}>Cancel</button><button className="coa-btn-primary" onClick={() => void save()}>Save</button>
      </>}>
        <div className="coa-form-grid">
          <label className="coa-form-full">Name <span className="req">*</span><input maxLength={80} className={fe.cls('name')} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/><FieldError msg={fe.errors.name}/></label>
          <label>Method<select value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}><option value="SLM">Straight line (SLM)</option><option value="WDV">Written down value (WDV)</option><option value="NONE">Not depreciated</option></select></label>
          <label>Useful life (months)<input className={fe.cls('usefulLifeMonths')} type="number" min={0} value={form.usefulLifeMonths} onChange={e => setForm({ ...form, usefulLifeMonths: e.target.value })}/><FieldError msg={fe.errors.usefulLifeMonths}/></label>
          <label>WDV rate (% a year)<input className={fe.cls('wdvRatePct')} type="number" min={0} max={100} step="0.01" value={form.wdvRatePct} onChange={e => setForm({ ...form, wdvRatePct: e.target.value })}/><FieldError msg={fe.errors.wdvRatePct}/></label>
          <label>Salvage (% of cost)<input className={fe.cls('salvagePct')} type="number" min={0} max={100} value={form.salvagePct} onChange={e => setForm({ ...form, salvagePct: e.target.value })}/><FieldError msg={fe.errors.salvagePct}/></label>
          <label className="coa-form-full">Ledger account<SearchSelect className="" value={form.assetCoaCode} emptyLabel="Other Fixed Assets (created automatically)" ariaLabel="Ledger account"
            onChange={v => setForm({ ...form, assetCoaCode: String(v) })} options={accounts.map(a => ({ value: a.code, label: a.name, hint: a.code }))}/></label>
          <label>Status<select value={form.active ? 'Active' : 'Inactive'} onChange={e => setForm({ ...form, active: e.target.value === 'Active' })}><option>Active</option><option>Inactive</option></select></label>
        </div>
      </Modal>
    )}
  </>)
}
