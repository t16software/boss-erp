/**
 * GST returns from the books (lib/gst.ts). Mounted at /api/gst. Permissions (permissionCatalog.ts):
 * GST returns page — view; JSON downloads need "export", uploading GSTR-2B "import", marking a return filed "edit";
 * e-way bills (/ewb) their own page; settings (/settings) the GST setup page.
 *
 *   GET  /overview?from&to        tax by month, credit carried forward, filing calendar, issues to fix
 *   GET  /gstr1?from&to           GSTR-1 sections            GET /gstr1/json   portal JSON
 *   GET  /gstr3b?from&to          GSTR-3B tables            GET /gstr3b/json  GSTN JSON
 *   GET  /inward?from&to          purchase register (GSTR-2) with debit notes
 *   GET  /itc?fy=2026             ITC ledger of a financial year, month by month
 *   GET  /checks?from&to          what needs fixing before filing
 *   GET  /reconciliation?period   purchases matched with the GSTR-2B uploaded for the period
 *   POST /2b                      upload GSTR-2B (portal JSON) for a period        DELETE /2b?period
 *   PUT  /filings                 mark GSTR-1 / GSTR-3B (CMP-08) of a period filed  DELETE /filings/:id
 *   PUT  /settings                GST settings
 *   GET  /ewb/invoices?q          posted invoices to fill an e-way bill from
 *   GET  /ewb/invoice/:id         e-way bill details filled in from a sales invoice
 *
 * A quarterly (QRMP) filer's return period is the quarter's last month; a range is reported under the return
 * period of its last month, flagged when it is not exactly that period.
 */
import { Router, type Request } from 'express'
import pool, { masterPool } from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { RuleError, todayStr } from '../lib/sales-rules.js'
import {
  loadBooks, buildGstr1, gstr1Json, buildGstr3b, creditLedger, runChecks, dueDates, returnPeriodOf, periodStart, monthsBetween,
  gstinStatus, normGstin, stateOfGstin, STATES, r2, type Books, type Doc, type Tri,
} from '../lib/gst.js'

const router = Router()
router.use(authenticate)
/** Uploading GSTR-2B, marking returns filed and GST settings: finance roles (custom roles as their permissions allow) */
const finance = requireRole('Super Admin', 'Admin', 'Finance Manager')

// ── Helpers ──────────────────────────────────────────────────────────────────

const DATE = /^\d{4}-\d{2}-\d{2}$/
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/
/** The business's date (server local time, IST — Dockerfile.backend), not UTC: just after midnight UTC is still yesterday */
const today = todayStr
const lastDay = (month: string) => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` }
/** The period asked for: from / to (YYYY-MM-DD) — this month by default */
function range(req: Request) {
  const q = req.query as Record<string, unknown>
  const month = today().slice(0, 7)
  const from = typeof q.from === 'string' && DATE.test(q.from) ? q.from : `${month}-01`
  const to = typeof q.to === 'string' && DATE.test(q.to) ? q.to : lastDay(month)
  if (from > to) throw new RuleError('The period ends before it starts.')
  if (monthsBetween(from, to).length > 24) throw new RuleError('Choose a period of up to 24 months.')
  return { from, to }
}
/** 1 April of the financial year a date falls in */
const fyStart = (date: string) => { const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)); return `${m >= 4 ? y : y - 1}-04-01` }
/** The portal's return period: MMYYYY */
const fpOf = (period: string) => `${period.slice(5, 7)}${period.slice(0, 4)}`

type Freq = 'monthly' | 'quarterly'
type Settings = {
  businessType: 'regular' | 'composition' | 'sez' | 'unregistered'; filingFrequency: Freq; compositionRate: number
  reverseCharge: boolean; eInvoicing: boolean; hsnMandatory: boolean; turnoverAbove5Cr: boolean
  /** Date of GST registration: nothing before it is reported (null = registered for all the books) */
  registeredFrom: string | null
}
const DEFAULT_SETTINGS: Settings = { businessType: 'regular', filingFrequency: 'monthly', compositionRate: 1, reverseCharge: false, eInvoicing: false, hsnMandatory: false, turnoverAbove5Cr: false, registeredFrom: null }

async function company(req: Request) {
  const t = req.user!.tenantId
  const [{ rows: [org] }, { rows: [cfg] }] = await Promise.all([
    masterPool.query(`SELECT name, COALESCE(gst_no, '') AS gst_no, COALESCE(address, '') AS address, COALESCE(phone, '') AS phone, COALESCE(email, '') AS email FROM tenants WHERE id = $1`, [t]),
    pool.query(`SELECT gst_settings, gst_enabled FROM system_config WHERE tenant_id = $1`, [t]),
  ])
  const gstin = normGstin(org?.gst_no)
  const state = stateOfGstin(gstin)
  const settings: Settings = { ...DEFAULT_SETTINGS, ...((cfg?.gst_settings as Partial<Settings> | null) ?? {}) }
  return {
    name: String(org?.name ?? ''), gstin, gstinStatus: gstinStatus(gstin), state, stateName: STATES[state] ?? '',
    address: String(org?.address ?? ''), phone: String(org?.phone ?? ''), email: String(org?.email ?? ''), settings,
    gstEnabled: cfg?.gst_enabled !== false,
  }
}
type Company = Awaited<ReturnType<typeof company>>

/** Why there is nothing to report: GST off, no GSTIN, not registered, or the dates are before registration */
type Inactive = { reason: 'off' | 'no-gstin' | 'unregistered' | 'before'; registeredFrom: string | null }
/** GST applies only while registered: the range limited to the registration date — or why there is nothing */
function scope(co: Company, from: string, to: string): { from: string; to: string; inactive?: undefined } | { inactive: Inactive } {
  const registeredFrom = co.settings.registeredFrom
  const no = (reason: Inactive['reason']) => ({ inactive: { reason, registeredFrom } })
  if (!co.gstEnabled) return no('off')
  if (co.settings.businessType === 'unregistered') return no('unregistered')
  if (co.gstinStatus === 'none') return no('no-gstin')
  if (registeredFrom && to < registeredFrom) return no('before')
  return { from: registeredFrom && from < registeredFrom ? registeredFrom : from, to }
}
const INACTIVE_TEXT: Record<Inactive['reason'], string> = {
  off: 'GST is turned off (GST → Settings).', 'no-gstin': 'Set your GSTIN first (Business Control → Company Profile).',
  unregistered: 'The business is set as not registered for GST (GST → Settings).', before: 'These dates are before your GST registration — there is nothing to file.',
}
/** The range in scope, or throws (for downloads) */
const scoped = (co: Company, from: string, to: string) => { const sc = scope(co, from, to); if (sc.inactive) throw new RuleError(INACTIVE_TEXT[sc.inactive.reason]); return sc }
/** First day the books count for GST from (a financial year start, or the registration date if later) */
const countFrom = (co: Company, date: string) => co.settings.registeredFrom && co.settings.registeredFrom > date ? co.settings.registeredFrom : date
const checkOpts = (s: Settings) => ({ hsnDigits: (s.turnoverAbove5Cr ? 6 : 4) as 4 | 6, hsnMandatory: s.hsnMandatory })
/** Composition dealers pay CMP-08 every quarter; everyone else files GSTR-1 and GSTR-3B (monthly or quarterly) */
const freqOf = (s: Settings): Freq => s.businessType === 'composition' ? 'quarterly' : s.filingFrequency

const books = (req: Request, from: string, to: string, gstin: string) => loadBooks(pool, req.user!.tenantId, from, to, gstin)
const within = (b: Books, from: string, to: string): Books => {
  const f = (d: Doc[]) => d.filter(x => x.date >= from && x.date <= to)
  return { ...b, sales: f(b.sales), credits: f(b.credits), purchases: f(b.purchases), debits: f(b.debits) }
}
/** Credit carried into `from` (the books from 1 April up to the day before) */
async function openingCredit(req: Request, from: string, co: Company): Promise<Tri> {
  const gstin = co.gstin
  const start = countFrom(co, fyStart(from))
  if (start >= from) return { i: 0, c: 0, s: 0 }
  const prev = new Date(`${from}T00:00:00Z`); prev.setUTCDate(prev.getUTCDate() - 1)
  const end = prev.toISOString().slice(0, 10)
  const b = await books(req, start, end, gstin)
  const rows = creditLedger(b, monthsBetween(start, end))
  return rows.length ? rows[rows.length - 1].closing : { i: 0, c: 0, s: 0 }
}

// ── Filing calendar ──────────────────────────────────────────────────────────

type ReturnKind = 'GSTR1' | 'GSTR3B' | 'CMP08'
const RETURN_LABEL: Record<ReturnKind, string> = { GSTR1: 'GSTR-1', GSTR3B: 'GSTR-3B', CMP08: 'CMP-08' }
type Filing = { id: number; arn: string; filedOn: string; filedBy: string; notes: string }
type ReturnStatus = { type: ReturnKind; label: string; due: string; status: 'filed' | 'open' | 'due' | 'overdue'; filing: Filing | null }

async function filingsFor(req: Request, periods: string[]) {
  if (!periods.length) return []
  const { rows } = await pool.query(
    `SELECT id, return_type, period, arn, to_char(filed_on, 'YYYY-MM-DD') AS filed_on, filed_by, notes FROM gst_filings
      WHERE tenant_id = $1 AND period = ANY($2)`, [req.user!.tenantId, periods])
  return rows
}
/** Due date and status of each return of the given return periods */
async function calendarOf(req: Request, periods: string[], co: Company) {
  const freq = freqOf(co.settings)
  const kinds: ReturnKind[] = co.settings.businessType === 'composition' ? ['CMP08'] : ['GSTR1', 'GSTR3B']
  const filed = await filingsFor(req, periods)
  const now = today()
  return periods.map(period => {
    const due = dueDates(period, freq, co.state)
    const returns: ReturnStatus[] = kinds.map(type => {
      const dueOn = type === 'GSTR1' ? due.gstr1 : type === 'GSTR3B' ? due.gstr3b : due.cmp08
      const f = filed.find(x => x.period === period && x.return_type === type)
      return {
        type, label: RETURN_LABEL[type], due: dueOn,
        status: f ? 'filed' : now <= lastDay(period) ? 'open' : now > dueOn ? 'overdue' : 'due',
        filing: f ? { id: f.id, arn: f.arn, filedOn: f.filed_on, filedBy: f.filed_by, notes: f.notes } : null,
      }
    })
    return { period, frequency: freq, from: `${periodStart(period, freq)}-01`, to: lastDay(period), returns }
  })
}
/** The return period a range belongs to (by its last month) — and whether the range is exactly that period */
async function returnOf(req: Request, from: string, to: string, co: Company, kind: ReturnKind) {
  const freq = freqOf(co.settings)
  const period = returnPeriodOf(to.slice(0, 7), freq)
  const [cal] = await calendarOf(req, [period], co)
  const r = cal.returns.find(x => x.type === kind) ?? null
  const start = countFrom(co, cal.from)   // registered during the period: it starts on the registration date
  return { period, frequency: freq, fp: fpOf(period), from: start, to: cal.to, exact: from === start && to === cal.to, filing: r }
}
const download = (res: import('express').Response, name: string, data: unknown) => {
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
  res.json(data)
}
/** Value of outward supplies (taxable + nil / exempt), sales less credit notes */
const turnoverOf = (b: Books) => r2([...b.sales.map(d => [d, 1] as const), ...b.credits.map(d => [d, -1] as const)]
  .reduce((s, [d, sign]) => s + sign * d.lines.reduce((t, l) => t + l.txval, 0), 0))

// ── Overview ─────────────────────────────────────────────────────────────────

router.get('/overview', async (req, res) => {
  const r0 = range(req)
  const co = await company(req)
  const sc = scope(co, r0.from, r0.to)
  if (sc.inactive) { res.json({ inactive: sc.inactive, company: companyOut(co), settings: co.settings }); return }
  const { from, to } = sc
  const fy = countFrom(co, fyStart(from))
  const start = fy < from ? fy : from
  const all = await books(req, start, to, co.gstin)
  const months = monthsBetween(from, to)
  const ledger = creditLedger(all, monthsBetween(start, to)).filter(r => months.includes(r.month))
  const inRange = within(all, from, to)
  const issues = runChecks(inRange, co.gstin, checkOpts(co.settings))
  const sum = (k: 'output' | 'itc' | 'cash') => ledger.reduce((t, r) => ({ i: r2(t.i + r[k].i), c: r2(t.c + r[k].c), s: r2(t.s + r[k].s) }), { i: 0, c: 0, s: 0 })
  const freq = freqOf(co.settings)
  // Return periods touching the range (a quarter shows when any of its months is in it)
  const periods = [...new Set(months.map(m => returnPeriodOf(m, freq)))]
  const turnover = turnoverOf(inRange)
  res.json({
    company: companyOut(co),
    settings: co.settings,
    months: ledger.map(r => ({ month: r.month, output: r.output, itc: r.itc, cash: r.cash, closing: r.closing })),
    totals: { output: sum('output'), itc: sum('itc'), cash: sum('cash'), closing: ledger.length ? ledger[ledger.length - 1].closing : { i: 0, c: 0, s: 0 } },
    turnover,
    composition: co.settings.businessType === 'composition' ? { rate: co.settings.compositionRate, tax: r2(Math.max(0, turnover) * co.settings.compositionRate / 100) } : null,
    counts: { sales: inRange.sales.length, credits: inRange.credits.length, purchases: inRange.purchases.length, debits: inRange.debits.length },
    calendar: await calendarOf(req, periods, co),
    issues: { error: issues.filter(i => i.level === 'error').length, warning: issues.filter(i => i.level === 'warning').length, info: issues.filter(i => i.level === 'info').length, list: issues },
  })
})

router.get('/checks', async (req, res) => {
  const r0 = range(req)
  const co = await company(req)
  const sc = scope(co, r0.from, r0.to)
  if (sc.inactive) { res.json([]); return }
  const { from, to } = sc
  res.json(runChecks(await books(req, from, to, co.gstin), co.gstin, checkOpts(co.settings)))
})

// ── GSTR-1 ───────────────────────────────────────────────────────────────────

function companyOut(co: Company) { return { name: co.name, gstin: co.gstin, gstinStatus: co.gstinStatus, state: co.state, stateName: co.stateName } }

router.get('/gstr1', async (req, res) => {
  const r0 = range(req)
  const co = await company(req)
  const sc = scope(co, r0.from, r0.to)
  if (sc.inactive) { res.json({ inactive: sc.inactive }); return }
  const { from, to } = sc
  const [b, ret] = await Promise.all([books(req, from, to, co.gstin), returnOf(req, from, to, co, 'GSTR1')])
  res.json({ ...buildGstr1(b), company: companyOut(co), ret })
})
router.get('/gstr1/json', async (req, res) => {
  const r0 = range(req)
  const co = await company(req)
  const { from, to } = scoped(co, r0.from, r0.to)
  const period = returnPeriodOf(to.slice(0, 7), freqOf(co.settings))
  const g = buildGstr1(await books(req, from, to, co.gstin))
  download(res, `GSTR1_${co.gstin}_${fpOf(period)}.json`, gstr1Json(g, co.gstin, fpOf(period)))
})

// ── GSTR-3B ──────────────────────────────────────────────────────────────────

router.get('/gstr3b', async (req, res) => {
  const r0 = range(req)
  const co = await company(req)
  const sc = scope(co, r0.from, r0.to)
  if (sc.inactive) { res.json({ inactive: sc.inactive }); return }
  const { from, to } = sc
  const [b, opening, ret] = await Promise.all([books(req, from, to, co.gstin), openingCredit(req, from, co), returnOf(req, from, to, co, 'GSTR3B')])
  res.json({ ...buildGstr3b(b, opening), company: companyOut(co), ret })
})
router.get('/gstr3b/json', async (req, res) => {
  const r0 = range(req)
  const co = await company(req)
  const { from, to } = scoped(co, r0.from, r0.to)
  const period = returnPeriodOf(to.slice(0, 7), freqOf(co.settings))
  const [b, opening] = await Promise.all([books(req, from, to, co.gstin), openingCredit(req, from, co)])
  const r = buildGstr3b(b, opening)
  const h = (x: { txval?: number; iamt: number; camt: number; samt: number; csamt: number }, withTx = true) =>
    ({ ...(withTx ? { txval: x.txval ?? 0 } : {}), iamt: x.iamt, camt: x.camt, samt: x.samt, csamt: x.csamt })
  const zeroH = { iamt: 0, camt: 0, samt: 0, csamt: 0 }
  download(res, `GSTR3B_${co.gstin}_${fpOf(period)}.json`, {
    gstin: co.gstin, ret_period: fpOf(period),
    sup_details: { osup_det: h(r.osup_det), osup_zero: h(r.osup_zero), osup_nil_exmp: h(r.osup_nil_exmp), isup_rev: h(r.isup_rev), osup_nongst: h(r.osup_nongst) },
    inter_sup: { unreg_details: r.inter_sup.map(u => ({ pos: u.pos, txval: u.txval, iamt: u.iamt })), comp_details: [], uin_details: [] },
    itc_elg: {
      itc_avl: [{ ty: 'IMPG', ...zeroH }, { ty: 'IMPS', ...zeroH }, { ty: 'ISRC', ...zeroH }, { ty: 'ISD', ...zeroH }, { ty: 'OTH', ...h(r.itc_avl, false) }],
      itc_rev: [{ ty: 'RUL', ...zeroH }, { ty: 'OTH', ...zeroH }],
      itc_net: h(r.itc_net, false),
      itc_inelg: [{ ty: 'RUL', ...zeroH }, { ty: 'OTH', ...zeroH }],
    },
    inward_sup: { isup_details: [{ ty: 'GST', inter: r.inward_exempt.inter, intra: r.inward_exempt.intra }, { ty: 'NONGST', inter: 0, intra: 0 }] },
  })
})

// ── Purchases (GSTR-2) and the ITC ledger ───────────────────────────────────

const inwardRow = (d: Doc, sign: 1 | -1) => {
  const t = d.lines.filter(l => l.kind === 'taxable').reduce((a, l) => ({ txval: a.txval + l.txval, tax: a.tax + l.tax }), { txval: 0, tax: 0 })
  const tax = r2(sign * t.tax), c = d.inter ? 0 : r2(tax / 2)
  return {
    type: d.type, id: d.id, no: d.no, date: d.date, status: d.status, supplierNo: d.supplierNo ?? '', supplierDate: d.supplierDate ?? null,
    party: d.party.name, gstin: d.party.gstin, gstinStatus: d.party.gstinStatus, state: d.party.state, inter: d.inter,
    value: r2(sign * d.value), txval: r2(sign * t.txval), iamt: d.inter ? tax : 0, camt: c, samt: d.inter ? 0 : r2(tax - c),
    exempt: r2(sign * d.lines.filter(l => l.kind !== 'taxable').reduce((s, l) => s + l.txval, 0)), orig: d.orig?.no ?? '',
  }
}
router.get('/inward', async (req, res) => {
  const r0 = range(req)
  const co = await company(req)
  const sc = scope(co, r0.from, r0.to)
  if (sc.inactive) { res.json({ inactive: sc.inactive }); return }
  const { from, to } = sc
  const b = await books(req, from, to, co.gstin)
  const rows = [...b.purchases.map(d => inwardRow(d, 1)), ...b.debits.map(d => inwardRow(d, -1))].sort((a, c) => a.date.localeCompare(c.date) || a.no.localeCompare(c.no))
  const tot = rows.reduce((t, r) => ({ txval: r2(t.txval + r.txval), iamt: r2(t.iamt + r.iamt), camt: r2(t.camt + r.camt), samt: r2(t.samt + r.samt), value: r2(t.value + r.value) }), { txval: 0, iamt: 0, camt: 0, samt: 0, value: 0 })
  res.json({ rows, totals: tot, drafts: b.drafts.purchases })
})

router.get('/itc', async (req, res) => {
  const q = req.query as Record<string, unknown>
  const now = today()
  const fy = typeof q.fy === 'string' && /^\d{4}$/.test(q.fy) ? Number(q.fy) : Number(fyStart(now).slice(0, 4))
  const end = `${fy + 1}-03-31` < now ? `${fy + 1}-03-31` : lastDay(now.slice(0, 7))
  const co = await company(req)
  const sc = scope(co, `${fy}-04-01`, end)
  if (sc.inactive) { res.json({ fy, months: [], inactive: sc.inactive }); return }
  const start = sc.from
  if (start > end) { res.json({ fy, months: [] }); return }
  const b = await books(req, start, end, co.gstin)
  res.json({ fy, months: creditLedger(b, monthsBetween(start, end)) })
})

// ── GSTR-2B reconciliation ──────────────────────────────────────────────────

type B2bInv = { ctin: string; trdnm: string; inum: string; dt: string; val: number; pos: string; rev: string; itcavl: string; txval: number; iamt: number; camt: number; samt: number; csamt: number }
const n = (v: unknown) => Number(v) || 0
/** The parts of a GSTR-2B file read here (portal JSON: data.docdata.b2b[].inv[].items[]) — values as the portal sends them */
type G2bItem = { txval?: unknown; igst?: unknown; cgst?: unknown; sgst?: unknown; cess?: unknown }
type G2bInv = { inum?: unknown; dt?: unknown; val?: unknown; pos?: unknown; rev?: unknown; itcavl?: unknown; items?: G2bItem[] }
type G2bSupplier = { ctin?: unknown; trdnm?: unknown; inv?: G2bInv[] }
type G2bDoc = { b2b?: G2bSupplier[]; cdnr?: { nt?: unknown[] }[] }
type G2bData = { gstin?: unknown; rtnprd?: unknown; docdata?: G2bDoc; data?: G2bData }
/** Supplier invoices of a GSTR-2B file (portal JSON: data.docdata.b2b[].inv[].items[]) */
function parse2b(raw: unknown): { gstin: string; period: string; invoices: B2bInv[]; notes: number } {
  const root = (raw && typeof raw === 'object' ? raw : {}) as G2bData
  const data = root.data ?? root
  const doc = data.docdata ?? {}
  if (!Array.isArray(doc.b2b) && !Array.isArray(doc.cdnr)) throw new RuleError('This is not a GSTR-2B file. Download GSTR-2B as JSON from the GST portal (Returns → GSTR-2B → Download JSON).')
  const invoices: B2bInv[] = []
  for (const s of Array.isArray(doc.b2b) ? doc.b2b : []) {
    for (const i of Array.isArray(s.inv) ? s.inv : []) {
      const it = Array.isArray(i.items) ? i.items : []
      invoices.push({
        ctin: normGstin(s.ctin), trdnm: String(s.trdnm ?? ''), inum: String(i.inum ?? ''), dt: String(i.dt ?? ''), val: n(i.val), pos: String(i.pos ?? ''),
        rev: String(i.rev ?? 'N'), itcavl: String(i.itcavl ?? 'Y'),
        txval: r2(it.reduce((a, x) => a + n(x.txval), 0)), iamt: r2(it.reduce((a, x) => a + n(x.igst), 0)),
        camt: r2(it.reduce((a, x) => a + n(x.cgst), 0)), samt: r2(it.reduce((a, x) => a + n(x.sgst), 0)), csamt: r2(it.reduce((a, x) => a + n(x.cess), 0)),
      })
    }
  }
  const notes = (Array.isArray(doc.cdnr) ? doc.cdnr : []).reduce((s, c) => s + (Array.isArray(c.nt) ? c.nt.length : 0), 0)
  return { gstin: normGstin(data.gstin), period: String(data.rtnprd ?? ''), invoices, notes }
}
const normNo = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '')
const isoOf = (dmy: string) => /^\d{2}-\d{2}-\d{4}$/.test(dmy) ? `${dmy.slice(6)}-${dmy.slice(3, 5)}-${dmy.slice(0, 2)}` : dmy
const daysApart = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 86_400_000)

async function reconcile(req: Request, period: string, raw: unknown) {
  const twoB = parse2b(raw)
  const co = await company(req)
  const freq = freqOf(co.settings)
  const from = `${periodStart(period, freq)}-01`, to = lastDay(period)
  // Suppliers report late and bills are booked late: match against purchases from 3 months before to a month after
  const shift = (date: string, months: number) => { const d = new Date(`${date.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10) }
  const b = await books(req, shift(from, -3), lastDay(shift(to, 1).slice(0, 7)), co.gstin)
  const book = b.purchases.map(d => ({ ...inwardRow(d, 1), key: normNo(d.supplierNo ?? '') }))
  const inPeriod = (x: { date: string }) => x.date >= from && x.date <= to
  const used = new Set<number>()
  type Row = { status: 'matched' | 'mismatch' | 'not_in_2b' | 'not_in_books'; gstin: string; party: string; supplierNo: string; date: string; book: typeof book[number] | null; portal: B2bInv | null; diff: { txval: number; tax: number }; note: string }
  const rows: Row[] = []
  const tol = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.001)
  for (const p of twoB.invoices) {
    const key = normNo(p.inum)
    let m = book.find(x => !used.has(x.id) && x.gstin === p.ctin && x.key && x.key === key)
    let how = 'by bill number'
    if (!m) { m = book.find(x => !used.has(x.id) && x.gstin === p.ctin && tol(x.txval, p.txval) && daysApart(x.supplierDate ?? x.date, isoOf(p.dt)) <= 5); how = 'by GSTIN, date and value' }
    const ptax = r2(p.iamt + p.camt + p.samt + p.csamt)
    if (!m) {
      rows.push({ status: 'not_in_books', gstin: p.ctin, party: p.trdnm, supplierNo: p.inum, date: isoOf(p.dt), book: null, portal: p, diff: { txval: p.txval, tax: ptax }, note: p.itcavl === 'N' ? 'ITC not available as per GSTR-2B' : 'Not entered in your purchases' })
      continue
    }
    used.add(m.id)
    const btax = r2(m.iamt + m.camt + m.samt)
    const ok = tol(m.txval, p.txval) && tol(btax, ptax)
    rows.push({ status: ok ? 'matched' : 'mismatch', gstin: p.ctin, party: p.trdnm || m.party, supplierNo: p.inum, date: isoOf(p.dt), book: m, portal: p,
      diff: { txval: r2(m.txval - p.txval), tax: r2(btax - ptax) },
      note: `${ok ? 'Matched' : 'Values differ'} ${how}${inPeriod(m) ? '' : ` · booked on ${m.date}`}${p.itcavl === 'N' ? ' · ITC not available as per GSTR-2B' : ''}${p.rev === 'Y' ? ' · reverse charge' : ''}` })
  }
  for (const m of book) {
    if (used.has(m.id) || !inPeriod(m) || !(m.iamt + m.camt + m.samt)) continue
    rows.push({ status: 'not_in_2b', gstin: m.gstin, party: m.party, supplierNo: m.supplierNo, date: m.date, book: m, portal: null, diff: { txval: m.txval, tax: r2(m.iamt + m.camt + m.samt) },
      note: m.gstin ? 'Supplier has not reported it (yet) — ITC at risk' : 'Supplier has no GSTIN in your books' })
  }
  const by = (s: Row['status']) => rows.filter(r => r.status === s)
  const taxOfRow = (r: Row, side: 'book' | 'portal') => side === 'book' ? (r.book ? r2(r.book.iamt + r.book.camt + r.book.samt) : 0) : (r.portal ? r2(r.portal.iamt + r.portal.camt + r.portal.samt + r.portal.csamt) : 0)
  const sumTax = (list: Row[], side: 'book' | 'portal') => r2(list.reduce((s, r) => s + taxOfRow(r, side), 0))
  return {
    period, twoB: { gstin: twoB.gstin, period: twoB.period, invoices: twoB.invoices.length, notes: twoB.notes },
    gstinMismatch: !!(twoB.gstin && co.gstin && twoB.gstin !== co.gstin),
    periodMismatch: !!(twoB.period && twoB.period !== fpOf(period)), from, to,
    summary: {
      matched: { count: by('matched').length, tax: sumTax(by('matched'), 'portal') },
      mismatch: { count: by('mismatch').length, bookTax: sumTax(by('mismatch'), 'book'), portalTax: sumTax(by('mismatch'), 'portal') },
      notIn2b: { count: by('not_in_2b').length, tax: sumTax(by('not_in_2b'), 'book') },
      notInBooks: { count: by('not_in_books').length, tax: sumTax(by('not_in_books'), 'portal') },
      itcBooks: r2(book.filter(inPeriod).reduce((t, m) => t + m.iamt + m.camt + m.samt, 0)),
      itc2b: sumTax(rows.filter(r => r.portal && r.portal.itcavl !== 'N'), 'portal'),
    },
    rows: rows.sort((a, c) => ['mismatch', 'not_in_2b', 'not_in_books', 'matched'].indexOf(a.status) - ['mismatch', 'not_in_2b', 'not_in_books', 'matched'].indexOf(c.status) || a.party.localeCompare(c.party)),
  }
}

router.post('/2b', finance, async (req, res) => {
  const body = (req.body ?? {}) as { period?: unknown; data?: unknown }
  const period = typeof body.period === 'string' && PERIOD.test(body.period) ? body.period : ''
  if (!period) throw new RuleError('Choose the month this GSTR-2B is for.')
  const result = await reconcile(req, period, body.data)   // checks the file before it is kept
  const by = req.user!.support ? req.user!.support.email : req.user!.email
  await pool.query(
    `INSERT INTO gst_2b (tenant_id, period, data, uploaded_by) VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (tenant_id, period) DO UPDATE SET data = EXCLUDED.data, uploaded_by = EXCLUDED.uploaded_by, uploaded_at = NOW()`,
    [req.user!.tenantId, period, JSON.stringify(body.data), by])
  res.json({ ...result, uploadedAt: new Date().toISOString(), uploadedBy: by })
})
router.get('/reconciliation', async (req, res) => {
  const period = String((req.query as Record<string, unknown>).period ?? '')
  if (!PERIOD.test(period)) throw new RuleError('Choose a month.')
  const { rows: [r] } = await pool.query(`SELECT data, uploaded_by, uploaded_at FROM gst_2b WHERE tenant_id = $1 AND period = $2`, [req.user!.tenantId, period])
  if (!r) { res.json(null); return }
  res.json({ ...(await reconcile(req, period, r.data)), uploadedAt: r.uploaded_at, uploadedBy: r.uploaded_by })
})
router.delete('/2b', finance, async (req, res) => {
  const period = String((req.query as Record<string, unknown>).period ?? '')
  if (!PERIOD.test(period)) throw new RuleError('Choose a month.')
  await pool.query(`DELETE FROM gst_2b WHERE tenant_id = $1 AND period = $2`, [req.user!.tenantId, period])
  res.status(204).send()
})

// ── Filing tracker ───────────────────────────────────────────────────────────

router.put('/filings', finance, async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const type = b.returnType === 'GSTR1' || b.returnType === 'GSTR3B' ? b.returnType : ''
  const period = typeof b.period === 'string' && PERIOD.test(b.period) ? b.period : ''
  const filedOn = typeof b.filedOn === 'string' && DATE.test(b.filedOn) ? b.filedOn : ''
  if (!type || !period) throw new RuleError('Choose the return and its period.')
  if (!filedOn || filedOn > today()) throw new RuleError('Enter the date it was filed (not in the future).')
  const arn = String(b.arn ?? '').trim().toUpperCase().slice(0, 40)
  if (arn && !/^[A-Z0-9]{10,20}$/.test(arn)) throw new RuleError('An ARN is 15 letters and digits, like AA3312260012345.')
  const by = req.user!.support ? req.user!.support.email : req.user!.email
  const { rows: [r] } = await pool.query(
    `INSERT INTO gst_filings (tenant_id, return_type, period, arn, filed_on, filed_by, notes) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (tenant_id, return_type, period) DO UPDATE SET arn = EXCLUDED.arn, filed_on = EXCLUDED.filed_on, filed_by = EXCLUDED.filed_by, notes = EXCLUDED.notes
     RETURNING id, return_type, period, arn, to_char(filed_on, 'YYYY-MM-DD') AS filed_on, filed_by, notes`,
    [req.user!.tenantId, type, period, arn, filedOn, by, String(b.notes ?? '').slice(0, 500)])
  res.json({ id: r.id, returnType: r.return_type, period: r.period, arn: r.arn, filedOn: r.filed_on, filedBy: r.filed_by, notes: r.notes })
})
router.delete('/filings/:id', finance, async (req, res) => {
  await pool.query(`DELETE FROM gst_filings WHERE id = $1 AND tenant_id = $2`, [Number(req.params.id), req.user!.tenantId])
  res.status(204).send()
})

// ── Settings ─────────────────────────────────────────────────────────────────

router.put('/settings', finance, async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const s: Settings = {
    businessType: (['regular', 'composition', 'sez', 'unregistered'] as const).find(t => t === b.businessType) ?? 'regular',
    filingFrequency: b.filingFrequency === 'quarterly' ? 'quarterly' : 'monthly',
    compositionRate: Math.min(10, Math.max(0, Number(b.compositionRate) || 1)),
    reverseCharge: b.reverseCharge === true, eInvoicing: b.eInvoicing === true, hsnMandatory: b.hsnMandatory === true,
    turnoverAbove5Cr: b.turnoverAbove5Cr === true,
    registeredFrom: typeof b.registeredFrom === 'string' && DATE.test(b.registeredFrom) ? b.registeredFrom : null,
  }
  if (s.registeredFrom && s.registeredFrom > today()) throw new RuleError('The registration date cannot be in the future.')
  await pool.query(
    `INSERT INTO system_config (tenant_id, gst_settings) VALUES ($1, $2::jsonb)
     ON CONFLICT (tenant_id) DO UPDATE SET gst_settings = EXCLUDED.gst_settings, updated_at = NOW()`,
    [req.user!.tenantId, JSON.stringify(s)])
  res.json(s)
})

// ── E-way bill from an invoice ───────────────────────────────────────────────

/** Posted invoices to fill an e-way bill from: latest first, by number or customer */
router.get('/ewb/invoices', async (req, res) => {
  const s = String((req.query as Record<string, unknown>).q ?? '').trim().slice(0, 60)
  const { rows } = await pool.query(
    `SELECT s.id, s.sinv_no AS no, to_char(s.date, 'YYYY-MM-DD') AS date, COALESCE(s.grand_total, 0)::float AS value, COALESCE(c.name, '') AS party
       FROM sales_invoices s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE s.tenant_id = $1 AND s.deleted_at IS NULL AND s.status = ANY($2)
        AND ($3 = '' OR s.sinv_no ILIKE $4 OR c.name ILIKE $4)
      ORDER BY s.date DESC, s.id DESC LIMIT 20`,
    [req.user!.tenantId, ['Posted', 'Paid', 'Overdue'], s, `%${s.replace(/[%_\\]/g, m => `\\${m}`)}%`])
  res.json(rows)
})

const pincodeOf = (addr: string) => Number(/\b([1-9]\d{5})\b/.exec(addr)?.[1] ?? 0)
const placeOf = (addr: string) => addr.split(/[\n,]/).map(s => s.trim()).filter(Boolean).slice(-2, -1)[0] ?? ''
router.get('/ewb/invoice/:id', async (req, res) => {
  const co = await company(req)
  const { rows: [inv] } = await pool.query(`SELECT id, to_char(date, 'YYYY-MM-DD') AS date FROM sales_invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`, [Number(req.params.id), req.user!.tenantId])
  if (!inv) { res.status(404).json({ error: 'Invoice not found' }); return }
  const b = await books(req, String(inv.date), String(inv.date), co.gstin)
  const d = b.sales.find(x => x.id === Number(req.params.id))
  if (!d) throw new RuleError('Only a posted invoice (not a draft or cancelled one) can have an e-way bill.')
  const { rows: [cust] } = await pool.query(`SELECT COALESCE(c.address, '') AS address, COALESCE(s.ship_to, '') AS ship_to FROM sales_invoices s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = $1`, [d.id])
  const toAddr = String(cust?.ship_to || cust?.address || '')
  const goods = d.lines.filter(l => !l.service)
  res.json({
    supplyType: 'O', subSupplyType: 1, docType: 'INV', docNo: d.no, docDate: d.date, inter: d.inter,
    fromGstin: co.gstin, fromTrdName: co.name, fromAddr1: co.address.split('\n')[0]?.slice(0, 120) ?? '', fromPlace: placeOf(co.address), fromPincode: pincodeOf(co.address), fromStateCode: Number(co.state) || 0,
    toGstin: d.registered ? d.party.gstin : 'URP', toTrdName: d.party.name, toAddr1: toAddr.split('\n')[0]?.slice(0, 120) ?? '', toPlace: placeOf(toAddr), toPincode: pincodeOf(toAddr),
    toStateCode: Number(d.pos ?? co.state) || 0,
    items: goods.map(l => ({ name: l.name, hsn: l.hsn, qty: l.qty, unit: l.uqc, taxable: l.txval, taxPct: l.kind === 'taxable' ? l.rate : 0 })),
    value: d.value, tax: d.tax, needed: d.value > 50000, services: d.lines.length - goods.length,
  })
})

export default router
