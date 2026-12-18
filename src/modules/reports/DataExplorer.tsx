/**
 * Reports → Data explorer: products or customers as a sheet, with an Excel-style filter on every column
 * (value checklist with search, number range, date range), sorting, a search across all columns,
 * a column chooser, totals of the filtered rows, and export of exactly what is shown (Excel / CSV).
 * Data comes from the same lists as the Products / Customers pages, so a role sees what it may see there.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownAZ, ArrowUpZA, BarChart3, Columns3, Download, Filter, FilterX, Maximize2, Minimize2, Package, RefreshCw, Search, Table2, Users, X } from 'lucide-react'
import { api } from '../../services/api'
import { saveTable } from '../../services/dataFileFormats'
import { multiBranch } from '../../services/branchScope'
import { usePageSize } from '../shared/tableUtils'
import ExplorerChart from './ExplorerChart'
import './DataExplorer.css'

import { BLANK, n, money, dateOnly, fmtDate, show, isNumeric, type Row, type Kind, type Col, type Dataset, type ColFilter } from './explorerShared'


/** Fields that are internal (ids, links) — never offered as columns */
const INTERNAL = /^(id|tenantId|deletedAt|updatedAt|contacts|categoryId|branchScope|.*Id)$/

function productCols(cats: Map<number, string>): Col[] {
  return [
    { key: 'code', label: 'Code', kind: 'text', get: r => r.code },
    { key: 'name', label: 'Name', kind: 'text', get: r => r.name },
    { key: 'type', label: 'Type', kind: 'enum', get: r => r.type },
    { key: 'category', label: 'Category', kind: 'enum', get: r => (r.categoryId != null ? cats.get(Number(r.categoryId)) : '') ?? '' },
    { key: 'unit', label: 'Unit', kind: 'enum', get: r => r.unit },
    { key: 'hsn', label: 'HSN / SAC', kind: 'text', get: r => r.hsn },
    { key: 'taxPct', label: 'GST %', kind: 'pct', get: r => r.taxPct },
    { key: 'purchasePrice', label: 'Purchase ₹', kind: 'money', get: r => r.purchasePrice },
    { key: 'sellingPrice', label: 'Selling ₹', kind: 'money', get: r => r.sellingPrice },
    { key: 'margin', label: 'Margin ₹', kind: 'money', get: r => n(r.sellingPrice) - n(r.purchasePrice) },
    { key: 'marginPct', label: 'Margin %', kind: 'pct', get: r => n(r.purchasePrice) ? (n(r.sellingPrice) - n(r.purchasePrice)) / n(r.purchasePrice) * 100 : null, hidden: true },
    { key: 'stockQty', label: 'Stock', kind: 'num', get: r => r.type === 'Service' ? null : r.stockQty, sum: true },
    { key: 'stockValue', label: 'Stock value ₹', kind: 'money', get: r => r.type === 'Service' ? null : n(r.stockQty) * n(r.purchasePrice), sum: true },
    { key: 'reorderLevel', label: 'Reorder level', kind: 'num', get: r => r.reorderLevel, hidden: true },
    { key: 'stockStatus', label: 'Stock status', kind: 'enum', get: r => r.type === 'Service' ? 'Service' : n(r.stockQty) <= 0 ? 'Out of stock' : n(r.stockQty) <= n(r.reorderLevel) ? 'Low' : 'In stock' },
    { key: 'status', label: 'Status', kind: 'enum', get: r => r.status },
    { key: 'description', label: 'Description', kind: 'text', get: r => r.description },
    { key: 'branch', label: 'Branch', kind: 'enum', get: r => r.branchCode ?? '', hidden: !multiBranch() },
    { key: 'createdAt', label: 'Added on', kind: 'date', get: r => r.createdAt, hidden: true },
  ]
}
function customerCols(): Col[] {
  return [
    { key: 'code', label: 'Code', kind: 'text', get: r => r.code },
    { key: 'name', label: 'Name', kind: 'text', get: r => r.name },
    { key: 'group', label: 'Group', kind: 'enum', get: r => r.group },
    { key: 'contact', label: 'Contact person', kind: 'text', get: r => r.contact },
    { key: 'phone', label: 'Phone', kind: 'text', get: r => r.phone },
    { key: 'email', label: 'Email', kind: 'text', get: r => r.email },
    { key: 'address', label: 'Address', kind: 'text', get: r => r.address },
    { key: 'gstNo', label: 'GSTIN', kind: 'text', get: r => r.gstNo },
    { key: 'gstRegistered', label: 'GST registered', kind: 'enum', get: r => String(r.gstNo ?? '').trim() ? 'Yes' : 'No' },
    { key: 'paymentTerms', label: 'Payment terms', kind: 'enum', get: r => r.paymentTerms },
    { key: 'creditLimit', label: 'Credit limit ₹', kind: 'money', get: r => r.creditLimit, sum: true },
    { key: 'status', label: 'Status', kind: 'enum', get: r => r.status },
    { key: 'branch', label: 'Branch', kind: 'enum', get: r => r.branchCode ?? '', hidden: !multiBranch() },
    { key: 'createdAt', label: 'Added on', kind: 'date', get: r => r.createdAt },
  ]
}
/** Any other field the list returns becomes a (hidden) text column, so every column can be shown */
function withExtras(cols: Col[], rows: Row[]): Col[] {
  const known = new Set(cols.map(c => c.key).concat(['branchCode', 'autoGroup']))
  const extra = new Set<string>()
  for (const r of rows.slice(0, 200)) for (const k of Object.keys(r)) if (!known.has(k) && !INTERNAL.test(k) && typeof r[k] !== 'object') extra.add(k)
  const label = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase())
  return [...cols, ...[...extra].map(k => ({ key: k, label: label(k), kind: 'text' as Kind, get: (r: Row) => r[k], hidden: true }))]
}

function passes(c: Col, r: Row, f: ColFilter | undefined): boolean {
  if (!f) return true
  if (f.values) { const s = show(c, r) || BLANK; if (!f.values.has(s)) return false }
  if (isNumeric(c.kind) && (f.min || f.max)) {
    const v = c.get(r); if (v === null || v === undefined || v === '') return false
    if (f.min && n(v) < Number(f.min)) return false
    if (f.max && n(v) > Number(f.max)) return false
  }
  if (c.kind === 'date' && (f.from || f.to)) {
    const d = dateOnly(c.get(r)); if (!d) return false
    if (f.from && d < f.from) return false
    if (f.to && d > f.to) return false
  }
  return true
}
const active = (f?: ColFilter) => !!f && (!!f.values || !!f.min || !!f.max || !!f.from || !!f.to)

const ROWS_KEY = 'boss_dx_rows'
const ROW_CHOICES = [10, 25, 50, 100, 250, 500, 0]   // 0 = all rows
const HIDDEN_KEY = (ds: Dataset) => `boss_dx_hidden_${ds}`
const loadHidden = (ds: Dataset, cols: Col[]): Set<string> => {
  try { const s = localStorage.getItem(HIDDEN_KEY(ds)); if (s) return new Set(JSON.parse(s) as string[]) } catch { /* private mode */ }
  return new Set(cols.filter(c => c.hidden).map(c => c.key))
}

export default function DataExplorer({ canExport }: { canExport: boolean }) {
  const [ds, setDs] = useState<Dataset>('products')
  const [rows, setRows] = useState<Row[]>([])
  const [cats, setCats] = useState<Map<number, string>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [filters, setFilters] = useState<Record<string, ColFilter>>({})
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [appSize] = usePageSize()
  // Rows per page here: the app's usual sizes plus 250, 500 and All (0) — remembered for the explorer only
  const [listSize, setListSizeState] = useState<number>(() => {
    try { const v = localStorage.getItem(ROWS_KEY); if (v !== null && ROW_CHOICES.includes(Number(v))) return Number(v) } catch { /* private mode */ }
    return appSize
  })
  const setListSize = (v: number) => { setListSizeState(v); try { localStorage.setItem(ROWS_KEY, String(v)) } catch { /* private mode */ } }
  const [view, setView] = useState<'table' | 'chart'>('table')
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null)
  const [colsOpen, setColsOpen] = useState(false)

  // Full screen: only the sheet — covers the app (sidebar, header) and asks the browser for full screen too
  const [full, setFull] = useState(false)
  const enterFull = () => {
    setFull(true)
    document.documentElement.requestFullscreen?.().catch(() => { /* not allowed / not supported: the page view still covers the app */ })
  }
  const exitFull = () => {
    setFull(false)
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
  }
  // Leaving the browser's full screen (Esc / F11) leaves ours too
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFull(false) }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  // Esc closes an open menu first, then leaves full screen (when the browser isn't in full screen itself)
  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !menu && !colsOpen) exitFull() }
    document.addEventListener('keydown', onKey)
    document.body.classList.add('dx-full-open')
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('dx-full-open') }
  }, [full, menu, colsOpen])
  // Full screen shows more rows (its own choice — the app-wide rows setting of other lists stays as it is)
  const [fullSize, setFullSize] = useState(100)
  const pageSize = full ? fullSize : listSize
  const setPageSize = full ? setFullSize : setListSize
  // Leaving the page: never stay in the browser's full screen
  useEffect(() => () => { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}) }, [])
  const [hidden, setHidden] = useState<Set<string>>(new Set())

  useEffect(() => {
    let live = true
    setLoading(true); setError('')
    const load = ds === 'products'
      ? Promise.all([api.get<Row[]>('/products'), api.get<{ id: number; name: string }[]>('/products/categories').catch(() => [])])
      : Promise.all([api.get<Row[]>('/customers'), Promise.resolve([] as { id: number; name: string }[])])
    load.then(([list, cl]) => { if (!live) return; setRows(list); setCats(new Map(cl.map(c => [c.id, c.name]))) })
      .catch(e => { if (live) { setRows([]); setError(e instanceof Error ? e.message : 'Could not load the data.') } })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [ds, reload])

  const cols = useMemo(() => withExtras(ds === 'products' ? productCols(cats) : customerCols(), rows), [ds, cats, rows])
  useEffect(() => { setHidden(loadHidden(ds, cols)) }, [ds, cols])
  useEffect(() => { setFilters({}); setSort(null); setSearch(''); setPage(1); setMenu(null) }, [ds])
  useEffect(() => { setPage(1) }, [filters, search, sort, pageSize])
  const visible = cols.filter(c => !hidden.has(c.key))
  const saveHidden = (next: Set<string>) => { setHidden(next); try { localStorage.setItem(HIDDEN_KEY(ds), JSON.stringify([...next])) } catch { /* private mode */ } }

  /** Rows after the search and every column filter except `skip` (the checklist of a column lists these) */
  const filteredExcept = (skip: string | null) => {
    const q = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return rows.filter(r =>
      cols.every(c => c.key === skip || passes(c, r, filters[c.key])) &&
      (!q.length || (() => { const text = visible.map(c => show(c, r)).join(' ').toLowerCase(); return q.every(w => text.includes(w)) })()))
  }
  const filtered = useMemo(() => {
    const list = filteredExcept(null)
    if (!sort) return list
    const c = cols.find(x => x.key === sort.key)
    if (!c) return list
    return [...list].sort((a, b) => {
      const va = c.get(a), vb = c.get(b)
      const ea = va === null || va === undefined || va === '', eb = vb === null || vb === undefined || vb === ''
      if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1   // blanks last
      if (isNumeric(c.kind)) return (n(va) - n(vb)) * sort.dir
      return String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' }) * sort.dir
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, cols, filters, search, sort, hidden])

  const totalPages = pageSize ? Math.max(1, Math.ceil(filtered.length / pageSize)) : 1
  const paged = pageSize ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered
  const nFilters = Object.values(filters).filter(active).length
  const sums = visible.some(c => c.sum)

  const exportAs = async (format: 'xlsx' | 'csv') => {
    const table = [visible.map(c => c.label), ...filtered.map(r => visible.map(c => {
      const v = c.get(r)
      if (v === null || v === undefined || v === '') return null
      if (isNumeric(c.kind)) return Math.round(n(v) * 100) / 100
      if (c.kind === 'date') return fmtDate(dateOnly(v))
      return String(v)
    }))]
    const stamp = new Date().toISOString().slice(0, 10)
    await saveTable(table, `${ds}-${stamp}${nFilters || search ? '-filtered' : ''}`, format, ds === 'products' ? 'Products' : 'Customers')
  }

  /** The active filters, in words — shown as chips (each can be removed) */
  const chips = cols.filter(c => active(filters[c.key])).map(c => {
    const f = filters[c.key]
    const parts: string[] = []
    if (f.values) { const v = [...f.values]; parts.push(v.length <= 3 ? v.join(', ') : `${v.slice(0, 3).join(', ')} +${v.length - 3}`) }
    if (f.min || f.max) parts.push(`${f.min || '…'} – ${f.max || '…'}`)
    if (f.from || f.to) parts.push(`${f.from ? fmtDate(f.from) : '…'} – ${f.to ? fmtDate(f.to) : '…'}`)
    return { key: c.key, text: `${c.label}: ${parts.join(' · ')}` }
  })
  const dropFilter = (key: string) => setFilters(prev => { const next = { ...prev }; delete next[key]; return next })
  /** Chart drill-down: show only this group */
  const drill = (key: string, value: string) => setFilters(prev => ({ ...prev, [key]: { values: new Set([value]) } }))

  const openMenu = (key: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    const w = 280
    setMenu(m => m?.key === key ? null : { key, x: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), y: r.bottom + 4 })
  }

  return (
    <div className={`dx${full ? ' dx-full' : ''}`} data-no-pull-refresh={full ? '' : undefined}>
      <div className="dx-toolbar">
        <div className="dx-seg" role="tablist" aria-label="Data">
          <button role="tab" aria-selected={ds === 'products'} className={ds === 'products' ? 'on' : ''} onClick={() => setDs('products')}><Package size={14}/> Products</button>
          <button role="tab" aria-selected={ds === 'customers'} className={ds === 'customers' ? 'on' : ''} onClick={() => setDs('customers')}><Users size={14}/> Customers</button>
        </div>
        <div className="dx-seg" role="group" aria-label="View">
          <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')} aria-pressed={view === 'table'}><Table2 size={14}/> Table</button>
          <button className={view === 'chart' ? 'on' : ''} onClick={() => setView('chart')} aria-pressed={view === 'chart'}><BarChart3 size={14}/> Chart</button>
        </div>
        <div className="coa-search-wrap dx-search">
          <Search size={14} className="coa-search-icon"/>
          <input className="coa-search" maxLength={100} placeholder="Search all columns…" value={search} onChange={e => setSearch(e.target.value)}/>
          {search && <button className="dx-x" onClick={() => setSearch('')} aria-label="Clear search"><X size={12}/></button>}
        </div>
        <div className="dx-actions">
          {nFilters > 0 && <button className="coa-btn-outline dx-clear" onClick={() => setFilters({})}><FilterX size={14}/> Clear filters ({nFilters})</button>}
          <div className="dx-cols-wrap">
            <button className="coa-btn-outline" onClick={() => setColsOpen(o => !o)} aria-expanded={colsOpen}><Columns3 size={14}/> Columns <span className="dx-muted">{visible.length}/{cols.length}</span></button>
            {colsOpen && (<>
              <div className="dx-backdrop" onClick={() => setColsOpen(false)}/>
              <div className="dx-pop dx-cols" role="dialog" aria-label="Columns">
                <div className="dx-pop-head">
                  <b>Show columns</b>
                  <button className="dx-link" onClick={() => saveHidden(new Set())}>All</button>
                  <button className="dx-link" onClick={() => saveHidden(new Set(cols.filter(c => c.hidden).map(c => c.key)))}>Default</button>
                </div>
                <div className="dx-list">
                  {cols.map(c => (
                    <label key={c.key} className="dx-check">
                      <input type="checkbox" checked={!hidden.has(c.key)} disabled={!hidden.has(c.key) && visible.length === 1}
                        onChange={() => { const s = new Set(hidden); if (s.has(c.key)) s.delete(c.key); else s.add(c.key); saveHidden(s) }}/>
                      <span>{c.label}</span>
                    </label>
                  ))}
                </div>
                <div className="dx-cols-foot">
                  <span>{visible.length} of {cols.length} shown</span>
                  <button className="coa-btn-primary" onClick={() => setColsOpen(false)}>Done</button>
                </div>
              </div>
            </>)}
          </div>
          <button className="coa-btn-outline dx-icon-only" onClick={() => setReload(x => x + 1)} title="Reload"><RefreshCw size={14}/></button>
          <button className={`coa-btn-outline${full ? ' dx-full-btn' : ''}`} onClick={full ? exitFull : enterFull} title={full ? 'Exit full screen (Esc)' : 'Full screen — only the data'}>
            {full ? <><Minimize2 size={14}/> Exit full screen</> : <><Maximize2 size={14}/> Full screen</>}
          </button>
          {canExport && <>
            <button className="coa-btn-outline" disabled={!filtered.length} onClick={() => void exportAs('xlsx')}><Download size={14}/> Excel</button>
            <button className="coa-btn-outline" disabled={!filtered.length} onClick={() => void exportAs('csv')}><Download size={14}/> CSV</button>
          </>}
        </div>
      </div>

      <div className="dx-status">
        <span>{loading ? 'Loading…' : <>Showing <b>{filtered.length.toLocaleString('en-IN')}</b> of {rows.length.toLocaleString('en-IN')} {ds}{nFilters ? <> · <span className="dx-flt"><Filter size={11}/> {nFilters} filter{nFilters === 1 ? '' : 's'}</span></> : null}</>}</span>
        {chips.length > 0 && (
          <span className="dx-chips">
            {chips.map(ch => (
              <span key={ch.key} className="dx-chip" title={ch.text}>
                {ch.text}
                <button onClick={() => dropFilter(ch.key)} aria-label={`Remove filter ${ch.text}`}><X size={11}/></button>
              </span>
            ))}
          </span>
        )}
      </div>

      {error ? <div className="rpt-error">{error}</div> : view === 'chart' ? (
        loading ? <div className="dx-chart-empty">Loading…</div> : !rows.length ? <div className="dx-chart-empty">No {ds} yet.</div> : (
          <div className="dx-chart-wrap">
            <ExplorerChart key={ds} cols={cols} all={rows} filtered={filtered} filtering={nFilters > 0 || !!search.trim()} onDrill={drill} tall={full}/>
          </div>
        )
      ) : (
        <div className="dx-grid-wrap">
          <table className="dx-grid">
            <thead>
              <tr>
                <th className="dx-rownum">#</th>
                {visible.map(c => {
                  const on = active(filters[c.key])
                  return (
                    <th key={c.key} className={isNumeric(c.kind) ? 'num' : ''}>
                      <div className="dx-th">
                        <button className="dx-th-label" onClick={() => setSort(s => s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 })} title="Sort">
                          {c.label}{sort?.key === c.key && <span className="dx-sort">{sort.dir === 1 ? '▲' : '▼'}</span>}
                        </button>
                        <button className={`dx-funnel${on ? ' on' : ''}`} onClick={e => openMenu(c.key, e.currentTarget)} aria-label={`Filter ${c.label}`} title={on ? 'Filtered' : 'Filter'}>
                          <Filter size={12} fill={on ? 'currentColor' : 'none'}/>
                        </button>
                      </div>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {!loading && !paged.length && (
                <tr><td colSpan={visible.length + 1} className="dx-empty">{rows.length ? 'No rows match these filters.' : `No ${ds} yet.`}</td></tr>
              )}
              {paged.map((r, i) => (
                <tr key={String(r.id ?? i)}>
                  <td className="dx-rownum">{(page - 1) * (pageSize || 0) + i + 1}</td>
                  {visible.map(c => <td key={c.key} className={isNumeric(c.kind) ? 'num' : c.kind === 'text' && /description|address/.test(c.key) ? 'wrap' : ''}>{show(c, r)}</td>)}
                </tr>
              ))}
            </tbody>
            {sums && filtered.length > 0 && (
              <tfoot>
                <tr>
                  <td className="dx-rownum">Σ</td>
                  {visible.map(c => {
                    if (!c.sum) return <td key={c.key}/>
                    const total = filtered.reduce((s, r) => s + n(c.get(r)), 0)
                    return <td key={c.key} className="num">{c.kind === 'money' ? money(total) : total.toLocaleString('en-IN')}</td>
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {view === 'table' && <div className="coa-pagination">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="coa-pg-size-label">Rows:</span>
          <select className="coa-pg-size" value={pageSize} onChange={e => setPageSize(Number(e.target.value))} aria-label="Rows per page">
            {ROW_CHOICES.map(v => <option key={v} value={v}>{v ? v : 'All'}</option>)}
          </select>
        </div>
        <span className="coa-pagination-info">{pageSize ? <>Page {page} of {totalPages} · </> : null}{filtered.length.toLocaleString('en-IN')} row{filtered.length === 1 ? '' : 's'}</span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1}>«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>‹</button>
          <button className="coa-pg-btn active">{page}</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>›</button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages}>»</button>
        </div>
      </div>}

      {menu && (() => {
        const c = cols.find(x => x.key === menu.key)
        if (!c) return null
        return createPortal(
          <ColumnMenu col={c} x={menu.x} y={menu.y} rows={filteredExcept(c.key)} filter={filters[c.key]}
            sortDir={sort?.key === c.key ? sort.dir : null}
            onSort={dir => { setSort({ key: c.key, dir }); setMenu(null) }}
            onApply={f => { setFilters(prev => { const next = { ...prev }; if (active(f)) next[c.key] = f; else delete next[c.key]; return next }); setMenu(null) }}
            onClose={() => setMenu(null)}/>, document.body)
      })()}
    </div>
  )
}

/** The Excel-style menu of one column: sort, then its filter */
function ColumnMenu({ col, x, y, rows, filter, sortDir, onSort, onApply, onClose }: {
  col: Col; x: number; y: number; rows: Row[]; filter?: ColFilter; sortDir: 1 | -1 | null
  onSort: (dir: 1 | -1) => void; onApply: (f: ColFilter) => void; onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [q, setQ] = useState('')
  // Values present (with how many rows have each), blanks last
  const values = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of rows) { const s = show(col, r) || BLANK; m.set(s, (m.get(s) ?? 0) + 1) }
    // values chosen earlier that no row has now stay listed, so they can be unticked
    for (const v of filter?.values ?? []) if (!m.has(v)) m.set(v, 0)
    const list = [...m.entries()]
    list.sort(([a], [b]) => a === BLANK ? 1 : b === BLANK ? -1
      : isNumeric(col.kind) ? n(a.replace(/[₹,%]/g, '').replace('−', '-')) - n(b.replace(/[₹,%]/g, '').replace('−', '-')) : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    return list
  }, [rows, col, filter])
  const [checked, setChecked] = useState<Set<string>>(() => new Set(filter?.values ?? values.map(([v]) => v)))
  const [min, setMin] = useState(filter?.min ?? '')
  const [max, setMax] = useState(filter?.max ?? '')
  const [from, setFrom] = useState(filter?.from ?? '')
  const [to, setTo] = useState(filter?.to ?? '')
  const shown = values.filter(([v]) => !q || v.toLowerCase().includes(q.toLowerCase()))
  const allShown = shown.every(([v]) => checked.has(v))

  useEffect(() => {
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const t = window.setTimeout(() => document.addEventListener('mousedown', away), 0)
    document.addEventListener('keydown', esc)
    return () => { window.clearTimeout(t); document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [onClose])

  const apply = () => {
    // A search in the list applies to the ticked values it shows (as in Excel)
    const pick = q ? new Set(shown.map(([v]) => v).filter(v => checked.has(v))) : checked
    const everything = !q && values.every(([v]) => checked.has(v))
    onApply({
      values: everything ? undefined : pick,
      ...(isNumeric(col.kind) ? { min: min.trim(), max: max.trim() } : {}),
      ...(col.kind === 'date' ? { from, to } : {}),
    })
  }
  // Keep the whole menu on screen: move it up when it would run past the bottom
  useLayoutEffect(() => {
    const el = ref.current
    if (el) el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8))}px`
  }, [y])

  return (
    <div ref={ref} className="dx-pop dx-menu" style={{ left: x, top: y }} role="dialog" aria-label={`${col.label} filter`}>
      <div className="dx-menu-title">{col.label}</div>
      <button className={`dx-menu-item${sortDir === 1 ? ' on' : ''}`} onClick={() => onSort(1)}><ArrowDownAZ size={14}/> Sort {isNumeric(col.kind) ? 'smallest to largest' : col.kind === 'date' ? 'oldest to newest' : 'A to Z'}</button>
      <button className={`dx-menu-item${sortDir === -1 ? ' on' : ''}`} onClick={() => onSort(-1)}><ArrowUpZA size={14}/> Sort {isNumeric(col.kind) ? 'largest to smallest' : col.kind === 'date' ? 'newest to oldest' : 'Z to A'}</button>
      <div className="dx-sep"/>
      {isNumeric(col.kind) && (
        <div className="dx-range">
          <label>From<input className="coa-input" type="number" inputMode="decimal" value={min} onChange={e => setMin(e.target.value)} placeholder="Min"/></label>
          <label>To<input className="coa-input" type="number" inputMode="decimal" value={max} onChange={e => setMax(e.target.value)} placeholder="Max"/></label>
        </div>
      )}
      {col.kind === 'date' && (
        <div className="dx-range">
          <label>From<input className="coa-input" type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)}/></label>
          <label>To<input className="coa-input" type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)}/></label>
        </div>
      )}
      <div className="coa-search-wrap dx-menu-search">
        <Search size={13} className="coa-search-icon"/>
        <input className="coa-search" placeholder="Search values…" value={q} onChange={e => setQ(e.target.value)} autoFocus={!isNumeric(col.kind) && col.kind !== 'date'}/>
      </div>
      <div className="dx-list dx-values">
        <label className="dx-check dx-check-all">
          <input type="checkbox" checked={allShown && shown.length > 0}
            onChange={() => setChecked(prev => { const s = new Set(prev); for (const [v] of shown) { if (allShown) s.delete(v); else s.add(v) } return s })}/>
          <span>(Select all{q ? ' shown' : ''})</span>
        </label>
        {shown.slice(0, 1000).map(([v, count]) => (
          <label key={v} className="dx-check">
            <input type="checkbox" checked={checked.has(v)} onChange={() => setChecked(prev => { const s = new Set(prev); if (s.has(v)) s.delete(v); else s.add(v); return s })}/>
            <span className={v === BLANK ? 'dx-blank' : ''}>{v}</span>
            <em>{count}</em>
          </label>
        ))}
        {shown.length > 1000 && <div className="dx-more">{shown.length - 1000} more — search to narrow the list</div>}
        {!shown.length && <div className="dx-more">No values match.</div>}
      </div>
      <div className="dx-menu-foot">
        <button className="dx-link" onClick={() => onApply({})}>Clear filter</button>
        <span style={{ flex: 1 }}/>
        <button className="coa-btn-outline" onClick={onClose}>Cancel</button>
        <button className="coa-btn-primary" onClick={apply} disabled={!(q ? shown.some(([v]) => checked.has(v)) : checked.size > 0)}>OK</button>
      </div>
    </div>
  )
}
