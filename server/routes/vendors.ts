import { Router } from 'express'
import { crudRouter } from '../lib/crud.js'
import { limitVendors } from '../middleware/planLimits.js'
import { authenticate } from '../middleware/auth.js'
import { codeNotReused } from '../lib/codes.js'
import pool, { withAllBranches } from '../db.js'

const groupsRouter = crudRouter({
  table: 'vendor_groups',
  orderBy: 'name',
  searchColumns: ['name'],
  softDelete: true,
})

const vendorsRouter = crudRouter({
  table: 'vendors',
  orderBy: 'name',
  searchColumns: ['name', 'code', 'email', 'phone'],
  columnMap: { vendor_group: 'group', auto_group: 'autoGroup' },
  softDelete: true,
  preCreate: [limitVendors(), codeNotReused('vendors', 'code', 'code', 'vendor')],
})

const router = Router()
router.use('/groups', groupsRouter)
router.put('/:id', authenticate, codeNotReused('vendors', 'code', 'code', 'vendor'))

/**
 * GET /api/vendors/next-code — a free code for a vendor added on the fly (Quick GRN): V001, V002 … after the
 * highest V-number used by any vendor — live or deleted, in any branch — so it never repeats one.
 */
router.get('/next-code', authenticate, async (req, res, next) => {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rows: [r] } = await withAllBranches(c, () => c.query<{ n: number | null }>(
      `SELECT MAX(SUBSTRING(code FROM '^[Vv]([0-9]+)$')::int) AS n FROM vendors WHERE tenant_id = $1`, [req.user!.tenantId]))
    await c.query('COMMIT')
    res.json({ code: `V${String((r?.n ?? 0) + 1).padStart(3, '0')}` })
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); next(err) } finally { c.release() }
})
router.use(vendorsRouter)

export default router
