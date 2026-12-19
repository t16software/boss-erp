import { Router } from 'express'
// Plans are platform data — always in the master DB
import { masterPool as pool } from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'

const router = Router()
router.use(authenticate)

/** GET /api/plans/available — Active plans for the upgrade page. A tenant sees the ones shown on sign-up and
 *  its own plan; other private plans (e.g. Angel) are shown only to the Super Admin. */
router.get('/available', async (req, res, next) => {
  try {
    // Platform support inside an organisation is the Super Admin too
    const { rows } = req.user!.role === 'Super Admin' || req.user!.support
      ? await pool.query(`SELECT * FROM plans WHERE status = 'Active' ORDER BY monthly_price`)
      // …plus the organisation's own plan, even a private one — so Billing & Plan can show it
      : await pool.query(`SELECT * FROM plans WHERE status = 'Active' AND (is_platform OR id = (SELECT plan_id FROM tenants WHERE id = $1)) ORDER BY monthly_price`, [req.user!.tenantId])
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

/** GET /api/plans — Super Admin sees all plans; others see only their tenant's */
router.get('/', async (req, res, next) => {
  try {
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const tenantId = req.user!.tenantId
    const { rows } = isSuperAdmin
      ? await pool.query('SELECT * FROM plans ORDER BY monthly_price')
      : await pool.query('SELECT * FROM plans WHERE tenant_id = $1 ORDER BY monthly_price', [tenantId])
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

/** POST /api/plans */
router.post('/', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const tenantId = req.user!.tenantId
    const b = req.body as {
      name: string; description?: string; monthlyPrice?: number; annualPrice?: number
      currency?: string; maxUsers?: number; maxBranches?: number
      maxWarehouses?: number; maxProducts?: number; maxInvoices?: number
      maxCustomers?: number; maxVendors?: number
      documentStorageMb?: number; freeExtensions?: number
      reportLevel?: string; supportLevel?: string
      includedModules?: string[]; features?: string[]; status?: string
      isPopular?: boolean; isPlatform?: boolean
    }
    if (!b.name?.trim()) { res.status(400).json({ error: 'Plan name is required' }); return }
    const { rows } = await pool.query(
      `INSERT INTO plans
         (tenant_id, name, description, monthly_price, annual_price, currency,
          max_users, max_branches, max_warehouses,
          max_products, max_invoices, max_customers, max_vendors,
          document_storage_mb, free_extensions, report_level, support_level,
          included_modules, features, status, is_popular, is_platform)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
       RETURNING *`,
      [
        tenantId, b.name.trim(), b.description ?? '', b.monthlyPrice ?? 0, b.annualPrice ?? 0,
        b.currency ?? 'INR', b.maxUsers ?? 5, b.maxBranches ?? 1, b.maxWarehouses ?? 1,
        b.maxProducts ?? -1, b.maxInvoices ?? -1, b.maxCustomers ?? -1, b.maxVendors ?? -1,
        b.documentStorageMb ?? 0, b.freeExtensions ?? 0,
        b.reportLevel ?? 'Basic', b.supportLevel ?? 'Payable',
        b.includedModules ?? [], b.features ?? [],
        b.status ?? 'Draft', b.isPopular ?? false, b.isPlatform ?? false
      ]
    )
    res.status(201).json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/** PUT /api/plans/:id */
router.put('/:id', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const tenantId = req.user!.tenantId
    const b = req.body as {
      name?: string; description?: string; monthlyPrice?: number; annualPrice?: number
      currency?: string; maxUsers?: number; maxBranches?: number
      maxWarehouses?: number; maxProducts?: number; maxInvoices?: number
      maxCustomers?: number; maxVendors?: number
      documentStorageMb?: number; freeExtensions?: number
      reportLevel?: string; supportLevel?: string
      includedModules?: string[]; features?: string[]; status?: string
      isPopular?: boolean; isPlatform?: boolean
    }
    const map: [string, unknown][] = [
      ['name', b.name], ['description', b.description],
      ['monthly_price', b.monthlyPrice], ['annual_price', b.annualPrice],
      ['currency', b.currency], ['max_users', b.maxUsers], ['max_branches', b.maxBranches],
      ['max_warehouses', b.maxWarehouses], ['max_products', b.maxProducts],
      ['max_invoices', b.maxInvoices], ['max_customers', b.maxCustomers],
      ['max_vendors', b.maxVendors], ['document_storage_mb', b.documentStorageMb],
      ['free_extensions', b.freeExtensions], ['report_level', b.reportLevel],
      ['support_level', b.supportLevel],
      ['included_modules', b.includedModules], ['features', b.features],
      ['status', b.status], ['is_popular', b.isPopular], ['is_platform', b.isPlatform],
    ].filter(([, v]) => v !== undefined) as [string, unknown][]
    if (map.length === 0) { res.status(400).json({ error: 'Nothing to update' }); return }
    const sets = map.map(([col], i) => `${col} = $${i + 2}`).join(', ')
    const vals = map.map(([, v]) => v)
    const { rows } = isSuperAdmin
      ? await pool.query(
          `UPDATE plans SET ${sets} WHERE id = $1 RETURNING *`,
          [req.params.id, ...vals]
        )
      : await pool.query(
          `UPDATE plans SET ${sets} WHERE id = $1 AND tenant_id = $${vals.length + 2} RETURNING *`,
          [req.params.id, ...vals, tenantId]
        )
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    res.json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/** DELETE /api/plans/:id */
router.delete('/:id', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const tenantId = req.user!.tenantId
    const { rowCount } = isSuperAdmin
      ? await pool.query('DELETE FROM plans WHERE id = $1', [req.params.id])
      : await pool.query('DELETE FROM plans WHERE id = $1 AND tenant_id = $2', [req.params.id, tenantId])
    if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
    res.status(204).send()
  } catch (err) { next(err) }
})

export default router
