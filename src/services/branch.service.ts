// ─── Branch Service ───────────────────────────────────────────────────────────
import type { Branch, ServiceResult } from '../types'

export function listBranches(all: Branch[], tenantId: number): Branch[] {
  return all.filter(b => b.tenantId === tenantId)
}

export function addBranch(
  all: Branch[],
  data: Omit<Branch, 'id' | 'tenantId'>,
  tenantId: number,
): ServiceResult<Branch[]> {
  if (!data.code.trim() || !data.name.trim()) {
    return { ok: false, error: 'Branch code and name are required.' }
  }
  const code = data.code.trim().toUpperCase()
  if (all.some(b => b.code === code && b.tenantId === tenantId)) {
    return { ok: false, error: `Branch code "${code}" already exists in this tenant.` }
  }
  const entry: Branch = {
    id: Date.now(),
    code,
    name: data.name.trim(),
    currency: data.currency.trim().toUpperCase() || 'INR',
    status: data.status,
    tenantId,
  }
  return { ok: true, data: [...all, entry] }
}

export function updateBranch(
  all: Branch[],
  id: number,
  data: Omit<Branch, 'id' | 'tenantId'>,
  tenantId: number,
): ServiceResult<Branch[]> {
  if (!data.name.trim()) {
    return { ok: false, error: 'Branch name is required.' }
  }
  const existing = all.find(b => b.id === id && b.tenantId === tenantId)
  if (!existing) return { ok: false, error: 'Branch not found.' }
  return {
    ok: true,
    data: all.map(b => b.id === id ? { ...b, name: data.name.trim(), currency: data.currency.trim().toUpperCase() || 'INR', status: data.status } : b),
  }
}

export function deleteBranch(
  all: Branch[],
  id: number,
  tenantId: number,
): ServiceResult<Branch[]> {
  const existing = all.find(b => b.id === id && b.tenantId === tenantId)
  if (!existing) return { ok: false, error: 'Branch not found.' }
  return { ok: true, data: all.filter(b => b.id !== id) }
}
