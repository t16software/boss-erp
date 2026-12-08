/**
 * Business Control → Departments  (/api/departments)
 * List for everyone signed in; add / edit / switch on-off / delete for Admins.
 */
import { Router } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'

const router = Router()
router.use(authenticate)
const ADMINS = requireRole('Super Admin', 'Admin')

function clean(b: Record<string, unknown>) {
  const code = String(b.code ?? '').trim().toUpperCase()
  const name = String(b.name ?? '').trim()
  if (!code || !name) throw new RuleError('Code and name are required.')
  if (!/^[A-Z0-9_-]{1,20}$/.test(code)) throw new RuleError('Code can use letters, numbers, - and _ (up to 20).')
  if (name.length > 120) throw new RuleError('Name is too long (120 characters max).')
  return {
    code, name,
    head: String(b.head ?? '').trim().slice(0, 120),
    description: String(b.description ?? '').trim().slice(0, 500),
    active: b.active === undefined ? true : !!b.active,
  }
}

const duplicate = (err: unknown) => (err as { code?: string }).code === '23505'

router.get('/', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM departments WHERE tenant_id = $1 ORDER BY code', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

router.post('/', ADMINS, async (req, res) => {
  const d = clean(req.body)
  try {
    const { rows } = await pool.query(
      `INSERT INTO departments (tenant_id, code, name, head, description, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user!.tenantId, d.code, d.name, d.head, d.description, d.active])
    res.status(201).json(toCamel(rows[0]))
  } catch (err) {
    if (duplicate(err)) throw new RuleError(`Department code "${d.code}" already exists.`)
    throw err
  }
})

router.put('/:id', ADMINS, async (req, res) => {
  const d = clean(req.body)
  try {
    const { rows } = await pool.query(
      `UPDATE departments SET code = $3, name = $4, head = $5, description = $6, active = $7
        WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [req.params.id, req.user!.tenantId, d.code, d.name, d.head, d.description, d.active])
    if (!rows[0]) { res.status(404).json({ error: 'Department not found' }); return }
    res.json(toCamel(rows[0]))
  } catch (err) {
    if (duplicate(err)) throw new RuleError(`Department code "${d.code}" already exists.`)
    throw err
  }
})

router.delete('/:id', ADMINS, async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM departments WHERE id = $1 AND tenant_id = $2', [req.params.id, req.user!.tenantId])
  if (!rowCount) { res.status(404).json({ error: 'Department not found' }); return }
  res.status(204).end()
})

export default router
