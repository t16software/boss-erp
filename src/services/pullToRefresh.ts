/**
 * Pull down to refresh — in the installed app only (Add to Home Screen / PWA), where there is no browser
 * reload button or pull gesture. In a browser tab the browser's own refresh is left alone.
 *
 * Pulling down from the top of the page shows a round indicator; letting go past the line reloads the app
 * (the sign-in is kept). Not started where a reload would lose work: an open popup or form, a field being
 * typed in, a list that is scrolled down, or the POS register (the bill in progress).
 */
import { hardReload } from './appUpdate'

let installed = false

const THRESHOLD = 72     // pull (px, after resistance) that refreshes on release
const MAX_PULL = 110
/** Places a pull never starts from: popups / forms over the page, and the POS register */
const BLOCKERS = '[role="dialog"], [aria-modal="true"], .coa-modal-overlay, .pos-pay-overlay, .pos-shell, [data-no-pull-refresh]'

export function isInstalledApp(): boolean {
  if (typeof window === 'undefined') return false
  const standalone = ['standalone', 'fullscreen', 'minimal-ui'].some(m => window.matchMedia?.(`(display-mode: ${m})`).matches)
  return standalone || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

function isField(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable
}

/** Is the page, and every scrolling box under the finger, at its top? */
function atTop(target: Element): boolean {
  if ((document.scrollingElement?.scrollTop ?? window.scrollY) > 0) return false
  for (let el: Element | null = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const oy = getComputedStyle(el).overflowY
    if ((oy === 'auto' || oy === 'scroll') && el.scrollTop > 0) return false
  }
  return true
}

/** A popup / form is open anywhere on the page */
const somethingOpen = () => !!document.querySelector(BLOCKERS.replace(', .pos-shell', '').replace(', [data-no-pull-refresh]', ''))

function makeIndicator(): HTMLDivElement {
  const el = document.createElement('div')
  el.className = 'ptr-indicator'
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg>'
  document.body.appendChild(el)
  return el
}

export function installPullToRefresh() {
  if (installed || typeof window === 'undefined') return
  installed = true
  if (!isInstalledApp() || !window.matchMedia?.('(pointer: coarse)').matches) return

  let indicator: HTMLDivElement | null = null
  let startX = 0, startY = 0, pull = 0
  let tracking = false, pulling = false, refreshing = false

  const show = (dist: number) => {
    indicator ??= makeIndicator()
    const ready = dist >= THRESHOLD
    indicator.style.transition = 'none'
    indicator.style.opacity = String(Math.min(1, dist / 40))
    indicator.style.transform = `translate(-50%, ${dist - 48}px) rotate(${dist * 3}deg)`
    indicator.classList.toggle('ptr-ready', ready)
  }
  const hide = () => {
    if (!indicator) return
    indicator.style.transition = 'transform .2s ease, opacity .2s ease'
    indicator.style.transform = 'translate(-50%, -48px)'
    indicator.style.opacity = '0'
    indicator.classList.remove('ptr-ready')
  }

  document.addEventListener('touchstart', e => {
    tracking = pulling = false
    pull = 0
    if (refreshing || e.touches.length !== 1) return
    const target = e.target as Element
    if (isField(target) || isField(document.activeElement) || target.closest?.(BLOCKERS) || somethingOpen() || !atTop(target)) return
    startX = e.touches[0].clientX
    startY = e.touches[0].clientY
    tracking = true
  }, { passive: true })

  document.addEventListener('touchmove', e => {
    if (!tracking) return
    const dx = e.touches[0].clientX - startX, dy = e.touches[0].clientY - startY
    if (!pulling) {
      // A sideways swipe, or a push up, isn't a pull
      if (dy < 8 || Math.abs(dx) > dy) { if (Math.abs(dx) > 10 || dy < -4) tracking = false; return }
      pulling = true
    }
    // Resistance: the indicator follows at half speed, up to a limit
    pull = Math.min(MAX_PULL, Math.max(0, dy * 0.5))
    if (pull > 0 && e.cancelable) e.preventDefault()   // no page bounce while pulling
    show(pull)
  }, { passive: false })

  const end = () => {
    if (!tracking) return
    tracking = false
    if (!pulling) return
    pulling = false
    if (pull >= THRESHOLD && indicator) {
      refreshing = true
      indicator.style.transition = 'transform .2s ease'
      indicator.style.transform = `translate(-50%, ${THRESHOLD - 48}px)`
      indicator.classList.add('ptr-spinning')
      window.setTimeout(() => hardReload(), 250)   // fresh page — a cached copy can't come back
    } else hide()
    pull = 0
  }
  document.addEventListener('touchend', end, { passive: true })
  document.addEventListener('touchcancel', () => { tracking = pulling = false; pull = 0; hide() }, { passive: true })
}
