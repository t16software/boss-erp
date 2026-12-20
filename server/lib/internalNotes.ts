/**
 * Internal notes on a document (migration 0100): saved whenever a document is created or saved with
 * `internalNotes` in the body — whatever route saves the document itself — and returned with it. They are for
 * the team only: the PDF, emails and WhatsApp are built from the document's printable fields and never read them.
 */
import type { Request, Response, NextFunction } from 'express'
import pool from '../db.js'

const MAX = 4000

/** Middleware for a document list's address (router.use('/invoices', keepInternalNotes('sales_invoices'))) */
export function keepInternalNotes(table: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const v = (req.body as Record<string, unknown> | undefined)?.internalNotes
    if (typeof v !== 'string' || (req.method !== 'POST' && req.method !== 'PUT')) { next(); return }
    // Creating (POST /) or saving the document (PUT /:id) — not its other actions (/:id/status …)
    if (!/^\/(\d+)?$/.test(req.path)) { next(); return }
    const text = v.slice(0, MAX)
    const json = res.json.bind(res)
    res.json = ((body: unknown) => {
      const doc = body as Record<string, unknown> | null
      if (res.statusCode >= 400 || !doc || typeof doc !== 'object' || typeof doc.id !== 'number') return json(body)
      pool.query(`UPDATE ${table} SET internal_notes = $1 WHERE id = $2 AND tenant_id = $3`, [text, doc.id, req.user!.tenantId])
        .then(() => json({ ...doc, internalNotes: text }))
        .catch(() => json(body))
      return res
    }) as typeof res.json
    next()
  }
}
