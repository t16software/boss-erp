/**
 * Auto-generated record codes. Every series is unique across the whole organisation:
 * live and soft-deleted rows, in every branch — a deleted record's code is never handed out
 * again, so restoring it can't clash. (Document numbers use nextDocNo in sales-rules.ts.)
 */
import type { PoolClient } from 'pg'
import type { RequestHandler } from 'express'
import pool, { withAllBranches } from '../db.js'
import { RuleError } from './sales-rules.js'

type Q = Pick<PoolClient, 'query'>

/** Next customer code: C001, C002 … (same lock key as nextDocNo, so the two never race) */
export async function nextCustomerCode(c: Q, tenantId: number): Promise<string> {
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`customers:${tenantId}`])
  const { rows: [{ n }] } = await withAllBranches(c, () => c.query<{ n: number }>(
    `SELECT COALESCE(MAX(SUBSTRING(code FROM 2)::int), 0) + 1 AS n
       FROM customers WHERE tenant_id = $1 AND code ~ '^C[0-9]+$'`, [tenantId]))
  return 'C' + String(n).padStart(3, '0')
}

/**
 * Guard for typed-in codes (customers, vendors, products): a code may not repeat one already
 * used — by a live record, a deleted one, or one in another branch — so a deleted record can
 * always be restored without clashing. Checked on create and on edit (excluding the record itself).
 */
export function codeNotReused(table: string, column: string, bodyKey: string, noun: string): RequestHandler {
  return async (req, _res, next) => {
    const code = String((req.body as Record<string, unknown>)[bodyKey] ?? '').trim()
    if (!code) return next()
    const selfId = req.params.id ? Number(req.params.id) : 0
    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      const { rows: [hit] } = await withAllBranches(c, () => c.query<{ deleted: boolean }>(
        `SELECT deleted_at IS NOT NULL AS deleted FROM ${table}
          WHERE tenant_id = $1 AND UPPER(${column}) = UPPER($2) AND id <> $3
          ORDER BY (deleted_at IS NULL) DESC LIMIT 1`, [req.user!.tenantId, code, selfId]))
      await c.query('COMMIT')
      if (hit) {
        throw new RuleError(hit.deleted
          ? `Code "${code}" belonged to a deleted ${noun} — restore it from Show Deleted, or choose another code.`
          : `Code "${code}" is already used by another ${noun}${req.user!.branchScope ? ' (it may be in another branch)' : ''}.`)
      }
      next()
    } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err } finally { c.release() }
  }
}
