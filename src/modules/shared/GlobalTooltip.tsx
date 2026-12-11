/**
 * App-wide tooltips: any element's `title` is shown as a styled tooltip instead of the browser's
 * plain hint box. The title is moved to data-tip on first hover/focus (so the native box never
 * appears) and kept as aria-label when the element has no other accessible name.
 * When `enabled` is false (user menu → Tooltips off) nothing is shown at all.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type Tip = { text: string; x: number; y: number; below: boolean; right?: boolean }

const SHOW_DELAY = 350
const GAP = 8

/** Take over an element's title: data-tip holds the text from now on */
function adoptTitle(el: Element) {
  const t = el.getAttribute('title')
  if (!t) return
  el.setAttribute('data-tip', t)
  el.removeAttribute('title')
  const hasName = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || (el.textContent ?? '').trim()
  if (!hasName) el.setAttribute('aria-label', t)
}

/** Nearest element (self or ancestor) that carries a tooltip */
function tipTarget(start: EventTarget | null): Element | null {
  for (let el = start as Element | null; el && el !== document.body; el = el.parentElement) {
    if (!(el instanceof Element)) return null
    if (el.hasAttribute('title')) adoptTitle(el)
    if (el.getAttribute('data-tip')) return el
  }
  return null
}

export default function GlobalTooltip({ enabled }: { enabled: boolean }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const current = useRef<Element | null>(null)
  const enabledRef = useRef(enabled)
  useEffect(() => { enabledRef.current = enabled; if (!enabled) setTip(null) }, [enabled])

  useEffect(() => {
    const hide = () => { window.clearTimeout(timer.current); current.current = null; setTip(null) }
    const show = (el: Element) => {
      const text = el.getAttribute('data-tip') ?? ''
      if (!text || !enabledRef.current || !el.isConnected) return
      // Phones / tablets: a tap fires mouseover + focus but never mouseout, so the label would pop
      // up over whatever the tap opened and stay — touch screens get no hover labels
      if (window.matchMedia('(hover: none)').matches) return
      const r = el.getBoundingClientRect()
      // Beside the collapsed sidebar (icon rail) the label sits to the right of the icon
      if (el.closest('.app-shell.sidebar-collapsed .sidebar')) {
        setTip({ text, x: r.right + GAP + 2, y: r.top + r.height / 2, below: false, right: true }); return
      }
      const below = r.top < 44
      setTip({ text, x: r.left + r.width / 2, y: below ? r.bottom + GAP : r.top - GAP, below })
    }
    const enter = (e: Event) => {
      const el = tipTarget(e.target)          // always adopt titles, even when tooltips are off
      if (!el || el === current.current) return
      window.clearTimeout(timer.current)
      current.current = el
      setTip(null)
      if (enabledRef.current) timer.current = window.setTimeout(() => show(el), SHOW_DELAY)
    }
    const leave = (e: MouseEvent) => {
      const el = current.current
      if (el && (!e.relatedTarget || !el.contains(e.relatedTarget as Node))) hide()
    }
    const blur = (e: FocusEvent) => { if (current.current && e.target === current.current) hide() }
    document.addEventListener('mouseover', enter, true)
    document.addEventListener('focusin', enter, true)
    document.addEventListener('mouseout', leave, true)
    document.addEventListener('focusout', blur, true)
    document.addEventListener('mousedown', hide, true)
    document.addEventListener('keydown', hide, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('blur', hide)
    return () => {
      window.clearTimeout(timer.current)
      document.removeEventListener('mouseover', enter, true)
      document.removeEventListener('focusin', enter, true)
      document.removeEventListener('mouseout', leave, true)
      document.removeEventListener('focusout', blur, true)
      document.removeEventListener('mousedown', hide, true)
      document.removeEventListener('keydown', hide, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('blur', hide)
    }
  }, [])

  // Keep the bubble inside the window
  const bubble = useRef<HTMLDivElement>(null)
  const [shift, setShift] = useState(0)
  useEffect(() => {
    if (!tip || !bubble.current || tip.right) { setShift(0); return }
    const w = bubble.current.offsetWidth
    const left = tip.x - w / 2, right = tip.x + w / 2
    setShift(left < 8 ? 8 - left : right > window.innerWidth - 8 ? window.innerWidth - 8 - right : 0)
  }, [tip])

  if (!tip) return null
  return createPortal(
    <div ref={bubble} role="tooltip" className={`app-tooltip${tip.right ? ' right' : tip.below ? ' below' : ''}`}
      style={{ left: tip.x + shift, top: tip.y, ['--arrow-shift' as string]: `${-shift}px` }}>
      {tip.text}
    </div>,
    document.body,
  )
}
