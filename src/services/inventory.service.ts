// ─── Inventory Service ────────────────────────────────────────────────────────
import type {
  InventoryData, StockLocation, StockMovement, StockAdjustment,
  StockAdjustmentItem, MovementType, AdjustmentReason, ValuationMethod,
  InventoryValuationRow, ServiceResult,
  WarehouseZone, WarehouseAisle, WarehouseRack, WarehouseBin,
} from '../types'
import type { Product } from '../types'

// ─── Location CRUD ────────────────────────────────────────────────────────────
export function addLocation(
  data: InventoryData,
  payload: Omit<StockLocation, 'id'>,
): ServiceResult<InventoryData> {
  if (!payload.code.trim()) return { ok: false, error: 'Location code is required' }
  if (!payload.name.trim()) return { ok: false, error: 'Location name is required' }
  if (data.locations.some(l => l.code.toLowerCase() === payload.code.trim().toLowerCase())) {
    return { ok: false, error: `Location code "${payload.code}" already exists` }
  }
  const id = Math.max(0, ...data.locations.map(l => l.id)) + 1
  return { ok: true, data: { ...data, locations: [...data.locations, { ...payload, id }] } }
}

export function updateLocation(
  data: InventoryData,
  updated: StockLocation,
): ServiceResult<InventoryData> {
  if (!updated.code.trim()) return { ok: false, error: 'Location code is required' }
  if (!updated.name.trim()) return { ok: false, error: 'Location name is required' }
  if (data.locations.some(l => l.id !== updated.id && l.code.toLowerCase() === updated.code.trim().toLowerCase())) {
    return { ok: false, error: `Location code "${updated.code}" already used by another location` }
  }
  return {
    ok: true,
    data: { ...data, locations: data.locations.map(l => l.id === updated.id ? updated : l) },
  }
}

export function deleteLocation(
  data: InventoryData,
  id: number,
): ServiceResult<InventoryData> {
  const inUse = data.movements.some(m => m.fromLocationId === id || m.toLocationId === id)
    || data.adjustments.some(a => a.locationId === id)
  if (inUse) return { ok: false, error: 'Cannot delete location — it has associated movements or adjustments' }
  return { ok: true, data: { ...data, locations: data.locations.filter(l => l.id !== id) } }
}

// ─── Zone CRUD ────────────────────────────────────────────────────────────────
function nextId(arr: { id: number }[]) { return Math.max(0, ...arr.map(x => x.id)) + 1 }

export function addZone(data: InventoryData, payload: Omit<WarehouseZone, 'id'>): ServiceResult<InventoryData> {
  if (!payload.code.trim()) return { ok: false, error: 'Zone code is required' }
  if (!payload.name.trim()) return { ok: false, error: 'Zone name is required' }
  if (data.zones.some(z => z.code.toLowerCase() === payload.code.trim().toLowerCase())) {
    return { ok: false, error: `Zone code "${payload.code}" already exists` }
  }
  return { ok: true, data: { ...data, zones: [...data.zones, { ...payload, id: nextId(data.zones) }] } }
}

export function updateZone(data: InventoryData, updated: WarehouseZone): ServiceResult<InventoryData> {
  if (!updated.code.trim()) return { ok: false, error: 'Zone code is required' }
  if (!updated.name.trim()) return { ok: false, error: 'Zone name is required' }
  if (data.zones.some(z => z.id !== updated.id && z.code.toLowerCase() === updated.code.trim().toLowerCase())) {
    return { ok: false, error: `Zone code "${updated.code}" already used` }
  }
  return { ok: true, data: { ...data, zones: data.zones.map(z => z.id === updated.id ? updated : z) } }
}

export function deleteZone(data: InventoryData, id: number): ServiceResult<InventoryData> {
  if (data.aisles.some(a => a.zoneId === id)) {
    return { ok: false, error: 'Cannot delete zone — it has aisles. Remove aisles first.' }
  }
  return { ok: true, data: { ...data, zones: data.zones.filter(z => z.id !== id) } }
}

// ─── Aisle CRUD ───────────────────────────────────────────────────────────────
export function addAisle(data: InventoryData, payload: Omit<WarehouseAisle, 'id'>): ServiceResult<InventoryData> {
  if (!payload.code.trim()) return { ok: false, error: 'Aisle code is required' }
  if (!payload.name.trim()) return { ok: false, error: 'Aisle name is required' }
  if (data.aisles.some(a => a.code.toLowerCase() === payload.code.trim().toLowerCase())) {
    return { ok: false, error: `Aisle code "${payload.code}" already exists` }
  }
  return { ok: true, data: { ...data, aisles: [...data.aisles, { ...payload, id: nextId(data.aisles) }] } }
}

export function updateAisle(data: InventoryData, updated: WarehouseAisle): ServiceResult<InventoryData> {
  if (!updated.code.trim()) return { ok: false, error: 'Aisle code is required' }
  if (!updated.name.trim()) return { ok: false, error: 'Aisle name is required' }
  if (data.aisles.some(a => a.id !== updated.id && a.code.toLowerCase() === updated.code.trim().toLowerCase())) {
    return { ok: false, error: `Aisle code "${updated.code}" already used` }
  }
  return { ok: true, data: { ...data, aisles: data.aisles.map(a => a.id === updated.id ? updated : a) } }
}

export function deleteAisle(data: InventoryData, id: number): ServiceResult<InventoryData> {
  if (data.racks.some(r => r.aisleId === id)) {
    return { ok: false, error: 'Cannot delete aisle — it has racks. Remove racks first.' }
  }
  return { ok: true, data: { ...data, aisles: data.aisles.filter(a => a.id !== id) } }
}

// ─── Rack CRUD ────────────────────────────────────────────────────────────────
export function addRack(data: InventoryData, payload: Omit<WarehouseRack, 'id'>): ServiceResult<InventoryData> {
  if (!payload.code.trim()) return { ok: false, error: 'Rack code is required' }
  if (!payload.name.trim()) return { ok: false, error: 'Rack name is required' }
  if (data.racks.some(r => r.code.toLowerCase() === payload.code.trim().toLowerCase())) {
    return { ok: false, error: `Rack code "${payload.code}" already exists` }
  }
  return { ok: true, data: { ...data, racks: [...data.racks, { ...payload, id: nextId(data.racks) }] } }
}

export function updateRack(data: InventoryData, updated: WarehouseRack): ServiceResult<InventoryData> {
  if (!updated.code.trim()) return { ok: false, error: 'Rack code is required' }
  if (!updated.name.trim()) return { ok: false, error: 'Rack name is required' }
  if (data.racks.some(r => r.id !== updated.id && r.code.toLowerCase() === updated.code.trim().toLowerCase())) {
    return { ok: false, error: `Rack code "${updated.code}" already used` }
  }
  return { ok: true, data: { ...data, racks: data.racks.map(r => r.id === updated.id ? updated : r) } }
}

export function deleteRack(data: InventoryData, id: number): ServiceResult<InventoryData> {
  if (data.bins.some(b => b.rackId === id)) {
    return { ok: false, error: 'Cannot delete rack — it has bins. Remove bins first.' }
  }
  return { ok: true, data: { ...data, racks: data.racks.filter(r => r.id !== id) } }
}

// ─── Bin CRUD ─────────────────────────────────────────────────────────────────
export function addBin(data: InventoryData, payload: Omit<WarehouseBin, 'id'>): ServiceResult<InventoryData> {
  if (!payload.code.trim()) return { ok: false, error: 'Bin code is required' }
  if (!payload.name.trim()) return { ok: false, error: 'Bin name is required' }
  if (data.bins.some(b => b.code.toLowerCase() === payload.code.trim().toLowerCase())) {
    return { ok: false, error: `Bin code "${payload.code}" already exists` }
  }
  return { ok: true, data: { ...data, bins: [...data.bins, { ...payload, id: nextId(data.bins) }] } }
}

export function updateBin(data: InventoryData, updated: WarehouseBin): ServiceResult<InventoryData> {
  if (!updated.code.trim()) return { ok: false, error: 'Bin code is required' }
  if (!updated.name.trim()) return { ok: false, error: 'Bin name is required' }
  if (data.bins.some(b => b.id !== updated.id && b.code.toLowerCase() === updated.code.trim().toLowerCase())) {
    return { ok: false, error: `Bin code "${updated.code}" already used` }
  }
  return { ok: true, data: { ...data, bins: data.bins.map(b => b.id === updated.id ? updated : b) } }
}

export function deleteBin(data: InventoryData, id: number): ServiceResult<InventoryData> {
  return { ok: true, data: { ...data, bins: data.bins.filter(b => b.id !== id) } }
}

// ─── Stock Movements ──────────────────────────────────────────────────────────
/** Movement types that add stock — every other type takes it out (mirrors server/routes/inventory.ts) */
const STOCK_IN_TYPES = new Set<string>(['Purchase Receipt', 'Opening Stock', 'Adjustment In', 'Transfer In', 'Production In', 'Sales Return'])
/** +1 when the movement adds stock, −1 when it takes stock out */
export const movementSign = (type: string) => (STOCK_IN_TYPES.has(type) ? 1 : -1)

export type StockLedgerRow = StockMovement & { inQty: number; outQty: number; balance: number }

/**
 * A product's movements as a stock ledger: oldest first, with the quantity in / out and the
 * running balance after each one. `drift` is the stock the product shows that the movements don't
 * explain (0 when they add up).
 */
export function stockLedger(movements: StockMovement[], productId: number, currentStock: number) {
  let balance = 0
  const rows: StockLedgerRow[] = movements
    .filter(m => m.productId === productId)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map(m => {
      const signed = movementSign(m.type) * Number(m.qty)
      balance += signed
      return { ...m, inQty: signed > 0 ? signed : 0, outQty: signed < 0 ? -signed : 0, balance }
    })
  const totalIn  = rows.reduce((s, r) => s + r.inQty, 0)
  const totalOut = rows.reduce((s, r) => s + r.outQty, 0)
  return { rows, totalIn, totalOut, drift: Math.round((currentStock - balance) * 1000) / 1000 }
}

export function addMovement(
  data: InventoryData,
  payload: Omit<StockMovement, 'id' | 'movNo'>,
): ServiceResult<InventoryData> {
  if (payload.qty <= 0) return { ok: false, error: 'Quantity must be greater than 0' }
  if (payload.unitCost < 0) return { ok: false, error: 'Unit cost cannot be negative' }
  const id = Math.max(0, ...data.movements.map(m => m.id)) + 1
  const movNo = `MOV-${String(id).padStart(5, '0')}`
  const totalCost = payload.qty * payload.unitCost
  const movement: StockMovement = { ...payload, id, movNo, totalCost }
  return { ok: true, data: { ...data, movements: [movement, ...data.movements] } }
}

// ─── Stock Adjustments ────────────────────────────────────────────────────────
export function addAdjustment(
  data: InventoryData,
  payload: Omit<StockAdjustment, 'id' | 'adjNo' | 'totalVarianceCost'>,
): ServiceResult<InventoryData> {
  if (!payload.locationId) return { ok: false, error: 'Location is required' }
  if (payload.items.length === 0) return { ok: false, error: 'At least one item is required' }
  const totalVarianceCost = payload.items.reduce((s, i) => s + i.varianceCost, 0)
  const id = Math.max(0, ...data.adjustments.map(a => a.id)) + 1
  const adjNo = `ADJ-${String(id).padStart(5, '0')}`
  const adjustment: StockAdjustment = { ...payload, id, adjNo, totalVarianceCost }
  return { ok: true, data: { ...data, adjustments: [adjustment, ...data.adjustments] } }
}

export function postAdjustment(
  data: InventoryData,
  id: number,
  approvedBy: string,
): ServiceResult<InventoryData> {
  const adj = data.adjustments.find(a => a.id === id)
  if (!adj) return { ok: false, error: 'Adjustment not found' }
  if (adj.status !== 'Draft') return { ok: false, error: 'Only Draft adjustments can be posted' }
  const updated: StockAdjustment = { ...adj, status: 'Posted', approvedBy }
  return {
    ok: true,
    data: { ...data, adjustments: data.adjustments.map(a => a.id === id ? updated : a) },
  }
}

export function rejectAdjustment(
  data: InventoryData,
  id: number,
): ServiceResult<InventoryData> {
  const adj = data.adjustments.find(a => a.id === id)
  if (!adj) return { ok: false, error: 'Adjustment not found' }
  if (adj.status !== 'Draft') return { ok: false, error: 'Only Draft adjustments can be rejected' }
  const updated: StockAdjustment = { ...adj, status: 'Rejected' }
  return {
    ok: true,
    data: { ...data, adjustments: data.adjustments.map(a => a.id === id ? updated : a) },
  }
}

// ─── Valuation ────────────────────────────────────────────────────────────────
export function computeValuation(
  products: Product[],
  movements: import('../types').StockMovement[] = [],
): InventoryValuationRow[] {
  return products
    .filter(p => p.type !== 'Service')
    .map(p => {
      const stockQty = p.stockQty
      const avgCost  = p.purchasePrice
      const totalValue = stockQty * avgCost
      // Units sold and their cost: deliveries less what customers returned (credit notes)
      let unitsSold = 0, cogsAmount = 0
      for (const m of movements) {
        if (m.productId !== p.id) continue
        if (m.type === 'Sales Delivery') { unitsSold += m.qty; cogsAmount += m.totalCost }
        else if (m.type === 'Sales Return') { unitsSold -= m.qty; cogsAmount -= m.totalCost }
      }
      let status: InventoryValuationRow['status'] = 'OK'
      if (stockQty <= 0) status = 'Out of Stock'
      else if (stockQty <= p.reorderLevel) status = 'Low Stock'
      return {
        productId: p.id,
        productCode: p.code,
        productName: p.name,
        unit: p.unit,
        stockQty,
        avgCost,
        totalValue,
        reorderLevel: p.reorderLevel,
        status,
        unitsSold,
        cogsAmount,
      }
    })
}

export function getTotalInventoryValue(rows: InventoryValuationRow[]): number {
  return rows.reduce((s, r) => s + Number(r.totalValue), 0)
}

export function buildAdjustmentItem(
  product: Product,
  physicalQty: number,
): StockAdjustmentItem {
  const variance = physicalQty - product.stockQty
  return {
    id: product.id,
    productId: product.id,
    productCode: product.code,
    productName: product.name,
    unit: product.unit,
    systemQty: product.stockQty,
    physicalQty,
    variance,
    unitCost: product.purchasePrice,
    varianceCost: variance * product.purchasePrice,
  }
}

export function setValuationMethod(
  data: InventoryData,
  method: ValuationMethod,
): InventoryData {
  return { ...data, valuationMethod: method }
}

// Re-export types for convenience
export type { MovementType, AdjustmentReason, ValuationMethod }
