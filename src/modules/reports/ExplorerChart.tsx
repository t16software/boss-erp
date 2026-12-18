/**
 * Data explorer → Chart: group the rows by a column and chart a count, sum or average — the filtered rows
 * against all the data (bars side by side, or two donuts). Clicking a bar / slice filters to that group.
 */
import { useMemo, useState } from 'react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, PieChart, Pie, Cell } from 'recharts'
import { BarChart3, PieChart as PieIcon } from 'lucide-react'
import { BLANK, n, money, show, isNumeric, type Col, type Row } from './explorerShared'

const PALETTE = ['#2563eb', '#16a34a', '#ea580c', '#7c3aed', '#db2777', '#0891b2', '#ca8a04', '#dc2626', '#4f46e5', '#059669', '#9333ea', '#64748b', '#94a3b8']
const TOP = 12
type Agg = 'count' | 'sum' | 'avg'
type Group = { name: string; all: number; filtered: number; allN: number; fN: number }

const brand = () => (typeof window !== 'undefined' && getComputedStyle(document.documentElement).getPropertyValue('--bp').trim()) || '#2563eb'

export default function ExplorerChart({ cols, all, filtered, filtering, onDrill, tall }: {
  cols: Col[]; all: Row[]; filtered: Row[]; filtering: boolean
  onDrill: (colKey: string, value: string) => void; tall: boolean
}) {
  // Columns that make sense to group by: lists of values (type, category, status, GST %…), not free text
  const groupCols = useMemo(() => cols.filter(c => {
    if (c.kind === 'enum' || c.kind === 'pct') return true
    if (c.kind !== 'text') return false
    const seen = new Set<string>()
    for (const r of all) { seen.add(show(c, r)); if (seen.size > 40) return false }
    return seen.size > 1
  }), [cols, all])
  const numCols = useMemo(() => cols.filter(c => isNumeric(c.kind)), [cols])

  const [groupKey, setGroupKey] = useState(() => groupCols.find(c => c.key === 'category' || c.key === 'group')?.key ?? groupCols[0]?.key ?? '')
  const [measureKey, setMeasureKey] = useState('')          // '' = number of rows
  const [agg, setAgg] = useState<Agg>('sum')
  const [chart, setChart] = useState<'bar' | 'pie'>('bar')
  const groupCol = groupCols.find(c => c.key === groupKey) ?? groupCols[0]
  const measure = numCols.find(c => c.key === measureKey)
  const how: Agg = measure ? agg : 'count'

  const fmt = (v: number) => how === 'count' ? Math.round(v).toLocaleString('en-IN')
    : measure?.kind === 'money' ? money(v) : measure?.kind === 'pct' ? `${Number(v.toFixed(2))}%` : Number(v.toFixed(2)).toLocaleString('en-IN')
  const measureLabel = how === 'count' ? 'Number of rows' : `${how === 'avg' ? 'Average' : 'Total'} ${measure!.label.replace(/ ₹$/, '')}`

  const { groups, totals } = useMemo(() => {
    const inView = new Set(filtered)
    const m = new Map<string, { aS: number; aN: number; fS: number; fN: number; aRows: number; fRows: number }>()
    for (const r of all) {
      const key = groupCol ? (show(groupCol, r) || BLANK) : 'All'
      const g = m.get(key) ?? { aS: 0, aN: 0, fS: 0, fN: 0, aRows: 0, fRows: 0 }
      const raw = measure?.get(r)
      const has = measure ? raw !== null && raw !== undefined && raw !== '' : true
      const v = measure ? n(raw) : 1
      g.aRows++; if (has) { g.aS += v; g.aN++ }
      if (inView.has(r)) { g.fRows++; if (has) { g.fS += v; g.fN++ } }
      m.set(key, g)
    }
    const val = (s: number, k: number) => how === 'avg' ? (k ? s / k : 0) : s
    let list: Group[] = [...m.entries()].map(([name, g]) => ({ name, all: val(g.aS, g.aN), filtered: val(g.fS, g.fN), allN: g.aRows, fN: g.fRows }))
    list.sort((a, b) => b.all - a.all || a.name.localeCompare(b.name))
    // Many groups: the top ones, the rest together as "Other"
    if (list.length > TOP + 1) {
      const rest = list.slice(TOP)
      const keep = list.slice(0, TOP)
      const sum = (k: 'all' | 'filtered') => rest.reduce((s, g) => s + g[k], 0)
      const other: Group = how === 'avg'
        ? { name: `Other (${rest.length})`, all: rest.reduce((s, g) => s + g.all * g.allN, 0) / Math.max(1, rest.reduce((s, g) => s + g.allN, 0)),
            filtered: rest.reduce((s, g) => s + g.filtered * g.fN, 0) / Math.max(1, rest.reduce((s, g) => s + g.fN, 0)), allN: rest.reduce((s, g) => s + g.allN, 0), fN: rest.reduce((s, g) => s + g.fN, 0) }
        : { name: `Other (${rest.length})`, all: sum('all'), filtered: sum('filtered'), allN: rest.reduce((s, g) => s + g.allN, 0), fN: rest.reduce((s, g) => s + g.fN, 0) }
      list = [...keep, other]
    }
    // Totals for the cards
    let aS = 0, aN = 0, fS = 0, fN = 0
    for (const g of m.values()) { aS += g.aS; aN += g.aN; fS += g.fS; fN += g.fN }
    return { groups: list, totals: { all: val(aS, aN), filtered: val(fS, fN) } }
  }, [all, filtered, groupCol, measure, how])

  const pct = (part: number, whole: number) => whole ? `${Math.round(part / whole * 1000) / 10}%` : '—'
  const color = (i: number, name: string) => name.startsWith('Other (') ? '#94a3b8' : PALETTE[i % PALETTE.length]
  const drill = (name: string) => { if (groupCol && !name.startsWith('Other (')) onDrill(groupCol.key, name) }
  const bp = brand()

  if (!groupCol) return <div className="dx-chart-empty">There is no column to group these rows by.</div>

  const barH = Math.max(tall ? 360 : 260, groups.length * (filtering ? 46 : 34) + 60)
  const tip = ({ active, payload, label }: { active?: boolean; payload?: readonly { name?: unknown; value?: unknown; color?: string; payload?: { name?: string } }[]; label?: unknown }) =>
    active && payload?.length ? (
      <div className="dx-tip">
        <b>{String(label ?? payload[0].payload?.name ?? payload[0].name ?? '')}</b>
        {payload.map(p => <div key={String(p.name)}><i style={{ background: p.color }}/>{String(p.name)}: {fmt(Number(p.value))}</div>)}
      </div>
    ) : null

  return (
    <div className={`dx-chart${tall ? ' tall' : ''}`}>
      <div className="dx-chart-controls">
        <label>Group by
          <select className="coa-filter-select" value={groupCol.key} onChange={e => setGroupKey(e.target.value)}>
            {groupCols.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        <label>Measure
          <select className="coa-filter-select" value={measureKey} onChange={e => setMeasureKey(e.target.value)}>
            <option value="">Number of rows</option>
            {numCols.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        {measure && (
          <div className="dx-seg dx-seg-sm" role="group" aria-label="Sum or average">
            <button className={agg === 'sum' ? 'on' : ''} onClick={() => setAgg('sum')}>Sum</button>
            <button className={agg === 'avg' ? 'on' : ''} onClick={() => setAgg('avg')}>Average</button>
          </div>
        )}
        <div className="dx-seg dx-seg-sm" role="group" aria-label="Chart type">
          <button className={chart === 'bar' ? 'on' : ''} onClick={() => setChart('bar')}><BarChart3 size={13}/> Bar</button>
          <button className={chart === 'pie' ? 'on' : ''} onClick={() => setChart('pie')}><PieIcon size={13}/> Pie</button>
        </div>
      </div>

      <div className="dx-cards">
        <div className="dx-card">
          <span>Rows</span>
          <b>{filtered.length.toLocaleString('en-IN')}</b>
          <em>{filtering ? <>of {all.length.toLocaleString('en-IN')} · {pct(filtered.length, all.length)}</> : 'all data'}</em>
        </div>
        {how !== 'count' && (
          <div className="dx-card">
            <span>{measureLabel}</span>
            <b>{fmt(totals.filtered)}</b>
            <em>{filtering ? <>all data {fmt(totals.all)}{how === 'sum' ? ` · ${pct(totals.filtered, totals.all)}` : ''}</> : 'all data'}</em>
          </div>
        )}
        <div className="dx-card">
          <span>{groupCol.label} groups</span>
          <b>{groups.filter(g => g.fN > 0).length}</b>
          <em>{filtering ? <>of {groups.length} in all data</> : 'in all data'}</em>
        </div>
      </div>

      {!filtering && <div className="dx-chart-note">No filters yet — showing all data. Filter the table (or click a bar) to compare the filtered rows with all data.</div>}

      {chart === 'bar' ? (
        <div className="dx-chart-box" style={{ height: barH }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={groups} layout="vertical" margin={{ top: 8, right: 24, bottom: 8, left: 8 }} barGap={2}>
              <CartesianGrid horizontal={false} stroke="#eef1f6"/>
              <XAxis type="number" tickFormatter={v => how === 'count' ? String(v) : measure?.kind === 'money' ? (Math.abs(v) >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L` : `₹${Math.round(v).toLocaleString('en-IN')}`) : String(Math.round(v * 100) / 100)}
                tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false}/>
              <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 12, fill: '#334155' }} axisLine={false} tickLine={false}
                tickFormatter={(s: string) => s.length > 20 ? s.slice(0, 19) + '…' : s}/>
              <Tooltip content={tip} cursor={{ fill: 'rgba(37,99,235,0.06)' }}/>
              {filtering && <Legend wrapperStyle={{ fontSize: 12 }}/>}
              {filtering && <Bar dataKey="all" name="All data" fill="#cbd5e1" radius={[0, 4, 4, 0]} onClick={(d: { name?: string }) => d.name && drill(d.name)} cursor="pointer"/>}
              <Bar dataKey="filtered" name={filtering ? 'Filtered' : measureLabel} fill={bp} radius={[0, 4, 4, 0]} onClick={(d: { name?: string }) => d.name && drill(d.name)} cursor="pointer"/>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className={`dx-pies${filtering ? '' : ' one'}`}>
          {(filtering ? [['all', 'All data'], ['filtered', 'Filtered']] as const : [['filtered', 'All data']] as const).map(([k, title]) => {
            const data = groups.filter(g => g[k] > 0)
            const total = data.reduce((s, g) => s + g[k], 0)
            return (
              <div key={k} className="dx-pie">
                <div className="dx-pie-title">{title}</div>
                <div className="dx-pie-box">
                  {how === 'avg' ? <div className="dx-chart-empty">A pie shows shares of a total — choose Sum or Number of rows.</div> : !data.length ? <div className="dx-chart-empty">Nothing to show.</div> : (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={data} dataKey={k} nameKey="name" innerRadius="55%" outerRadius="85%" paddingAngle={1} onClick={(d: { name?: string }) => d.name && drill(d.name)} cursor="pointer" isAnimationActive={false}>
                          {data.map(g => <Cell key={g.name} fill={color(groups.indexOf(g), g.name)}/>)}
                        </Pie>
                        <Tooltip content={tip}/>
                      </PieChart>
                    </ResponsiveContainer>
                  )}
                  {how !== 'avg' && data.length > 0 && <div className="dx-pie-center"><b>{fmt(total)}</b><span>{how === 'count' ? 'rows' : 'total'}</span></div>}
                </div>
              </div>
            )
          })}
          <div className="dx-legend">
            {groups.map((g, i) => (
              <button key={g.name} className="dx-legend-item" onClick={() => drill(g.name)} title={`Filter to ${g.name}`}>
                <i style={{ background: color(i, g.name) }}/>{g.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="dx-chart-table">
        <table className="dx-grid">
          <thead>
            <tr>
              <th className="dx-ct-name">{groupCol.label}</th>
              {filtering && <th className="num">All data</th>}
              <th className="num">{filtering ? 'Filtered' : measureLabel}</th>
              {filtering && how !== 'avg' && <th className="num">Filtered share</th>}
            </tr>
          </thead>
          <tbody>
            {groups.map((g, i) => (
              <tr key={g.name} onClick={() => drill(g.name)} className={g.name.startsWith('Other (') ? '' : 'dx-click'}>
                <td><i className="dx-dot" style={{ background: color(i, g.name) }}/>{g.name}</td>
                {filtering && <td className="num">{fmt(g.all)}</td>}
                <td className="num">{fmt(g.filtered)}</td>
                {filtering && how !== 'avg' && (
                  <td className="num dx-share">
                    <span className="dx-share-bar"><span style={{ width: `${g.all ? Math.min(100, g.filtered / g.all * 100) : 0}%`, background: bp }}/></span>
                    {pct(g.filtered, g.all)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
