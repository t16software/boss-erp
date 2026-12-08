// ─── Sales Service ────────────────────────────────────────────────────────────
import type { SalesOrder, SalesOrderItem, SalesOrderStatus, ServiceResult, Customer } from '../types'

// ── helpers ───────────────────────────────────────────────────────────────────
export function calcItem(
  item: Omit<SalesOrderItem, 'id' | 'amount' | 'discountAmount' | 'taxAmount' | 'total'>,
): Omit<SalesOrderItem, 'id'> {
  const amount         = Math.round(item.qty * item.unitPrice * 100) / 100
  const discountAmount = Math.round(amount * item.discountPct / 100 * 100) / 100
  const taxAmount      = Math.round((amount - discountAmount) * item.taxPct / 100 * 100) / 100
  const total          = Math.round((amount - discountAmount + taxAmount) * 100) / 100
  return {
    productName: item.productName, qty: item.qty, unit: item.unit,
    unitPrice: item.unitPrice, discountPct: item.discountPct, taxPct: item.taxPct,
    amount, discountAmount, taxAmount, total,
  }
}

function calcTotals(items: SalesOrderItem[]): Pick<SalesOrder, 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal'> {
  const subtotal      = Math.round(items.reduce((s, i) => s + i.amount,         0) * 100) / 100
  const totalDiscount = Math.round(items.reduce((s, i) => s + i.discountAmount, 0) * 100) / 100
  const totalTax      = Math.round(items.reduce((s, i) => s + i.taxAmount,      0) * 100) / 100
  const grandTotal    = Math.round((subtotal - totalDiscount + totalTax) * 100) / 100
  return { subtotal, totalDiscount, totalTax, grandTotal }
}

function nextSoNo(orders: SalesOrder[]): string {
  const max = orders.reduce((m, o) => {
    const n = parseInt(o.soNo.replace(/\D/g, ''), 10)
    return isNaN(n) ? m : Math.max(m, n)
  }, 0)
  return `SO-${String(max + 1).padStart(5, '0')}`
}

function validate(
  customers: Customer[],
  so: Pick<SalesOrder, 'customerId' | 'branchCode' | 'date' | 'items'>,
  tenantId: number,
): string | null {
  if (!customers.find(c => c.id === so.customerId && c.tenantId === tenantId))
    return 'Invalid customer'
  if (!so.branchCode.trim()) return 'Branch is required'
  if (!so.date)              return 'Date is required'
  if (so.items.length === 0) return 'At least one line item is required'
  for (const item of so.items) {
    if (!item.productName.trim())                       return 'Product name is required for all items'
    if (item.qty <= 0)                                  return `Quantity must be > 0 for "${item.productName}"`
    if (item.unitPrice < 0)                             return `Unit price must be ≥ 0 for "${item.productName}"`
    if (item.discountPct < 0 || item.discountPct > 100) return `Discount % must be 0–100 for "${item.productName}"`
    if (item.taxPct < 0 || item.taxPct > 100)           return `Tax % must be 0–100 for "${item.productName}"`
  }
  return null
}

// ── CRUD ──────────────────────────────────────────────────────────────────────
export function addSalesOrder(
  orders: SalesOrder[],
  customers: Customer[],
  draft: Omit<SalesOrder, 'id' | 'soNo' | 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal'>,
  tenantId: number,
): ServiceResult<SalesOrder[]> {
  const err = validate(customers, draft, tenantId)
  if (err) return { ok: false, error: err }
  const items = draft.items.map((it, idx) => ({ ...calcItem(it), id: idx + 1 }))
  const totals = calcTotals(items)
  const newOrder: SalesOrder = {
    ...draft, items, tenantId,
    id: (orders.at(-1)?.id ?? 0) + 1,
    soNo: nextSoNo(orders),
    ...totals,
  }
  return { ok: true, data: [...orders, newOrder] }
}

export function updateSalesOrder(
  orders: SalesOrder[],
  customers: Customer[],
  id: number,
  patch: Omit<SalesOrder, 'id' | 'soNo' | 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal'>,
  tenantId: number,
): ServiceResult<SalesOrder[]> {
  const existing = orders.find(o => o.id === id && o.tenantId === tenantId)
  if (!existing)                    return { ok: false, error: 'Sales order not found' }
  if (existing.status === 'Invoiced') return { ok: false, error: 'Cannot edit an Invoiced order' }
  const err = validate(customers, patch, tenantId)
  if (err) return { ok: false, error: err }
  const items = patch.items.map((it, idx) => ({ ...calcItem(it), id: it.id > 0 ? it.id : idx + 1 }))
  const totals = calcTotals(items)
  return {
    ok: true,
    data: orders.map(o => o.id === id ? { ...existing, ...patch, items, ...totals } : o),
  }
}

export function changeSoStatus(
  orders: SalesOrder[],
  id: number,
  status: SalesOrderStatus,
  tenantId: number,
): ServiceResult<SalesOrder[]> {
  const order = orders.find(o => o.id === id && o.tenantId === tenantId)
  if (!order)                       return { ok: false, error: 'Sales order not found' }
  if (order.status === 'Cancelled') return { ok: false, error: 'Cannot change status of a cancelled order' }
  return { ok: true, data: orders.map(o => o.id === id ? { ...o, status } : o) }
}

export function deleteSalesOrder(
  orders: SalesOrder[],
  id: number,
  tenantId: number,
): ServiceResult<SalesOrder[]> {
  const order = orders.find(o => o.id === id && o.tenantId === tenantId)
  if (!order)                       return { ok: false, error: 'Sales order not found' }
  if (order.status === 'Invoiced')  return { ok: false, error: 'Cannot delete an Invoiced order' }
  return { ok: true, data: orders.filter(o => o.id !== id) }
}

// ── aggregates ────────────────────────────────────────────────────────────────
export function getSalesSummary(orders: SalesOrder[]) {
  return {
    total:        orders.length,
    draft:        orders.filter(o => o.status === 'Draft').length,
    confirmed:    orders.filter(o => o.status === 'Confirmed').length,
    shipped:      orders.filter(o => o.status === 'Shipped').length,
    invoiced:     orders.filter(o => o.status === 'Invoiced').length,
    cancelled:    orders.filter(o => o.status === 'Cancelled').length,
    totalValue:   orders.filter(o => o.status !== 'Cancelled').reduce((s, o) => s + Number(o.grandTotal), 0),
    pendingValue: orders.filter(o => o.status === 'Confirmed' || o.status === 'Shipped').reduce((s, o) => s + Number(o.grandTotal), 0),
  }
}
