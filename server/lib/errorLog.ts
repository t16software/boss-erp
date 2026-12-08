/**
 * Platform error log — records server and browser errors in the master database
 * (error_logs) for the Super Admin's Error Log page.
 *
 * recordError() never throws and never blocks a response: logging must not cause the
 * next failure. Repeats of the same problem bump one row's occurrence count.
 */
import crypto from 'node:crypto'
import type { Request } from 'express'
import { masterPool } from '../db.js'

export type ErrorSource = 'server' | 'browser'
export type ErrorInput = {
  source: ErrorSource
  level?: 'error' | 'fatal' | 'warning'
  message: string
  name?: string
  code?: string
  status?: number | null
  method?: string
  path?: string
  stack?: string
  tenantId?: number | null
  userId?: number | null
  userEmail?: string
  userAgent?: string
  context?: Record<string, unknown>
}

const cut = (v: unknown, max: number) => String(v ?? '').slice(0, max)
/** Numbers, ids and quoted values differ between repeats — leave them out of the fingerprint */
const normalise = (s: string) => s
  .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '#')
  .replace(/\b\d+\b/g, '#')
  .replace(/(["'`]).*?\1/g, '"…"')
  .toLowerCase().trim()
/** API paths with ids (/api/crm/deals/42) group together */
const routeOf = (p: string) => p.split('?')[0]!.replace(/\/\d+(?=\/|$)/g, '/:id').replace(/\/[0-9a-f]{24,}(?=\/|$)/gi, '/:token')
const firstFrame = (stack: string) => (stack.split('\n').find(l => /^\s*at\s/.test(l)) ?? '').replace(/:\d+:\d+\)?$/, '').trim()

/** Fields from an Express request: who, where, what */
export function requestInfo(req: Request) {
  return {
    method: req.method,
    path: req.originalUrl || req.url,
    tenantId: req.user?.tenantId ?? null,
    userId: req.user?.userId ?? null,
    userEmail: req.user?.email ?? '',
    userAgent: String(req.get('user-agent') ?? ''),
  }
}

export async function recordError(e: ErrorInput): Promise<void> {
  try {
    const message = cut(e.message || e.name || 'Unknown error', 4000)
    const path = cut(e.path, 500)
    const stack = cut(e.stack, 12000)
    const fingerprint = crypto.createHash('sha1')
      .update([e.source, e.name ?? '', e.code ?? '', normalise(message), routeOf(path), firstFrame(stack)].join('|'))
      .digest('hex')
    await masterPool.query(
      `INSERT INTO error_logs (fingerprint, source, level, message, error_name, code, status, method, path, stack,
                               tenant_id, user_id, user_email, user_agent, context)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (fingerprint) WHERE resolved_at IS NULL DO UPDATE SET
         occurrences = error_logs.occurrences + 1, last_seen = NOW(),
         -- keep the latest example of where / who it hit
         path = EXCLUDED.path, status = EXCLUDED.status, stack = CASE WHEN EXCLUDED.stack <> '' THEN EXCLUDED.stack ELSE error_logs.stack END,
         tenant_id = EXCLUDED.tenant_id, user_id = EXCLUDED.user_id, user_email = EXCLUDED.user_email,
         user_agent = EXCLUDED.user_agent, context = EXCLUDED.context`,
      [fingerprint, e.source, e.level ?? 'error', message, cut(e.name, 120), cut(e.code, 40), e.status ?? null,
       cut(e.method, 10), path, stack, e.tenantId ?? null, e.userId ?? null, cut(e.userEmail, 200), cut(e.userAgent, 400),
       JSON.stringify(e.context ?? {}).slice(0, 20000)])
  } catch (err) {
    // Never let logging break anything — the console still has it
    console.error('[ERROR LOG] could not record error:', (err as Error).message)
  }
}

/** Shape any thrown value into name / message / stack / code */
export function describe(err: unknown) {
  if (err instanceof Error) {
    const x = err as Error & { code?: string; status?: number }
    return { name: x.name, message: x.message, stack: x.stack ?? '', code: x.code ? String(x.code) : '', status: x.status ?? null }
  }
  return { name: 'NonError', message: typeof err === 'string' ? err : JSON.stringify(err ?? null), stack: '', code: '', status: null }
}
