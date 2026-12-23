/**
 * Role permissions by page and event — the screen side of server/lib/permissions.ts.
 * The catalog (modules → pages → events) comes from GET /api/roles/catalog.
 *
 *   page levels   none · read (view, print, export) · semi (+ create, edit, email) · full (every event) · custom
 *
 * Stored as "<page>.<event>" (e.g. "sales.invoice.payment"). Older roles hold "<area>:read|write".
 */
import { useShellMaybe } from '../contexts/ShellContext'
import { policyAllows } from './tenantPolicy'

export type EventInfo = { key: string; label: string; hint: string; screen?: boolean }
export type CatalogPage = { key: string; label: string; events: EventInfo[] }
export type CatalogModule = { key: string; label: string; group: string; legacy: string[]; pages: CatalogPage[] }
export type Grants = Map<string, Set<string>>

export type Level = 'none' | 'read' | 'semi' | 'full' | 'custom'
export const LEVELS: { key: Level; label: string; hint: string }[] = [
  { key: 'none', label: 'No access', hint: 'Page hidden' },
  { key: 'read', label: 'Read only', hint: 'View, print and export' },
  { key: 'semi', label: 'Semi control', hint: 'Read only + create, edit and email — no delete, approve, payment or cancel' },
  { key: 'full', label: 'Full control', hint: 'Every event' },
  { key: 'custom', label: 'Custom', hint: 'Events picked one by one' },
]
const READ_EVENTS = ['view', 'print', 'export']
const SEMI_EVENTS = [...READ_EVENTS, 'create', 'edit', 'email']

/** The events a level gives on a page (only events the page has) */
export function eventsForLevel(page: CatalogPage, level: Level): string[] {
  const has = page.events.map(e => e.key)
  if (level === 'none') return []
  if (level === 'full') return has
  const want = level === 'read' ? READ_EVENTS : SEMI_EVENTS
  return has.filter(e => want.includes(e))
}

export function levelOf(page: CatalogPage, events: Set<string> | undefined): Level {
  const ev = events ?? new Set<string>()
  for (const l of ['none', 'read', 'semi', 'full'] as const) {
    const want = eventsForLevel(page, l)
    if (want.length === ev.size && want.every(e => ev.has(e))) return l
  }
  return 'custom'
}

const PERM_RE = /^([a-z]+\.[a-zA-Z]+)\.([a-z]+)$/

/**
 * Pages split into several since a role may have been saved (server/lib/permissionCatalog.ts PAGE_SPLITS):
 * a role saved before holds only the old page, and gets the same events on the new ones. Roles saved
 * since carry SPLITS_MARK — their pages are exactly what they hold. Dashboard and Quick Access were open
 * to everyone before they could be set per role, so older roles keep them too.
 */
const PAGE_SPLITS: Record<string, string[]> = {
  'reports.all': ['reports.sales', 'reports.purchases', 'reports.inventory', 'reports.finance', 'reports.customers', 'reports.vendors', 'reports.gst', 'reports.explorer'],
  'ledgers.journal': ['ledgers.gl', 'ledgers.soa', 'ledgers.tb', 'ledgers.daybook', 'ledgers.cashflow', 'ledgers.bankreco'],
  // The books of account (Trial Balance took over General Ledger): roles saved before get them as they had General Ledger
  'ledgers.gl': ['ledgers.tb', 'ledgers.daybook', 'ledgers.cashflow', 'ledgers.bankreco'],
  'gst.returns': ['gst.ewb', 'gst.setup'],
  'inventory.stock': ['inventory.valuation'],
  'inventory.locations': ['warehouse.locations', 'warehouse.zones', 'warehouse.aisles', 'warehouse.racks', 'warehouse.bins'],
}
/**
 * Marks of the splits a saved role already has (newest first): a role saved with a mark holds exactly its
 * pages for the splits up to then, and only later splits carry over. 1 = reports / GST / ledgers / stock valuation,
 * 2 = Warehouse as its own module, 3 = the books of account.
 */
export const SPLITS_MARK = 'meta.splits.v3'
const SPLIT_MARKS: [string, number][] = [['meta.splits.v3', 3], ['meta.splits.v2', 2], ['meta.splits.done', 1]]
/** Which mark first includes each split (unlisted = 1) — 3: the books of account */
const SPLIT_SINCE: Record<string, number> = { 'inventory.locations': 2, 'ledgers.gl': 3 }
const splitsVersion = (perms: readonly string[]) => SPLIT_MARKS.find(([m]) => perms.includes(m))?.[1] ?? 0
const splitsAfter = (version: number) => Object.entries(PAGE_SPLITS).filter(([old]) => (SPLIT_SINCE[old] ?? 1) > version)
const OPEN_BEFORE = ['dashboard.home.view', 'quick.invoice.view', 'quick.quotation.view', 'quick.letter.view', 'quick.grn.view']

/** A role's permissions with what it had before pages were split / made settable (unchanged for roles saved since) */
export function withSplits(perms: readonly string[]): string[] {
  const version = splitsVersion(perms)
  if (version >= 3 || !perms.some(p => PERM_RE.test(p))) return [...perms]
  const out = new Set([...perms, ...(version ? [] : OPEN_BEFORE)])
  for (const [old, parts] of splitsAfter(version)) {
    const had = perms.filter(p => p.startsWith(`${old}.`)).map(p => p.slice(old.length + 1))
    if (!had.length || parts.some(part => perms.some(p => p.startsWith(`${part}.`)))) continue
    for (const part of parts) for (const ev of had) out.add(`${part}.${ev}`)
  }
  return [...out]
}

/** Page → events from stored permissions (module-wide "sales.create" and older read / write understood too) */
export function grantsOf(permsIn: string[], catalog: CatalogModule[]): Grants {
  const perms = withSplits(permsIn)
  const pages = new Map(catalog.flatMap(m => m.pages.map(p => [p.key, p] as const)))
  const g: Grants = new Map()
  const add = (p: string, e: string) => { if (!g.has(p)) g.set(p, new Set()); g.get(p)!.add(e) }
  let eventBased = false
  for (const perm of perms) {
    const m = PERM_RE.exec(perm)
    if (m && pages.has(m[1])) { eventBased = true; if (pages.get(m[1])!.events.some(e => e.key === m[2])) add(m[1], m[2]); continue }
    const mm = /^([a-z-]+)\.([a-z]+)$/.exec(perm)
    const mod = mm && catalog.find(x => x.key === mm[1])
    if (mm && mod) { eventBased = true; for (const p of mod.pages) if (p.events.some(e => e.key === mm[2])) add(p.key, mm[2]) }
  }
  if (!eventBased) {
    for (const mod of catalog) {
      const read = mod.legacy.some(l => perms.includes(`${l}:read`)), write = mod.legacy.some(l => perms.includes(`${l}:write`))
      if (!read && !write) continue
      for (const p of mod.pages) for (const e of p.events) if (write || READ_EVENTS.includes(e.key)) add(p.key, e.key)
    }
  }
  return g
}

/** Permissions to save: page events + the role's other (non-page) permissions; the server adds the module strings */
export function toPermissions(grants: Grants, original: string[], catalog: CatalogModule[]): string[] {
  const legacyAreas = new Set(catalog.flatMap(m => m.legacy))
  const out = new Set(original.filter(p => /^[a-z-]+:[a-z]+$/.test(p) && !legacyAreas.has(p.split(':')[0])))
  for (const [page, evs] of grants) {
    if (!evs.size) continue
    out.add(`${page}.view`)
    for (const e of evs) out.add(`${page}.${e}`)
  }
  return [...out]
}

// ── Team templates (a starting point; every page can still be changed) ─────────
type Rule = [string, Level | string[]]   // page key or module key → level or events
export const TEMPLATES: { key: string; label: string; hint: string; rules: Rule[] }[] = [
  { key: 'sales', label: 'Sales team', hint: 'Customers, quotations, proforma and invoices — no payments or deletes', rules: [
    ['customers', 'semi'], ['sales.proposal', ['view', 'create', 'edit', 'approve', 'print', 'email']], ['sales.proforma', ['view', 'create', 'edit', 'approve', 'convert', 'print', 'email']],
    ['sales.invoice', 'semi'], ['sales.packing', 'read'], ['sales.delivery', 'read'], ['sales.creditNote', 'read'],
    ['crm', 'semi'], ['products.list', 'read'], ['inventory.stock', 'read'], ['reports', 'read'],
  ] },
  { key: 'packing', label: 'Packing & dispatch', hint: 'Packing lists and delivery challans; reads orders and stock', rules: [
    ['sales.packing', ['view', 'create', 'edit', 'approve', 'print']], ['sales.delivery', ['view', 'create', 'edit', 'approve', 'print', 'email']],
    ['sales.proposal', 'read'], ['sales.invoice', ['view', 'print']], ['products.list', 'read'], ['inventory.stock', 'read'], ['vehicle', 'read'],
  ] },
  { key: 'production', label: 'Production', hint: 'Work orders, job cards and planning; raises purchase requests', rules: [
    ['mrp', 'full'], ['mrp.bom', 'semi'], ['products', 'read'], ['inventory.stock', 'read'],
    ['inventory.adjustment', ['view', 'create']], ['purchases.request', ['view', 'create', 'edit', 'print']],
  ] },
  { key: 'qa', label: 'Quality (QA)', hint: 'Inspects receipts and production — approves GRNs, updates job cards', rules: [
    ['purchases.grn', ['view', 'approve', 'print']], ['mrp.jobCard', ['view', 'edit']], ['mrp.workOrder', ['view', 'complete', 'print']],
    ['mrp.bom', 'read'], ['products.list', 'read'], ['inventory.stock', 'read'], ['inventory.adjustment', ['view', 'create']],
  ] },
  { key: 'purchase', label: 'Purchase team', hint: 'Vendors, RFQs and purchase orders — no payments', rules: [
    ['vendors', 'semi'], ['purchases.request', 'full'], ['purchases.rfq', 'full'], ['purchases.order', ['view', 'create', 'edit', 'approve', 'print', 'email']],
    ['purchases.grn', 'read'], ['purchases.invoice', 'read'], ['products', 'read'], ['inventory.stock', 'read'],
  ] },
  { key: 'stores', label: 'Stores / inventory', hint: 'Receives goods, adjusts and moves stock, issues material', rules: [
    ['inventory', 'full'], ['warehouse', 'full'], ['purchases.grn', ['view', 'create', 'edit', 'approve', 'print']], ['products', 'semi'],
    ['sales.delivery', ['view', 'print']], ['mrp.workOrder', ['view', 'issue']],
  ] },
  { key: 'accounts', label: 'Accounts', hint: 'Invoices, payments, notes, ledgers, GST and reports', rules: [
    ['sales.invoice', 'full'], ['sales.creditNote', 'full'], ['sales.proforma', 'read'], ['purchases.invoice', 'full'], ['purchases.debitNote', 'full'],
    ['customers', 'semi'], ['vendors', 'semi'], ['coa', 'full'], ['ledgers', 'full'], ['gst', 'full'], ['reports', 'full'], ['documents', 'full'],
    ['pos.register', 'read'], ['pos.shift', 'read'], ['assets', 'read'], ['payroll', 'read'],
  ] },
  { key: 'cashier', label: 'POS cashier', hint: 'Bills at the counter, opens and closes the shift', rules: [
    ['pos.register', ['view', 'create', 'print']], ['pos.shift', 'full'], ['customers.list', ['view', 'create']], ['products.list', 'read'],
  ] },
  { key: 'hr', label: 'HR', hint: 'Employees, attendance, leave and payroll', rules: [
    ['hrm', 'full'], ['payroll', 'full'],
  ] },
  { key: 'viewer', label: 'Read only (all modules)', hint: 'Sees everything, changes nothing', rules: [] },
]

/** Grants for a template on this organisation's catalog */
export function templateGrants(key: string, catalog: CatalogModule[]): Grants {
  const t = TEMPLATES.find(x => x.key === key)
  const g: Grants = new Map()
  if (!t) return g
  const pages = catalog.flatMap(m => m.pages.map(p => ({ p, m })))
  if (t.key === 'viewer') { for (const { p } of pages) g.set(p.key, new Set(eventsForLevel(p, 'read'))); return g }
  // Every team gets the Dashboard and Create letter; quick billing / receiving go with the team's work
  const quick: Rule[] = [['dashboard', 'read'], ['quick.letter', 'read'], ['quick.expense', ['view', 'create']],
    ...(['sales'].includes(t.key) ? [['quick.invoice', 'read'], ['quick.quotation', 'read']] as Rule[] : []),
    ...(['purchase', 'stores', 'qa'].includes(t.key) ? [['quick.grn', 'read']] as Rule[] : [])]
  for (const [target, what] of [...quick, ...t.rules]) {
    for (const { p, m } of pages) {
      if (p.key !== target && m.key !== target) continue
      const evs = Array.isArray(what) ? p.events.map(e => e.key).filter(e => what.includes(e)) : eventsForLevel(p, what)
      if (evs.length) g.set(p.key, new Set(['view', ...evs]))
    }
  }
  return g
}

// ── Access checks on screens ───────────────────────────────────────────────────
const UNLIMITED = ['Super Admin', 'Admin']
/** Areas used by older roles, for pages of modules not yet saved per event */
const PAGE_LEGACY: Record<string, string[]> = {
  customers: ['customer'], vendors: ['vendor'], products: ['product'], inventory: ['inventory'], sales: ['sales', 'sf'],
  purchases: ['purchase', 'pf'], pos: ['pos'], crm: ['crm'], coa: ['coa'], ledgers: ['ledger'], gst: ['gst'], reports: ['reports'],
  documents: ['documents'], hrm: ['hrm'], payroll: ['payroll'], mrp: ['mrp'], assets: ['assets'], fleet: ['vehicle'], travel: ['travel'],
  ecommerce: ['ecommerce'], whatsapp: ['whatsapp'], chatbot: ['chatbot'],
  projects: ['projects'], maintenance: ['maintenance'], budget: ['budget'], recruitment: ['recruitment'],
  helpdesk: ['helpdesk'], surveys: ['surveys'],
  // Warehouse had no area of its own: older roles reached it with Inventory
  warehouse: ['warehouse', 'inventory'],
}

/** May this user do `event` on `page`? (Admins always; older roles by their module read / write) */
export function canDo(role: string | undefined, perms: readonly string[] | undefined, page: string, event = 'view'): boolean {
  // The organisation's policy (Super Admin) comes first — it limits Admins too
  if (!policyAllows(page, event)) return false
  if (!role || UNLIMITED.includes(role)) return true
  const list = withSplits(perms ?? [])
  if (list.some(p => PERM_RE.test(p))) return list.includes(`${page}.${event}`)
  // Older roles: pages outside any module area (Dashboard, Quick Access) stay open as before
  const areas = PAGE_LEGACY[page.split('.')[0]]
  if (!areas) return true
  const read = areas.some(a => list.includes(`${a}:read`)), write = areas.some(a => list.includes(`${a}:write`))
  return write || (read && READ_EVENTS.includes(event))
}

/** Hook: can(page, event) for the signed-in user */
export function usePageAccess() {
  const shell = useShellMaybe()
  const role = shell?.activeUser?.role, perms = shell?.userPermissions as readonly string[] | undefined
  return (page: string, event = 'view') => canDo(role, perms, page, event)
}

/** Report / GST / ledger / inventory tabs → page */
export const REPORT_TAB_PAGE: Record<string, string> = {
  sales: 'reports.sales', purchases: 'reports.purchases', inventory: 'reports.inventory', finance: 'reports.finance',
  customers: 'reports.customers', vendors: 'reports.vendors', gst: 'reports.gst', explorer: 'reports.explorer',
}
/** GST tabs → page, in menu order (a role lands on the first one it may open) */
export const GST_TAB_PAGE: Record<string, string> = {
  overview: 'gst.returns', gstr1: 'gst.returns', gstr3b: 'gst.returns', gstr2: 'gst.returns', itc: 'gst.returns', hsn: 'gst.returns',
  ewb: 'gst.ewb', slabs: 'gst.setup', settings: 'gst.setup',
}
export const WAREHOUSE_TAB_PAGE: Record<string, string> = {
  locations: 'warehouse.locations', zones: 'warehouse.zones', aisles: 'warehouse.aisles', racks: 'warehouse.racks', bins: 'warehouse.bins',
}
export const LEDGER_TAB_PAGE: Record<string, string> = {
  journal: 'ledgers.journal', gl: 'ledgers.gl', soa: 'ledgers.soa',
  tb: 'ledgers.tb', daybook: 'ledgers.daybook', cashflow: 'ledgers.cashflow', bankreco: 'ledgers.bankreco',
  // Tally style: Profit & Loss A/c and Balance Sheet are read from the trial balance
  pl: 'ledgers.tb', bs: 'ledgers.tb',
}
export const INVENTORY_TAB_PAGE: Record<string, string> = {
  stocks: 'inventory.stock', movements: 'inventory.stock', adjustments: 'inventory.adjustment', valuation: 'inventory.valuation',
}
/** Quick Access item → page */
export const QUICK_PAGE = { invoice: 'quick.invoice', quotation: 'quick.quotation', letter: 'quick.letter', grn: 'quick.grn', expense: 'quick.expense' } as const

/** Sales / purchase tabs → page */
export const SALES_TAB_PAGE: Record<string, string> = {
  proposal: 'sales.proposal', 'packing-list': 'sales.packing', delivery: 'sales.delivery',
  invoice: 'sales.invoice', 'credit-note': 'sales.creditNote', proforma: 'sales.proforma',
}
export const PURCHASE_TAB_PAGE: Record<string, string> = {
  request: 'purchases.request', quotation: 'purchases.rfq', order: 'purchases.order',
  grn: 'purchases.grn', invoice: 'purchases.invoice', 'debit-note': 'purchases.debitNote',
}

/** Document type (viewers, email) → page */
export const DOC_PAGE: Record<string, string> = {
  proposal: 'sales.proposal', proforma: 'sales.proforma', 'packing-list': 'sales.packing', delivery: 'sales.delivery',
  invoice: 'sales.invoice', 'credit-note': 'sales.creditNote',
  'purchase-request': 'purchases.request', 'purchase-quotation': 'purchases.rfq', 'purchase-order': 'purchases.order',
  grn: 'purchases.grn', 'purchase-invoice': 'purchases.invoice', 'debit-note': 'purchases.debitNote',
}
