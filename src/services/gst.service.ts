// ─── GST Calculation Engine ───────────────────────────────────────────────────
// Pure-function service — no side effects, no network calls.
// Import this wherever GST math is needed (invoices, POS, reports, exports).

// ── Types ────────────────────────────────────────────────────────────────────

export interface GstCalcResult {
  taxable:    number
  cgst:       number
  sgst:       number
  igst:       number
  tax:        number   // cgst + sgst + igst
  grandTotal: number
}

export interface GstLineItem {
  hsn?:      string
  name?:     string
  qty:       number
  unitPrice: number
  taxPct:    number
  discount?: number  // percentage 0–100
}

export interface GstLineCalc extends GstLineItem {
  taxable:    number
  cgst:       number
  sgst:       number
  igst:       number
  tax:        number
  lineTotal:  number
}

export interface HsnSummary {
  hsn:     string
  taxPct:  number
  taxable: number
  cgst:    number
  sgst:    number
  igst:    number
  total:   number
}

export interface Gstr3bResult {
  // 3.1 Outward supplies
  outwardTaxable:    number
  outwardExempt:     number
  totalTaxCollected: number
  cgstCollected:     number
  sgstCollected:     number
  igstCollected:     number
  // 4. ITC available
  itcCgst:   number
  itcSgst:   number
  itcIgst:   number
  totalItc:  number
  // 6.1 Net payable
  netCgst:    number
  netSgst:    number
  netIgst:    number
  netPayable: number
}

export interface EwayBillPayload {
  supplyType:   'O' | 'I'    // Outward / Inward
  subSupplyType: number       // 1=Supply, 2=Import, 3=Export …
  docType:      'INV' | 'BIL' | 'BOE' | 'CHL' | 'OTH'
  docNo:        string
  docDate:      string        // DD/MM/YYYY
  fromGstin:    string
  fromTrdName:  string
  fromAddr1:    string
  fromPlace:    string
  fromPincode:  number
  fromStateCode: number
  toGstin:      string
  toTrdName:    string
  toAddr1:      string
  toPlace:      string
  toPincode:    number
  toStateCode:  number
  totalValue:   number
  cgstValue:    number
  sgstValue:    number
  igstValue:    number
  cessValue:    number
  transporterId?: string
  transDocNo?:  string
  transMode:   '1' | '2' | '3' | '4'  // Road/Rail/Air/Ship
  transDistance: number
  vehicleNo?:   string
  vehicleType: 'R' | 'O'              // Regular / Over-dimensional cargo
  itemList: Array<{
    productName: string
    productDesc: string
    hsnCode:     string
    quantity:    number
    qtyUnit:     string   // NOS, KGS, MTR …
    taxableAmount: number
    sgstRate:    number
    cgstRate:    number
    igstRate:    number
    cessRate:    number
  }>
}

// ── Core Calculation ─────────────────────────────────────────────────────────

/**
 * Calculate CGST/SGST/IGST for a taxable amount.
 * Amounts are rounded to 2 decimal places.
 */
export function calcGst(
  taxable: number,
  taxPct:  number,
  gstType: 'cgst_sgst' | 'igst' = 'cgst_sgst',
): GstCalcResult {
  const r2  = (n: number) => Math.round(n * 100) / 100
  const tax = r2(taxable * taxPct / 100)
  const cgst = gstType === 'cgst_sgst' ? r2(tax / 2) : 0
  const sgst = gstType === 'cgst_sgst' ? r2(tax / 2) : 0
  const igst = gstType === 'igst'       ? tax         : 0
  const actualTax = cgst + sgst + igst
  return { taxable: r2(taxable), cgst, sgst, igst, tax: actualTax, grandTotal: r2(taxable + actualTax) }
}

/**
 * Calculate GST for each line item in an invoice.
 */
export function calcLineItems(
  items:   GstLineItem[],
  gstType: 'cgst_sgst' | 'igst' = 'cgst_sgst',
): GstLineCalc[] {
  return items.map(item => {
    const taxable = item.qty * item.unitPrice * (1 - (item.discount ?? 0) / 100)
    const g = calcGst(taxable, item.taxPct, gstType)
    return { ...item, ...g, lineTotal: g.grandTotal }
  })
}

/**
 * Total an invoice from its line items.
 */
export function sumLines(lines: GstLineCalc[]): GstCalcResult {
  const r2 = (n: number) => Math.round(n * 100) / 100
  const taxable    = r2(lines.reduce((s, l) => s + l.taxable, 0))
  const cgst       = r2(lines.reduce((s, l) => s + l.cgst, 0))
  const sgst       = r2(lines.reduce((s, l) => s + l.sgst, 0))
  const igst       = r2(lines.reduce((s, l) => s + l.igst, 0))
  const tax        = cgst + sgst + igst
  return { taxable, cgst, sgst, igst, tax, grandTotal: r2(taxable + tax) }
}

// ── Validation ───────────────────────────────────────────────────────────────

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/

export function isGstinValid(gstin: string): boolean {
  return GSTIN_RE.test(gstin.trim().toUpperCase())
}

/** Derive state code from GSTIN prefix (first 2 digits). */
export function stateCodeFromGstin(gstin: string): number {
  return parseInt(gstin.slice(0, 2), 10) || 0
}

// ── HSN Summary ──────────────────────────────────────────────────────────────

export type ApiInvoiceForGst = {
  id?:           number
  invoiceNumber?: string
  docNo?:        string
  invoiceDate?:  string
  date?:         string
  createdAt?:    string
  partyName?:    string
  partyId?:      number
  subtotal?:     number
  totalTax?:     number
  amount?:       number
  gstType?:      string
  taxMode?:      string
  items?:        Array<{
    hsn?:        string
    name?:       string
    qty?:        number
    unitPrice?:  number
    taxPct?:     number
    total?:      number
    taxAmount?:  number
  }>
}

/**
 * Group taxable invoice line items by HSN code + rate for HSN summary reporting.
 */
export function buildHsnSummary(
  invoices: ApiInvoiceForGst[],
  _gstType: 'cgst_sgst' | 'igst' = 'cgst_sgst',
): HsnSummary[] {
  const map = new Map<string, HsnSummary>()
  for (const inv of invoices) {
    if (inv.taxMode === 'exempt') continue
    const invGstType = (inv.gstType === 'igst' ? 'igst' : 'cgst_sgst') as 'cgst_sgst' | 'igst'
    for (const item of inv.items ?? []) {
      const key = `${item.hsn ?? 'NOHSN'}_${item.taxPct ?? 0}`
      const taxable = item.total ?? ((item.qty ?? 0) * (item.unitPrice ?? 0))
      const g = calcGst(taxable, item.taxPct ?? 0, invGstType)
      const existing = map.get(key)
      if (existing) {
        existing.taxable += g.taxable
        existing.cgst    += g.cgst
        existing.sgst    += g.sgst
        existing.igst    += g.igst
        existing.total   += g.tax
      } else {
        map.set(key, {
          hsn:     item.hsn ?? '',
          taxPct:  item.taxPct ?? 0,
          taxable: g.taxable,
          cgst:    g.cgst,
          sgst:    g.sgst,
          igst:    g.igst,
          total:   g.tax,
        })
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.hsn.localeCompare(b.hsn))
}

// ── GSTR-3B Computation ──────────────────────────────────────────────────────

/**
 * Compute GSTR-3B summary from sales (outward) and purchase (inward) invoices.
 * Returns values for each section of the 3B return.
 */
export function computeGstr3b(
  sales:     ApiInvoiceForGst[],
  purchases: ApiInvoiceForGst[],
): Gstr3bResult {
  let outwardTaxable = 0, outwardExempt = 0
  let cgstOut = 0, sgstOut = 0, igstOut = 0

  for (const inv of sales) {
    if (inv.taxMode === 'exempt') { outwardExempt += inv.subtotal ?? 0; continue }
    outwardTaxable += inv.subtotal ?? 0
    const tax = inv.totalTax ?? 0
    if (inv.gstType === 'igst') igstOut += tax
    else { cgstOut += tax / 2; sgstOut += tax / 2 }
  }

  let itcCgst = 0, itcSgst = 0, itcIgst = 0
  for (const inv of purchases) {
    if (inv.taxMode === 'exempt') continue
    const tax = inv.totalTax ?? 0
    if (inv.gstType === 'igst') itcIgst += tax
    else { itcCgst += tax / 2; itcSgst += tax / 2 }
  }

  const r2 = (n: number) => Math.round(n * 100) / 100
  return {
    outwardTaxable:    r2(outwardTaxable),
    outwardExempt:     r2(outwardExempt),
    totalTaxCollected: r2(cgstOut + sgstOut + igstOut),
    cgstCollected:     r2(cgstOut),
    sgstCollected:     r2(sgstOut),
    igstCollected:     r2(igstOut),
    itcCgst:           r2(itcCgst),
    itcSgst:           r2(itcSgst),
    itcIgst:           r2(itcIgst),
    totalItc:          r2(itcCgst + itcSgst + itcIgst),
    netCgst:           r2(Math.max(0, cgstOut - itcCgst)),
    netSgst:           r2(Math.max(0, sgstOut - itcSgst)),
    netIgst:           r2(Math.max(0, igstOut - itcIgst)),
    netPayable:        r2(Math.max(0, (cgstOut + sgstOut + igstOut) - (itcCgst + itcSgst + itcIgst))),
  }
}

// ── GSTR-1 JSON Builder ──────────────────────────────────────────────────────

/**
 * Build GSTR-1 JSON payload in GSTN portal format.
 * B2B invoices need supplier GSTIN — currently placed in b2cs (consumer)
 * since customer GSTIN is not yet stored separately.
 */
export function buildGstr1Json(
  invoices: ApiInvoiceForGst[],
  gstin:    string,
  period:   string,   // 'YYYY-MM'
): Record<string, unknown> {
  // period → MMYYYY for portal
  const [year, month] = period.split('-')
  const fp = `${month}${year}`

  const b2cs: unknown[] = []
  const hsnsac: unknown[] = []

  for (const inv of invoices) {
    if (inv.taxMode === 'exempt') continue
    const tax    = inv.totalTax ?? 0
    const isSGST = inv.gstType !== 'igst'
    b2cs.push({
      sply_ty: isSGST ? 'INTRA' : 'INTER',
      rt:      0,
      txval:   inv.subtotal ?? 0,
      iamt:    isSGST ? 0 : tax,
      csamt:   0,
      camt:    isSGST ? tax / 2 : 0,
      samt:    isSGST ? tax / 2 : 0,
    })
  }

  const hsnSummary = buildHsnSummary(invoices)
  for (const h of hsnSummary) {
    hsnsac.push({
      num:   1,
      uqc:   'NOS',
      hsn_sc: h.hsn || 'NOHSN',
      rt:    h.taxPct,
      txval: h.taxable,
      iamt:  h.igst,
      camt:  h.cgst,
      samt:  h.sgst,
      csamt: 0,
    })
  }

  return { gstin, fp, b2b: [], b2cs, hsn: { details: hsnsac }, version: '1.1' }
}

// ── E-way Bill Builder ───────────────────────────────────────────────────────

/** Validate e-way bill before export — returns list of error strings. */
export function validateEwayBill(bill: Partial<EwayBillPayload>): string[] {
  const errs: string[] = []
  if (!bill.docNo?.trim())      errs.push('Document number is required')
  if (!bill.docDate?.trim())    errs.push('Document date is required')
  if (!bill.fromGstin?.trim())  errs.push('From GSTIN is required')
  if (!bill.toGstin?.trim())    errs.push('To GSTIN is required')
  if (bill.fromGstin && !isGstinValid(bill.fromGstin)) errs.push('From GSTIN is invalid')
  if (bill.toGstin && bill.toGstin !== 'URP' && !isGstinValid(bill.toGstin)) errs.push('To GSTIN is invalid')
  if (!bill.transDistance || bill.transDistance < 1) errs.push('Transport distance must be ≥ 1 km')
  if (!bill.itemList?.length)   errs.push('At least one item is required')
  return errs
}
