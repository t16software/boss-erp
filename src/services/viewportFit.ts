/**
 * Phones: the page always fits the screen after a form.
 *
 * Fields are 16px on touch screens (index.css), so iPhone Safari no longer zooms in when one is tapped.
 * If the page is still zoomed in when the user leaves a field (an older page, a pinch while typing),
 * it is brought back to the full width; and a page left shifted sideways is put straight. Pinch-to-zoom
 * itself stays allowed — the limit is lifted again a moment later.
 */
let installed = false

function isField(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable
}

/** Zoom back out to the page width (iOS honours maximum-scale for this) */
function fitToScreen() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  const zoomed = (window.visualViewport?.scale ?? 1) > 1.01
  if (meta && zoomed) {
    const base = meta.content
    meta.content = `${base.replace(/,\s*maximum-scale=[^,]*/g, '')}, maximum-scale=1`
    window.setTimeout(() => { meta.content = base }, 400)
  }
  if (window.scrollX !== 0) window.scrollTo(0, window.scrollY)
}

export function installViewportFit() {
  if (installed || typeof window === 'undefined') return
  installed = true
  // Only touch devices zoom into fields
  if (!window.matchMedia?.('(pointer: coarse)').matches) return
  let timer: number | undefined
  document.addEventListener('focusout', e => {
    if (!isField(e.target as Element)) return
    window.clearTimeout(timer)
    // Moving to the next field keeps the keyboard up — only fit once no field has focus
    timer = window.setTimeout(() => { if (!isField(document.activeElement)) fitToScreen() }, 250)
  }, true)
  window.addEventListener('orientationchange', () => window.setTimeout(fitToScreen, 300))
}
