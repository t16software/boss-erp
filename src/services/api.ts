// ─── JWT-aware API Client ──────────────────────────────────────────────────────
// All fetch calls go through here. Token is stored in localStorage under
// TOKEN_KEY. A 401 from the server clears the token and reloads the page
// (forces the user back to the login screen).

const BASE      = import.meta.env.VITE_API_BASE_URL ?? '/api'
const TOKEN_KEY = 'freerp_jwt'
export const TOKEN_STORAGE_KEY = TOKEN_KEY

// ─── API activity ──────────────────────────────────────────────────────────────
// How many API calls are in flight right now (through `api` or a page's own fetch). The start-up
// loader waits for this to reach zero, so the first page appears with its content already loaded.
let inFlight = 0
/** Number of API requests currently in flight */
export const apiInFlight = () => inFlight

/** A save the server accepted: method and the path after /api (e.g. POST /purchase-flow/grns) */
export type ApiChange = { method: string; path: string }
const changeListeners = new Set<(c: ApiChange) => void>()
/**
 * Be told after every successful save (POST / PUT / PATCH / DELETE) — through `api` or a page's own
 * fetch — so data the server changed as a side effect can be re-read. Returns the unsubscribe.
 */
export function onApiChange(fn: (c: ApiChange) => void): () => void {
  changeListeners.add(fn)
  return () => { changeListeners.delete(fn) }
}

if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.includes('/api/')) return nativeFetch(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    inFlight++
    return nativeFetch(input, init)
      .then(res => {
        if (res.ok && method !== 'GET' && method !== 'HEAD' && changeListeners.size) {
          const pathname = new URL(url, window.location.href).pathname
          const change = { method, path: pathname.slice(pathname.indexOf('/api/') + 4) }
          queueMicrotask(() => changeListeners.forEach(fn => { try { fn(change) } catch (e) { console.error(e) } }))
        }
        return res
      })
      .finally(() => { inFlight-- })
  }
}

export const getToken   = (): string   => localStorage.getItem(TOKEN_KEY) ?? ''
export const setToken   = (t: string)  => localStorage.setItem(TOKEN_KEY, t)
export const clearToken = ()           => localStorage.removeItem(TOKEN_KEY)

/** Branch an admin is working in ('' = all branches). Branch users are always limited to their own. */
const BRANCH_KEY = 'boss_working_branch'
export const getWorkingBranch = (): string => { try { return localStorage.getItem(BRANCH_KEY) ?? '' } catch { return '' } }
export const setWorkingBranch = (code: string) => {
  try { if (code) localStorage.setItem(BRANCH_KEY, code); else localStorage.removeItem(BRANCH_KEY) } catch { /* private mode */ }
}

/**
 * What belongs to the person signed in (cleared at sign-out). Kept: this device's settings — POS printer,
 * "keep me signed in", the organisation's look / branding — and each user's own layout choices, which are
 * stored under their user id.
 */
const SESSION_KEYS = [TOKEN_KEY, BRANCH_KEY, 'freerp_plan_upgrade_ctx']
const SESSION_PREFIXES = ['boss_menu_']
/** sessionStorage survives except the stale-build guard (stops a reload loop after a deploy) */
const KEEP_IN_SESSION = ['boss.staleReloadAt']

/** Removes everything of the signed-in person from this browser (storage only — see endSession) */
export function clearSessionData() {
  try {
    for (const k of SESSION_KEYS) localStorage.removeItem(k)
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k && SESSION_PREFIXES.some(p => k.startsWith(p))) localStorage.removeItem(k)
    }
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i)
      if (k && !KEEP_IN_SESSION.includes(k)) sessionStorage.removeItem(k)
    }
  } catch { /* storage blocked */ }
}

/**
 * Sign-out (button, expired session, signed out elsewhere): clear the person's data, then start the app
 * afresh — so nothing kept in memory (POS register and shift, branch, caches, open forms) reaches the
 * next person who signs in on this device.
 */
export function endSession() {
  clearSessionData()
  window.location.replace('/')
}

/** Decode the JWT payload (no signature verification — server validates). */
export function decodeJwt<T = Record<string, unknown>>(token: string): T | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as T
  } catch {
    return null
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = getToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  // Admins work across branches: the branch picked in the top bar limits what they see and
  // where new records go (the server ignores it for branch users)
  const branch = getWorkingBranch()
  if (branch) headers['X-Branch'] = branch

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (res.status === 401) {
    // The login endpoint uses 401 for wrong credentials — surface the server
    // error message so the form can display it instead of reloading the page.
    if (path === '/auth/login') {
      const err = await res.json().catch(() => ({ error: 'Invalid credentials' }))
      throw new Error((err as { error?: string }).error ?? 'Invalid credentials')
    }
    endSession()
    throw new Error('Session expired. Please log in again.')
  }

  if (res.status === 402) {
    const err = await res.json().catch(() => ({ error: 'Plan limit reached.' }))
    const msg = (err as { error?: string }).error ?? 'Plan limit reached.'
    window.dispatchEvent(new CustomEvent('plan-limit', { detail: { message: msg } }))
    throw new Error(msg)
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` })) as { error?: string; details?: unknown }
    // details: a list of problems (e.g. every bad row of an uploaded file), kept on the error
    throw Object.assign(new Error(err.error ?? `Request failed (${res.status})`),
      Array.isArray(err.details) ? { details: err.details.map(String) } : {})
  }

  if (res.status === 204 || res.headers.get('content-length') === '0') {
    return undefined as unknown as T
  }

  return res.json() as Promise<T>
}

/** Download a file from the API (PDF, CSV …) with the user's token. Returns response headers. */
export async function downloadFile(path: string, fallbackName: string): Promise<Headers> {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${getToken()}` } })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `Download failed (${res.status})` }))
    throw new Error((err as { error?: string }).error ?? 'Download failed')
  }
  const name = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') ?? '')?.[1]
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name ? decodeURIComponent(name) : fallbackName
  document.body.appendChild(a); a.click(); a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
  return res.headers
}

/** fetch() options carrying the signed-in user's token, for pages that call fetch directly */
export const authInit = (): RequestInit => ({ headers: { Authorization: `Bearer ${getToken()}` } })

export const api = {
  get:    <T>(path: string)                  => request<T>('GET',    path),
  post:   <T>(path: string, body: unknown)   => request<T>('POST',   path, body),
  put:    <T>(path: string, body: unknown)   => request<T>('PUT',    path, body),
  patch:  <T>(path: string, body: unknown)   => request<T>('PATCH',  path, body),
  delete: <T>(path: string)                  => request<T>('DELETE', path),
}
