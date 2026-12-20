/**
 * The organisation's access policy, set by the Super Admin (Tenant Management → Access & flow;
 * server/lib/tenantPolicy.ts). The server enforces it; the app uses it to hide what is turned off —
 * rolePermissions.canDo asks `policyAllows` before the role is considered (it applies to Admins too).
 */
export type LimitKey = 'users' | 'branches' | 'warehouses' | 'products' | 'customers' | 'vendors' | 'invoices' | 'storageMb'
export type TenantPolicy = {
  pages: Record<string, { off?: boolean; events?: string[] }>
  flow: { require: string[]; approval: { enabled: boolean; pages: string[]; above: number } }
  data: {
    import: boolean; export: boolean; delete: boolean; deletePosted: boolean; bulkDelete: boolean
    backDated: boolean; lockDate: string | null; limits: Partial<Record<LimitKey, number>>
  }
}
export const EMPTY_POLICY: TenantPolicy = {
  pages: {},
  flow: { require: [], approval: { enabled: false, pages: [], above: 0 } },
  data: { import: true, export: true, delete: true, deletePosted: true, bulkDelete: true, backDated: true, lockDate: null, limits: {} },
}

let current: TenantPolicy = EMPTY_POLICY
export const setTenantPolicy = (p: TenantPolicy | null) => { current = p ?? EMPTY_POLICY }
export const getTenantPolicy = () => current

/** May anyone in this organisation do `event` on `page` (before roles)? */
export function policyAllows(page: string, event = 'view'): boolean {
  const pg = current.pages[page]
  if (pg?.off) return false
  if (pg?.events?.includes(event)) return false
  if (event === 'import' && !current.data.import) return false
  if (event === 'export' && !current.data.export) return false
  if (event === 'delete' && !current.data.delete) return false
  return true
}
