/** Fiscal years run April → March (e.g. '2025-26' = 1 Apr 2025 – 31 Mar 2026) */
const FIRST_FY_START = 2025

export const fyLabel = (startYear: number) => `${startYear}-${String(startYear + 1).slice(-2)}`

/** Start year of the fiscal year today falls in */
export function currentFyStart(today = new Date()): number {
  return today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1
}

/**
 * Fiscal years to choose from: 2025-26 up to next year (grows by itself each April).
 * A saved year outside that range is kept in the list so it never shows blank.
 */
export function fiscalYearOptions(selected?: string, today = new Date()): string[] {
  const last = currentFyStart(today) + 1
  const out: string[] = []
  for (let y = FIRST_FY_START; y <= last; y++) out.push(fyLabel(y))
  if (selected && !out.includes(selected)) out.unshift(selected)
  return out
}
