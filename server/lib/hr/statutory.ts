/**
 * Indian payroll statutory rules — PF, ESI, Professional Tax and TDS on salary.
 *
 * Every rate lives here (and the organisation can change the PF / ESI / PT settings in Payroll →
 * Settings). The income-tax slabs are the FY 2025-26 rates (Finance Act 2025): check them after
 * each Union Budget and update TAX below.
 */

export type PtSlab = { upTo: number | null; amount: number }   // monthly gross up to `upTo` (null = above all)
export type PayrollSettings = {
  pfEnabled: boolean
  pfWageCeiling: number        // ₹15,000 statutory wage ceiling
  pfOnFullBasic: boolean       // contribute on full Basic instead of the ceiling
  pfAdminCharges: boolean      // employer EPF admin (0.5%) + EDLI (0.5%) on capped wages
  esiEnabled: boolean
  esiCeiling: number           // ₹21,000 gross — employees above it are not covered
  ptEnabled: boolean
  ptState: string              // key of PT_STATES, or 'custom'
  ptSlabs: PtSlab[]            // used when ptState = 'custom' (or edited copy of a state's slabs)
  ptFebruaryExtra: number      // e.g. Maharashtra: ₹300 in February instead of ₹200
  tdsEnabled: boolean
  unmarkedPresent?: boolean
}

export const PAYROLL_DEFAULTS: PayrollSettings = {
  pfEnabled: true, pfWageCeiling: 15000, pfOnFullBasic: false, pfAdminCharges: true,
  esiEnabled: true, esiCeiling: 21000,
  ptEnabled: true, ptState: 'TN', ptSlabs: [], ptFebruaryExtra: 0,
  tdsEnabled: true,
}

/**
 * Monthly Professional Tax by state (amount on that month's gross). Half-yearly states
 * (Tamil Nadu, Kerala) are shown as the monthly equivalent of the half-yearly slab.
 * States change these — verify with the current state notification and edit in Settings.
 */
export const PT_STATES: Record<string, { name: string; slabs: PtSlab[]; februaryExtra?: number }> = {
  TN: { name: 'Tamil Nadu', slabs: [{ upTo: 3500, amount: 0 }, { upTo: 5000, amount: 30 }, { upTo: 7500, amount: 71 }, { upTo: 10000, amount: 155 }, { upTo: 12500, amount: 171 }, { upTo: null, amount: 208 }] },
  KA: { name: 'Karnataka', slabs: [{ upTo: 24999, amount: 0 }, { upTo: null, amount: 200 }] },
  MH: { name: 'Maharashtra', slabs: [{ upTo: 7500, amount: 0 }, { upTo: 10000, amount: 175 }, { upTo: null, amount: 200 }], februaryExtra: 100 },
  WB: { name: 'West Bengal', slabs: [{ upTo: 10000, amount: 0 }, { upTo: 15000, amount: 110 }, { upTo: 25000, amount: 130 }, { upTo: 40000, amount: 150 }, { upTo: null, amount: 200 }] },
  TS: { name: 'Telangana', slabs: [{ upTo: 15000, amount: 0 }, { upTo: 20000, amount: 150 }, { upTo: null, amount: 200 }] },
  AP: { name: 'Andhra Pradesh', slabs: [{ upTo: 15000, amount: 0 }, { upTo: 20000, amount: 150 }, { upTo: null, amount: 200 }] },
  GJ: { name: 'Gujarat', slabs: [{ upTo: 11999, amount: 0 }, { upTo: null, amount: 200 }] },
  KL: { name: 'Kerala', slabs: [{ upTo: 1999, amount: 0 }, { upTo: 2999, amount: 20 }, { upTo: 4999, amount: 30 }, { upTo: 7499, amount: 50 }, { upTo: 9999, amount: 75 }, { upTo: 12499, amount: 100 }, { upTo: 16666, amount: 125 }, { upTo: 20833, amount: 166 }, { upTo: null, amount: 208 }] },
  MP: { name: 'Madhya Pradesh', slabs: [{ upTo: 18750, amount: 0 }, { upTo: 25000, amount: 125 }, { upTo: 33333, amount: 167 }, { upTo: null, amount: 208 }] },
  NONE: { name: 'No Professional Tax (e.g. Delhi, UP, Haryana)', slabs: [{ upTo: null, amount: 0 }] },
}

const r2 = (n: number) => Math.round(n * 100) / 100
const rupee = (n: number) => Math.round(n)
const ceilRupee = (n: number) => Math.ceil(n - 1e-9)

export function normaliseSettings(raw: unknown): PayrollSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<PayrollSettings>
  const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d)
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
  const slabs = Array.isArray(o.ptSlabs) ? o.ptSlabs.map(s => ({ upTo: s?.upTo === null || s?.upTo === undefined || String(s.upTo) === '' ? null : num(s.upTo, 0), amount: num(s?.amount, 0) })).slice(0, 20) : []
  const ptState = typeof o.ptState === 'string' && (o.ptState in PT_STATES || o.ptState === 'custom') ? o.ptState : PAYROLL_DEFAULTS.ptState
  return {
    pfEnabled: bool(o.pfEnabled, true), pfWageCeiling: num(o.pfWageCeiling, 15000), pfOnFullBasic: bool(o.pfOnFullBasic, false), pfAdminCharges: bool(o.pfAdminCharges, true),
    esiEnabled: bool(o.esiEnabled, true), esiCeiling: num(o.esiCeiling, 21000),
    ptEnabled: bool(o.ptEnabled, true), ptState, ptSlabs: slabs, ptFebruaryExtra: num(o.ptFebruaryExtra, 0),
    tdsEnabled: bool(o.tdsEnabled, true),
  }
}

// ── PF ──────────────────────────────────────────────────────────────────────────
/** Employee 12%; employer 12% split into EPS 8.33% (on wages up to ₹15,000) and EPF (the rest) */
export function pf(s: PayrollSettings, basicEarned: number) {
  if (!s.pfEnabled || basicEarned <= 0) return { wages: 0, epsWages: 0, employee: 0, eps: 0, epf: 0, admin: 0 }
  const wages = rupee(s.pfOnFullBasic ? basicEarned : Math.min(basicEarned, s.pfWageCeiling))
  const epsWages = rupee(Math.min(basicEarned, 15000))
  const employee = rupee(wages * 0.12)
  const eps = rupee(epsWages * 0.0833)
  const epf = employee - eps                     // employer share = employee share; EPF gets what EPS doesn't
  const admin = s.pfAdminCharges ? rupee(Math.min(wages, s.pfWageCeiling) * 0.01) : 0
  return { wages, epsWages, employee, eps, epf, admin }
}

// ── ESI ─────────────────────────────────────────────────────────────────────────
/** Covered when the fixed monthly gross is within the ceiling: employee 0.75%, employer 3.25% (rounded up) */
export function esi(s: PayrollSettings, fixedGross: number, earnedGross: number) {
  if (!s.esiEnabled || fixedGross > s.esiCeiling || earnedGross <= 0) return { covered: false, employee: 0, employer: 0 }
  return { covered: true, employee: ceilRupee(earnedGross * 0.0075), employer: ceilRupee(earnedGross * 0.0325) }
}

// ── Professional Tax ────────────────────────────────────────────────────────────
export function ptSlabsFor(s: PayrollSettings): { slabs: PtSlab[]; februaryExtra: number } {
  if (s.ptState === 'custom' || s.ptSlabs.length) return { slabs: s.ptSlabs.length ? s.ptSlabs : [{ upTo: null, amount: 0 }], februaryExtra: s.ptFebruaryExtra }
  const st = PT_STATES[s.ptState] ?? PT_STATES.NONE
  return { slabs: st.slabs, februaryExtra: st.februaryExtra ?? 0 }
}
export function professionalTax(s: PayrollSettings, earnedGross: number, month: number /* 1-12 */) {
  if (!s.ptEnabled || earnedGross <= 0) return 0
  const { slabs, februaryExtra } = ptSlabsFor(s)
  const sorted = [...slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity))
  const slab = sorted.find(x => x.upTo === null || earnedGross <= x.upTo) ?? sorted[sorted.length - 1]
  const amt = slab?.amount ?? 0
  return amt > 0 && month === 2 ? amt + februaryExtra : amt
}

// ── Income tax (TDS on salary, section 192) ─────────────────────────────────────
type Slab = { upTo: number; rate: number }
export const TAX = {
  label: 'FY 2025-26 (Finance Act 2025)',
  new: {
    standardDeduction: 75000,
    slabs: [{ upTo: 400000, rate: 0 }, { upTo: 800000, rate: 0.05 }, { upTo: 1200000, rate: 0.10 }, { upTo: 1600000, rate: 0.15 }, { upTo: 2000000, rate: 0.20 }, { upTo: 2400000, rate: 0.25 }, { upTo: Infinity, rate: 0.30 }] as Slab[],
    rebateLimit: 1200000,           // section 87A: no tax up to ₹12 lakh taxable (with marginal relief above)
    maxSurcharge: 0.25,
  },
  old: {
    standardDeduction: 50000,
    slabs: [{ upTo: 250000, rate: 0 }, { upTo: 500000, rate: 0.05 }, { upTo: 1000000, rate: 0.20 }, { upTo: Infinity, rate: 0.30 }] as Slab[],
    rebateLimit: 500000,
    maxSurcharge: 0.37,
  },
  cess: 0.04,
}

function slabTax(income: number, slabs: Slab[]) {
  let tax = 0, prev = 0
  for (const s of slabs) {
    if (income <= prev) break
    tax += (Math.min(income, s.upTo) - prev) * s.rate
    prev = s.upTo
  }
  return tax
}

/** Yearly income tax (incl. surcharge and 4% cess) on taxable income for a regime */
export function annualTax(taxable: number, regime: 'new' | 'old') {
  const R = TAX[regime]
  const income = Math.max(0, taxable)
  let tax = slabTax(income, R.slabs)
  if (income <= R.rebateLimit) tax = 0
  else if (regime === 'new') tax = Math.min(tax, income - R.rebateLimit)   // marginal relief just above the rebate limit
  let surcharge = 0
  if (income > 5_000_000) surcharge = income > 50_000_000 ? R.maxSurcharge : income > 20_000_000 ? Math.min(0.25, R.maxSurcharge) : income > 10_000_000 ? 0.15 : 0.10
  tax = tax * (1 + surcharge)
  return Math.round(tax * (1 + TAX.cess))
}

/**
 * TDS for this month: project the year's taxable salary (paid so far + this month × months left),
 * work out the year's tax, and spread what is still due over the remaining months.
 */
export function monthlyTds(o: {
  regime: 'new' | 'old'
  grossThisMonth: number                // regular monthly salary (projected for the months left)
  oneOff?: number                       // bonus etc. this month — counted once, not projected
  monthsLeftInclThis: number            // e.g. December → 4 (Dec, Jan, Feb, Mar)
  grossPaidEarlierThisFY: number
  tdsDeductedEarlierThisFY: number
  ptThisYear: number                    // deductible under the old regime only
  declaredDeductions: number            // 80C, 80D, HRA exemption … (old regime)
}) {
  const projectedGross = o.grossPaidEarlierThisFY + o.grossThisMonth * o.monthsLeftInclThis + (o.oneOff ?? 0)
  const R = TAX[o.regime]
  const taxable = projectedGross - R.standardDeduction - (o.regime === 'old' ? o.ptThisYear + o.declaredDeductions : 0)
  const yearTax = annualTax(taxable, o.regime)
  const due = Math.max(0, yearTax - o.tdsDeductedEarlierThisFY)
  return { projectedGross: r2(projectedGross), taxable: Math.max(0, r2(taxable)), yearTax, thisMonth: rupee(due / Math.max(1, o.monthsLeftInclThis)) }
}

/** Financial year (April–March) a YYYY-MM month falls in, and the months left in it including this one */
export function fyOf(month: string) {
  const [y, m] = month.split('-').map(Number)
  const startYear = m >= 4 ? y : y - 1
  return { startYear, label: `${startYear}-${String(startYear + 1).slice(-2)}`, monthsLeftInclThis: m >= 4 ? 12 - (m - 4) : 4 - m, firstMonth: `${startYear}-04` }
}
