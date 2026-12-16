/**
 * Generic CRUD helper — creates standard list/get/post/put/delete
 * routes scoped to the authenticated user's tenantId.
 *
 * Super Admin role is never tenant-scoped: reads return all rows across tenants,
 * writes use the tenant_id from the request body or fall back to tenant 1.
 *
 * Usage:
 *   import { crudRouter } from '../lib/crud.js'
 *   export default crudRouter({ table: 'customers', orderBy: 'name' })
 */
import { Router } from 'express'
import type { Request, Response, RequestHandler } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel, toSnake, applyAliasToRow, reverseAliasToSnake } from './transform.js'
import { customRolePasses } from './permissions.js'

// Allowlist: column names must be lowercase letters, digits, underscores only.
// Rejects any SQL injection attempt via crafted key names.
const SAFE_COLUMN_RE = /^[a-z][a-z0-9_]*$/

function assertSafeColumns(keys: string[]): void {
  for (const k of keys) {
    if (!SAFE_COLUMN_RE.test(k)) {
      throw Object.assign(new Error(`Invalid column name: ${k}`), { status: 400 })
    }
  }
}

const SUPER_ADMIN = 'Super Admin'

/**
 * Real columns of a table (cached). Bodies are trimmed to these, so an extra field sent by a
 * screen (e.g. a computed total the table doesn't store) is ignored instead of failing the save.
 * Every tenant database runs the same migrations, so one cache per table is enough.
 */
const columnCache = new Map<string, Set<string>>()
async function tableColumns(table: string): Promise<Set<string>> {
  let cols = columnCache.get(table)
  if (!cols) {
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [table])
    cols = new Set(rows.map(r => r.column_name))
    if (cols.size) columnCache.set(table, cols)
  }
  return cols
}
/** Set by the server only — a request body can't write them (deleted_at goes through DELETE / restore) */
const SYSTEM_COLUMNS = new Set(['deleted_at', 'created_at', 'updated_at'])
async function onlyColumns(table: string, body: Record<string, unknown>) {
  const cols = await tableColumns(table)
  for (const k of Object.keys(body)) if (!cols.has(k) || SYSTEM_COLUMNS.has(k)) delete body[k]
  return body
}

interface CrudOptions {
  table: string
  orderBy?: string
  searchColumns?: string[]      // columns searched with ILIKE for ?q=
  writeRoles?: string[]         // roles allowed to mutate; default all authenticated
  idColumn?: string             // default 'id'
  /**
   * Map DB column names → frontend field names for non-standard renames.
   * camelCase conversion is always applied first; this handles the remaining mismatches.
   * Example: { cust_group: 'group' } — after camelCase, 'custGroup' becomes 'group'.
   */
  columnMap?: Record<string, string>
  /**
   * When true, DELETE does a soft-delete (sets deleted_at = NOW()).
   * GET list excludes soft-deleted by default; pass ?deleted=true to return only deleted rows.
   */
  softDelete?: boolean
  /**
   * Optional middleware(s) to run before the POST / (create) handler.
   * Use this to enforce plan limits, e.g. limitProducts(), limitCustomers(), etc.
   */
  preCreate?: RequestHandler | RequestHandler[]
}

export function crudRouter(opts: CrudOptions) {
  const {
    table,
    orderBy = 'id',
    searchColumns = [],
    writeRoles = ['Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant'],
    idColumn = 'id',
    columnMap = {},
    softDelete = false,
    preCreate,
  } = opts

  const transformRow = (row: Record<string, unknown>) =>
    applyAliasToRow(toCamel(row), columnMap)

  const prepareBody = (body: Record<string, unknown>) => {
    const withReverse = reverseAliasToSnake(body, columnMap)
    const snaked = toSnake(withReverse)
    // node-postgres serialises JS arrays as PG array literals ({...}), not JSON.
    // Explicitly stringify any array/plain-object value so JSONB columns work.
    for (const k of Object.keys(snaked)) {
      const v = snaked[k]
      if (Array.isArray(v) || (v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v))) {
        snaked[k] = JSON.stringify(v)
      }
    }
    return snaked
  }

  const router = Router()
  router.use(authenticate)

  /** GET /  — list all rows for tenant (Super Admin: all tenants) */
  router.get('/', async (req: Request, res: Response, next) => {
    try {
      const isSuperAdmin = req.user!.role === SUPER_ADMIN
      const tenantId = req.user!.tenantId
      const q = (req.query.q as string | undefined)?.trim()

      let sql: string
      const params: unknown[] = []

      const showDeleted = req.query.deleted === 'true'
      const deletedFilter = softDelete
        ? (showDeleted ? ' deleted_at IS NOT NULL' : ' deleted_at IS NULL')
        : null

      if (isSuperAdmin) {
        const whereParts: string[] = []
        if (deletedFilter) whereParts.push(deletedFilter)
        if (q && searchColumns.length > 0) {
          const clauses = searchColumns.map((col, i) => `${col} ILIKE $${params.length + i + 1}`)
          whereParts.push(`(${clauses.join(' OR ')})`)
          searchColumns.forEach(() => params.push(`%${q}%`))
        }
        sql = `SELECT * FROM ${table}${whereParts.length ? ' WHERE ' + whereParts.join(' AND ') : ''}`
      } else {
        sql = `SELECT * FROM ${table} WHERE tenant_id = $1`
        params.push(tenantId)
        if (deletedFilter) sql += ` AND${deletedFilter}`
        if (q && searchColumns.length > 0) {
          const clauses = searchColumns.map((col, i) => `${col} ILIKE $${params.length + i + 1}`)
          sql += ` AND (${clauses.join(' OR ')})`
          searchColumns.forEach(() => params.push(`%${q}%`))
        }
      }

      sql += ` ORDER BY ${orderBy}`

      const { rows } = await pool.query(sql, params)
      res.json(rows.map(transformRow))
    } catch (err) { next(err) }
  })

  /** GET /:id — Super Admin: no tenant filter */
  router.get('/:id', async (req: Request, res: Response, next) => {
    try {
      const isSuperAdmin = req.user!.role === SUPER_ADMIN
      const tenantId = req.user!.tenantId
      const { rows } = isSuperAdmin
        ? await pool.query(`SELECT * FROM ${table} WHERE ${idColumn} = $1`, [req.params.id])
        : await pool.query(
            `SELECT * FROM ${table} WHERE ${idColumn} = $1 AND tenant_id = $2`,
            [req.params.id, tenantId]
          )
      if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
      res.json(transformRow(rows[0]))
    } catch (err) { next(err) }
  })

  /** POST / — create. Super Admin can specify tenant_id in body; others use their own. */
  const createHandler: RequestHandler = async (req: Request, res: Response, next) => {
    try {
      if (!writeRoles.includes(req.user!.role) && !customRolePasses(req, writeRoles)) {
        res.status(403).json({ error: 'Insufficient permissions' }); return
      }
      const isSuperAdmin = req.user!.role === SUPER_ADMIN
      const rawBody = prepareBody(req.body as Record<string, unknown>)
      // Super Admin may supply tenant_id in body (creating for a specific tenant);
      // otherwise fall back to their own tenantId (1 = platform).
      if (!isSuperAdmin || !rawBody.tenant_id) {
        rawBody.tenant_id = req.user!.tenantId
      }
      delete rawBody.id
      await onlyColumns(table, rawBody)
      const keys   = Object.keys(rawBody)
      assertSafeColumns(keys)
      const values = Object.values(rawBody)
      const cols   = keys.join(', ')
      const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ')

      const { rows } = await pool.query(
        `INSERT INTO ${table} (${cols}) VALUES (${placeholders}) RETURNING *`,
        values
      )
      res.status(201).json(transformRow(rows[0]))
    } catch (err) { next(err) }
  }

  if (preCreate) {
    const guards = Array.isArray(preCreate) ? preCreate : [preCreate]
    router.post('/', ...guards, createHandler)
  } else {
    router.post('/', createHandler)
  }

  /** PUT /:id — Super Admin: no tenant filter */
  router.put('/:id', async (req: Request, res: Response, next) => {
    try {
      if (!writeRoles.includes(req.user!.role) && !customRolePasses(req, writeRoles)) {
        res.status(403).json({ error: 'Insufficient permissions' }); return
      }
      const isSuperAdmin = req.user!.role === SUPER_ADMIN
      const tenantId = req.user!.tenantId
      const body = prepareBody(req.body as Record<string, unknown>)
      delete body.id
      delete body.tenant_id
      await onlyColumns(table, body)
      if (Object.keys(body).length === 0) { res.status(400).json({ error: 'Nothing to update' }); return }

      const keys   = Object.keys(body)
      assertSafeColumns(keys)
      const values = Object.values(body)
      const sets   = keys.map((k, i) => `${k} = $${i + 1}`).join(', ')

      const { rows } = isSuperAdmin
        ? await pool.query(
            `UPDATE ${table} SET ${sets} WHERE ${idColumn} = $${keys.length + 1} RETURNING *`,
            [...values, req.params.id]
          )
        : await pool.query(
            `UPDATE ${table} SET ${sets} WHERE ${idColumn} = $${keys.length + 1} AND tenant_id = $${keys.length + 2} RETURNING *`,
            [...values, req.params.id, tenantId]
          )
      if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
      res.json(transformRow(rows[0]))
    } catch (err) { next(err) }
  })

  /** DELETE /:id — Super Admin: no tenant filter */
  router.delete('/:id', async (req: Request, res: Response, next) => {
    try {
      if (!writeRoles.includes(req.user!.role) && !customRolePasses(req, writeRoles)) {
        res.status(403).json({ error: 'Insufficient permissions' }); return
      }
      const isSuperAdmin = req.user!.role === SUPER_ADMIN
      const tenantId = req.user!.tenantId
      let rowCount: number | null
      if (softDelete) {
        const { rowCount: rc } = isSuperAdmin
          ? await pool.query(`UPDATE ${table} SET deleted_at = NOW() WHERE ${idColumn} = $1 AND deleted_at IS NULL`, [req.params.id])
          : await pool.query(`UPDATE ${table} SET deleted_at = NOW() WHERE ${idColumn} = $1 AND tenant_id = $2 AND deleted_at IS NULL`, [req.params.id, tenantId])
        rowCount = rc
      } else {
        const { rowCount: rc } = isSuperAdmin
          ? await pool.query(`DELETE FROM ${table} WHERE ${idColumn} = $1`, [req.params.id])
          : await pool.query(`DELETE FROM ${table} WHERE ${idColumn} = $1 AND tenant_id = $2`, [req.params.id, tenantId])
        rowCount = rc
      }
      if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
      res.status(204).send()
    } catch (err) { next(err) }
  })

  /** PATCH /:id/status — update only the status column */
  router.patch('/:id/status', async (req: Request, res: Response, next) => {
    try {
      if (!writeRoles.includes(req.user!.role) && !customRolePasses(req, writeRoles)) {
        res.status(403).json({ error: 'Insufficient permissions' }); return
      }
      const isSuperAdmin = req.user!.role === SUPER_ADMIN
      const tenantId = req.user!.tenantId
      const status = (req.body as Record<string, unknown>).status
      if (typeof status !== 'string' || !status) {
        res.status(400).json({ error: 'status is required' }); return
      }
      const { rows } = isSuperAdmin
        ? await pool.query(`UPDATE ${table} SET status = $1 WHERE ${idColumn} = $2 RETURNING *`, [status, req.params.id])
        : await pool.query(`UPDATE ${table} SET status = $1 WHERE ${idColumn} = $2 AND tenant_id = $3 RETURNING *`, [status, req.params.id, tenantId])
      if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
      res.json(transformRow(rows[0]))
    } catch (err) { next(err) }
  })

  /** PATCH /:id/restore — only available when softDelete=true */
  if (softDelete) {
    router.patch('/:id/restore', async (req: Request, res: Response, next) => {
      try {
        if (!writeRoles.includes(req.user!.role) && !customRolePasses(req, writeRoles)) {
          res.status(403).json({ error: 'Insufficient permissions' }); return
        }
        const isSuperAdmin = req.user!.role === SUPER_ADMIN
        const tenantId = req.user!.tenantId
        const { rows } = isSuperAdmin
          ? await pool.query(`UPDATE ${table} SET deleted_at = NULL WHERE ${idColumn} = $1 RETURNING *`, [req.params.id])
          : await pool.query(`UPDATE ${table} SET deleted_at = NULL WHERE ${idColumn} = $1 AND tenant_id = $2 RETURNING *`, [req.params.id, tenantId])
        if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
        res.json(transformRow(rows[0]))
      } catch (err) {
        // Live rows are unique by name / code; a new record may have taken this one's
        if ((err as { code?: string }).code === '23505') {
          res.status(409).json({ error: 'An active record already uses this name or code. Rename or delete that one first, then restore.' }); return
        }
        next(err)
      }
    })
  }

  return router
}
