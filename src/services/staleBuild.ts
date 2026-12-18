/**
 * After a deploy, a page opened on the previous version asks for code files (hashed chunks such as
 * AssistantPanel-BU2WIS6K.js) that the new build no longer has. Instead of an error, reload once to
 * pick up the new version. A short guard stops a reload loop if the file is missing for another reason.
 */
import { hardReload } from './appUpdate'

const KEY = 'boss.staleReloadAt'
const GUARD_MS = 30_000

/** A code file of an older build that is no longer on the server */
export function isStaleChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '')
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError|Loading chunk \S+ failed/i.test(msg)
}

/** Reload to the new version — at most once every 30 s; returns false when it just did */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0)
    if (Date.now() - last < GUARD_MS) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch { /* storage unavailable — still reload once */ }
  hardReload()   // from a fresh address, so a cached copy of the old page can't come back
  return true
}

/** Catch failed chunk loads anywhere (Vite's preload, lazy pages, other dynamic imports) */
export function installStaleBuildRecovery() {
  window.addEventListener('vite:preloadError', e => { if (reloadForNewVersion()) e.preventDefault() })
  window.addEventListener('unhandledrejection', e => { if (isStaleChunkError(e.reason) && reloadForNewVersion()) e.preventDefault() })
}
