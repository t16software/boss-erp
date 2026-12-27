/**
 * POS dashboard — the same look as the main Dashboard (shared building blocks in
 * shared/dashboardParts.tsx): header with period switch, gradient stat cards with change vs the
 * previous period, a sales chart, payment mix, recent orders and top products.
 */
import { useMemo, useState } from 'react'
import { ArrowDownLeft, Receipt, ShoppingBag, Tag, Printer, ShoppingCart, Wallet, PackageSearch, Landmark } from 'lucide-react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import type { PosOrder, PosPaymentMethod } from '../../types'
import { Card, Delta, Sparkline, StatCard, StatusPill } from '../shared/dashboardParts'
import { fmt, fmtN, fmtShort, pctChange, rupeeTooltip } from '../shared/dashboardFormat'
import { paymentParts } from './posShared'

type Period = 'today' | 'week' | 'month'
const PERIODS: { key: Period; label: string; prev: string }[] = [
  { key: 'today', label: 'Today',      prev: 'yesterday' },
  { key: 'week',  label: 'This week',  prev: 'last week' },
  { key: 'month', label: 'This month', prev: 'last month' },
]
const PAY_COLORS: Record<PosPaymentMethod, string> = { Cash: '#10b981', Card: '#4f46e5', UPI: '#8b5cf6', Credit: '#f59e0b' }
const C_SALES = '#4f46e5'

/** Local calendar day of an order (order dates are UTC timestamps) */
const localDay = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10)
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const dayKey = (d: Date) => localDay(d.toISOString())
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }

/** Inclusive local-day ranges for the period and the one before it */
function ranges(p: Period, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (p === 'today') return { from: today, to: today, prevFrom: addDays(today, -1), prevTo: addDays(today, -1) }
  if (p === 'week') {
    const start = addDays(today, -((today.getDay() + 6) % 7))   // Monday
    return { from: start, to: addDays(start, 6), prevFrom: addDays(start, -7), prevTo: addDays(start, -1) }
  }
  const start = new Date(today.getFullYear(), today.getMonth(), 1)
  return { from: start, to: new Date(today.getFullYear(), today.getMonth() + 1, 0),
    prevFrom: new Date(today.getFullYear(), today.getMonth() - 1, 1), prevTo: new Date(today.getFullYear(), today.getMonth(), 0) }
}

function summarise(orders: PosOrder[]) {
  const paid = orders.filter(o => o.status === 'Paid')
  const revenue = paid.reduce((s, o) => s + (Number(o.grandTotal) || 0), 0)
  const items = paid.reduce((s, o) => s + (o.items ?? []).reduce((c, i) => c + (Number(i.qty) || 0), 0), 0)
  // GST on paid bills: CGST + SGST within the state, IGST across (older bills without the split: half each)
  const gst = paid.reduce((s, o) => s + (Number(o.totalTax) || 0), 0)
  const igst = paid.reduce((s, o) => s + (o.gstType === 'igst' ? Number(o.igst ?? o.totalTax) || 0 : 0), 0)
  const cgst = paid.reduce((s, o) => s + (o.gstType === 'igst' ? 0 : Number(o.cgst ?? (Number(o.totalTax) || 0) / 2) || 0), 0)
  const sgst = paid.reduce((s, o) => s + (o.gstType === 'igst' ? 0 : Number(o.sgst ?? (Number(o.totalTax) || 0) / 2) || 0), 0)
  return { paid, revenue, items, gst, cgst, sgst, igst, count: paid.length, avg: paid.length ? revenue / paid.length : 0, voids: orders.length - paid.length }
}

interface Props {
  orders: PosOrder[]
  counterName?: string
  onOpenOrder: (o: PosOrder) => void
}

export default function PosDashboard({ orders, counterName, onOpenOrder }: Props) {
  const [period, setPeriod] = useState<Period>('today')
  const meta = PERIODS.find(p => p.key === period)!

  const data = useMemo(() => {
    const r = ranges(period)
    const inR = (o: PosOrder, a: Date, b: Date) => { const d = localDay(o.date); return d >= dayKey(a) && d <= dayKey(b) }
    const cur = orders.filter(o => inR(o, r.from, r.to))
    const now = summarise(cur), then = summarise(orders.filter(o => inR(o, r.prevFrom, r.prevTo)))

    // Chart: by hour for today, by day otherwise
    const series: { label: string; sales: number; day?: string }[] = []
    if (period === 'today') for (let h = 0; h < 24; h++) series.push({ label: `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`, sales: 0 })
    else for (let d = new Date(r.from); d <= r.to; d = addDays(d, 1)) {
      series.push({ label: period === 'week' ? d.toLocaleDateString('en-IN', { weekday: 'short' }) : String(d.getDate()), sales: 0, day: dayKey(d) })
    }
    for (const o of now.paid) {
      const amt = Number(o.grandTotal) || 0
      const row = period === 'today' ? series[new Date(o.date).getHours()] : series.find(x => x.day === localDay(o.date))
      if (row) row.sales += amt
    }

    // Each part of a split bill counts under its own method (₹680 Cash + ₹500 UPI): the totals add up to the revenue,
    // and a method's count is the bills that used it
    const pay = (['Cash', 'Card', 'UPI', 'Credit'] as PosPaymentMethod[]).map(m => {
      const parts = now.paid.map(o => paymentParts(o).find(([k]) => k === m)?.[1] ?? 0).filter(v => v > 0)
      return { method: m, count: parts.length, total: Math.round(parts.reduce((s, v) => s + v, 0) * 100) / 100 }
    }).filter(p => p.count > 0)
    const splitBills = now.paid.filter(o => paymentParts(o).length > 1).length

    const prod: Record<string, { name: string; qty: number; revenue: number }> = {}
    for (const o of now.paid) for (const it of o.items ?? []) {
      const k = String(it.productId ?? it.productName)
      prod[k] ??= { name: it.productName, qty: 0, revenue: 0 }
      prod[k].qty += Number(it.qty) || 0
      prod[k].revenue += Number(it.total) || 0
    }
    const top = Object.values(prod).sort((a, b) => b.revenue - a.revenue).slice(0, 6)
    const recent = [...cur].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8)
    return { now, then, series, pay, splitBills, top, recent, productCount: Object.keys(prod).length }
  }, [orders, period])

  const { now, then, series, pay, splitBills, top, recent, productCount } = data
  const maxTop = top[0]?.revenue || 1
  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })

  return (
    <div className="db">
      {/* ═══ Header ═══ */}
      <div className="db-header">
        <div>
          <h1 className="db-title">POS overview</h1>
          <p className="db-subtitle">
            {/* The figures are the organisation's POS sales from every counter, not only this register's */}
            All counters{counterName ? ` (this register: ${counterName})` : ''}{' · '}
            {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        </div>
        <div className="db-segment" role="tablist" aria-label="Period">
          {PERIODS.map(p => (
            <button key={p.key} role="tab" aria-selected={period === p.key}
              className={period === p.key ? 'active' : ''} onClick={() => setPeriod(p.key)}>{p.label}</button>
          ))}
        </div>
      </div>

      {/* ═══ Headline numbers ═══ */}
      <div className="db-stats db-stats-5">
        <StatCard tone="indigo" icon={<ArrowDownLeft size={16}/>} label="Revenue" value={fmtShort(now.revenue)}
          delta={<Delta value={pctChange(now.revenue, then.revenue)} label={meta.prev}/>}
          sub={`${fmtN(now.count)} paid order${now.count === 1 ? '' : 's'}${now.voids ? ` · ${now.voids} voided` : ''}`}
          spark={<Sparkline id="pos-sp-rev" color="#ffffff" data={series.map(s => s.sales)}/>}/>
        <StatCard tone="green" icon={<Receipt size={16}/>} label="Transactions" value={fmtN(now.count)}
          delta={<Delta value={pctChange(now.count, then.count)} label={meta.prev}/>}
          sub={`${fmtN(then.count)} ${meta.prev}`}/>
        <StatCard tone="amber" icon={<Tag size={16}/>} label="Avg ticket" value={fmtShort(now.avg)}
          delta={<Delta value={pctChange(now.avg, then.avg)} label={meta.prev}/>}
          sub={now.count ? `Largest ₹${fmt(Math.max(...now.paid.map(o => Number(o.grandTotal) || 0)))}` : 'No orders yet'}/>
        <StatCard tone="violet" icon={<ShoppingBag size={16}/>} label="Items sold" value={fmtN(now.items)}
          delta={<Delta value={pctChange(now.items, then.items)} label={meta.prev}/>}
          sub={productCount ? `${fmtN(productCount)} different product${productCount === 1 ? '' : 's'}` : 'No items yet'}/>
        <StatCard tone="rose" icon={<Landmark size={16}/>} label="GST collected" value={fmtShort(now.gst)}
          delta={<Delta value={pctChange(now.gst, then.gst)} label={meta.prev}/>}
          sub={now.gst ? [now.cgst && `CGST ₹${fmt(now.cgst)}`, now.sgst && `SGST ₹${fmt(now.sgst)}`, now.igst && `IGST ₹${fmt(now.igst)}`].filter(Boolean).join(' · ') : 'No GST on bills yet'}/>
      </div>

      {/* ═══ Trend + payment mix ═══ */}
      <div className="db-grid db-grid-2-1">
        <Card title={period === 'today' ? 'Sales by hour' : 'Sales by day'} subtitle={`${meta.label} · paid orders`}>
          {now.count === 0 ? (
            <div className="db-empty"><ShoppingCart size={28}/><strong>No sales {meta.label.toLowerCase()}</strong><span>Paid orders from the register show up here.</span></div>
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="#eef0f3"/>
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} interval="preserveStartEnd"/>
                <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} width={56}
                  tickFormatter={(v: number) => fmtShort(v).replace('.00', '')}/>
                <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }} formatter={rupeeTooltip} cursor={{ fill: 'rgba(79,70,229,0.06)' }}/>
                <Bar dataKey="sales" name="Sales" fill={C_SALES} radius={[4, 4, 0, 0]} maxBarSize={28}/>
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>

        <Card title="Payment methods" subtitle={now.count ? `${fmtN(now.count)} order${now.count === 1 ? '' : 's'} · ₹${fmt(now.revenue)}${splitBills ? ` · ${fmtN(splitBills)} split` : ''}` : undefined}>
          {pay.length === 0 ? (
            <div className="db-empty"><Wallet size={28}/><strong>No payments yet</strong><span>Cash, card, UPI and credit split appears here.</span></div>
          ) : (
            <ul className="pos-db-pay">
              {pay.map(p => {
                const pct = now.revenue ? Math.round((p.total / now.revenue) * 100) : 0
                return (
                  <li key={p.method}>
                    <div className="pos-db-pay-top">
                      <span className="pos-db-pay-name"><span className="db-legend-dot" style={{ background: PAY_COLORS[p.method] }}/>{p.method}</span>
                      <span className="pos-db-pay-amt">₹{fmt(p.total)}</span>
                    </div>
                    <span className="db-meter"><span style={{ width: `${pct}%`, background: PAY_COLORS[p.method] }}/></span>
                    <span className="pos-db-pay-sub">{pct}% · {fmtN(p.count)} bill{p.count === 1 ? '' : 's'}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>

      {/* ═══ Recent orders + top products ═══ */}
      <div className="db-grid db-grid-2-1">
        <Card title="Recent orders" subtitle={meta.label}>
          <div className="db-table-wrap">
            <table className="db-table">
              <thead>
                <tr><th>Order</th><th>Customer</th><th>{period === 'today' ? 'Time' : 'Date'}</th><th>Payment</th><th className="num">Amount</th><th>Status</th><th/></tr>
              </thead>
              <tbody>
                {recent.length === 0 ? (
                  <tr><td colSpan={7} className="db-table-empty">No orders {meta.label.toLowerCase()}</td></tr>
                ) : recent.map(o => (
                  <tr key={o.id} onClick={() => onOpenOrder(o)}>
                    <td className="mono">{o.orderNo}</td>
                    <td className="truncate">{o.customerName || 'Walk-in'}</td>
                    <td>{period === 'today' ? time(o.date) : localDay(o.date)}</td>
                    <td>{paymentParts(o).map(([m]) => m).join(' + ')}</td>
                    <td className="num">₹{fmt(o.grandTotal)}</td>
                    <td><StatusPill status={o.status}/></td>
                    <td className="num">
                      <button type="button" className="coa-btn-edit" title="Print receipt" onClick={e => { e.stopPropagation(); onOpenOrder(o) }}><Printer size={13}/></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Top products" subtitle={`By revenue · ${meta.label.toLowerCase()}`}>
          {top.length === 0 ? (
            <div className="db-empty"><PackageSearch size={28}/><strong>No products sold</strong><span>Best sellers appear once orders come in.</span></div>
          ) : (
            <ol className="pos-db-top">
              {top.map((p, i) => (
                <li key={p.name}>
                  <span className="pos-db-rank">{i + 1}</span>
                  <span className="pos-db-top-main">
                    <span className="pos-db-top-row"><span className="truncate">{p.name}</span><b>₹{fmt(p.revenue)}</b></span>
                    <span className="db-meter"><span style={{ width: `${(p.revenue / maxTop) * 100}%`, background: C_SALES }}/></span>
                    <small>{fmtN(p.qty)} sold</small>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </div>
  )
}
