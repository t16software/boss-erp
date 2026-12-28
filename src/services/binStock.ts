/**
 * Stock per bin, from the stock movements: every movement is in a bin (migration 0121) — goods coming in add to it,
 * goods going out take from it. The Warehouse and Inventory pages show where each product's stock is.
 */
import type { InventoryData, StockMovement } from '../types'

const OUT = new Set(['Sales Delivery', 'Adjustment Out', 'Transfer Out', 'Purchase Return', 'Production Out'])
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** bin id → product id → quantity in the bin */
export function stockByBin(movements: readonly StockMovement[]) {
  const out = new Map<number, Map<number, number>>()
  for (const m of movements) {
    if (!m.binId || !m.productId) continue
    const per = out.get(m.binId) ?? new Map<number, number>()
    per.set(m.productId, r3((per.get(m.productId) ?? 0) + (OUT.has(m.type) ? -Number(m.qty) : Number(m.qty))))
    out.set(m.binId, per)
  }
  return out
}

/** product id → the bins holding it, most first */
export function binsOfProduct(byBin: Map<number, Map<number, number>>) {
  const out = new Map<number, { binId: number; qty: number }[]>()
  for (const [binId, per] of byBin) for (const [productId, qty] of per) {
    if (Math.abs(qty) < 0.0005) continue
    const list = out.get(productId) ?? []
    list.push({ binId, qty })
    out.set(productId, list)
  }
  for (const list of out.values()) list.sort((a, b) => b.qty - a.qty)
  return out
}

type Layout = Pick<InventoryData, 'locations' | 'zones' | 'aisles' | 'racks' | 'bins'>

/** Where a bin is: "Main Store › Main Zone › Main Aisle › Main Rack › Main Bin" */
export function binPath(data: Layout, binId: number | null | undefined): string {
  const b = data.bins.find(x => x.id === binId)
  if (!b) return ''
  const r = data.racks.find(x => x.id === b.rackId)
  const a = r && data.aisles.find(x => x.id === r.aisleId)
  const z = a && data.zones.find(x => x.id === a.zoneId)
  const l = z && data.locations.find(x => x.id === z.locationId)
  return [l?.name, z?.name, a?.name, r?.name, b.name].filter(Boolean).join(' › ')
}

/** For pickers: the bin's name first, then where it is — "Bin 12 · Main Store › Zone 2 › Aisle 2 › Rack 2" */
export const binLabel = (path: string) => {
  const parts = path.split(' › ')
  return parts.length > 1 ? `${parts.at(-1)} · ${parts.slice(0, -1).join(' › ')}` : path
}

/** The location a bin is in */
export function binLocation(data: Layout, binId: number | null | undefined): number | null {
  const b = data.bins.find(x => x.id === binId)
  const r = b && data.racks.find(x => x.id === b.rackId)
  const a = r && data.aisles.find(x => x.id === r.aisleId)
  return (a && data.zones.find(x => x.id === a.zoneId)?.locationId) ?? null
}
