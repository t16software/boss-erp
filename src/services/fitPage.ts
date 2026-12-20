/**
 * Fit an A4 page (794 px wide at 96 dpi) to its container on narrow screens: the container gets data-fit and
 * --fit (≤ 1); CSS scales its page with `zoom` ([data-fit] rules in App.css). Printing and emailed copies use the
 * page at full size (the print rules reset it; email copies don't carry the container).
 */
import { useEffect, type RefObject } from 'react'

export const A4_PX = 794

export function useFitPage(ref: RefObject<HTMLElement | null>, pageWidth = A4_PX, gutter = 4) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.dataset.fit = ''
    const apply = () => {
      const cs = getComputedStyle(el)
      const room = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - gutter
      const fit = Math.min(1, Math.max(0.3, room / pageWidth))
      el.style.setProperty('--fit', fit.toFixed(4))
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => { ro.disconnect(); delete el.dataset.fit; el.style.removeProperty('--fit') }
  }, [ref, pageWidth, gutter])
}

/**
 * Print one document page on its own A4 page with no margins: a copy of the page is put on <body>, the app is
 * hidden (body.pdf-printing rules in App.css) — so the browser has no margin to print its date / address in,
 * a long document flows onto the next pages, and the on-screen scaling doesn't apply. The title names the PDF.
 */
export function printPage(page: HTMLElement | null, title: string) {
  if (!page) return
  const copy = document.createElement('div')
  copy.className = 'pdf-print-copy'
  copy.appendChild(page.cloneNode(true))
  document.body.appendChild(copy)
  document.body.classList.add('pdf-printing')
  const prevTitle = document.title
  document.title = title
  let done = false
  const cleanup = () => {
    if (done) return
    done = true
    document.title = prevTitle
    document.body.classList.remove('pdf-printing')
    copy.remove()
  }
  window.addEventListener('afterprint', cleanup, { once: true })
  window.print()
  // Browsers whose print() doesn't wait (some phones) still get the copy for the dialog; tidy up afterwards
  window.setTimeout(cleanup, 60_000)
}
