import { Router } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { crudRouter } from '../lib/crud.js'

const router = Router()

/**
 * GET /feed?after=<id> — In-App notifications newer than the newest one the screen has (newest first,
 * up to 20). The app asks every few seconds, so new leads and alerts show without reloading the page.
 */
router.get('/feed', authenticate, async (req, res) => {
  const after = Math.min(Math.max(Math.trunc(Number(req.query.after)) || 0, 0), 2147483647)
  const { rows } = await pool.query(
    `SELECT * FROM notifications WHERE tenant_id = $1 AND channel = 'In-App' AND id > $2 ORDER BY id DESC LIMIT 20`,
    [req.user!.tenantId, after])
  res.json(rows.map(toCamel))
})

router.use(crudRouter({ table: 'notifications', orderBy: 'sent_at DESC', searchColumns: ['subject','recipient'] }))

export default router
