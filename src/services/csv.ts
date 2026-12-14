// ─── CSV export helpers ───────────────────────────────────────────────────────
// Every exported cell goes through csvCell: it is quoted when it holds a comma, quote or line
// break, and text that a spreadsheet would run as a formula (=, +, -, @ at the start — e.g. a
// customer named "=HYPERLINK(…)") gets a leading ' so Excel / Sheets show it as plain text.
// Negative numbers ("-120.50") are left as they are.

const FORMULA_START = /^[=+\-@\t\r]/
const NUMBER = /^[+-]?\d[\d,]*(\.\d+)?$/

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  let s = String(v)
  if (typeof v === 'string' && FORMULA_START.test(s) && !NUMBER.test(s)) s = `'${s}`
  return /[",\r\n']/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const csvRow = (cells: readonly unknown[]): string => cells.map(csvCell).join(',')
