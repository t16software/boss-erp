/**
 * Saved letters  (/api/letters) — Quick Access → Create Letter
 * Everyone signed in can list, open, save and edit their organisation's letters.
 * Deleting is for Admins, or the person who wrote the letter.
 */
import { Router } from 'express'
import pool, { masterPool } from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { seriesByKey, nextSeriesNo } from '../lib/numberSeries.js'

const router = Router()
router.use(authenticate)

const FORMATS = new Set(['plain', 'formal', 'memo', 'certificate'])
const LIST_COLS = 'id, ref_no, format, letter_date, to_name, subject, template_id, created_by, created_at, updated_at'
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)

/** Body → columns. The whole letter (all fields as typed) is stored in `data`. */
function clean(b: Record<string, unknown>) {
  const data = (b.data && typeof b.data === 'object' && !Array.isArray(b.data)) ? b.data as Record<string, unknown> : null
  if (!data) throw new RuleError('Letter content is missing.')
  if (JSON.stringify(data).length > 200_000) throw new RuleError('The letter is too long to save.')
  const format = str(data.format, 20) || 'plain'
  if (!FORMATS.has(format)) throw new RuleError('Unknown letter format.')
  const date = str(data.date, 10)
  return {
    refNo:      str(data.refNo, 60),
    format,
    letterDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    toName:     str(data.toName, 200),
    subject:    str(data.subject, 300),
    templateId: str(b.templateId, 60),
    data,
  }
}

/** Next reference in the organisation's series: LTR-0001, LTR-0002, … */
async function nextRefNo(tenantId: number): Promise<string> {
  // One series for the whole organisation, so look past the user's branch
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    // The organisation's letter series (Business Control → Number Series; LTR-0001 by default)
    const ref = await nextSeriesNo(c, seriesByKey('letter')!, tenantId)
    await c.query('COMMIT')
    return ref
  } catch (err) { await c.query('ROLLBACK'); throw err } finally { c.release() }
}

const duplicate = (err: unknown) => (err as { code?: string }).code === '23505'

router.get('/next-ref', async (req, res) => {
  res.json({ refNo: await nextRefNo(req.user!.tenantId) })
})

router.get('/', async (req, res) => {
  const q = str(req.query.q, 100)
  const { rows } = q
    ? await pool.query(
        `SELECT ${LIST_COLS} FROM letters WHERE tenant_id = $1
           AND (ref_no ILIKE $2 OR to_name ILIKE $2 OR subject ILIKE $2)
         ORDER BY letter_date DESC NULLS LAST, id DESC LIMIT 500`, [req.user!.tenantId, `%${q}%`])
    : await pool.query(
        `SELECT ${LIST_COLS} FROM letters WHERE tenant_id = $1
         ORDER BY letter_date DESC NULLS LAST, id DESC LIMIT 500`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

/**
 * Who verified the organisation's documents on the public /verify page (newest first).
 * ?docType=letter|invoice|delivery|… and ?docId= narrow it to one document (letterId= still works).
 */
router.get('/verifications', async (req, res) => {
  const id = Number(req.query.docId ?? req.query.letterId)
  const type = req.query.letterId ? 'letter' : str(req.query.docType, 20)
  const { rows } = await pool.query(
    `SELECT id, doc_type, doc_id, doc_no, verifier_name, verifier_email, verifier_phone, purpose, verified_at, created_at
       FROM document_verifications WHERE tenant_id = $1 AND ($2 = '' OR doc_type = $2) AND ($3::int IS NULL OR doc_id = $3)
      ORDER BY created_at DESC LIMIT 500`, [req.user!.tenantId, type, Number.isInteger(id) && id > 0 ? id : null])
  res.json(rows.map(toCamel))
})

/** The organisation's code for its public verify link: /verify/<code>?doc=<ref no> */
router.get('/verify-code', async (req, res) => {
  const { rows: [t] } = await masterPool.query('SELECT code FROM tenants WHERE id = $1', [req.user!.tenantId])
  res.json({ code: t?.code ?? '' })
})

router.get('/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM letters WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), req.user!.tenantId])
  if (!rows[0]) { res.status(404).json({ error: 'Letter not found' }); return }
  res.json(toCamel(rows[0]))
})

router.post('/', async (req, res) => {
  const u = req.user!
  const l = clean(req.body)
  if (!l.refNo) l.refNo = await nextRefNo(u.tenantId)
  l.data = { ...l.data, refNo: l.refNo }
  try {
    const { rows } = await pool.query(
      `INSERT INTO letters (tenant_id, ref_no, format, letter_date, to_name, subject, template_id, data, created_by_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [u.tenantId, l.refNo, l.format, l.letterDate, l.toName, l.subject, l.templateId, JSON.stringify(l.data), u.userId, u.name ?? u.email])
    res.status(201).json(toCamel(rows[0]))
  } catch (err) {
    if (duplicate(err)) { res.status(400).json({ error: `Reference ${l.refNo} is already used by another letter.` }); return }
    throw err
  }
})

router.put('/:id', async (req, res) => {
  const u = req.user!
  const l = clean(req.body)
  if (!l.refNo) throw new RuleError('Reference number is required.')
  try {
    const { rows } = await pool.query(
      `UPDATE letters SET ref_no = $3, format = $4, letter_date = $5, to_name = $6, subject = $7, template_id = $8,
              data = $9, updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [Number(req.params.id), u.tenantId, l.refNo, l.format, l.letterDate, l.toName, l.subject, l.templateId, JSON.stringify(l.data)])
    if (!rows[0]) { res.status(404).json({ error: 'Letter not found' }); return }
    res.json(toCamel(rows[0]))
  } catch (err) {
    if (duplicate(err)) { res.status(400).json({ error: `Reference ${l.refNo} is already used by another letter.` }); return }
    throw err
  }
})

router.delete('/:id', async (req, res) => {
  const u = req.user!
  const admin = u.role === 'Super Admin' || u.role === 'Admin'
  const { rowCount } = await pool.query(
    `DELETE FROM letters WHERE id = $1 AND tenant_id = $2 AND ($3 OR created_by_id = $4)`,
    [Number(req.params.id), u.tenantId, admin, u.userId])
  if (!rowCount) { res.status(404).json({ error: 'Letter not found, or only an Admin or its author can delete it' }); return }
  res.json({ ok: true })
})

export default router
