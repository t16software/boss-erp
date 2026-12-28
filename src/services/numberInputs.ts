/**
 * Number boxes everywhere: typing 1 into a box that shows 0 gives 1, not "01".
 *   - on focus, a box showing 0 has the 0 selected, so the first digit replaces it
 *   - while typing, leading zeros go: "01" → "1", "007" → "7", "00.5" → "0.5" ("0." and "0.5" stay)
 * Applies to <input type="number"> and text boxes with inputmode="decimal" / "numeric".
 * Money boxes (price, rate, cost, amount, ₹ …) take at most 2 decimals — paise, never 99.98856966.
 * With whole-rupee prices on (Finance & Tax), price boxes also round to whole rupees when left.
 * Quantities of counted units (Nos, Pcs, Box …, marked data-whole by services/units.ts) round to whole numbers when left.
 * The value is set through the native setter, so React still sees the change and the form's onChange gets "1".
 */
// A box holding a code made of digits (an email code, autocomplete="one-time-code", or marked data-code) is not
// a number: its leading zeros are part of it ("020575")
const isNumberBox = (t: EventTarget | null): t is HTMLInputElement =>
  t instanceof HTMLInputElement && !t.readOnly && !t.disabled &&
  (t.type === 'number' || t.inputMode === 'decimal' || t.inputMode === 'numeric') &&
  t.autocomplete !== 'one-time-code' && !('code' in t.dataset)

const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!

/** "01" → "1", "-007" → "-7", "00.5" → "0.5"; anything else as it is */
export function trimLeadingZeros(v: string): string {
  const m = /^(-?)0+(?=\d)(.*)$/.exec(v)
  return m ? `${m[1]}${m[2]}` : v
}

// ── Whole-rupee prices (Business Control → Finance & Tax) ──
let wholeRupee = false
/** Turned on / off from the organisation's settings (App.tsx) */
export const setWholeRupeePrices = (on: boolean) => { wholeRupee = on }
export const wholeRupeePricesOn = () => wholeRupee

/** What a box is called: its label, aria-label, placeholder, or the table column it sits in */
function nameOf(el: HTMLInputElement): string {
  const label = el.closest('label')
  const own = label ? [...label.childNodes].filter(n => n.nodeType === Node.TEXT_NODE || (n instanceof HTMLElement && !n.querySelector('input, select, textarea') && n.tagName !== 'INPUT')).map(n => n.textContent).join(' ') : ''
  const td = el.closest('td')
  let col = ''
  if (td) {
    const table = td.closest('table'), idx = [...(td.parentElement?.children ?? [])].indexOf(td)
    col = table?.querySelector('thead tr')?.children[idx]?.textContent ?? ''
  }
  return [own, el.getAttribute('aria-label'), el.placeholder, el.name, col].filter(Boolean).join(' ')
}
/** A money box (price, rate, cost, amount, ₹ …) — not GST / tax / discount %, quantities or percentages */
export const isPriceBox = (el: HTMLInputElement) => {
  const n = nameOf(el)
  return /price|rate|cost|amount|mrp|₹|rs\.?\b|value|tender/i.test(n) && !/%|gst|tax|disc|qty|quantity|percent|days|hours|weight|rate slab/i.test(n)
}

let installed = false
export function installNumberInputFix() {
  if (installed || typeof document === 'undefined') return
  installed = true
  // Capture phase: runs before React reads the value
  document.addEventListener('input', e => {
    const el = e.target
    if (!isNumberBox(el)) return
    let fixed = trimLeadingZeros(el.value)
    // Money boxes: paise only — at most 2 decimals (99.98856966 → 99.98 as it is typed)
    if (/\.\d{3,}$/.test(fixed) && (isPriceBox(el) || el.step === '0.01')) fixed = fixed.replace(/(\.\d{2})\d+$/, '$1')
    if (fixed === el.value) return
    setNative.call(el, fixed)
    if (el.type !== 'number') { try { el.setSelectionRange(fixed.length, fixed.length) } catch { /* not a text box */ } }
  }, true)
  // Whole-rupee prices: a price box rounds as you leave it (199.50 → 200)
  document.addEventListener('change', e => {
    const el = e.target
    if (!wholeRupee || !isNumberBox(el) || el.value === '' || !isPriceBox(el)) return
    const n = Number(el.value)
    if (!Number.isFinite(n) || Number.isInteger(n)) return
    setNative.call(el, String(Math.round(n)))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, true)
  // A counted unit's quantity (Nos, Pcs, Box … — services/units.ts): a whole number as you leave the box (9.5 → 10)
  document.addEventListener('change', e => {
    const el = e.target
    if (!isNumberBox(el) || el.value === '' || !('whole' in el.dataset)) return
    const n = Number(el.value)
    if (!Number.isFinite(n) || Number.isInteger(n)) return
    setNative.call(el, String(Math.round(n)))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, true)
  document.addEventListener('focusin', e => {
    const el = e.target
    if (!isNumberBox(el) || !/^-?0(\.0*)?$/.test(el.value)) return
    // After the browser places the caret
    requestAnimationFrame(() => { try { el.select() } catch { /* not selectable */ } })
  }, true)
}
