/** Assets → Register: list, add / edit (purchase posts CAP voucher), detail with schedule, transfer, service log, sale / write-off */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Trash2, Search, ArrowRightLeft, Wrench, Ban, Download } from 'lucide-react'
import { api } from '../../services/api'
import { csvCell } from '../../services/csv'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, Segmented, errMsg, fmtDate } from '../travel/travelUi'
import { n, isLive, methodLabel, type Asset, type AssetDetail, type Category, type Lookups, type Maintenance } from './assetTypes'
import { multiBranch } from '../../services/branchScope'
import { usePagedRows } from '../shared/tableUtils'
import BranchTag from '../shared/BranchTag'
import SearchSelect from '../shared/SearchSelect'
import { RecordInternalNotes } from '../shared/InternalNotes'

type Props = { canWrite: boolean; openId: number | null; setOpenId: (id: number | null) => void; onSuccess: (m: string) => void; onError: (m: string) => void }
type Filter = 'live' | 'maint' | 'gone' | 'all'

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const blank = () => ({
  assetCode: '', name: '', categoryId: '', serialNo: '', makeModel: '', branchCode: '', location: '', custodianId: '', vendorName: '', invoiceNo: '',
  purchaseDate: today(), inUseDate: today(), cost: '', salvageValue: '', method: 'SLM', usefulLifeMonths: '60', wdvRatePct: '', status: 'Active',
  warrantyUntil: '', amcUntil: '', insuranceUntil: '', notes: '', paidFrom: '', existing: false, openingDep: '', openingUpto: '',
})
type Form = ReturnType<typeof blank>

function exportCsv(rows: Asset[]) {
  const head = ['Code', 'Name', 'Category', 'Serial No', 'Branch', 'Location', 'Custodian', 'Purchase Date', 'Put to Use', 'Cost', 'Accumulated Dep', 'Book Value', 'Method', 'Depreciated Up To', 'Status']
  const esc = csvCell
  const lines = rows.map(a => [a.assetCode, a.name, a.categoryName, a.serialNo, a.branchCode, a.location, a.custodianName ?? '', a.purchaseDate, a.inUseDate,
    n(a.cost), n(a.accumDep), a.bookValue, methodLabel(a), a.depreciatedUpto ?? '', a.status].map(esc).join(','))
  const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }))
  const link = document.createElement('a'); link.href = url; link.download = `asset-register-${today()}.csv`; link.click(); URL.revokeObjectURL(url)
}

export default function Register({ canWrite, openId, setOpenId, onSuccess, onError }: Props) {
  const [rows, setRows] = useState<Asset[]>([])
  const [cats, setCats] = useState<Category[]>([])
  const [lk, setLk] = useState<Lookups>({ branches: [], employees: [], assetAccounts: [], moneyAccounts: [] })
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('live')
  const [catFilter, setCatFilter] = useState('')
  const [form, setForm] = useState<Form | null>(null)
  const [edit, setEdit] = useState<Asset | null>(null)
  const fe = useFieldErrors(form)
  const [busy, setBusy] = useState(false)

  const load = () => api.get<Asset[]>('/assets').then(setRows).catch(e => onError(errMsg(e, 'Could not load assets'))).finally(() => setLoading(false))
  useEffect(() => {
    void load()
    api.get<Category[]>('/assets/categories').then(setCats).catch(() => {})
    api.get<Lookups>('/assets/lookups').then(setLk).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const shown = useMemo(() => rows.filter(a =>
    (filter === 'all' || (filter === 'live' && isLive(a.status)) || (filter === 'maint' && a.status === 'In Maintenance') || (filter === 'gone' && !isLive(a.status))) &&
    (!catFilter || String(a.categoryId) === catFilter) &&
    (!q || `${a.assetCode} ${a.name} ${a.serialNo} ${a.location} ${a.custodianName ?? ''} ${a.branchCode}`.toLowerCase().includes(q.toLowerCase()))), [rows, filter, catFilter, q])
  const totals = shown.reduce((s, a) => ({ cost: s.cost + n(a.cost), accum: s.accum + n(a.accumDep), book: s.book + a.bookValue }), { cost: 0, accum: 0, book: 0 })

  const pickCategory = (f: Form, id: string): Form => {
    const c = cats.find(x => String(x.id) === id)
    if (!c) return { ...f, categoryId: id }
    const cost = Number(f.cost) || 0
    return { ...f, categoryId: id, method: c.method, usefulLifeMonths: String(c.usefulLifeMonths), wdvRatePct: String(n(c.wdvRatePct)),
      salvageValue: f.salvageValue || (cost ? String(Math.round(cost * n(c.salvagePct)) / 100) : '') }
  }
  const startEdit = (a: Asset) => {
    setEdit(a)
    setForm({ ...blank(), assetCode: a.assetCode, name: a.name, categoryId: String(a.categoryId), serialNo: a.serialNo, makeModel: a.makeModel, branchCode: a.branchCode,
      location: a.location, custodianId: a.custodianId ? String(a.custodianId) : '', vendorName: a.vendorName, invoiceNo: a.invoiceNo, purchaseDate: a.purchaseDate,
      inUseDate: a.inUseDate, cost: String(n(a.cost)), salvageValue: String(n(a.salvageValue)), method: a.method, usefulLifeMonths: String(a.usefulLifeMonths),
      wdvRatePct: String(n(a.wdvRatePct)), status: a.status, warrantyUntil: a.warrantyUntil ?? '', amcUntil: a.amcUntil ?? '', insuranceUntil: a.insuranceUntil ?? '', notes: a.notes })
  }
  // A new asset shows the code it will get (Number Series); left as shown, the server numbers it on save
  const [suggested, setSuggested] = useState('')
  const save = async () => {
    if (!form) return
    // Same rules as the server (server/routes/assets.ts)
    const cost = Number(form.cost) || 0, salvage = Number(form.salvageValue) || 0, openingDep = Number(form.openingDep) || 0
    if (!fe.validate({
      name:             !form.name.trim() && 'Asset name is required.',
      categoryId:       !form.categoryId && 'Choose a category.',
      purchaseDate:     !form.purchaseDate ? 'Purchase date is required.' : form.purchaseDate > today() && 'Purchase date can\'t be in the future.',
      inUseDate:        !!form.inUseDate && form.inUseDate < form.purchaseDate && '"Put to use" date can\'t be before the purchase date.',
      cost:             !(cost > 0) && 'Enter the asset cost.',
      salvageValue:     (salvage < 0 || salvage > cost) && 'Salvage value must be between 0 and the cost.',
      usefulLifeMonths: form.method === 'SLM' && !(Number(form.usefulLifeMonths) > 0 && Number(form.usefulLifeMonths) <= 1200) && 'Useful life must be between 1 and 1200 months.',
      wdvRatePct:       form.method === 'WDV' && !(Number(form.wdvRatePct) > 0 && Number(form.wdvRatePct) <= 100) && 'WDV rate must be between 0 and 100%.',
      openingDep:       !edit && form.existing && (openingDep < 0 || openingDep > cost - salvage + 0.001) && 'Can\'t be more than cost less salvage value.',
      openingUpto:      !edit && form.existing && openingDep > 0 && (!form.openingUpto ? 'Enter the date the earlier depreciation runs up to.'
        : !!form.inUseDate && form.openingUpto < form.inUseDate && 'This date is before the asset was put to use.'),
    })) return
    setBusy(true)
    try {
      const body = { ...form, assetCode: !edit && form.assetCode === suggested ? '' : form.assetCode, cost: Number(form.cost) || 0, salvageValue: Number(form.salvageValue) || 0, usefulLifeMonths: Number(form.usefulLifeMonths) || 0,
        wdvRatePct: Number(form.wdvRatePct) || 0, categoryId: Number(form.categoryId), custodianId: Number(form.custodianId) || null,
        openingDep: form.existing ? Number(form.openingDep) || 0 : 0, openingUpto: form.existing ? form.openingUpto : '', paidFrom: form.existing ? '' : form.paidFrom }
      if (edit) await api.put(`/assets/${edit.id}`, body); else await api.post('/assets', body)
      setForm(null); await load(); onSuccess(edit ? 'Asset updated' : body.paidFrom ? 'Asset added and purchase posted to the ledger' : 'Asset added')
    } catch (e) { onError(errMsg(e, 'Could not save the asset')) } finally { setBusy(false) }
  }
  const remove = async (a: Asset) => {
    if (!confirm(`Delete ${a.assetCode} ${a.name}?${a.purchaseVoucher ? ` Its purchase voucher ${a.purchaseVoucher} will be reversed.` : ''}`)) return
    try { await api.delete(`/assets/${a.id}`); await load(); onSuccess(`${a.assetCode} deleted`) } catch (e) { onError(errMsg(e, 'Could not delete')) }
  }

  const set = (patch: Partial<Form>) => setForm(f => (f ? { ...f, ...patch } : f))
  const live = rows.filter(a => isLive(a.status)).length
  const { paged, pager } = usePagedRows(shown, 'asset')

  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
      <Segmented value={filter} onChange={setFilter} options={[
        { key: 'live', label: 'In use', count: live }, { key: 'maint', label: 'In maintenance', count: rows.filter(a => a.status === 'In Maintenance').length },
        { key: 'gone', label: 'Disposed', count: rows.length - live }, { key: 'all', label: 'All', count: rows.length }]}/>
      <SearchSelect className="coa-select" style={{ maxWidth: 200 }} value={catFilter} emptyLabel="All categories"
        onChange={v => setCatFilter(String(v))} options={cats.map(c => ({ value: c.id, label: c.name }))}/>
      <div className="coa-search" style={{ flex: 1, minWidth: 180, display: 'flex', alignItems: 'center', gap: 6 }}>
        <Search size={14}/><input maxLength={100} value={q} onChange={e => setQ(e.target.value)} placeholder="Code, name, serial, location, custodian…" style={{ flex: 1 }}/>
      </div>
      <button className="coa-btn-outline" onClick={() => exportCsv(shown)} disabled={!shown.length}><Download size={14}/> Export</button>
      {canWrite && <button className="coa-btn-primary" onClick={() => { setEdit(null); setForm(blank()); api.get<{ code: string }>('/assets/next-code').then(r => { setSuggested(r.code); setForm(f => (f && !f.assetCode ? { ...f, assetCode: r.code } : f)) }).catch(() => {}) }}><Plus size={14}/> Add Asset</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Code</th><th>Asset</th><th>Category</th><th>Location / Custodian</th><th>In Use From</th><th style={{ textAlign: 'right' }}>Cost</th><th style={{ textAlign: 'right' }}>Depreciated</th><th style={{ textAlign: 'right' }}>Book Value</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {shown.length === 0 && <tr><td colSpan={10} className="coa-empty-row">{loading ? 'Loading…' : rows.length ? 'No assets match.' : 'No assets yet — add your machinery, computers, furniture and vehicles.'}</td></tr>}
          {paged.map(a => (
            <tr key={a.id} style={{ cursor: 'pointer', opacity: isLive(a.status) ? 1 : 0.6 }} onClick={() => setOpenId(a.id)}>
              <td><span className="coa-code">{a.assetCode}</span></td>
              <td><b style={{ fontSize: '0.84rem' }}>{a.name}</b>{(a.serialNo || a.makeModel) && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{[a.makeModel, a.serialNo && `S/N ${a.serialNo}`].filter(Boolean).join(' · ')}</div>}</td>
              <td style={{ fontSize: '0.8rem' }}>{a.categoryName}<div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>{methodLabel(a)}</div></td>
              <td style={{ fontSize: '0.8rem' }}>{a.branchCode && <BranchTag code={a.branchCode} always/>}{a.location && <span style={{ marginLeft: a.branchCode ? 6 : 0 }}>{a.location}</span>}{!a.branchCode && !a.location && '—'}{a.custodianName && <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{a.custodianName}</div>}</td>
              <td style={{ fontSize: '0.8rem' }}>{fmtDate(a.inUseDate)}</td>
              <td style={{ textAlign: 'right' }}>{INR(a.cost)}</td>
              <td style={{ textAlign: 'right', color: '#64748b' }}>{INR(a.accumDep)}</td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(a.bookValue)}</td>
              <td style={{ textAlign: 'center' }}><Badge s={a.status}/></td>
              {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                {isLive(a.status) && <button className="coa-btn-edit" title="Edit" onClick={() => startEdit(a)}><Pencil size={13}/></button>}
                {isLive(a.status) && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => void remove(a)}><Trash2 size={13}/></button>}
              </td>}
            </tr>
          ))}
        </tbody>
        {shown.length > 0 && <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={5}>{shown.length} asset{shown.length === 1 ? '' : 's'}</td><td style={{ textAlign: 'right' }}>{INR(totals.cost)}</td><td style={{ textAlign: 'right' }}>{INR(totals.accum)}</td><td style={{ textAlign: 'right' }}>{INR(totals.book)}</td><td colSpan={canWrite ? 2 : 1}/></tr></tfoot>}
      </table>
    </div>
    {pager}

    {form && (
      <Modal title={edit ? `Edit ${edit.assetCode}` : 'New Asset'} width={820} onClose={() => setForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setForm(null)}>Cancel</button><button className="coa-btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          <label className="coa-form-full" style={{ gridColumn: 'span 2' }}>Asset name <span className="req">*</span><input maxLength={160} className={fe.cls('name')} value={form.name} onChange={e => set({ name: e.target.value })} placeholder="CNC lathe, Dell laptop, Tata Ace…"/><FieldError msg={fe.errors.name}/></label>
          <label>Asset code<input maxLength={30} value={form.assetCode} disabled={!!edit} onChange={e => set({ assetCode: e.target.value.toUpperCase() })} placeholder="Auto (AST0001)"/></label>
          <label>Category <span className="req">*</span><SearchSelect className={fe.cls('categoryId')} value={form.categoryId} placeholder="Search category…" ariaLabel="Category"
            onChange={v => setForm(pickCategory(form, String(v)))} options={cats.filter(c => c.active || String(c.id) === form.categoryId).map(c => ({ value: c.id, label: c.name }))}/><FieldError msg={fe.errors.categoryId}/></label>
          <label>Make / model<input maxLength={120} value={form.makeModel} onChange={e => set({ makeModel: e.target.value })}/></label>
          <label>Serial no.<input maxLength={80} value={form.serialNo} onChange={e => set({ serialNo: e.target.value })}/></label>
          {multiBranch() && (<label>Branch<select value={form.branchCode} disabled={!!edit?.branchCode} onChange={e => set({ branchCode: e.target.value })} title={edit?.branchCode ? 'Use Transfer to move it to another branch' : undefined}>
            <option value="">—</option>{lk.branches.map(b => <option key={b.code} value={b.code}>{b.code} · {b.name}</option>)}</select></label>)}
          <label>Location<input maxLength={120} value={form.location} onChange={e => set({ location: e.target.value })} placeholder="Factory floor, 2nd floor…"/></label>
          <label>Custodian<SearchSelect className="" value={form.custodianId} placeholder="Search employee…" ariaLabel="Custodian"
            onChange={v => set({ custodianId: String(v) })} options={lk.employees.map(x => ({ value: x.id, label: x.name, hint: x.empCode }))}/></label>

          <label>Vendor<input maxLength={160} value={form.vendorName} onChange={e => set({ vendorName: e.target.value })}/></label>
          <label>Invoice no.<input maxLength={60} value={form.invoiceNo} onChange={e => set({ invoiceNo: e.target.value })}/></label>
          <label>Status<select value={form.status} onChange={e => set({ status: e.target.value })}><option>Active</option><option>In Maintenance</option><option>Idle</option></select></label>
          <label>Purchase date <span className="req">*</span><input className={fe.cls('purchaseDate')} type="date" value={form.purchaseDate} max={today()} onChange={e => set({ purchaseDate: e.target.value, inUseDate: form.inUseDate < e.target.value ? e.target.value : form.inUseDate })}/><FieldError msg={fe.errors.purchaseDate}/></label>
          <label>Put to use on<input className={fe.cls('inUseDate')} type="date" value={form.inUseDate} min={form.purchaseDate} onChange={e => set({ inUseDate: e.target.value })}/><FieldError msg={fe.errors.inUseDate}/></label>
          <label>Cost (₹) <span className="req">*</span><input className={fe.cls('cost')} type="number" min={0} value={form.cost} onChange={e => set({ cost: e.target.value })} placeholder="incl. freight & installation"/><FieldError msg={fe.errors.cost}/></label>

          <label>Depreciation method<select value={form.method} onChange={e => set({ method: e.target.value })}>
            <option value="SLM">Straight line (SLM)</option><option value="WDV">Written down value (WDV)</option><option value="NONE">Not depreciated (land)</option></select></label>
          {form.method === 'SLM' && <label>Useful life (months)<input className={fe.cls('usefulLifeMonths')} type="number" min={1} value={form.usefulLifeMonths} onChange={e => set({ usefulLifeMonths: e.target.value })}/><FieldError msg={fe.errors.usefulLifeMonths}/></label>}
          {form.method === 'WDV' && <label>WDV rate (% a year)<input className={fe.cls('wdvRatePct')} type="number" min={0} max={100} step="0.01" value={form.wdvRatePct} onChange={e => set({ wdvRatePct: e.target.value })}/><FieldError msg={fe.errors.wdvRatePct}/></label>}
          {form.method === 'NONE' && <span/>}
          <label>Salvage value (₹)<input className={fe.cls('salvageValue')} type="number" min={0} value={form.salvageValue} onChange={e => set({ salvageValue: e.target.value })} placeholder="residual at end of life"/><FieldError msg={fe.errors.salvageValue}/></label>

          <label>Warranty until<input type="date" value={form.warrantyUntil} onChange={e => set({ warrantyUntil: e.target.value })}/></label>
          <label>AMC until<input type="date" value={form.amcUntil} onChange={e => set({ amcUntil: e.target.value })}/></label>
          <label>Insurance until<input type="date" value={form.insuranceUntil} onChange={e => set({ insuranceUntil: e.target.value })}/></label>

          {!edit && (<>
            <label className="trv-check coa-form-full" style={{ gridColumn: '1 / -1' }}><input type="checkbox" checked={form.existing} onChange={e => set({ existing: e.target.checked })}/> Already owned before using this system (its cost is already in the books — no purchase voucher)</label>
            {form.existing ? (<>
              <label>Depreciation already charged (₹)<input className={fe.cls('openingDep')} type="number" min={0} value={form.openingDep} onChange={e => set({ openingDep: e.target.value })}/><FieldError msg={fe.errors.openingDep}/></label>
              <label>…charged up to<input className={fe.cls('openingUpto')} type="date" value={form.openingUpto} min={form.inUseDate} onChange={e => set({ openingUpto: e.target.value })}/><FieldError msg={fe.errors.openingUpto}/></label>
              <span/>
            </>) : (
              <label style={{ gridColumn: 'span 2' }}>Paid from (posts the purchase voucher)<SearchSelect className="" value={form.paidFrom} emptyLabel="Don't post — I'll record the purchase myself" ariaLabel="Paid from"
                onChange={v => set({ paidFrom: String(v) })} options={lk.moneyAccounts.map(a => ({ value: a.code, label: a.name, hint: a.code }))}/></label>
            )}
          </>)}
          <label className="coa-form-full" style={{ gridColumn: '1 / -1' }}>Notes<input maxLength={1000} value={form.notes} onChange={e => set({ notes: e.target.value })}/></label>
        </div>
        {edit && (edit.purchaseVoucher || n(edit.accumDep) > n(edit.openingDep)) && <p className="trv-help" style={{ marginTop: 8 }}>Cost and dates are locked once posted. Changing method, life or salvage value applies to depreciation from now on.</p>}
        {edit && <RecordInternalNotes path="assets" id={edit.id} party="vendor" readOnly={!canWrite}/>}
      </Modal>
    )}

    {openId && <AssetDetailModal id={openId} canWrite={canWrite} lk={lk} onClose={() => setOpenId(null)} onChanged={() => void load()} onSuccess={onSuccess} onError={onError}/>}
  </>)
}

// ── Detail ──────────────────────────────────────────────────────────────────────
type DTab = 'details' | 'schedule' | 'maintenance' | 'transfers'

function AssetDetailModal({ id, canWrite, lk, onClose, onChanged, onSuccess, onError }: {
  id: number; canWrite: boolean; lk: Lookups; onClose: () => void; onChanged: () => void; onSuccess: (m: string) => void; onError: (m: string) => void
}) {
  const [a, setA] = useState<AssetDetail | null>(null)
  const [tab, setTab] = useState<DTab>('details')
  const [action, setAction] = useState<'transfer' | 'dispose' | 'service' | null>(null)
  const [svcEdit, setSvcEdit] = useState<Maintenance | null>(null)
  const load = () => api.get<AssetDetail>(`/assets/${id}`).then(setA).catch(e => { onError(errMsg(e, 'Could not load the asset')); onClose() })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [id])
  const done = (msg: string) => { setAction(null); setSvcEdit(null); void load(); onChanged(); onSuccess(msg) }
  if (!a) return null
  const live = isLive(a.status)
  const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderBottom: '1px solid #f1f5f9', fontSize: '0.83rem' }}><span style={{ color: '#64748b' }}>{k}</span><span style={{ textAlign: 'right', fontWeight: 500 }}>{v || '—'}</span></div>

  return (
    <Modal title={`${a.assetCode} · ${a.name}`} width={880} onClose={onClose} footer={<>
      {canWrite && live && <>
        <button className="coa-btn-outline" onClick={() => setAction('service')}><Wrench size={14}/> Log service</button>
        <button className="coa-btn-outline" onClick={() => setAction('transfer')}><ArrowRightLeft size={14}/> Transfer</button>
        <button className="coa-btn-outline" style={{ color: '#dc2626' }} onClick={() => setAction('dispose')}><Ban size={14}/> Sell / write off</button>
      </>}
      <button className="coa-btn-primary" onClick={onClose}>Close</button>
    </>}>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
        {[['Cost', INR(a.cost)], ['Depreciated', INR(a.accumDep)], ['Book value', INR(a.bookValue)], ['Maintenance spend', INR(a.maintenanceCost)]].map(([k, v]) => (
          <div key={k} style={{ flex: '1 1 150px', background: '#f8fafc', borderRadius: 10, padding: '10px 14px' }}><div style={{ fontSize: '0.72rem', color: '#64748b' }}>{k}</div><div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{v}</div></div>
        ))}
      </div>
      <Segmented value={tab} onChange={setTab} options={[{ key: 'details', label: 'Details' }, { key: 'schedule', label: 'Depreciation schedule' },
        { key: 'maintenance', label: 'Maintenance', count: a.maintenance.length }, { key: 'transfers', label: 'Transfers', count: a.transfers.length }]}/>
      <div style={{ marginTop: 12 }}>
        {tab === 'details' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0 28px' }}>
            <div>
              <Row k="Status" v={<Badge s={a.status}/>}/><Row k="Category" v={a.categoryName}/><Row k="Make / model" v={a.makeModel}/><Row k="Serial no." v={a.serialNo}/>
              <Row k="Branch" v={a.branchCode && `${a.branchCode}${a.branchName ? ` · ${a.branchName}` : ''}`}/><Row k="Location" v={a.location}/>
              <Row k="Custodian" v={a.custodianName && `${a.custodianName} (${a.custodianCode})`}/><Row k="Vendor / invoice" v={[a.vendorName, a.invoiceNo].filter(Boolean).join(' · ')}/>
              <Row k="Warranty / AMC / insurance" v={[a.warrantyUntil && `W ${fmtDate(a.warrantyUntil)}`, a.amcUntil && `AMC ${fmtDate(a.amcUntil)}`, a.insuranceUntil && `Ins ${fmtDate(a.insuranceUntil)}`].filter(Boolean).join(' · ')}/>
            </div>
            <div>
              <Row k="Purchased" v={fmtDate(a.purchaseDate)}/><Row k="Put to use" v={fmtDate(a.inUseDate)}/><Row k="Method" v={methodLabel(a)}/>
              <Row k="Salvage value" v={INR(a.salvageValue)}/><Row k="Depreciated up to" v={a.depreciatedUpto ? fmtDate(a.depreciatedUpto) : 'Not yet'}/>
              {n(a.openingDep) > 0 && <Row k="Charged before this system" v={INR(a.openingDep)}/>}
              <Row k="Ledger account" v={a.assetCoaCode}/><Row k="Purchase voucher" v={a.purchaseVoucher}/>
              {!live && <><Row k={a.status === 'Written Off' ? 'Written off on' : 'Sold on'} v={fmtDate(a.disposalDate)}/><Row k="Sale amount" v={INR(a.disposalAmount)}/>
                <Row k={n(a.disposalGain) >= 0 ? 'Gain' : 'Loss'} v={<span style={{ color: n(a.disposalGain) >= 0 ? '#16a34a' : '#dc2626' }}>{INR(Math.abs(n(a.disposalGain)))}</span>}/><Row k="Disposal voucher" v={a.disposalVoucher}/></>}
            </div>
            {a.notes && <p className="trv-help" style={{ gridColumn: '1 / -1', marginTop: 8 }}>{a.notes}</p>}
          </div>
        )}
        {tab === 'schedule' && (
          <div className="coa-table-wrap"><table className="coa-table">
            <thead><tr><th>Year</th><th>Period</th><th style={{ textAlign: 'right' }}>Opening</th><th style={{ textAlign: 'right' }}>Depreciation</th><th style={{ textAlign: 'right' }}>Closing</th><th>Voucher</th></tr></thead>
            <tbody>
              {a.schedule.length === 0 && <tr><td colSpan={6} className="coa-empty-row">{a.method === 'NONE' ? 'This asset is not depreciated.' : 'Nothing to show.'}</td></tr>}
              {a.schedule.map((r, i) => (
                <tr key={i} style={{ color: r.posted ? undefined : '#64748b', fontStyle: r.posted ? undefined : 'italic' }}>
                  <td>{r.period}</td><td style={{ fontSize: '0.78rem' }}>{fmtDate(r.from)} – {fmtDate(r.to)}</td>
                  <td style={{ textAlign: 'right' }}>{INR(r.opening)}</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(r.amount)}</td><td style={{ textAlign: 'right' }}>{INR(r.closing)}</td>
                  <td>{r.posted ? <span className="coa-code">{r.voucherNo}</span> : 'Projected'}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {tab === 'maintenance' && (
          <div className="coa-table-wrap"><table className="coa-table">
            <thead><tr><th>Date</th><th>Type</th><th>Work done</th><th>Vendor</th><th style={{ textAlign: 'right' }}>Cost</th><th>Next due</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th/>}</tr></thead>
            <tbody>
              {a.maintenance.length === 0 && <tr><td colSpan={8} className="coa-empty-row">No service records yet.</td></tr>}
              {a.maintenance.map(m => (
                <tr key={m.id}><td>{fmtDate(m.date)}</td><td>{m.kind}</td><td style={{ fontSize: '0.8rem' }}>{m.description}{n(m.downtimeHours) > 0 && <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>{n(m.downtimeHours)} h downtime</div>}</td>
                  <td style={{ fontSize: '0.8rem' }}>{m.vendorName || '—'}</td><td style={{ textAlign: 'right' }}>{INR(m.cost)}</td><td>{fmtDate(m.nextDue)}</td><td style={{ textAlign: 'center' }}><Badge s={m.status}/></td>
                  {canWrite && <td><button className="coa-btn-edit" title="Edit" onClick={() => { setSvcEdit(m); setAction('service') }}><Pencil size={13}/></button></td>}</tr>
              ))}
            </tbody>
          </table></div>
        )}
        {tab === 'transfers' && (
          <div className="coa-table-wrap"><table className="coa-table">
            <thead><tr><th>Date</th><th>From</th><th>To</th><th>Reason</th><th>By</th></tr></thead>
            <tbody>
              {a.transfers.length === 0 && <tr><td colSpan={5} className="coa-empty-row">Never moved.</td></tr>}
              {a.transfers.map(t => (
                <tr key={t.id}><td>{fmtDate(t.date)}</td>
                  <td style={{ fontSize: '0.8rem' }}>{[t.fromBranch, t.fromLocation, t.fromCustodian].filter(Boolean).join(' · ') || '—'}</td>
                  <td style={{ fontSize: '0.8rem' }}>{[t.toBranch, t.toLocation, t.toCustodian].filter(Boolean).join(' · ') || '—'}</td>
                  <td style={{ fontSize: '0.8rem' }}>{t.reason}</td><td style={{ fontSize: '0.78rem' }}>{t.createdBy}</td></tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {action === 'transfer' && <TransferModal a={a} lk={lk} onClose={() => setAction(null)} onDone={done} onError={onError}/>}
      {action === 'dispose' && <DisposeModal a={a} lk={lk} onClose={() => setAction(null)} onDone={done} onError={onError}/>}
      {action === 'service' && <ServiceModal assetId={a.id} edit={svcEdit} onClose={() => { setAction(null); setSvcEdit(null) }} onDone={done} onError={onError}/>}
      <RecordInternalNotes path="assets" id={a.id} party="vendor" readOnly={!canWrite}/>
    </Modal>
  )
}

function TransferModal({ a, lk, onClose, onDone, onError }: { a: AssetDetail; lk: Lookups; onClose: () => void; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [f, setF] = useState({ date: today(), toBranch: a.branchCode, toLocation: a.location, toCustodianId: a.custodianId ? String(a.custodianId) : '', reason: '' })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await api.post(`/assets/${a.id}/transfer`, { ...f, toCustodianId: Number(f.toCustodianId) || null }); onDone(`${a.assetCode} transferred`) }
    catch (e) { onError(errMsg(e, 'Could not transfer')) } finally { setBusy(false) }
  }
  return (
    <Modal title={`Transfer ${a.assetCode}`} width={560} zIndex={1300} onClose={onClose} footer={<><button className="coa-btn-outline" onClick={onClose}>Cancel</button><button className="coa-btn-primary" disabled={busy} onClick={() => void save()}>Transfer</button></>}>
      <div className="coa-form-grid">
        <label>Date<input type="date" value={f.date} max={today()} onChange={e => setF({ ...f, date: e.target.value })}/></label>
        {multiBranch() && (<label>To branch<select value={f.toBranch} onChange={e => setF({ ...f, toBranch: e.target.value })}><option value="">—</option>{lk.branches.map(b => <option key={b.code} value={b.code}>{b.code} · {b.name}</option>)}</select></label>)}
        <label>To location<input maxLength={120} value={f.toLocation} onChange={e => setF({ ...f, toLocation: e.target.value })}/></label>
        <label>New custodian<SearchSelect className="" value={f.toCustodianId} placeholder="Search employee…" ariaLabel="New custodian"
          onChange={v => setF({ ...f, toCustodianId: String(v) })} options={lk.employees.map(x => ({ value: x.id, label: x.name, hint: x.empCode }))}/></label>
        <label className="coa-form-full">Reason<input maxLength={300} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })}/></label>
      </div>
    </Modal>
  )
}

function DisposeModal({ a, lk, onClose, onDone, onError }: { a: AssetDetail; lk: Lookups; onClose: () => void; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [f, setF] = useState({ date: today(), writeOff: false, amount: '', receivedIn: '', notes: '' })
  const [pv, setPv] = useState<{ catchUp: number; bookValue: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const fe = useFieldErrors(f)
  useEffect(() => { api.get<{ catchUp: number; bookValue: number }>(`/assets/${a.id}/disposal-preview?date=${f.date}`).then(setPv).catch(() => setPv(null)) }, [a.id, f.date])
  const amount = f.writeOff ? 0 : Number(f.amount) || 0
  const gain = pv ? Math.round((amount - pv.bookValue) * 100) / 100 : 0
  const save = async () => {
    if (!fe.validate({
      date:       !f.date ? 'Date is required.' : f.date > today() ? 'The disposal date can\'t be in the future.'
        : f.date < (a.depreciatedUpto ?? a.purchaseDate) && `Choose ${fmtDate(a.depreciatedUpto ?? a.purchaseDate)} or later.`,
      amount:     !f.writeOff && Number(f.amount) < 0 && 'Sale amount can\'t be negative.',
      receivedIn: !f.writeOff && amount > 0 && !f.receivedIn && 'Choose the account the sale money was received in.',
    })) return
    if (!confirm(`${f.writeOff ? 'Write off' : 'Sell'} ${a.assetCode}? This posts to the ledger and can't be undone here.`)) return
    setBusy(true)
    try { await api.post(`/assets/${a.id}/dispose`, { ...f, amount }); onDone(`${a.assetCode} ${f.writeOff ? 'written off' : 'sold'}`) }
    catch (e) { onError(errMsg(e, 'Could not dispose')) } finally { setBusy(false) }
  }
  return (
    <Modal title={`Sell / write off ${a.assetCode}`} width={600} zIndex={1300} onClose={onClose} footer={<><button className="coa-btn-outline" onClick={onClose}>Cancel</button><button className="coa-btn-primary" style={{ background: '#dc2626' }} disabled={busy} onClick={() => void save()}>{f.writeOff ? 'Write off' : 'Record sale'}</button></>}>
      <div className="coa-form-grid">
        <label className="trv-check coa-form-full"><input type="checkbox" checked={f.writeOff} onChange={e => setF({ ...f, writeOff: e.target.checked })}/> Write off (scrapped, lost or stolen — no money received)</label>
        <label>Date<input className={fe.cls('date')} type="date" value={f.date} min={a.depreciatedUpto ?? a.purchaseDate} max={today()} onChange={e => setF({ ...f, date: e.target.value })}/><FieldError msg={fe.errors.date}/></label>
        {!f.writeOff && <label>Sale amount (₹)<input className={fe.cls('amount')} type="number" min={0} value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })}/><FieldError msg={fe.errors.amount}/></label>}
        {!f.writeOff && <label className="coa-form-full">Received in<SearchSelect className={fe.cls('receivedIn')} value={f.receivedIn} placeholder="Search account…" ariaLabel="Received in"
          onChange={v => setF({ ...f, receivedIn: String(v) })} options={lk.moneyAccounts.map(x => ({ value: x.code, label: x.name, hint: x.code }))}/><FieldError msg={fe.errors.receivedIn}/></label>}
        <label className="coa-form-full">Notes<input maxLength={1000} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} placeholder="Buyer, reason…"/></label>
      </div>
      {pv && (
        <div style={{ background: '#f8fafc', borderRadius: 10, padding: '10px 14px', marginTop: 10, fontSize: '0.83rem', lineHeight: 1.7 }}>
          {pv.catchUp > 0 && <div>Depreciation to {fmtDate(f.date)}: <b>{INR(pv.catchUp)}</b> (charged first)</div>}
          <div>Book value on that date: <b>{INR(pv.bookValue)}</b></div>
          <div>{gain >= 0 ? 'Gain' : 'Loss'} on {f.writeOff ? 'write-off' : 'sale'}: <b style={{ color: gain >= 0 ? '#16a34a' : '#dc2626' }}>{INR(Math.abs(gain))}</b></div>
        </div>
      )}
    </Modal>
  )
}

export function ServiceModal({ assetId, edit, onClose, onDone, onError }: { assetId: number; edit: Maintenance | null; onClose: () => void; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [f, setF] = useState({
    date: edit?.date ?? today(), kind: edit?.kind ?? 'Preventive', description: edit?.description ?? '', vendorName: edit?.vendorName ?? '',
    cost: edit ? String(n(edit.cost)) : '', downtimeHours: edit ? String(n(edit.downtimeHours)) : '', status: edit?.status ?? 'Done', nextDue: edit?.nextDue ?? '',
  })
  const [busy, setBusy] = useState(false)
  const fe = useFieldErrors(f)
  const save = async () => {
    if (!fe.validate({
      date:          !f.date && 'Date is required.',
      cost:          Number(f.cost) < 0 && 'Cost can\'t be negative.',
      downtimeHours: Number(f.downtimeHours) < 0 && 'Downtime can\'t be negative.',
      nextDue:       !!f.nextDue && f.nextDue <= f.date && 'Next due date must be after the service date.',
    })) return
    setBusy(true)
    try {
      const body = { ...f, cost: Number(f.cost) || 0, downtimeHours: Number(f.downtimeHours) || 0 }
      if (edit) await api.put(`/assets/maintenance/${edit.id}`, body); else await api.post(`/assets/${assetId}/maintenance`, body)
      onDone('Service record saved')
    } catch (e) { onError(errMsg(e, 'Could not save')) } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!edit || !confirm('Delete this service record?')) return
    try { await api.delete(`/assets/maintenance/${edit.id}`); onDone('Service record deleted') } catch (e) { onError(errMsg(e, 'Could not delete')) }
  }
  return (
    <Modal title={edit ? 'Edit service record' : 'Log service'} width={620} zIndex={1300} onClose={onClose} footer={<>
      {edit && <button className="coa-btn-outline" style={{ color: '#dc2626', marginRight: 'auto' }} onClick={() => void remove()}>Delete</button>}
      <button className="coa-btn-outline" onClick={onClose}>Cancel</button><button className="coa-btn-primary" disabled={busy} onClick={() => void save()}>Save</button>
    </>}>
      <div className="coa-form-grid">
        <label>Date<input className={fe.cls('date')} type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })}/><FieldError msg={fe.errors.date}/></label>
        <label>Type<select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}>{['Preventive', 'Breakdown', 'AMC Visit', 'Inspection', 'Upgrade'].map(k => <option key={k}>{k}</option>)}</select></label>
        <label className="coa-form-full">Work done<input maxLength={500} value={f.description} onChange={e => setF({ ...f, description: e.target.value })}/></label>
        <label>Vendor / technician<input maxLength={160} value={f.vendorName} onChange={e => setF({ ...f, vendorName: e.target.value })}/></label>
        <label>Cost (₹)<input className={fe.cls('cost')} type="number" min={0} value={f.cost} onChange={e => setF({ ...f, cost: e.target.value })}/><FieldError msg={fe.errors.cost}/></label>
        <label>Downtime (hours)<input className={fe.cls('downtimeHours')} type="number" min={0} value={f.downtimeHours} onChange={e => setF({ ...f, downtimeHours: e.target.value })}/><FieldError msg={fe.errors.downtimeHours}/></label>
        <label>Next service due<input className={fe.cls('nextDue')} type="date" value={f.nextDue} min={f.date} onChange={e => setF({ ...f, nextDue: e.target.value })}/><FieldError msg={fe.errors.nextDue}/></label>
        <label>Status<select value={f.status} onChange={e => setF({ ...f, status: e.target.value as 'Open' | 'Done' })}><option value="Done">Done</option><option value="Open">Open (asset out of use)</option></select></label>
      </div>
      <p className="trv-help" style={{ marginTop: 8 }}>Record the bill itself through Purchases or a voucher. This log tracks service history and reminders.</p>
    </Modal>
  )
}
