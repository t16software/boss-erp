/**
 * Activity log — the server's own record of what signed-in users do (Business Control → Activity log).
 *
 *   trackAction  every change (POST / PUT / PATCH / DELETE) that succeeds: who (from the sign-in, never the
 *                request), what (area and action, named by the permission catalog), which record, when, IP
 *   recordLogin  sign-in, sign-out and failed sign-in, with the device (browser) and IP
 *
 * Written after the response is sent and never allowed to fail a request.
 */
import type { Request, Response } from 'express'
import { poolForTenant } from '../db.js'
import { pageOfPath, eventOf } from './permissions.js'
import { EVENT_DEFS } from './permissionCatalog.js'

/** Requests that are not a user's own change (sign-in has its own log; reads, previews, prefs, telemetry) */
const SKIP = [
  /^\/api\/(auth|activity-logs|doc-history|errors|notifications|search|ai|onboard|public|track)(\/|$)/,
  /\/(preview|payslip-preview|quote|prefs|code-check|next-code|heartbeat|read|read-all)(\/|$)/,
]

/** Areas outside the permission catalog (administration and settings) */
const AREAS: [RegExp, string][] = [
  [/^\/api\/users\/me\/password/, 'Own password'],
  [/^\/api\/users/, 'Users'],
  [/^\/api\/roles/, 'Roles & permissions'],
  [/^\/api\/branches/, 'Branches'],
  [/^\/api\/departments/, 'Departments'],
  [/^\/api\/data-file/, 'Import (data file)'],
  [/^\/api\/tenants\/\d+\/config/, 'Import (organisation config)'],
  [/^\/api\/tenants/, 'Organisations'],
  [/^\/api\/config\/localization/, 'Localization'],
  [/^\/api\/config\/email/, 'Email settings'],
  [/^\/api\/config\/flags/, 'Modules on / off'],
  [/^\/api\/config/, 'Settings'],
  [/^\/api\/branding/, 'Branding'],
  [/^\/api\/bank-accounts/, 'Bank accounts'],
  [/^\/api\/extensions/, 'Extensions'],
  [/^\/api\/plans|^\/api\/billing/, 'Plan & billing'],
  [/^\/api\/mail/, 'Email'],
  [/^\/api\/whatsapp/, 'WhatsApp'],
  [/^\/api\/letters/, 'Letters'],
  [/^\/api\/documents/, 'Documents'],
]

const PAST: Record<string, string> = {
  create: 'Created', edit: 'Edited', delete: 'Deleted', approve: 'Approved', reject: 'Rejected', print: 'Printed',
  email: 'Emailed', export: 'Exported', payment: 'Payment recorded', void: 'Voided', cancel: 'Cancelled',
  convert: 'Converted', complete: 'Completed', issue: 'Issued', open: 'Opened', close: 'Closed', post: 'Posted',
}

const words = (s: string) => s.replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase())

export function clientIp(req: Request): string {
  return ((req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim() ?? req.socket.remoteAddress ?? '').slice(0, 64)
}

/** Area, action, record and a short note for a finished request */
function describe(method: string, path: string, reqBody: Record<string, unknown>, resBody: unknown) {
  const page = pageOfPath(path)
  const area = page ? page.label : (AREAS.find(([re]) => re.test(path))?.[1] ?? words(path.replace(/^\/api\//, '').split('/')[0] || 'App'))
  const res = (resBody && typeof resBody === 'object' && !Array.isArray(resBody) ? resBody : {}) as Record<string, unknown>
  let action: string
  let notes = ''
  const last = path.split('/').filter(Boolean).pop() ?? ''
  if (/bulk-delete$/.test(path)) {
    action = 'Bulk deleted'
    notes = Object.entries(res).filter(([, v]) => typeof v === 'number' && v > 0).map(([k, v]) => `${v} ${k}`).join(', ')
    if (reqBody.all === true) notes = `All — ${notes || 'nothing to delete'}`
  } else if (/\/restore$/.test(path)) action = 'Restored'
  else if (/^\/api\/data-file$/.test(path) || /^\/api\/tenants\/\d+\/config$/.test(path)) {
    action = 'Imported'
    const summary = (res.summary ?? {}) as Record<string, { created?: number; updated?: number }>
    notes = Object.entries(summary).filter(([, v]) => v && typeof v === 'object' && ((v.created ?? 0) + (v.updated ?? 0)) > 0)
      .map(([k, v]) => `${words(k)}: ${v.created ?? 0} new, ${v.updated ?? 0} updated`).join(' · ')
  } else if (/^\/api\/users\/me\/password/.test(path)) action = 'Changed password'
  else if (/^\/api\/mail\/send/.test(path)) {
    action = 'Emailed'
    notes = [reqBody.docType, reqBody.docNo].filter(Boolean).join(' ') + (reqBody.to ? ` to ${String(reqBody.to)}` : '')
  } else {
    const ev = eventOf(method, path, page?.page)
    action = PAST[ev] ?? EVENT_DEFS[ev]?.label ?? (method === 'POST' ? 'Created' : method === 'DELETE' ? 'Deleted' : 'Edited')
    if (/\/status$/.test(path) && typeof reqBody.status === 'string') { action = 'Status changed'; notes = `→ ${reqBody.status}` }
    else if (method === 'POST' && !['create'].includes(ev) && /^[a-z-]+$/.test(last) && !page) action = words(last)
  }
  // The record: the id in the address, else the one the server returned; its number / code / name
  const idInPath = [...path.matchAll(/\/(\d+)(?=\/|$)/g)].pop()?.[1]
  const docId = idInPath ? Number(idInPath) : (typeof res.id === 'number' ? res.id : null)
  const pick = (o: Record<string, unknown>) => ['docNo', 'orderNo', 'invoiceNo', 'number', 'code', 'name', 'title', 'email']
    .map(k => o[k]).find(v => typeof v === 'string' && v.trim()) as string | undefined
  const docNo = (pick(res) ?? pick(reqBody) ?? '').slice(0, 60)
  return { docType: page?.key ?? path.replace(/^\/api\//, '').split('/').filter(s => !/^\d+$/.test(s)).slice(0, 2).join('.').slice(0, 40), area, action, docId, docNo, notes: notes.slice(0, 500) }
}

/** Called by authenticate: record this request once it has succeeded (changes only) */
export function trackAction(req: Request, res: Response) {
  const r = req as Request & { auditTracked?: boolean }
  if (r.auditTracked || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return
  const path = req.originalUrl.split('?')[0]
  if (SKIP.some(re => re.test(path))) return
  // The app uploads the home-screen icons it draws from the logo by itself: not a user's change
  const body = (req.body ?? {}) as Record<string, unknown>
  if (path === '/api/tenants/me/branding' && Object.keys(body).length && Object.keys(body).every(k => /^appIcon/.test(k))) return
  r.auditTracked = true
  let sent: unknown
  const json = res.json.bind(res)
  res.json = ((b: unknown) => { sent = b; return json(b) }) as typeof res.json
  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.user) return
    const u = req.user
    try {
      const d = describe(req.method, path, body, sent)
      const name = u.support ? `${u.support.name} (platform support)` : (u.name ?? '')
      const email = u.support ? u.support.email : u.email
      void poolForTenant(u.tenantId).query(
        `INSERT INTO activity_logs (tenant_id, doc_type, doc_id, doc_no, action, notes, user_email, user_id, user_name, source, area, ip)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'server',$10,$11)`,
        [u.tenantId, d.docType, d.docId, d.docNo, d.action.slice(0, 60), d.notes, email ?? '', u.userId ?? null, name.slice(0, 160), d.area.slice(0, 120), clientIp(req)],
      ).catch(e => console.error('[audit]', (e as Error).message))
    } catch (e) { console.error('[audit]', (e as Error).message) }
  })
}

/** Sign-in, sign-out, failed sign-in */
export function recordLogin(tenantId: number, who: { id?: number | null; email: string; name?: string }, event: 'sign_in' | 'sign_out' | 'failed', req: Request, detail = '') {
  const installed = (req.body as { installed?: unknown } | undefined)?.installed === true
  const ua = `${String(req.headers['user-agent'] ?? '').slice(0, 400)}${installed ? ' [installed app]' : ''}`
  void poolForTenant(tenantId).query(
    `INSERT INTO login_events (tenant_id, user_id, email, name, event, detail, ip, user_agent) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [tenantId, who.id ?? null, who.email.slice(0, 160), (who.name ?? '').slice(0, 160), event, detail.slice(0, 200), clientIp(req), ua],
  ).catch(e => console.error('[audit] login', (e as Error).message))
}
