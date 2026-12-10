/** Number formats and helpers shared by overview pages (components are in dashboardParts.tsx) */
export const num  = (v: unknown) => Number(v) || 0
export const fmt  = (v: unknown) => num(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fmtN = (v: unknown) => num(v).toLocaleString('en-IN')

/** Compact rupee for headline numbers: ₹1.2L, ₹3.4Cr */
export function fmtShort(v: number) {
  const a = Math.abs(v), sign = v < 0 ? '-' : ''
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)}Cr`
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)}L`
  return `${sign}₹${fmt(a)}`
}

export function pctChange(cur: number, prev: number): number | null {
  if (prev === 0) return cur === 0 ? 0 : null
  return ((cur - prev) / Math.abs(prev)) * 100
}

export const rupeeTooltip = (v: unknown) => [`₹${typeof v === 'number' ? v.toLocaleString('en-IN') : v}`, undefined] as [string, undefined]
