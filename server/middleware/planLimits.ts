/**
 * Plan-limit enforcement middleware
 *
 * Checks the tenant's subscribed plan limits before allowing create (POST)
 * operations. Returns HTTP 402 Payment Required when a limit is reached.
 *
 * Limit value of -1 means unlimited.
 * Super Admin is never restricted.
 */
import type { Request, Response, NextFunction } from 'express'
import pool, { masterPool } from '../db.js'
import { getPolicy } from '../lib/tenantPolicy.js'

interface PlanLimits {
  max_users:        number
  max_branches:     number
  max_warehouses:   number
  max_products:     number
  max_invoices:     number
  max_customers:    number
  max_vendors:      number
}

/** Fetch the tenant's plan limits. Returns generous defaults if no plan is set. */
async function getTenantPlanLimits(tenantId: number): Promise<PlanLimits> {
  // tenants + plans are platform tables in the master DB; counts below hit the tenant DB
  const { rows } = await masterPool.query<PlanLimits>(
    `SELECT p.max_users, p.max_branches, p.max_warehouses,
            p.max_products, p.max_invoices, p.max_customers, p.max_vendors
     FROM tenants t
     LEFT JOIN plans p ON p.id = t.plan_id
     WHERE t.id = $1`,
    [tenantId]
  )
  const row = rows[0]
  // No plan attached — unlimited (Super Admin tenant or legacy data)
  const base: PlanLimits = !row || row.max_users === null
    ? { max_users: -1, max_branches: -1, max_warehouses: -1, max_products: -1, max_invoices: -1, max_customers: -1, max_vendors: -1 }
    : row
  // The Super Admin's overrides for this organisation (Tenant Management → Access & flow → Data)
  const o = (await getPolicy(tenantId)).data.limits
  return {
    max_users: o.users ?? base.max_users, max_branches: o.branches ?? base.max_branches, max_warehouses: o.warehouses ?? base.max_warehouses,
    max_products: o.products ?? base.max_products, max_invoices: o.invoices ?? base.max_invoices,
    max_customers: o.customers ?? base.max_customers, max_vendors: o.vendors ?? base.max_vendors,
  }
}

/** Document storage allowed (MB, -1 = unlimited): the organisation's override, else its plan's */
export async function storageLimitMb(tenantId: number): Promise<number> {
  const o = (await getPolicy(tenantId)).data.limits.storageMb
  if (o !== undefined) return o
  const { rows: [r] } = await masterPool.query(`SELECT p.document_storage_mb FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id WHERE t.id = $1`, [tenantId])
  const v = r?.document_storage_mb
  return v === null || v === undefined ? -1 : Number(v)
}

/** Plan maximums for the master-data imports (-1 = unlimited) */
export async function masterDataLimits(tenantId: number): Promise<{ customers: number; vendors: number; products: number }> {
  const l = await getTenantPlanLimits(tenantId)
  return { customers: l.max_customers, vendors: l.max_vendors, products: l.max_products }
}

/** Count current active rows for a tenant in a given table */
async function countRows(table: string, tenantId: number, extraWhere = ''): Promise<number> {
  const sql = `SELECT COUNT(*)::int AS n FROM ${table} WHERE tenant_id = $1${extraWhere ? ' AND ' + extraWhere : ''}`
  const { rows } = await pool.query<{ n: number }>(sql, [tenantId])
  return rows[0]?.n ?? 0
}

function limitReached(current: number, max: number): boolean {
  if (max === -1) return false   // -1 = unlimited
  return current >= max
}

function overLimitError(entity: string, max: number) {
  return `Plan limit reached: your plan allows up to ${max} ${entity}. Upgrade your plan to add more.`
}

// ── Factory functions — one middleware per resource type ──────────────────────

export function limitUsers() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user!.role === 'Super Admin') { next(); return }
      const tenantId = req.user!.tenantId
      const limits   = await getTenantPlanLimits(tenantId)
      if (limitReached(await countRows('app_users', tenantId, "status = 'Active'"), limits.max_users)) {
        res.status(402).json({ error: overLimitError('users', limits.max_users) }); return
      }
      next()
    } catch (err) { next(err) }
  }
}

export function limitBranches() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user!.role === 'Super Admin') { next(); return }
      const tenantId = req.user!.tenantId
      const limits   = await getTenantPlanLimits(tenantId)
      if (limitReached(await countRows('branches', tenantId), limits.max_branches)) {
        res.status(402).json({ error: overLimitError('branches', limits.max_branches) }); return
      }
      next()
    } catch (err) { next(err) }
  }
}

export function limitWarehouses() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user!.role === 'Super Admin') { next(); return }
      const tenantId = req.user!.tenantId
      const limits   = await getTenantPlanLimits(tenantId)
      if (limitReached(await countRows('warehouses', tenantId), limits.max_warehouses)) {
        res.status(402).json({ error: overLimitError('warehouses', limits.max_warehouses) }); return
      }
      next()
    } catch (err) { next(err) }
  }
}

export function limitProducts() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user!.role === 'Super Admin') { next(); return }
      const tenantId = req.user!.tenantId
      const limits   = await getTenantPlanLimits(tenantId)
      if (limitReached(await countRows('products', tenantId, "deleted_at IS NULL"), limits.max_products)) {
        res.status(402).json({ error: overLimitError('products', limits.max_products) }); return
      }
      next()
    } catch (err) { next(err) }
  }
}

export function limitCustomers() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user!.role === 'Super Admin') { next(); return }
      const tenantId = req.user!.tenantId
      const limits   = await getTenantPlanLimits(tenantId)
      if (limitReached(await countRows('customers', tenantId, "deleted_at IS NULL"), limits.max_customers)) {
        res.status(402).json({ error: overLimitError('customers', limits.max_customers) }); return
      }
      next()
    } catch (err) { next(err) }
  }
}

export function limitVendors() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user!.role === 'Super Admin') { next(); return }
      const tenantId = req.user!.tenantId
      const limits   = await getTenantPlanLimits(tenantId)
      // Deleted vendors don't count toward the plan limit (same as customers / products)
      if (limitReached(await countRows('vendors', tenantId, "deleted_at IS NULL"), limits.max_vendors)) {
        res.status(402).json({ error: overLimitError('vendors', limits.max_vendors) }); return
      }
      next()
    } catch (err) { next(err) }
  }
}

/** Invoices = sales invoices + purchase invoices combined */
export function limitInvoices() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user!.role === 'Super Admin') { next(); return }
      const tenantId = req.user!.tenantId
      const limits   = await getTenantPlanLimits(tenantId)
      if (limits.max_invoices === -1) { next(); return }
      // Count across both sales_invoices and purchase_invoices
      const [s, p] = await Promise.all([
        countRows('sales_invoices',    tenantId, "deleted_at IS NULL"),
        countRows('purchase_invoices', tenantId, "deleted_at IS NULL"),
      ])
      if (limitReached(s + p, limits.max_invoices)) {
        res.status(402).json({ error: overLimitError('invoices', limits.max_invoices) }); return
      }
      next()
    } catch (err) { next(err) }
  }
}
