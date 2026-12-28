/** E-Commerce → Online Orders: every order pulled from the stores and what it became */
import { useEffect, useMemo, useState } from 'react'
import { Search, FileText, Ban, Undo2, AlertTriangle, CalendarDays, X } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, Pagination, errMsg, fmtDateTime } from '../travel/travelUi'
import { PlatformMark } from './Channels'
import type { Channel, Order } from './ecomTypes'
import { fromMax, clampFrom, clampTo, localToday } from '../../services/dates'
import { usePageSize } from '../shared/tableUtils'
import { qtyProps } from '../../services/units'

const STATUSES = ['New', 'Needs Mapping', 'Error', 'Invoiced', 'Part Refunded', 'Refunded', 'Cancelled', 'Skipped']
const ACTIONABLE = ['New', 'Needs Mapping', 'Error', 'Skipped']

type Props = { channels: Channel[]; channelId: number | null; setChannelId: (id: number | null) => void; canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void; onChanged: () => void }

export default function OnlineOrders({ channels, channelId, setChannelId, canWrite, onSuccess, onError, onChanged }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [rows, setRows] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('All')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const load = () => api.get<Order[]>(`/ecommerce/orders${channelId ? `?channelId=${channelId}` : ''}`).then(setRows).catch(e => onError(errMsg(e, 'Could not load orders'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setLoading(true); void load() }, [channelId])
  useEffect(() => setPage(1), [search, status, from, to, channelId])

  const list = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(o => (status === 'All' || (status === 'Attention' ? ['Needs Mapping', 'Error'].includes(o.status) : o.status === status))
      && (!from || o.orderDate.slice(0, 10) >= from) && (!to || o.orderDate.slice(0, 10) <= to)
      && (!q || [o.orderNo, o.customerName, o.customerEmail, o.customerPhone, o.invoiceNo, ...o.lines.map(l => l.sku)].some(s => (s ?? '').toLowerCase().includes(q))))
  }, [rows, search, status, from, to])
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const attention = rows.filter(o => ['Needs Mapping', 'Error'].includes(o.status)).length
  const sales = rows.filter(o => o.invoiceId && o.status !== 'Cancelled').reduce((s, o) => s + Number(o.total) - Number(o.refundedAmount), 0)

  const [busy, setBusy] = useState(false)
  const [detail, setDetail] = useState<Order | null>(null)
  const [refund, setRefund] = useState<{ o: Order; amount: string; qty: Record<string, string>; restock: boolean; note: string } | null>(null)
  const refundFe = useFieldErrors(refund)
  const act = async (fn: () => Promise<unknown>, done: (r: unknown) => string) => {
    setBusy(true)
    try { const r = await fn(); onSuccess(done(r)); setDetail(null); setRefund(null); await load(); onChanged() } catch (e) { onError(errMsg(e, 'Could not update the order')) } finally { setBusy(false) }
  }
  const invoice = (o: Order) => act(() => api.post<{ result: string; order: Order }>(`/ecommerce/orders/${o.id}/invoice`, {}), r => `${o.orderNo}: ${(r as { result: string }).result}`)
  const skip = (o: Order) => act(() => api.post(`/ecommerce/orders/${o.id}/skip`, {}), () => `${o.orderNo} skipped — it won't be invoiced`)
  const refundLeft = (o: Order) => Math.max(0, Number(o.total) - Number(o.refundedAmount))

  return (<>
    {attention > 0 && status !== 'Attention' && (
      <div className="ec-alert"><AlertTriangle size={15}/> <span><b>{attention} order{attention > 1 ? 's need' : ' needs'} attention</b> — usually a SKU that isn't linked to an ERP product.</span>
        <button className="coa-btn-outline" onClick={() => setStatus('Attention')}>Show</button></div>
    )}
    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder="Search order no, customer, SKU, invoice…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      <div className="coa-date-range">
        <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
        <input max={fromMax(to)} type="date" className="coa-date-range-input" value={from} onChange={e => setFrom(clampFrom(e.target.value, to))}/>
        <span className="coa-date-range-sep">–</span>
        <input min={from || undefined} max={localToday()} type="date" className="coa-date-range-input" value={to} onChange={e => setTo(clampTo(e.target.value, from))}/>
        {(from || to) && <button className="coa-date-range-clear" onClick={() => { setFrom(''); setTo('') }}><X size={11}/></button>}
      </div>
      <select className="coa-filter-select" value={channelId ?? ''} onChange={e => setChannelId(Number(e.target.value) || null)}>
        <option value="">All Channels</option>{channels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <select className="coa-filter-select" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="All">All Statuses</option><option value="Attention">Needs attention</option>{STATUSES.map(s => <option key={s}>{s}</option>)}
      </select>
    </div>
    {rows.length > 0 && <div className="fleet-kpis">
      <span><small>Orders</small><b>{rows.length}</b></span>
      <span><small>Invoiced</small><b>{rows.filter(o => o.invoiceId).length}</b></span>
      <span><small>Net online sales</small><b>{INR(sales)}</b></span>
      <span><small>Need attention</small><b style={{ color: attention ? '#b45309' : undefined }}>{attention}</b></span>
    </div>}

    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Order · Channel</th><th>Date</th><th>Customer</th><th>Items</th><th style={{ textAlign: 'right' }}>Total</th><th>ERP Document</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : rows.length ? 'No orders match.' : channels.length ? 'No online orders yet — they appear here as they are synced.' : 'Connect a store first (Channels).'}</td></tr>}
          {list.slice((page - 1) * pageSize, page * pageSize).map(o => (
            <tr key={o.id} style={{ cursor: 'pointer', ...(['Cancelled', 'Skipped'].includes(o.status) ? { opacity: 0.65 } : {}) }} onClick={() => setDetail(o)}>
              <td><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><PlatformMark p={o.platform} size={22}/><div style={{ display: 'flex', flexDirection: 'column' }}><span className="coa-code">{o.orderNo}</span><small style={{ color: '#94a3b8' }}>{o.channelName}</small></div></div></td>
              <td style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}>{fmtDateTime(o.orderDate)}</td>
              <td style={{ fontSize: '0.8rem' }}><div style={{ fontWeight: 500 }}>{o.customerName}</div><small style={{ color: '#94a3b8' }}>{o.payment === 'COD' ? 'Cash on delivery' : 'Prepaid'}</small></td>
              <td style={{ fontSize: '0.78rem', maxWidth: 220 }}><div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.lines.filter(l => !l.shipping).map(l => `${l.qty} × ${l.sku || l.name}`).join(', ')}</div></td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(o.total)}{Number(o.refundedAmount) > 0 && <div style={{ fontSize: '0.7rem', color: '#b45309', fontWeight: 500 }}>−{INR(o.refundedAmount)} refunded</div>}</td>
              <td style={{ fontSize: '0.78rem' }}>{o.invoiceNo ? <span className="trv-inv-chip">{o.invoiceNo}</span> : <span style={{ color: '#cbd5e1' }}>—</span>}{o.creditNotes.map(c => <div key={c}><span className="trv-inv-chip" style={{ background: '#fff7ed', color: '#c2410c', borderColor: '#fed7aa' }}>{c}</span></div>)}</td>
              <td style={{ textAlign: 'center' }}><Badge s={o.status}/>{o.error && <div title={o.error} style={{ fontSize: '0.68rem', color: '#b45309', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: '2px auto 0' }}>{o.error}</div>}</td>
              {canWrite && (
                <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                  {ACTIONABLE.includes(o.status) && <button className="coa-btn-edit" style={{ color: '#4338ca' }} title="Invoice now" disabled={busy} onClick={() => void invoice(o)}><FileText size={13}/></button>}
                  {['New', 'Needs Mapping', 'Error'].includes(o.status) && <button className="coa-btn-edit" style={{ color: '#64748b' }} title="Skip — don't invoice" disabled={busy} onClick={() => void skip(o)}><Ban size={13}/></button>}
                  {o.invoiceId && ['Invoiced', 'Part Refunded'].includes(o.status) && <button className="coa-btn-edit" style={{ color: '#c2410c' }} title="Record refund / return" onClick={() => setRefund({ o, amount: String(refundLeft(o)), qty: {}, restock: true, note: '' })}><Undo2 size={13}/></button>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun="order" onPage={setPage}/>

    {detail && (
      <Modal title={`${detail.channelName} · Order ${detail.orderNo}`} width={760} onClose={() => setDetail(null)} footer={<>
        <div className="trv-doc-actions">
          {canWrite && ACTIONABLE.includes(detail.status) && <button className="coa-btn-primary" disabled={busy} onClick={() => void invoice(detail)}><FileText size={13}/> {busy ? 'Working…' : 'Invoice now'}</button>}
          {canWrite && detail.invoiceId && ['Invoiced', 'Part Refunded'].includes(detail.status) && <button className="coa-btn-outline" onClick={() => setRefund({ o: detail, amount: String(refundLeft(detail)), qty: {}, restock: true, note: '' })}><Undo2 size={13}/> Record refund / return</button>}
        </div>
        <button className="coa-btn-outline" onClick={() => setDetail(null)}>Close</button>
      </>}>
        {detail.error && <div className="ec-err" style={{ marginBottom: 10 }}><AlertTriangle size={13}/> {detail.error}</div>}
        <div className="coa-form-grid trv-detail" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <div><span>Status</span><b><Badge s={detail.status}/></b></div>
          <div><span>Store status</span><b>{detail.storeStatus || '—'}</b></div>
          <div><span>Placed</span><b>{fmtDateTime(detail.orderDate)}</b></div>
          <div><span>Customer</span><b>{detail.customerName}<br/><small>{[detail.customerEmail, detail.customerPhone].filter(Boolean).join(' · ')}</small></b></div>
          <div style={{ gridColumn: 'span 2' }}><span>Ship to</span><b style={{ fontWeight: 500 }}>{detail.shipTo || '—'}</b></div>
          <div><span>Payment</span><b>{detail.payment === 'COD' ? 'Cash on delivery' : 'Prepaid'}</b></div>
          <div><span>Invoice</span><b>{detail.invoiceNo || '—'}</b></div>
          <div><span>Credit notes</span><b>{detail.creditNotes.join(', ') || '—'}</b></div>
        </div>
        <table className="coa-table" style={{ marginTop: 12 }}>
          <thead><tr><th>SKU · Item</th><th style={{ textAlign: 'right' }}>Qty</th><th style={{ textAlign: 'right' }}>Net</th><th style={{ textAlign: 'right' }}>GST</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
          <tbody>
            {detail.lines.map((l, i) => (
              <tr key={i}><td><span className="coa-code">{l.sku || (l.shipping ? '—' : 'no SKU')}</span><div style={{ fontSize: '0.8rem' }}>{l.name}</div></td>
                <td style={{ textAlign: 'right' }}>{l.qty}</td><td style={{ textAlign: 'right' }}>{INR(l.net)}</td>
                <td style={{ textAlign: 'right' }}>{l.taxPct != null ? `${l.taxPct}%` : 'incl.'}</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(Number(l.net) + Number(l.tax))}</td></tr>
            ))}
            <tr><td colSpan={4} style={{ textAlign: 'right', fontWeight: 700 }}>Order total</td><td style={{ textAlign: 'right', fontWeight: 800 }}>{INR(detail.total)}</td></tr>
          </tbody>
        </table>
        {detail.refunds.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <b style={{ fontSize: '0.8rem' }}>Refunds</b>
            {detail.refunds.map(r => <div key={r.externalId} className="ec-refund"><span>{fmtDateTime(r.date)}{r.note ? ` · ${r.note}` : ''}</span><b>{INR(r.amount)}</b><small>{r.cn ?? 'not credited'}</small></div>)}
          </div>
        )}
      </Modal>
    )}

    {refund && (
      <Modal title={`Refund / Return · ${refund.o.orderNo}`} width={560} zIndex={1050} onClose={() => !busy && setRefund(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setRefund(null)} disabled={busy}>Cancel</button>
        <button className="coa-btn-danger" disabled={busy} onClick={() => refundFe.validate({
          amount: !(Number(refund.amount) > 0) ? 'Enter the refund amount.'
            : Number(refund.amount) > refundLeft(refund.o) + 0.005 && `Only ${INR(refundLeft(refund.o))} is left to refund on this order.`,
        }) && void act(() => api.post<{ result: string }>(`/ecommerce/orders/${refund.o.id}/refund`, {
          amount: Number(refund.amount), restock: refund.restock, note: refund.note,
          lines: Object.entries(refund.qty).map(([sku, qty]) => ({ sku, qty: Number(qty) || 0 })).filter(l => l.qty > 0),
        }), r => `${refund.o.orderNo}: ${(r as { result: string }).result}`)}>{busy ? 'Saving…' : 'Create Credit Note'}</button>
      </>}>
        <p className="trv-help" style={{ marginTop: 0 }}>For refunds the store didn't report (Flipkart returns, partial refunds made by hand). A credit note is raised against {refund.o.invoiceNo}; up to {INR(refundLeft(refund.o))} can still be refunded.</p>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Refund Amount (₹, incl. GST) <span className="req">*</span><input className={refundFe.cls('amount')} type="number" min={0} max={refundLeft(refund.o)} value={refund.amount} onChange={e => setRefund({ ...refund, amount: e.target.value })}/><FieldError msg={refundFe.errors.amount}/></label>
          <label>Reason<input maxLength={300} value={refund.note} onChange={e => setRefund({ ...refund, note: e.target.value })} placeholder="e.g. Returned — size issue"/></label>
          <div className="coa-form-full">
            <b style={{ fontSize: '0.78rem', color: '#334155' }}>Items returned</b>
            {refund.o.lines.filter(l => !l.shipping && l.sku).map(l => (
              <div key={l.sku} className="ec-ret-line"><span className="coa-code">{l.sku}</span><span style={{ flex: 1, fontSize: '0.8rem' }}>{l.name}</span>
                <input type="number" {...qtyProps('Nos')} max={l.qty} value={refund.qty[l.sku] ?? ''} placeholder={`0 of ${l.qty}`} onChange={e => setRefund({ ...refund, qty: { ...refund.qty, [l.sku]: e.target.value } })}/></div>
            ))}
          </div>
          <label className="trv-check coa-form-full"><input type="checkbox" checked={refund.restock} onChange={e => setRefund({ ...refund, restock: e.target.checked })}/> Put returned items back into stock</label>
        </div>
      </Modal>
    )}
  </>)
}
