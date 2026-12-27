/** GST engine: GSTIN check digit, ITC set-off order, GSTR-1 sections, GSTR-3B, credit ledger, due dates */
import { describe, it, expect } from 'vitest'
import {
  gstinStatus, gstinCheckChar, setOff, buildGstr1, gstr1Json, buildGstr3b, creditLedger, dueDates, periodsIn, uqcOf, returnPeriodOf, periodStart,
  type Books, type Doc, type Line,
} from './gst.js'

const gstin = (state: string, pan = 'AAPFU0939F') => { const g14 = `${state}${pan}1Z`; return g14 + gstinCheckChar(g14) }
const TN = gstin('33'), KA = gstin('29', 'AAACR5055K')
const line = (txval: number, rate: number, extra: Partial<Line> = {}): Line => ({
  productId: 1, name: 'Tyre 155/70', hsn: '40111010', uqc: 'NOS', service: false, qty: 2, rate,
  txval, tax: Math.round(txval * rate) / 100, kind: rate > 0 ? 'taxable' : 'nil', ...extra,
})
let seq = 0
const doc = (type: Doc['type'], o: { gstin?: string; state?: string | null; inter: boolean; lines: Line[]; date?: string; no?: string; orig?: Doc['orig']; value?: number }): Doc => {
  const g = o.gstin ?? ''
  const registered = !!g
  const tax = o.lines.reduce((s, l) => s + l.tax, 0), tx = o.lines.reduce((s, l) => s + l.txval, 0)
  const state = registered ? g.slice(0, 2) : (o.state ?? null)
  return {
    type, id: ++seq, no: o.no ?? `INV-${seq}`, date: o.date ?? '2026-11-10', status: 'Posted', branch: '',
    value: o.value ?? Math.round((tx + tax) * 100) / 100, tax, taxMode: 'exclusive', gstType: o.inter ? 'igst' : 'cgst_sgst',
    party: { id: seq, name: `Party ${seq}`, gstin: g, gstinStatus: registered ? 'valid' : 'none', state },
    registered, inter: o.inter, pos: state ?? (o.inter ? null : '33'), lines: o.lines, ...(o.orig ? { orig: o.orig } : {}),
  }
}
const books = (p: Partial<Books>): Books => ({
  sales: [], credits: [], purchases: [], debits: [], issued: { invoices: [], credits: [] }, drafts: { sales: [], purchases: [] }, companyState: '33', ...p,
})

describe('GSTIN', () => {
  it('checks the check digit, the format and the state code', () => {
    expect(gstinStatus('27AAPFU0939F1ZV')).toBe('valid')          // the GST portal's own sample GSTIN
    expect(gstinStatus(' 27aapfu0939f1zv ')).toBe('valid')
    expect(gstinStatus('27AAPFU0939F1ZW')).toBe('checksum')
    expect(gstinStatus('27AAPFU0939F')).toBe('format')
    expect(gstinStatus('99AAPFU0939F1ZV')).toBe('state')
    expect(gstinStatus('')).toBe('none')
    expect(gstinStatus(TN)).toBe('valid')
  })
})

describe('ITC set-off (IGST first; CGST and SGST never pay each other)', () => {
  it('uses each credit in the legal order and leaves the rest in cash', () => {
    const r = setOff({ i: 100, c: 50, s: 50 }, { i: 30, c: 60, s: 20 })
    expect(r.used.i).toEqual({ i: 30, c: 0, s: 0 })
    expect(r.used.c).toEqual({ i: 10, c: 50, s: 0 })
    expect(r.used.s).toEqual({ i: 0, c: 0, s: 20 })
    expect(r.cash).toEqual({ i: 60, c: 0, s: 30 })
    expect(r.closing).toEqual({ i: 0, c: 0, s: 0 })
  })
  it('spends IGST credit fully before CGST / SGST credit, covering their shortfall first', () => {
    const r = setOff({ i: 0, c: 100, s: 100 }, { i: 150, c: 20, s: 80 })
    expect(r.used.i.c + r.used.i.s).toBe(150)
    expect(r.cash).toEqual({ i: 0, c: 0, s: 0 })
    expect(r.closing).toEqual({ i: 0, c: 20, s: 30 })
  })
  it('never uses CGST credit for SGST', () => {
    const r = setOff({ i: 0, c: 0, s: 100 }, { i: 0, c: 100, s: 0 })
    expect(r.cash).toEqual({ i: 0, c: 0, s: 100 })
    expect(r.closing.c).toBe(100)
  })
})

describe('GSTR-1 sections', () => {
  const b = books({
    sales: [
      doc('invoice', { gstin: TN, inter: false, lines: [line(1000, 18), line(200, 0, { hsn: '0401', name: 'Milk', uqc: 'LTR' })], no: 'INV-1' }),
      doc('invoice', { gstin: KA, inter: true, lines: [line(5000, 28)], no: 'INV-2' }),
      doc('invoice', { state: '29', inter: true, lines: [line(150000, 18)], no: 'INV-3' }),           // B2CL (> ₹1 lakh)
      doc('invoice', { state: '29', inter: true, lines: [line(40000, 18)], no: 'INV-4' }),            // B2CS inter
      doc('invoice', { inter: false, lines: [line(2000, 18), line(1000, 5)], no: 'INV-5' }),          // B2CS intra
      doc('invoice', { state: '29', inter: true, lines: [line(150000, 18)], no: 'INV-6', date: '2024-07-15' }), // ≤ ₹2.5 lakh before Aug 2024 → B2CS
    ],
    credits: [
      doc('credit', { gstin: KA, inter: true, lines: [line(1000, 28)], no: 'CN-1' }),
      doc('credit', { inter: false, lines: [line(500, 18)], no: 'CN-2' }),                            // reduces B2CS intra 18%
    ],
    issued: { invoices: ['INV-1', 'INV-2', 'INV-3', 'INV-4', 'INV-5', 'INV-6', 'INV-7'].map((no, i) => ({ no, cancelled: i === 6 })), credits: [{ no: 'CN-1', cancelled: false }, { no: 'CN-2', cancelled: false }] },
  })
  const g = buildGstr1(b)

  it('puts registered buyers in B2B with IGST or CGST + SGST by state', () => {
    expect(g.b2b.map(x => x.ctin).sort()).toEqual([KA, TN].sort())
    const tn = g.b2b.find(x => x.ctin === TN)!.docs[0]
    expect(tn.rates).toEqual([{ rt: 18, txval: 1000, iamt: 0, camt: 90, samt: 90, csamt: 0 }])   // the nil line is not in B2B
    const ka = g.b2b.find(x => x.ctin === KA)!.docs[0]
    expect(ka.rates[0]).toMatchObject({ rt: 28, txval: 5000, iamt: 1400, camt: 0 })
  })
  it('puts large inter-state B2C invoices in B2CL, the rest in B2CS (₹1 lakh from Aug 2024, ₹2.5 lakh before)', () => {
    expect(g.b2cl).toHaveLength(1)
    expect(g.b2cl[0].pos).toBe('29')
    expect(g.b2cl[0].docs.map(d => d.no)).toEqual(['INV-3'])
    const inter = g.b2cs.find(r => r.sply === 'INTER' && r.rt === 18)!
    expect(inter.txval).toBe(190000)                 // INV-4 + INV-6 (old limit)
    expect(inter.iamt).toBe(34200)
  })
  it('nets small B2C credit notes into B2CS and lists registered ones in CDNR', () => {
    const intra18 = g.b2cs.find(r => r.sply === 'INTRA' && r.rt === 18)!
    expect(intra18.txval).toBe(1500)                 // 2000 − 500
    expect(intra18.camt).toBe(135)
    expect(g.cdnr).toHaveLength(1)
    expect(g.cdnr[0].docs[0]).toMatchObject({ ntty: 'C', no: 'CN-1' })
    expect(g.cdnur).toHaveLength(0)
  })
  it('reports nil-rated lines in table 8 and every line in the HSN summary (B2B / B2C)', () => {
    expect(g.nil.find(n => n.sply === 'INTRAB2B')!.nil).toBe(200)
    expect(g.hsn.b2b.find(h => h.hsn === '0401')).toMatchObject({ uqc: 'LTR', rt: 0, txval: 200 })
    const tyreB2c = g.hsn.b2c.find(h => h.hsn === '40111010' && h.rt === 18)!
    expect(tyreB2c.txval).toBe(150000 + 40000 + 2000 + 150000 - 500)
  })
  it('counts documents issued by series, with cancelled ones', () => {
    expect(g.docs[0].series[0]).toEqual({ from: 'INV-1', to: 'INV-7', total: 7, cancelled: 1, net: 6 })
  })
  it('writes the portal JSON (dates dd-mm-yyyy, IGST for inter-state, CGST + SGST within the state)', () => {
    type Itm = { itm_det: Record<string, number> }
    type Inv = { inum: string; idt: string; pos: string; rchrg: string; inv_typ: string; itms: Itm[] }
    const j = gstr1Json(g, TN, '112026') as {
      fp: string; b2b: { ctin: string; inv: Inv[] }[]; b2cs: { typ: string }[]
      hsn: { hsn_b2b: unknown[] }; doc_issue: { doc_det: { doc_num: number }[] }
    }
    expect(j.fp).toBe('112026')
    const tnInv = j.b2b.find(x => x.ctin === TN)!.inv[0]
    expect(tnInv).toMatchObject({ inum: 'INV-1', idt: '10-11-2026', pos: '33', rchrg: 'N', inv_typ: 'R' })
    expect(tnInv.itms[0].itm_det).toEqual({ txval: 1000, rt: 18, camt: 90, samt: 90, csamt: 0 })
    const kaInv = j.b2b.find(x => x.ctin === KA)!.inv[0]
    expect(kaInv.itms[0].itm_det).toEqual({ txval: 5000, rt: 28, iamt: 1400, csamt: 0 })
    expect(j.b2cs.every(r => r.typ === 'OE')).toBe(true)
    expect(j.hsn.hsn_b2b.length).toBeGreaterThan(0)
    expect(j.doc_issue.doc_det[0]).toMatchObject({ doc_num: 1 })
  })
})

describe('GSTR-3B and the credit ledger', () => {
  it('pays CGST / SGST with IGST credit first and reports inter-state B2C sales by state (3.2)', () => {
    const b = books({
      sales: [doc('invoice', { inter: false, lines: [line(1000, 18)] }), doc('invoice', { state: '29', inter: true, lines: [line(1000, 12)] })],
      purchases: [doc('purchase', { gstin: KA, inter: true, lines: [line(500, 18)] })],
    })
    const r = buildGstr3b(b, { i: 0, c: 0, s: 0 })
    expect(r.osup_det).toMatchObject({ txval: 2000, iamt: 120, camt: 90, samt: 90 })
    expect(r.inter_sup).toEqual([{ pos: '29', txval: 1000, iamt: 120 }])
    expect(r.itc_avl.iamt).toBe(90)
    expect(r.payment.used.i.i).toBe(90)              // IGST credit first against IGST
    expect(r.payment.cash).toEqual({ i: 30, c: 90, s: 90 })
  })
  it('carries unused credit to the next month', () => {
    const b = books({
      purchases: [doc('purchase', { gstin: TN, inter: false, lines: [line(1000, 18)], date: '2026-10-05' })],
      sales: [doc('invoice', { inter: false, lines: [line(600, 18)], date: '2026-11-05' })],
    })
    const [oct, nov] = creditLedger(b, ['2026-10', '2026-11'])
    expect(oct.closing).toEqual({ i: 0, c: 90, s: 90 })
    expect(nov.opening).toEqual({ i: 0, c: 90, s: 90 })
    expect(nov.cash).toEqual({ i: 0, c: 0, s: 0 })
    expect(nov.closing).toEqual({ i: 0, c: 36, s: 36 })
  })
})

describe('Filing calendar and units', () => {
  it('works out monthly and quarterly (QRMP) due dates', () => {
    expect(dueDates('2026-11', 'monthly', '33')).toMatchObject({ gstr1: '2026-12-11', gstr3b: '2026-12-20' })
    expect(dueDates('2026-12', 'quarterly', '33')).toEqual({ gstr1: '2027-01-13', gstr3b: '2027-01-22', cmp08: '2027-01-18' })
    expect(dueDates('2026-12', 'quarterly', '07')).toMatchObject({ gstr1: '2027-01-13', gstr3b: '2027-01-24' })
    expect(periodsIn('2026-04-01', '2027-03-31', 'quarterly')).toEqual(['2026-06', '2026-09', '2026-12', '2027-03'])
    // A month's return period: itself, or its quarter's last month (Indian quarters Apr–Jun … Jan–Mar)
    expect(['2026-04', '2026-06', '2026-07', '2026-12', '2027-01', '2027-03'].map(m => returnPeriodOf(m, 'quarterly')))
      .toEqual(['2026-06', '2026-06', '2026-09', '2026-12', '2027-03', '2027-03'])
    expect(returnPeriodOf('2026-11', 'monthly')).toBe('2026-11')
    expect(periodStart('2027-03', 'quarterly')).toBe('2027-01')
  })
  it('maps units to GST unit codes', () => {
    expect(uqcOf('Nos', false)).toBe('NOS')
    expect(uqcOf('kg', false)).toBe('KGS')
    expect(uqcOf('Ltr', false)).toBe('LTR')
    expect(uqcOf('Job', true)).toBe('NA')
    expect(uqcOf('Barrel', false)).toBe('OTH')
  })
})
