/** Data explorer: column types and how values read — shared by the sheet and the chart view */
export type Row = Record<string, unknown>
export type Kind = 'text' | 'enum' | 'num' | 'money' | 'pct' | 'date'
export type Col = { key: string; label: string; kind: Kind; get: (r: Row) => unknown; sum?: boolean; hidden?: boolean }
export type Dataset = 'products' | 'customers'
export type ColFilter = { values?: Set<string>; min?: string; max?: string; from?: string; to?: string }

export const BLANK = '(Blanks)'
export const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
export const inr = (v: number) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** ₹ amount with the minus in front (−₹42.00, not ₹-42.00) */
export const money = (v: number) => `${v < 0 ? '−' : ''}₹${inr(Math.abs(v))}`
/** The calendar date in the user's own time zone (a timestamp from the server is UTC: 20:00Z on the 17th is the 18th in India) */
export const dateOnly = (v: unknown): string => {
  if (typeof v !== 'string' || !v) return ''
  if (!v.includes('T')) return v.slice(0, 10)
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return v.slice(0, 10)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const fmtDate = (d: string) => d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : ''

/** How a cell reads (also what the value checklist lists) */
export function show(c: Col, r: Row): string {
  const v = c.get(r)
  if (v === null || v === undefined || v === '') return ''
  if (c.kind === 'money') return money(n(v))
  if (c.kind === 'pct') return `${Number(n(v).toFixed(2))}%`
  if (c.kind === 'num') return n(v).toLocaleString('en-IN')
  if (c.kind === 'date') return fmtDate(dateOnly(v))
  return String(v)
}
export const isNumeric = (k: Kind) => k === 'num' || k === 'money' || k === 'pct'
