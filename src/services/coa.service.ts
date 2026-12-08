// ─── COA Service ─────────────────────────────────────────────────────────────
import type { CoaAccount, CoaAccountType, ServiceResult } from '../types'

export function listCoa(all: CoaAccount[], tenantId: number): CoaAccount[] {
  return all.filter(a => a.tenantId === tenantId)
}

export function addCoa(
  all: CoaAccount[],
  data: Omit<CoaAccount, 'id' | 'active' | 'tenantId'>,
  tenantId: number,
): ServiceResult<CoaAccount[]> {
  if (!data.code.trim() || !data.name.trim()) {
    return { ok: false, error: 'Account code and name are required.' }
  }
  if (!data.group.trim()) {
    return { ok: false, error: 'Account group is required.' }
  }
  const code = data.code.trim()
  if (all.some(a => a.code === code && a.tenantId === tenantId)) {
    return { ok: false, error: `Account code "${code}" already exists in this tenant.` }
  }
  const entry: CoaAccount = {
    id: Date.now(),
    code,
    name: data.name.trim(),
    type: data.type,
    group: data.group.trim(),
    normalBalance: data.normalBalance,
    parentCode: data.parentCode?.trim() || undefined,
    openingBalance: data.openingBalance ?? 0,
    description: data.description?.trim() || undefined,
    active: true,
    tenantId,
  }
  return { ok: true, data: [...all, entry] }
}

export function updateCoa(
  all: CoaAccount[],
  id: number,
  patch: Partial<Omit<CoaAccount, 'id' | 'tenantId'>>,
): ServiceResult<CoaAccount[]> {
  const idx = all.findIndex(a => a.id === id)
  if (idx === -1) return { ok: false, error: 'Account not found.' }
  if (patch.code) {
    const code = patch.code.trim()
    if (all.some(a => a.code === code && a.id !== id && a.tenantId === all[idx].tenantId)) {
      return { ok: false, error: `Account code "${code}" already exists.` }
    }
  }
  const next = [...all]
  next[idx] = { ...all[idx], ...patch }
  return { ok: true, data: next }
}

export function toggleCoaStatus(all: CoaAccount[], id: number): CoaAccount[] {
  return all.map(a => (a.id === id ? { ...a, active: !a.active } : a))
}

export function getCoaSummary(all: CoaAccount[]): Record<CoaAccountType, { total: number; active: number }> {
  const types: CoaAccountType[] = ['Asset', 'Liability', 'Equity', 'Income', 'Expense']
  return Object.fromEntries(
    types.map(t => [t, {
      total:  all.filter(a => a.type === t).length,
      active: all.filter(a => a.type === t && a.active).length,
    }])
  ) as Record<CoaAccountType, { total: number; active: number }>
}
