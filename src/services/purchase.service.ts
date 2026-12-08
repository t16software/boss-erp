// ─── Purchase Service ─────────────────────────────────────────────────────────
import type { PurchaseOrder, PurchaseOrderItem, PurchaseOrderStatus, ServiceResult, Vendor } from '../types'

// ── helpers ───────────────────────────────────────────────────────────────────
export function calcItem(
  item: Omit<PurchaseOrderItem, 'id' | 'amount' | 'taxAmount' | 'total'>,
): Omit<PurchaseOrderItem, 'id'> {
  const amount    = Math.round(item.qty * item.unitPrice * 100) / 100
  const taxAmount = Math.round(amount * item.taxPct / 100 * 100) / 100
  const total     = Math.round((amount + taxAmount) * 100) / 100
  return { productName: item.productName, qty: item.qty, unit: item.unit, unitPrice: item.unitPrice, taxPct: item.taxPct, amount, taxAmount, total }
}

function calcTotals(items: PurchaseOrderItem[]): Pick<PurchaseOrder, 'subtotal' | 'totalTax' | 'grandTotal'> {
  const subtotal   = Math.round(items.reduce((s, i) => s + i.amount,    0) * 100) / 100
  const totalTax   = Math.round(items.reduce((s, i) => s + i.taxAmount, 0) * 100) / 100
  const grandTotal = Math.round((subtotal + totalTax) * 100) / 100
  return { subtotal, totalTax, grandTotal }
}

function nextPoNo(orders: PurchaseOrder[]): string {
  const max = orders.reduce((m, o) => {
    const n = parseInt(o.poNo.replace(/\D/g, ''), 10)
    return isNaN(n) ? m : Math.max(m, n)
  }, 0)
  return `PO-${String(max + 1).padStart(5, '0')}`
}

function validate(
  vendors: Vendor[],
  po: Pick<PurchaseOrder, 'vendorId' | 'branchCode' | 'date' | 'items'>,
  tenantId: number,
): string | null {
  if (!vendors.find(v => v.id === po.vendorId && v.tenantId === tenantId))
    return 'Invalid vendor'
  if (!po.branchCode.trim()) return 'Branch is required'
  if (!po.date)              return 'Date is required'
  if (po.items.length === 0) return 'At least one line item is required'
  for (const item of po.items) {
    if (!item.productName.trim())             return 'Product name is required for all items'
    if (item.qty <= 0)                        return `Quantity must be > 0 for "${item.productName}"`
    if (item.unitPrice < 0)                   return `Unit price must be ≥ 0 for "${item.productName}"`
    if (item.taxPct < 0 || item.taxPct > 100) return `Tax % must be 0–100 for "${item.productName}"`
  }
  return null
}

// ── CRUD ──────────────────────────────────────────────────────────────────────
export function addPurchaseOrder(
  orders: PurchaseOrder[],
  vendors: Vendor[],
  draft: Omit<PurchaseOrder, 'id' | 'poNo' | 'subtotal' | 'totalTax' | 'grandTotal'>,
  tenantId: number,
): ServiceResult<PurchaseOrder[]> {
  const err = validate(vendors, draft, tenantId)
  if (err) return { ok: false, error: err }
  const items = draft.items.map((it, idx) => ({ ...calcItem(it), id: idx + 1 }))
  const totals = calcTotals(items)
  const newOrder: PurchaseOrder = {
    ...draft, items, tenantId,
    id: (orders.at(-1)?.id ?? 0) + 1,
    poNo: nextPoNo(orders),
    ...totals,
  }
  return { ok: true, data: [...orders, newOrder] }
}

export function updatePurchaseOrder(
  orders: PurchaseOrder[],
  vendors: Vendor[],
  id: number,
  patch: Omit<PurchaseOrder, 'id' | 'poNo' | 'subtotal' | 'totalTax' | 'grandTotal'>,
  tenantId: number,
): ServiceResult<PurchaseOrder[]> {
  const existing = orders.find(o => o.id === id && o.tenantId === tenantId)
  if (!existing)                    return { ok: false, error: 'Purchase order not found' }
  if (existing.status === 'Received') return { ok: false, error: 'Cannot edit a Received order' }
  const err = validate(vendors, patch, tenantId)
  if (err) return { ok: false, error: err }
  const items = patch.items.map((it, idx) => ({ ...calcItem(it), id: it.id > 0 ? it.id : idx + 1 }))
  const totals = calcTotals(items)
  return {
    ok: true,
    data: orders.map(o => o.id === id ? { ...existing, ...patch, items, ...totals } : o),
  }
}

export function changePoStatus(
  orders: PurchaseOrder[],
  id: number,
  status: PurchaseOrderStatus,
  tenantId: number,
): ServiceResult<PurchaseOrder[]> {
  const order = orders.find(o => o.id === id && o.tenantId === tenantId)
  if (!order)                       return { ok: false, error: 'Purchase order not found' }
  if (order.status === 'Cancelled') return { ok: false, error: 'Cannot change status of a cancelled order' }
  return { ok: true, data: orders.map(o => o.id === id ? { ...o, status } : o) }
}

export function deletePurchaseOrder(
  orders: PurchaseOrder[],
  id: number,
  tenantId: number,
): ServiceResult<PurchaseOrder[]> {
  const order = orders.find(o => o.id === id && o.tenantId === tenantId)
  if (!order)                        return { ok: false, error: 'Purchase order not found' }
  if (order.status === 'Received')   return { ok: false, error: 'Cannot delete a Received order' }
  return { ok: true, data: orders.filter(o => o.id !== id) }
}

// ── aggregates ────────────────────────────────────────────────────────────────
export function getPurchaseSummary(orders: PurchaseOrder[]) {
  return {
    total:        orders.length,
    draft:        orders.filter(o => o.status === 'Draft').length,
    ordered:      orders.filter(o => o.status === 'Ordered').length,
    received:     orders.filter(o => o.status === 'Received').length,
    cancelled:    orders.filter(o => o.status === 'Cancelled').length,
    totalValue:   orders.filter(o => o.status !== 'Cancelled').reduce((s, o) => s + Number(o.grandTotal), 0),
    pendingValue: orders.filter(o => o.status === 'Ordered').reduce((s, o) => s + Number(o.grandTotal), 0),
  }
}
