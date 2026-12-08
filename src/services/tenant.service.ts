// ─── Tenant Service ───────────────────────────────────────────────────────────
import type { Tenant, AppTheme, ModuleKey, ServiceResult } from '../types'
import { localToday } from './dates'

export function listTenants(all: Tenant[]): Tenant[] {
  return [...all]
}

export function addTenant(
  all: Tenant[],
  data: Omit<Tenant, 'id' | 'createdAt'>,
): ServiceResult<Tenant[]> {
  if (!data.code.trim() || !data.name.trim()) {
    return { ok: false, error: 'Tenant code and name are required.' }
  }
  const code = data.code.trim().toUpperCase()
  if (all.some(t => t.code === code)) {
    return { ok: false, error: `Tenant code "${code}" already exists.` }
  }
  const entry: Tenant = {
    id: Date.now(),
    ...data,
    code,
    name: data.name.trim(),
    createdAt: localToday(),
  }
  return { ok: true, data: [...all, entry] }
}

export function updateTenant(
  all: Tenant[],
  id: number,
  data: Omit<Tenant, 'id' | 'createdAt'>,
): ServiceResult<Tenant[]> {
  if (!data.code.trim() || !data.name.trim()) {
    return { ok: false, error: 'Tenant code and name are required.' }
  }
  const code = data.code.trim().toUpperCase()
  const existing = all.find(t => t.id === id)
  if (!existing) return { ok: false, error: 'Tenant not found.' }
  if (all.some(t => t.id !== id && t.code === code)) {
    return { ok: false, error: `Tenant code "${code}" already exists.` }
  }
  return {
    ok: true,
    data: all.map(t => t.id === id ? { ...t, ...data, code, name: data.name.trim() } : t),
  }
}

export function deleteTenant(all: Tenant[], id: number): ServiceResult<Tenant[]> {
  const existing = all.find(t => t.id === id)
  if (!existing) return { ok: false, error: 'Tenant not found.' }
  return { ok: true, data: all.filter(t => t.id !== id) }
}

export function toggleTenantStatus(all: Tenant[], id: number): Tenant[] {
  return all.map(t => t.id === id ? { ...t, status: t.status === 'Active' ? 'Suspended' as const : 'Active' as const } : t)
}

export function updateTenantTheme(all: Tenant[], id: number, theme: AppTheme): Tenant[] {
  return all.map(t => t.id === id ? { ...t, theme } : t)
}

export function updateTenantModuleOverrides(
  all: Tenant[],
  id: number,
  overrides: Partial<Record<ModuleKey, boolean>>,
): Tenant[] {
  return all.map(t => t.id === id ? { ...t, moduleOverrides: overrides } : t)
}
