/**
 * GST engine — the organisation's GST returns worked out from its own books (routes/gst.ts).
 *
 * Only booked documents count — the same statuses that post to the ledger (sales-rules.ts / purchase-flow.ts):
 * sales invoices Posted / Paid / Overdue, credit notes Issued / Settled, purchase invoices Posted / Paid / Overdue,
 * debit notes Issued / Settled. Drafts and cancelled documents are left out (and reported by the checks).
 *
 * A line's taxable value is its total less its tax (InvoiceTab / computeTotals: `total` includes the tax for
 * tax-exclusive prices and is the price itself for tax-inclusive ones — either way total − tax is the value).
 *
 *   loadBooks     documents of a period, with each party's GSTIN / state and each line's HSN (from the product)
 *   buildGstr1    GSTR-1 sections: B2B, B2CL, B2CS, CDNR, CDNUR, NIL, HSN (B2B / B2C), documents issued
 *   gstr1Json     GSTR-1 in the GST portal's offline-tool JSON format
 *   buildGstr3b   GSTR-3B tables 3.1, 3.2, 4, 5 and 6.1 (tax paid through ITC in the order the law sets)
 *   creditLedger  ITC available, used and carried forward, month by month
 *   runChecks     what needs fixing before filing
 *   dueDates      when GSTR-1 / GSTR-3B of a period are due (monthly or quarterly — QRMP)
 */

type Q = { query: (sql: string, args?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

// ── Reference data ───────────────────────────────────────────────────────────

/** GST state / UT codes (the first two digits of a GSTIN) */
export const STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '25': 'Daman & Diu', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman & Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
  '97': 'Other Territory', '96': 'Other Country',
}
const validState = (s: unknown): s is string => typeof s === 'string' && s in STATES

/** States whose quarterly (QRMP) GSTR-3B is due on the 22nd — the rest on the 24th */
const QRMP_22 = new Set(['22', '23', '24', '26', '27', '29', '30', '31', '32', '33', '34', '35', '36', '37'])

/** GST rates in use (anything else is flagged by the checks) */
const STANDARD_RATES = new Set([0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40])

/** B2C invoices to another state above this value (incl. tax) are reported invoice-wise (B2CL) */
export const b2clLimit = (date: string) => date >= '2024-08-01' ? 100000 : 250000

// ── GSTIN ────────────────────────────────────────────────────────────────────

const CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
export type GstinStatus = 'none' | 'valid' | 'format' | 'checksum' | 'state'
export const normGstin = (s: unknown) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '')

/** The 15th character of a GSTIN — a check digit over the first 14 (GSTN's mod-36 scheme) */
export function gstinCheckChar(first14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const p = CH.indexOf(first14[i]) * ((i % 2) + 1)
    sum += Math.floor(p / 36) + (p % 36)
  }
  return CH[(36 - (sum % 36)) % 36]
}
export function gstinStatus(raw: unknown): GstinStatus {
  const g = normGstin(raw)
  if (!g) return 'none'
  if (!GSTIN_RE.test(g)) return 'format'
  if (!validState(g.slice(0, 2))) return 'state'
  return gstinCheckChar(g.slice(0, 14)) === g[14] ? 'valid' : 'checksum'
}
const GSTIN_PROBLEM: Record<Exclude<GstinStatus, 'none' | 'valid'>, string> = {
  format: 'not a GSTIN (should be 15 characters like 33ABCDE1234F1Z7)',
  checksum: 'its last character (check digit) is wrong — probably a typing mistake',
  state: 'its first two digits are not a GST state code',
}

// ── Units (UQC) ──────────────────────────────────────────────────────────────

const UQC: [RegExp, string][] = [
  [/^(nos?\.?|numbers?|units?|ea|each|qty)$/i, 'NOS'], [/^(pcs?|pieces?)$/i, 'PCS'], [/^(kgs?|kilos?|kilograms?)$/i, 'KGS'],
  [/^(g|gms?|grams?)$/i, 'GMS'], [/^(ltrs?|litres?|liters?|l)$/i, 'LTR'], [/^(ml|millilit(re|er)s?)$/i, 'MLT'],
  [/^(mtrs?|metres?|meters?|m)$/i, 'MTR'], [/^(cms?|centimet(re|er)s?)$/i, 'CMS'], [/^(box(es)?)$/i, 'BOX'],
  [/^(sets?)$/i, 'SET'], [/^(pairs?|prs)$/i, 'PRS'], [/^(doz(ens?)?)$/i, 'DOZ'], [/^(bags?)$/i, 'BAG'],
  [/^(bottles?|btl)$/i, 'BTL'], [/^(cans?)$/i, 'CAN'], [/^(cartons?|ctn)$/i, 'CTN'], [/^(rolls?|rol)$/i, 'ROL'],
  [/^(packs?|pkts?|packets?|pac)$/i, 'PAC'], [/^(tonnes?|tons?)$/i, 'TON'], [/^(quintals?|qtl)$/i, 'QTL'],
  [/^(sq\.? ?ft|sqft)$/i, 'SQF'], [/^(sq\.? ?m|sqm)$/i, 'SQM'], [/^(bundles?|bdl)$/i, 'BDL'], [/^(tubes?)$/i, 'TUB'],
  [/^(drums?)$/i, 'DRM'], [/^(rolls?)$/i, 'ROL'],
]
/** The GST unit code (UQC) for a unit name; services have none ('NA') */
export function uqcOf(unit: unknown, service: boolean): string {
  if (service) return 'NA'
  const u = String(unit ?? '').trim()
  if (/^[A-Z]{3}$/.test(u)) return u
  return UQC.find(([re]) => re.test(u))?.[1] ?? 'OTH'
}

// ── Documents ────────────────────────────────────────────────────────────────

export type Line = {
  productId: number | null; name: string; hsn: string; uqc: string; service: boolean
  qty: number; rate: number; txval: number; tax: number; kind: 'taxable' | 'nil' | 'exempt'
}
export type Party = { id: number | null; name: string; gstin: string; gstinStatus: GstinStatus; state: string | null }
export type Doc = {
  type: 'invoice' | 'credit' | 'purchase' | 'debit'
  id: number; no: string; date: string; status: string; branch: string
  value: number; tax: number; taxMode: string; gstType: string
  party: Party; registered: boolean
  /** IGST (between states) or CGST + SGST */
  inter: boolean
  /** Place of supply: the buyer's state (sales); for purchases the supplier's state */
  pos: string | null
  lines: Line[]
  /** A note's invoice */
  orig?: { no: string; value: number }
  /** Purchases: the supplier's own bill number / date */
  supplierNo?: string; supplierDate?: string | null
}
export type Books = {
  sales: Doc[]; credits: Doc[]; purchases: Doc[]; debits: Doc[]
  /** Numbers issued in the period (not drafts), for "documents issued"; cancelled ones flagged */
  issued: { invoices: { no: string; cancelled: boolean }[]; credits: { no: string; cancelled: boolean }[] }
  drafts: { sales: string[]; purchases: string[] }
  companyState: string
}

const SINV_BOOKED = ['Posted', 'Paid', 'Overdue']
const CN_BOOKED = ['Issued', 'Settled']
const PINV_BOOKED = ['Posted', 'Paid', 'Overdue']
const DN_BOOKED = ['Issued', 'Settled']

type ProductRef = { hsn: string; unit: string; type: string; name: string }

function toLines(items: unknown, taxMode: string, products: Map<number, ProductRef>, value: number, tax: number): Line[] {
  const list = (Array.isArray(items) ? items : []) as Record<string, unknown>[]
  const out: Line[] = []
  for (const i of list) {
    const name = String(i.productName ?? i.product_name ?? '').trim()
    if (!name) continue
    const pid = Number(i.productId ?? i.product_id) || null
    const p = pid ? products.get(pid) : undefined
    const qty = Number(i.qty) || 0
    const rate = taxMode === 'exempt' ? 0 : (Number(i.taxPct ?? i.tax_pct) || 0)
    const rawTax = i.taxAmount ?? i.tax_amount
    const total = Number(i.total)
    let t = r2(Number(rawTax) || 0)
    let txval: number
    if (Number.isFinite(total) && i.total !== undefined && i.total !== null) txval = r2(total - t)
    else {
      // A line saved with price only (e.g. some credit notes): work the tax out from the price and rate
      const amount = Number(i.amount) || qty * (Number(i.unitPrice ?? i.unit_price) || 0)
      const net = amount - (Number(i.discountAmount ?? i.discount_amount) || (amount * (Number(i.discountPct ?? i.discount_pct) || 0) / 100))
      if (rawTax === undefined || rawTax === null) t = r2(taxMode === 'inclusive' ? net * rate / (100 + rate) : net * rate / 100)
      txval = r2(net - (taxMode === 'inclusive' ? t : 0))
    }
    const hsn = String(p?.hsn || i.hsn || '').replace(/\s+/g, '')
    const service = p?.type === 'Service' || /^99/.test(hsn)
    out.push({
      productId: pid, name, hsn, uqc: uqcOf(i.unit ?? p?.unit, service), service, qty, rate, txval,
      tax: rate > 0 ? t : 0, kind: rate > 0 ? 'taxable' : taxMode === 'exempt' ? 'exempt' : 'nil',
    })
  }
  // A document saved without lines: one line for its value, at the rate its tax implies
  if (!out.length && value) {
    const txval = r2(value - tax)
    const implied = txval ? tax / txval * 100 : 0
    const rate = tax > 0 ? [...STANDARD_RATES].reduce((a, b) => Math.abs(b - implied) < Math.abs(a - implied) ? b : a, 0) : 0
    out.push({ productId: null, name: 'Document value', hsn: '', uqc: 'OTH', service: false, qty: 0, rate, txval, tax: rate > 0 ? r2(tax) : 0, kind: rate > 0 ? 'taxable' : taxMode === 'exempt' ? 'exempt' : 'nil' })
  }
  return out
}

function toDoc(type: Doc['type'], r: Record<string, unknown>, products: Map<number, ProductRef>, companyState: string): Doc {
  const gstin = normGstin(r.gstin)
  const st = gstinStatus(gstin)
  const registered = st !== 'none' && st !== 'format'
  const partyState = registered ? gstin.slice(0, 2) : (validState(r.state_code) ? r.state_code : null)
  const gstType = String(r.gst_type ?? '')
  const inter = gstType === 'igst' ? true : gstType === 'cgst_sgst' ? false : !!(partyState && companyState && partyState !== companyState)
  const value = Number(r.value) || 0, tax = Number(r.tax) || 0
  const taxMode = String(r.tax_mode ?? 'exclusive')
  const walkIn = type === 'invoice' || type === 'credit' ? 'Walk-in customer' : 'Unknown supplier'
  return {
    type, id: Number(r.id), no: String(r.no ?? ''), date: String(r.date), status: String(r.status ?? ''), branch: String(r.branch ?? ''),
    value, tax, taxMode, gstType,
    party: { id: (r.party_id as number | null) ?? null, name: String(r.party_name || walkIn), gstin, gstinStatus: st, state: partyState },
    registered, inter,
    pos: partyState ?? (inter ? null : companyState || null),
    lines: toLines(r.items, taxMode, products, value, tax),
    ...(r.orig_no ? { orig: { no: String(r.orig_no), value: Number(r.orig_value) || 0 } } : {}),
    ...(type === 'purchase' ? { supplierNo: String(r.supplier_inv_no ?? ''), supplierDate: (r.supplier_inv_date as string | null) ?? null } : {}),
  }
}

/** The organisation's state: the first two digits of its GSTIN */
export const stateOfGstin = (gstin: string) => (gstinStatus(gstin) === 'none' || gstinStatus(gstin) === 'format') ? '' : normGstin(gstin).slice(0, 2)

/** Booked documents of [from, to] (dates YYYY-MM-DD) */
export async function loadBooks(db: Q, tenantId: number, from: string, to: string, companyGstin: string): Promise<Books> {
  const companyState = stateOfGstin(companyGstin)
  const range = [tenantId, from, to]
  const [inv, cn, pinv, dn, issuedInv, issuedCn, draftsS, draftsP] = await Promise.all([
    db.query(`SELECT s.id, s.sinv_no AS no, to_char(s.date, 'YYYY-MM-DD') AS date, s.status, COALESCE(s.branch_code, '') AS branch,
                     COALESCE(s.tax_mode, 'exclusive') AS tax_mode, COALESCE(s.gst_type, '') AS gst_type,
                     COALESCE(s.total_tax, 0)::float AS tax, COALESCE(s.grand_total, 0)::float AS value, COALESCE(s.items, '[]'::jsonb) AS items,
                     c.id AS party_id, c.name AS party_name, COALESCE(c.gst_no, '') AS gstin, c.state_code
                FROM sales_invoices s LEFT JOIN customers c ON c.id = s.customer_id
               WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.date BETWEEN $2 AND $3 AND s.status = ANY($4)
               ORDER BY s.date, s.id`, [...range, SINV_BOOKED]),
    db.query(`SELECT n.id, n.cn_no AS no, to_char(n.date, 'YYYY-MM-DD') AS date, n.status, COALESCE(n.branch_code, '') AS branch,
                     COALESCE(s.tax_mode, 'exclusive') AS tax_mode, COALESCE(NULLIF(n.gst_type, ''), s.gst_type, '') AS gst_type,
                     COALESCE(n.total_tax, 0)::float AS tax, COALESCE(n.amount, 0)::float AS value, COALESCE(n.items, '[]'::jsonb) AS items,
                     c.id AS party_id, c.name AS party_name, COALESCE(c.gst_no, '') AS gstin, c.state_code,
                     s.sinv_no AS orig_no, COALESCE(s.grand_total, 0)::float AS orig_value
                FROM credit_notes n LEFT JOIN customers c ON c.id = n.customer_id LEFT JOIN sales_invoices s ON s.id = n.sinv_id
               WHERE n.tenant_id = $1 AND n.deleted_at IS NULL AND n.date BETWEEN $2 AND $3 AND n.status = ANY($4)
               ORDER BY n.date, n.id`, [...range, CN_BOOKED]),
    db.query(`SELECT p.id, p.pinv_no AS no, to_char(p.date, 'YYYY-MM-DD') AS date, p.status, COALESCE(p.branch_code, '') AS branch,
                     COALESCE(p.tax_mode, 'exclusive') AS tax_mode, COALESCE(p.gst_type, '') AS gst_type,
                     COALESCE(p.total_tax, 0)::float AS tax, COALESCE(p.grand_total, 0)::float AS value, COALESCE(p.items, '[]'::jsonb) AS items,
                     COALESCE(p.supplier_inv_no, '') AS supplier_inv_no, to_char(p.supplier_inv_date, 'YYYY-MM-DD') AS supplier_inv_date,
                     v.id AS party_id, v.name AS party_name, COALESCE(v.gst_no, '') AS gstin, v.state_code
                FROM purchase_invoices p LEFT JOIN vendors v ON v.id = p.vendor_id
               WHERE p.tenant_id = $1 AND p.deleted_at IS NULL AND p.date BETWEEN $2 AND $3 AND p.status = ANY($4)
               ORDER BY p.date, p.id`, [...range, PINV_BOOKED]),
    db.query(`SELECT d.id, d.dn_no AS no, to_char(d.date, 'YYYY-MM-DD') AS date, d.status, COALESCE(d.branch_code, '') AS branch,
                     COALESCE(d.tax_mode, 'exclusive') AS tax_mode, COALESCE(NULLIF(d.gst_type, ''), p.gst_type, '') AS gst_type,
                     COALESCE(d.total_tax, 0)::float AS tax, COALESCE(d.grand_total, 0)::float AS value, COALESCE(d.items, '[]'::jsonb) AS items,
                     v.id AS party_id, v.name AS party_name, COALESCE(v.gst_no, '') AS gstin, v.state_code,
                     p.pinv_no AS orig_no, COALESCE(p.grand_total, 0)::float AS orig_value
                FROM debit_notes d LEFT JOIN vendors v ON v.id = d.vendor_id LEFT JOIN purchase_invoices p ON p.id = d.pinv_id
               WHERE d.tenant_id = $1 AND d.deleted_at IS NULL AND d.date BETWEEN $2 AND $3 AND d.status = ANY($4)
               ORDER BY d.date, d.id`, [...range, DN_BOOKED]),
    db.query(`SELECT sinv_no AS no, status FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND date BETWEEN $2 AND $3 AND status <> 'Draft'`, range),
    db.query(`SELECT cn_no AS no, status FROM credit_notes WHERE tenant_id = $1 AND deleted_at IS NULL AND date BETWEEN $2 AND $3 AND status <> 'Draft'`, range),
    db.query(`SELECT sinv_no AS no FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND date BETWEEN $2 AND $3 AND status = 'Draft' ORDER BY sinv_no`, range),
    db.query(`SELECT pinv_no AS no FROM purchase_invoices WHERE tenant_id = $1 AND deleted_at IS NULL AND date BETWEEN $2 AND $3 AND status = 'Draft' ORDER BY pinv_no`, range),
  ])
  // HSN / unit / type of every product on these documents (deleted products too — old documents keep them)
  const ids = new Set<number>()
  for (const r of [...inv.rows, ...cn.rows, ...pinv.rows, ...dn.rows])
    for (const i of (Array.isArray(r.items) ? r.items : []) as Record<string, unknown>[]) { const id = Number(i.productId ?? i.product_id); if (id) ids.add(id) }
  const products = new Map<number, ProductRef>()
  if (ids.size) {
    const { rows } = await db.query(`SELECT id, COALESCE(hsn, '') AS hsn, COALESCE(unit, '') AS unit, COALESCE(type, '') AS type, name FROM products WHERE tenant_id = $1 AND id = ANY($2)`, [tenantId, [...ids]])
    for (const p of rows) products.set(Number(p.id), { hsn: String(p.hsn), unit: String(p.unit), type: String(p.type), name: String(p.name) })
  }
  const mk = (type: Doc['type']) => (r: Record<string, unknown>) => toDoc(type, r, products, companyState)
  return {
    sales: inv.rows.map(mk('invoice')), credits: cn.rows.map(mk('credit')),
    purchases: pinv.rows.map(mk('purchase')), debits: dn.rows.map(mk('debit')),
    issued: {
      invoices: issuedInv.rows.map(r => ({ no: String(r.no), cancelled: r.status === 'Cancelled' })),
      credits: issuedCn.rows.map(r => ({ no: String(r.no), cancelled: r.status === 'Cancelled' })),
    },
    drafts: { sales: draftsS.rows.map(r => String(r.no)), purchases: draftsP.rows.map(r => String(r.no)) },
    companyState,
  }
}

// ── Tax heads ────────────────────────────────────────────────────────────────

export type Heads = { txval: number; iamt: number; camt: number; samt: number; csamt: number }
export type RateRow = Heads & { rt: number }
const zero = (): Heads => ({ txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 })
/** Tax of a group split into IGST, or CGST + SGST (half each; the odd paisa to SGST) */
function split(txval: number, tax: number, inter: boolean): Heads {
  if (inter) return { txval: r2(txval), iamt: r2(tax), camt: 0, samt: 0, csamt: 0 }
  const c = r2(tax / 2)
  return { txval: r2(txval), iamt: 0, camt: c, samt: r2(tax - c), csamt: 0 }
}
const addTo = (a: Heads, b: Heads, sign = 1) => {
  a.txval = r2(a.txval + sign * b.txval); a.iamt = r2(a.iamt + sign * b.iamt)
  a.camt = r2(a.camt + sign * b.camt); a.samt = r2(a.samt + sign * b.samt); a.csamt = r2(a.csamt + sign * b.csamt)
}
export const taxOf = (h: Heads) => r2(h.iamt + h.camt + h.samt + h.csamt)
/** A document's taxable lines by rate, split into heads */
function rateRows(d: Doc): RateRow[] {
  const by = new Map<number, { txval: number; tax: number }>()
  for (const l of d.lines) if (l.kind === 'taxable') { const g = by.get(l.rate) ?? { txval: 0, tax: 0 }; g.txval += l.txval; g.tax += l.tax; by.set(l.rate, g) }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([rt, g]) => ({ rt, ...split(g.txval, g.tax, d.inter) }))
}
const sumRows = (rows: Heads[]) => { const t = zero(); for (const r of rows) addTo(t, r); return t }

// ── GSTR-1 ───────────────────────────────────────────────────────────────────

export type DocRow = { id: number; no: string; date: string; value: number; pos: string | null; inter: boolean; party: string; gstin: string; rates: RateRow[]; total: Heads; orig?: string }
export type HsnRow = { hsn: string; desc: string; uqc: string; qty: number; rt: number } & Heads
export type Gstr1 = {
  b2b: { ctin: string; name: string; docs: DocRow[] }[]
  b2cl: { pos: string; docs: DocRow[] }[]
  b2cs: ({ sply: 'INTRA' | 'INTER'; pos: string | null; rt: number } & Heads)[]
  cdnr: { ctin: string; name: string; docs: (DocRow & { ntty: 'C' | 'D' })[] }[]
  cdnur: (DocRow & { ntty: 'C' | 'D'; typ: 'B2CL' })[]
  nil: { sply: 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C'; label: string; nil: number; expt: number; ngsup: number }[]
  hsn: { b2b: HsnRow[]; b2c: HsnRow[] }
  docs: { num: 1 | 5; label: string; series: { from: string; to: string; total: number; cancelled: number; net: number }[] }[]
  summary: { section: string; label: string; count: number; txval: number; tax: number }[]
}

const docRow = (d: Doc): DocRow => {
  const rates = rateRows(d)
  return { id: d.id, no: d.no, date: d.date, value: d.value, pos: d.pos, inter: d.inter, party: d.party.name, gstin: d.party.gstin, rates, total: sumRows(rates), ...(d.orig ? { orig: d.orig.no } : {}) }
}

/** Number series of a list of document numbers: by prefix (the part before the running number) */
function seriesOf(list: { no: string; cancelled: boolean }[]) {
  const by = new Map<string, { n: number; no: string; cancelled: boolean }[]>()
  for (const d of list) {
    const m = /^(.*?)(\d+)$/.exec(d.no)
    const prefix = m ? m[1] : d.no
    const arr = by.get(prefix) ?? []; arr.push({ n: m ? Number(m[2]) : 0, no: d.no, cancelled: d.cancelled }); by.set(prefix, arr)
  }
  return [...by.values()].map(arr => {
    arr.sort((a, b) => a.n - b.n || a.no.localeCompare(b.no))
    const cancelled = arr.filter(x => x.cancelled).length
    return { from: arr[0].no, to: arr[arr.length - 1].no, total: arr.length, cancelled, net: arr.length - cancelled }
  })
}

export function buildGstr1(b: Books): Gstr1 {
  const b2b = new Map<string, Gstr1['b2b'][number]>()
  const b2cl = new Map<string, Gstr1['b2cl'][number]>()
  const b2cs = new Map<string, Gstr1['b2cs'][number]>()
  const cdnr = new Map<string, Gstr1['cdnr'][number]>()
  const cdnur: Gstr1['cdnur'] = []
  const nil = new Map<string, Gstr1['nil'][number]>()
  const hsnB2b = new Map<string, HsnRow>(), hsnB2c = new Map<string, HsnRow>()
  const NIL_LABEL = { INTRB2B: 'Inter-state to registered', INTRAB2B: 'Intra-state to registered', INTRB2C: 'Inter-state to unregistered', INTRAB2C: 'Intra-state to unregistered' } as const

  const addB2cs = (d: Doc, sign: 1 | -1) => {
    for (const r of rateRows(d)) {
      const sply = d.inter ? 'INTER' : 'INTRA'
      const key = `${sply}|${d.pos ?? ''}|${r.rt}`
      const row = b2cs.get(key) ?? { sply, pos: d.pos, rt: r.rt, ...zero() }
      addTo(row, r, sign); b2cs.set(key, row)
    }
  }
  const addNil = (d: Doc, sign: 1 | -1) => {
    for (const l of d.lines) {
      if (l.kind === 'taxable') continue
      const sply = `${d.inter ? 'INTR' : 'INTRA'}${d.registered ? 'B2B' : 'B2C'}` as Gstr1['nil'][number]['sply']
      const row = nil.get(sply) ?? { sply, label: NIL_LABEL[sply], nil: 0, expt: 0, ngsup: 0 }
      if (l.kind === 'nil') row.nil = r2(row.nil + sign * l.txval); else row.expt = r2(row.expt + sign * l.txval)
      nil.set(sply, row)
    }
  }
  const addHsn = (d: Doc, sign: 1 | -1) => {
    const map = d.registered ? hsnB2b : hsnB2c
    for (const l of d.lines) {
      const key = `${l.hsn}|${l.uqc}|${l.rate}`
      const row = map.get(key) ?? { hsn: l.hsn, desc: l.name.slice(0, 30), uqc: l.uqc, qty: 0, rt: l.rate, ...zero() }
      row.qty = r2(row.qty + sign * (l.service ? 0 : l.qty))
      addTo(row, l.kind === 'taxable' ? split(l.txval, l.tax, d.inter) : { ...zero(), txval: l.txval }, sign)
      map.set(key, row)
    }
  }

  for (const d of b.sales) {
    addNil(d, 1); addHsn(d, 1)
    if (!rateRows(d).length) continue
    if (d.registered) {
      const g = b2b.get(d.party.gstin) ?? { ctin: d.party.gstin, name: d.party.name, docs: [] }
      g.docs.push(docRow(d)); b2b.set(d.party.gstin, g)
    } else if (d.inter && d.value > b2clLimit(d.date)) {
      const key = d.pos ?? ''
      const g = b2cl.get(key) ?? { pos: key, docs: [] }
      g.docs.push(docRow(d)); b2cl.set(key, g)
    } else addB2cs(d, 1)
  }
  for (const d of b.credits) {
    addNil(d, -1); addHsn(d, -1)
    if (!rateRows(d).length) continue
    if (d.registered) {
      const g = cdnr.get(d.party.gstin) ?? { ctin: d.party.gstin, name: d.party.name, docs: [] }
      g.docs.push({ ...docRow(d), ntty: 'C' }); cdnr.set(d.party.gstin, g)
    } else if (d.inter && (d.orig?.value ?? d.value) > b2clLimit(d.date)) cdnur.push({ ...docRow(d), ntty: 'C', typ: 'B2CL' })
    else addB2cs(d, -1)   // small B2C notes reduce B2CS
  }

  const hsnList = (m: Map<string, HsnRow>) => [...m.values()].filter(h => h.txval || h.qty).sort((a, c) => a.hsn.localeCompare(c.hsn) || a.rt - c.rt)
  const b2bList = [...b2b.values()].sort((a, c) => a.name.localeCompare(c.name))
  const cdnrList = [...cdnr.values()].sort((a, c) => a.name.localeCompare(c.name))
  const b2clList = [...b2cl.values()].sort((a, c) => a.pos.localeCompare(c.pos))
  const b2csList = [...b2cs.values()].filter(r => r.txval || taxOf(r)).sort((a, c) => (a.pos ?? '').localeCompare(c.pos ?? '') || a.rt - c.rt)
  const nilList = (['INTRB2B', 'INTRAB2B', 'INTRB2C', 'INTRAB2C'] as const).map(s => nil.get(s) ?? { sply: s, label: NIL_LABEL[s], nil: 0, expt: 0, ngsup: 0 })
  const sumDocs = (docs: DocRow[]) => { const t = sumRows(docs.map(d => d.total)); return { count: docs.length, txval: t.txval, tax: taxOf(t) } }
  const b2csT = sumRows(b2csList)
  return {
    b2b: b2bList, b2cl: b2clList, b2cs: b2csList, cdnr: cdnrList, cdnur, nil: nilList,
    hsn: { b2b: hsnList(hsnB2b), b2c: hsnList(hsnB2c) },
    docs: [
      { num: 1, label: 'Invoices for outward supply', series: seriesOf(b.issued.invoices) },
      { num: 5, label: 'Credit notes', series: seriesOf(b.issued.credits) },
    ].filter(x => x.series.length) as Gstr1['docs'],
    summary: [
      { section: 'b2b', label: 'B2B invoices (4A)', ...sumDocs(b2bList.flatMap(g => g.docs)) },
      { section: 'b2cl', label: 'B2C large (5)', ...sumDocs(b2clList.flatMap(g => g.docs)) },
      { section: 'b2cs', label: 'B2C small (7)', count: b2csList.length, txval: b2csT.txval, tax: taxOf(b2csT) },
      { section: 'cdnr', label: 'Credit / debit notes — registered (9B)', ...sumDocs(cdnrList.flatMap(g => g.docs)) },
      { section: 'cdnur', label: 'Credit / debit notes — unregistered (9B)', ...sumDocs(cdnur) },
      { section: 'nil', label: 'Nil rated / exempt (8)', count: nilList.filter(n => n.nil || n.expt).length, txval: r2(nilList.reduce((s, n) => s + n.nil + n.expt + n.ngsup, 0)), tax: 0 },
    ],
  }
}

/** dd-mm-yyyy, as the portal wants dates */
const portalDate = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`
const itms = (rates: RateRow[], inter: boolean) => rates.map((r, i) => ({
  num: i + 1,
  itm_det: inter ? { txval: r.txval, rt: r.rt, iamt: r.iamt, csamt: r.csamt } : { txval: r.txval, rt: r.rt, camt: r.camt, samt: r.samt, csamt: r.csamt },
}))

/** GSTR-1 in the GST portal's JSON format (upload it in the GST Offline Tool or "Prepare offline") */
export function gstr1Json(g: Gstr1, gstin: string, fp: string) {
  const hsnRows = (rows: HsnRow[]) => rows.map((h, i) => ({
    num: i + 1, hsn_sc: h.hsn, desc: h.desc, uqc: h.uqc, qty: h.qty, rt: h.rt,
    txval: h.txval, iamt: h.iamt, camt: h.camt, samt: h.samt, csamt: h.csamt,
  }))
  const out: Record<string, unknown> = { gstin, fp, version: 'GST3.2.4', hash: 'hash' }
  if (g.b2b.length) out.b2b = g.b2b.map(c => ({
    ctin: c.ctin,
    inv: c.docs.map(d => ({ inum: d.no, idt: portalDate(d.date), val: d.value, pos: d.pos, rchrg: 'N', inv_typ: 'R', itms: itms(d.rates, d.inter) })),
  }))
  if (g.b2cl.length) out.b2cl = g.b2cl.map(p => ({
    pos: p.pos,
    inv: p.docs.map(d => ({ inum: d.no, idt: portalDate(d.date), val: d.value, itms: itms(d.rates, true) })),
  }))
  if (g.b2cs.length) out.b2cs = g.b2cs.map(r => ({
    sply_ty: r.sply, pos: r.pos, typ: 'OE', rt: r.rt, txval: r.txval,
    ...(r.sply === 'INTER' ? { iamt: r.iamt } : { camt: r.camt, samt: r.samt }), csamt: r.csamt,
  }))
  if (g.cdnr.length) out.cdnr = g.cdnr.map(c => ({
    ctin: c.ctin,
    nt: c.docs.map(d => ({ ntty: d.ntty, nt_num: d.no, nt_dt: portalDate(d.date), val: d.value, pos: d.pos, rchrg: 'N', inv_typ: 'R', itms: itms(d.rates, d.inter) })),
  }))
  if (g.cdnur.length) out.cdnur = g.cdnur.map(d => ({ typ: d.typ, ntty: d.ntty, nt_num: d.no, nt_dt: portalDate(d.date), val: d.value, pos: d.pos, itms: itms(d.rates, true) }))
  if (g.nil.some(n => n.nil || n.expt || n.ngsup)) out.nil = { inv: g.nil.map(n => ({ sply_ty: n.sply, nil_amt: n.nil, expt_amt: n.expt, ngsup_amt: n.ngsup })) }
  if (g.hsn.b2b.length || g.hsn.b2c.length) out.hsn = { hsn_b2b: hsnRows(g.hsn.b2b), hsn_b2c: hsnRows(g.hsn.b2c) }
  if (g.docs.length) out.doc_issue = {
    doc_det: g.docs.map(d => ({ doc_num: d.num, docs: d.series.map((s, i) => ({ num: i + 1, from: s.from, to: s.to, totnum: s.total, cancel: s.cancelled, net_issue: s.net })) })),
  }
  return out
}

// ── GSTR-3B and the credit ledger ───────────────────────────────────────────

export type Tri = { i: number; c: number; s: number }
const tri = (h: Heads): Tri => ({ i: h.iamt, c: h.camt, s: h.samt })
const triZero = (): Tri => ({ i: 0, c: 0, s: 0 })

/**
 * Tax paid through ITC, in the order the law sets (Sec. 49 / 49A / Rule 88A): IGST credit first — against
 * IGST, then CGST and SGST (where their own credit falls short first); CGST credit against CGST, then IGST;
 * SGST credit against SGST, then IGST. CGST credit never pays SGST, nor SGST credit CGST.
 */
export function setOff(liability: Tri, credit: Tri) {
  const due = { ...liability }, cr = { ...credit }
  const used = { i: triZero(), c: triZero(), s: triZero() }   // used[credit head][tax head]
  const take = (from: keyof Tri, to: keyof Tri, limit = Infinity) => {
    const x = r2(Math.max(0, Math.min(cr[from], due[to], limit)))
    if (x > 0) { cr[from] = r2(cr[from] - x); due[to] = r2(due[to] - x); used[from][to] = r2(used[from][to] + x) }
  }
  take('i', 'i')
  take('i', 'c', Math.max(0, due.c - cr.c)); take('i', 's', Math.max(0, due.s - cr.s))
  take('i', 'c'); take('i', 's')
  take('c', 'c'); take('c', 'i')
  take('s', 's'); take('s', 'i')
  return { used, cash: due, closing: cr }
}

export type Gstr3b = {
  osup_det: Heads; osup_zero: Heads; osup_nil_exmp: Heads; isup_rev: Heads; osup_nongst: Heads
  inter_sup: { pos: string | null; txval: number; iamt: number }[]
  itc_avl: Heads; itc_rev: Heads; itc_net: Heads; itc_inelg: Heads
  inward_exempt: { inter: number; intra: number }
  payment: { liability: Tri; opening: Tri; itc: Tri; available: Tri; used: ReturnType<typeof setOff>['used']; cash: Tri; closing: Tri }
  notes: string[]
}

/** Outward tax (sales less credit notes) and ITC (purchases less debit notes) of a set of documents */
function outwardInward(b: Pick<Books, 'sales' | 'credits' | 'purchases' | 'debits'>) {
  const osup = zero(), nilEx = zero(), itc = zero()
  const unreg = new Map<string, { pos: string | null; txval: number; iamt: number }>()
  const inwardEx = { inter: 0, intra: 0 }
  const out = (d: Doc, sign: 1 | -1) => {
    for (const r of rateRows(d)) {
      addTo(osup, r, sign)
      if (d.inter && !d.registered) {
        const k = d.pos ?? ''
        const u = unreg.get(k) ?? { pos: d.pos, txval: 0, iamt: 0 }
        u.txval = r2(u.txval + sign * r.txval); u.iamt = r2(u.iamt + sign * r.iamt); unreg.set(k, u)
      }
    }
    for (const l of d.lines) if (l.kind !== 'taxable') nilEx.txval = r2(nilEx.txval + sign * l.txval)
  }
  const inw = (d: Doc, sign: 1 | -1) => {
    for (const r of rateRows(d)) addTo(itc, r, sign)
    for (const l of d.lines) if (l.kind !== 'taxable') { if (d.inter) inwardEx.inter = r2(inwardEx.inter + sign * l.txval); else inwardEx.intra = r2(inwardEx.intra + sign * l.txval) }
  }
  b.sales.forEach(d => out(d, 1)); b.credits.forEach(d => out(d, -1))
  b.purchases.forEach(d => inw(d, 1)); b.debits.forEach(d => inw(d, -1))
  return { osup, nilEx, itc, unreg: [...unreg.values()].filter(u => u.txval || u.iamt), inwardEx }
}

/** Tax due per head — never below zero (more credit notes than sales in a period carry into the next) */
const liabilityOf = (h: Heads): Tri => ({ i: Math.max(0, h.iamt), c: Math.max(0, h.camt), s: Math.max(0, h.samt) })
const itcOf = (h: Heads): Tri => ({ i: Math.max(0, h.iamt), c: Math.max(0, h.camt), s: Math.max(0, h.samt) })

export function buildGstr3b(b: Books, opening: Tri): Gstr3b {
  const { osup, nilEx, itc, unreg, inwardEx } = outwardInward(b)
  const liability = liabilityOf(osup), itcT = itcOf(itc)
  const available = { i: r2(opening.i + itcT.i), c: r2(opening.c + itcT.c), s: r2(opening.s + itcT.s) }
  const so = setOff(liability, available)
  const notes: string[] = []
  if (osup.iamt < 0 || osup.camt < 0 || osup.samt < 0) notes.push('Credit notes exceed sales in this period — the excess is not deducted here; adjust it in the next period.')
  return {
    osup_det: osup, osup_zero: zero(), osup_nil_exmp: nilEx, isup_rev: zero(), osup_nongst: zero(),
    inter_sup: unreg,
    itc_avl: itc, itc_rev: zero(), itc_net: itc, itc_inelg: zero(),
    inward_exempt: inwardEx,
    payment: { liability, opening, itc: itcT, available, used: so.used, cash: so.cash, closing: so.closing },
    notes,
  }
}

/** Month keys (YYYY-MM) from one date to another */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7))
  const ey = Number(to.slice(0, 4)), em = Number(to.slice(5, 7))
  while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++ } }
  return out
}
const byMonth = (docs: Doc[], month: string) => docs.filter(d => d.date.slice(0, 7) === month)

/** ITC month by month: opening, credit added, tax paid through it, cash still to pay, closing (from the books) */
export function creditLedger(b: Books, months: string[]) {
  let opening = triZero()
  return months.map(month => {
    const part = { sales: byMonth(b.sales, month), credits: byMonth(b.credits, month), purchases: byMonth(b.purchases, month), debits: byMonth(b.debits, month) }
    const { osup, itc } = outwardInward(part)
    const liability = liabilityOf(osup), credit = itcOf(itc)
    const available = { i: r2(opening.i + credit.i), c: r2(opening.c + credit.c), s: r2(opening.s + credit.s) }
    const so = setOff(liability, available)
    const row = { month, opening, itc: credit, output: tri(osup), liability, used: so.used, cash: so.cash, closing: so.closing }
    opening = so.closing
    return row
  })
}

// ── Checks before filing ─────────────────────────────────────────────────────

export type Issue = { id: string; level: 'error' | 'warning' | 'info'; title: string; detail: string; count: number; docs: string[]; fix: string }

/** hsnDigits: 6 when the turnover was above ₹5 crore (else 4); hsnMandatory: a missing HSN is an error */
export function runChecks(b: Books, companyGstin: string, opts: { hsnDigits?: 4 | 6; hsnMandatory?: boolean } = {}): Issue[] {
  const digits = opts.hsnDigits ?? 4
  const out: Issue[] = []
  const add = (id: string, level: Issue['level'], title: string, detail: string, docs: string[], fix: string) => {
    const uniq = [...new Set(docs)]
    if (uniq.length) out.push({ id, level, title, detail, count: uniq.length, docs: uniq.slice(0, 12), fix })
  }
  const cs = gstinStatus(companyGstin)
  if (cs !== 'valid') out.push({
    id: 'company-gstin', level: 'error', title: cs === 'none' ? 'Your GSTIN is not set' : 'Your GSTIN looks wrong',
    detail: cs === 'none' ? 'Returns need your GSTIN (it also gives your state, which decides IGST or CGST + SGST).' : `Your GSTIN ${normGstin(companyGstin)} — ${GSTIN_PROBLEM[cs as 'format']}.`,
    count: 1, docs: [], fix: 'Business Control → Company Profile',
  })
  const sales = [...b.sales, ...b.credits]
  add('customer-gstin', 'error', 'Customer GSTINs that are not valid',
    'These invoices would be rejected in B2B (the portal checks every GSTIN). Correct the customer\'s GSTIN, or clear it if they are not registered.',
    sales.filter(d => d.party.gstinStatus !== 'none' && d.party.gstinStatus !== 'valid').map(d => `${d.no} · ${d.party.name} (${d.party.gstin})`), 'Customers')
  if (b.companyState) {
    add('tax-type-inter', 'error', 'CGST + SGST charged on a sale to another state',
      'The customer\'s GSTIN is from another state, so the invoice needs IGST. Cancel and re-issue it with IGST (or issue a credit note and a new invoice).',
      sales.filter(d => d.registered && d.gstType === 'cgst_sgst' && d.party.state && d.party.state !== b.companyState).map(d => `${d.no} · ${d.party.name}`), 'Sales → Invoices')
    add('tax-type-intra', 'error', 'IGST charged on a sale within your state',
      'The customer is in your state, so the invoice needs CGST + SGST, not IGST.',
      sales.filter(d => d.registered && d.gstType === 'igst' && d.party.state === b.companyState).map(d => `${d.no} · ${d.party.name}`), 'Sales → Invoices')
  }
  add('pos-unknown', 'warning', 'Inter-state sales without the buyer\'s state',
    'For unregistered buyers in another state the return needs the place of supply. Add the state to these customers.',
    sales.filter(d => d.inter && !d.registered && !d.pos).map(d => `${d.no} · ${d.party.name}`), 'Customers → State')
  const lines = (docs: Doc[], test: (l: Line) => boolean) => docs.filter(d => d.lines.some(test)).map(d => d.no)
  add('hsn-missing', opts.hsnMandatory ? 'error' : 'warning', 'Lines without an HSN / SAC code',
    'The HSN summary (GSTR-1 table 12) needs a code for every line. Add the HSN code to these products.',
    lines([...b.sales, ...b.credits], l => !l.hsn), 'Products → HSN / SAC (or GST → HSN codes)')
  add('hsn-short', 'warning', `HSN codes shorter than ${digits} digits`,
    digits === 6 ? 'With a turnover above ₹5 crore, GSTR-1 needs 6-digit HSN codes.' : 'GSTR-1 needs at least 4 digits (6 digits if your turnover was above ₹5 crore).',
    lines([...b.sales, ...b.credits], l => !!l.hsn && l.hsn.replace(/\D/g, '').length < digits), 'GST → HSN codes')
  add('rate-odd', 'warning', 'Lines at a rate that is not a GST rate',
    'GST rates are 0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28 or 40 %. The portal rejects other rates.',
    lines([...b.sales, ...b.credits, ...b.purchases], l => l.kind === 'taxable' && !STANDARD_RATES.has(l.rate)), 'The document\'s lines')
  add('gst-type-blank', 'info', 'Invoices saved without IGST / CGST + SGST',
    'Worked out from the customer\'s state. Re-save them to record it on the invoice.',
    sales.filter(d => !d.gstType && d.lines.some(l => l.kind === 'taxable')).map(d => d.no), 'Sales → Invoices')
  add('vendor-gstin-missing', 'warning', 'Purchases with GST from suppliers without a GSTIN',
    'ITC can be claimed only on bills from registered suppliers, and GSTR-2B lists them by GSTIN. Add the supplier\'s GSTIN.',
    b.purchases.filter(d => d.tax > 0 && d.party.gstinStatus === 'none').map(d => `${d.no} · ${d.party.name}`), 'Vendors')
  add('vendor-gstin', 'error', 'Supplier GSTINs that are not valid',
    'Correct the supplier\'s GSTIN — ITC is matched by it.',
    b.purchases.filter(d => d.party.gstinStatus !== 'none' && d.party.gstinStatus !== 'valid').map(d => `${d.no} · ${d.party.name} (${d.party.gstin})`), 'Vendors')
  add('supplier-no', 'info', 'Purchases without the supplier\'s bill number',
    'GSTR-2B lists the supplier\'s own bill number. Add it to match purchases exactly (otherwise they are matched by GSTIN, date and value).',
    b.purchases.filter(d => d.tax > 0 && !d.supplierNo).map(d => d.no), 'Purchases → Invoices')
  add('drafts', 'info', 'Draft invoices are not included',
    'Drafts are not in the books. Post them if they belong to this period.',
    [...b.drafts.sales.map(n => `${n} (sale)`), ...b.drafts.purchases.map(n => `${n} (purchase)`)], 'Sales / Purchases → Invoices')
  const order = { error: 0, warning: 1, info: 2 }
  return out.sort((a, c) => order[a.level] - order[c.level])
}

// ── Filing calendar ──────────────────────────────────────────────────────────

/** When GSTR-1 / GSTR-3B of a return period (the month it ends in) are due; CMP-08 (composition) for a quarter */
export function dueDates(period: string, frequency: 'monthly' | 'quarterly', state: string) {
  const y = Number(period.slice(0, 4)), m = Number(period.slice(5, 7))
  const next = (day: number) => { const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1; return `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}` }
  return frequency === 'quarterly'
    ? { gstr1: next(13), gstr3b: next(QRMP_22.has(state) ? 22 : 24), cmp08: next(18) }
    : { gstr1: next(11), gstr3b: next(20), cmp08: next(18) }
}
/** The return period a month belongs to: itself (monthly) or its quarter's last month (Apr–Jun → June …) */
export const returnPeriodOf = (month: string, frequency: 'monthly' | 'quarterly') =>
  frequency === 'quarterly' ? `${month.slice(0, 4)}-${String(Math.ceil(Number(month.slice(5, 7)) / 3) * 3).padStart(2, '0')}` : month
/** First month of a return period */
export const periodStart = (period: string, frequency: 'monthly' | 'quarterly') =>
  frequency === 'quarterly' ? `${period.slice(0, 4)}-${String(Number(period.slice(5, 7)) - 2).padStart(2, '0')}` : period
/** Return periods (the months they end in) within a range */
export function periodsIn(from: string, to: string, frequency: 'monthly' | 'quarterly') {
  const months = monthsBetween(from, to)
  return frequency === 'quarterly' ? months.filter(m => ['03', '06', '09', '12'].includes(m.slice(5, 7))) : months
}
