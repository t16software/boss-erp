// ─── Vendor Service ───────────────────────────────────────────────────────────
import { stateOfGstin } from './gstin'
import type { Vendor, VendorGroupDef, ServiceResult } from '../types'

export function listVendors(all: Vendor[], tenantId: number): Vendor[] {
  return all.filter(v => v.tenantId === tenantId)
}

export function addVendor(
  all: Vendor[],
  data: Omit<Vendor, 'id'>,
): ServiceResult<Vendor[]> {
  if (!data.code.trim() || !data.name.trim()) {
    return { ok: false, error: 'Code and name are required.' }
  }
  const code = data.code.trim().toUpperCase()
  if (all.some(v => v.code.toUpperCase() === code && v.tenantId === data.tenantId)) {
    return { ok: false, error: `Vendor code "${code}" already exists.` }
  }
  const gstNo = data.gstNo.trim().toUpperCase()
  const entry: Vendor = { id: Date.now(), ...data, code, name: data.name.trim(), gstNo, stateCode: stateOfGstin(gstNo) || data.stateCode || null }
  return { ok: true, data: [...all, entry] }
}

export function updateVendor(
  all: Vendor[],
  id: number,
  data: Omit<Vendor, 'id'>,
): ServiceResult<Vendor[]> {
  if (!data.code.trim() || !data.name.trim()) {
    return { ok: false, error: 'Code and name are required.' }
  }
  const code = data.code.trim().toUpperCase()
  if (all.some(v => v.id !== id && v.code.toUpperCase() === code && v.tenantId === data.tenantId)) {
    return { ok: false, error: `Vendor code "${code}" already exists.` }
  }
  const gstNo = data.gstNo.trim().toUpperCase()
  return { ok: true, data: all.map(v => v.id === id ? { ...v, ...data, code, gstNo, stateCode: stateOfGstin(gstNo) || data.stateCode || null } : v) }
}

export function deleteVendor(all: Vendor[], id: number): Vendor[] {
  return all.filter(v => v.id !== id)
}

// ── VendorGroup CRUD ──────────────────────────────────────────────────────────
export function listVendorGroups(all: VendorGroupDef[], tenantId: number): VendorGroupDef[] {
  return all.filter(g => g.tenantId === tenantId).sort((a, b) => a.name.localeCompare(b.name))
}

export function addVendorGroup(
  all: VendorGroupDef[],
  data: Omit<VendorGroupDef, 'id'>,
): ServiceResult<VendorGroupDef[]> {
  if (!data.name.trim()) return { ok: false, error: 'Group name is required.' }
  if (all.some(g => g.name.trim().toLowerCase() === data.name.trim().toLowerCase() && g.tenantId === data.tenantId))
    return { ok: false, error: `Group "${data.name}" already exists.` }
  const entry: VendorGroupDef = { id: Date.now(), ...data, name: data.name.trim() }
  return { ok: true, data: [...all, entry] }
}

export function updateVendorGroup(
  all: VendorGroupDef[],
  id: number,
  data: Omit<VendorGroupDef, 'id'>,
): ServiceResult<VendorGroupDef[]> {
  if (!data.name.trim()) return { ok: false, error: 'Group name is required.' }
  if (all.some(g => g.id !== id && g.name.trim().toLowerCase() === data.name.trim().toLowerCase() && g.tenantId === data.tenantId))
    return { ok: false, error: `Group "${data.name}" already exists.` }
  return { ok: true, data: all.map(g => g.id === id ? { ...g, ...data, name: data.name.trim() } : g) }
}

export function deleteVendorGroup(
  all: VendorGroupDef[],
  id: number,
  vendors: Vendor[],
): ServiceResult<VendorGroupDef[]> {
  const def = all.find(g => g.id === id)
  if (!def) return { ok: false, error: 'Group not found.' }
  if (vendors.some(v => v.group === def.name || v.autoGroup === def.name))
    return { ok: false, error: `Cannot delete "${def.name}" — vendors are assigned to this group.` }
  return { ok: true, data: all.filter(g => g.id !== id) }
}

/**
 * Auto-assign vendor to the highest-threshold group whose min_purchase_value
 * is met by the vendor's total purchases.  Call after saving purchase totals.
 */
export function autoAssignVendorGroup(
  vendor: Vendor,
  groups: VendorGroupDef[],
  totalPurchases: number,
): string {
  const autoGroups = groups
    .filter(g => g.tenantId === vendor.tenantId && (g.groupType ?? 'normal') === 'auto' && (g.minPurchaseValue ?? 0) > 0)
    .sort((a, b) => (b.minPurchaseValue ?? 0) - (a.minPurchaseValue ?? 0))

  for (const g of autoGroups) {
    if (totalPurchases >= (g.minPurchaseValue ?? 0)) return g.name
  }
  return ''
}

