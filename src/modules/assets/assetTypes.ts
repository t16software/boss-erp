/** Shapes returned by /api/assets */
export type Method = 'SLM' | 'WDV' | 'NONE'
export type AssetStatus = 'Active' | 'In Maintenance' | 'Idle' | 'Disposed' | 'Written Off'
export type Category = {
  id: number; name: string; method: Method; usefulLifeMonths: number; wdvRatePct: string | number; salvagePct: string | number
  assetCoaCode: string; coaName: string | null; active: boolean; assetCount: number
}
export type Asset = {
  id: number; assetCode: string; name: string; categoryId: number; categoryName: string; serialNo: string; makeModel: string
  branchCode: string; branchName: string | null; location: string; custodianId: number | null; custodianName: string | null; custodianCode: string | null
  vendorName: string; invoiceNo: string; purchaseDate: string; inUseDate: string; cost: string | number; salvageValue: string | number
  method: Method; usefulLifeMonths: number; wdvRatePct: string | number; openingDep: string | number; accumDep: string | number; bookValue: number
  depreciatedUpto: string | null; assetCoaCode: string; purchaseVoucher: string; status: AssetStatus
  warrantyUntil: string | null; amcUntil: string | null; insuranceUntil: string | null
  disposalDate: string | null; disposalAmount: string | number | null; disposalGain: string | number | null; disposalVoucher: string; disposalNotes: string
  notes: string; createdBy: string
}
export type ScheduleRow = { period: string; from: string; to: string; opening: number; amount: number; closing: number; posted: boolean; voucherNo: string }
export type Transfer = { id: number; date: string; fromBranch: string; toBranch: string; fromLocation: string; toLocation: string; fromCustodian: string; toCustodian: string; reason: string; createdBy: string }
export type Maintenance = {
  id: number; assetId: number; date: string; kind: string; description: string; vendorName: string; cost: string | number; downtimeHours: string | number
  status: 'Open' | 'Done'; nextDue: string | null; createdBy: string; assetCode?: string; assetName?: string
}
export type AssetDetail = Asset & { schedule: ScheduleRow[]; transfers: Transfer[]; maintenance: Maintenance[]; maintenanceCost: number }
export type Lookups = {
  branches: { code: string; name: string }[]
  employees: { id: number; empCode: string; name: string; branchCode: string }[]
  assetAccounts: { code: string; name: string }[]
  moneyAccounts: { code: string; name: string; type: string }[]
}
export type DepRun = { id: number; runNo: string; periodTo: string; total: string | number; assetCount: number; voucherNo: string; status: 'Posted' | 'Reversed'; createdBy: string; createdAt: string }
export type PreviewItem = { id: number; assetCode: string; name: string; categoryName: string; branchCode: string; method: Method; from: string; to: string; days: number; opening: number; amount: number; closing: number }

export const n = (v: unknown) => Number(v) || 0
export const LIVE: AssetStatus[] = ['Active', 'In Maintenance', 'Idle']
export const isLive = (s: AssetStatus) => LIVE.includes(s)
export const methodLabel = (a: { method: Method; usefulLifeMonths: number; wdvRatePct: string | number }) =>
  a.method === 'SLM' ? `SLM · ${+(a.usefulLifeMonths / 12).toFixed(1)} yrs` : a.method === 'WDV' ? `WDV · ${n(a.wdvRatePct)}%` : 'Not depreciated'
