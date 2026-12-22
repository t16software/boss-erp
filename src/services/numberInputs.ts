/**
 * Number boxes everywhere: typing 1 into a box that shows 0 gives 1, not "01".
 *   - on focus, a box showing 0 has the 0 selected, so the first digit replaces it
 *   - while typing, leading zeros go: "01" → "1", "007" → "7", "00.5" → "0.5" ("0." and "0.5" stay)
 * Applies to <input type="number"> and text boxes with inputmode="decimal" / "numeric".
 * The value is set through the native setter, so React still sees the change and the form's onChange gets "1".
 */
const isNumberBox = (t: EventTarget | null): t is HTMLInputElement =>
  t instanceof HTMLInputElement && !t.readOnly && !t.disabled &&
  (t.type === 'number' || t.inputMode === 'decimal' || t.inputMode === 'numeric')

const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!

/** "01" → "1", "-007" → "-7", "00.5" → "0.5"; anything else as it is */
export function trimLeadingZeros(v: string): string {
  const m = /^(-?)0+(?=\d)(.*)$/.exec(v)
  return m ? `${m[1]}${m[2]}` : v
}

let installed = false
export function installNumberInputFix() {
  if (installed || typeof document === 'undefined') return
  installed = true
  // Capture phase: runs before React reads the value
  document.addEventListener('input', e => {
    const el = e.target
    if (!isNumberBox(el)) return
    const fixed = trimLeadingZeros(el.value)
    if (fixed === el.value) return
    setNative.call(el, fixed)
    if (el.type !== 'number') { try { el.setSelectionRange(fixed.length, fixed.length) } catch { /* not a text box */ } }
  }, true)
  document.addEventListener('focusin', e => {
    const el = e.target
    if (!isNumberBox(el) || !/^-?0(\.0*)?$/.test(el.value)) return
    // After the browser places the caret
    requestAnimationFrame(() => { try { el.select() } catch { /* not selectable */ } })
  }, true)
}
