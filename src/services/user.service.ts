// ─── User Service ─────────────────────────────────────────────────────────────
import type { AppUser, ServiceResult } from '../types'

export function listUsers(all: AppUser[], tenantId: number): AppUser[] {
  return all.filter(u => u.tenantId === tenantId)
}

export function addUser(
  all: AppUser[],
  data: Omit<AppUser, 'id'>,
): ServiceResult<AppUser[]> {
  if (!data.name.trim() || !data.email.trim()) {
    return { ok: false, error: 'Name and email are required.' }
  }
  const emailLower = data.email.trim().toLowerCase()
  if (all.some(u => u.email.toLowerCase() === emailLower && u.tenantId === data.tenantId)) {
    return { ok: false, error: `Email "${data.email.trim()}" is already registered in this tenant.` }
  }
  const entry: AppUser = {
    id: Date.now(),
    ...data,
    name: data.name.trim(),
    email: data.email.trim(),
  }
  return { ok: true, data: [...all, entry] }
}

export function deactivateUser(all: AppUser[], id: number): AppUser[] {
  return all.map(u => (u.id === id ? { ...u, status: 'Inactive' as const } : u))
}

export function updateUser(
  all: AppUser[],
  id: number,
  data: Omit<AppUser, 'id' | 'lastLogin'>,
): ServiceResult<AppUser[]> {
  if (!data.name.trim() || !data.email.trim()) {
    return { ok: false, error: 'Name and email are required.' }
  }
  const existing = all.find(u => u.id === id)
  if (!existing) return { ok: false, error: 'User not found.' }
  return {
    ok: true,
    data: all.map(u => u.id === id ? { ...u, name: data.name.trim(), role: data.role, status: data.status } : u),
  }
}

export function deleteUser(all: AppUser[], id: number): AppUser[] {
  return all.filter(u => u.id !== id)
}

export function toggleUserStatus(all: AppUser[], id: number): AppUser[] {
  return all.map(u => u.id === id ? { ...u, status: u.status === 'Active' ? 'Inactive' as const : 'Active' as const } : u)
}
