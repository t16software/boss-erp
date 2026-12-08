// ─── Document Service ─────────────────────────────────────────────────────────
import type { Document, ServiceResult } from '../types'

export function listDocuments(all: Document[], tenantId: number): Document[] {
  return all.filter(d => d.tenantId === tenantId)
}

export function addDocument(
  all: Document[],
  data: Omit<Document, 'id'>,
): ServiceResult<Document[]> {
  if (!data.name.trim()) {
    return { ok: false, error: 'Document name is required.' }
  }
  const entry: Document = { id: Date.now(), ...data, name: data.name.trim() }
  return { ok: true, data: [...all, entry] }
}
