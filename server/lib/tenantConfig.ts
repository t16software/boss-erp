/**
 * Tenant configuration file (JSON) — set up or update an organisation in one upload:
 * company profile, branches, users, customer / vendor groups, customers, vendors, product categories,
 * products and document templates.
 *
 *   {
 *     "format": "boss-erp-tenant-config", "version": 1,
 *     "company":           { name, tagline, address, phone, email, website, gstNo },
 *     "branches":          [ { code, name, currency, status, main } ]   (main: true = the main branch)
 *     "users":             [ { name, email, role: Admin|Finance Manager|Branch Accountant|Auditor, branch, status } ]
 *     "productCategories": [ { name, color } ],
 *     "products":          [ { code, name, type: Goods|Service, category, unit, hsn, taxPct, sellingPrice, purchasePrice, reorderLevel, description, status, openingStock } ],
 *                            openingStock: the starting quantity of a product this import CREATES — recorded as an
 *                            "Opening Stock" movement (as when a product is added with stock). Ignored for a product
 *                            that already exists: stock then only changes through movements, so a re-import never
 *                            doubles or overwrites it.
 *     "customerGroups":    [ { name, type: normal|auto, paymentTerms, creditLimit, minPurchaseValue, color, description } ],
 *     "customers":         [ { code, name, group, contact, email, phone, address, gstNo, paymentTerms, creditLimit, status } ],
 *     "vendorGroups":      [ same as customerGroups ],
 *     "vendors":           [ { code, name, group, contact, email, phone, address, gstNo, paymentTerms, status } ],
 *     "templates":         { brand?, sales?, purchase?, letterpad?, payslip? }   (Business Control → Templates fields)
 *   }
 *
 * Every section is optional. Importing adds what is new and updates what exists — a product,
 * customer or vendor is matched by its code (else by name), a category or group by name. A customer /
 * vendor put in a normal group takes that group's payment terms (and credit limit), as in the app;
 * "group": "" removes it from its group, and a row without "group" keeps its current one. Fields left out of a row
 * keep their current value. Nothing is deleted, and stock quantities are never touched (opening
 * stock goes through Inventory so the stock ledger stays right). It all runs in one transaction:
 * a single bad row and nothing is changed.
 *
 * Branches are matched by code; the row marked main updates the organisation's main branch (a new
 * code renames it everywhere it is used, unless ledger postings already carry it). Users are matched
 * by email: existing ones get their name / role / branch / status updated (never their password);
 * new ones get a temporary password — emailed, returned once in the summary, changed at first sign-in.
 * Passwords are never read from the file.
 */
import type { PoolClient } from 'pg'
import { masterPool, poolForTenant } from '../db.js'
import { syncTenantRow } from './tenant-db.js'
import { TEMPLATE_TYPES, cleanDocTemplate } from './docTemplateClean.js'
import { createTenantUser, USER_EMAIL_RE } from './tenantUsers.js'
import { seriesByKey, nextSeriesNo } from './numberSeries.js'
import { todayStr } from './sales-rules.js'
import { postOpeningStock } from './sales-effects.js'

export const CONFIG_FORMAT = 'boss-erp-tenant-config'
const MAX_ROWS = 5000

/** A file problem found while importing (e.g. a user's email belongs to another organisation) → HTTP 400 */
export class ConfigImportError extends Error { status = 400 }

const USER_ROLES = ['Admin', 'Finance Manager', 'Branch Accountant', 'Auditor'] as const
type BranchRow = { code: string; name: string; currency?: string; status?: 'Active' | 'Inactive'; main?: boolean }
type UserRow = { name: string; email: string; role: (typeof USER_ROLES)[number]; branch?: string; status?: 'Active' | 'Inactive' }
type Company = Partial<Record<'name' | 'tagline' | 'address' | 'phone' | 'email' | 'website' | 'gstNo', string>>
type Category = { name: string; color?: string }
type ProductRow = {
  code?: string; name: string; type?: 'Goods' | 'Service'; category?: string; unit?: string; hsn?: string
  taxPct?: number; sellingPrice?: number; purchasePrice?: number; reorderLevel?: number; description?: string; status?: 'Active' | 'Inactive'
  openingStock?: number
}
type CustomerRow = {
  code?: string; name: string; group?: string; contact?: string; email?: string; phone?: string; address?: string
  gstNo?: string; paymentTerms?: string; creditLimit?: number; status?: 'Active' | 'Inactive'
}
type GroupRow = { name: string; type?: 'normal' | 'auto'; paymentTerms?: string; creditLimit?: number; minPurchaseValue?: number; color?: string; description?: string }
type VendorRow = Omit<CustomerRow, 'creditLimit'>
/** Sections of the file, in import order */
export const CONFIG_SECTIONS = ['company', 'branches', 'users', 'customerGroups', 'customers', 'vendorGroups', 'vendors', 'productCategories', 'products', 'templates'] as const
export type TenantConfig = {
  company?: Company; branches?: BranchRow[]; users?: UserRow[]; productCategories?: Category[]; products?: ProductRow[]; customers?: CustomerRow[]
  customerGroups?: GroupRow[]; vendorGroups?: GroupRow[]; vendors?: VendorRow[]
  templates?: Record<string, Record<string, string | boolean>>
}
export type ImportSummary = {
  company: boolean
  branches: { created: number; updated: number }
  users: { created: number; updated: number; passwords: { name: string; email: string; tempPassword: string }[] }
  categories: { created: number; updated: number }
  /** openingStock: new products given their starting stock; stockSkipped: existing ones whose openingStock was ignored */
  products: { created: number; updated: number; openingStock?: number; stockSkipped?: number }
  customers: { created: number; updated: number }
  customerGroups: { created: number; updated: number }
  vendorGroups: { created: number; updated: number }
  vendors: { created: number; updated: number }
  templates: string[]
}

const GST_RE = /^[0-9]{2}[A-Z0-9]{13}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,29}$/
const HEX_RE = /^#[0-9a-f]{6}$/i

// ── Validation ────────────────────────────────────────────────────────────────

/** Checks the whole file and lists every problem (row numbers start at 1), or returns the cleaned config */
export function parseTenantConfig(input: unknown): { ok: true; config: TenantConfig } | { ok: false; errors: string[] } {
  const errors: string[] = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['The file must contain one JSON object.'] }
  const raw = input as Record<string, unknown>
  if (raw.format !== undefined && raw.format !== CONFIG_FORMAT) errors.push(`"format" must be "${CONFIG_FORMAT}".`)
  if (raw.version !== undefined && raw.version !== 1) errors.push('Only "version": 1 is supported.')
  const known = new Set<string>(['format', 'version', 'exportedAt', ...CONFIG_SECTIONS])
  for (const k of Object.keys(raw)) if (!known.has(k)) errors.push(`Unknown section "${k}".`)

  /** Optional trimmed text up to max characters */
  const text = (where: string, v: unknown, max: number, required = false): string | undefined => {
    if (v === undefined || v === null) { if (required) errors.push(`${where} is required.`); return undefined }
    if (typeof v !== 'string' && typeof v !== 'number') { errors.push(`${where} must be text.`); return undefined }
    const s = String(v).trim()
    if (required && !s) errors.push(`${where} is required.`)
    if (s.length > max) errors.push(`${where} is too long (max ${max} characters).`)
    return s
  }
  const num = (where: string, v: unknown, min: number, max: number): number | undefined => {
    if (v === undefined || v === null || v === '') return undefined
    const n = Number(v)
    if (!Number.isFinite(n) || n < min || n > max) { errors.push(`${where} must be a number from ${min} to ${max}.`); return undefined }
    return Math.round(n * 100) / 100
  }
  const oneOf = <T extends string>(where: string, v: unknown, options: readonly T[]): T | undefined => {
    if (v === undefined || v === null || v === '') return undefined
    const hit = options.find(o => o.toLowerCase() === String(v).trim().toLowerCase())
    if (!hit) errors.push(`${where} must be ${options.join(' or ')}.`)
    return hit
  }
  const list = (key: string): Record<string, unknown>[] => {
    const v = raw[key]
    if (v === undefined) return []
    if (!Array.isArray(v)) { errors.push(`"${key}" must be a list.`); return [] }
    if (v.length > MAX_ROWS) errors.push(`"${key}" has ${v.length} rows — up to ${MAX_ROWS} per file.`)
    return v.map((r, i) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) { errors.push(`${key} row ${i + 1} must be an object.`); return {} }
      return r as Record<string, unknown>
    })
  }
  const config: TenantConfig = {}

  // Company profile
  if (raw.company !== undefined) {
    const c = raw.company as Record<string, unknown>
    if (!c || typeof c !== 'object' || Array.isArray(c)) errors.push('"company" must be an object.')
    else {
      const company: Company = {}
      const name = text('company.name', c.name, 120)
      if (name !== undefined) { if (!name) errors.push('company.name cannot be empty.'); company.name = name }
      company.tagline = text('company.tagline', c.tagline, 120)
      company.address = text('company.address', c.address, 300)
      company.phone = text('company.phone', c.phone, 30)
      const email = text('company.email', c.email, 120)
      if (email && !EMAIL_RE.test(email)) errors.push(`company.email "${email}" is not a valid email address.`)
      company.email = email
      const gst = text('company.gstNo', c.gstNo, 15)?.toUpperCase()
      if (gst && !GST_RE.test(gst)) errors.push(`company.gstNo "${gst}" must be a 15-character GSTIN, e.g. 33AAACD1234F1ZE.`)
      company.gstNo = gst
      const web = text('company.website', c.website, 200)
      if (web) {
        let ok = false
        try { const u = new URL(web); ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') } catch { ok = false }
        if (!ok) errors.push(`company.website "${web}" must be a full address, e.g. https://www.example.com`)
      }
      company.website = web
      config.company = Object.fromEntries(Object.entries(company).filter(([, v]) => v !== undefined)) as Company
    }
  }

  // Branches
  const branchCodes = new Set<string>()
  config.branches = list('branches').map((r, i) => {
    const where = `branches row ${i + 1}`
    const code = (text(`${where}: code`, r.code, 20, true) ?? '').toUpperCase()
    if (code && !/^[A-Z0-9_-]{1,20}$/.test(code)) errors.push(`${where}: code "${code}" can use letters, numbers, - and _ (up to 20).`)
    if (branchCodes.has(code)) errors.push(`${where}: branch ${code} is listed twice.`)
    branchCodes.add(code)
    const currency = text(`${where}: currency`, r.currency, 3)?.toUpperCase() || undefined
    if (currency && !/^[A-Z]{3}$/.test(currency)) errors.push(`${where}: currency must be a 3-letter code such as INR.`)
    if (r.main !== undefined && typeof r.main !== 'boolean') errors.push(`${where}: main must be true or false.`)
    const status = oneOf(`${where}: status`, r.status, ['Active', 'Inactive'] as const)
    if (r.main === true && status === 'Inactive') errors.push(`${where}: the main branch must stay Active.`)
    return { code, name: text(`${where}: name`, r.name, 120, true) ?? '', currency, status, ...(r.main === true ? { main: true } : {}) }
  })
  if (config.branches.filter(b => b.main).length > 1) errors.push('Only one branch can be "main": true.')

  // Users (no passwords in the file — new users get a temporary one)
  const userEmails = new Set<string>()
  config.users = list('users').map((r, i) => {
    const where = `users row ${i + 1}`
    if ('password' in r || 'passwordHash' in r) errors.push(`${where}: passwords are not taken from the file — remove "password"; a temporary one is emailed.`)
    const email = (text(`${where}: email`, r.email, 200, true) ?? '').toLowerCase()
    if (email && !USER_EMAIL_RE.test(email)) errors.push(`${where}: email "${email}" is not valid.`)
    if (userEmails.has(email)) errors.push(`${where}: ${email} is listed twice.`)
    userEmails.add(email)
    const role = oneOf(`${where}: role`, r.role, USER_ROLES)
    if (r.role === undefined) errors.push(`${where}: role is required (${USER_ROLES.join(', ')}).`)
    const branch = text(`${where}: branch`, r.branch, 20)?.toUpperCase() || undefined
    return { name: text(`${where}: name`, r.name, 120, true) ?? '', email, role: role ?? 'Admin', branch, status: oneOf(`${where}: status`, r.status, ['Active', 'Inactive'] as const) }
  })

  // Categories (products may also name a category that is not listed — it is created)
  const categoryNames = new Set<string>()
  config.productCategories = list('productCategories').map((r, i) => {
    const where = `productCategories row ${i + 1}`
    const name = text(`${where}: name`, r.name, 60, true) ?? ''
    if (categoryNames.has(name.toLowerCase())) errors.push(`${where}: category "${name}" is listed twice.`)
    categoryNames.add(name.toLowerCase())
    const color = text(`${where}: color`, r.color, 7)
    if (color && !HEX_RE.test(color)) errors.push(`${where}: color must look like #2563eb.`)
    return { name, ...(color ? { color } : {}) }
  })

  // Products
  const productKeys = new Set<string>()
  config.products = list('products').map((r, i) => {
    const where = `products row ${i + 1}`
    const name = text(`${where}: name`, r.name, 200, true) ?? ''
    const code = text(`${where}: code`, r.code, 30)?.toUpperCase() || undefined
    if (code && !CODE_RE.test(code)) errors.push(`${where}: code "${code}" may only use letters, numbers and . _ / -`)
    const key = code ? `code:${code}` : `name:${name.toLowerCase()}`
    if (productKeys.has(key)) errors.push(`${where}: ${code ? `code ${code}` : `"${name}"`} appears twice in the file.`)
    productKeys.add(key)
    const hsn = text(`${where}: hsn`, r.hsn, 8)
    if (hsn && !/^\d{4,8}$/.test(hsn)) errors.push(`${where}: HSN / SAC "${hsn}" must be 4 to 8 digits.`)
    const row: ProductRow = {
      code, name, hsn,
      type: oneOf(`${where}: type`, r.type, ['Goods', 'Service'] as const),
      category: text(`${where}: category`, r.category, 60) || undefined,
      unit: text(`${where}: unit`, r.unit, 20) || undefined,
      taxPct: num(`${where}: taxPct`, r.taxPct, 0, 100),
      sellingPrice: num(`${where}: sellingPrice`, r.sellingPrice, 0, 1e12),
      purchasePrice: num(`${where}: purchasePrice`, r.purchasePrice, 0, 1e12),
      reorderLevel: num(`${where}: reorderLevel`, r.reorderLevel, 0, 1e9),
      description: text(`${where}: description`, r.description, 2000),
      status: oneOf(`${where}: status`, r.status, ['Active', 'Inactive'] as const),
      openingStock: num(`${where}: openingStock`, r.openingStock, 0, 1e9),
    }
    if (row.openingStock && row.type === 'Service') errors.push(`${where}: a service has no stock — remove openingStock.`)
    return row
  })

  // Customer / vendor groups
  const groups = (key: 'customerGroups' | 'vendorGroups'): GroupRow[] => {
    const names = new Set<string>()
    return list(key).map((r, i) => {
      const where = `${key} row ${i + 1}`
      const name = text(`${where}: name`, r.name, 60, true) ?? ''
      if (names.has(name.toLowerCase())) errors.push(`${where}: group "${name}" is listed twice.`)
      names.add(name.toLowerCase())
      const type = oneOf(`${where}: type`, r.type, ['normal', 'auto'] as const)
      const minPurchaseValue = num(`${where}: minPurchaseValue`, r.minPurchaseValue, 0, 1e12)
      if (type === 'auto' && !minPurchaseValue) errors.push(`${where}: an auto group needs "minPurchaseValue" above 0.`)
      const color = text(`${where}: color`, r.color, 7)
      if (color && !HEX_RE.test(color)) errors.push(`${where}: color must look like #2563eb.`)
      return {
        name, type, color: color || undefined, minPurchaseValue: type === 'normal' ? 0 : minPurchaseValue,
        paymentTerms: text(`${where}: paymentTerms`, r.paymentTerms, 40) || undefined,
        creditLimit: num(`${where}: creditLimit`, r.creditLimit, 0, 1e12),
        description: text(`${where}: description`, r.description, 500),
      }
    })
  }
  config.customerGroups = groups('customerGroups')
  config.vendorGroups = groups('vendorGroups')

  // Customers and vendors (same fields; vendors have no credit limit)
  const parties = (key: 'customers' | 'vendors') => {
    const seen = new Set<string>()
    return list(key).map((r, i) => {
      const where = `${key} row ${i + 1}`
      const name = text(`${where}: name`, r.name, 200, true) ?? ''
      const code = text(`${where}: code`, r.code, 30)?.toUpperCase() || undefined
      if (code && !CODE_RE.test(code)) errors.push(`${where}: code "${code}" may only use letters, numbers and . _ / -`)
      const k = code ? `code:${code}` : `name:${name.toLowerCase()}`
      if (seen.has(k)) errors.push(`${where}: ${code ? `code ${code}` : `"${name}"`} appears twice in the file.`)
      seen.add(k)
      const email = text(`${where}: email`, r.email, 120)
      if (email && !EMAIL_RE.test(email)) errors.push(`${where}: email "${email}" is not valid.`)
      const gstNo = text(`${where}: gstNo`, r.gstNo, 15)?.toUpperCase()
      if (gstNo && !GST_RE.test(gstNo)) errors.push(`${where}: GSTIN "${gstNo}" must be 15 characters.`)
      return {
        code, name, email, gstNo,
        // undefined = keep the current group; '' = no group
        group: r.group === undefined || r.group === null ? undefined : text(`${where}: group`, r.group, 60),
        contact: text(`${where}: contact`, r.contact, 120),
        phone: text(`${where}: phone`, r.phone, 30),
        address: text(`${where}: address`, r.address, 500),
        paymentTerms: text(`${where}: paymentTerms`, r.paymentTerms, 40) || undefined,
        creditLimit: key === 'customers' ? num(`${where}: creditLimit`, r.creditLimit, 0, 1e12) : undefined,
        status: oneOf(`${where}: status`, r.status, ['Active', 'Inactive'] as const),
      }
    })
  }
  config.customers = parties('customers')
  config.vendors = parties('vendors').map(({ creditLimit: _c, ...v }) => v)

  // Document templates (same rules as Business Control → Templates)
  if (raw.templates !== undefined) {
    const t = raw.templates as Record<string, unknown>
    if (!t || typeof t !== 'object' || Array.isArray(t)) errors.push('"templates" must be an object.')
    else {
      config.templates = {}
      for (const [type, design] of Object.entries(t)) {
        if (!TEMPLATE_TYPES.has(type)) { errors.push(`templates.${type}: unknown template (use ${[...TEMPLATE_TYPES].join(', ')}).`); continue }
        const clean = cleanDocTemplate(design)
        if (typeof clean === 'string') errors.push(`templates.${type}: ${clean}`)
        else config.templates[type] = clean
      }
    }
  }

  return errors.length ? { ok: false, errors: errors.slice(0, 50) } : { ok: true, config }
}

// ── Import ────────────────────────────────────────────────────────────────────

/** Next free code in a C001 / P001 style series */
async function nextCode(c: PoolClient, table: 'products' | 'customers' | 'vendors', tenantId: number, prefix: string, taken: Set<string>): Promise<string> {
  const { rows: [r] } = await c.query<{ n: number }>(
    `SELECT COALESCE(MAX(SUBSTRING(code FROM ${prefix.length + 1})::int), 0)::int AS n FROM ${table}
      WHERE tenant_id = $1 AND code ~ $2`, [tenantId, `^${prefix}[0-9]{1,9}$`])
  let n = r.n
  let code: string
  do code = `${prefix}${String(++n).padStart(3, '0')}`; while (taken.has(code))
  taken.add(code)
  return code
}

/** Columns present in a row (left-out fields keep their current value on update) */
function present(map: Record<string, unknown>) {
  return Object.entries(map).filter(([, v]) => v !== undefined) as [string, unknown][]
}

/** Update the row (id) or insert a new one; returns the row's id */
async function upsert(c: PoolClient, table: 'products' | 'customers' | 'vendors', tenantId: number, id: number | null, cols: [string, unknown][]): Promise<number | null> {
  if (id) {
    if (!cols.length) return id
    const sets = cols.map(([k], i) => `${k} = $${i + 3}`).join(', ')
    await c.query(`UPDATE ${table} SET ${sets}, deleted_at = NULL WHERE id = $1 AND tenant_id = $2`, [id, tenantId, ...cols.map(([, v]) => v)])
    return id
  }
  const names = ['tenant_id', ...cols.map(([k]) => k)]
  const { rows: [row] } = await c.query<{ id: number }>(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    [tenantId, ...cols.map(([, v]) => v)])
  return row?.id ?? null
}

/** limits: plan maximums (-1 = unlimited) checked before anything is saved — for imports by the organisation's own users */
export async function importTenantConfig(tenantId: number, cfg: TenantConfig,
  opts: { limits?: { customers: number; vendors: number; products: number } } = {}): Promise<ImportSummary> {
  const summary: ImportSummary = {
    company: false, branches: { created: 0, updated: 0 }, users: { created: 0, updated: 0, passwords: [] }, categories: { created: 0, updated: 0 }, products: { created: 0, updated: 0 }, customers: { created: 0, updated: 0 }, templates: [],
    customerGroups: { created: 0, updated: 0 }, vendorGroups: { created: 0, updated: 0 }, vendors: { created: 0, updated: 0 },
  }
  const newUsers: UserRow[] = []
  const c = await poolForTenant(tenantId).connect()
  try {
    await c.query('BEGIN')
    const fail = (msg: string): never => { throw new ConfigImportError(msg) }

    // Branches — the main one first, so records created below are stamped with its final code
    const branchRows = [...(cfg.branches ?? [])].sort((a, b) => Number(!!b.main) - Number(!!a.main))
    for (const b of branchRows) {
      const { rows: [main] } = await c.query<{ id: number; code: string }>('SELECT id, code FROM branches WHERE tenant_id = $1 AND is_main', [tenantId])
      const { rows: [same] } = await c.query<{ id: number; is_main: boolean }>('SELECT id, is_main FROM branches WHERE tenant_id = $1 AND code = $2', [tenantId, b.code])
      if (b.main && main && main.code !== b.code) {
        if (same) fail(`branches: ${b.code} already exists as another branch, so the main branch (${main.code}) can't take that code.`)
        await renameBranch(c, tenantId, main.code, b.code)
        await c.query('UPDATE branches SET name = $2, currency = COALESCE($3, currency), status = \'Active\' WHERE id = $1', [main.id, b.name, b.currency ?? null])
        summary.branches.updated++
      } else if (same || (b.main && main)) {
        const id = same?.id ?? main!.id
        if ((same?.is_main || b.main) && b.status === 'Inactive') fail(`branches: ${b.code} is the main branch and must stay Active.`)
        await c.query('UPDATE branches SET name = $2, currency = COALESCE($3, currency), status = COALESCE($4, status) WHERE id = $1',
          [id, b.name, b.currency ?? null, b.status ?? null])
        summary.branches.updated++
      } else {
        await c.query('INSERT INTO branches (tenant_id, code, name, currency, status, is_main) VALUES ($1, $2, $3, COALESCE($4, \'INR\'), COALESCE($5, \'Active\'), $6)',
          [tenantId, b.code, b.name, b.currency ?? null, b.status ?? null, !!b.main && !main])
        summary.branches.created++
      }
    }

    // Users — checked here (so a problem changes nothing); existing ones updated now, new ones added after COMMIT
    const { rows: branchList } = await c.query<{ code: string; is_main: boolean }>('SELECT code, is_main FROM branches WHERE tenant_id = $1', [tenantId])
    const mainCode = branchList.find(b => b.is_main)?.code ?? 'MAIN'
    for (const u of cfg.users ?? []) {
      if (u.branch && !branchList.some(b => b.code === u.branch)) fail(`users: ${u.email} is given branch ${u.branch}, which does not exist — add it under "branches".`)
      const { rows: [dir] } = await masterPool.query<{ tenant_id: number }>('SELECT tenant_id FROM user_directory WHERE LOWER(email) = $1', [u.email])
      if (dir && dir.tenant_id !== tenantId) fail(`users: ${u.email} already has an account in another organisation — use a different email.`)
      const { rows: [hit] } = await c.query<{ id: number }>('SELECT id FROM app_users WHERE tenant_id = $1 AND LOWER(email) = $2', [tenantId, u.email])
      if (hit) {
        await c.query('UPDATE app_users SET name = $2, role = $3, branch_code = COALESCE($4, branch_code), status = COALESCE($5, status) WHERE id = $1',
          [hit.id, u.name, u.role, u.branch ?? null, u.status ?? null])
        summary.users.updated++
      } else newUsers.push({ ...u, branch: u.branch ?? mainCode })
    }

    // Categories: listed ones, then any a product names that does not exist yet
    const catId = new Map<string, number>()
    const { rows: cats } = await c.query<{ id: number; name: string }>(
      'SELECT id, name FROM product_categories WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY id', [tenantId])
    for (const r of cats) if (!catId.has(r.name.toLowerCase())) catId.set(r.name.toLowerCase(), r.id)
    const wanted = [...(cfg.productCategories ?? [])]
    for (const p of cfg.products ?? []) {
      if (p.category && !wanted.some(w => w.name.toLowerCase() === p.category!.toLowerCase())) wanted.push({ name: p.category })
    }
    for (const cat of wanted) {
      let id = catId.get(cat.name.toLowerCase())
      if (!id) {
        // A deleted category of that name comes back (e.g. the catalogue was cleared before uploading it again)
        const { rows: [gone] } = await c.query<{ id: number }>(
          `UPDATE product_categories SET deleted_at = NULL WHERE id = (
             SELECT id FROM product_categories WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 1)
           RETURNING id`, [tenantId, cat.name])
        if (gone) { id = gone.id; catId.set(cat.name.toLowerCase(), id); if (!cat.color) { summary.categories.updated++; continue } }
      }
      if (id) {
        if (cat.color) { await c.query('UPDATE product_categories SET color = $1 WHERE id = $2', [cat.color, id]); summary.categories.updated++ }
      } else {
        const { rows: [r] } = await c.query<{ id: number }>(
          'INSERT INTO product_categories (tenant_id, name, color) VALUES ($1, $2, COALESCE($3, \'#64748b\')) RETURNING id',
          [tenantId, cat.name, cat.color ?? null])
        catId.set(cat.name.toLowerCase(), r.id)
        summary.categories.created++
      }
    }

    // Products — matched by code (also a deleted one, which comes back), else by name
    const productCodes = new Set<string>()
    for (const p of cfg.products ?? []) {
      const { rows: [hit] } = p.code
        ? await c.query<{ id: number }>('SELECT id FROM products WHERE tenant_id = $1 AND UPPER(code) = $2', [tenantId, p.code])
        : await c.query<{ id: number }>('SELECT id FROM products WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND deleted_at IS NULL ORDER BY id LIMIT 1', [tenantId, p.name])
      const cols = present({
        name: p.name, type: p.type, category_id: p.category ? catId.get(p.category.toLowerCase()) : undefined,
        unit: p.unit, hsn: p.hsn, tax_pct: p.taxPct, selling_price: p.sellingPrice, purchase_price: p.purchasePrice,
        reorder_level: p.reorderLevel, description: p.description, status: p.status,
      })
      if (hit) {
        await upsert(c, 'products', tenantId, hit.id, cols); summary.products.updated++
        // Existing stock only changes through movements — the file's starting figure is not applied again
        if (p.openingStock) summary.products.stockSkipped = (summary.products.stockSkipped ?? 0) + 1
      } else {
        const code = p.code ?? await nextCode(c, 'products', tenantId, p.type === 'Service' ? 'S' : 'P', productCodes)
        const id = await upsert(c, 'products', tenantId, null, [['code', code], ...cols])
        summary.products.created++
        // A new product's starting stock: an "Opening Stock" movement, as when it is added with stock in the app
        if (id && p.openingStock && p.type !== 'Service') {
          const cost = p.purchasePrice ?? 0
          await c.query(
            `INSERT INTO stock_movements (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost, reference_no, notes)
             VALUES ($1,$2,$3,'Opening Stock',$4,$5,$6,$7,$8,$9,$10,'Opening stock','From the imported config file')`,
            [tenantId, `OPEN-${id}-${code}`.slice(0, 40), todayStr(), id, code, p.name, p.unit ?? 'Nos', p.openingStock, cost, Math.round(p.openingStock * cost * 100) / 100])
          await c.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2 AND tenant_id = $3', [p.openingStock, id, tenantId])
          await postOpeningStock(c, tenantId, `OPEN-${id}-${code}`.slice(0, 40), todayStr(), '', p.openingStock * cost, `${code} ${p.name}`)
          summary.products.openingStock = (summary.products.openingStock ?? 0) + 1
        }
      }
    }

    // Customer / vendor groups (matched by name), then the customers and vendors in them
    const customerGroupRules = await importGroups(c, 'customer_groups', tenantId, cfg.customerGroups ?? [], summary.customerGroups)
    const vendorGroupRules = await importGroups(c, 'vendor_groups', tenantId, cfg.vendorGroups ?? [], summary.vendorGroups)
    await importParties(c, 'customers', tenantId, cfg.customers ?? [], customerGroupRules, summary.customers)
    await importParties(c, 'vendors', tenantId, cfg.vendors ?? [], vendorGroupRules, summary.vendors)

    // Templates: the given fields are merged into each saved design
    for (const [type, design] of Object.entries(cfg.templates ?? {})) {
      await c.query('INSERT INTO system_config (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING', [tenantId])
      await c.query(
        `UPDATE system_config SET doc_templates = jsonb_set(COALESCE(doc_templates, '{}'::jsonb), $2::text[],
           COALESCE(doc_templates -> $3, '{}'::jsonb) || $4::jsonb), updated_at = NOW() WHERE tenant_id = $1`,
        [tenantId, [type], type, JSON.stringify(design)])
      summary.templates.push(type)
    }

    // Plan limits: refuse the whole file when the new rows would go over them
    for (const table of ['customers', 'vendors', 'products'] as const) {
      const max = opts.limits?.[table]
      if (max === undefined || max < 0 || !summary[table].created) continue
      const { rows: [n] } = await c.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${table} WHERE tenant_id = $1 AND deleted_at IS NULL`, [tenantId])
      if (n.n > max) fail(`Plan limit: your plan allows up to ${max} ${table}; importing this file would make ${n.n}. Upgrade your plan or import fewer new ${table}.`)
    }

    await c.query('COMMIT')
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {})
    throw err
  } finally { c.release() }

  // Company profile lives on the tenant row (master DB)
  const company = present({
    name: cfg.company?.name, tagline: cfg.company?.tagline, address: cfg.company?.address, phone: cfg.company?.phone,
    email: cfg.company?.email, website: cfg.company?.website, gst_no: cfg.company?.gstNo,
  })
  if (company.length) {
    await masterPool.query(`UPDATE tenants SET ${company.map(([k], i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [tenantId, ...company.map(([, v]) => v)])
    await syncTenantRow(tenantId)
    summary.company = true
  }

  // New users: master directory + tenant DB, temporary password emailed and returned once
  const { rows: [org] } = await masterPool.query('SELECT name FROM tenants WHERE id = $1', [tenantId])
  for (const u of newUsers) {
    const made = await createTenantUser({ id: tenantId, name: org?.name ?? '' }, { name: u.name, email: u.email, role: u.role, status: u.status ?? 'Active', branch: u.branch })
    if ('error' in made) throw new ConfigImportError(`users: ${made.error} The rest of the file was imported.`)
    summary.users.created++
    if (made.tempPassword) summary.users.passwords.push({ name: u.name, email: u.email, tempPassword: made.tempPassword })
  }
  return summary
}

type GroupRule = { name: string; type: string; paymentTerms: string; creditLimit: number }

/** Add / update groups by name (a deleted one with the same name comes back). Returns every group of the table by lower-case name. */
async function importGroups(c: PoolClient, table: 'customer_groups' | 'vendor_groups', tenantId: number, rows: GroupRow[], count: { created: number; updated: number }) {
  for (const g of rows) {
    const { rows: [hit] } = await c.query<{ id: number }>(
      `SELECT id FROM ${table} WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) ORDER BY deleted_at NULLS FIRST, id LIMIT 1`, [tenantId, g.name])
    const cols = present({
      name: g.name, group_type: g.type, payment_terms: g.paymentTerms, credit_limit: g.creditLimit,
      min_purchase_value: g.minPurchaseValue, color: g.color, description: g.description,
    })
    if (hit) {
      await c.query(`UPDATE ${table} SET ${cols.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, deleted_at = NULL WHERE id = $1`, [hit.id, ...cols.map(([, v]) => v)])
      count.updated++
    } else {
      const names = ['tenant_id', ...cols.map(([k]) => k)]
      await c.query(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`, [tenantId, ...cols.map(([, v]) => v)])
      count.created++
    }
  }
  const { rows: all } = await c.query<{ name: string; group_type: string; payment_terms: string; credit_limit: string }>(
    `SELECT name, group_type, payment_terms, credit_limit FROM ${table} WHERE tenant_id = $1 AND deleted_at IS NULL`, [tenantId])
  return new Map<string, GroupRule>(all.map(g => [g.name.toLowerCase(), { name: g.name, type: g.group_type, paymentTerms: g.payment_terms, creditLimit: Number(g.credit_limit) }]))
}

/**
 * Customers or vendors — matched by code (a deleted one comes back), else by name. A row put in a
 * normal group takes the group's payment terms (customers: and credit limit), as the app's forms do.
 */
async function importParties(c: PoolClient, table: 'customers' | 'vendors', tenantId: number, rows: (CustomerRow | VendorRow)[],
                             rules: Map<string, GroupRule>, count: { created: number; updated: number }) {
  const isCustomer = table === 'customers'
  const groupCol = isCustomer ? 'cust_group' : 'vendor_group'
  const codes = new Set<string>()
  for (const r of rows) {
    let group = r.group
    let terms = r.paymentTerms
    let limit = isCustomer ? (r as CustomerRow).creditLimit : undefined
    if (group) {
      const rule = rules.get(group.toLowerCase())
      const list = `"${isCustomer ? 'customerGroups' : 'vendorGroups'}"`
      if (!rule) throw new ConfigImportError(`${table}: "${r.name}" is in group "${group}", which does not exist — add it under ${list} or leave "group" empty.`)
      if (rule.type === 'auto') throw new ConfigImportError(`${table}: "${r.name}" can't be put in "${rule.name}" — it is an automatic group (filled by purchase value).`)
      group = rule.name
      terms = rule.paymentTerms
      if (isCustomer) limit = rule.creditLimit
    }
    const { rows: [hit] } = r.code
      ? await c.query<{ id: number }>(`SELECT id FROM ${table} WHERE tenant_id = $1 AND UPPER(code) = $2`, [tenantId, r.code])
      : await c.query<{ id: number }>(`SELECT id FROM ${table} WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND deleted_at IS NULL ORDER BY id LIMIT 1`, [tenantId, r.name])
    const cols = present({
      name: r.name, [groupCol]: group, contact: r.contact, email: r.email, phone: r.phone, address: r.address,
      gst_no: r.gstNo, payment_terms: terms, ...(isCustomer ? { credit_limit: limit } : {}), status: r.status,
    })
    if (hit) { await upsert(c, table, tenantId, hit.id, cols); count.updated++ }
    else {
      // Customers follow the organisation's customer code series; vendors V001 …
      const code = r.code ?? (isCustomer ? await nextSeriesNo(c, seriesByKey('customer')!, tenantId) : await nextCode(c, table, tenantId, 'V', codes))
      // Group is optional: a new row without one gets none (not a column default such as 'Retail')
      await upsert(c, table, tenantId, null, [['code', code], ...(group === undefined ? [[groupCol, ''] as [string, unknown]] : []), ...cols])
      count.created++
    }
  }
}

/**
 * Give a branch a new code everywhere it is used (users, products, documents…). Refused once ledger
 * postings carry the old code — the books are not rewritten.
 */
async function renameBranch(c: PoolClient, tenantId: number, from: string, to: string) {
  const { rows: tables } = await c.query<{ table_name: string }>(
    `SELECT DISTINCT a.table_name FROM information_schema.columns a
       JOIN information_schema.columns b ON b.table_name = a.table_name AND b.table_schema = a.table_schema AND b.column_name = 'tenant_id'
      WHERE a.column_name = 'branch_code' AND a.table_schema = 'public' AND a.table_name <> 'branches'`)
  if (tables.some(t => t.table_name === 'ledger_entries')) {
    const { rows: [l] } = await c.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM ledger_entries WHERE tenant_id = $1 AND branch_code = $2', [tenantId, from])
    if (l.n > 0) throw new ConfigImportError(`branches: the main branch ${from} already has ${l.n} ledger posting(s), so its code can't change to ${to}. Use code ${from} in the file (the name can change).`)
  }
  await c.query('UPDATE branches SET code = $3 WHERE tenant_id = $1 AND code = $2', [tenantId, from, to])
  for (const { table_name } of tables) {
    await c.query(`UPDATE "${table_name}" SET branch_code = $3 WHERE tenant_id = $1 AND branch_code = $2`, [tenantId, from, to])
  }
}

// ── Export ────────────────────────────────────────────────────────────────────

/** The organisation's current set-up in the same format (download, edit, upload again) */
export async function exportTenantConfig(tenantId: number, sections?: readonly string[]) {
  const db = poolForTenant(tenantId)
  const { rows: [t] } = await masterPool.query('SELECT name, tagline, address, phone, email, website, gst_no FROM tenants WHERE id = $1', [tenantId])
  const { rows: cats } = await db.query('SELECT id, name, color FROM product_categories WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY name', [tenantId])
  const catName = new Map(cats.map(r => [r.id as number, r.name as string]))
  const { rows: products } = await db.query(
    `SELECT code, name, type, category_id, unit, hsn, tax_pct, selling_price, purchase_price, reorder_level, description, status
       FROM products WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY code`, [tenantId])
  const { rows: customers } = await db.query(
    `SELECT code, name, cust_group, contact, email, phone, address, gst_no, payment_terms, credit_limit, status
       FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY code`, [tenantId])
  const { rows: [sc] } = await db.query('SELECT doc_templates FROM system_config WHERE tenant_id = $1', [tenantId])
  const { rows: branches } = await db.query('SELECT code, name, currency, status, is_main FROM branches WHERE tenant_id = $1 ORDER BY is_main DESC, code', [tenantId])
  const { rows: users } = await db.query('SELECT name, email, role, branch_code, status FROM app_users WHERE tenant_id = $1 ORDER BY name', [tenantId])
  const { rows: vendors } = await db.query(
    `SELECT code, name, vendor_group, contact, email, phone, address, gst_no, payment_terms, status
       FROM vendors WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY code`, [tenantId])
  const groupRows = async (table: 'customer_groups' | 'vendor_groups') => (await db.query(
    `SELECT name, group_type, payment_terms, credit_limit, min_purchase_value, color, description
       FROM ${table} WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY name`, [tenantId])).rows.map(g => tidy({
    name: g.name, type: g.group_type, paymentTerms: g.payment_terms, creditLimit: Number(g.credit_limit),
    ...(g.group_type === 'auto' ? { minPurchaseValue: Number(g.min_purchase_value) } : {}), color: g.color, description: g.description,
  }))
  const tidy = <T extends Record<string, unknown>>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')) as Partial<T>
  const all = {
    company: tidy({ name: t?.name, tagline: t?.tagline, address: t?.address, phone: t?.phone, email: t?.email, website: t?.website, gstNo: t?.gst_no }),
    branches: branches.map(r => ({ ...tidy({ code: r.code, name: r.name, currency: r.currency, status: r.status }), ...(r.is_main ? { main: true } : {}) })),
    users: users.filter(r => r.role !== 'Super Admin').map(r => tidy({ name: r.name, email: r.email, role: r.role, branch: r.branch_code, status: r.status })),
    productCategories: cats.map(r => tidy({ name: r.name, color: r.color })),
    products: products.map(r => tidy({
      code: r.code, name: r.name, type: r.type, category: r.category_id ? catName.get(r.category_id) : undefined, unit: r.unit, hsn: r.hsn,
      taxPct: Number(r.tax_pct), sellingPrice: Number(r.selling_price), purchasePrice: Number(r.purchase_price),
      reorderLevel: Number(r.reorder_level), description: r.description, status: r.status,
    })),
    customerGroups: await groupRows('customer_groups'),
    customers: customers.map(r => tidy({
      code: r.code, name: r.name, group: r.cust_group, contact: r.contact, email: r.email, phone: r.phone, address: r.address,
      gstNo: r.gst_no, paymentTerms: r.payment_terms, creditLimit: Number(r.credit_limit), status: r.status,
    })),
    vendorGroups: await groupRows('vendor_groups'),
    vendors: vendors.map(r => tidy({
      code: r.code, name: r.name, group: r.vendor_group, contact: r.contact, email: r.email, phone: r.phone, address: r.address,
      gstNo: r.gst_no, paymentTerms: r.payment_terms, status: r.status,
    })),
    templates: sc?.doc_templates ?? {},
  }
  // Only the chosen sections (all when none are named), in the file's usual order
  const wanted = sections?.length ? CONFIG_SECTIONS.filter(s => sections.includes(s)) : CONFIG_SECTIONS
  return {
    format: CONFIG_FORMAT, version: 1, exportedAt: new Date().toISOString(),
    ...Object.fromEntries(wanted.map(s => [s, all[s]])),
  }
}
