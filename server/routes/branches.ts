/**
 * Business Control → Branch  (/api/branches)
 * Standard CRUD with: admin-only writes, field validation, and protection for branches that
 * documents already use (they reference the branch by code, so the code can't change and the
 * branch can't be deleted — switch it to Inactive instead).
 */
import { Router, type Request } from 'express'
import pool from '../db.js'
import { crudRouter } from '../lib/crud.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { RuleError } from '../lib/sales-rules.js'
import { limitBranches } from '../middleware/planLimits.js'

const ADMINS = ['Super Admin', 'Admin']

function cleanBranch(req: Request) {
  const b = req.body as Record<string, unknown>
  const code = String(b.code ?? '').trim().toUpperCase()
  const name = String(b.name ?? '').trim()
  if (!code || !name) throw new RuleError('Branch code and name are required.')
  if (!/^[A-Z0-9_-]{1,20}$/.test(code)) throw new RuleError('Branch code can use letters, numbers, - and _ (up to 20).')
  if (name.length > 120) throw new RuleError('Branch name is too long (120 characters max).')
  const status = String(b.status ?? 'Active')
  if (status !== 'Active' && status !== 'Inactive') throw new RuleError('Status must be Active or Inactive.')
  const currency = String(b.currency ?? 'INR').trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) throw new RuleError('Currency must be a 3-letter code such as INR.')
  req.body = { ...b, code, name, status, currency }
}

/** Number of documents / entries that carry this branch code */
async function usage(tenantId: number, code: string): Promise<number> {
  const { rows: tables } = await pool.query(
    `SELECT DISTINCT c.table_name FROM information_schema.columns c
       JOIN information_schema.columns t ON t.table_name = c.table_name AND t.table_schema = c.table_schema AND t.column_name = 'tenant_id'
      WHERE c.column_name = 'branch_code' AND c.table_schema = 'public'`)
  let n = 0
  for (const { table_name } of tables as { table_name: string }[]) {
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM "${table_name}" WHERE tenant_id = $1 AND branch_code = $2`, [tenantId, code])
    n += rows[0].n
  }
  return n
}

async function current(tenantId: number, id: string) {
  const { rows } = await pool.query('SELECT code FROM branches WHERE id = $1 AND tenant_id = $2', [id, tenantId])
  return rows[0] as { code: string } | undefined
}

const router = Router()
router.use(authenticate)

router.post('/', requireRole(...ADMINS), (req, _res, next) => { cleanBranch(req); next() })

router.put('/:id', requireRole(...ADMINS), async (req, _res, next) => {
  cleanBranch(req)
  const before = await current(req.user!.tenantId, String(req.params.id))
  if (before && before.code !== req.body.code && await usage(req.user!.tenantId, before.code) > 0) {
    throw new RuleError(`Branch code "${before.code}" is already used on documents, so it can't be changed. You can still rename the branch.`)
  }
  next()
})

router.delete('/:id', requireRole(...ADMINS), async (req, _res, next) => {
  const before = await current(req.user!.tenantId, String(req.params.id))
  if (before) {
    const n = await usage(req.user!.tenantId, before.code)
    if (n > 0) throw new RuleError(`Branch "${before.code}" is used on ${n} document${n === 1 ? '' : 's'} — set it to Inactive instead of deleting it.`)
  }
  next()
})

router.use(crudRouter({ table: 'branches', orderBy: 'name', searchColumns: ['name', 'code'], writeRoles: ADMINS, preCreate: limitBranches() }))

export default router
