/**
 * GSTIN and GST state codes — the same rules as the server's GST engine (server/lib/gst.ts).
 * A GSTIN is 15 characters: state code (2) + PAN (10) + entity number + 'Z' + a check character
 * worked out from the first 14 (GSTN's mod-36 scheme), so most typing mistakes are caught.
 */

/** GST state / UT codes (the first two digits of a GSTIN) */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '25': 'Daman & Diu', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman & Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
  '97': 'Other Territory', '96': 'Other Country',
}
/** States for a picker, by name (codes 25 and 28 are old codes, still valid on old GSTINs) */
export const STATE_OPTIONS = Object.entries(GST_STATES)
  .filter(([c]) => c !== '25' && c !== '28' && c !== '96')
  .map(([code, name]) => ({ code, name }))
  .sort((a, b) => a.name.localeCompare(b.name))

export const stateName = (code: string | null | undefined) => (code && GST_STATES[code]) || ''

const CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
export type GstinStatus = 'none' | 'valid' | 'format' | 'checksum' | 'state'
export const normGstin = (s: unknown) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '')

export function gstinCheckChar(first14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const p = CH.indexOf(first14[i]) * ((i % 2) + 1)
    sum += Math.floor(p / 36) + (p % 36)
  }
  return CH[(36 - (sum % 36)) % 36]
}
export function gstinStatus(raw: unknown): GstinStatus {
  const g = normGstin(raw)
  if (!g) return 'none'
  if (!GSTIN_RE.test(g)) return 'format'
  if (!(g.slice(0, 2) in GST_STATES)) return 'state'
  return gstinCheckChar(g.slice(0, 14)) === g[14] ? 'valid' : 'checksum'
}
/** What is wrong with a GSTIN, in plain words ('' when it is valid or empty) */
export function gstinProblem(raw: unknown): string {
  switch (gstinStatus(raw)) {
    case 'format': return 'A GSTIN is 15 characters, like 33AABCS0001N1ZU.'
    case 'state': return 'The first two digits are not a GST state code.'
    case 'checksum': return 'This GSTIN has a typing mistake (its last character does not match).'
    default: return ''
  }
}
/** The state of a GSTIN ('' when it has none) */
export const stateOfGstin = (raw: unknown) => { const st = gstinStatus(raw); return st === 'none' || st === 'format' ? '' : normGstin(raw).slice(0, 2) }
