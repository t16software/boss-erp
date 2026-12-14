/**
 * Payroll engine.
 *
 *   Draft run      every eligible employee gets a payslip: salary structure × payable days
 *                  (attendance → loss of pay), + adjustments, − PF / ESI / PT / TDS
 *   Finalise       posts SAL-YYYY-MM:  Dr Salaries & Wages, Dr Employer contributions
 *                                      Cr PF / ESI / PT / TDS payable, Cr Employee advances,
 *                                      Cr Payroll deductions payable, Cr Salaries payable (net)
 *   Mark paid      posts SALP-YYYY-MM: Dr Salaries payable  Cr Bank / Cash
 *   Reopen / undo  reverses the voucher (REV-…), so the ledger keeps a full trail
 */
import type { PoolClient } from 'pg'
import { RuleError, sqlDate, reverseVoucher } from '../sales-rules.js'
import { accountFor, findAccount } from '../sales-effects.js'
import { checkPostable, insertLines, voucherNoTaken, type JournalLine } from '../journal.js'
import { hrSettings, monthBounds, monthSheets, type HrSettings, type MonthSheet } from './hrCore.js'
import { pf, esi, professionalTax, monthlyTds, fyOf } from './statutory.js'

type Q = Pick<PoolClient, 'query'>
type J = Record<string, any>   // eslint-disable-line @typescript-eslint/no-explicit-any
export type Line = { code: string; name: string; amount: number }
export type Adjustments = { bonus?: number; otherEarning?: number; otherEarningLabel?: string; advanceRecovery?: number; otherDeduction?: number; otherDeductionLabel?: string; tdsOverride?: number | null; note?: string }

const r = (n: number) => Math.round(n)
const sum = (l: Line[]) => l.reduce((s, x) => s + x.amount, 0)
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthLabel = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`

/** Employees on the payroll for a month: joined by its last day, not left before its first day, with a salary */
export async function eligibleEmployees(db: Q, tenantId: number, month: string) {
  const { first, last } = monthBounds(month)
  const { rows } = await db.query(
    `SELECT e.*, d.name AS department_name, s.basic, s.hra, s.conveyance, s.special, s.other_allowance, s.effective_from
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN LATERAL (SELECT * FROM employee_salaries x WHERE x.employee_id = e.id AND x.effective_from <= $3 ORDER BY x.effective_from DESC LIMIT 1) s ON TRUE
      WHERE e.tenant_id = $1 AND e.doj <= $3 AND (e.exit_date IS NULL OR e.exit_date >= $2)
      ORDER BY e.emp_code`, [tenantId, first, last])
  return {
    withSalary: rows.filter(e => e.effective_from),
    missingSalary: rows.filter(e => !e.effective_from).map(e => ({ id: e.id, code: e.emp_code, name: e.name })),
  }
}

/** Gross, TDS and PT already paid to each employee earlier in the financial year (finalised runs only) */
async function yearToDate(db: Q, tenantId: number, month: string) {
  const fy = fyOf(month)
  const { rows } = await db.query(
    `SELECT p.employee_id, SUM(p.gross) AS gross, COUNT(*)::int AS months,
            SUM(COALESCE((SELECT SUM((d->>'amount')::numeric) FROM jsonb_array_elements(p.deductions) d WHERE d->>'code' = 'TDS'), 0)) AS tds,
            SUM(COALESCE((SELECT SUM((d->>'amount')::numeric) FROM jsonb_array_elements(p.deductions) d WHERE d->>'code' = 'PT'), 0)) AS pt
       FROM payslips p JOIN pay_runs r ON r.id = p.run_id
      WHERE p.tenant_id = $1 AND r.status <> 'Draft' AND r.month >= $2 AND r.month < $3
      GROUP BY p.employee_id`, [tenantId, fy.firstMonth, month])
  return new Map(rows.map(x => [Number(x.employee_id), { gross: Number(x.gross), tds: Number(x.tds), pt: Number(x.pt), months: Number(x.months) }]))
}

/**
 * Earlier months of this financial year the employee worked but has no payslip here for — e.g. payroll
 * started mid-year. TDS treats them as paid at the current salary (with no tax deducted), so the
 * year's tax is still collected over the remaining months instead of being under-deducted.
 */
function monthsBeforeGoLive(e: J, month: string, recorded: number) {
  const fy = fyOf(month)
  const doj = sqlDate(e.doj).slice(0, 7)
  const from = doj > fy.firstMonth ? doj : fy.firstMonth
  if (from >= month) return 0
  const [fy1, fm1] = from.split('-').map(Number), [y, m] = month.split('-').map(Number)
  return Math.max(0, (y - fy1) * 12 + (m - fm1) - recorded)
}

/** Work out one payslip */
export function computeSlip(o: { e: J; sheet: MonthSheet; daysInMonth: number; month: string; s: HrSettings; adj: Adjustments; ytd?: { gross: number; tds: number; pt: number; months?: number } }) {
  const { e, sheet, s, adj, month } = o
  const fixed = { BASIC: Number(e.basic) || 0, HRA: Number(e.hra) || 0, CONV: Number(e.conveyance) || 0, SPECIAL: Number(e.special) || 0, OTHER: Number(e.other_allowance) || 0 }
  const fixedGross = Object.values(fixed).reduce((a, b) => a + b, 0)
  const factor = o.daysInMonth ? sheet.payableDays / o.daysInMonth : 0
  const names: Record<string, string> = { BASIC: 'Basic', HRA: 'House Rent Allowance', CONV: 'Conveyance', SPECIAL: 'Special Allowance', OTHER: 'Other Allowance' }
  const earnings: Line[] = Object.entries(fixed).filter(([, v]) => v > 0).map(([code, v]) => ({ code, name: names[code], amount: r(v * factor) }))
  const bonus = r(Math.max(0, Number(adj.bonus) || 0)), otherE = r(Math.max(0, Number(adj.otherEarning) || 0))
  if (bonus) earnings.push({ code: 'BONUS', name: 'Bonus', amount: bonus })
  if (otherE) earnings.push({ code: 'OTHER_E', name: (adj.otherEarningLabel || 'Other Earning').slice(0, 40), amount: otherE })
  const gross = sum(earnings)
  const regularGross = gross - bonus

  const p = e.pf_applicable ? pf(s.payroll, earnings.find(x => x.code === 'BASIC')?.amount ?? 0) : pf({ ...s.payroll, pfEnabled: false }, 0)
  const es = e.esi_applicable ? esi(s.payroll, fixedGross, regularGross) : { covered: false, employee: 0, employer: 0 }
  const pt = e.pt_applicable ? professionalTax(s.payroll, gross, Number(month.slice(5, 7))) : 0
  const fy = fyOf(month)
  const ytd = o.ytd ?? { gross: 0, tds: 0, pt: 0, months: 0 }
  const beforeGoLive = monthsBeforeGoLive(e, month, ytd.months ?? 0)
  const tdsCalc = monthlyTds({
    regime: e.tax_regime === 'old' ? 'old' : 'new', grossThisMonth: regularGross, oneOff: bonus, monthsLeftInclThis: fy.monthsLeftInclThis,
    grossPaidEarlierThisFY: ytd.gross + fixedGross * beforeGoLive, tdsDeductedEarlierThisFY: ytd.tds,
    ptThisYear: ytd.pt + pt * (fy.monthsLeftInclThis + beforeGoLive), declaredDeductions: Number(e.declared_deductions) || 0,
  })
  const tds = !s.payroll.tdsEnabled ? 0 : adj.tdsOverride !== null && adj.tdsOverride !== undefined && String(adj.tdsOverride) !== '' ? r(Math.max(0, Number(adj.tdsOverride))) : tdsCalc.thisMonth

  const deductions: Line[] = []
  if (p.employee) deductions.push({ code: 'PF', name: 'Provident Fund (12%)', amount: p.employee })
  if (es.employee) deductions.push({ code: 'ESI', name: 'ESI (0.75%)', amount: es.employee })
  if (pt) deductions.push({ code: 'PT', name: 'Professional Tax', amount: pt })
  if (tds) deductions.push({ code: 'TDS', name: 'Income Tax (TDS)', amount: tds })
  const adv = r(Math.max(0, Number(adj.advanceRecovery) || 0)), otherD = r(Math.max(0, Number(adj.otherDeduction) || 0))
  if (adv) deductions.push({ code: 'ADVANCE', name: 'Advance Recovery', amount: adv })
  if (otherD) deductions.push({ code: 'OTHER_D', name: (adj.otherDeductionLabel || 'Other Deduction').slice(0, 40), amount: otherD })

  const employer: Line[] = []
  if (p.eps) employer.push({ code: 'EPS', name: 'Employer EPS (8.33%)', amount: p.eps })
  if (p.epf) employer.push({ code: 'EPF_ER', name: 'Employer EPF (3.67%)', amount: p.epf })
  if (p.admin) employer.push({ code: 'PF_ADMIN', name: 'PF Admin & EDLI', amount: p.admin })
  if (es.employer) employer.push({ code: 'ESI_ER', name: 'Employer ESI (3.25%)', amount: es.employer })

  const totalDeductions = sum(deductions)
  return {
    earnings, deductions, employer, gross, totalDeductions, net: gross - totalDeductions, employerCost: sum(employer),
    info: { fixedGross, pfWages: p.wages, epsWages: p.epsWages, esiCovered: es.covered, esiWages: es.covered ? regularGross : 0, tax: { regime: e.tax_regime, ...tdsCalc, fy: fy.label } },
  }
}

const snapshot = (e: J) => ({
  code: e.emp_code, name: e.name, designation: e.designation, department: e.department_name ?? '', doj: sqlDate(e.doj), email: e.email, phone: e.phone,
  pan: e.pan, uan: e.uan, esiNo: e.esi_no, bankName: e.bank_name, accountHolder: e.account_holder || e.name, accountNo: e.account_no, ifsc: e.ifsc, taxRegime: e.tax_regime,
})

/** Create or refresh every payslip in a Draft run (adjustments are kept) */
export async function buildRun(client: PoolClient, tenantId: number, runId: number) {
  const { rows: [run] } = await client.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, runId])
  if (!run) throw new RuleError('Pay run not found.')
  if (run.status !== 'Draft') throw new RuleError('This run is finalised — reopen it to make changes.')
  const s = await hrSettings(client, tenantId)
  const { withSalary, missingSalary } = await eligibleEmployees(client, tenantId, run.month)
  const { days } = monthBounds(run.month)
  const sheets = await monthSheets(client, tenantId, run.month, withSalary, s)
  const ytd = await yearToDate(client, tenantId, run.month)
  const { rows: existing } = await client.query('SELECT id, employee_id, adjustments FROM payslips WHERE run_id = $1', [runId])
  const keep = new Set<number>()
  const problems: string[] = []
  for (const e of withSalary) {
    const prev = existing.find(x => x.employee_id === e.id)
    const adj = (prev?.adjustments ?? {}) as Adjustments
    const sheet = sheets.get(e.id)!
    const c = computeSlip({ e, sheet, daysInMonth: days, month: run.month, s, adj, ytd: ytd.get(e.id) })
    if (c.net < 0) problems.push(`${e.emp_code} ${e.name}: deductions are more than earnings`)
    const vals = [snapshot(e), days, sheet.payableDays, sheet.lopDays, JSON.stringify(c.earnings), JSON.stringify(c.deductions), JSON.stringify(c.employer), JSON.stringify({ ...adj, _info: c.info }), c.gross, c.totalDeductions, c.net, c.employerCost]
    if (prev) {
      await client.query(`UPDATE payslips SET employee = $2, days_in_month = $3, payable_days = $4, lop_days = $5, earnings = $6, deductions = $7, employer = $8, adjustments = $9,
                                 gross = $10, total_deductions = $11, net = $12, employer_cost = $13 WHERE id = $1`, [prev.id, ...vals])
      keep.add(prev.id)
    } else {
      const { rows: [ins] } = await client.query(
        `INSERT INTO payslips (tenant_id, run_id, employee_id, employee, days_in_month, payable_days, lop_days, earnings, deductions, employer, adjustments, gross, total_deductions, net, employer_cost)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`, [tenantId, runId, e.id, ...vals])
      keep.add(ins.id)
    }
  }
  const drop = existing.filter(x => !keep.has(x.id)).map(x => x.id)
  if (drop.length) await client.query('DELETE FROM payslips WHERE id = ANY($1)', [drop])
  await refreshTotals(client, runId)
  return { missingSalary, problems }
}

export async function refreshTotals(db: Q, runId: number) {
  await db.query(`UPDATE pay_runs r SET gross = t.gross, deductions = t.ded, net = t.net, employer_cost = t.er
                    FROM (SELECT COALESCE(SUM(gross),0) gross, COALESCE(SUM(total_deductions),0) ded, COALESCE(SUM(net),0) net, COALESCE(SUM(employer_cost),0) er FROM payslips WHERE run_id = $1) t
                   WHERE r.id = $1`, [runId])
}

/** Recalculate one payslip after its adjustments change */
export async function recalcSlip(client: PoolClient, tenantId: number, slipId: number, adj: Adjustments) {
  const { rows: [p] } = await client.query('SELECT p.*, r.month, r.status FROM payslips p JOIN pay_runs r ON r.id = p.run_id WHERE p.tenant_id = $1 AND p.id = $2', [tenantId, slipId])
  if (!p) throw new RuleError('Payslip not found.')
  if (p.status !== 'Draft') throw new RuleError('This run is finalised — reopen it to make changes.')
  const s = await hrSettings(client, tenantId)
  const { withSalary } = await eligibleEmployees(client, tenantId, p.month)
  const e = withSalary.find(x => x.id === p.employee_id)
  if (!e) throw new RuleError('This employee is no longer on this month\'s payroll — recalculate the run.')
  const sheet = (await monthSheets(client, tenantId, p.month, [e], s)).get(e.id)!
  const ytd = (await yearToDate(client, tenantId, p.month)).get(e.id)
  const c = computeSlip({ e, sheet, daysInMonth: p.days_in_month, month: p.month, s, adj, ytd })
  if (c.net < 0) throw new RuleError('Deductions can\'t be more than earnings.')
  await client.query(`UPDATE payslips SET payable_days = $2, lop_days = $3, earnings = $4, deductions = $5, employer = $6, adjustments = $7, gross = $8, total_deductions = $9, net = $10, employer_cost = $11 WHERE id = $1`,
    [slipId, sheet.payableDays, sheet.lopDays, JSON.stringify(c.earnings), JSON.stringify(c.deductions), JSON.stringify(c.employer), JSON.stringify({ ...adj, _info: c.info }), c.gross, c.totalDeductions, c.net, c.employerCost])
  await refreshTotals(client, p.run_id)
}

// ── Ledger ──────────────────────────────────────────────────────────────────────
async function freeVoucherNo(client: PoolClient, tenantId: number, base: string) {
  for (let i = 1; i < 50; i++) { const no = i === 1 ? base : `${base}-${i}`; if (!(await voucherNoTaken(client, tenantId, no))) return no }
  throw new RuleError('Could not find a free voucher number.')
}
const amountOf = (lines: Line[], codes: string[]) => lines.filter(l => codes.includes(l.code)).reduce((s, l) => s + l.amount, 0)

export async function finaliseRun(client: PoolClient, tenantId: number, runId: number, _user: string) {
  const { rows: [run] } = await client.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, runId])
  if (!run) throw new RuleError('Pay run not found.')
  if (run.status !== 'Draft') throw new RuleError('This run is already finalised.')
  const { rows: slips } = await client.query('SELECT * FROM payslips WHERE run_id = $1', [runId])
  if (!slips.length) throw new RuleError('There are no payslips in this run.')
  const bad = slips.find(p => Number(p.net) < 0)
  if (bad) throw new RuleError(`${bad.employee.code} ${bad.employee.name}: deductions are more than earnings.`)

  let gross = 0, employerCost = 0, pfAmt = 0, esiAmt = 0, pt = 0, tds = 0, adv = 0, other = 0, net = 0
  for (const p of slips) {
    gross += Number(p.gross); employerCost += Number(p.employer_cost); net += Number(p.net)
    pfAmt += amountOf(p.deductions, ['PF']) + amountOf(p.employer, ['EPS', 'EPF_ER', 'PF_ADMIN'])
    esiAmt += amountOf(p.deductions, ['ESI']) + amountOf(p.employer, ['ESI_ER'])
    pt += amountOf(p.deductions, ['PT']); tds += amountOf(p.deductions, ['TDS'])
    adv += amountOf(p.deductions, ['ADVANCE']); other += amountOf(p.deductions, ['OTHER_D'])
  }
  const label = monthLabel(run.month)
  const date = monthBounds(run.month).last
  const lines: JournalLine[] = []
  const add = async (role: Parameters<typeof accountFor>[2], debit: number, credit: number, narration: string) => {
    if (debit > 0 || credit > 0) lines.push({ coaCode: await accountFor(client, tenantId, role), debit, credit, narration })
  }
  await add('salaryExpense', gross, 0, `Salaries — ${label}`)
  await add('employerContrib', employerCost, 0, `Employer PF / ESI — ${label}`)
  await add('pfPayable', 0, pfAmt, `PF payable — ${label}`)
  await add('esiPayable', 0, esiAmt, `ESI payable — ${label}`)
  await add('ptPayable', 0, pt, `Professional tax — ${label}`)
  await add('tdsPayable', 0, tds, `TDS on salary — ${label}`)
  await add('employeeAdvance', 0, adv, `Advance recovered — ${label}`)
  await add('payrollDeductions', 0, other, `Other payroll deductions — ${label}`)
  await add('salaryPayable', 0, net, `Net salary payable — ${label}`)
  await checkPostable(tenantId, date, lines, client)
  const voucherNo = await freeVoucherNo(client, tenantId, `SAL-${run.month}`)
  await insertLines(client, tenantId, voucherNo, date, lines)
  await client.query(`UPDATE pay_runs SET status = 'Finalised', voucher_no = $2, finalised_at = NOW() WHERE id = $1`, [runId, voucherNo])
  return voucherNo
}

export async function payRun(client: PoolClient, tenantId: number, runId: number, o: { date: string; accountCode?: string }) {
  const { rows: [run] } = await client.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, runId])
  if (!run) throw new RuleError('Pay run not found.')
  if (run.status !== 'Finalised') throw new RuleError(run.status === 'Paid' ? 'Already marked as paid.' : 'Finalise the run first.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date)) throw new RuleError('Choose the payment date.')
  let from = o.accountCode?.trim()
  if (from) {
    const { rows } = await client.query(`SELECT 1 FROM coa_accounts WHERE tenant_id = $1 AND code = $2 AND active AND type = 'Asset'`, [tenantId, from])
    if (!rows.length) throw new RuleError('Choose a bank or cash account.')
  } else from = (await findAccount(client, tenantId, 'Asset', '%bank%')) ?? await accountFor(client, tenantId, 'cash')
  const label = monthLabel(run.month)
  const lines: JournalLine[] = [
    { coaCode: await accountFor(client, tenantId, 'salaryPayable'), debit: Number(run.net), credit: 0, narration: `Salary paid — ${label}` },
    { coaCode: from, debit: 0, credit: Number(run.net), narration: `Salary paid — ${label}` },
  ]
  await checkPostable(tenantId, o.date, lines, client)
  const voucherNo = await freeVoucherNo(client, tenantId, `SALP-${run.month}`)
  await insertLines(client, tenantId, voucherNo, o.date, lines)
  await client.query(`UPDATE pay_runs SET status = 'Paid', pay_date = $2, payment_voucher_no = $3, paid_at = NOW() WHERE id = $1`, [runId, o.date, voucherNo])
  return voucherNo
}

/** Paid → Finalised (reverses the payment), or Finalised → Draft (reverses the salary voucher) */
export async function stepBack(client: PoolClient, tenantId: number, runId: number, today: string) {
  const { rows: [run] } = await client.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, runId])
  if (!run) throw new RuleError('Pay run not found.')
  if (run.status === 'Draft') throw new RuleError('This run is already a draft.')
  const { rows: later } = await client.query(`SELECT month FROM pay_runs WHERE tenant_id = $1 AND month > $2 AND status <> 'Draft' ORDER BY month LIMIT 1`, [tenantId, run.month])
  if (run.status === 'Finalised' && later[0]) throw new RuleError(`${monthLabel(later[0].month)} is already finalised and its tax was worked out from this month — reopen that run first.`)
  if (run.status === 'Paid') {
    await reverseVoucher(client, tenantId, run.payment_voucher_no, today, '')
    await client.query(`UPDATE pay_runs SET status = 'Finalised', pay_date = NULL, payment_voucher_no = '', paid_at = NULL WHERE id = $1`, [runId])
    return 'Finalised'
  }
  await reverseVoucher(client, tenantId, run.voucher_no, today, '')
  await client.query(`UPDATE pay_runs SET status = 'Draft', voucher_no = '', finalised_at = NULL WHERE id = $1`, [runId])
  return 'Draft'
}

// Payslip document: lib/hr/payslipDoc.ts (design from Business Control → Templates)

/** Bank salary transfer file (CSV) */
export function bankCsv(month: string, slips: J[]) {
  // Quoted; text starting like a spreadsheet formula (=, +, -, @) gets a leading ' so Excel shows it as text
  const q = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d,]*(\.\d+)?$/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` }
  const head = ['Employee Code', 'Name', 'Account Holder', 'Account Number', 'IFSC', 'Bank', 'Amount', 'Narration']
  const lines = slips.filter(p => Number(p.net) > 0).map(p => {
    const e = p.employee as J
    return [e.code, e.name, e.accountHolder || e.name, e.accountNo, e.ifsc, e.bankName, Number(p.net).toFixed(2), `Salary ${monthLabel(month)}`].map(q).join(',')
  })
  return [head.map(q).join(','), ...lines].join('\r\n')
}
