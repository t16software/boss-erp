/**
 * Today's date as 'YYYY-MM-DD' in the user's own time zone.
 * Use this instead of new Date().toISOString().slice(0, 10), which is the UTC date —
 * in India that is still "yesterday" until 5:30 am, so early-morning documents got the wrong date.
 */
export function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
