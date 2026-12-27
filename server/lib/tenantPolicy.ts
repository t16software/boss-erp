/**
 * An organisation's access policy — set by the Super Admin in Tenant Management → Access & flow; applies to
 * everyone in the organisation, its Admin included (a ceiling over its own roles):
 *
 *   pages     a page turned off, or some of its actions (create, edit, delete, approve, export, print …)
 *   flow      document chains: steps are pages (turn off = not used); a document may have to be made from the
 *             previous one (an invoice from a delivery …); posting above an amount may need an approver
 *   data      import / export, deleting (at all, posted documents, bulk), back-dated entries, a lock date the
 *             organisation can't change, and record / storage limits overriding the plan
 *
 * Kept on the organisation (tenants.access_policy, master DB), read with a short cache.
 */
import type { Request } from 'express'
import { masterPool, PLATFORM_TENANT_ID } from '../db.js'
import { computeTotals, RuleError } from './sales-rules.js'

export type LimitKey = 'users' | 'branches' | 'warehouses' | 'products' | 'customers' | 'vendors' | 'invoices' | 'storageMb'
export type TenantPolicy = {
  /** page key → turned off, or the events (actions) turned off */
  pages: Record<string, { off?: boolean; events?: string[] }>
  flow: {
    /** rule ids (FLOW_RULES) that are on: the document must be made from the previous one */
    require: string[]
    approval: { enabled: boolean; pages: string[]; above: number }
  }
  data: {
    import: boolean; export: boolean; delete: boolean; deletePosted: boolean; bulkDelete: boolean
    backDated: boolean; lockDate: string | null
    /** Overrides of the plan's limits (-1 = unlimited; missing = the plan's) */
    limits: Partial<Record<LimitKey, number>>
  }
}
export const EMPTY_POLICY: TenantPolicy = {
  pages: {},
  flow: { require: [], approval: { enabled: false, pages: [], above: 0 } },
  data: { import: true, export: true, delete: true, deletePosted: true, bulkDelete: true, backDated: true, lockDate: null, limits: {} },
}

/** Document chains (steps are pages) and the "made from the previous document" rules */
export const FLOW_CHAINS = [
  { key: 'sales', label: 'Sales', steps: ['sales.proposal', 'sales.proforma', 'sales.packing', 'sales.delivery', 'sales.invoice', 'sales.creditNote'] },
  { key: 'purchases', label: 'Purchases', steps: ['purchases.request', 'purchases.rfq', 'purchases.order', 'purchases.grn', 'purchases.invoice', 'purchases.debitNote'] },
] as const
export const FLOW_RULES: { id: string; page: string; from: string; keys: string[]; label: string }[] = [
  { id: 'proforma-from-proposal', page: 'sales.proforma', from: 'sales.proposal', keys: ['proposalId', 'proposal_id'], label: 'Proforma only from a proposal' },
  { id: 'packing-from-proposal', page: 'sales.packing', from: 'sales.proposal', keys: ['proposalId', 'proposal_id'], label: 'Packing list only from a proposal' },
  { id: 'delivery-from-packing', page: 'sales.delivery', from: 'sales.packing', keys: ['plId', 'pl_id'], label: 'Delivery only from a packing list' },
  { id: 'invoice-from-delivery', page: 'sales.invoice', from: 'sales.delivery', keys: ['dvId', 'dv_id'], label: 'Sales invoice only from a delivery (POS bills excepted)' },
  { id: 'credit-from-invoice', page: 'sales.creditNote', from: 'sales.invoice', keys: ['sinvId', 'sinv_id'], label: 'Credit note only against an invoice' },
  { id: 'order-from-rfq', page: 'purchases.order', from: 'purchases.rfq', keys: ['pqId', 'pq_id'], label: 'Purchase order only from a quotation' },
  { id: 'grn-from-order', page: 'purchases.grn', from: 'purchases.order', keys: ['pfPoId', 'pf_po_id'], label: 'GRN only from a purchase order' },
  { id: 'pinv-from-grn', page: 'purchases.invoice', from: 'purchases.grn', keys: ['grnId', 'grn_id'], label: 'Purchase invoice only from a GRN' },
  { id: 'debit-from-invoice', page: 'purchases.debitNote', from: 'purchases.invoice', keys: ['pinvId', 'pinv_id'], label: 'Debit note only against an invoice' },
]
/** Documents that can need approval before posting, and the statuses that post them */
export const APPROVAL_DOCS: Record<string, { label: string; statuses: string[]; table: string; amount: string }> = {
  'sales.invoice': { label: 'Sales invoices', statuses: ['Posted', 'Paid', 'Overdue'], table: 'sales_invoices', amount: 'grand_total' },
  'sales.creditNote': { label: 'Credit notes', statuses: ['Issued', 'Settled'], table: 'credit_notes', amount: 'amount' },
  'purchases.order': { label: 'Purchase orders', statuses: ['Approved', 'Sent', 'Executed'], table: 'purchase_flow_orders', amount: 'grand_total' },
  'purchases.invoice': { label: 'Purchase invoices', statuses: ['Posted', 'Paid', 'Overdue'], table: 'purchase_invoices', amount: 'grand_total' },
  'purchases.debitNote': { label: 'Debit notes', statuses: ['Issued', 'Settled'], table: 'debit_notes', amount: 'grand_total' },
}
export const LIMIT_KEYS: LimitKey[] = ['users', 'branches', 'warehouses', 'products', 'customers', 'vendors', 'invoices', 'storageMb']

const bool = (v: unknown, d: boolean) => typeof v === 'boolean' ? v : d
const DATE = /^\d{4}-\d{2}-\d{2}$/
/** A policy from untrusted input: only known keys, sane values */
/** What a policy may arrive as — every value unchecked until cleanPolicy has looked at it */
type RawPolicy = {
  pages?: Record<string, { off?: unknown; events?: unknown } | null>
  flow?: { require?: unknown; approval?: { enabled?: unknown; pages?: unknown; above?: unknown } }
  data?: { limits?: Record<string, unknown> } & Record<string, unknown>
}
export function cleanPolicy(raw: unknown): TenantPolicy {
  const r = (raw && typeof raw === 'object' ? raw : {}) as RawPolicy
  const pages: TenantPolicy['pages'] = {}
  for (const [k, v] of Object.entries(r.pages && typeof r.pages === 'object' ? r.pages : {})) {
    if (!/^[a-z][\w.]{1,60}$/i.test(k) || !v || typeof v !== 'object') continue
    const events = Array.isArray(v.events) ? [...new Set(v.events.filter((e: unknown) => typeof e === 'string' && /^[a-z]{2,20}$/.test(e as string)))] as string[] : []
    if (v.off === true || events.length) pages[k] = { ...(v.off === true ? { off: true } : {}), ...(events.length ? { events } : {}) }
  }
  const f = r.flow ?? {}, a = f.approval ?? {}
  const d = r.data ?? {}
  const limits: TenantPolicy['data']['limits'] = {}
  for (const k of LIMIT_KEYS) {
    const n = d.limits?.[k]
    if (n === null || n === undefined || n === '') continue
    const v = Math.floor(Number(n))
    if (Number.isFinite(v) && v >= -1 && v <= 10_000_000) limits[k] = v
  }
  return {
    pages,
    flow: {
      require: (Array.isArray(f.require) ? f.require : []).filter((id: unknown) => FLOW_RULES.some(x => x.id === id)),
      approval: {
        enabled: a.enabled === true,
        pages: (Array.isArray(a.pages) ? a.pages : []).filter((p: unknown) => typeof p === 'string' && p in APPROVAL_DOCS),
        above: Math.max(0, Number(a.above) || 0),
      },
    },
    data: {
      import: bool(d.import, true), export: bool(d.export, true), delete: bool(d.delete, true),
      deletePosted: bool(d.deletePosted, true), bulkDelete: bool(d.bulkDelete, true), backDated: bool(d.backDated, true),
      lockDate: typeof d.lockDate === 'string' && DATE.test(d.lockDate) ? d.lockDate : null,
      limits,
    },
  }
}

// ── Reading (cached) ─────────────────────────────────────────────────────────

const cache = new Map<number, { at: number; policy: TenantPolicy }>()
const TTL = 30_000
export async function getPolicy(tenantId: number): Promise<TenantPolicy> {
  if (tenantId === PLATFORM_TENANT_ID) return EMPTY_POLICY
  const hit = cache.get(tenantId)
  if (hit && Date.now() - hit.at < TTL) return hit.policy
  const { rows: [r] } = await masterPool.query('SELECT access_policy FROM tenants WHERE id = $1', [tenantId]).catch(() => ({ rows: [] as Record<string, unknown>[] }))
  const policy = r?.access_policy ? cleanPolicy(r.access_policy) : EMPTY_POLICY
  cache.set(tenantId, { at: Date.now(), policy })
  return policy
}
export const forgetPolicy = (tenantId: number) => { cache.delete(tenantId) }

// ── Checks ───────────────────────────────────────────────────────────────────

/** Why the policy blocks an action on a page ('' = allowed) */
export function blockedReason(p: TenantPolicy, pageKey: string, event: string): string {
  const pg = p.pages[pageKey]
  if (pg?.off) return 'This page is turned off for your organisation.'
  if (pg?.events?.includes(event)) return `"${event}" is turned off for this page in your organisation.`
  if (event === 'import' && !p.data.import) return 'Importing data is turned off for your organisation.'
  if (event === 'export' && !p.data.export) return 'Exporting data is turned off for your organisation.'
  if (event === 'delete' && !p.data.delete) return 'Deleting is turned off for your organisation.'
  return ''
}

/** Statuses that are only a draft / never booked — anything else counts as posted for "delete posted documents" */
const UNPOSTED = ['Draft', 'Cancelled', 'Rejected', 'Pending Approval', 'Pending', 'Sent']

/**
 * The policy checks of one request (after the page and event are known) — throws a RuleError with a plain reason.
 * `can(event)`: may the user do that event on the page by their role (for approvals).
 */
export async function enforcePolicy(req: Request, page: { key: string; status?: { table: string } } | undefined, event: string, path: string,
  db: { query: (sql: string, args?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }, can: (event: string) => boolean) {
  const user = req.user!
  if (user.tenantId === PLATFORM_TENANT_ID) return
  const p = await getPolicy(user.tenantId)
  const body = (req.body ?? {}) as Record<string, unknown>
  // Data: imports, bulk delete
  if (!p.data.import && req.method !== 'GET' && (path === '/api/data-file' || /\/import(-[a-z]+)?$/.test(path))) throw new RuleError('Importing data is turned off for your organisation.')
  if (!p.data.export && req.method === 'GET' && /\/export(\/|$)/.test(path)) throw new RuleError('Exporting data is turned off for your organisation.')
  if (/bulk-delete$/.test(path) && (!p.data.bulkDelete || !p.data.delete)) throw new RuleError('Bulk delete is turned off for your organisation.')
  if (!page) return
  const reason = blockedReason(p, page.key, event)
  if (reason) throw new RuleError(reason)
  // Posted documents can't be deleted (cancel them instead)
  if (req.method === 'DELETE' && !p.data.deletePosted && page.status) {
    const id = /\/(\d+)$/.exec(path)?.[1]
    if (id) {
      const { rows: [r] } = await db.query(`SELECT status FROM ${page.status.table} WHERE id = $1`, [Number(id)]).catch(() => ({ rows: [] as Record<string, unknown>[] }))
      if (r && !UNPOSTED.includes(String(r.status))) throw new RuleError(`${String(r.status)} documents can't be deleted in your organisation — cancel it instead.`)
    }
  }
  // Made from the previous document
  if (req.method === 'POST' && /^\/api\/[\w-]+\/[\w-]+$/.test(path)) {   // a new document: POST to the list's address
    for (const rule of FLOW_RULES) {
      if (rule.page !== page.key || !p.flow.require.includes(rule.id) || p.pages[rule.from]?.off) continue
      if (rule.page === 'sales.invoice' && (body.posOrderId || body.pos_order_id)) continue
      if (!rule.keys.some(k => Number(body[k]) > 0)) throw new RuleError(`${rule.label.replace(/ \(.*\)$/, '')} — in your organisation it must be made from the previous document.`)
    }
  }
  // Approval before posting
  const ap = APPROVAL_DOCS[page.key]
  if (p.flow.approval.enabled && ap && p.flow.approval.pages.includes(page.key) && (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH')) {
    const status = typeof body.status === 'string' ? body.status : ''
    if (status && ap.statuses.includes(status) && !can('approve')) {
      const id = /\/(\d+)(?:\/status)?$/.exec(path)?.[1]
      let prev: Record<string, unknown> | undefined
      if (id) prev = (await db.query(`SELECT status, ${ap.amount} AS amount FROM ${ap.table} WHERE id = $1`, [Number(id)]).catch(() => ({ rows: [] as Record<string, unknown>[] }))).rows[0]
      if (!(prev && ap.statuses.includes(String(prev.status)))) {   // already posted: a re-save is fine
        let amount = Number(body.grandTotal ?? body.amount ?? NaN)
        if (!Number.isFinite(amount) && Array.isArray(body.items)) { try { amount = computeTotals(body.items, body.taxMode ?? body.tax_mode).grandTotal } catch { amount = NaN } }
        if (!Number.isFinite(amount)) amount = Number(prev?.amount ?? 0)
        if (amount >= p.flow.approval.above) {
          throw new RuleError(p.flow.approval.above > 0
            ? `Amounts of ₹${p.flow.approval.above.toLocaleString('en-IN')} and above need approval — save it as Draft and ask someone allowed to approve to post it.`
            : 'This needs approval — save it as Draft and ask someone allowed to approve to post it.')
        }
      }
    }
  }
}

/** The platform's lock (back-dated entries off, lock date) on top of the organisation's own */
export async function platformDateRules(tenantId: number): Promise<{ lockDate: string | null; backDated: boolean }> {
  const p = await getPolicy(tenantId)
  return { lockDate: p.data.lockDate, backDated: p.data.backDated }
}
