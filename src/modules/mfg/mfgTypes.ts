/** Shapes returned by /api/mfg */
export type WorkCentre = { id: number; code: string; name: string; kind: 'Machine' | 'Line' | 'Labour'; costPerHour: string | number; hoursPerDay: string | number; active: boolean; notes: string }
export type Cost = { material: number; labour: number; overhead: number; byproduct: number; perUnit: number }
export type BomRow = {
  id: number; bomNo: string; productId: number; productCode: string; productName: string; productUnit: string; sellingPrice: string | number
  name: string; version: number; outputQty: string | number; overheadPct: string | number; status: 'Draft' | 'Active' | 'Archived'; isDefault: boolean
  components: number; operations: number; cost: Cost | null
}
export type BomLine = { id?: number; kind: 'component' | 'byproduct'; productId: number; qty: string | number; scrapPct: string | number; notes: string; code?: string; name?: string; unit?: string; purchasePrice?: string | number; stockQty?: string | number }
export type BomOp = { id?: number; seq: number; name: string; workCentreId: number; setupHours: string | number; hoursPerUnit: string | number; notes: string; wcCode?: string; wcName?: string; costPerHour?: string | number }
export type BomDetail = BomRow & { notes: string; lines: BomLine[]; operations: BomOp[]; costError?: string }
export type WoStatus = 'Planned' | 'Released' | 'In Progress' | 'Completed' | 'Cancelled'
export type WorkOrder = {
  id: number; woNo: string; productId: number; productCode: string; productName: string; unit: string; bomId: number; bomNo: string; bomVersion: number
  qtyPlanned: string | number; qtyProduced: string | number; qtyRejected: string | number; status: WoStatus; priority: 'Low' | 'Normal' | 'High' | 'Urgent'
  plannedStart: string | null; plannedEnd: string | null; startedAt: string | null; completedAt: string | null; source: string; reference: string
  overheadPct: string | number; materialCost: string | number; labourCost: string | number; overheadCost: string | number; byproductValue: string | number
  totalCost: string | number; unitCost: string | number; vouchers: string[]; notes: string; createdBy: string
}
export type WoMaterial = { id: number; kind: 'component' | 'byproduct'; productId: number; code: string; name: string; unit: string; qtyRequired: string | number; qtyIssued: string | number; qtyReturned: string | number; unitCost: string | number; stockQty: string | number }
export type WoOp = { id: number; seq: number; name: string; workCentreId: number; wcCode: string; wcName: string; plannedHours: string | number; actualHours: string | number | null; costPerHour: string | number; status: 'Pending' | 'In Progress' | 'Done'; operator: string }
export type Shortage = { code: string; name: string; unit: string; need: number; inStock: number; short: number }
export type WoDetail = WorkOrder & { materials: WoMaterial[]; operations: WoOp[]; shortages: Shortage[] }
export type PlanRow = {
  productId: number; code: string; name: string; unit: string; type: string; action: 'make' | 'buy'; bomId: number | null
  demandSales: number; demandDependent: number; reorderLevel: number; onHand: number; onOrder: number; suggested: number; reasons: string[]
}
export type Product = { id: number; code: string; name: string; unit: string; type: string; purchasePrice: string | number; sellingPrice: string | number; stockQty: string | number; status: string; deletedAt?: string | null }

export const n = (v: unknown) => Number(v) || 0
export const qtyFmt = (v: unknown) => { const x = n(v); return Number.isInteger(x) ? x.toLocaleString('en-IN') : x.toLocaleString('en-IN', { maximumFractionDigits: 3 }) }
