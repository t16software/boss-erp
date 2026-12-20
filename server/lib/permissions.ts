/**
 * Role permissions by page and event (Business Control → Roles & Permissions).
 * The catalog of pages and their events is in permissionCatalog.ts.
 *
 * Stored in roles.permissions as "<page>.<event>" (e.g. "sales.invoice.payment"), together with
 * the older "<area>:read|write" strings the screens use to show modules and edit buttons.
 *
 * Enforced on every request (enforceRolePermissions, run by authenticate): the API path gives the
 * page, the action / status change / method gives the event. Super Admin and Admin are never
 * limited. Custom roles always follow their events; the built-in staff roles do once their
 * permissions have been saved in the page × event editor (before that they keep their access).
 */
import type { Request, Response, NextFunction } from 'express'
import pool, { PLATFORM_TENANT_ID } from '../db.js'
import { enforcePolicy } from './tenantPolicy.js'
import { RuleError } from './sales-rules.js'
import { CATALOG, ALL_PAGES, PAGE_BY_KEY, MODULE_BY_KEY, API_PREFIXES, PAGE_BY_DOCTYPE, EVENT_DEFS, type PageDef, SPLITS_MARK, splitsVersion, splitsAfter } from './permissionCatalog.js'

export const FIXED_ROLES = ['Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant', 'Auditor']
/** Roles never limited by permissions */
export const UNLIMITED_ROLES = ['Super Admin', 'Admin']
/** Built-in staff roles: a requireRole(...) that lets these in also lets in custom roles the permissions allow */
export const STAFF_ROLES = ['Finance Manager', 'Branch Accountant', 'Auditor']

/** Lists other screens look things up in (a sales form needs the customers) — readable by every role */
// Warehouse places too: picked on GRNs, adjustments and transfers, and each level shows its parent
// (zones → location …). Adding / changing them stays with the role's Warehouse pages.
const LOOKUP_READS = ['/api/customers', '/api/vendors', '/api/products', '/api/coa',
  '/api/inventory/locations', '/api/inventory/zones', '/api/inventory/aisles', '/api/inventory/racks', '/api/inventory/bins']

const PERM_RE = /^([a-z]+\.[a-zA-Z]+)\.([a-z]+)$/
const MODULE_PERM_RE = /^([a-z-]+)\.([a-z]+)$/

export type Grants = Map<string, Set<string>>

/** Page → events from a role's stored permissions; eventBased = saved in the page × event editor */
export function grantsOf(perms: string[]): { grants: Grants; eventBased: boolean } {
  const grants: Grants = new Map()
  const add = (page: string, ev: string) => { if (!grants.has(page)) grants.set(page, new Set()); grants.get(page)!.add(ev) }
  let eventBased = false
  for (const p of perms) {
    const m = PERM_RE.exec(p)
    if (m && PAGE_BY_KEY.has(m[1])) {
      eventBased = true
      if (PAGE_BY_KEY.get(m[1])!.events.includes(m[2])) add(m[1], m[2])
      continue
    }
    // A module-wide grant ("sales.create") applies to every page of the module that has the event
    const mm = MODULE_PERM_RE.exec(p)
    if (mm && MODULE_BY_KEY.has(mm[1])) {
      eventBased = true
      for (const page of MODULE_BY_KEY.get(mm[1])!.pages) if (page.events.includes(mm[2])) add(page.key, mm[2])
    }
  }
  // Roles saved before a page was split: the old page's events carry over to the new pages
  for (const [old, parts] of splitsAfter(splitsVersion(perms))) {
    const had = perms.filter(p => p.startsWith(`${old}.`)).map(p => p.slice(old.length + 1))
    if (!had.length || parts.some(part => perms.some(p => p.startsWith(`${part}.`)))) continue
    for (const part of parts) for (const ev of had) if (PAGE_BY_KEY.get(part)?.events.includes(ev)) add(part, ev)
  }
  if (!eventBased) {
    // Older roles: <area>:read → view (and print / export), <area>:write → every event
    for (const mod of CATALOG) {
      const areas = [...mod.legacy, ...(mod.older ?? [])]
      const read = areas.some(l => perms.includes(`${l}:read`))
      const write = areas.some(l => perms.includes(`${l}:write`))
      if (!read && !write) continue
      for (const page of mod.pages) {
        for (const e of page.events) if (write || e === 'view' || e === 'print' || e === 'export') add(page.key, e)
      }
    }
  }
  return { grants, eventBased }
}

/**
 * Clean a role's permissions from the editor: only known pages of modules the organisation has,
 * only each page's own events (view added whenever another event is given), plus the older
 * module strings the screens read. Other permissions (e.g. notifications:read) are kept.
 */
export function normalisePermissions(input: string[], enabledModules: Set<string>): string[] {
  const legacyAreas = new Set(CATALOG.flatMap(m => m.legacy))
  const other = input.filter(p => /^[a-z-]+:[a-z]+$/.test(p) && !legacyAreas.has(p.split(':')[0]))
  const { grants } = grantsOf(input.filter(p => p.includes('.')))
  const out = new Set(other)
  const moduleRead = new Set<string>(), moduleWrite = new Set<string>()
  for (const [pageKey, evs] of grants) {
    const page = PAGE_BY_KEY.get(pageKey)!
    const mod = ALL_PAGES.find(p => p.key === pageKey)!.module
    if (!enabledModules.has(mod.key) || !evs.size) continue
    evs.add('view')
    for (const e of page.events) if (evs.has(e)) out.add(`${pageKey}.${e}`)
    moduleRead.add(mod.key)
    if ([...evs].some(e => !EVENT_DEFS[e]?.screen && e !== 'view')) moduleWrite.add(mod.key)
  }
  // Saved with the split pages: what is ticked is exactly what the role has
  out.add(SPLITS_MARK)
  for (const key of moduleRead) for (const l of MODULE_BY_KEY.get(key)!.legacy) out.add(`${l}:read`)
  for (const key of moduleWrite) for (const l of MODULE_BY_KEY.get(key)!.legacy) out.add(`${l}:write`)
  return [...out].sort()
}

// ── Enforcement ───────────────────────────────────────────────────────────────

const cache = new Map<string, { at: number; perms: string[] | null }>()
const TTL = 30_000
export const forgetRolePermissions = (tenantId?: number) => {
  if (tenantId === undefined) cache.clear()
  else for (const k of cache.keys()) if (k.startsWith(`${tenantId}|`)) cache.delete(k)
}
async function rolePermissions(tenantId: number, role: string): Promise<string[] | null> {
  const key = `${tenantId}|${role}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.perms
  const { rows: [r] } = await pool.query<{ permissions: string[] }>('SELECT permissions FROM roles WHERE tenant_id = $1 AND name = $2', [tenantId, role])
  const perms = r ? (r.permissions ?? []) : null
  cache.set(key, { at: Date.now(), perms })
  return perms
}

const pageFor = (path: string) => API_PREFIXES.find(({ prefix }) => path === prefix || path.startsWith(`${prefix}/`))?.page

/** The page an API path belongs to, with its module's name — for the activity log (lib/audit.ts) */
export function pageOfPath(path: string): { key: string; label: string; module: string; page: PageDef } | null {
  const page = pageFor(path)
  if (!page) return null
  const mod = ALL_PAGES.find(p => p.key === page.key)?.module
  return { key: page.key, label: page.label, module: mod?.label ?? '', page }
}

/** Which event a request is on a page: its action path, else the method (a status change is looked up separately) */
export function eventOf(method: string, path: string, page?: PageDef): string {
  for (const [re, ev] of page?.actions ?? []) if (re.test(path)) return ev
  if (method === 'GET' || method === 'HEAD') return 'view'
  if (method === 'DELETE' || /\/restore$/.test(path)) return 'delete'
  if (/\/status$/.test(path)) return page?.events.includes('approve') ? 'approve' : 'edit'
  return method === 'POST' ? 'create' : 'edit'
}

/** A save that changes the document's status counts as that status' event (Paid → payment …) */
async function statusEvent(page: PageDef, path: string, body: unknown): Promise<string | null> {
  if (!page.status) return null
  const next = (body as { status?: unknown } | undefined)?.status
  if (typeof next !== 'string' || !next) return null
  const id = /\/(\d+)(?:\/status)?$/.exec(path)?.[1]
  if (!id) return null
  const { rows: [r] } = await pool.query(`SELECT status FROM ${page.status.table} WHERE id = $1`, [Number(id)])
  if (!r || r.status === next) return null
  return page.status.map?.[next] ?? page.status.other
}

const label = (ev: string) => (EVENT_DEFS[ev]?.label ?? ev).toLowerCase()
const refuse = (res: Response, role: string, ev: string, pageLabel: string) => {
  res.status(403).json({ error: `Your role "${role}" isn't allowed to ${label(ev)} in ${pageLabel}. Ask an Admin to change the role's permissions.`, code: 'ROLE_PERMISSION' })
}

/**
 * Refuse a request the user's role doesn't allow (403 with a plain message). Runs after the
 * token is checked, inside the organisation's database context.
 */
export async function enforceRolePermissions(req: Request, res: Response, next: NextFunction): Promise<void> {
  const user = req.user!
  const path = req.originalUrl.split('?')[0]
  // Emailing a document = that page's email event
  const mailPage = path === '/api/mail/send' ? PAGE_BY_DOCTYPE.get(String((req.body as { docType?: unknown })?.docType ?? '')) : undefined
  const page = mailPage ?? pageFor(path)
  // The organisation's access policy (Super Admin, Tenant Management): a ceiling for everyone in it, Admins too
  if (user.tenantId !== PLATFORM_TENANT_ID && req.method !== 'OPTIONS') {
    try {
      let event = page ? (mailPage ? 'email' : eventOf(req.method, path, page)) : ''
      if (page && !mailPage && (req.method === 'PUT' || req.method === 'PATCH')) event = (await statusEvent(page, path, req.body)) ?? event
      const canApprove = page ? await roleMay(user.tenantId, user.role, page.key, 'approve') : true
      await enforcePolicy(req, page, event, path, pool, () => canApprove)
    } catch (err) {
      if (err instanceof RuleError) { res.status(403).json({ error: err.message, code: 'TENANT_POLICY' }); return }
      next(err); return
    }
  }
  if (UNLIMITED_ROLES.includes(user.role)) { next(); return }
  if (!page) { next(); return }
  try {
    const perms = await rolePermissions(user.tenantId, user.role)
    const custom = !FIXED_ROLES.includes(user.role)
    if (!perms) {
      if (custom) { res.status(403).json({ error: `Your role "${user.role}" no longer exists. Ask an Admin to give you a role.` }); return }
      next(); return
    }
    const { grants, eventBased } = grantsOf(perms)
    // Built-in staff roles keep their original access until their permissions are set per event
    if (!custom && !eventBased) { next(); return }
    let event = mailPage ? 'email' : eventOf(req.method, path, page)
    if (!mailPage && (req.method === 'PUT' || req.method === 'PATCH')) event = (await statusEvent(page, path, req.body)) ?? event
    if (event === 'view' && LOOKUP_READS.some(p => path === p || path.startsWith(`${p}/`))) { markPermitted(req); next(); return }
    // An event the page doesn't list (an unusual action) is held to "edit" / "create"
    const needed = page.events.includes(event) ? event : (req.method === 'POST' && page.events.includes('create') ? 'create' : 'edit')
    if (!grants.get(page.key)?.has(needed)) { refuse(res, user.role, needed, page.label.toLowerCase()); return }
    markPermitted(req)
    next()
  } catch (err) { next(err) }
}

/** May this role do the event on the page (for approvals)? Admins always; built-in staff roles by their saved
 *  permissions, else Finance Manager; custom roles by their permissions */
async function roleMay(tenantId: number, role: string, pageKey: string, event: string): Promise<boolean> {
  if (UNLIMITED_ROLES.includes(role)) return true
  const perms = await rolePermissions(tenantId, role)
  if (!perms) return role === 'Finance Manager'
  const { grants, eventBased } = grantsOf(perms)
  if (!eventBased && FIXED_ROLES.includes(role)) return role === 'Finance Manager'
  return !!grants.get(pageKey)?.has(event)
}

const markPermitted = (req: Request) => { (req as Request & { permitted?: boolean }).permitted = true }
/** Was this request allowed by the role's permissions (so a staff-level role check may pass)? */
export const permittedByRole = (req: Request) => !!(req as Request & { permitted?: boolean }).permitted

/** Is the request on a page's API (so page permissions decide it)? */
export const isModuleRequest = (req: Request) => {
  const path = req.originalUrl.split('?')[0]
  return !!pageFor(path) || (path === '/api/mail/send' && PAGE_BY_DOCTYPE.has(String((req.body as { docType?: unknown })?.docType ?? '')))
}

/**
 * A custom role passes a staff-level check (requireRole(... 'Finance Manager' …), CRUD write roles)
 * when its permissions allowed the request — or the request isn't a page's (shared features work
 * as for the built-in staff roles). Admin-only actions stay admin-only.
 */
export function customRolePasses(req: Request, roles: string[]): boolean {
  const role = req.user?.role ?? ''
  if (!role || FIXED_ROLES.includes(role)) return false
  if (!roles.some(r => STAFF_ROLES.includes(r))) return false
  return permittedByRole(req) || !isModuleRequest(req)
}

/** The catalog for the editor: modules the organisation has, their pages and events */
export function catalogFor(enabledModules: Set<string>) {
  return CATALOG.filter(m => enabledModules.has(m.key)).map(m => ({
    // older areas too, so the editor shows what a role saved before the module had its own pages has
    key: m.key, label: m.label, group: m.group, legacy: [...m.legacy, ...(m.older ?? [])],
    pages: m.pages.map(p => ({ key: p.key, label: p.label, events: p.events.map(e => EVENT_DEFS[e]) })),
  }))
}
export { CATALOG }
