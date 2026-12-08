import { useState } from 'react'
import { ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react'

// ── Types ────────────────────────────────────────────────────────────────────

export type SortDir = 'asc' | 'desc'
export type SortState<K extends string> = { col: K | null; dir: SortDir }

export const PAGE_SIZES = [10, 25, 50, 100] as const
export type PageSize = (typeof PAGE_SIZES)[number]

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
