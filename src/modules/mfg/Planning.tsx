/** Manufacturing → Planning (MRP): what to make and what to buy, and one click to act on it */
import { useEffect, useMemo, useState } from 'react'
import { RefreshCw, Hammer, ShoppingCart, CheckCircle2, Info } from 'lucide-react'
import { api } from '../../services/api'
import { errMsg } from '../travel/travelUi'
import { qtyFmt, type PlanRow } from './mfgTypes'
import { usePagedRows } from '../shared/tableUtils'
import { qtyProps } from '../../services/units'

type Props = { canWrite: boolean; onOpenOrders: () => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function Planning({ canWrite, onOpenOrders, onSuccess, onError }: Props) {
  const [rows, setRows] = useState<PlanRow[] | null>(null)
  const [pick, setPick] = useState<Record<number, boolean>>({})
  const [qty, setQty] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState('')
  const load = () => {
    setRows(null)
    return api.get<PlanRow[]>('/mfg/planning').then(r => {
      setRows(r)
      setPick(Object.fromEntries(r.filter(x => x.suggested > 0).map(x => [x.productId, true])))
      setQty(Object.fromEntries(r.map(x => [x.productId, String(x.suggested)])))
    }).catch(e => onError(errMsg(e, 'Could not work out the plan')))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  const make = useMemo(() => (rows ?? []).filter(r => r.action === 'make'), [rows])
  const buy = useMemo(() => (rows ?? []).filter(r => r.action === 'buy'), [rows])
  const pgMake = usePagedRows(make, 'product')
  const pgBuy = usePagedRows(buy, 'material')
  const chosen = (list: PlanRow[]) => list.filter(r => pick[r.productId] && Number(qty[r.productId]) > 0).map(r => ({ productId: r.productId, qty: Number(qty[r.productId]) }))

  const createWOs = async () => {
    const items = chosen(make)
    if (!items.length) { onError('Tick the products to make'); return }
    setBusy('wo')
    try { const r = await api.post<{ workOrders: string[] }>('/mfg/planning/work-orders', { items }); onSuccess(`Created ${r.workOrders.join(', ')} — release them when you're ready to start`); await load() }
    catch (e) { onError(errMsg(e, 'Could not create work orders')) } finally { setBusy('') }
  }
  const createPR = async () => {
    const items = chosen(buy)
    if (!items.length) { onError('Tick the materials to buy'); return }
    setBusy('pr')
    try { const r = await api.post<{ prNo: string }>('/mfg/planning/requisition', { items }); onSuccess(`Purchase requisition ${r.prNo} raised for ${items.length} material(s) — find it in Purchases → Requisitions`); await load() }
    catch (e) { onError(errMsg(e, 'Could not raise the requisition')) } finally { setBusy('') }
  }

  const table = (list: PlanRow[], kind: 'make' | 'buy', { paged, pager } = kind === 'make' ? pgMake : pgBuy) => (<>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr>
          {canWrite && <th style={{ width: 34 }}/>}<th>{kind === 'make' ? 'Product' : 'Material'}</th>
          <th style={{ textAlign: 'right' }}>{kind === 'make' ? 'Customer orders' : 'Needed for production'}</th><th style={{ textAlign: 'right' }}>Reorder level</th>
          <th style={{ textAlign: 'right' }}>In stock</th><th style={{ textAlign: 'right' }}>{kind === 'make' ? 'Being made' : 'On order'}</th><th style={{ textAlign: 'right' }}>{kind === 'make' ? 'Make' : 'Buy'}</th><th>Why</th>
        </tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{kind === 'make' ? 'Nothing to make right now.' : 'Nothing to buy right now.'}</td></tr>}
          {paged.map(r => (
            <tr key={r.productId} style={{ opacity: r.suggested > 0 ? 1 : 0.6 }}>
              {canWrite && <td><input type="checkbox" checked={!!pick[r.productId]} disabled={r.suggested <= 0} onChange={e => setPick({ ...pick, [r.productId]: e.target.checked })}/></td>}
              <td><b style={{ fontSize: '0.82rem' }}>{r.name}</b><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{r.code}{r.type === 'Finished Goods' && kind === 'buy' ? '' : ''}</div></td>
              <td style={{ textAlign: 'right' }}>{qtyFmt(kind === 'make' ? r.demandSales + r.demandDependent : r.demandDependent + r.demandSales)} {r.unit}</td>
              <td style={{ textAlign: 'right', color: '#64748b' }}>{r.reorderLevel ? qtyFmt(r.reorderLevel) : '—'}</td>
              <td style={{ textAlign: 'right', color: r.onHand < 0 ? '#b91c1c' : '#475569' }}>{qtyFmt(r.onHand)}</td>
              <td style={{ textAlign: 'right', color: '#64748b' }}>{r.onOrder ? qtyFmt(r.onOrder) : '—'}</td>
              <td style={{ textAlign: 'right' }}>{r.suggested > 0
                ? (canWrite ? <input type="number" {...qtyProps(r.unit)} className="coa-search mfg-num mfg-sugg" value={qty[r.productId] ?? ''} onChange={e => setQty({ ...qty, [r.productId]: e.target.value })}/> : <b>{qtyFmt(r.suggested)}</b>)
                : <span style={{ color: '#047857', fontSize: '0.78rem' }}>Covered</span>}</td>
              <td className="mfg-why">{r.reasons.slice(0, 3).map(x => <span key={x}>{x}</span>)}{r.reasons.length > 3 && <span>+{r.reasons.length - 3}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pager}
  </>)

  if (!rows) return <p className="trv-help">Working out the plan…</p>
  const makeCount = make.filter(r => r.suggested > 0).length, buyCount = buy.filter(r => r.suggested > 0).length
  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap' }}>
      <p className="trv-help" style={{ flex: 1, minWidth: 260 }}><Info size={12} style={{ verticalAlign: -2 }}/> Demand = accepted quotations not yet delivered + materials still to issue on open work orders + top-up to reorder levels. It is netted against stock, work orders in progress and open purchase orders; bills of materials are exploded level by level.</p>
      <button className="coa-btn-outline" onClick={() => void load()}><RefreshCw size={14}/> Re-plan</button>
    </div>
    {makeCount + buyCount === 0 && <div className="hr-note"><CheckCircle2 size={13}/> Everything needed is in stock or already being made / on order.</div>}

    <div className="mfg-plan-head"><span><Hammer size={15}/> To make <b>{makeCount}</b></span>
      {canWrite && <><button className="coa-btn-outline" onClick={onOpenOrders}>Work orders</button><button className="coa-btn-primary" disabled={!!busy || !makeCount} onClick={() => void createWOs()}>{busy === 'wo' ? 'Creating…' : 'Create work orders'}</button></>}</div>
    {table(make, 'make')}

    <div className="mfg-plan-head" style={{ marginTop: 18 }}><span><ShoppingCart size={15}/> To buy <b>{buyCount}</b></span>
      {canWrite && <button className="coa-btn-primary" disabled={!!busy || !buyCount} onClick={() => void createPR()}>{busy === 'pr' ? 'Raising…' : 'Raise purchase requisition'}</button>}</div>
    {table(buy, 'buy')}
    <p className="trv-help" style={{ marginTop: 8 }}>The plan is worked out fresh each time. New work orders start as Planned; the requisition starts as a draft in Purchases.</p>
  </>)
}
