/**
 * Business Reports — Sales, Purchases, Inventory, Finance, Customers, Vendors, GST.
 * All figures come from /api/reports/:report (computed on the server from posted documents and
 * the ledger). A shared filter bar sets the period, branch and "compare with previous period";
 * every KPI shows its change, every trend overlays the previous period, and every table can be
 * exported to CSV.
 */
import {
  ResponsiveContainer, ComposedChart, Area, Line, Bar, BarChart, XAxis, YAxis, Tooltip, CartesianGrid, PieChart, Pie, Cell,
} from 'recharts'
import {
  TrendingUp, TrendingDown, Minus, Download, Printer, CalendarRange, GitBranch, RefreshCw,
  IndianRupee, FileText, Wallet, Clock, Truck, PackageCheck, Boxes, AlertTriangle, Repeat, Landmark, PiggyBank,
  Users, UserPlus, Percent, Receipt, Scale, type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { AppUser } from '../../types'
import { useShell } from '../../contexts/ShellContext'
import { api } from '../../services/api'
import { csvCell } from '../../services/csv'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { multiBranch } from '../../services/branchScope'
import { usePageAccess, REPORT_TAB_PAGE } from '../../services/rolePermissions'
import DataExplorer from './DataExplorer'

interface Props { activeUser: AppUser; gstEnabled?: boolean }
type ReportTab = 'sales' | 'purchases' | 'inventory' | 'finance' | 'customers' | 'vendors' | 'gst' | 'explorer'
const TABS: { key: ReportTab; label: string }[] = [
  { key: 'sales', label: 'Sales' }, { key: 'purchases', label: 'Purchases' }, { key: 'inventory', label: 'Inventory' },
  { key: 'finance', label: 'Finance' }, { key: 'customers', label: 'Customers' }, { key: 'vendors', label: 'Vendors' }, { key: 'gst', label: 'GST Report' },
  { key: 'explorer', label: 'Data explorer' },
]

/* ─── Formatting ─────────────────────────────────────────────────────────── */
type Fmt = 'money' | 'num' | 'pct' | 'days' | 'ratio' | 'x'
const inr = (n: number, dp = 0) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp })
/** ₹ with lakh / crore short forms for cards and axes */
function short(n: number) {
  const a = Math.abs(n), s = n < 0 ? '−' : ''
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)}Cr`
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)}L`
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(1)}K`
  return `${s}₹${inr(a)}`
}
/** Axis ticks share one unit (from the largest value), so a ₹95,000 tick reads 0.95L next to 1.90L */
function axisFormatter(rows: Row[], keys: string[]) {
  const max = Math.max(0, ...rows.flatMap(r => keys.map(k => Math.abs(Number(r[k]) || 0))))
  const [div, unit] = max >= 1e7 ? [1e7, 'Cr'] : max >= 1e5 ? [1e5, 'L'] : max >= 1e3 ? [1e3, 'K'] : [1, '']
  return (v: number) => (div === 1 ? inr(v) : `${+(v / div).toFixed(2)}${unit}`)
}
function fmt(v: number, f: Fmt) {
  switch (f) {
    case 'money': return short(v)
    case 'pct': return `${(v * 100).toFixed(1)}%`
    case 'days': return `${inr(v)} days`
    case 'ratio': return v.toFixed(2)
    case 'x': return `${v.toFixed(2)}×`
    default: return inr(v)
  }
}
const COLORS = ['#2563eb', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#ef4444', '#84cc16', '#f97316', '#64748b']
const pretty = (d: string) => d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''

/* ─── Period presets ─────────────────────────────────────────────────────── */
type Preset = 'this-month' | 'last-month' | 'this-quarter' | 'last-quarter' | 'this-fy' | 'last-fy' | 'last-30' | 'last-90' | 'last-12m' | 'custom'
const PRESETS: { key: Preset; label: string }[] = [
  { key: 'this-month', label: 'This month' }, { key: 'last-month', label: 'Last month' }, { key: 'last-30', label: 'Last 30 days' },
  { key: 'last-90', label: 'Last 90 days' }, { key: 'this-quarter', label: 'This quarter' }, { key: 'last-quarter', label: 'Last quarter' },
  { key: 'this-fy', label: 'This financial year' }, { key: 'last-fy', label: 'Last financial year' }, { key: 'last-12m', label: 'Last 12 months' },
  { key: 'custom', label: 'Custom range' },
]
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
function presetRange(p: Preset): { from: string; to: string } {
  const today = new Date(`${localToday()}T00:00:00`)
  const y = today.getFullYear(), m = today.getMonth()
  const fyStart = m >= 3 ? y : y - 1        // Indian financial year: April – March
  const qStart = Math.floor(((m + 9) % 12) / 3) * 3 // quarter index within the FY
  const qFrom = new Date(fyStart, 3 + qStart, 1)
  switch (p) {
    case 'last-month': return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) }
    case 'last-30': return { from: ymd(new Date(y, m, today.getDate() - 29)), to: ymd(today) }
    case 'last-90': return { from: ymd(new Date(y, m, today.getDate() - 89)), to: ymd(today) }
    case 'this-quarter': return { from: ymd(qFrom), to: ymd(today) }
    case 'last-quarter': return { from: ymd(new Date(qFrom.getFullYear(), qFrom.getMonth() - 3, 1)), to: ymd(new Date(qFrom.getFullYear(), qFrom.getMonth(), 0)) }
    case 'this-fy': return { from: ymd(new Date(fyStart, 3, 1)), to: ymd(today) }
    case 'last-fy': return { from: ymd(new Date(fyStart - 1, 3, 1)), to: ymd(new Date(fyStart, 2, 31)) }
    case 'last-12m': return { from: ymd(new Date(y, m - 11, 1)), to: ymd(today) }
    default: return { from: ymd(new Date(y, m, 1)), to: ymd(today) }
  }
}

/* ─── Data ───────────────────────────────────────────────────────────────── */
type Pair = [number, number]
type Row = Record<string, string | number | null>
type ReportData = { period: { from: string; to: string; prevFrom: string; prevTo: string; days: number; grain: 'day' | 'month' }; kpis: Record<string, Pair>; series: Row[] } & Record<string, unknown>
type Filters = { preset: Preset; from: string; to: string; branch: string; compare: boolean }

function useReport(tab: ReportTab, f: Filters, reload: number) {
  const [data, setData] = useState<ReportData | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (tab === 'explorer') return   // the explorer loads its own lists
    let live = true
    setLoading(true); setError('')
    const qs = new URLSearchParams({ from: f.from, to: f.to, branch: f.branch })
    api.get<ReportData>(`/reports/${tab}?${qs}`)
      .then(d => { if (live) setData(d) })
      .catch(e => { if (live) { setError(e instanceof Error ? e.message : 'Could not load the report'); setData(null) } })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [tab, f.from, f.to, f.branch, reload])
  return { data, error, loading }
}

/* ─── Page ───────────────────────────────────────────────────────────────── */
export default function ReportsPage({ gstEnabled = true }: Props) {
  const { reportTab: tab, onReportTabChange } = useShell()
  // Roles & Permissions: one page per report tab; export / print are events of that page
  const canPage = usePageAccess()
  const tabs = TABS.filter(t => canPage(REPORT_TAB_PAGE[t.key]))
  const page = REPORT_TAB_PAGE[tab]
  useEffect(() => { if (tabs.length && !tabs.some(t => t.key === tab)) onReportTabChange(tabs[0].key) }, [tab, tabs, onReportTabChange])
  const [filters, setFilters] = useState<Filters>(() => ({ preset: 'this-fy', ...presetRange('this-fy'), branch: '', compare: true }))
  const [branches, setBranches] = useState<{ code: string; name: string }[]>([])
  const [reload, setReload] = useState(0)
  useEffect(() => { api.get<{ code: string; name: string }[]>('/branches').then(setBranches).catch(() => {}) }, [])
  const { data, error, loading } = useReport(tab, filters, reload)

  const setPreset = (preset: Preset) => setFilters(f => preset === 'custom' ? { ...f, preset } : { ...f, preset, ...presetRange(preset) })
  const exportCsv = () => { if (data) downloadCsv(tab, data) }
  const print = () => { document.body.classList.add('rpt-printing'); window.print(); document.body.classList.remove('rpt-printing') }

  const tabBar = (
    <div className="rpt-tabs">
      {tabs.map(t => (
        <button key={t.key} className={`rpt-tab${tab === t.key ? ' active' : ''}`} onClick={() => onReportTabChange(t.key)}>{t.label}</button>
      ))}
    </div>
  )
  // Data explorer: products / customers as a sheet with a filter on every column (no period filter)
  if (tab === 'explorer') return <div className="reports-page rpt2">{tabBar}<DataExplorer canExport={canPage(page, 'export')}/></div>

  return (
    <div className="reports-page rpt2">
      {tabBar}

      {/* Filters */}
      <div className="rpt-toolbar">
        <label className="rpt-filter"><CalendarRange size={14}/>
          <select value={filters.preset} onChange={e => setPreset(e.target.value as Preset)} aria-label="Period">
            {PRESETS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </label>
        <label className="rpt-filter rpt-filter--date">From
          <input max={fromMax(filters.to)} type="date" value={filters.from} onChange={e => setFilters(f => ({ ...f, preset: 'custom', from: clampFrom(e.target.value, filters.to) || f.from }))}/>
        </label>
        <label className="rpt-filter rpt-filter--date">To
          <input min={filters.from || undefined} max={localToday()} type="date" value={filters.to} onChange={e => setFilters(f => ({ ...f, preset: 'custom', to: clampTo(e.target.value, filters.from) || f.to }))}/>
        </label>
        {tab !== 'inventory' && multiBranch() && (
          <label className="rpt-filter"><GitBranch size={14}/>
            <select value={filters.branch} onChange={e => setFilters(f => ({ ...f, branch: e.target.value }))} aria-label="Branch">
              <option value="">All branches</option>
              {branches.map(b => <option key={b.code} value={b.code}>{b.name} ({b.code})</option>)}
            </select>
          </label>
        )}
        <label className="rpt-compare" title="Show the change against the previous period of the same length">
          <input type="checkbox" checked={filters.compare} onChange={e => setFilters(f => ({ ...f, compare: e.target.checked }))}/> Compare
        </label>
        <div className="rpt-toolbar-actions">
          <button className="rpt-icon-btn" onClick={() => setReload(n => n + 1)} title="Refresh"><RefreshCw size={14}/></button>
          {canPage(page, 'export') && <button className="rpt-export-btn" onClick={exportCsv} disabled={!data}><Download size={13}/> Export CSV</button>}
          {canPage(page, 'print') && <button className="rpt-export-btn" onClick={print} disabled={!data}><Printer size={13}/> Print</button>}
        </div>
      </div>
      {data && (
        <div className="rpt-period">
          <b>{pretty(data.period.from)} – {pretty(data.period.to)}</b> · {data.period.days} days
          {filters.compare && <span> · compared with {pretty(data.period.prevFrom)} – {pretty(data.period.prevTo)}</span>}
          {filters.branch && <span> · branch {filters.branch}</span>}
        </div>
      )}

      {error ? <div className="rpt-error">{error}</div>
        : !data ? <div className="rpt-loading">Loading report…</div>
        : (
          <div className={`rpt-content${loading ? ' is-loading' : ''}`}>
            {tab === 'sales' && <SalesView d={data} cmp={filters.compare}/>}
            {tab === 'purchases' && <PurchasesView d={data} cmp={filters.compare}/>}
            {tab === 'inventory' && <InventoryView d={data} cmp={filters.compare}/>}
            {tab === 'finance' && <FinanceView d={data} cmp={filters.compare}/>}
            {tab === 'customers' && <PartiesView d={data} cmp={filters.compare} kind="customers"/>}
            {tab === 'vendors' && <PartiesView d={data} cmp={filters.compare} kind="vendors"/>}
            {tab === 'gst' && (gstEnabled ? <GstView d={data} cmp={filters.compare}/> : <div className="rpt-error">GST is switched off — turn it on in GST → GST Settings.</div>)}
          </div>
        )}
    </div>
  )
}

/* ─── Building blocks ────────────────────────────────────────────────────── */
/** Change vs the previous period: { text, tone } (null = comparison off / not meaningful) */
function change(cur: number, prev: number, f: Fmt, invert?: boolean): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (prev === 0) return cur === 0 ? { text: 'no change', tone: 'flat' } : { text: 'new', tone: invert ? 'down' : 'up' }
  if (cur === prev) return { text: 'no change', tone: 'flat' }
  const better = (cur > prev) !== !!invert
  const text = f === 'pct' ? `${cur > prev ? '+' : '−'}${Math.abs((cur - prev) * 100).toFixed(1)} pts` : `${cur > prev ? '+' : '−'}${Math.abs(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`
  return { text, tone: better ? 'up' : 'down' }
}

/** Tiny trend line for a headline card */
function Spark({ d, field, color }: { d: ReportData; field: string; color: string }) {
  const vals = d.series.map(r => Number(r[field]) || 0)
  if (vals.length < 2 || vals.every(v => v === 0)) return <div className="rpt-hero-spark is-empty"/>
  const max = Math.max(...vals), min = Math.min(0, ...vals), span = max - min || 1
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${30 - ((v - min) / span) * 26}`)
  return (
    <svg className="rpt-hero-spark" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden>
      <polygon points={`0,32 ${pts.join(' ')} 100,32`} fill={color} opacity={0.12}/>
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.6} vectorEffect="non-scaling-stroke"/>
    </svg>
  )
}

type HeroDef = { k: string; label: string; icon: LucideIcon; color: string; f?: Fmt; invert?: boolean; noCmp?: boolean; spark?: string; sub?: string }
/** The four headline numbers of a report */
function Hero({ d, cmp, items }: { d: ReportData; cmp: boolean; items: HeroDef[] }) {
  return (
    <div className="rpt-hero">
      {items.map(it => {
        const [cur, prev] = d.kpis[it.k] ?? [0, 0]
        const f = it.f ?? 'money'
        const c = cmp && !it.noCmp ? change(cur, prev, f, it.invert) : null
        const Icon = it.icon
        return (
          <div key={it.k} className="rpt-hero-card" style={{ '--hero': it.color } as React.CSSProperties} title={f === 'money' ? `₹${inr(cur, 2)}` : undefined}>
            <div className="rpt-hero-top">
              <span className="rpt-hero-icon"><Icon size={17}/></span>
              <span className="rpt-hero-label">{it.label}</span>
              {c && (
                <span className={`rpt-badge ${c.tone}`}>
                  {c.tone === 'flat' ? <Minus size={11}/> : c.tone === 'up' ? <TrendingUp size={11}/> : <TrendingDown size={11}/>}{c.text}
                </span>
              )}
            </div>
            <div className="rpt-hero-value">{fmt(cur, f)}</div>
            <div className="rpt-hero-sub">{it.sub ?? (c ? `Previous period ${fmt(prev, f)}` : ' ')}</div>
            {it.spark ? <Spark d={d} field={it.spark} color={it.color}/> : <div className="rpt-hero-spark is-empty"/>}
          </div>
        )
      })}
    </div>
  )
}

type StatDef = { k: string; label: string; f?: Fmt; invert?: boolean; noCmp?: boolean; warn?: boolean; hint?: string }
/** A titled list of secondary figures: label · value · change, aligned in columns */
function Stats({ d, cmp, title, items }: { d: ReportData; cmp: boolean; title: string; items: StatDef[] }) {
  return (
    <div className="rpt-stats-panel">
      <div className="rpt-stats-title">{title}</div>
      {items.map(it => {
        const [cur, prev] = d.kpis[it.k] ?? [0, 0]
        const f = it.f ?? 'money'
        const c = cmp && !it.noCmp ? change(cur, prev, f, it.invert) : null
        return (
          <div key={it.k} className="rpt-stat" title={it.hint}>
            <span className="rpt-stat-label">{it.label}</span>
            <span className={`rpt-stat-value${it.warn && cur > 0 ? ' warn' : ''}`}>{fmt(cur, f)}</span>
            <span className={`rpt-stat-delta ${c?.tone ?? ''}`}>{c ? c.text : ''}</span>
          </div>
        )
      })}
    </div>
  )
}

function Card({ title, sub, children, wide }: { title: string; sub?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`rpt-card${wide ? ' rpt-card--wide' : ''}`}>
      <div className="rpt-card-head"><span className="rpt-card-title">{title}</span>{sub && <span className="rpt-card-sub">{sub}</span>}</div>
      {children}
    </div>
  )
}

/** Current period as an area, previous period as a dashed line; optional count as bars */
function Trend({ d, cmp, field, label, color, f = 'money', bars }: { d: ReportData; cmp: boolean; field: string; label: string; color: string; f?: Fmt; bars?: { field: string; label: string } }) {
  const id = `g-${field}`
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={d.series} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor={color} stopOpacity={0.28}/><stop offset="95%" stopColor={color} stopOpacity={0}/></linearGradient></defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#eef2f6" vertical={false}/>
        <XAxis dataKey="label" tick={{ fontSize: 10.5 }} interval="preserveStartEnd" minTickGap={18}/>
        <YAxis yAxisId="v" tick={{ fontSize: 10.5 }} tickFormatter={f === 'money' ? axisFormatter(d.series, [field, `prev_${field}`]) : (v: number) => inr(v)} width={56}/>
        {bars && <YAxis yAxisId="c" orientation="right" tick={{ fontSize: 10.5 }} allowDecimals={false} width={32}/>}
        <Tooltip formatter={(v, name) => [String(name).includes(bars?.label ?? '¤') ? inr(Number(v)) : (f === 'money' ? `₹${inr(Number(v))}` : inr(Number(v))), name]} contentStyle={{ fontSize: 12, borderRadius: 8 }}/>
        {bars && <Bar yAxisId="c" dataKey={bars.field} name={bars.label} fill="#cbd5e1" radius={[3, 3, 0, 0]} maxBarSize={18}/>}
        <Area yAxisId="v" type="monotone" dataKey={field} name={label} stroke={color} strokeWidth={2.2} fill={`url(#${id})`}/>
        {cmp && <Line yAxisId="v" type="monotone" dataKey={`prev_${field}`} name={`${label} (previous)`} stroke="#94a3b8" strokeDasharray="5 4" strokeWidth={1.6} dot={false}/>}
      </ComposedChart>
    </ResponsiveContainer>
  )
}

function MultiTrend({ d, cmp, lines }: { d: ReportData; cmp: boolean; lines: { field: string; label: string; color: string; area?: boolean }[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={d.series} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#eef2f6" vertical={false}/>
        <XAxis dataKey="label" tick={{ fontSize: 10.5 }} interval="preserveStartEnd" minTickGap={18}/>
        <YAxis tick={{ fontSize: 10.5 }} tickFormatter={axisFormatter(d.series, lines.flatMap(l => [l.field, `prev_${l.field}`]))} width={56}/>
        <Tooltip formatter={(v, n) => [`₹${inr(Number(v))}`, n]} contentStyle={{ fontSize: 12, borderRadius: 8 }}/>
        {lines.map(l => l.area
          ? <Area key={l.field} type="monotone" dataKey={l.field} name={l.label} stroke={l.color} fill={l.color} fillOpacity={0.12} strokeWidth={2}/>
          : <Bar key={l.field} dataKey={l.field} name={l.label} fill={l.color} radius={[3, 3, 0, 0]} maxBarSize={16}/>)}
        {cmp && lines.filter(l => l.area).map(l => <Line key={`p${l.field}`} type="monotone" dataKey={`prev_${l.field}`} name={`${l.label} (previous)`} stroke={l.color} strokeOpacity={0.45} strokeDasharray="5 4" dot={false}/>)}
      </ComposedChart>
    </ResponsiveContainer>
  )
}

type Col = { key: string; label: string; f?: Fmt | 'text' | 'date'; right?: boolean }
function Table({ rows, cols, shareKey, empty = 'Nothing in this period.' }: { rows: Row[]; cols: Col[]; shareKey?: string; empty?: string }) {
  if (!rows?.length) return <div className="rpt-empty">{empty}</div>
  const cell = (r: Row, c: Col) => {
    const v = r[c.key]
    if (c.f === 'text' || c.f === undefined) return v ?? '—'
    if (c.f === 'date') return v ? pretty(String(v).slice(0, 10)) : '—'
    if (c.f === 'money') return `₹${inr(Number(v) || 0)}`
    return fmt(Number(v) || 0, c.f)
  }
  return (
    <div className="rpt-table-wrap">
      <table className="rpt-table">
        <thead><tr><th>#</th>{cols.map(c => <th key={c.key} className={c.right || (c.f && c.f !== 'text' && c.f !== 'date') ? 'r' : ''}>{c.label}</th>)}{shareKey && <th className="rpt-share-h">Share</th>}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="rpt-rank">{i + 1}</td>
              {cols.map(c => <td key={c.key} className={c.right || (c.f && c.f !== 'text' && c.f !== 'date') ? 'r' : ''}>{cell(r, c)}</td>)}
              {shareKey && (
                <td className="rpt-share">
                  <span className="rpt-share-bar"><i style={{ width: `${Math.max(2, Number(r.share) * 100)}%` }}/></span>
                  <span>{(Number(r.share) * 100).toFixed(1)}%</span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Donut({ rows, nameKey, valueKey, f = 'money' }: { rows: Row[]; nameKey: string; valueKey: string; f?: Fmt }) {
  const data = (rows ?? []).filter(r => Number(r[valueKey]) > 0)
  if (!data.length) return <div className="rpt-empty">Nothing in this period.</div>
  const total = data.reduce((s, r) => s + Number(r[valueKey]), 0)
  return (
    <div className="rpt-donut">
      <ResponsiveContainer width="100%" height={190}>
        <PieChart>
          <Pie data={data} dataKey={valueKey} nameKey={nameKey} innerRadius={52} outerRadius={82} paddingAngle={2} stroke="none">
            {data.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]}/>)}
          </Pie>
          <Tooltip formatter={(v, n) => [f === 'money' ? `₹${inr(Number(v))}` : inr(Number(v)), n]} contentStyle={{ fontSize: 12, borderRadius: 8 }}/>
        </PieChart>
      </ResponsiveContainer>
      <ul className="rpt-legend">
        {data.map((r, i) => (
          <li key={i}><i style={{ background: COLORS[i % COLORS.length] }}/><span>{String(r[nameKey])}</span>
            <b>{fmt(Number(r[valueKey]), f)}</b><em>{((Number(r[valueKey]) / total) * 100).toFixed(1)}%</em></li>
        ))}
      </ul>
    </div>
  )
}

function Bars({ rows, x, y, color = '#2563eb', f = 'money', height = 200 }: { rows: Row[]; x: string; y: string; color?: string; f?: Fmt; height?: number }) {
  if (!rows?.length) return <div className="rpt-empty">Nothing in this period.</div>
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={rows} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#eef2f6" vertical={false}/>
        <XAxis dataKey={x} tick={{ fontSize: 10.5 }} interval={0}/>
        <YAxis tick={{ fontSize: 10.5 }} tickFormatter={f === 'money' ? axisFormatter(rows, [y]) : (v: number) => inr(v)} width={52}/>
        <Tooltip formatter={v => (f === 'money' ? `₹${inr(Number(v))}` : inr(Number(v)))} contentStyle={{ fontSize: 12, borderRadius: 8 }}/>
        <Bar dataKey={y} fill={color} radius={[4, 4, 0, 0]} maxBarSize={42}/>
      </BarChart>
    </ResponsiveContainer>
  )
}

/** Receivable / payable ageing: stacked colour strip + table */
function Aging({ rows }: { rows: Row[] }) {
  const total = rows.reduce((s, r) => s + Number(r.amount), 0)
  const tones = ['#10b981', '#f59e0b', '#f97316', '#ef4444', '#991b1b']
  if (!total) return <div className="rpt-empty">Nothing outstanding.</div>
  return (
    <div className="rpt-aging">
      <div className="rpt-aging-strip">{rows.map((r, i) => Number(r.amount) > 0 && <i key={i} style={{ flex: Number(r.amount), background: tones[i] }} title={`${r.bucket}: ₹${inr(Number(r.amount))}`}/>)}</div>
      {rows.map((r, i) => (
        <div key={i} className="rpt-aging-row">
          <i style={{ background: tones[i] }}/><span>{String(r.bucket)}</span><em>{inr(Number(r.count))} docs</em>
          <b>₹{inr(Number(r.amount))}</b><small>{total ? ((Number(r.amount) / total) * 100).toFixed(1) : 0}%</small>
        </div>
      ))}
    </div>
  )
}

const arr = (d: ReportData, k: string) => (d[k] as Row[]) ?? []

/* ─── Sales ──────────────────────────────────────────────────────────────── */
function SalesView({ d, cmp }: { d: ReportData; cmp: boolean }) {
  return (
    <>
      <Hero d={d} cmp={cmp} items={[
        { k: 'net', label: 'Net sales', icon: IndianRupee, color: '#2563eb', spark: 'revenue' },
        { k: 'invoices', label: 'Invoices', icon: FileText, color: '#8b5cf6', f: 'num', spark: 'invoices' },
        { k: 'collected', label: 'Collected', icon: Wallet, color: '#10b981' },
        { k: 'receivable', label: 'Receivable', icon: Clock, color: '#f59e0b', noCmp: true, sub: `${short(d.kpis.overdue?.[0] ?? 0)} overdue` },
      ]}/>
      <div className="rpt-stats">
        <Stats d={d} cmp={cmp} title="Performance" items={[
          { k: 'gross', label: 'Gross sales' }, { k: 'avgInvoice', label: 'Average invoice' }, { k: 'dailyAvg', label: 'Average per day' },
          { k: 'units', label: 'Units sold', f: 'num' }, { k: 'customers', label: 'Customers billed', f: 'num' }, { k: 'posShare', label: 'POS / counter share', f: 'pct' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Collections & tax" items={[
          { k: 'collectionRate', label: 'Collection rate', f: 'pct' }, { k: 'overdue', label: 'Overdue', noCmp: true, warn: true },
          { k: 'taxable', label: 'Taxable value' }, { k: 'tax', label: 'GST collected' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Quotes, discounts & returns" items={[
          { k: 'quotes', label: 'Quotations', f: 'num' }, { k: 'quoteValue', label: 'Quoted value' }, { k: 'quoteWin', label: 'Quote win rate', f: 'pct' },
          { k: 'discount', label: 'Discounts given', invert: true }, { k: 'creditNotes', label: 'Credit notes', invert: true }, { k: 'returnRate', label: 'Return rate', f: 'pct', invert: true },
        ]}/>
      </div>
      <div className="rpt-grid">
        <Card title="Revenue trend" sub={cmp ? 'Current vs previous period · bars = invoices' : 'Bars = invoices'} wide>
          <Trend d={d} cmp={cmp} field="revenue" label="Revenue" color="#2563eb" bars={{ field: 'invoices', label: 'Invoices' }}/>
        </Card>
        <Card title="Top customers"><Table rows={arr(d, 'topCustomers')} shareKey="revenue" cols={[{ key: 'name', label: 'Customer' }, { key: 'invoices', label: 'Inv.', f: 'num' }, { key: 'revenue', label: 'Revenue', f: 'money' }, { key: 'unpaid', label: 'Unpaid', f: 'money' }]}/></Card>
        <Card title="Top products"><Table rows={arr(d, 'topProducts')} shareKey="revenue" cols={[{ key: 'name', label: 'Product' }, { key: 'qty', label: 'Qty', f: 'num' }, { key: 'revenue', label: 'Net revenue', f: 'money' }]}/></Card>
        <Card title="Receivables ageing" sub="Unpaid invoices at period end, by days past due"><Aging rows={arr(d, 'aging')}/></Card>
        <Card title="Sales by weekday"><Bars rows={arr(d, 'byWeekday')} x="day" y="revenue" color="#6366f1"/></Card>
        <Card title="Sales channel"><Donut rows={arr(d, 'byChannel')} nameKey="channel" valueKey="revenue"/></Card>
        <Card title="Invoice status"><Donut rows={arr(d, 'byStatus')} nameKey="status" valueKey="amount"/></Card>
        <Card title="Sales by branch" wide><Table rows={arr(d, 'byBranch')} shareKey="revenue" cols={[{ key: 'branch', label: 'Branch' }, { key: 'invoices', label: 'Invoices', f: 'num' }, { key: 'revenue', label: 'Revenue', f: 'money' }]}/></Card>
      </div>
    </>
  )
}

/* ─── Purchases ──────────────────────────────────────────────────────────── */
function PurchasesView({ d, cmp }: { d: ReportData; cmp: boolean }) {
  return (
    <>
      <Hero d={d} cmp={cmp} items={[
        { k: 'net', label: 'Net purchases', icon: IndianRupee, color: '#f59e0b', spark: 'spend', invert: true },
        { k: 'bills', label: 'Purchase bills', icon: Receipt, color: '#8b5cf6', f: 'num', spark: 'bills' },
        { k: 'payable', label: 'Payable', icon: Clock, color: '#ef4444', noCmp: true, sub: `${short(d.kpis.overdue?.[0] ?? 0)} overdue` },
        { k: 'openPoValue', label: 'Awaiting receipt', icon: Truck, color: '#0891b2', noCmp: true, sub: `${inr(d.kpis.openPos?.[0] ?? 0)} open orders` },
      ]}/>
      <div className="rpt-stats">
        <Stats d={d} cmp={cmp} title="Spend" items={[
          { k: 'spend', label: 'Gross purchases', invert: true }, { k: 'avgBill', label: 'Average bill' }, { k: 'vendors', label: 'Vendors used', f: 'num' },
          { k: 'units', label: 'Units bought', f: 'num' }, { k: 'debitNotes', label: 'Debit notes (returns)' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Payables & tax" items={[
          { k: 'paid', label: 'Paid bills' }, { k: 'overdue', label: 'Overdue to vendors', noCmp: true, warn: true },
          { k: 'taxable', label: 'Taxable value' }, { k: 'inputTax', label: 'Input GST (ITC)' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Procurement pipeline" items={[
          { k: 'pos', label: 'Purchase orders', f: 'num' }, { k: 'poValue', label: 'PO value' },
          { k: 'grns', label: 'Goods receipts (GRN)', f: 'num' }, { k: 'grnValue', label: 'GRN value' },
        ]}/>
      </div>
      <div className="rpt-grid">
        <Card title="Purchase trend" sub={cmp ? 'Current vs previous period · bars = bills' : 'Bars = bills'} wide>
          <Trend d={d} cmp={cmp} field="spend" label="Spend" color="#f59e0b" bars={{ field: 'bills', label: 'Bills' }}/>
        </Card>
        <Card title="Top vendors"><Table rows={arr(d, 'topVendors')} shareKey="spend" cols={[{ key: 'name', label: 'Vendor' }, { key: 'bills', label: 'Bills', f: 'num' }, { key: 'spend', label: 'Spend', f: 'money' }, { key: 'unpaid', label: 'Unpaid', f: 'money' }]}/></Card>
        <Card title="Top items purchased"><Table rows={arr(d, 'topItems')} shareKey="spend" cols={[{ key: 'name', label: 'Item' }, { key: 'qty', label: 'Qty', f: 'num' }, { key: 'avg_cost', label: 'Avg cost', f: 'money' }, { key: 'spend', label: 'Spend', f: 'money' }]}/></Card>
        <Card title="Payables ageing" sub="Unpaid bills at period end, by days past due"><Aging rows={arr(d, 'aging')}/></Card>
        <Card title="Bill status"><Donut rows={arr(d, 'byStatus')} nameKey="status" valueKey="amount"/></Card>
        <Card title="Purchases by branch" wide><Table rows={arr(d, 'byBranch')} shareKey="spend" cols={[{ key: 'branch', label: 'Branch' }, { key: 'bills', label: 'Bills', f: 'num' }, { key: 'spend', label: 'Spend', f: 'money' }]}/></Card>
      </div>
    </>
  )
}

/* ─── Inventory ──────────────────────────────────────────────────────────── */
function InventoryView({ d, cmp }: { d: ReportData; cmp: boolean }) {
  return (
    <>
      <Hero d={d} cmp={cmp} items={[
        { k: 'stockValue', label: 'Stock value (cost)', icon: Boxes, color: '#059669', noCmp: true, sub: `${short(d.kpis.retailValue?.[0] ?? 0)} at selling price` },
        { k: 'qtyOut', label: 'Units out', icon: PackageCheck, color: '#2563eb', f: 'num', spark: 'qty_out' },
        { k: 'turnover', label: 'Stock turnover', icon: Repeat, color: '#8b5cf6', f: 'x', noCmp: true, sub: `${inr(d.kpis.daysOfStock?.[0] ?? 0)} days of stock` },
        { k: 'lowStock', label: 'Needs reorder', icon: AlertTriangle, color: '#ef4444', f: 'num', noCmp: true, sub: `${inr(d.kpis.outOfStock?.[0] ?? 0)} out of stock` },
      ]}/>
      <div className="rpt-stats">
        <Stats d={d} cmp={cmp} title="Stock on hand (today)" items={[
          { k: 'retailValue', label: 'Value at selling price', noCmp: true }, { k: 'potentialMargin', label: 'Margin held in stock', noCmp: true },
          { k: 'skus', label: 'Stocked items', f: 'num', noCmp: true }, { k: 'units', label: 'Units in stock', f: 'num', noCmp: true },
          { k: 'outOfStock', label: 'Out of stock', f: 'num', noCmp: true, warn: true },
        ]}/>
        <Stats d={d} cmp={cmp} title="Movement in period" items={[
          { k: 'qtyIn', label: 'Units in', f: 'num' }, { k: 'valueIn', label: 'Value in' }, { k: 'valueOut', label: 'Value out' },
          { k: 'cogs', label: 'Cost of goods sold' }, { k: 'movements', label: 'Stock movements', f: 'num' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Efficiency" items={[
          { k: 'turnover', label: 'Turnover (per year)', f: 'x', noCmp: true, hint: 'Cost of goods sold per year ÷ stock value' },
          { k: 'daysOfStock', label: 'Days of stock', f: 'days', noCmp: true, hint: 'How long current stock lasts at this sales rate' },
        ]}/>
      </div>
      <div className="rpt-grid">
        <Card title="Stock in vs out (units)" wide>
          <ResponsiveContainer width="100%" height={250}>
            <ComposedChart data={d.series} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#eef2f6" vertical={false}/>
              <XAxis dataKey="label" tick={{ fontSize: 10.5 }} interval="preserveStartEnd" minTickGap={18}/>
              <YAxis tick={{ fontSize: 10.5 }} width={44}/>
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }}/>
              <Bar dataKey="qty_in" name="In" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={16}/>
              <Bar dataKey="qty_out" name="Out" fill="#f43f5e" radius={[3, 3, 0, 0]} maxBarSize={16}/>
              {cmp && <Line dataKey="prev_qty_out" name="Out (previous)" stroke="#94a3b8" strokeDasharray="5 4" dot={false}/>}
            </ComposedChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Fast-moving items" sub="Units delivered to customers"><Table rows={arr(d, 'topMoving')} shareKey="qty" cols={[{ key: 'name', label: 'Item' }, { key: 'qty', label: 'Units', f: 'num' }, { key: 'value', label: 'Cost value', f: 'money' }]}/></Card>
        <Card title="Movement by type"><Donut rows={arr(d, 'byType')} nameKey="type" valueKey="qty" f="num"/></Card>
        <Card title="Slow-moving stock" sub="In stock, not sold in this period"><Table rows={arr(d, 'slowMoving')} cols={[{ key: 'name', label: 'Item' }, { key: 'qty', label: 'Units', f: 'num' }, { key: 'value', label: 'Tied-up value', f: 'money' }, { key: 'last_sold', label: 'Last sold', f: 'date' }]} empty="Every stocked item sold in this period."/></Card>
        <Card title="Reorder now" sub="At or below reorder level"><Table rows={arr(d, 'lowStock')} cols={[{ key: 'name', label: 'Item' }, { key: 'qty', label: 'In stock', f: 'num' }, { key: 'reorder', label: 'Reorder at', f: 'num' }, { key: 'shortfall', label: 'Short by', f: 'num' }]} empty="No item is below its reorder level."/></Card>
        <Card title="Most valuable stock" wide><Table rows={arr(d, 'mostValuable')} shareKey="value" cols={[{ key: 'name', label: 'Item' }, { key: 'qty', label: 'Units', f: 'num' }, { key: 'value', label: 'Cost value', f: 'money' }, { key: 'margin', label: 'Margin in stock', f: 'money' }]}/></Card>
      </div>
    </>
  )
}

/* ─── Finance ────────────────────────────────────────────────────────────── */
function FinanceView({ d, cmp }: { d: ReportData; cmp: boolean }) {
  const bs = (d.balanceSheet as { type: string; total: number; accounts: { code: string; name: string; balance: number }[] }[]) ?? []
  return (
    <>
      <Hero d={d} cmp={cmp} items={[
        { k: 'income', label: 'Income', icon: IndianRupee, color: '#2563eb', spark: 'income' },
        { k: 'netProfit', label: 'Net profit', icon: PiggyBank, color: '#10b981', spark: 'profit', sub: `${fmt(d.kpis.netMargin?.[0] ?? 0, 'pct')} net margin` },
        { k: 'cash', label: 'Cash & bank', icon: Landmark, color: '#0891b2', noCmp: true, sub: `Net flow ${short(d.kpis.netCash?.[0] ?? 0)} this period` },
        { k: 'workingCapital', label: 'Working capital', icon: Scale, color: '#8b5cf6', noCmp: true, sub: `Current ratio ${fmt(d.kpis.currentRatio?.[0] ?? 0, 'ratio')}` },
      ]}/>
      <div className="rpt-stats">
        <Stats d={d} cmp={cmp} title="Profit & loss" items={[
          { k: 'cogs', label: 'Cost of goods sold', invert: true }, { k: 'grossProfit', label: 'Gross profit' }, { k: 'grossMargin', label: 'Gross margin', f: 'pct' },
          { k: 'opex', label: 'Operating expenses', invert: true }, { k: 'expense', label: 'Total expenses', invert: true }, { k: 'netMargin', label: 'Net margin', f: 'pct' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Cash flow" items={[
          { k: 'cashIn', label: 'Cash & bank in' }, { k: 'cashOut', label: 'Cash & bank out', invert: true }, { k: 'netCash', label: 'Net cash flow' },
          { k: 'gstPayable', label: 'Net GST payable', invert: true },
        ]}/>
        <Stats d={d} cmp={cmp} title="Position at period end" items={[
          { k: 'receivable', label: 'Receivables', noCmp: true }, { k: 'payable', label: 'Payables', noCmp: true },
          { k: 'assets', label: 'Total assets', noCmp: true }, { k: 'liabilities', label: 'Total liabilities', noCmp: true },
          { k: 'equity', label: 'Equity (incl. profit)', noCmp: true }, { k: 'currentRatio', label: 'Current ratio', f: 'ratio', noCmp: true, hint: 'Healthy at 1.5 or more' },
        ]}/>
      </div>
      <div className="rpt-grid">
        <Card title="Income, expenses & profit" sub={cmp ? 'Dashed = previous period' : undefined} wide>
          <MultiTrend d={d} cmp={cmp} lines={[
            { field: 'income', label: 'Income', color: '#2563eb', area: true }, { field: 'expense', label: 'Expenses', color: '#f43f5e', area: true },
            { field: 'profit', label: 'Profit', color: '#10b981' },
          ]}/>
        </Card>
        <Card title="Expenses by account"><Donut rows={arr(d, 'expenseBy')} nameKey="name" valueKey="amount"/></Card>
        <Card title="Income by account"><Donut rows={arr(d, 'incomeBy')} nameKey="name" valueKey="amount"/></Card>
        <Card title="Balance sheet" sub={`As at ${pretty(d.period.to)}`} wide>
          <div className="rpt-bs">
            {bs.map(g => (
              <div key={g.type} className="rpt-bs-col">
                <div className="rpt-bs-head"><span>{g.type === 'Asset' ? 'Assets' : g.type === 'Liability' ? 'Liabilities' : 'Equity'}</span><b>₹{inr(g.total)}</b></div>
                {g.accounts.map(a => <div key={a.code} className="rpt-bs-row"><span>{a.code} · {a.name}</span><b>₹{inr(a.balance)}</b></div>)}
                {g.accounts.length === 0 && <div className="rpt-empty">—</div>}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  )
}

/* ─── Customers / Vendors ────────────────────────────────────────────────── */
function PartiesView({ d, cmp, kind }: { d: ReportData; cmp: boolean; kind: 'customers' | 'vendors' }) {
  const C = kind === 'customers'
  return (
    <>
      <Hero d={d} cmp={cmp} items={[
        { k: 'active', label: C ? 'Active customers' : 'Active vendors', icon: Users, color: C ? '#8b5cf6' : '#ec4899', f: 'num', spark: 'active', sub: `of ${inr(d.kpis.total?.[0] ?? 0)} in total` },
        { k: 'value', label: C ? 'Sales' : 'Purchases', icon: IndianRupee, color: '#2563eb', spark: 'value', invert: !C },
        { k: 'newCount', label: `New ${kind}`, icon: UserPlus, color: '#10b981', f: 'num' },
        { k: 'repeatRate', label: 'Repeat rate', icon: Repeat, color: '#f59e0b', f: 'pct', sub: `${inr(d.kpis.repeat?.[0] ?? 0)} came back more than once` },
      ]}/>
      <div className="rpt-stats">
        <Stats d={d} cmp={cmp} title={C ? 'Customer base' : 'Vendor base'} items={[
          { k: 'total', label: `Total ${kind}`, f: 'num', noCmp: true }, { k: 'activeRate', label: 'Active share', f: 'pct', noCmp: true },
          { k: 'repeat', label: C ? 'Repeat buyers' : 'Repeat suppliers', f: 'num' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Value" items={[
          { k: 'docs', label: C ? 'Invoices' : 'Bills', f: 'num' }, { k: 'perParty', label: `Average per ${C ? 'customer' : 'vendor'}` },
          { k: 'top5Share', label: 'Top-5 concentration', f: 'pct', noCmp: true, hint: `Share of value from the 5 biggest ${kind}` },
        ]}/>
        <Stats d={d} cmp={cmp} title="Risk" items={[
          { k: 'dormant', label: `Dormant ${kind}`, f: 'num', noCmp: true, warn: true, hint: 'No business in the last 90 days' },
          ...(C ? [{ k: 'overLimit', label: 'Over credit limit', f: 'num' as Fmt, noCmp: true, warn: true }] : []),
        ]}/>
      </div>
      <div className="rpt-grid">
        <Card title={C ? 'Sales from customers' : 'Purchases from vendors'} sub={`Bars = active ${kind}`} wide>
          <Trend d={d} cmp={cmp} field="value" label={C ? 'Sales' : 'Purchases'} color={C ? '#8b5cf6' : '#ec4899'} bars={{ field: 'active', label: `Active ${kind}` }}/>
        </Card>
        <Card title={`Top ${kind}`} wide>
          <Table rows={arr(d, 'top')} shareKey="value" cols={[
            { key: 'name', label: C ? 'Customer' : 'Vendor' }, { key: 'grp', label: 'Group', f: 'text' }, { key: 'docs', label: C ? 'Invoices' : 'Bills', f: 'num' },
            { key: 'value', label: C ? 'Sales' : 'Purchases', f: 'money' }, { key: 'outstanding', label: 'Outstanding', f: 'money' },
            ...(C ? [{ key: 'credit_limit', label: 'Credit limit', f: 'money' as Fmt }] : []), { key: 'last_date', label: 'Last', f: 'date' as const },
          ]}/>
        </Card>
        <Card title={`${C ? 'Customer' : 'Vendor'} groups`}><Donut rows={arr(d, 'byGroup')} nameKey="grp" valueKey="value"/></Card>
        <Card title={`Dormant ${kind}`} sub="No business in the last 90 days — worth a call">
          <Table rows={arr(d, 'dormant')} cols={[{ key: 'name', label: C ? 'Customer' : 'Vendor' }, { key: 'last_date', label: 'Last business', f: 'date' }, { key: 'lifetime', label: 'Lifetime value', f: 'money' }]} empty={`No dormant ${kind}.`}/>
        </Card>
        {C && (
          <Card title="Over credit limit" sub="Unpaid invoices above the customer's limit" wide>
            <Table rows={arr(d, 'overLimit')} cols={[{ key: 'name', label: 'Customer' }, { key: 'credit_limit', label: 'Credit limit', f: 'money' }, { key: 'outstanding', label: 'Outstanding', f: 'money' }]} empty="Every customer is within their credit limit."/>
          </Card>
        )}
      </div>
    </>
  )
}

/* ─── GST ────────────────────────────────────────────────────────────────── */
function GstView({ d, cmp }: { d: ReportData; cmp: boolean }) {
  return (
    <>
      <Hero d={d} cmp={cmp} items={[
        { k: 'net', label: 'Net GST payable', icon: Landmark, color: '#f59e0b', spark: 'net', invert: true },
        { k: 'output', label: 'Output GST (sales)', icon: Receipt, color: '#2563eb', spark: 'output' },
        { k: 'input', label: 'Input GST (ITC)', icon: Wallet, color: '#10b981', spark: 'input' },
        { k: 'itcUtilisation', label: 'ITC offset', icon: Percent, color: '#8b5cf6', f: 'pct', sub: 'Output tax covered by input credit' },
      ]}/>
      <div className="rpt-stats">
        <Stats d={d} cmp={cmp} title="Output tax" items={[
          { k: 'cgst', label: 'CGST' }, { k: 'sgst', label: 'SGST / UTGST' }, { k: 'igst', label: 'IGST' },
          { k: 'creditNoteTax', label: 'Reversed (credit notes)' }, { k: 'effectiveRate', label: 'Effective rate', f: 'pct' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Input tax" items={[
          { k: 'inCgst', label: 'Input CGST', noCmp: true }, { k: 'inSgst', label: 'Input SGST', noCmp: true }, { k: 'inIgst', label: 'Input IGST', noCmp: true },
          { k: 'debitNoteTax', label: 'Reversed (debit notes)' },
        ]}/>
        <Stats d={d} cmp={cmp} title="Taxable values" items={[
          { k: 'salesTaxable', label: 'Taxable sales' }, { k: 'purchaseTaxable', label: 'Taxable purchases' }, { k: 'exemptSales', label: 'Nil-rated / exempt sales' },
        ]}/>
      </div>
      <div className="rpt-grid">
        <Card title="Output vs input GST" sub={cmp ? 'Dashed = previous period' : undefined} wide>
          <MultiTrend d={d} cmp={cmp} lines={[
            { field: 'output', label: 'Output GST', color: '#2563eb', area: true }, { field: 'input', label: 'Input GST', color: '#10b981', area: true },
            { field: 'net', label: 'Net payable', color: '#f59e0b' },
          ]}/>
        </Card>
        <Card title="By GST rate" wide>
          <Table rows={(arr(d, 'byRate')).map(r => ({ ...r, rateLabel: `${r.rate}%` }))} cols={[
            { key: 'rateLabel', label: 'Rate' }, { key: 'salesTaxable', label: 'Taxable sales', f: 'money' }, { key: 'outputTax', label: 'Output tax', f: 'money' },
            { key: 'purchaseTaxable', label: 'Taxable purchases', f: 'money' }, { key: 'inputTax', label: 'Input tax', f: 'money' }, { key: 'net', label: 'Net', f: 'money' },
          ]}/>
        </Card>
        <Card title="B2B vs B2C sales"><Donut rows={arr(d, 'b2b')} nameKey="kind" valueKey="taxable"/></Card>
        <Card title="Output tax by type"><Donut rows={[
          { name: 'CGST', v: d.kpis.cgst?.[0] ?? 0 }, { name: 'SGST', v: d.kpis.sgst?.[0] ?? 0 }, { name: 'IGST', v: d.kpis.igst?.[0] ?? 0 },
        ]} nameKey="name" valueKey="v"/></Card>
      </div>
    </>
  )
}

/* ─── CSV export: KPIs then every table of the report ────────────────────── */
function downloadCsv(tab: ReportTab, d: ReportData) {
  const esc = csvCell
  const lines: string[] = [`${TABS.find(t => t.key === tab)?.label} report`, `Period,${d.period.from},to,${d.period.to}`, `Previous period,${d.period.prevFrom},to,${d.period.prevTo}`, '', 'KPI,Current,Previous']
  for (const [k, [c, p]] of Object.entries(d.kpis)) lines.push([k, c, p].map(esc).join(','))
  const tables = Object.entries(d).filter(([k, v]) => Array.isArray(v) && k !== 'balanceSheet' && (v as Row[]).length && typeof (v as Row[])[0] === 'object')
  for (const [k, rows] of [['series', d.series] as [string, Row[]], ...tables.filter(([k]) => k !== 'series') as [string, Row[]][]]) {
    const cols = Object.keys(rows[0])
    lines.push('', k, cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(',')))
  }
  const bs = d.balanceSheet as { type: string; accounts: { code: string; name: string; balance: number }[] }[] | undefined
  if (bs) { lines.push('', 'balanceSheet', 'type,code,account,balance'); for (const g of bs) for (const a of g.accounts) lines.push([g.type, a.code, a.name, a.balance].map(esc).join(',')) }
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a'); a.href = url; a.download = `${tab}-report-${d.period.from}-to-${d.period.to}.csv`
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
}
