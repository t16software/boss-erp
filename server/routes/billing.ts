import { Router } from 'express'
// Platform billing is kept in the master DB
import { masterPool as pool } from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'

const router = Router()
router.use(authenticate)

/** GET /api/billing/invoices — returns all billing invoices for the current tenant */
router.get('/invoices', async (req, res, next) => {
  try {
    const tenantId = req.user!.tenantId
    const { rows } = await pool.query(
      `SELECT * FROM tenant_billing_invoices WHERE tenant_id = $1 ORDER BY due_date DESC`,
      [tenantId]
    )
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

export default router
