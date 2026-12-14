/**
 * Today's date as 'YYYY-MM-DD' in the user's own time zone.
 * Use this instead of new Date().toISOString().slice(0, 10), which is the UTC date —
 * in India that is still "yesterday" until 5:30 am, so early-morning documents got the wrong date.
 */
export function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ── Date-range filters (From / To) ──────────────────────────────────────────────
// A filter range is never in the future and never backwards: From ≤ To ≤ today, so the
// number of days in it is always positive. Browsers still accept out-of-range typed dates,
// so values are clamped on change as well as limited with min / max.

/** Latest date the From field accepts: the To date if set, else today */
export const fromMax = (to: string): string => (to && to < localToday() ? to : localToday())

/** From value as typed, pulled back to today / the To date */
export function clampFrom(value: string, to: string): string {
  if (!value) return value
  const max = fromMax(to)
  return value > max ? max : value
}

/** To value as typed: not after today, not before the From date */
export function clampTo(value: string, from: string): string {
  if (!value) return value
  const today = localToday()
  if (value > today) return today
  return from && value < from ? from : value
}
