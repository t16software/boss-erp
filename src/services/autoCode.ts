/**
 * Codes are filled in for every new record — the user can still type their own (and, once they do, it is kept).
 *   nextInSeries   P001 → P002, WH-01 → WH-02 (the highest number + 1)
 *   codeFromName   "Finance" → FIN, "Casual Leave" → CL, "Human Resources" → HR (unique: FIN2, FIN3 …)
 *   randomCode     DEAL-7K3Q (coupons)
 * Lists on screen may miss deleted records; the server still refuses a code that is taken, and says so.
 */

/** Next code in a PREFIX + number series, e.g. nextInSeries(codes, 'P', 3) → P007 */
export function nextInSeries(codes: Iterable<string>, prefix: string, digits = 3): string {
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}(\\d{1,9})$`, 'i')
  let max = 0
  for (const c of codes) { const m = re.exec(String(c ?? '').trim()); if (m) max = Math.max(max, Number(m[1])) }
  return `${prefix}${String(max + 1).padStart(digits, '0')}`
}

const SKIP = new Set(['AND', 'OF', 'THE', 'FOR', 'TO', 'A', 'AN', '&', 'BRANCH', 'DEPARTMENT', 'DEPT'])

/** A short code from a name: initials of several words, the first letters of one word; unique among `taken` */
export function codeFromName(name: string, taken: Iterable<string> = [], max = 4): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !SKIP.has(w))
  if (!words.length) return ''
  let base = words.length > 1 ? words.map(w => (/^\d+$/.test(w) ? w : w[0])).join('') : words[0].slice(0, 3)
  base = base.slice(0, max)
  const used = new Set([...taken].map(c => String(c ?? '').toUpperCase()))
  if (!used.has(base)) return base
  for (let n = 2; n < 1000; n++) { const c = `${base}${n}`; if (!used.has(c)) return c }
  return base
}

/** A random code for things people type in (coupons): PREFIX-XXXX without look-alike letters */
export function randomCode(prefix = 'DEAL', len = 4): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return `${prefix}-${s}`
}
