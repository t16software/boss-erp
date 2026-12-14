import { Router, type RequestHandler } from 'express'
import pool, { withAllBranches } from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { crudRouter } from '../lib/crud.js'
import { nextCustomerCode, codeNotReused } from '../lib/codes.js'
import { limitCustomers } from '../middleware/planLimits.js'

/**
 * The app suggests the next code (C001, C002 …) from the customers the user can see — a
 * branch user only sees their own branch, so the code may already be taken in another one.
 * An auto-style code that is taken moves to the next free number in the organisation.
 */
const uniqueAutoCode: RequestHandler = async (req, _res, next) => {
  const code = String((req.body as Record<string, unknown>).code ?? '').trim().toUpperCase()
  if (!/^C\d+$/.test(code)) return next()
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    // Taken by any customer — live or deleted, in any branch → the next free code
    const free = await withAllBranches(c, async () => {
      const { rowCount } = await c.query('SELECT 1 FROM customers WHERE tenant_id = $1 AND code = $2', [req.user!.tenantId, code])
      return rowCount ? nextCustomerCode(c, req.user!.tenantId) : code
    })
    await c.query('COMMIT')
    req.body.code = free
    next()
  } catch (err) { await c.query('ROLLBACK'); next(err) } finally { c.release() }
}

const groupsRouter = crudRouter({
  table: 'customer_groups',
  orderBy: 'name',
  searchColumns: ['name'],
  softDelete: true,
})

const customersRouter = crudRouter({
  table: 'customers',
  orderBy: 'name',
  searchColumns: ['name', 'code', 'email', 'phone'],
  columnMap: { cust_group: 'group' },
  softDelete: true,
  // auto-style codes move to the next free number; a typed code may not repeat any customer's
  preCreate: [limitCustomers(), uniqueAutoCode, codeNotReused('customers', 'code', 'code', 'customer')],
})

const router = Router()
router.use('/groups', groupsRouter)

/** GET /api/customers/next-code — the code the customer form suggests (never a deleted customer's) */
router.get('/next-code', authenticate, async (req, res, next) => {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const code = await nextCustomerCode(c, req.user!.tenantId)
    await c.query('COMMIT')
    res.json({ code })
  } catch (err) { await c.query('ROLLBACK'); next(err) } finally { c.release() }
})
router.use(customersRouter)

export default router
