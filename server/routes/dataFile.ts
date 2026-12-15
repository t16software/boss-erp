/**
 * /api/data-file — Import / Export on the Customers, Vendors and Products pages.
 * Same JSON format as the tenant configuration file (lib/tenantConfig.ts), limited to master data:
 *
 *   GET  /?sections=customerGroups,customers   download those sections of this organisation
 *   POST /            (?dryRun=1 only checks)  import a file: adds new rows, updates matching ones
 *
 * Only customer / vendor groups, customers, vendors, product categories and products are accepted
 * here — company, branches, users and templates stay with Tenant Management. Imports are for
 * Admins (whole-organisation data) and respect the plan's customer / vendor / product limits.
 */
import { Router } from 'express'
import { authenticate, requireRole } from '../middleware/auth.js'
import { masterDataLimits } from '../middleware/planLimits.js'
import { parseTenantConfig, importTenantConfig, exportTenantConfig, ConfigImportError } from '../lib/tenantConfig.js'

export const DATA_SECTIONS = ['customerGroups', 'customers', 'vendorGroups', 'vendors', 'productCategories', 'products'] as const

const router = Router()
router.use(authenticate)

router.get('/', async (req, res) => {
  const asked = typeof req.query.sections === 'string' ? req.query.sections.split(',').map(s => s.trim()) : []
  const sections = DATA_SECTIONS.filter(s => asked.includes(s))
  res.json(await exportTenantConfig(req.user!.tenantId, sections.length ? sections : DATA_SECTIONS))
})

router.post('/', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const body = req.body as Record<string, unknown>
  const other = Object.keys(body ?? {}).filter(k => !['format', 'version', 'exportedAt', ...DATA_SECTIONS].includes(k))
  if (other.length) {
    res.status(400).json({ error: 'This file has sections that can only be imported by the platform administrator.',
      details: [`Remove ${other.map(k => `"${k}"`).join(', ')} — here you can import ${DATA_SECTIONS.join(', ')}.`] })
    return
  }
  const parsed = parseTenantConfig(body)
  if (!parsed.ok) { res.status(400).json({ error: `The file has ${parsed.errors.length} problem(s).`, details: parsed.errors }); return }
  if (req.query.dryRun === '1') { res.json({ ok: true, dryRun: true }); return }
  try {
    const tenantId = req.user!.tenantId
    const limits = req.user!.role === 'Super Admin' ? undefined : await masterDataLimits(tenantId)
    res.json({ ok: true, summary: await importTenantConfig(tenantId, parsed.config, { limits }) })
  } catch (err) {
    if (err instanceof ConfigImportError) { res.status(400).json({ error: 'The file could not be imported.', details: [err.message] }); return }
    throw err
  }
})

export default router
