/** HTTP helper for store APIs: timeout, JSON, readable errors, simple retry on 429 / 5xx */
import { StoreError } from './types.js'

export type HttpOpts = { method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number; form?: Record<string, string>; retries?: number }

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export async function http<T = unknown>(url: string, o: HttpOpts = {}): Promise<{ data: T; headers: Headers; status: number }> {
  const retries = o.retries ?? 2
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 30_000)
    let res: Response
    try {
      res = await fetch(url, {
        method: o.method ?? 'GET', signal: ctrl.signal,
        headers: { Accept: 'application/json', ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(o.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...o.headers },
        body: o.form ? new URLSearchParams(o.form).toString() : o.body !== undefined ? JSON.stringify(o.body) : undefined,
      })
    } catch (e) {
      clearTimeout(timer)
      if (attempt < retries) { await sleep(1000 * (attempt + 1)); continue }
      throw new StoreError(`Could not reach ${new URL(url).host}: ${(e as Error).name === 'AbortError' ? 'timed out' : (e as Error).message}`)
    }
    clearTimeout(timer)
    const text = await res.text()
    let data: unknown = text
    try { data = text ? JSON.parse(text) : null } catch { /* plain text body */ }
    if (res.ok) return { data: data as T, headers: res.headers, status: res.status }
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const after = Number(res.headers.get('retry-after'))
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 20) * 1000 : 1500 * (attempt + 1))
      continue
    }
    throw new StoreError(`${new URL(url).host} said ${res.status}: ${errorText(data)}`, res.status)
  }
}

/** Pull a human message out of the many error shapes store APIs return */
export function errorText(d: unknown): string {
  if (!d) return 'no details'
  if (typeof d === 'string') return d.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
  const o = d as Record<string, unknown>
  const pick = o.errors ?? o.error ?? o.message ?? o.error_description
  if (typeof pick === 'string') return pick.slice(0, 300)
  if (Array.isArray(pick)) return pick.map(x => typeof x === 'string' ? x : (x as Record<string, unknown>).message ?? (x as Record<string, unknown>).description ?? JSON.stringify(x)).join('; ').slice(0, 300)
  if (pick && typeof pick === 'object') return JSON.stringify(pick).slice(0, 300)
  return JSON.stringify(d).slice(0, 300)
}

export const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export const r2 = (n: number) => Math.round(n * 100) / 100

/** Snap a derived GST rate (tax ÷ net) to the nearest standard slab when it is within half a percent */
export function gstRate(tax: number, net: number, fallback: number): number {
  if (!(net > 0)) return fallback
  if (!(tax > 0)) return 0
  const raw = (tax / net) * 100
  const slab = [0.25, 1.5, 3, 5, 12, 18, 28, 40].find(s => Math.abs(s - raw) < 0.5)
  return slab ?? r2(raw)
}
