/**
 * Activity log helper — thin wrapper around POST /api/activity-logs.
 * Silently swallows errors so a log failure never blocks the main action.
 */
import { api } from './api'
import { getToken, decodeJwt } from './api'

function currentEmail(): string {
  const token = getToken()
  if (!token) return ''
  return decodeJwt<{ email?: string }>(token)?.email ?? ''
}

export type DocType =
  | 'invoice'
  | 'credit-note'
  | 'delivery'
  | 'proposal'
  | 'packing-list'
  | 'proforma'
  | 'purchase-request'
  | 'purchase-quotation'
  | 'purchase-order'
  | 'grn'
  | 'purchase-invoice'
  | 'debit-note'
  | 'customer'
  | 'vendor'
  | 'product'
  | 'stock-adjustment'
  | 'inventory-movement'
  | 'warehouse-location'
  | 'warehouse-zone'
  | 'warehouse-aisle'
  | 'warehouse-rack'
  | 'warehouse-bin'
  | 'voucher'

/**
 * Build a pipe-separated diff string from [label, oldValue, newValue] tuples.
 * Only includes fields where old !== new (compared as strings).
 */
export function buildDiff(changes: Array<[string, unknown, unknown]>): string {
  return changes
    .filter(([, o, n]) => String(o ?? '') !== String(n ?? ''))
    .map(([label, o, n]) => `${label}: ${o ?? '—'} → ${n ?? '—'}`)
    .join(' | ')
}

/**
 * Build a pipe-separated summary string from [label, value] tuples.
 * Only includes fields with a non-empty value.
 */
export function buildSummary(fields: Array<[string, unknown]>): string {
  return fields
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([label, v]) => `${label}: ${v}`)
    .join(' | ')
}

export async function logActivity(params: {
  tenantId: number
  docType: DocType
  docId: number
  docNo: string
  action: 'created' | 'updated' | 'status_changed' | 'deleted' | 'restored'
  notes?: string
}): Promise<void> {
  try {
    await api.post('/doc-history', {
      ...params,
      userEmail: currentEmail(),
    })
  } catch {
    // never block the main action
  }
}
