/**
 * CRM — Reports: one place for the CRM summary and its reports (pipeline, forecast, lead funnel,
 * lead trend, sources, win / loss, activities, team). Built from the records the CRM page has
 * already loaded; the period filter applies to everything except the live pipeline snapshot.
 */
import { useMemo, useState, type ReactNode } from 'react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell, PieChart, Pie, ComposedChart, Area,
} from 'recharts'
import {
  TrendingUp, Target, Trophy, XCircle, UserPlus, Percent, Gauge, CalendarCheck, CalendarRange, Printer,
} from 'lucide-react'
import type { CrmActivityType } from '../../types'
import { localToday } from '../../services/dates'
import {
  type Lead, type Deal, type Activity, type LeadChannel,
  DEAL_STAGES, OPEN_STAGES, STAGE_COLORS, TYPE_COLORS, AD_SOURCES, ACTIVITY_TYPES, LEAD_COLORS,
  short, inr, sourceStyle, isOpen,
} from './crmShared'
import { SourceMark } from './LeadCapture'
import '../shared/DashboardPage.css'   // standard headline cards (db-stat)

type Period = 'month' | '30' | 'quarter' | 'fy' | 'all'
const PERIODS: [Period, string][] = [['month', 'This month'], ['30', 'Last 30 days'], ['quarter', 'This quarter'], ['fy', 'This financial year'], ['all', 'All time']]
const DAY = 864e5
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
function periodStart(p: Period): string {
  const now = new Date()
  if (p === 'month') return ymd(new Date(now.getFullYear(), now.getMonth(), 1))
  if (p === '30') return ymd(new Date(now.getTime() - 29 * DAY))
  if (p === 'quarter') return ymd(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1))
  if (p === 'fy') return ymd(new Date(now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1, 3, 1))   // April – March
  return '0000-00-00'
}
const inPeriod = (iso: string | null | undefined, from: string) => !!iso && iso.slice(0, 10) >= from
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0)
const tip = { contentStyle: { fontSize: 12, borderRadius: 8 } }

type Stat = { tone: 'indigo' | 'amber' | 'green' | 'violet' | 'rose'; icon: ReactNode; label: string; value: ReactNode; sub: string }

export function CrmReports({ leads, deals, activities, channels }: { leads: Lead[]; deals: Deal[]; activities: Activity[]; channels: LeadChannel[] }) {
  const [period, setPeriod] = useState<Period>('fy')
  const from = periodStart(period)
  const today = localToday()

  const r = useMemo(() => {
    const open = deals.filter(isOpen)
    const pipeline = open.reduce((s, d) => s + d.value, 0)
    const weighted = open.reduce((s, d) => s + d.value * d.probability / 100, 0)
    const won = deals.filter(d => d.stage === 'Closed Won' && inPeriod(d.closedAt ?? d.createdAt, from))
    const lost = deals.filter(d => d.stage === 'Closed Lost' && inPeriod(d.closedAt ?? d.createdAt, from))
    const wonValue = won.reduce((s, d) => s + d.value, 0)
    const lostValue = lost.reduce((s, d) => s + d.value, 0)
    const cycle = won.filter(d => d.closedAt).map(d => (Date.parse(d.closedAt!) - Date.parse(d.createdAt)) / DAY)
    const pLeads = leads.filter(l => inPeriod(l.createdAt, from))
    const pActs = activities.filter(a => inPeriod(a.createdAt ?? a.dueDate, from))
    const overdue = activities.filter(a => !a.done && a.dueDate && a.dueDate.slice(0, 10) < today)
    return {
      open, pipeline, weighted, won, lost, wonValue, lostValue,
      winRate: pct(won.length, won.length + lost.length),
      avgDeal: won.length ? wonValue / won.length : 0,
      avgCycle: cycle.length ? Math.round(cycle.reduce((a, b) => a + b, 0) / cycle.length) : null,
      pLeads, adLeads: pLeads.filter(l => AD_SOURCES.includes(l.source)).length,
      converted: pLeads.filter(l => l.status === 'Converted').length,
      pActs, done: pActs.filter(a => a.done).length, overdue,
    }
  }, [deals, leads, activities, from, today])

  const stats: Stat[] = [
    { tone: 'indigo', icon: <TrendingUp size={16}/>, label: 'Open pipeline', value: short(r.pipeline), sub: `${r.open.length} open deal${r.open.length === 1 ? '' : 's'} · now` },
    { tone: 'violet', icon: <Target size={16}/>, label: 'Weighted forecast', value: short(r.weighted), sub: 'Value × win chance' },
    { tone: 'green', icon: <Trophy size={16}/>, label: 'Won', value: short(r.wonValue), sub: `${r.won.length} deal${r.won.length === 1 ? '' : 's'} · ${r.winRate}% win rate` },
    { tone: 'rose', icon: <XCircle size={16}/>, label: 'Lost', value: short(r.lostValue), sub: `${r.lost.length} deal${r.lost.length === 1 ? '' : 's'}` },
    { tone: 'indigo', icon: <UserPlus size={16}/>, label: 'New leads', value: r.pLeads.length, sub: `${r.adLeads} from ads · ${channels.filter(c => c.active).length} live channels` },
    { tone: 'amber', icon: <Percent size={16}/>, label: 'Lead conversion', value: `${pct(r.converted, r.pLeads.length)}%`, sub: `${r.converted} of ${r.pLeads.length} converted` },
    { tone: 'green', icon: <Gauge size={16}/>, label: 'Average deal', value: short(r.avgDeal), sub: r.avgCycle === null ? 'No won deals yet' : `Closed in ${r.avgCycle} day${r.avgCycle === 1 ? '' : 's'} on average` },
    { tone: r.overdue.length ? 'rose' : 'violet', icon: <CalendarCheck size={16}/>, label: 'Activities done', value: r.done, sub: `${r.pActs.length - r.done} pending · ${r.overdue.length} overdue now` },
  ]

  // ── Pipeline by stage (live) ──
  const byStage = DEAL_STAGES.map(s => {
    const list = deals.filter(d => d.stage === s)
    return { stage: s, value: list.reduce((a, d) => a + d.value, 0), count: list.length }
  })

  // ── Forecast: open deals by expected close month (next 6 months, overdue, no date) ──
  const forecast = useMemo(() => {
    const now = new Date()
    const months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1)
      return { key: ymd(d).slice(0, 7), label: d.toLocaleDateString('en-IN', { month: 'short' }), total: 0, weighted: 0 }
    })
    const late = { key: 'late', label: 'Overdue', total: 0, weighted: 0 }
    const none = { key: 'none', label: 'No date', total: 0, weighted: 0 }
    for (const d of deals.filter(isOpen)) {
      const due = d.expectedCloseDate?.slice(0, 10)
      const b = !due ? none : due < today ? late : months.find(m => m.key === due.slice(0, 7))
      if (!b) continue
      b.total += d.value; b.weighted += d.value * d.probability / 100
    }
    return [late, ...months, none].filter(b => b.total || (b.key !== 'late' && b.key !== 'none'))
  }, [deals, today])

  // ── Lead funnel ──
  const reached = (statuses: string[]) => r.pLeads.filter(l => statuses.includes(l.status)).length
  const funnel = [
    { label: 'All leads', n: r.pLeads.length, color: LEAD_COLORS.New },
    { label: 'Contacted', n: reached(['Contacted', 'Qualified', 'Converted']), color: LEAD_COLORS.Contacted },
    { label: 'Qualified', n: reached(['Qualified', 'Converted']), color: LEAD_COLORS.Qualified },
    { label: 'Converted', n: r.converted, color: LEAD_COLORS.Converted },
  ]

  // ── Leads over time ──
  const trend = useMemo(() => {
    const start = period === 'all'
      ? (r.pLeads.map(l => l.createdAt.slice(0, 10)).sort()[0] ?? today)
      : from
    const days = Math.max(1, Math.round((Date.parse(`${today}T00:00:00`) - Date.parse(`${start}T00:00:00`)) / DAY) + 1)
    const unit: 'day' | 'week' | 'month' = days <= 31 ? 'day' : days <= 120 ? 'week' : 'month'
    const keyOf = (iso: string) => {
      const d = new Date(`${iso.slice(0, 10)}T00:00:00`)
      if (unit === 'month') return ymd(d).slice(0, 7)
      if (unit === 'week') { const s = new Date(d.getTime() - ((d.getDay() + 6) % 7) * DAY); return ymd(s) }
      return ymd(d)
    }
    const buckets: { key: string; label: string; leads: number; converted: number }[] = []
    const seen = new Map<string, (typeof buckets)[number]>()
    for (let t = Date.parse(`${start}T00:00:00`); t <= Date.parse(`${today}T00:00:00`); t += DAY) {
      const k = keyOf(ymd(new Date(t)))
      if (seen.has(k)) continue
      const d = new Date(`${k.length === 7 ? `${k}-01` : k}T00:00:00`)
      const b = { key: k, label: unit === 'month' ? d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }), leads: 0, converted: 0 }
      seen.set(k, b); buckets.push(b)
    }
    for (const l of r.pLeads) { const b = seen.get(keyOf(l.createdAt)); if (b) { b.leads++; if (l.status === 'Converted') b.converted++ } }
    return { unit, buckets }
  }, [r.pLeads, period, from, today])

  // ── Sources ──
  const sources = useMemo(() => {
    const m = new Map<string, { source: string; leads: number; converted: number }>()
    for (const l of r.pLeads) {
      const x = m.get(l.source) ?? { source: l.source, leads: 0, converted: 0 }
      x.leads++; if (l.status === 'Converted') x.converted++
      m.set(l.source, x)
    }
    return [...m.values()].sort((a, b) => b.leads - a.leads)
  }, [r.pLeads])

  // ── Lost reasons ──
  const reasons = useMemo(() => {
    const m = new Map<string, { reason: string; n: number; value: number }>()
    for (const d of r.lost) { const k = d.lostReason || 'No reason given'; const x = m.get(k) ?? { reason: k, n: 0, value: 0 }; x.n++; x.value += d.value; m.set(k, x) }
    return [...m.values()].sort((a, b) => b.n - a.n)
  }, [r.lost])

  // ── Activities by type ──
  const actTypes = ACTIVITY_TYPES.map((t: CrmActivityType) => {
    const list = r.pActs.filter(a => a.type === t)
    return { type: t, done: list.filter(a => a.done).length, pending: list.filter(a => !a.done).length }
  })

  // ── Team ──
  const team = useMemo(() => {
    const m = new Map<string, { owner: string; open: number; pipeline: number; won: number; wonN: number; lostN: number; leads: number; converted: number; done: number; overdue: number }>()
    const row = (o: string) => { const k = o || 'Unassigned'; let x = m.get(k); if (!x) { x = { owner: k, open: 0, pipeline: 0, won: 0, wonN: 0, lostN: 0, leads: 0, converted: 0, done: 0, overdue: 0 }; m.set(k, x) } return x }
    for (const d of r.open) { const x = row(d.assignedTo); x.open++; x.pipeline += d.value }
    for (const d of r.won) { const x = row(d.assignedTo); x.wonN++; x.won += d.value }
    for (const d of r.lost) row(d.assignedTo).lostN++
    for (const l of r.pLeads) { const x = row(l.assignedTo); x.leads++; if (l.status === 'Converted') x.converted++ }
    for (const a of r.pActs) if (a.done) row(a.createdBy).done++
    for (const a of r.overdue) row(a.createdBy).overdue++
    return [...m.values()].sort((a, b) => b.won - a.won || b.pipeline - a.pipeline)
  }, [r])

  const periodLabel = PERIODS.find(p => p[0] === period)![1]
  const empty = (msg: string) => <div className="crm-rep-empty">{msg}</div>

  return (
    <div className="crm-reports">
      <div className="crm-rep-head">
        <div><h3>CRM reports</h3><p>{period === 'all' ? 'Everything recorded so far' : `${periodLabel} · from ${new Date(`${from}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`}. The pipeline and forecast always show deals as they stand today.</p></div>
        <div className="crm-rep-tools">
          <label className="crm-rep-period"><CalendarRange size={14}/>
            <select className="coa-filter-select" value={period} onChange={e => setPeriod(e.target.value as Period)} aria-label="Period">
              {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <button className="coa-btn-outline" onClick={() => window.print()}><Printer size={13}/> Print</button>
        </div>
      </div>

      {/* Summary */}
      <div className="db-stats crm-stats crm-rep-stats">
        {stats.map(c => (
          <div key={c.label} className={`db-stat tone-${c.tone}`}>
            <div className="db-stat-head"><span className="db-stat-icon">{c.icon}</span><span className="db-stat-label">{c.label}</span></div>
            <div className="db-stat-value">{c.value}</div>
            <div className="db-stat-foot"><div className="db-stat-meta"><span className="db-stat-sub">{c.sub}</span></div></div>
          </div>
        ))}
      </div>

      <div className="rpt-charts crm-rep-grid">
        {/* Pipeline by stage */}
        <div className="rpt-chart-card">
          <div className="rpt-chart-title">Pipeline by stage <span className="crm-rep-note">today</span></div>
          {deals.length === 0 ? empty('No deals yet.') : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={byStage} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eef2f6" vertical={false}/>
                <XAxis dataKey="stage" tick={{ fontSize: 10.5 }} interval={0} tickFormatter={(s: string) => s.replace('Closed ', '')}/>
                <YAxis tick={{ fontSize: 10.5 }} tickFormatter={(v: number) => short(v)} width={56}/>
                <Tooltip {...tip} formatter={(v, _n, p) => [`${inr(Number(v))} · ${(p.payload as { count: number }).count} deal(s)`, 'Value']}/>
                <Bar dataKey="value" radius={[5, 5, 0, 0]} maxBarSize={46}>{byStage.map(s => <Cell key={s.stage} fill={STAGE_COLORS[s.stage]}/>)}</Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Forecast */}
        <div className="rpt-chart-card">
          <div className="rpt-chart-title">Forecast by expected close <span className="crm-rep-note">open deals</span></div>
          {r.open.length === 0 ? empty('No open deals.') : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={forecast} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eef2f6" vertical={false}/>
                <XAxis dataKey="label" tick={{ fontSize: 10.5 }} interval={0}/>
                <YAxis tick={{ fontSize: 10.5 }} tickFormatter={(v: number) => short(v)} width={56}/>
                <Tooltip {...tip} formatter={(v, n) => [inr(Number(v)), n]}/>
                <Bar dataKey="total" name="Deal value" fill="#c7d2fe" radius={[4, 4, 0, 0]} maxBarSize={26}/>
                <Bar dataKey="weighted" name="Weighted" fill="#6366f1" radius={[4, 4, 0, 0]} maxBarSize={26}/>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Lead funnel */}
        <div className="rpt-chart-card">
          <div className="rpt-chart-title">Lead funnel</div>
          {r.pLeads.length === 0 ? empty('No leads in this period.') : (
            <div className="crm-funnel">
              {funnel.map((f, i) => (
                <div key={f.label} className="crm-funnel-row">
                  <span className="crm-funnel-label">{f.label}</span>
                  <span className="crm-funnel-track"><i style={{ width: `${Math.max(3, pct(f.n, funnel[0]!.n))}%`, background: f.color }}><b>{f.n}</b></i></span>
                  <span className="crm-funnel-pct">{i === 0 ? '100%' : `${pct(f.n, funnel[0]!.n)}%`}{i > 0 && <small>{pct(f.n, funnel[i - 1]!.n)}% of previous</small>}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Leads over time */}
        <div className="rpt-chart-card">
          <div className="rpt-chart-title">New leads by {trend.unit}</div>
          {r.pLeads.length === 0 ? empty('No leads in this period.') : (
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart data={trend.buckets} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <defs><linearGradient id="crmLeadTrend" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/><stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/></linearGradient></defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#eef2f6" vertical={false}/>
                <XAxis dataKey="label" tick={{ fontSize: 10.5 }} interval="preserveStartEnd" minTickGap={18}/>
                <YAxis tick={{ fontSize: 10.5 }} allowDecimals={false} width={32}/>
                <Tooltip {...tip}/>
                <Area type="monotone" dataKey="leads" name="New leads" stroke="#3b82f6" strokeWidth={2.2} fill="url(#crmLeadTrend)"/>
                <Bar dataKey="converted" name="Converted" fill="#7c3aed" radius={[3, 3, 0, 0]} maxBarSize={14}/>
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Sources */}
        <div className="rpt-chart-card">
          <div className="rpt-chart-title">Leads by source</div>
          {sources.length === 0 ? empty('No leads in this period.') : (
            <div className="crm-rep-split">
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie data={sources} dataKey="leads" nameKey="source" innerRadius={52} outerRadius={84} paddingAngle={2} stroke="none">
                    {sources.map(s => <Cell key={s.source} fill={sourceStyle(s.source).color}/>)}
                  </Pie>
                  <Tooltip {...tip} formatter={(v, n) => [`${v} lead(s)`, n]}/>
                </PieChart>
              </ResponsiveContainer>
              <ul className="crm-rep-legend">
                {sources.slice(0, 7).map(s => (
                  <li key={s.source}><SourceMark source={s.source} size={16}/><span>{s.source}</span><b>{s.leads}</b><small>{pct(s.converted, s.leads)}% conv.</small></li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Win / loss */}
        <div className="rpt-chart-card">
          <div className="rpt-chart-title">Won vs lost</div>
          {r.won.length + r.lost.length === 0 ? empty('No deals closed in this period.') : (
            <div className="crm-rep-split">
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie data={[{ name: 'Won', value: r.won.length }, { name: 'Lost', value: r.lost.length }]} dataKey="value" nameKey="name" innerRadius={52} outerRadius={84} paddingAngle={2} stroke="none">
                    <Cell fill="#16a34a"/><Cell fill="#dc2626"/>
                  </Pie>
                  <Tooltip {...tip} formatter={(v, n) => [`${v} deal(s)`, n]}/>
                </PieChart>
              </ResponsiveContainer>
              <div className="crm-rep-wl">
                <div className="crm-rep-winrate"><b>{r.winRate}%</b><small>win rate</small></div>
                <div className="crm-rep-wl-row"><i style={{ background: '#16a34a' }}/>Won<b>{r.won.length}</b><span>{inr(r.wonValue)}</span></div>
                <div className="crm-rep-wl-row"><i style={{ background: '#dc2626' }}/>Lost<b>{r.lost.length}</b><span>{inr(r.lostValue)}</span></div>
                {reasons.length > 0 && <>
                  <div className="crm-rep-sub">Why deals were lost</div>
                  {reasons.slice(0, 4).map(x => <div key={x.reason} className="crm-rep-reason"><span>{x.reason}</span><b>{x.n}</b></div>)}
                </>}
              </div>
            </div>
          )}
        </div>

        {/* Activities */}
        <div className="rpt-chart-card">
          <div className="rpt-chart-title">Activities by type <span className="crm-rep-note">{r.overdue.length} overdue now</span></div>
          {r.pActs.length === 0 ? empty('No activities in this period.') : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={actTypes} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eef2f6" vertical={false}/>
                <XAxis dataKey="type" tick={{ fontSize: 10.5 }} interval={0}/>
                <YAxis tick={{ fontSize: 10.5 }} allowDecimals={false} width={32}/>
                <Tooltip {...tip}/>
                <Bar dataKey="done" name="Done" stackId="a" maxBarSize={40}>{actTypes.map(t => <Cell key={t.type} fill={TYPE_COLORS[t.type]}/>)}</Bar>
                <Bar dataKey="pending" name="Pending" stackId="a" fill="#e2e8f0" radius={[4, 4, 0, 0]} maxBarSize={40}/>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Stage conversion: how far deals get */}
        <div className="rpt-chart-card">
          <div className="rpt-chart-title">Deals by stage <span className="crm-rep-note">count · today</span></div>
          {deals.length === 0 ? empty('No deals yet.') : (
            <div className="crm-funnel">
              {[...OPEN_STAGES, 'Closed Won' as const, 'Closed Lost' as const].map(s => {
                const n = deals.filter(d => d.stage === s).length
                return (
                  <div key={s} className="crm-funnel-row">
                    <span className="crm-funnel-label">{s}</span>
                    <span className="crm-funnel-track"><i style={{ width: `${Math.max(3, pct(n, deals.length))}%`, background: STAGE_COLORS[s] }}><b>{n}</b></i></span>
                    <span className="crm-funnel-pct">{pct(n, deals.length)}%</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Team */}
        <div className="rpt-chart-card rpt-chart-card--full">
          <div className="rpt-chart-title">Team performance</div>
          {team.length === 0 ? empty('Nothing to show yet.') : (
            <div className="coa-table-wrap">
              <table className="coa-table">
                <thead><tr>
                  <th>Owner</th><th style={{ textAlign: 'right' }}>Open deals</th><th style={{ textAlign: 'right' }}>Pipeline</th>
                  <th style={{ textAlign: 'right' }}>Won</th><th style={{ textAlign: 'right' }}>Win rate</th>
                  <th style={{ textAlign: 'right' }}>Leads</th><th style={{ textAlign: 'right' }}>Converted</th>
                  <th style={{ textAlign: 'right' }}>Activities done</th><th style={{ textAlign: 'right' }}>Overdue</th>
                </tr></thead>
                <tbody>{team.map(t => (
                  <tr key={t.owner}>
                    <td className="crm-strong">{t.owner}</td>
                    <td style={{ textAlign: 'right' }}>{t.open}</td>
                    <td style={{ textAlign: 'right' }}>{inr(t.pipeline)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{inr(t.won)} <span className="crm-sub">({t.wonN})</span></td>
                    <td style={{ textAlign: 'right' }}>{t.wonN + t.lostN ? `${pct(t.wonN, t.wonN + t.lostN)}%` : '—'}</td>
                    <td style={{ textAlign: 'right' }}>{t.leads}</td>
                    <td style={{ textAlign: 'right' }}>{t.converted} <span className="crm-sub">({pct(t.converted, t.leads)}%)</span></td>
                    <td style={{ textAlign: 'right' }}>{t.done}</td>
                    <td style={{ textAlign: 'right', color: t.overdue ? '#dc2626' : undefined, fontWeight: t.overdue ? 700 : undefined }}>{t.overdue}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
