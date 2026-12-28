/** Manufacturing → Work Orders: list, new order, and one order with materials, job cards and every action */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, ArrowLeft, Play, PackageMinus, CheckCircle2, Ban, Pencil, AlertTriangle, Save } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, CodeCell, INR, Modal, Pagination, Segmented, errMsg, fmtDate } from '../travel/travelUi'
import { n, qtyFmt, type BomRow, type WoDetail, type WoOp, type WorkOrder, type WoStatus } from './mfgTypes'
import { usePageSize } from '../shared/tableUtils'
import { useLatest } from '../../services/useLatest'
import { RecordInternalNotes } from '../shared/InternalNotes'
import { qtyProps } from '../../services/units'

type Props = { canWrite: boolean; openId: number | null; setOpenId: (id: number | null) => void; onSuccess: (m: string) => void; onError: (m: string) => void }
type Filter = 'open' | WoStatus | 'all'
const today = () => new Date().toISOString().slice(0, 10)

export default function WorkOrders({ canWrite, openId, setOpenId, onSuccess, onError }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [rows, setRows] = useState<WorkOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('open')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const load = () => api.get<WorkOrder[]>('/mfg/work-orders').then(setRows).catch(e => onError(errMsg(e, 'Could not load work orders'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [openId])
  useEffect(() => setPage(1), [filter, search])

  const counts = useMemo(() => ({
    open: rows.filter(r => ['Planned', 'Released', 'In Progress'].includes(r.status)).length,
    'In Progress': rows.filter(r => r.status === 'In Progress').length, Completed: rows.filter(r => r.status === 'Completed').length, all: rows.length,
  }), [rows])
  const list = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(r => (filter === 'all' || (filter === 'open' ? ['Planned', 'Released', 'In Progress'].includes(r.status) : r.status === filter))
      && (!q || [r.woNo, r.productName, r.productCode, r.reference].some(v => (v ?? '').toLowerCase().includes(q))))
  }, [rows, filter, search])
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))

  if (openId) return <OrderDetail id={openId} canWrite={canWrite} onBack={() => setOpenId(null)} onSuccess={onSuccess} onError={onError}/>

  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap' }}>
      <Segmented value={filter} onChange={setFilter} options={[{ key: 'open', label: 'Open', count: counts.open }, { key: 'In Progress', label: 'In progress', count: counts['In Progress'] }, { key: 'Completed', label: 'Completed', count: counts.Completed }, { key: 'all', label: 'All' }]}/>
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}><Search size={14} className="coa-search-icon"/><input maxLength={100} className="coa-search" placeholder="Search order, product, reference…" value={search} onChange={e => setSearch(e.target.value)}/></div>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => setCreating(true)}><Plus size={14}/> New Work Order</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Order</th><th>Product</th><th style={{ textAlign: 'right' }}>Quantity</th><th>Schedule</th><th style={{ textAlign: 'right' }}>Cost / Unit</th><th style={{ textAlign: 'center' }}>Priority</th><th style={{ textAlign: 'center' }}>Status</th></tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : rows.length ? 'No orders match.' : 'No work orders yet — create one, or let Planning suggest them.'}</td></tr>}
          {list.slice((page - 1) * pageSize, page * pageSize).map(w => (
            <tr key={w.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(w.id)}>
              <td><CodeCell code={w.woNo} name={w.reference || (w.source === 'MRP' ? 'From the plan' : '')}/></td>
              <td><b style={{ fontSize: '0.84rem' }}>{w.productName}</b><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{w.productCode} · {w.bomNo} v{w.bomVersion}</div></td>
              <td style={{ textAlign: 'right' }}>{w.status === 'Completed' ? <>{qtyFmt(w.qtyProduced)}<span style={{ color: '#94a3b8' }}> / {qtyFmt(w.qtyPlanned)}</span></> : qtyFmt(w.qtyPlanned)} {w.unit}</td>
              <td style={{ fontSize: '0.8rem', color: '#475569' }}>{w.status === 'Completed' ? `Done ${fmtDate(w.completedAt)}` : w.plannedEnd ? `Due ${fmtDate(w.plannedEnd)}` : '—'}</td>
              <td style={{ textAlign: 'right' }}>{n(w.unitCost) ? INR(w.unitCost) : '—'}</td>
              <td style={{ textAlign: 'center' }}><span className={`mfg-pri p-${w.priority.toLowerCase()}`}>{w.priority}</span></td>
              <td style={{ textAlign: 'center' }}><Badge s={w.status}/></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun="work order" onPage={setPage}/>
    {creating && <NewOrder onClose={() => setCreating(false)} onCreated={async (id, no) => { setCreating(false); onSuccess(`${no} created`); await load(); setOpenId(id) }} onError={onError}/>}
  </>)
}

function NewOrder({ onClose, onCreated, onError }: { onClose: () => void; onCreated: (id: number, no: string) => Promise<void>; onError: (m: string) => void }) {
  const [boms, setBoms] = useState<BomRow[]>([])
  const [f, setF] = useState({ bomId: '', qty: '', plannedStart: today(), plannedEnd: '', priority: 'Normal', reference: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const fe = useFieldErrors(f)
  // A failed load must not loop: onError changes on every render, so it is read through a ref
  const onErrorRef = useLatest(onError)
  useEffect(() => { api.get<BomRow[]>('/mfg/boms').then(b => setBoms(b.filter(x => x.status === 'Active'))).catch(e => onErrorRef.current(errMsg(e, 'Could not load BOMs'))) }, [onErrorRef])
  const bom = boms.find(b => String(b.id) === f.bomId)
  const save = async () => {
    if (!fe.validate({
      bomId:      !bom && 'Choose what to make.',
      qty:        !(Number(f.qty) > 0) && 'Enter the quantity.',
      plannedEnd: !!f.plannedEnd && !!f.plannedStart && f.plannedEnd < f.plannedStart && 'Due date cannot be before the planned start.',
    }) || !bom) return
    setBusy(true)
    try { const r = await api.post<{ id: number; woNo: string }>('/mfg/work-orders', { productId: bom.productId, bomId: bom.id, qty: Number(f.qty), plannedStart: f.plannedStart, plannedEnd: f.plannedEnd || null, priority: f.priority, reference: f.reference, notes: f.notes }); await onCreated(r.id, r.woNo) }
    catch (e) { onError(errMsg(e, 'Could not create the order')) } finally { setBusy(false) }
  }
  return (
    <Modal title="New Work Order" width={620} onClose={() => !busy && onClose()} footer={<>
      <button className="coa-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="coa-btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Creating…' : 'Create Work Order'}</button>
    </>}>
      <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
        <label className="coa-form-full">Product to make <span className="req">*</span>
          <select className={fe.cls('bomId')} value={f.bomId} onChange={e => setF({ ...f, bomId: e.target.value })}>
            <option value="">Choose…</option>
            {boms.map(b => <option key={b.id} value={b.id}>{b.productName} — {b.bomNo} v{b.version}{b.isDefault ? '' : ' (alternate)'}</option>)}
          </select>
        <FieldError msg={fe.errors.bomId}/></label>
        <label>Quantity <span className="req">*</span><input className={fe.cls('qty')} type="number" {...qtyProps(bom?.productUnit)} value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} placeholder={bom ? `in ${bom.productUnit}` : ''}/><FieldError msg={fe.errors.qty}/></label>
        <label>Priority<select value={f.priority} onChange={e => setF({ ...f, priority: e.target.value })}>{['Low', 'Normal', 'High', 'Urgent'].map(p => <option key={p}>{p}</option>)}</select></label>
        <label>Planned Start<input type="date" value={f.plannedStart} onChange={e => setF({ ...f, plannedStart: e.target.value })}/></label>
        <label>Due By<input className={fe.cls('plannedEnd')} type="date" value={f.plannedEnd} min={f.plannedStart} onChange={e => setF({ ...f, plannedEnd: e.target.value })}/><FieldError msg={fe.errors.plannedEnd}/></label>
        <label className="coa-form-full">Reference<input maxLength={80} value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} placeholder="Customer order, showroom stock…"/></label>
      </div>
      {bom?.cost && Number(f.qty) > 0 && <p className="trv-help" style={{ marginTop: 10 }}>Standard cost {INR(bom.cost.perUnit)} a unit → about <b>{INR(bom.cost.perUnit * Number(f.qty))}</b> for {f.qty}. Materials and job cards are taken from {bom.bomNo}.</p>}
      {boms.length === 0 && <p className="trv-help" style={{ marginTop: 10 }}>No active bill of materials yet — create one under Bills of Materials first.</p>}
    </Modal>
  )
}

function OrderDetail({ id, canWrite, onBack, onSuccess, onError }: { id: number; canWrite: boolean; onBack: () => void; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [w, setW] = useState<WoDetail | null>(null)
  const [busy, setBusy] = useState('')
  const load = () => api.get<WoDetail>(`/mfg/work-orders/${id}`).then(setW).catch(e => onError(errMsg(e, 'Could not load the order')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [id])
  const act = async (key: string, fn: () => Promise<string>) => { setBusy(key); try { const m = await fn(); await load(); onSuccess(m) } catch (e) { onError(errMsg(e, 'Something went wrong')) } finally { setBusy('') } }
  const [issue, setIssue] = useState<{ date: string; qty: Record<number, string> } | null>(null)
  const [complete, setComplete] = useState<{ date: string; good: string; rejected: string; returns: Record<number, string> } | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [edit, setEdit] = useState<{ qty: string; plannedStart: string; plannedEnd: string; priority: string; reference: string } | null>(null)
  const cFe = useFieldErrors(complete)
  const eFe = useFieldErrors(edit)

  if (!w) return <p className="trv-help">Loading…</p>
  const open = ['Planned', 'Released', 'In Progress'].includes(w.status)
  const comps = w.materials.filter(m => m.kind === 'component'), byps = w.materials.filter(m => m.kind === 'byproduct')
  const toIssue = (m: typeof comps[number]) => Math.max(0, n(m.qtyRequired) - n(m.qtyIssued))
  const doneOps = w.operations.filter(o => o.status === 'Done').length
  const plannedLabour = w.operations.reduce((s, o) => s + n(o.plannedHours) * n(o.costPerHour), 0)
  const issuedValue = comps.reduce((s, m) => s + (n(m.qtyIssued) - n(m.qtyReturned)) * n(m.unitCost), 0)

  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap' }}>
      <button className="coa-btn-outline" onClick={onBack}><ArrowLeft size={14}/> All orders</button>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 220 }}>
        <b style={{ fontSize: '1rem', whiteSpace: 'nowrap' }}>{w.woNo}</b><Badge s={w.status}/><span className={`mfg-pri p-${w.priority.toLowerCase()}`}>{w.priority}</span>
        <span style={{ fontSize: '0.78rem', color: '#64748b' }}>{w.bomNo} v{w.bomVersion}{w.reference ? ` · ${w.reference}` : ''}</span>
      </div>
      {canWrite && w.status === 'Planned' && <button className="coa-btn-outline" disabled={!!busy} onClick={() => void act('rel', async () => { await api.post(`/mfg/work-orders/${id}/release`, {}); return `${w.woNo} released to the shop floor` })}><Play size={14}/> Release</button>}
      {canWrite && ['Planned', 'Released'].includes(w.status) && <button className="coa-btn-outline" disabled={!!busy} onClick={() => setEdit({ qty: String(n(w.qtyPlanned)), plannedStart: w.plannedStart ?? '', plannedEnd: w.plannedEnd ?? '', priority: w.priority, reference: w.reference })}><Pencil size={14}/> Edit</button>}
      {canWrite && open && comps.some(m => toIssue(m) > 0) && <button className="coa-btn-primary" disabled={!!busy} onClick={() => setIssue({ date: today(), qty: Object.fromEntries(comps.map(m => [m.id, String(+toIssue(m).toFixed(4))])) })}><PackageMinus size={14}/> Issue Materials</button>}
      {canWrite && w.status === 'In Progress' && <button className="coa-btn-primary" disabled={!!busy} onClick={() => setComplete({ date: today(), good: String(n(w.qtyPlanned)), rejected: '0', returns: {} })}><CheckCircle2 size={14}/> Complete</button>}
      {canWrite && open && <button className="coa-btn-outline" style={{ color: '#dc2626' }} disabled={!!busy} onClick={() => setConfirmCancel(true)}><Ban size={14}/> Cancel</button>}
    </div>

    <div className="mfg-head">
      <div className="mfg-head-main"><span>Making</span><b>{w.productName}</b><small>{w.productCode}</small></div>
      <div><span>Quantity</span><b>{w.status === 'Completed' ? `${qtyFmt(w.qtyProduced)} good` : `${qtyFmt(w.qtyPlanned)} ${w.unit}`}</b><small>{w.status === 'Completed' ? `${qtyFmt(w.qtyRejected)} rejected of ${qtyFmt(w.qtyPlanned)}` : `planned`}</small></div>
      <div><span>Schedule</span><b>{w.plannedEnd ? `Due ${fmtDate(w.plannedEnd)}` : 'No due date'}</b><small>{w.startedAt ? `Started ${fmtDate(w.startedAt)}` : w.plannedStart ? `Start ${fmtDate(w.plannedStart)}` : ''}{w.completedAt ? ` · Done ${fmtDate(w.completedAt)}` : ''}</small></div>
      <div><span>Job cards</span><b>{doneOps} / {w.operations.length} done</b><small>{w.operations.reduce((s, o) => s + n(o.actualHours ?? 0), 0).toFixed(1)} h booked</small></div>
      <div className="mfg-head-cost"><span>{w.status === 'Completed' ? 'Cost per unit' : 'Material issued'}</span><b>{w.status === 'Completed' ? INR(w.unitCost) : INR(issuedValue)}</b><small>{w.status === 'Completed' ? `Total ${INR(w.totalCost)}` : `Labour planned ${INR(plannedLabour)}`}</small></div>
    </div>

    {w.shortages.length > 0 && <div className="hr-note warn"><AlertTriangle size={13}/> Not enough stock: {w.shortages.map(s => `${s.name} (short ${qtyFmt(s.short)} ${s.unit})`).join(', ')}. You can still issue — stock goes negative until it arrives — or raise a requisition from Planning.</div>}

    <div className="mfg-sec">Materials</div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Material</th><th style={{ textAlign: 'right' }}>Required</th><th style={{ textAlign: 'right' }}>Issued</th><th style={{ textAlign: 'right' }}>Returned</th><th style={{ textAlign: 'right' }}>In Stock</th><th style={{ textAlign: 'right' }}>Cost</th></tr></thead>
        <tbody>
          {comps.map(m => {
            const short = open && toIssue(m) > n(m.stockQty) + 1e-9
            return (
              <tr key={m.id}>
                <td><b style={{ fontSize: '0.82rem' }}>{m.name}</b><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{m.code}</div></td>
                <td style={{ textAlign: 'right' }}>{qtyFmt(m.qtyRequired)} {m.unit}</td>
                <td style={{ textAlign: 'right', color: n(m.qtyIssued) >= n(m.qtyRequired) - 1e-9 ? '#047857' : undefined }}>{qtyFmt(m.qtyIssued)}</td>
                <td style={{ textAlign: 'right', color: '#64748b' }}>{n(m.qtyReturned) ? qtyFmt(m.qtyReturned) : '—'}</td>
                <td style={{ textAlign: 'right', color: short ? '#b91c1c' : '#64748b', fontWeight: short ? 700 : 400 }}>{qtyFmt(m.stockQty)}</td>
                <td style={{ textAlign: 'right' }}>{INR((n(m.qtyIssued) ? n(m.qtyIssued) - n(m.qtyReturned) : n(m.qtyRequired)) * n(m.unitCost))}</td>
              </tr>
            )
          })}
          {byps.map(m => (
            <tr key={m.id} className="mfg-byp">
              <td><b style={{ fontSize: '0.82rem' }}>{m.name}</b><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>By-product · {m.code}</div></td>
              <td style={{ textAlign: 'right' }}>{qtyFmt(m.qtyRequired)} {m.unit}</td><td style={{ textAlign: 'right' }}>{n(m.qtyIssued) ? `${qtyFmt(m.qtyIssued)} made` : '—'}</td><td/><td style={{ textAlign: 'right', color: '#64748b' }}>{qtyFmt(m.stockQty)}</td><td/>
            </tr>
          ))}
        </tbody>
      </table>
    </div>

    <div className="mfg-sec">Job cards</div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>#</th><th>Operation</th><th>Work Centre</th><th style={{ textAlign: 'right' }}>Planned h</th><th style={{ textAlign: 'right' }}>Actual h</th><th>Operator</th><th style={{ textAlign: 'center' }}>Status</th></tr></thead>
        <tbody>
          {w.operations.length === 0 && <tr><td colSpan={7} className="coa-empty-row">No routing on this BOM.</td></tr>}
          {w.operations.map(o => <JobCard key={o.id} o={o} editable={canWrite && open} onSaved={async () => { await load() }} onError={onError}/>)}
        </tbody>
      </table>
    </div>

    {w.status === 'Completed' && (
      <div className="mfg-cost">
        <div><span>Materials</span><b>{INR(w.materialCost)}</b></div><div><span>Labour</span><b>{INR(w.labourCost)}</b></div>
        <div><span>Overhead ({n(w.overheadPct)}%)</span><b>{INR(w.overheadCost)}</b></div>{n(w.byproductValue) > 0 && <div><span>By-products</span><b>− {INR(w.byproductValue)}</b></div>}
        <div className="main"><span>Finished goods value</span><b>{INR(n(w.totalCost) - n(w.byproductValue))}</b></div>
        <div className="vou">Posted: {w.vouchers.join(' · ') || '—'}</div>
      </div>
    )}
    {w.status !== 'Completed' && w.vouchers.length > 0 && <p className="trv-help" style={{ marginTop: 8 }}>Posted so far: {w.vouchers.join(' · ')}</p>}
    <div style={{ marginTop: 12 }}><RecordInternalNotes path="mfg/work-orders" id={w.id} party="customer" readOnly={!canWrite}/></div>

    {issue && (
      <Modal title={`Issue Materials · ${w.woNo}`} width={640} onClose={() => !busy && setIssue(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setIssue(null)} disabled={!!busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={!!busy} onClick={() => void act('issue', async () => {
          const r = await api.post<{ issuedValue: number; voucher: string | null }>(`/mfg/work-orders/${id}/issue`, { date: issue.date, lines: comps.map(m => ({ materialId: m.id, qty: Number(issue.qty[m.id]) || 0 })) })
          setIssue(null); return `Materials worth ${INR(r.issuedValue)} issued${r.voucher ? ` — ${r.voucher}` : ''}`
        })}>{busy === 'issue' ? 'Issuing…' : 'Issue to Production'}</button>
      </>}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', color: '#475569', marginBottom: 10 }}>Date<input type="date" className="coa-search" style={{ paddingLeft: 8, width: 170 }} value={issue.date} onChange={e => setIssue({ ...issue, date: e.target.value })}/></label>
        <table className="coa-table">
          <thead><tr><th>Material</th><th style={{ textAlign: 'right' }}>Still to issue</th><th style={{ textAlign: 'right' }}>In stock</th><th style={{ textAlign: 'right' }}>Issue now</th></tr></thead>
          <tbody>{comps.map(m => (
            <tr key={m.id}><td>{m.name}</td><td style={{ textAlign: 'right' }}>{qtyFmt(toIssue(m))} {m.unit}</td><td style={{ textAlign: 'right', color: toIssue(m) > n(m.stockQty) ? '#b91c1c' : '#64748b' }}>{qtyFmt(m.stockQty)}</td>
              <td style={{ textAlign: 'right' }}><input type="number" {...qtyProps(m.unit)} className="coa-search mfg-num" value={issue.qty[m.id] ?? ''} onChange={e => setIssue({ ...issue, qty: { ...issue.qty, [m.id]: e.target.value } })}/></td></tr>
          ))}</tbody>
        </table>
        <p className="trv-help" style={{ marginTop: 8 }}>Stock goes out as “Production Out” at each material's current cost, and the value moves to Work in Progress in the accounts.</p>
      </Modal>
    )}
    {complete && (
      <Modal title={`Complete · ${w.woNo}`} width={640} onClose={() => !busy && setComplete(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setComplete(null)} disabled={!!busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={!!busy} onClick={() => cFe.validate({
          good:     !(Number(complete.good) >= 0) || complete.good === '' ? 'Enter the good quantity.' : Number(complete.good) + (Number(complete.rejected) || 0) <= 0 && 'Enter the good or rejected quantity.',
          rejected: Number(complete.rejected) < 0 && 'Cannot be negative.',
        }) && void act('complete', async () => {
          const r = await api.post<{ unitCost: number; voucher: string }>(`/mfg/work-orders/${id}/complete`, { date: complete.date, qtyGood: Number(complete.good), qtyRejected: Number(complete.rejected) || 0,
            returns: Object.entries(complete.returns).map(([mid, q]) => ({ materialId: Number(mid), qty: Number(q) || 0 })).filter(x => x.qty > 0) })
          setComplete(null); return `${w.woNo} completed — ${INR(r.unitCost)} a unit, posted ${r.voucher}`
        })}>{busy === 'complete' ? 'Posting…' : 'Complete & Receive Stock'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <label>Good Quantity <span className="req">*</span><input className={cFe.cls('good')} type="number" min={0} step="any" value={complete.good} onChange={e => setComplete({ ...complete, good: e.target.value })}/><FieldError msg={cFe.errors.good}/></label>
          <label>Rejected<input className={cFe.cls('rejected')} type="number" min={0} step="any" value={complete.rejected} onChange={e => setComplete({ ...complete, rejected: e.target.value })}/><FieldError msg={cFe.errors.rejected}/></label>
          <label>Date<input type="date" value={complete.date} onChange={e => setComplete({ ...complete, date: e.target.value })}/></label>
        </div>
        <div className="mfg-sec" style={{ marginTop: 14 }}>Unused material back to stock (optional)</div>
        <table className="coa-table">
          <thead><tr><th>Material</th><th style={{ textAlign: 'right' }}>Issued</th><th style={{ textAlign: 'right' }}>Return</th></tr></thead>
          <tbody>{comps.filter(m => n(m.qtyIssued) - n(m.qtyReturned) > 0).map(m => (
            <tr key={m.id}><td>{m.name}</td><td style={{ textAlign: 'right' }}>{qtyFmt(n(m.qtyIssued) - n(m.qtyReturned))} {m.unit}</td>
              <td style={{ textAlign: 'right' }}><input type="number" min={0} step="any" className="coa-search mfg-num" value={complete.returns[m.id] ?? ''} placeholder="0" onChange={e => setComplete({ ...complete, returns: { ...complete.returns, [m.id]: e.target.value } })}/></td></tr>
          ))}</tbody>
        </table>
        <p className="trv-help" style={{ marginTop: 8 }}>Cost = materials used + job-card hours × work-centre rate + {n(w.overheadPct)}% overhead, less by-products — spread over the good quantity. That becomes the product's cost for sales.</p>
      </Modal>
    )}
    {confirmCancel && (
      <Modal title={`Cancel ${w.woNo}`} width={440} onClose={() => setConfirmCancel(false)} footer={<>
        <button className="coa-btn-outline" onClick={() => setConfirmCancel(false)}>Back</button>
        <button className="coa-btn-danger" disabled={!!busy} onClick={() => void act('cancel', async () => { await api.post(`/mfg/work-orders/${id}/cancel`, {}); setConfirmCancel(false); return `${w.woNo} cancelled` })}>Cancel Order</button>
      </>}><p style={{ fontSize: '0.86rem', color: '#475569', marginTop: 0 }}>{issuedValue > 0 ? <>Materials issued ({INR(issuedValue)}) go back to stock and the issue voucher is reversed.</> : 'Nothing has been issued yet, so stock and accounts are not affected.'}</p></Modal>
    )}
    {edit && (
      <Modal title={`Edit ${w.woNo}`} width={520} onClose={() => setEdit(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setEdit(null)}>Cancel</button>
        <button className="coa-btn-primary" onClick={() => eFe.validate({
          qty:        !(Number(edit.qty) > 0) && 'Enter the quantity.',
          plannedEnd: !!edit.plannedEnd && !!edit.plannedStart && edit.plannedEnd < edit.plannedStart && 'Due date cannot be before the planned start.',
        }) && void act('edit', async () => { await api.put(`/mfg/work-orders/${id}`, { ...edit, qty: Number(edit.qty), plannedStart: edit.plannedStart || null, plannedEnd: edit.plannedEnd || null }); setEdit(null); return 'Work order updated' })}><Save size={14}/> Save</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Quantity <span className="req">*</span><input className={eFe.cls('qty')} type="number" {...qtyProps(w.unit)} value={edit.qty} onChange={e => setEdit({ ...edit, qty: e.target.value })}/><FieldError msg={eFe.errors.qty}/></label>
          <label>Priority<select value={edit.priority} onChange={e => setEdit({ ...edit, priority: e.target.value })}>{['Low', 'Normal', 'High', 'Urgent'].map(p => <option key={p}>{p}</option>)}</select></label>
          <label>Planned Start<input type="date" value={edit.plannedStart} onChange={e => setEdit({ ...edit, plannedStart: e.target.value })}/></label>
          <label>Due By<input className={eFe.cls('plannedEnd')} type="date" value={edit.plannedEnd} onChange={e => setEdit({ ...edit, plannedEnd: e.target.value })}/><FieldError msg={eFe.errors.plannedEnd}/></label>
          <label className="coa-form-full">Reference<input maxLength={80} value={edit.reference} onChange={e => setEdit({ ...edit, reference: e.target.value })}/></label>
        </div>
        <p className="trv-help" style={{ marginTop: 8 }}>Changing the quantity re-scales the materials and job-card hours.</p>
      </Modal>
    )}
  </>)
}

function JobCard({ o, editable, onSaved, onError }: { o: WoOp; editable: boolean; onSaved: () => Promise<void>; onError: (m: string) => void }) {
  const [hours, setHours] = useState(o.actualHours === null || o.actualHours === undefined ? '' : String(n(o.actualHours)))
  const [operator, setOperator] = useState(o.operator)
  const save = async (status = o.status) => {
    try { await api.put(`/mfg/operations/${o.id}`, { status, actualHours: hours === '' ? null : Number(hours), operator }); await onSaved() } catch (e) { onError(errMsg(e, 'Could not update the job card')) }
  }
  return (
    <tr>
      <td style={{ color: '#94a3b8' }}>{o.seq}</td>
      <td><b style={{ fontSize: '0.82rem' }}>{o.name}</b></td>
      <td style={{ fontSize: '0.8rem' }}>{o.wcName}<div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{INR(o.costPerHour)} / h</div></td>
      <td style={{ textAlign: 'right' }}>{n(o.plannedHours).toFixed(2)}</td>
      <td style={{ textAlign: 'right' }}>{editable ? <input type="number" min={0} step="0.25" className="coa-search mfg-num" value={hours} placeholder="—" onChange={e => setHours(e.target.value)} onBlur={() => { if (hours !== (o.actualHours === null ? '' : String(n(o.actualHours)))) void save() }}/> : o.actualHours === null ? '—' : n(o.actualHours).toFixed(2)}</td>
      <td>{editable ? <input maxLength={120} className="coa-search mfg-op" value={operator} placeholder="Name" onChange={e => setOperator(e.target.value)} onBlur={() => { if (operator !== o.operator) void save() }}/> : o.operator || '—'}</td>
      <td style={{ textAlign: 'center' }}>{editable
        ? <select className="coa-filter-select mfg-op-status" value={o.status} onChange={e => void save(e.target.value as WoOp['status'])}><option>Pending</option><option>In Progress</option><option>Done</option></select>
        : <Badge s={o.status}/>}</td>
    </tr>
  )
}
