import { Router } from 'express'
import { authenticate } from '../middleware/auth.js'
import { pool } from '../db.js'
import { toCamel } from '../lib/transform.js'

const router = Router()
router.use(authenticate)

/** GET /api/activity-logs?docType=invoice&docId=5 */
router.get('/', async (req, res) => {
  try {
    const { docType, docId } = req.query
    if (!docType || !docId) {
      res.status(400).json({ error: 'docType and docId are required' })
      return
    }
    const { rows } = await pool.query(
      `SELECT * FROM activity_logs
         WHERE doc_type = $1 AND doc_id = $2
         ORDER BY created_at DESC
         LIMIT 200`,
      [docType, docId],
    )
    res.json(rows.map(toCamel))
  } catch (e) {
    res.status(500).json({ error: (e as Error).message })
  }
})

/** POST /api/activity-logs */
router.post('/', async (req, res) => {
  try {
    const { tenantId, docType, docId, docNo, action, notes, userEmail } = req.body as {
      tenantId: number
      docType: string
      docId: number
      docNo: string
      action: string
      notes?: string
      userEmail?: string
    }
    if (!tenantId || !docType || !docId || !action) {
      res.status(400).json({ error: 'tenantId, docType, docId, action are required' })
      return
    }
    const { rows } = await pool.query(
      `INSERT INTO activity_logs (tenant_id, doc_type, doc_id, doc_no, action, notes, user_email)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
      [tenantId, docType, docId, docNo ?? '', action, notes ?? '', userEmail ?? ''],
    )
    res.status(201).json(toCamel(rows[0]))
  } catch (e) {
    res.status(500).json({ error: (e as Error).message })
  }
})

export default router
