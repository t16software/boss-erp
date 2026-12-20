/**
 * Sends browser errors to the platform error log (POST /api/errors/client) so the Super Admin
 * sees what broke for users. Uncaught errors, unhandled promise rejections and React render
 * crashes (ErrorBoundary) are reported; the same message is sent once per page load, at most
 * 25 reports per load, and reporting never throws.
 */
import { getToken } from './api'

const BASE = import.meta.env.VITE_API_BASE_URL ?? '/api'
const sent = new Set<string>()
let count = 0

export type ErrorReport = {
  kind: 'error' | 'unhandledrejection' | 'render'
  message: string
  name?: string
  stack?: string
  source?: string
  line?: number
  column?: number
  component?: string
}

/** Browser noise that is not an app fault */
const IGNORE = [/ResizeObserver loop/i, /^Script error\.?$/i, /Loading chunk \d+ failed/i, /chrome-extension:\/\//i, /AbortError/i]

export function reportError(r: ErrorReport) {
  try {
    const message = (r.message || r.name || 'Unknown error').slice(0, 4000)
    if (IGNORE.some(re => re.test(message) || (r.source && re.test(r.source)))) return
    const key = `${r.kind}|${message}`
    if (sent.has(key) || count >= 25) return
    sent.add(key); count++
    const token = getToken()
    void fetch(`${BASE}/errors/client`, {
      method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ...r, message, url: location.pathname + location.search, release: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '' }),
    }).catch(() => { /* offline — nothing to do */ })
  } catch { /* reporting must never fail the page */ }
}

let installed = false
export function installErrorReporting() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', e => {
    const err = e.error as Error | undefined
    reportError({ kind: 'error', message: err?.message ?? e.message, name: err?.name, stack: err?.stack, source: e.filename, line: e.lineno, column: e.colno })
  })
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason as Error | string | undefined
    reportError(r instanceof Error
      ? { kind: 'unhandledrejection', message: r.message, name: r.name, stack: r.stack }
      : { kind: 'unhandledrejection', message: typeof r === 'string' ? r : JSON.stringify(r ?? null) })
  })
}
