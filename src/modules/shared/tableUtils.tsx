import { useState } from 'react'
import { ArrowUp, ArrowDown, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react'

// ── Types ────────────────────────────────────────────────────────────────────

export type SortDir = 'asc' | 'desc'
export type SortState<K extends string> = { col: K | null; dir: SortDir }

export const PAGE_SIZES = [10, 25, 50, 100] as const
export type PageSize = (typeof PAGE_SIZES)[number]

// ── Rows per page (every paginated table) ───────────────────────────────────
// The choice is remembered in the browser and applies to all tables.
const ROWS_KEY = 'boss_rows_per_page'
function storedRows(fallback: number): number {
  try {
    const n = Number(localStorage.getItem(ROWS_KEY))
    return (PAGE_SIZES as readonly number[]).includes(n) ? n : fallback
  } catch { return fallback }
}

/** Rows-per-page state for a table (remembered across tables and visits) */
export function usePageSize(fallback = 10): [number, (n: number) => void] {
  const [size, setSize] = useState(() => storedRows(fallback))
  const set = (n: number) => {
    setSize(n)
    try { localStorage.setItem(ROWS_KEY, String(n)) } catch { /* private mode */ }
  }
  return [size, set]
}

/** Standard "Rows: [10 ▾]" control shown at the start of a table's pagination bar */
export function RowsSelect({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
      <span className="coa-pg-size-label">Rows:</span>
      <select className="coa-pg-size" value={value} onChange={e => onChange(Number(e.target.value))} aria-label="Rows per page">
        {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
      </select>
    </div>
  )
}

/** Standard pager bar: Rows selector, "Page x of y · n records", page buttons */
export function TablePager({ page, pageSize, count, noun = 'record', onPage, onPageSize }: {
  page: number; pageSize: number; count: number; noun?: string
  onPage: (p: number) => void; onPageSize: (n: number) => void
}) {
  const total = Math.max(1, Math.ceil(count / pageSize))
  return (
    <div className="coa-pagination">
      <RowsSelect value={pageSize} onChange={n => { onPageSize(n); onPage(1) }}/>
      <span className="coa-pagination-info">Page {page} of {total} · {count} {noun}{count !== 1 ? 's' : ''}</span>
      <div className="coa-pagination-controls">
        <button className="coa-pg-btn" onClick={() => onPage(1)} disabled={page === 1} title="First">«</button>
        <button className="coa-pg-btn" onClick={() => onPage(Math.max(1, page - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
        {pageNums(page, total).map((n, i) => n === '…'
          ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
          : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => onPage(n)}>{n}</button>)}
        <button className="coa-pg-btn" onClick={() => onPage(Math.min(total, page + 1))} disabled={page === total}><ChevronRight size={14}/></button>
        <button className="coa-pg-btn" onClick={() => onPage(total)} disabled={page === total} title="Last">»</button>
      </div>
    </div>
  )
}

/**
 * Client-side paging for a list table: returns the rows of the current page and the
 * standard pager bar to render under the table. Goes back to page 1 when the list
 * changes length (a filter or search was applied).
 */
export function usePagedRows<T>(rows: T[], noun = 'record'): { paged: T[]; pager: React.ReactNode } {
  const [pageSize, setPageSize] = usePageSize()
  const [page, setPage] = useState(1)
  const [seen, setSeen] = useState(rows.length)
  if (seen !== rows.length) { setSeen(rows.length); setPage(1) }
  const total = Math.max(1, Math.ceil(rows.length / pageSize))
  const cur = Math.min(page, total)
  return {
    paged: rows.slice((cur - 1) * pageSize, cur * pageSize),
    pager: <TablePager page={cur} pageSize={pageSize} count={rows.length} noun={noun} onPage={setPage} onPageSize={setPageSize}/>,
  }
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useTableSort<K extends string>(
  defaultCol: K | null = null,
  defaultDir: SortDir = 'desc',
) {
  const [sort, setSort] = useState<SortState<K>>({ col: defaultCol, dir: defaultDir })

  const onSort = (col: K) =>
    setSort(prev => {
      if (prev.col !== col) return { col, dir: 'asc' }
      if (prev.dir === 'asc') return { col, dir: 'desc' }
      return { col: null, dir: defaultDir }
    })

  return { sort, onSort }
}

/** Generic sorter — numbers by value, everything else by locale string */
export function applySortFilter<T>(
  arr: T[],
  sort: SortState<string>,
  defaultSort?: (a: T, b: T) => number,
): T[] {
  if (!sort.col) return defaultSort ? [...arr].sort(defaultSort) : arr
  const col = sort.col
  const mult = sort.dir === 'asc' ? 1 : -1
  return [...arr].sort((a, b) => {
    const av = (a as Record<string, unknown>)[col]
    const bv = (b as Record<string, unknown>)[col]
    if (av == null && bv == null) return 0
    if (av == null) return mult
    if (bv == null) return -mult
    if (typeof av === 'number' && typeof bv === 'number') return mult * (av - bv)
    return mult * String(av).localeCompare(String(bv), 'en-IN', { numeric: true, sensitivity: 'base' })
  })
}

// ── SortTh Component ─────────────────────────────────────────────────────────

type SortThProps<K extends string> = {
  col: K
  label: React.ReactNode
  sort: SortState<K>
  onSort: (col: K) => void
  style?: React.CSSProperties
  className?: string
  align?: 'left' | 'center' | 'right'
}

export function SortTh<K extends string>({
  col, label, sort, onSort, style, className = '', align = 'left',
}: SortThProps<K>) {
  const active = sort.col === col
  return (
    <th
      className={`sort-th ${active ? 'sort-th-active' : ''} ${className}`}
      style={{ textAlign: align, ...style }}
      onClick={() => onSort(col)}
    >
      <span className="sort-th-inner" style={{ justifyContent: align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start' }}>
        <span>{label}</span>
        <span className={`sort-icon ${active ? 'sort-icon-active' : ''}`}>
          {active
            ? sort.dir === 'asc'
              ? <ArrowUp size={11} />
              : <ArrowDown size={11} />
            : <ArrowUpDown size={10} />
          }
        </span>
      </span>
    </th>
  )
}

// ── Pagination Helpers ───────────────────────────────────────────────────────

export function pageNums(cur: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const left = Math.max(2, cur - 1), right = Math.min(total - 1, cur + 1)
  const pages: (number | '…')[] = [1]
  if (left > 2) pages.push('…')
  for (let i = left; i <= right; i++) pages.push(i)
  if (right < total - 1) pages.push('…')
  pages.push(total)
  return pages
}
