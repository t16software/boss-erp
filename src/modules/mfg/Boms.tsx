/** Manufacturing → Bills of Materials: list with cost roll-up, and the BOM editor (components · by-products · routing) */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Pencil, Trash2, Copy, Star } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, errMsg } from '../travel/travelUi'
import { n, qtyFmt, type BomDetail, type BomLine, type BomOp, type BomRow, type Product, type WorkCentre } from './mfgTypes'
import { usePagedRows } from '../shared/tableUtils'
import SearchSelect from '../shared/SearchSelect'
import { useLatest } from '../../services/useLatest'
import { RecordInternalNotes } from '../shared/InternalNotes'
import { useQuickProduct, useAnnouncedProducts } from '../shared/QuickProduct'
import { qtyProps } from '../../services/units'

type Props = { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function Boms({ canWrite, onSuccess, onError }: Props) {
  const [rows, setRows] = useState<BomRow[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [centres, setCentres] = useState<WorkCentre[]>([])
  useAnnouncedProducts<Product>(p => { if (p.type !== 'Service') setProducts(l => (l.some(x => x.id === p.id) ? l : [...l, p])) })
  const [open, setOpen] = useState<{ id: number | null } | null>(null)
  const [del, setDel] = useState<BomRow | null>(null)
  const load = () => api.get<BomRow[]>('/mfg/boms').then(setRows).catch(e => onError(errMsg(e, 'Could not load BOMs'))).finally(() => setLoading(false))
  useEffect(() => {
    void load()
    api.get<Product[]>('/products').then(p => setProducts(p.filter(x => !x.deletedAt && x.type !== 'Service'))).catch(() => {})
    api.get<WorkCentre[]>('/mfg/work-centres').then(setCentres).catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const list = useMemo(() => { const q = search.trim().toLowerCase(); return rows.filter(r => !q || [r.productName, r.productCode, r.bomNo, r.name].some(v => (v ?? '').toLowerCase().includes(q))) }, [rows, search])

  const newVersion = async (b: BomRow) => { try { const r = await api.post<{ id: number }>(`/mfg/boms/${b.id}/new-version`, {}); await load(); onSuccess(`Draft v${b.version + 1} created`); setOpen({ id: r.id }) } catch (e) { onError(errMsg(e, 'Could not copy')) } }
  const remove = async (b: BomRow) => {
    try { const r = await api.delete<{ archived?: boolean } | undefined>(`/mfg/boms/${b.id}`); await load(); onSuccess(r?.archived ? `${b.bomNo} is used by work orders, so it was archived` : `${b.bomNo} deleted`) } catch (e) { onError(errMsg(e, 'Could not delete')) } finally { setDel(null) }
  }

  const { paged, pager } = usePagedRows(list, 'BOM')

  return (<>
    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 200px', minWidth: 160 }}><Search size={14} className="coa-search-icon"/><input maxLength={100} className="coa-search" placeholder="Search product or BOM…" value={search} onChange={e => setSearch(e.target.value)}/></div>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => setOpen({ id: null })}><Plus size={14}/> New BOM</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Product</th><th>BOM</th><th style={{ textAlign: 'right' }}>Makes</th><th style={{ textAlign: 'center' }}>Lines · Ops</th><th style={{ textAlign: 'right' }}>Cost / Unit</th><th style={{ textAlign: 'right' }}>Margin</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : rows.length ? 'No BOMs match.' : 'No bills of materials yet — create one for each product you make.'}</td></tr>}
          {paged.map(b => {
            const price = n(b.sellingPrice), cost = b.cost?.perUnit ?? 0
            const margin = price > 0 && cost > 0 ? ((price - cost) / price) * 100 : null
            return (
              <tr key={b.id} style={{ cursor: 'pointer', opacity: b.status === 'Archived' ? 0.55 : 1 }} onClick={() => setOpen({ id: b.id })}>
                <td><b style={{ fontSize: '0.84rem' }}>{b.productName}</b><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{b.productCode}</div></td>
                <td><span className="coa-code">{b.bomNo}</span> <span style={{ fontSize: '0.76rem', color: '#64748b' }}>v{b.version}</span>{b.isDefault && b.status === 'Active' && <Star size={12} className="mfg-star" aria-label="Default"/>}</td>
                <td style={{ textAlign: 'right' }}>{qtyFmt(b.outputQty)} {b.productUnit}</td>
                <td style={{ textAlign: 'center', fontSize: '0.8rem', color: '#475569' }}>{b.components} · {b.operations}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>{b.cost ? INR(b.cost.perUnit) : '—'}</td>
                <td style={{ textAlign: 'right', color: margin === null ? '#cbd5e1' : margin < 15 ? '#b91c1c' : '#047857', fontWeight: 600 }}>{margin === null ? (price ? '—' : 'no price') : `${margin.toFixed(0)}%`}</td>
                <td style={{ textAlign: 'center' }}><Badge s={b.status}/></td>
                {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                  <button className="coa-btn-edit" title="Edit" onClick={() => setOpen({ id: b.id })}><Pencil size={13}/></button>
                  <button className="coa-btn-edit" title="New version" onClick={() => void newVersion(b)}><Copy size={13}/></button>
                  <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDel(b)}><Trash2 size={13}/></button>
                </td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
    {pager}
    {open && <BomEditor id={open.id} products={products} centres={centres} boms={rows} canWrite={canWrite} onClose={() => setOpen(null)}
      onSaved={async msg => { setOpen(null); await load(); onSuccess(msg) }} onError={onError}/>}
    {del && (
      <Modal title="Delete BOM" width={420} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button><button className="coa-btn-danger" onClick={() => void remove(del)}>Delete</button>
      </>}><p style={{ fontSize: '0.86rem', color: '#475569', marginTop: 0 }}>Delete <b>{del.bomNo}</b> for {del.productName}? If work orders used it, it is archived instead so their history stays.</p></Modal>
    )}
  </>)
}

type Form = { productId: string; name: string; outputQty: string; overheadPct: string; status: 'Draft' | 'Active' | 'Archived'; notes: string; lines: BomLine[]; operations: BomOp[] }
const blankLine = (kind: BomLine['kind']): BomLine => ({ kind, productId: 0, qty: '', scrapPct: kind === 'component' ? '' : 0, notes: '' })

function BomEditor({ id, products, centres, boms, canWrite, onClose, onSaved, onError }: {
  id: number | null; products: Product[]; centres: WorkCentre[]; boms: BomRow[]; canWrite: boolean
  onClose: () => void; onSaved: (m: string) => Promise<void>; onError: (m: string) => void
}) {
  const quickProduct = useQuickProduct(0, 'a bill of materials')
  const [f, setF] = useState<Form | null>(id ? null : { productId: '', name: '', outputQty: '1', overheadPct: '10', status: 'Active', notes: '', lines: [blankLine('component')], operations: [] })
  const [meta, setMeta] = useState<BomDetail | null>(null)
  const [busy, setBusy] = useState(false)
  const fe = useFieldErrors(f)
  // Loaded when the BOM opens — not again after a toast, which would reset the edits
  const onErrorRef = useLatest(onError)
  useEffect(() => {
    if (!id) return
    api.get<BomDetail>(`/mfg/boms/${id}`).then(d => {
      setMeta(d)
      setF({ productId: String(d.productId), name: d.name, outputQty: String(n(d.outputQty)), overheadPct: String(n(d.overheadPct)), status: d.status, notes: d.notes ?? '',
        lines: d.lines.map(l => ({ kind: l.kind, productId: l.productId, qty: String(n(l.qty)), scrapPct: String(n(l.scrapPct)), notes: l.notes ?? '' })),
        operations: d.operations.map(o => ({ seq: o.seq, name: o.name, workCentreId: o.workCentreId, setupHours: String(n(o.setupHours)), hoursPerUnit: String(n(o.hoursPerUnit)), notes: o.notes ?? '' })) })
    }).catch(e => onErrorRef.current(errMsg(e, 'Could not load the BOM')))
  }, [id, onErrorRef])
  // Live estimate: components at current cost (sub-assemblies at their own BOM cost), routing, overhead
  const est = useMemo(() => {
    if (!f) return null
    const out = n(f.outputQty) || 1
    const costOf = (pid: number) => boms.find(b => b.productId === pid && b.status === 'Active' && b.isDefault)?.cost?.perUnit ?? n(products.find(p => p.id === pid)?.purchasePrice)
    let material = 0, byp = 0
    for (const l of f.lines) { if (!l.productId) continue; const q = n(l.qty) * (l.kind === 'component' ? 1 + n(l.scrapPct) / 100 : 1); if (l.kind === 'component') material += q * costOf(l.productId); else byp += q * n(products.find(p => p.id === l.productId)?.purchasePrice) }
    const labour = f.operations.reduce((s, o) => s + (n(o.setupHours) + n(o.hoursPerUnit) * out) * n(centres.find(c => c.id === o.workCentreId)?.costPerHour), 0)
    const overhead = material * n(f.overheadPct) / 100
    return { material: material / out, labour: labour / out, overhead: overhead / out, byp: byp / out, unit: (material + labour + overhead - byp) / out }
  }, [f, boms, products, centres])
  if (!f) return <Modal title="Bill of Materials" width={900} onClose={onClose}><p className="trv-help">Loading…</p></Modal>

  const ro = !canWrite
  const setLine = (i: number, patch: Partial<BomLine>) => setF({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const setOp = (i: number, patch: Partial<BomOp>) => setF({ ...f, operations: f.operations.map((o, j) => (j === i ? { ...o, ...patch } : o)) })
  const prod = products.find(p => String(p.id) === f.productId)
  const save = async () => {
    const lines = f.lines.filter(l => l.productId)
    if (!fe.validate({
      productId: !f.productId && 'Choose the product this BOM makes.',
      outputQty: !(n(f.outputQty) > 0) && 'Output per batch must be more than 0.',
      lines:     !lines.some(l => l.kind === 'component') ? 'Add at least one component.'
        : lines.some(l => !(n(l.qty) > 0)) && 'Every material line needs a quantity.',
    })) return
    setBusy(true)
    try {
      const body = { productId: Number(f.productId), name: f.name, outputQty: n(f.outputQty), overheadPct: n(f.overheadPct), status: f.status, notes: f.notes,
        lines: lines.map(l => ({ ...l, qty: n(l.qty), scrapPct: n(l.scrapPct) })), operations: f.operations.filter(o => o.name.trim() && o.workCentreId).map(o => ({ ...o, setupHours: n(o.setupHours), hoursPerUnit: n(o.hoursPerUnit) })) }
      if (id) await api.put(`/mfg/boms/${id}`, body); else await api.post('/mfg/boms', body)
      await onSaved(id ? 'BOM saved' : 'BOM created')
    } catch (e) { onError(errMsg(e, 'Could not save the BOM')) } finally { setBusy(false) }
  }
  const pickable = products.filter(p => String(p.id) !== f.productId)

  return (
    <Modal title={id ? `${meta?.bomNo ?? 'BOM'} · v${meta?.version ?? ''} · ${prod?.name ?? ''}` : 'New Bill of Materials'} width={980} expandable onClose={() => !busy && onClose()} footer={<>
      <button className="coa-btn-outline" onClick={onClose} disabled={busy}>{canWrite ? 'Cancel' : 'Close'}</button>
      {canWrite && <button className="coa-btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : id ? 'Save BOM' : 'Create BOM'}</button>}
    </>}>
      <fieldset disabled={ro} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: '2fr 1fr 1fr 1fr' }}>
          <label>Product made <span className="req">*</span><SearchSelect className={fe.cls('productId')} value={f.productId} disabled={!!id} placeholder="Search product…" ariaLabel="Product made"
            onChange={v => setF({ ...f, productId: String(v) })} options={products.map(p => ({ value: p.id, label: p.name, hint: p.code }))} onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/><FieldError msg={fe.errors.productId}/></label>
          <label>Output per batch<input className={fe.cls('outputQty')} type="number" {...qtyProps(products.find(p => p.id === Number(f.productId))?.unit)} value={f.outputQty} onChange={e => setF({ ...f, outputQty: e.target.value })}/><FieldError msg={fe.errors.outputQty}/></label>
          <label>Overhead %<input type="number" min={0} step="any" value={f.overheadPct} onChange={e => setF({ ...f, overheadPct: e.target.value })}/></label>
          <label>Status<select value={f.status} onChange={e => setF({ ...f, status: e.target.value as Form['status'] })}><option>Active</option><option>Draft</option><option>Archived</option></select></label>
        </div>

        <div className="mfg-sec">Components</div>
        <table className="coa-table mfg-edit mfg-cols">
          <colgroup><col style={{ width: '46%' }}/><col style={{ width: '17%' }}/><col style={{ width: '15%' }}/><col style={{ width: '16%' }}/><col style={{ width: '6%' }}/></colgroup>
          <thead><tr><th>Material</th><th style={{ textAlign: 'right' }}>Qty per batch</th><th style={{ textAlign: 'right' }}>Scrap %</th><th style={{ textAlign: 'right' }}>Cost</th><th/></tr></thead>
          <tbody>
            {f.lines.map((l, i) => l.kind === 'component' && (
              <tr key={i}>
                <td><SearchSelect className="coa-filter-select" style={{ width: '100%' }} value={l.productId || ''} placeholder="Search material…" ariaLabel="Material"
                  onChange={v => setLine(i, { productId: Number(v) || 0 })} options={pickable.map(p => ({ value: p.id, label: p.name, hint: `${p.code} · ${p.unit}` }))} onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/></td>
                <td style={{ textAlign: 'right' }}><input type="number" {...qtyProps(products.find(p => p.id === l.productId)?.unit)} className="coa-search mfg-num" value={l.qty} onChange={e => setLine(i, { qty: e.target.value })}/></td>
                <td style={{ textAlign: 'right' }}><input type="number" min={0} max={100} step="any" className="coa-search mfg-num" value={l.scrapPct} placeholder="0" onChange={e => setLine(i, { scrapPct: e.target.value })}/></td>
                <td style={{ textAlign: 'right', color: '#475569' }}>{l.productId ? INR(n(l.qty) * (1 + n(l.scrapPct) / 100) * (boms.find(b => b.productId === l.productId && b.isDefault && b.status === 'Active')?.cost?.perUnit ?? n(products.find(p => p.id === l.productId)?.purchasePrice))) : '—'}</td>
                <td><button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })}><Trash2 size={13}/></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <FieldError msg={fe.errors.lines}/>
        {canWrite && <button type="button" className="coa-btn-outline mfg-add" onClick={() => setF({ ...f, lines: [...f.lines, blankLine('component')] })}><Plus size={13}/> Add component</button>}

        <div className="mfg-sec">By-products <small>(made alongside — their value reduces the product's cost)</small></div>
        <table className="coa-table mfg-edit mfg-cols">
          <colgroup><col style={{ width: '46%' }}/><col style={{ width: '17%' }}/><col style={{ width: '15%' }}/><col style={{ width: '16%' }}/><col style={{ width: '6%' }}/></colgroup>
          <tbody>
            {f.lines.every(l => l.kind !== 'byproduct') && <tr><td colSpan={5} className="coa-empty-row" style={{ padding: '10px' }}>None</td></tr>}
            {f.lines.map((l, i) => l.kind === 'byproduct' && (
              <tr key={i}>
                <td><SearchSelect className="coa-filter-select" style={{ width: '100%' }} value={l.productId || ''} placeholder="Search product…" ariaLabel="By-product"
                  onChange={v => setLine(i, { productId: Number(v) || 0 })} options={pickable.map(p => ({ value: p.id, label: p.name, hint: `${p.code} · ${p.unit}` }))} onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/></td>
                <td style={{ textAlign: 'right' }}><input type="number" {...qtyProps(products.find(p => p.id === l.productId)?.unit)} className="coa-search mfg-num" value={l.qty} onChange={e => setLine(i, { qty: e.target.value })}/></td>
                <td/><td style={{ textAlign: 'right', color: '#047857' }}>{l.productId ? `− ${INR(n(l.qty) * n(products.find(p => p.id === l.productId)?.purchasePrice))}` : '—'}</td>
                <td><button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })}><Trash2 size={13}/></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {canWrite && <button type="button" className="coa-btn-outline mfg-add" onClick={() => setF({ ...f, lines: [...f.lines, blankLine('byproduct')] })}><Plus size={13}/> Add by-product</button>}

        <div className="mfg-sec">Routing <small>(operations become job cards on each work order)</small></div>
        <table className="coa-table mfg-edit">
          <thead><tr><th style={{ width: 60 }}>Seq</th><th>Operation</th><th>Work centre</th><th style={{ textAlign: 'right' }}>Setup h</th><th style={{ textAlign: 'right' }}>Hours / unit</th><th/></tr></thead>
          <tbody>
            {f.operations.length === 0 && <tr><td colSpan={6} className="coa-empty-row" style={{ padding: '10px' }}>No operations — add them to cost labour and plan work-centre time.</td></tr>}
            {f.operations.map((o, i) => (
              <tr key={i}>
                <td><input type="number" className="coa-search mfg-num" style={{ width: 60 }} value={o.seq} onChange={e => setOp(i, { seq: Number(e.target.value) || 0 })}/></td>
                <td><input maxLength={120} className="coa-search" style={{ paddingLeft: 8 }} value={o.name} onChange={e => setOp(i, { name: e.target.value })} placeholder="e.g. Panel cutting"/></td>
                <td><select className="coa-filter-select" value={o.workCentreId || ''} onChange={e => setOp(i, { workCentreId: Number(e.target.value) })}><option value="">Choose…</option>{centres.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.name} · ₹{n(c.costPerHour)}/h</option>)}</select></td>
                <td style={{ textAlign: 'right' }}><input type="number" min={0} step="any" className="coa-search mfg-num" value={o.setupHours} onChange={e => setOp(i, { setupHours: e.target.value })}/></td>
                <td style={{ textAlign: 'right' }}><input type="number" min={0} step="any" className="coa-search mfg-num" value={o.hoursPerUnit} onChange={e => setOp(i, { hoursPerUnit: e.target.value })}/></td>
                <td><button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setF({ ...f, operations: f.operations.filter((_, j) => j !== i) })}><Trash2 size={13}/></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {canWrite && <button type="button" className="coa-btn-outline mfg-add" onClick={() => setF({ ...f, operations: [...f.operations, { seq: (f.operations.length + 1) * 10, name: '', workCentreId: centres.find(c => c.active)?.id ?? 0, setupHours: '0', hoursPerUnit: '', notes: '' }] })}><Plus size={13}/> Add operation</button>}
      </fieldset>

      {est && (
        <div className="mfg-cost" style={{ marginTop: 16 }}>
          <div><span>Materials</span><b>{INR(est.material)}</b></div><div><span>Labour</span><b>{INR(est.labour)}</b></div><div><span>Overhead</span><b>{INR(est.overhead)}</b></div>
          {est.byp > 0 && <div><span>By-products</span><b>− {INR(est.byp)}</b></div>}
          <div className="main"><span>Standard cost per {prod?.unit ?? 'unit'}</span><b>{INR(est.unit)}</b></div>
          {prod && n(prod.sellingPrice) > 0 && <div className="vou">Selling price {INR(prod.sellingPrice)} · margin {(((n(prod.sellingPrice) - est.unit) / n(prod.sellingPrice)) * 100).toFixed(1)}%</div>}
        </div>
      )}
      {meta?.costError && <p className="trv-help" style={{ color: '#b91c1c' }}>{meta.costError}</p>}
      {id ? <RecordInternalNotes path="mfg/boms" id={id} party="customer" readOnly={!canWrite}/> : null}
      {quickProduct.dialog}
    </Modal>
  )
}
