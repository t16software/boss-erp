import { useMemo, useState } from 'react'
import {
  TrendingUp, TrendingDown, Receipt, ShoppingCart, ArrowDownLeft, ArrowUpRight,
  AlertTriangle, AlertCircle, PackageX, FileClock, CheckCircle2, ChevronRight,
  Users, Truck, Package, Boxes, ShoppingBag, IndianRupee,
} from 'lucide-react'
import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts'
import { useShell } from '../../contexts/ShellContext'
import type {
  SalesOrder, SalesFlowData, PurchaseFlowData, Product, ProductCategory,
  InventoryData, Customer, Vendor, CoaAccount, LedgerEntry, PosOrder,
} from '../../types'
import './DashboardPage.css'

interface Props {
  salesOrders:       SalesOrder[]
  posOrders:         PosOrder[]
  sfData:            SalesFlowData
  pfData:            PurchaseFlowData
  products:          Product[]
  productCategories: ProductCategory[]
  inventoryData:     InventoryData
  customers:         Customer[]
  vendors:           Vendor[]
  coaList:           CoaAccount[]
  ledgers:           LedgerEntry[]
}

const MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const C_SALES    = '#4f46e5'
const C_PURCHASE = '#f59e0b'
const C_GST      = '#10b981'

const num  = (v: unknown) => Number(v) || 0
const fmt  = (v: unknown) => num(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtN = (v: unknown) => num(v).toLocaleString('en-IN')
/** Compact rupee for headline numbers: ₹1.2L, ₹3.4Cr */
function fmtShort(v: number) {
  const a = Math.abs(v), sign = v < 0 ? '-' : ''
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)}Cr`
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)}L`
  return `${sign}₹${fmt(a)}`
}
const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// ─── Period filter ─────────────────────────────────────────────────────────────
type Period = 'month' | 'quarter' | 'fy' | 'all'
const PERIODS: { key: Period; label: string }[] = [
  { key: 'month',   label: 'This month' },
  { key: 'quarter', label: 'This quarter' },
  { key: 'fy',      label: 'This FY' },
  { key: 'all',     label: 'All time' },
]
type Range = { from: string; to: string } | null

/** Current and previous date ranges (inclusive ISO dates) for a period; null = unbounded */
function periodRanges(p: Period, now = new Date()): { cur: Range; prev: Range; prevLabel: string } {
  if (p === 'all') return { cur: null, prev: null, prevLabel: '' }
  const y = now.getFullYear(), m = now.getMonth()
  const span = (start: Date, months: number): Range =>
    ({ from: isoDate(start), to: isoDate(new Date(start.getFullYear(), start.getMonth() + months, 0)) })
  if (p === 'month') {
    return { cur: span(new Date(y, m, 1), 1), prev: span(new Date(y, m - 1, 1), 1), prevLabel: 'last month' }
  }
  if (p === 'quarter') {
    // Indian FY quarters: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar
    const qStartMonth = m - ((m + 9) % 3)
    return { cur: span(new Date(y, qStartMonth, 1), 3), prev: span(new Date(y, qStartMonth - 3, 1), 3), prevLabel: 'last quarter' }
  }
  const fyStartYear = m >= 3 ? y : y - 1
  return { cur: span(new Date(fyStartYear, 3, 1), 12), prev: span(new Date(fyStartYear - 1, 3, 1), 12), prevLabel: 'last FY' }
}
const inRange = (date: string, r: Range) => {
  if (!r) return true
  const d = date.slice(0, 10)
  return d >= r.from && d <= r.to
}

function pctChange(cur: number, prev: number): number | null {
  if (prev === 0) return cur === 0 ? 0 : null
  return ((cur - prev) / Math.abs(prev)) * 100
}

// ─── Small building blocks ─────────────────────────────────────────────────────
function Delta({ value, label, invert = false }: { value: number | null; label: string; invert?: boolean }) {
  if (value === null) return <span className="db-delta neutral">New vs {label}</span>
  const up = value >= 0
  const good = invert ? !up : up
  return (
    <span className={`db-delta ${value === 0 ? 'neutral' : good ? 'good' : 'bad'}`}>
      {up ? <TrendingUp size={12}/> : <TrendingDown size={12}/>}
      {Math.abs(value).toFixed(1)}% <span className="db-delta-label">vs {label}</span>
    </span>
  )
}

function Sparkline({ data, color, id }: { data: number[]; color: string; id: string }) {
  const series = data.map((v, i) => ({ i, v }))
  return (
    <div className="db-spark" aria-hidden>
      <ResponsiveContainer width="100%" height={36}>
        <AreaChart data={series} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%"   stopColor={color} stopOpacity={0.25}/>
              <stop offset="100%" stopColor={color} stopOpacity={0}/>
            </linearGradient>
          </defs>
          <Area type="monotone" dataKey="v" stroke={color} strokeWidth={1.6} fill={`url(#${id})`} dot={false} isAnimationActive={false}/>
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

interface StatCardProps {
  icon: React.ReactNode
  tone: 'indigo' | 'amber' | 'green' | 'violet' | 'rose'
  label: string
  value: string
  sub: React.ReactNode
  delta?: React.ReactNode
  spark?: React.ReactNode
}
/** Summary card — display only */
function StatCard({ icon, tone, label, value, sub, delta, spark }: StatCardProps) {
  return (
    <div className={`db-stat tone-${tone}`}>
      <div className="db-stat-head">
        <span className="db-stat-icon">{icon}</span>
        <span className="db-stat-label">{label}</span>
      </div>
      <div className="db-stat-value">{value}</div>
      <div className="db-stat-foot">
        <div className="db-stat-meta">
          {delta}
          <span className="db-stat-sub">{sub}</span>
        </div>
        {spark}
      </div>
    </div>
  )
}

function Card({ title, subtitle, action, children, className = '' }: {
  title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode; className?: string
}) {
  return (
    <section className={`db-card ${className}`}>
      <header className="db-card-head">
        <div>
          <h3 className="db-card-title">{title}</h3>
          {subtitle && <p className="db-card-sub">{subtitle}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

function GlanceItem({ tone, icon, label, onClick, children }: {
  tone: string; icon: React.ReactNode; label: string; onClick: () => void; children: React.ReactNode
}) {
  return (
    <li>
      <button type="button" className="db-glance-item" onClick={onClick}>
        <span className={`db-glance-icon ${tone}`}>{icon}</span>
        <span className="db-glance-label">{label}</span>
        <span className="db-glance-value">{children}</span>
      </button>
    </li>
  )
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return <span className="db-legend-item"><span className="db-legend-dot" style={{ background: color }}/>{label}</span>
}

const STATUS_TONE: Record<string, string> = {
  Paid: 'green', Overdue: 'red', Posted: 'indigo', Draft: 'gray', Cancelled: 'gray',
}
function StatusPill({ status }: { status: string }) {
  return <span className={`db-pill ${STATUS_TONE[status] ?? 'gray'}`}>{status}</span>
}

const rupeeTooltip = (v: unknown) => [`₹${typeof v === 'number' ? v.toLocaleString('en-IN') : v}`, undefined] as [string, undefined]

// ─── Page ──────────────────────────────────────────────────────────────────────
export default function DashboardPage({
  posOrders, sfData, pfData, products, productCategories,
  inventoryData, customers, vendors,
}: Props) {
  const {
    brandName, onModuleChange, onSalesTabChange, onPurchaseTabChange, onInventoryTabChange,
  } = useShell()
  const [period, setPeriod] = useState<Period>('month')
  const [recentTab, setRecentTab] = useState<'sales' | 'purchases'>('sales')

  const today = isoDate(new Date())
  const { cur, prev, prevLabel } = useMemo(() => periodRanges(period), [period])

  const go = {
    sales:     (tab: Parameters<typeof onSalesTabChange>[0])    => { onModuleChange('sales');     onSalesTabChange(tab) },
    purchases: (tab: Parameters<typeof onPurchaseTabChange>[0]) => { onModuleChange('purchases'); onPurchaseTabChange(tab) },
    inventory: (tab: Parameters<typeof onInventoryTabChange>[0]) => { onModuleChange('inventory'); onInventoryTabChange(tab) },
  }

  // ─── Base sets (non-cancelled) ──────────────────────────────────────────────
  const sInv    = useMemo(() => sfData.invoices.filter(i => i.status !== 'Cancelled'), [sfData.invoices])
  const pInv    = useMemo(() => pfData.invoices.filter(i => i.status !== 'Cancelled'), [pfData.invoices])
  const posPaid = useMemo(() => posOrders.filter(o => o.status === 'Paid'), [posOrders])

  const customerName = useMemo(() => new Map(customers.map(c => [c.id, c.name])), [customers])
  const vendorName   = useMemo(() => new Map(vendors.map(v => [v.id, v.name])), [vendors])

  // ─── Period totals ──────────────────────────────────────────────────────────
  const totals = (r: Range) => {
    const si = sInv.filter(i => inRange(i.date, r))
    const po = posPaid.filter(o => inRange(o.date, r))
    const pi = pInv.filter(i => inRange(i.date, r))
    return {
      revenue:     si.reduce((s, i) => s + num(i.grandTotal), 0) + po.reduce((s, o) => s + num(o.grandTotal), 0),
      spend:       pi.reduce((s, i) => s + num(i.grandTotal), 0),
      gstOut:      si.reduce((s, i) => s + num(i.totalTax), 0)   + po.reduce((s, o) => s + num(o.totalTax), 0),
      gstIn:       pi.reduce((s, i) => s + num(i.totalTax), 0),
      salesCount:  si.length + po.length,
      buyCount:    pi.length,
      posRevenue:  po.reduce((s, o) => s + num(o.grandTotal), 0),
    }
  }
  const now  = useMemo(() => totals(cur),  [cur,  sInv, pInv, posPaid]) // eslint-disable-line react-hooks/exhaustive-deps
  const then = useMemo(() => totals(prev), [prev, sInv, pInv, posPaid]) // eslint-disable-line react-hooks/exhaustive-deps
  const netGst = now.gstOut - now.gstIn

  // ─── Outstanding (point-in-time, not period-bound) ──────────────────────────
  const isOverdue = (i: { status: string; dueDate: string }) =>
    i.status === 'Overdue' || (i.status === 'Posted' && !!i.dueDate && i.dueDate < today)
  const receivable = useMemo(() => {
    const open = sInv.filter(i => i.status === 'Posted' || i.status === 'Overdue')
    const overdue = open.filter(isOverdue)
    return { total: open.reduce((s, i) => s + num(i.grandTotal), 0), count: open.length,
             overdue: overdue.reduce((s, i) => s + num(i.grandTotal), 0), overdueCount: overdue.length }
  }, [sInv, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const payable = useMemo(() => {
    const open = pInv.filter(i => i.status === 'Posted' || i.status === 'Overdue')
    const overdue = open.filter(isOverdue)
    return { total: open.reduce((s, i) => s + num(i.grandTotal), 0), count: open.length,
             overdue: overdue.reduce((s, i) => s + num(i.grandTotal), 0), overdueCount: overdue.length }
  }, [pInv, today]) // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Inventory ──────────────────────────────────────────────────────────────
  const activeProducts = useMemo(() => products.filter(p => p.status === 'Active' && !p.deletedAt), [products])
  // Services never hold stock — leave them out of stock alerts and stock value
  const stockedProducts = useMemo(() => activeProducts.filter(p => p.type !== 'Service'), [activeProducts])
  const outOfStock = useMemo(() => stockedProducts.filter(p => p.stockQty <= 0), [stockedProducts])
  const lowStock   = useMemo(() => stockedProducts.filter(p => p.stockQty > 0 && p.stockQty <= p.reorderLevel), [stockedProducts])
  const stockValue = useMemo(() => stockedProducts.reduce((s, p) => s + num(p.stockQty) * num(p.purchasePrice), 0), [stockedProducts])
  const stockAlerts = useMemo(() =>
    [...outOfStock, ...[...lowStock].sort((a, b) => a.stockQty / (a.reorderLevel || 1) - b.stockQty / (b.reorderLevel || 1))],
  [outOfStock, lowStock])

  // ─── Pending work ───────────────────────────────────────────────────────────
  const pendingProposals = sfData.proposals.filter(p => p.status === 'Draft' || p.status === 'Sent').length
  const pendingRequests  = pfData.requests.filter(r => r.status === 'Pending Approval').length
  const draftInvoices    = sInv.filter(i => i.status === 'Draft').length

  // ─── 12-month trend ─────────────────────────────────────────────────────────
  const monthly = useMemo(() => {
    const d0 = new Date()
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(d0.getFullYear(), d0.getMonth() - 11 + i, 1)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      const sales = sInv.filter(x => x.date.startsWith(key)).reduce((s, x) => s + num(x.grandTotal), 0)
                  + posPaid.filter(x => x.date.startsWith(key)).reduce((s, x) => s + num(x.grandTotal), 0)
      const purchase = pInv.filter(x => x.date.startsWith(key)).reduce((s, x) => s + num(x.grandTotal), 0)
      const gstOut = sInv.filter(x => x.date.startsWith(key)).reduce((s, x) => s + num(x.totalTax), 0)
                   + posPaid.filter(x => x.date.startsWith(key)).reduce((s, x) => s + num(x.totalTax), 0)
      const gstIn = pInv.filter(x => x.date.startsWith(key)).reduce((s, x) => s + num(x.totalTax), 0)
      return {
        month: `${MONTHS_SHORT[d.getMonth()]}${d.getMonth() === 0 ? ` '${String(d.getFullYear()).slice(2)}` : ''}`,
        sales: Math.round(sales), purchase: Math.round(purchase),
        gstOut: Math.round(gstOut), gstIn: Math.round(gstIn),
      }
    })
  }, [sInv, pInv, posPaid])

  // ─── Sales pipeline ─────────────────────────────────────────────────────────
  const pipeline = useMemo(() => {
    const live = <T extends { status: string }>(xs: T[]) => xs.filter(x => x.status !== 'Cancelled').length
    return [
      { stage: 'Proposals',  count: live(sfData.proposals),        tab: 'proposal'     as const },
      { stage: 'Proforma',   count: live(sfData.proformaInvoices), tab: 'proforma'     as const },
      { stage: 'Packing',    count: live(sfData.packingLists),     tab: 'packing-list' as const },
      { stage: 'Delivery',   count: live(sfData.deliveryVouchers), tab: 'delivery'     as const },
      { stage: 'Invoiced',   count: sInv.length,                   tab: 'invoice'      as const },
      { stage: 'Paid',       count: sInv.filter(i => i.status === 'Paid').length, tab: 'invoice' as const },
    ]
  }, [sfData, sInv])
  const pipelineMax = Math.max(1, ...pipeline.map(p => p.count))

  // ─── Recent activity ────────────────────────────────────────────────────────
  const recentSales = useMemo(() =>
    [...sfData.invoices].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 6), [sfData.invoices])
  const recentPurchases = useMemo(() =>
    [...pfData.invoices].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 6), [pfData.invoices])

  // ─── Attention list ─────────────────────────────────────────────────────────
  type Alert = { key: string; tone: 'red' | 'amber' | 'indigo'; icon: React.ReactNode; title: string; detail: string; action: () => void }
  const alerts: Alert[] = []
  if (receivable.overdueCount > 0) alerts.push({
    key: 'ar', tone: 'red', icon: <AlertCircle size={16}/>,
    title: `${receivable.overdueCount} overdue sales invoice${receivable.overdueCount > 1 ? 's' : ''}`,
    detail: `₹${fmt(receivable.overdue)} to collect`, action: () => go.sales('invoice'),
  })
  if (payable.overdueCount > 0) alerts.push({
    key: 'ap', tone: 'red', icon: <AlertCircle size={16}/>,
    title: `${payable.overdueCount} overdue bill${payable.overdueCount > 1 ? 's' : ''}`,
    detail: `₹${fmt(payable.overdue)} to pay vendors`, action: () => go.purchases('invoice'),
  })
  if (outOfStock.length > 0) alerts.push({
    key: 'oos', tone: 'red', icon: <PackageX size={16}/>,
    title: `${outOfStock.length} product${outOfStock.length > 1 ? 's' : ''} out of stock`,
    detail: outOfStock.slice(0, 2).map(p => p.name).join(', ') + (outOfStock.length > 2 ? ` +${outOfStock.length - 2} more` : ''),
    action: () => go.inventory('stocks'),
  })
  if (lowStock.length > 0) alerts.push({
    key: 'low', tone: 'amber', icon: <AlertTriangle size={16}/>,
    title: `${lowStock.length} product${lowStock.length > 1 ? 's' : ''} below reorder level`,
    detail: 'Raise a purchase request', action: () => go.inventory('stocks'),
  })
  if (pendingRequests > 0) alerts.push({
    key: 'pr', tone: 'amber', icon: <FileClock size={16}/>,
    title: `${pendingRequests} purchase request${pendingRequests > 1 ? 's' : ''} awaiting approval`,
    detail: 'Review and approve', action: () => go.purchases('request'),
  })
  if (pendingProposals > 0) alerts.push({
    key: 'prop', tone: 'indigo', icon: <FileClock size={16}/>,
    title: `${pendingProposals} open proposal${pendingProposals > 1 ? 's' : ''}`,
    detail: 'Draft or sent, not yet accepted', action: () => go.sales('proposal'),
  })
  if (draftInvoices > 0) alerts.push({
    key: 'draft', tone: 'indigo', icon: <Receipt size={16}/>,
    title: `${draftInvoices} draft invoice${draftInvoices > 1 ? 's' : ''}`,
    detail: 'Post them to count as revenue', action: () => go.sales('invoice'),
  })

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const periodLabel = PERIODS.find(p => p.key === period)!.label.toLowerCase()

  return (
    <div className="db">
      {/* ═══ Header ═══ */}
      <div className="db-header">
        <div>
          <h1 className="db-title">{greeting}</h1>
          <p className="db-subtitle">
            Here's how {brandName || 'your business'} is doing · {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        </div>
        <div className="db-segment" role="tablist" aria-label="Period">
          {PERIODS.map(p => (
            <button key={p.key} role="tab" aria-selected={period === p.key}
              className={period === p.key ? 'active' : ''} onClick={() => setPeriod(p.key)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* ═══ Headline numbers ═══ */}
      <div className="db-stats">
        <StatCard
          tone="indigo" icon={<ArrowDownLeft size={16}/>} label="Revenue"
          value={fmtShort(now.revenue)}
          delta={prev && <Delta value={pctChange(now.revenue, then.revenue)} label={prevLabel}/>}
          sub={`${fmtN(now.salesCount)} sales · ${fmtShort(now.posRevenue)} POS`}
          spark={<Sparkline id="sp-rev" color="#ffffff" data={monthly.map(m => m.sales)}/>}
        />
        <StatCard
          tone="amber" icon={<ArrowUpRight size={16}/>} label="Purchases"
          value={fmtShort(now.spend)}
          delta={prev && <Delta value={pctChange(now.spend, then.spend)} label={prevLabel} invert/>}
          sub={`${fmtN(now.buyCount)} purchase invoices`}
          spark={<Sparkline id="sp-pur" color="#ffffff" data={monthly.map(m => m.purchase)}/>}
        />
        <StatCard
          tone="green" icon={<Receipt size={16}/>} label="To collect"
          value={fmtShort(receivable.total)}
          sub={receivable.overdueCount
            ? <span className="db-text-bad">{fmtShort(receivable.overdue)} overdue · {receivable.overdueCount} inv.</span>
            : `${receivable.count} open invoices · none overdue`}
        />
        <StatCard
          tone="violet" icon={<ShoppingCart size={16}/>} label="To pay"
          value={fmtShort(payable.total)}
          sub={payable.overdueCount
            ? <span className="db-text-bad">{fmtShort(payable.overdue)} overdue · {payable.overdueCount} bills</span>
            : `${payable.count} open bills · none overdue`}
        />
      </div>

      {/* ═══ Trend + attention ═══ */}
      <div className="db-grid db-grid-2-1">
        <Card
          title="Sales vs purchases"
          subtitle="Last 12 months, incl. POS"
          action={<div className="db-legend"><LegendDot color={C_SALES} label="Sales"/><LegendDot color={C_PURCHASE} label="Purchases"/></div>}
        >
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={monthly} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="db-gS" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={C_SALES} stopOpacity={0.22}/>
                  <stop offset="100%" stopColor={C_SALES} stopOpacity={0}/>
                </linearGradient>
                <linearGradient id="db-gP" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={C_PURCHASE} stopOpacity={0.16}/>
                  <stop offset="100%" stopColor={C_PURCHASE} stopOpacity={0}/>
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="#eef0f3"/>
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false}/>
              <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} width={56}
                tickFormatter={(v: number) => fmtShort(v).replace('.00', '')}/>
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' }} formatter={rupeeTooltip}/>
              <Area type="monotone" name="Sales"     dataKey="sales"    stroke={C_SALES}    fill="url(#db-gS)" strokeWidth={2} dot={false}/>
              <Area type="monotone" name="Purchases" dataKey="purchase" stroke={C_PURCHASE} fill="url(#db-gP)" strokeWidth={2} dot={false}/>
            </AreaChart>
          </ResponsiveContainer>
        </Card>

        <Card title="Needs attention" subtitle={alerts.length ? `${alerts.length} item${alerts.length > 1 ? 's' : ''}` : undefined}>
          {alerts.length === 0 ? (
            <div className="db-empty good">
              <CheckCircle2 size={28}/>
              <strong>All caught up</strong>
              <span>No overdue invoices, stock issues or pending approvals.</span>
            </div>
          ) : (
            <ul className="db-alerts">
              {alerts.map(a => (
                <li key={a.key}>
                  <button type="button" className={`db-alert tone-${a.tone}`} onClick={a.action}>
                    <span className="db-alert-icon">{a.icon}</span>
                    <span className="db-alert-text">
                      <span className="db-alert-title">{a.title}</span>
                      <span className="db-alert-detail">{a.detail}</span>
                    </span>
                    <ChevronRight size={15} className="db-alert-chevron"/>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* ═══ GST · pipeline · stock ═══ */}
      <div className="db-grid db-grid-3">
        <Card title="GST" subtitle={`Output vs input credit, ${periodLabel}`}
          action={<button className="db-link" onClick={() => onModuleChange('gst')}>Details <ChevronRight size={13}/></button>}>
          <div className="db-gst-net">
            <span className="db-gst-net-label">{netGst >= 0 ? 'Net payable' : 'Net credit'}</span>
            <span className={`db-gst-net-value ${netGst >= 0 ? '' : 'good'}`}>₹{fmt(Math.abs(netGst))}</span>
          </div>
          <div className="db-gst-split">
            <div><LegendDot color={C_GST} label="Collected"/><strong>₹{fmt(now.gstOut)}</strong></div>
            <div><LegendDot color={C_PURCHASE} label="Input credit"/><strong>₹{fmt(now.gstIn)}</strong></div>
          </div>
          <ResponsiveContainer width="100%" height={110}>
            <BarChart data={monthly.slice(-6)} margin={{ top: 4, right: 0, left: 0, bottom: 0 }} barGap={2}>
              <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#9ca3af' }} axisLine={false} tickLine={false}/>
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} formatter={rupeeTooltip} cursor={{ fill: '#f3f4f6' }}/>
              <Bar name="Collected"    dataKey="gstOut" fill={C_GST}      radius={[3, 3, 0, 0]}/>
              <Bar name="Input credit" dataKey="gstIn"  fill={C_PURCHASE} radius={[3, 3, 0, 0]}/>
            </BarChart>
          </ResponsiveContainer>
        </Card>

        <Card title="Sales pipeline" subtitle="Documents at each stage">
          <ul className="db-funnel">
            {pipeline.map(p => (
              <li key={p.stage}>
                <button type="button" onClick={() => go.sales(p.tab)}>
                  <span className="db-funnel-label">{p.stage}</span>
                  <span className="db-funnel-track">
                    <span className="db-funnel-bar" style={{ width: `${Math.max(p.count ? 4 : 0, (p.count / pipelineMax) * 100)}%` }}/>
                  </span>
                  <span className="db-funnel-count">{fmtN(p.count)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Stock" subtitle={`${fmtN(stockedProducts.length)} stocked products`}
          action={<button className="db-link" onClick={() => go.inventory('stocks')}>View <ChevronRight size={13}/></button>}>
          <div className="db-stock-kpis">
            <div><span>Inventory value</span><strong>{fmtShort(stockValue)}</strong></div>
            <div><span>Out of stock</span><strong className={outOfStock.length ? 'db-text-bad' : ''}>{outOfStock.length}</strong></div>
            <div><span>Low stock</span><strong className={lowStock.length ? 'db-text-warn' : ''}>{lowStock.length}</strong></div>
          </div>
          {stockAlerts.length === 0 ? (
            <div className="db-empty good compact"><CheckCircle2 size={18}/><span>Everything is above reorder level</span></div>
          ) : (
            <ul className="db-stock-list">
              {stockAlerts.slice(0, 5).map(p => {
                const pct = p.reorderLevel > 0 ? Math.min(100, (Math.max(0, p.stockQty) / p.reorderLevel) * 100) : 0
                return (
                  <li key={p.id}>
                    <div className="db-stock-row">
                      <span className="db-stock-name" title={p.name}>{p.name}</span>
                      <span className={`db-stock-qty ${p.stockQty <= 0 ? 'db-text-bad' : 'db-text-warn'}`}>
                        {p.stockQty <= 0 ? 'Out' : `${fmtN(p.stockQty)} / ${fmtN(p.reorderLevel)}`}
                      </span>
                    </div>
                    <span className="db-meter"><span className={p.stockQty <= 0 ? 'bad' : 'warn'} style={{ width: `${pct}%` }}/></span>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>

      {/* ═══ Recent activity + snapshot ═══ */}
      <div className="db-grid db-grid-2-1">
        <Card
          title="Recent invoices"
          action={
            <div className="db-segment small" role="tablist">
              <button role="tab" aria-selected={recentTab === 'sales'} className={recentTab === 'sales' ? 'active' : ''} onClick={() => setRecentTab('sales')}>Sales</button>
              <button role="tab" aria-selected={recentTab === 'purchases'} className={recentTab === 'purchases' ? 'active' : ''} onClick={() => setRecentTab('purchases')}>Purchases</button>
            </div>
          }
        >
          <div className="db-table-wrap">
            <table className="db-table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>{recentTab === 'sales' ? 'Customer' : 'Vendor'}</th>
                  <th>Date</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(recentTab === 'sales' ? recentSales : recentPurchases).length === 0 ? (
                  <tr><td colSpan={5} className="db-table-empty">No invoices yet</td></tr>
                ) : recentTab === 'sales' ? recentSales.map(inv => (
                  <tr key={inv.id} onClick={() => go.sales('invoice')}>
                    <td className="mono">{inv.sinvNo}</td>
                    <td className="truncate">{customerName.get(inv.customerId) ?? '—'}</td>
                    <td>{inv.date}</td>
                    <td className="num">₹{fmt(inv.grandTotal)}</td>
                    <td><StatusPill status={isOverdue(inv) ? 'Overdue' : inv.status}/></td>
                  </tr>
                )) : recentPurchases.map(inv => (
                  <tr key={inv.id} onClick={() => go.purchases('invoice')}>
                    <td className="mono">{inv.pinvNo}</td>
                    <td className="truncate">{vendorName.get(inv.vendorId) ?? '—'}</td>
                    <td>{inv.date}</td>
                    <td className="num">₹{fmt(inv.grandTotal)}</td>
                    <td><StatusPill status={isOverdue(inv) ? 'Overdue' : inv.status}/></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="At a glance">
          <ul className="db-glance">
            <GlanceItem tone="indigo" icon={<Users size={15}/>} label="Customers" onClick={() => onModuleChange('customers')}>
              {fmtN(customers.filter(c => c.status === 'Active').length)}<small> active</small>
            </GlanceItem>
            <GlanceItem tone="amber" icon={<Truck size={15}/>} label="Vendors" onClick={() => onModuleChange('vendors')}>
              {fmtN(vendors.filter(v => v.status === 'Active').length)}<small> active</small>
            </GlanceItem>
            <GlanceItem tone="violet" icon={<Package size={15}/>} label="Products" onClick={() => onModuleChange('products')}>
              {fmtN(activeProducts.length)}<small> in {productCategories.length} categories</small>
            </GlanceItem>
            <GlanceItem tone="sky" icon={<Boxes size={15}/>} label="Stock movements" onClick={() => go.inventory('movements')}>
              {fmtN(inventoryData.movements.length)}
            </GlanceItem>
            <GlanceItem tone="green" icon={<ShoppingBag size={15}/>} label="POS orders" onClick={() => onModuleChange('pos')}>
              {fmtN(posPaid.length)}<small> paid</small>
            </GlanceItem>
            <GlanceItem tone="rose" icon={<IndianRupee size={15}/>} label="Credit / debit notes" onClick={() => go.sales('credit-note')}>
              {sfData.creditNotes.filter(c => c.status !== 'Cancelled').length}
                <small> / {pfData.debitNotes.filter(d => d.status !== 'Cancelled').length}</small>
            </GlanceItem>
          </ul>
        </Card>
      </div>
    </div>
  )
}
