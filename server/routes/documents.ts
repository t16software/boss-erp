/**
 * Document storage (Documents module)
 *
 *   GET    /api/documents                 files in the drive (details only, no content)
 *   POST   /api/documents                 upload { name, folderId, linkedModule, linkedNo, description, data (base64) }
 *   GET    /api/documents/:id/file        the file — ?inline=1 to preview (PDF / image / text only)
 *   DELETE /api/documents/:id
 *   GET    /api/documents/folders         folders
 *   POST   /api/documents/folders         { name, parentId, color }
 *   DELETE /api/documents/folders/:id     sub-folders go with it; their files move to My Drive
 *
 * Files are stored on disk per organisation — see lib/fileStore.ts
 *   storage/tenants/<tenantId>/documents/<YYYY>/<MM>/<id>-<name>.<ext>
 */
import { storageLimitMb } from '../middleware/planLimits.js'
import { Router } from 'express'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { can } from './hrm.js'
import { saveFile, loadFile, removeFile } from '../lib/fileStore.js'
import { assertSafeUpload } from '../lib/fileCheck.js'

const router = Router()
router.use(authenticate)
const READ = can('documents:read'), WRITE = can('documents:write')

const MAX_BYTES = 5 * 1024 * 1024
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new RuleError('Not found.'); return n }
const optId = (v: unknown) => (v === null || v === undefined || v === '' ? null : id(v))

/** Accepted files: extension → [MIME type, drive type]. The type is set here, never taken from the browser. */
const FILE_TYPES: Record<string, [mime: string, type: 'PDF' | 'Image' | 'Spreadsheet' | 'Other']> = {
  pdf:  ['application/pdf', 'PDF'],
  png:  ['image/png', 'Image'], jpg: ['image/jpeg', 'Image'], jpeg: ['image/jpeg', 'Image'],
  gif:  ['image/gif', 'Image'], webp: ['image/webp', 'Image'],
  csv:  ['text/csv', 'Spreadsheet'],
  xls:  ['application/vnd.ms-excel', 'Spreadsheet'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Spreadsheet'],
  txt:  ['text/plain', 'Other'],
  doc:  ['application/msword', 'Other'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Other'],
  ppt:  ['application/vnd.ms-powerpoint', 'Other'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'Other'],
}
/** Only these are ever shown inline; everything else is a download */
const INLINE = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/(plain|csv))$/
const LINKED = /^[a-z-]{1,40}$/

const fmtSize = (b: number) => b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / (1024 * 1024)).toFixed(1)} MB`

const DOC_COLS = `id, tenant_id, name, type, size, uploaded_by, to_char(uploaded_at, 'YYYY-MM-DD') AS uploaded_at,
  folder_id, linked_module, linked_no, description, mime, bytes, (storage_path <> '') AS has_file`
const FOLDER_COLS = `id, tenant_id, name, parent_id, color, to_char(created_at, 'YYYY-MM-DD') AS created_at`

// ── Folders (before /:id) ────────────────────────────────────────────────────
router.get('/folders', READ, async (req, res) => {
  const { rows } = await pool.query(`SELECT ${FOLDER_COLS} FROM doc_folders WHERE tenant_id = $1 ORDER BY name`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

router.post('/folders', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body ?? {}
  const name = str(b.name, 200)
  if (!name) throw new RuleError('Folder name is required.')
  const parentId = optId(b.parentId)
  if (parentId) {
    const { rows: [p] } = await pool.query('SELECT 1 FROM doc_folders WHERE tenant_id = $1 AND id = $2', [t, parentId])
    if (!p) throw new RuleError('The parent folder no longer exists.')
  }
  const color = /^#[0-9a-f]{6}$/i.test(String(b.color ?? '')) ? String(b.color) : '#6366f1'
  const { rows: [f] } = await pool.query(
    `INSERT INTO doc_folders (tenant_id, name, parent_id, color) VALUES ($1,$2,$3,$4) RETURNING ${FOLDER_COLS}`,
    [t, name, parentId, color])
  res.status(201).json(toCamel(f))
})

router.delete('/folders/:id', WRITE, async (req, res) => {
  await pool.query('DELETE FROM doc_folders WHERE tenant_id = $1 AND id = $2', [req.user!.tenantId, id(req.params.id)])
  res.status(204).end()
})

// ── Files ────────────────────────────────────────────────────────────────────
router.get('/', READ, async (req, res) => {
  const { rows } = await pool.query(`SELECT ${DOC_COLS} FROM documents WHERE tenant_id = $1 ORDER BY uploaded_at DESC, id DESC`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

router.post('/', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body ?? {}
  const name = str(b.name, 200)
  if (!name) throw new RuleError('File name is required.')
  const ext = /\.([a-z0-9]+)$/i.exec(str(b.fileName, 200) || name)?.[1]?.toLowerCase() ?? ''
  const kind = FILE_TYPES[ext]
  if (!kind) throw new RuleError('Upload a PDF, image (PNG / JPG / GIF / WebP), spreadsheet (CSV / XLS / XLSX), Word, PowerPoint or text file.')
  const buf = Buffer.from(String(b.data ?? ''), 'base64')
  if (!buf.length) throw new RuleError('Choose a file to upload — the file is empty.')
  if (buf.length > MAX_BYTES) throw new RuleError('Files can be up to 5 MB.')
  assertSafeUpload(buf, ext)
  // Storage allowed for the organisation (its plan, or the Super Admin's override)
  const limitMb = req.user!.role === 'Super Admin' ? -1 : await storageLimitMb(t)
  if (limitMb !== -1) {
    const { rows: [u] } = await pool.query('SELECT COALESCE(SUM(bytes), 0)::bigint AS used FROM documents WHERE tenant_id = $1', [t])
    if (Number(u.used) + buf.length > limitMb * 1024 * 1024) throw new RuleError(`Document storage is full (${limitMb} MB for your organisation). Remove old files or ask for more storage.`)
  }
  const folderId = optId(b.folderId)
  if (folderId) {
    const { rows: [f] } = await pool.query('SELECT 1 FROM doc_folders WHERE tenant_id = $1 AND id = $2', [t, folderId])
    if (!f) throw new RuleError('The folder no longer exists — refresh and try again.')
  }
  const linkedModule = LINKED.test(String(b.linkedModule ?? '')) ? String(b.linkedModule) : null
  const { rows: [d] } = await pool.query(
    `INSERT INTO documents (tenant_id, name, type, size, uploaded_by, folder_id, linked_module, linked_no, description, mime, bytes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [t, name, kind[1], fmtSize(buf.length), str(req.user!.name ?? req.user!.email, 80), folderId,
     linkedModule, linkedModule ? str(b.linkedNo, 60) || null : null, str(b.description, 2000) || null, kind[0], buf.length])
  // Row first (its id names the file), then the file; if writing fails the row is removed again
  let rel = ''
  try {
    rel = await saveFile(t, 'documents', d.id, name, ext, buf)
    const { rows: [saved] } = await pool.query(`UPDATE documents SET storage_path = $1 WHERE id = $2 RETURNING ${DOC_COLS}`, [rel, d.id])
    res.status(201).json(toCamel(saved))
  } catch (e) {
    await pool.query('DELETE FROM documents WHERE id = $1', [d.id]).catch(() => undefined)
    if (rel) await removeFile(t, rel).catch(() => undefined)
    throw e
  }
})

router.get('/:id/file', READ, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [d] } = await pool.query('SELECT name, mime, storage_path FROM documents WHERE tenant_id = $1 AND id = $2', [t, id(req.params.id)])
  if (!d) { res.status(404).json({ error: 'File not found' }); return }
  if (!d.storage_path) { res.status(404).json({ error: 'This file was added before uploads were stored — there is no content to open. Upload it again.' }); return }
  let content: Buffer
  try { content = await loadFile(t, d.storage_path) }
  catch { res.status(404).json({ error: 'The stored file is missing from the server — upload it again.' }); return }
  const mime = String(d.mime || 'application/octet-stream')
  const inline = req.query.inline === '1' && INLINE.test(mime)
  res.setHeader('Content-Type', mime)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'")
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(d.name)}"`)
  res.send(content)
})

router.delete('/:id', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [d] } = await pool.query('DELETE FROM documents WHERE tenant_id = $1 AND id = $2 RETURNING storage_path', [t, id(req.params.id)])
  if (d?.storage_path) await removeFile(t, d.storage_path).catch(() => undefined)
  res.status(204).end()
})

export default router
