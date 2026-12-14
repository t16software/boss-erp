/**
 * File store — uploaded files live on disk, one folder tree per organisation:
 *
 *   <STORAGE_DIR>/tenants/<tenantId>/<area>/<YYYY>/<MM>/<recordId>-<file-name>.<ext>
 *
 *   e.g. storage/tenants/5/documents/2026/12/41-gst-certificate.pdf
 *
 * The database keeps the path relative to STORAGE_DIR (default ./storage), so the store can
 * be moved or mounted elsewhere by changing the env variable only. Every path is resolved and
 * checked to stay inside the tenant's own folder.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const STORAGE_ROOT = path.resolve(process.env.STORAGE_DIR || path.join(process.cwd(), 'storage'))

export type StoreArea = 'documents'

/** Safe file-name stem: letters, digits, dash; never empty */
function slug(name: string): string {
  return name.normalize('NFKD').replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '-').replace(/-+/g, '-')
    .replace(/^-|-$/g, '').slice(0, 80).toLowerCase() || 'file'
}

function inside(rel: string, tenantId: number): string {
  const full = path.resolve(STORAGE_ROOT, rel)
  const tenantRoot = path.join(STORAGE_ROOT, 'tenants', String(tenantId)) + path.sep
  if (!full.startsWith(tenantRoot)) throw new Error('Invalid file path')
  return full
}

/** Write a file into the tenant's tree; returns the path to keep in the database */
export async function saveFile(tenantId: number, area: StoreArea, recordId: number, name: string, ext: string, data: Buffer): Promise<string> {
  const now = new Date()
  const dir = path.posix.join('tenants', String(tenantId), area, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'))
  const rel = path.posix.join(dir, `${recordId}-${slug(name)}.${ext.replace(/[^a-z0-9]/gi, '').toLowerCase()}`)
  const full = inside(rel, tenantId)
  await mkdir(path.dirname(full), { recursive: true })
  await writeFile(full, data, { flag: 'wx' })
  return rel
}

export async function loadFile(tenantId: number, rel: string): Promise<Buffer> {
  return readFile(inside(rel, tenantId))
}

/** Remove a stored file; a file that is already gone is not an error */
export async function removeFile(tenantId: number, rel: string): Promise<void> {
  if (!rel) return
  await rm(inside(rel, tenantId), { force: true })
}
