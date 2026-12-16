/**
 * preCreate guard for generic CRUD tables: the record gets its number on the server — the one
 * typed in when it is free, else the next in the organisation's number series (lib/numberSeries.ts,
 * via nextDocNo). Numbers are unique across live and soft-deleted rows.
 */
import type { RequestHandler } from 'express'
import pool from '../db.js'
import { nextDocNo } from './sales-rules.js'

export function assignDocNo(table: string, column: string, bodyKey: string, prefix: string): RequestHandler {
  return async (req, _res, next) => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const body = req.body as Record<string, unknown>
      body[bodyKey] = await nextDocNo(client, table, column, req.user!.tenantId, body[bodyKey], prefix)
      await client.query('COMMIT')
      next()
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      next(err)
    } finally { client.release() }
  }
}
