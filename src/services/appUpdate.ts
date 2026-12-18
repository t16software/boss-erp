/**
 * Keeps the app on the latest deploy — also the installed app (Home Screen / PWA), which has no hard refresh:
 * a cached page there keeps loading the old build even after closing the app or pulling to refresh.
 *
 * Each build publishes /version.json with its id (vite.config.ts). The app reads it — never from a cache —
 * when it opens, when it comes back to the screen, and every 10 minutes. On a newer build:
 *   just opened, or back after 30 min away  → it moves to the new version straight away
 *   in use (or back after a short switch)   → a bar offers "Update" (a form being filled in is not lost)
 * Moving loads the page from a one-off address, so no cache (phone, proxy) can hand back the old one.
 */
const BUILD = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'
const PARAM = '_v'
const CHECK_EVERY = 10 * 60_000
const QUIET_MS = 20_000          // an update found this soon after opening applies at once
const AWAY_MS = 30 * 60_000      // back on screen after this long: nothing in progress is assumed
let hiddenAt = 0
const startedAt = Date.now()
let installed = false
let lastCheck = 0
let shownFor = ''

const TRIED_KEY = 'boss.updateTried'
/** The build we already reloaded for — if the page is still older, don't loop: offer the bar instead */
const triedBuild = () => { try { return sessionStorage.getItem(TRIED_KEY) ?? '' } catch { return '' } }

/** Load the app again, from an address no cache has seen (the marker is removed again on start-up) */
export function hardReload(build = String(Date.now())) {
  try { sessionStorage.setItem(TRIED_KEY, build) } catch { /* private mode */ }
  const url = new URL(window.location.href)
  url.searchParams.set(PARAM, build)
  window.location.replace(url.toString())
}

/** Remove the one-off marker from the address bar after such a reload */
function tidyAddress() {
  const url = new URL(window.location.href)
  if (!url.searchParams.has(PARAM)) return
  url.searchParams.delete(PARAM)
  window.history.replaceState(window.history.state, '', url.pathname + (url.search ? url.search : '') + url.hash)
}

async function latestBuild(): Promise<string | null> {
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', headers: { 'Cache-Control': 'no-cache' } })
    if (!r.ok) return null
    const v = await r.json() as { build?: unknown }
    return typeof v.build === 'string' ? v.build : null
  } catch { return null }   // offline / not deployed with a version file — nothing to do
}

function showBar(build: string) {
  if (shownFor === build || document.getElementById('app-update-bar')) return
  shownFor = build
  const bar = document.createElement('div')
  bar.id = 'app-update-bar'
  bar.className = 'app-update-bar'
  bar.setAttribute('role', 'status')
  bar.innerHTML = '<span>A new version of BOSS is available.</span>'
  const later = document.createElement('button')
  later.type = 'button'; later.className = 'app-update-later'; later.textContent = 'Later'
  later.onclick = () => bar.remove()
  const now = document.createElement('button')
  now.type = 'button'; now.className = 'app-update-now'; now.textContent = 'Update'
  now.onclick = () => hardReload(build)
  bar.append(later, now)
  document.body.appendChild(bar)
}

async function check(reason: 'start' | 'resume' | 'timer') {
  if (Date.now() - lastCheck < 30_000 && reason !== 'start') return
  lastCheck = Date.now()
  const latest = await latestBuild()
  if (!latest || latest === BUILD) return
  // Just opened, or back after a long time away: nothing is being typed — move now
  const fresh = reason === 'start' && Date.now() - startedAt < QUIET_MS
  const longAway = reason === 'resume' && hiddenAt > 0 && Date.now() - hiddenAt >= AWAY_MS
  if ((fresh || longAway) && triedBuild() !== latest) { hardReload(latest); return }
  showBar(latest)
}

export function installAppUpdate() {
  if (installed || typeof window === 'undefined') return
  installed = true
  tidyAddress()
  if (!import.meta.env.PROD) return   // the dev server always serves the latest code
  window.setTimeout(() => void check('start'), 1500)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
    void check('resume')
  })
  window.addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) void check('resume') })
  window.setInterval(() => { if (document.visibilityState === 'visible') void check('timer') }, CHECK_EVERY)
}
