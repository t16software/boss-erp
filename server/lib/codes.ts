/**
 * Auto-generated record codes. Every series is unique across the whole organisation:
 * live and soft-deleted rows, in every branch — a deleted record's code is never handed out
 * again, so restoring it can't clash. (Document numbers use nextDocNo in sales-rules.ts.)
 */
import type { PoolClient } from 'pg'
import type { RequestHandler } from 'express'
import pool, { withAllBranches } from '../db.js'
import { RuleError } from './sales-rules.js'
import { seriesByKey, nextSeriesNo } from './numberSeries.js'

type Q = Pick<PoolClient, 'query'>

/** Next customer code in the organisation's customer series (C001, C002 … by default; same lock key as nextDocNo) */
export async function nextCustomerCode(c: Q, tenantId: number): Promise<string> {
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`customers:${tenantId}`])
  return nextSeriesNo(c, seriesByKey('customer')!, tenantId)
}

/**
 * Guard for typed-in codes (customers, vendors, products): a code may not repeat one already
 * used — by a live record, a deleted one, or one in another branch — so a deleted record can
 * always be restored without clashing. Checked on create and on edit (excluding the record itself).
 */
/** Why a code can't be used (taken by a live or deleted record, any branch), or null when it is free */
export async function codeClash(tenantId: number, table: string, column: string, code: string, selfId: number, noun: string, branchScoped: boolean): Promise<string | null> {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rows: [hit] } = await withAllBranches(c, () => c.query<{ deleted: boolean }>(
      `SELECT deleted_at IS NOT NULL AS deleted FROM ${table}
        WHERE tenant_id = $1 AND UPPER(${column}) = UPPER($2) AND id <> $3
        ORDER BY (deleted_at IS NULL) DESC LIMIT 1`, [tenantId, code, selfId]))
    await c.query('COMMIT')
    if (!hit) return null
    return hit.deleted
      ? `Code "${code}" belonged to a deleted ${noun} — restore it from Show Deleted, or choose another code.`
      : `Code "${code}" is already used by another ${noun}${branchScoped ? ' (it may be in another branch)' : ''}.`
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err } finally { c.release() }
}

export function codeNotReused(table: string, column: string, bodyKey: string, noun: string): RequestHandler {
  return async (req, _res, next) => {
    const code = String((req.body as Record<string, unknown>)[bodyKey] ?? '').trim()
    if (!code) return next()
    const selfId = req.params.id ? Number(req.params.id) : 0
    const clash = await codeClash(req.user!.tenantId, table, column, code, selfId, noun, !!req.user!.branchScope)
    if (clash) throw new RuleError(clash)
    next()
  }
}
