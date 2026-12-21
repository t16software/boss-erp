/**
 * Payroll extension  (/api/payroll)  — module key "payroll" (needs HRMS for employees)
 *
 *   /settings                 PF / ESI / Professional Tax / TDS rules (+ the state PT slab list)
 *   /runs                     monthly runs: create → recalculate / adjust → finalise (posts SAL-…)
 *                             → mark paid (posts SALP-…); reopen steps back one stage with a reversal
 *   /runs/:id/bank-file       salary transfer CSV  (/view: on screen · /email: to the bank with the request letter PDF)
 *   /runs/:id/email|whatsapp  send payslip PDFs
 *   /runs/:id/statutory       PF (ECR), ESI, PT and TDS figures for the month
 *   /payslips/:id/pdf         one payslip as PDF
 *   /me/payslips              self-service: the signed-in employee's finalised payslips
 */
import { Router, type RequestHandler } from 'express'
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, sqlDate } from '../lib/sales-rules.js'
import { tenantToday } from '../lib/tenantTime.js'
import { htmlToPdf } from '../lib/pdf.js'
import { loadEmail, isMailReady, makeTransport, mailFrom, mailErrorMessage, EMAIL_RE } from '../lib/orgMailer.js'
import { bankRows, bankAdviceHtml } from '../lib/hr/bankAdvice.js'
import { loadWa, connected, sendDocumentPdf } from '../lib/whatsapp/service.js'
import { isMonth } from '../lib/hr/hrCore.js'
import { PT_STATES, TAX, normaliseSettings, ptSlabsFor } from '../lib/hr/statutory.js'
import {
  buildRun, recalcSlip, finaliseRun, payRun, stepBack, bankCsv, monthLabel, eligibleEmployees, type Adjustments,
} from '../lib/hr/payroll.js'
import { can } from './hrm.js'
import { payslipDesign, payslipYtd, renderPayslip, samplePayslip } from '../lib/hr/payslipDoc.js'

const router = Router()
router.use(authenticate)

const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT key, enabled FROM feature_flags WHERE tenant_id = $1 AND key IN ('payroll','hrm')`, [req.user!.tenantId])
  const on = (k: string) => rows.some(r => r.key === k && r.enabled)
  if (!on('payroll')) { res.status(403).json({ error: 'Payroll is not installed — install it from the Extensions marketplace.' }); return }
  if (!on('hrm')) { res.status(403).json({ error: 'Payroll needs HRMS for its employees — install HRMS too.' }); return }
  next()
}
router.use(installed)
const READ = can('payroll:read'), WRITE = can('payroll:write')

const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new RuleError('Not found.'); return n }
const who = (req: { user?: { name?: string; email: string } }) => req.user!.name ?? req.user!.email
/**
 * A run's payslips for the bank: the employee's current bank details (added or corrected after the run was made)
 * over the copy kept on the payslip — they don't change the pay, only where it goes.
 */
async function bankSlips(runId: number) {
  const { rows } = await pool.query(
    `SELECT p.*, e.bank_name AS cur_bank, e.account_holder AS cur_holder, e.account_no AS cur_account, e.ifsc AS cur_ifsc
     FROM payslips p LEFT JOIN employees e ON e.id = p.employee_id WHERE p.run_id = $1 ORDER BY p.employee->>'code'`, [runId])
  return rows.map(r => r.cur_account || r.cur_ifsc
    ? { ...r, employee: { ...r.employee, bankName: r.cur_bank || r.employee.bankName, accountHolder: r.cur_holder || r.employee.accountHolder, accountNo: r.cur_account || r.employee.accountNo, ifsc: r.cur_ifsc || r.employee.ifsc } }
    : r)
}
const withTx = async <T>(fn: (c: PoolClient) => Promise<T>) => {
  const c = await pool.connect()
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
}
const runOut = (r: Record<string, unknown>) => ({ ...toCamel(r), payDate: r.pay_date ? sqlDate(r.pay_date) : null, gross: Number(r.gross), deductions: Number(r.deductions), net: Number(r.net), employerCost: Number(r.employer_cost) })
const slipOut = (p: Record<string, unknown>) => {
  const { _info, ...adj } = (p.adjustments ?? {}) as Record<string, unknown>
  return { ...toCamel(p), adjustments: adj, info: _info ?? null, payableDays: Number(p.payable_days), lopDays: Number(p.lop_days), gross: Number(p.gross), totalDeductions: Number(p.total_deductions), net: Number(p.net), employerCost: Number(p.employer_cost) }
}

// ── Settings ────────────────────────────────────────────────────────────────────
router.get('/settings', READ, async (req, res) => {
  const { rows } = await pool.query('SELECT payroll FROM hr_settings WHERE tenant_id = $1', [req.user!.tenantId])
  const s = normaliseSettings(rows[0]?.payroll)
  res.json({ settings: s, ptStates: Object.entries(PT_STATES).map(([key, v]) => ({ key, ...v })), effectivePt: ptSlabsFor(s), taxYear: TAX.label })
})
router.put('/settings', WRITE, async (req, res) => {
  const s = normaliseSettings(req.body ?? {})
  if (s.pfWageCeiling < 1000 || s.esiCeiling < 1000) throw new RuleError('Ceilings look too low.')
  await pool.query(
    `INSERT INTO hr_settings (tenant_id, payroll) VALUES ($1,$2) ON CONFLICT (tenant_id) DO UPDATE SET payroll = $2, updated_at = NOW()`,
    [req.user!.tenantId, JSON.stringify(s)])
  res.json({ settings: s, effectivePt: ptSlabsFor(s) })
})

/** Bank / cash accounts to pay salaries from */
router.get('/pay-accounts', READ, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT code, name FROM coa_accounts a WHERE tenant_id = $1 AND active AND type = 'Asset' AND (name ILIKE '%bank%' OR name ILIKE '%cash%')
        AND NOT EXISTS (SELECT 1 FROM coa_accounts c WHERE c.tenant_id = a.tenant_id AND c.parent_code = a.code) ORDER BY (name ILIKE '%bank%') DESC, code`, [req.user!.tenantId])
  res.json(rows)
})

// ── Runs ────────────────────────────────────────────────────────────────────────
router.get('/runs', READ, async (req, res) => {
  const { rows } = await pool.query(`SELECT r.*, (SELECT COUNT(*) FROM payslips p WHERE p.run_id = r.id)::int AS employees FROM pay_runs r WHERE r.tenant_id = $1 ORDER BY r.month DESC`, [req.user!.tenantId])
  res.json(rows.map(runOut))
})
/** Who would be on a month's payroll (and who is missing a salary structure) */
router.get('/preview', READ, async (req, res) => {
  const month = String(req.query.month ?? '')
  if (!isMonth(month)) throw new RuleError('Choose a month.')
  const { withSalary, missingSalary } = await eligibleEmployees(pool, req.user!.tenantId, month)
  res.json({ employees: withSalary.length, missingSalary })
})
router.post('/runs', WRITE, async (req, res) => {
  const t = req.user!.tenantId, month = String(req.body?.month ?? '')
  if (!isMonth(month)) throw new RuleError('Choose a month.')
  const today = await tenantToday(pool, t)
  if (month > today.slice(0, 7)) throw new RuleError('You can run payroll for this month or an earlier one.')
  const { rows: open } = await pool.query(`SELECT month FROM pay_runs WHERE tenant_id = $1 AND month < $2 AND status = 'Draft' ORDER BY month LIMIT 1`, [t, month])
  if (open[0]) throw new RuleError(`Finalise ${monthLabel(open[0].month)} first — tax for later months depends on it.`)
  // No back-filling before a finalised month: its year-to-date tax was worked out without this month
  const { rows: later } = await pool.query(`SELECT month FROM pay_runs WHERE tenant_id = $1 AND month > $2 AND status <> 'Draft' ORDER BY month DESC LIMIT 1`, [t, month])
  if (later[0]) throw new RuleError(`${monthLabel(later[0].month)} is already finalised, so an earlier month can't be added now. Pay any missed amount as an adjustment in the next run.`)
  const result = await withTx(async c => {
    const { rows: [r] } = await c.query(
      `INSERT INTO pay_runs (tenant_id, run_no, month, created_by) VALUES ($1,$2,$3,$4) RETURNING *`, [t, `PR-${month}`, month, who(req)])
      .catch(e => { if (e.code === '23505') throw new RuleError(`There is already a pay run for ${monthLabel(month)}.`); throw e })
    const built = await buildRun(c, t, r.id)
    const { rows: n } = await c.query('SELECT COUNT(*)::int AS n FROM payslips WHERE run_id = $1', [r.id])
    if (!n[0].n) throw new RuleError(built.missingSalary.length ? `No one has a salary set yet — add a salary structure for: ${built.missingSalary.map(m => m.name).join(', ')}.` : 'No employees are on the payroll for this month.')
    return { id: r.id, ...built }
  })
  res.status(201).json(result)
})
router.get('/runs/:rid', READ, async (req, res) => {
  const t = req.user!.tenantId, rid = id(req.params.rid)
  const { rows: [r] } = await pool.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2', [t, rid])
  if (!r) { res.status(404).json({ error: 'Pay run not found' }); return }
  const { rows: slips } = await pool.query(`SELECT p.*, e.email AS current_email, e.phone AS current_phone FROM payslips p JOIN employees e ON e.id = p.employee_id WHERE p.run_id = $1 ORDER BY p.employee->>'code'`, [rid])
  res.json({ run: runOut(r), payslips: slips.map(slipOut) })
})
router.post('/runs/:rid/recalculate', WRITE, async (req, res) => {
  const r = await withTx(c => buildRun(c, req.user!.tenantId, id(req.params.rid)))
  res.json(r)
})
router.put('/payslips/:pid', WRITE, async (req, res) => {
  const b = (req.body?.adjustments ?? {}) as Adjustments
  const num = (v: unknown, label: string) => { const x = Number(v) || 0; if (x < 0 || x > 10_000_000) throw new RuleError(`${label} is not valid.`); return Math.round(x) }
  const adj: Adjustments = {
    bonus: num(b.bonus, 'Bonus'), otherEarning: num(b.otherEarning, 'Other earning'), otherEarningLabel: String(b.otherEarningLabel ?? '').slice(0, 40),
    advanceRecovery: num(b.advanceRecovery, 'Advance recovery'), otherDeduction: num(b.otherDeduction, 'Other deduction'), otherDeductionLabel: String(b.otherDeductionLabel ?? '').slice(0, 40),
    tdsOverride: b.tdsOverride === null || b.tdsOverride === undefined || String(b.tdsOverride) === '' ? null : num(b.tdsOverride, 'TDS'), note: String(b.note ?? '').slice(0, 200),
  }
  await withTx(c => recalcSlip(c, req.user!.tenantId, id(req.params.pid), adj))
  const { rows: [p] } = await pool.query('SELECT * FROM payslips WHERE id = $1', [id(req.params.pid)])
  res.json(slipOut(p))
})
router.post('/runs/:rid/finalise', WRITE, async (req, res) => {
  const voucherNo = await withTx(c => finaliseRun(c, req.user!.tenantId, id(req.params.rid), who(req)))
  res.json({ voucherNo })
})
router.post('/runs/:rid/pay', WRITE, async (req, res) => {
  const voucherNo = await withTx(c => payRun(c, req.user!.tenantId, id(req.params.rid), { date: String(req.body?.date ?? ''), accountCode: req.body?.accountCode }))
  res.json({ voucherNo })
})
router.post('/runs/:rid/reopen', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const today = await tenantToday(pool, t)
  const status = await withTx(c => stepBack(c, t, id(req.params.rid), today))
  res.json({ status })
})
router.delete('/runs/:rid', WRITE, async (req, res) => {
  const { rowCount } = await pool.query(`DELETE FROM pay_runs WHERE tenant_id = $1 AND id = $2 AND status = 'Draft'`, [req.user!.tenantId, id(req.params.rid)])
  if (!rowCount) throw new RuleError('Only a draft run can be deleted.')
  res.status(204).end()
})

// ── Documents ───────────────────────────────────────────────────────────────────
async function slipPdf(tenantId: number, slipId: number, onlyEmployeeId?: number) {
  const { rows: [p] } = await pool.query(
    `SELECT p.*, r.month, r.pay_date, r.status AS run_status FROM payslips p JOIN pay_runs r ON r.id = p.run_id WHERE p.tenant_id = $1 AND p.id = $2 AND ($3::int IS NULL OR p.employee_id = $3)`,
    [tenantId, slipId, onlyEmployeeId ?? null])
  if (!p) return null
  if (onlyEmployeeId && p.run_status === 'Draft') return null
  const html = await payslipDocument(tenantId, p)
  const pdf = await htmlToPdf(html).catch(e => { throw new RuleError(`Could not make the PDF: ${(e as Error).message}`) })
  return { pdf, filename: `Payslip-${p.employee.code}-${p.month}.pdf`, p }
}

/** A stored payslip as HTML, in the organisation's payslip design (Business Control → Templates) */
async function payslipDocument(tenantId: number, p: Record<string, any>) {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const design = await payslipDesign(pool, tenantId)
  const { rows: [lv] } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'L') + COUNT(*) FILTER (WHERE status = 'LOP') AS days FROM attendance
      WHERE tenant_id = $1 AND employee_id = $2 AND to_char(date, 'YYYY-MM') = $3`, [tenantId, p.employee_id, p.month])
  return renderPayslip(design, {
    month: p.month, payDate: p.pay_date, employee: p.employee, daysInMonth: p.days_in_month, payableDays: Number(p.payable_days), lopDays: Number(p.lop_days),
    leaveDays: Number(lv?.days) || 0, earnings: p.earnings, deductions: p.deductions, employer: p.employer,
    gross: Number(p.gross), totalDeductions: Number(p.total_deductions), net: Number(p.net), tax: p.adjustments?._info?.tax ?? null,
    ytd: await payslipYtd(pool, tenantId, p.employee_id, p.month),
  })
}

/**
 * Templates editor preview: a sample payslip in the given (unsaved) design. Sample data only, so any
 * signed-in user who can open the Templates editor may call it while Payroll is installed.
 */
router.post('/payslip-preview', async (req, res) => {
  const design = await payslipDesign(pool, req.user!.tenantId, (req.body?.design ?? {}) as Record<string, unknown>)
  const month = new Date().toISOString().slice(0, 7)
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.send(renderPayslip(design, samplePayslip(month)))
})
router.get('/payslips/:pid/pdf', READ, async (req, res) => {
  const out = await slipPdf(req.user!.tenantId, id(req.params.pid))
  if (!out) { res.status(404).json({ error: 'Payslip not found' }); return }
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`)
  res.send(out.pdf)
})
router.get('/runs/:rid/bank-file', READ, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [r] } = await pool.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2', [t, id(req.params.rid)])
  if (!r) { res.status(404).json({ error: 'Pay run not found' }); return }
  if (r.status === 'Draft') throw new RuleError('Finalise the run before downloading the bank file.')
  const rows = await bankSlips(r.id)
  const missing = rows.filter(p => Number(p.net) > 0 && (!p.employee.accountNo || !p.employee.ifsc)).map(p => p.employee.name)
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="salary-${r.month}.csv"`)
  if (missing.length) res.setHeader('X-Missing-Bank', encodeURIComponent(missing.join(', ')))
  res.send('﻿' + bankCsv(r.month, rows))
})

/**
 * The bank file on screen: who is paid, to which account, the total, who has no bank details,
 * the organisation's bank accounts to debit, and when it last went to the bank.
 */
async function bankFileData(t: number, runId: number) {
  const { rows: [r] } = await pool.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2', [t, runId])
  if (!r) return null
  const rows = bankRows(await bankSlips(r.id))
  const { rows: accounts } = await pool.query(
    `SELECT id, label, bank_name, branch_name, account_name, account_no, ifsc, account_type, is_default FROM bank_accounts
     WHERE tenant_id = $1 AND deleted_at IS NULL AND status = 'Active' ORDER BY is_default DESC, id`, [t]).catch(() => ({ rows: [] }))
  // The banker's address used last time (any month), offered again
  const { rows: [last] } = await pool.query(
    `SELECT bank_sent_to, bank_account_id FROM pay_runs WHERE tenant_id = $1 AND bank_sent_at IS NOT NULL ORDER BY bank_sent_at DESC LIMIT 1`, [t])
  return { run: r, rows, accounts, last }
}

router.get('/runs/:rid/bank-file/view', READ, async (req, res) => {
  const t = req.user!.tenantId
  const d = await bankFileData(t, id(req.params.rid))
  if (!d) { res.status(404).json({ error: 'Pay run not found' }); return }
  if (d.run.status === 'Draft') throw new RuleError('Finalise the run before viewing the bank file.')
  const total = Math.round(d.rows.reduce((s, x) => s + x.amount, 0) * 100) / 100
  res.json({
    month: d.run.month, status: d.run.status, rows: d.rows, total,
    missing: d.rows.filter(x => !x.accountNo || !x.ifsc).map(x => x.name),
    accounts: d.accounts.map(a => toCamel(a)),
    lastTo: d.last?.bank_sent_to ?? '', lastAccountId: d.last?.bank_account_id ?? null,
    sent: d.run.bank_sent_at ? { at: d.run.bank_sent_at, to: d.run.bank_sent_to, by: d.run.bank_sent_by } : null,
    mailReady: isMailReady(await loadEmail(t)),
  })
})

/** Send the bank file (CSV) and the transfer request letter (PDF) to the bank for processing */
router.post('/runs/:rid/bank-file/email', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const b = (req.body ?? {}) as { to?: unknown; cc?: unknown; accountId?: unknown; note?: unknown }
  const list = (v: unknown) => String(v ?? '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)
  const to = list(b.to), cc = list(b.cc)
  if (!to.length) throw new RuleError('Enter the bank’s email address.')
  const bad = [...to, ...cc].filter(e => !EMAIL_RE.test(e))
  if (bad.length) throw new RuleError(`Not a valid email address: ${bad.join(', ')}`)
  if (to.length + cc.length > 10) throw new RuleError('Send to at most 10 addresses.')
  const d = await bankFileData(t, id(req.params.rid))
  if (!d) { res.status(404).json({ error: 'Pay run not found' }); return }
  if (d.run.status === 'Draft') throw new RuleError('Finalise the run before sending the bank file.')
  if (!d.rows.length) throw new RuleError('Nobody is paid in this run — there is nothing to send.')
  const missing = d.rows.filter(x => !x.accountNo || !x.ifsc).map(x => x.name)
  if (missing.length) throw new RuleError(`Add the bank account and IFSC for ${missing.join(', ')} (HRMS → Employees) before sending — the bank can’t pay a blank row.`)
  const acc = d.accounts.find(a => a.id === Number(b.accountId))
  if (!acc) throw new RuleError('Choose the account the salaries are paid from (Business Control → Bank Accounts).')
  const s = await loadEmail(t)
  if (!isMailReady(s)) throw new RuleError('Email is not set up yet — an Admin can set it up in Business Control → Email.')

  const design = await payslipDesign(pool, t)
  const co = { name: design.companyName, address: design.address, gstNumber: design.gstNumber }
  const label = monthLabel(d.run.month)
  const total = d.rows.reduce((x, r) => x + r.amount, 0)
  const today = await tenantToday(pool, t)
  const note = String(b.note ?? '').trim().slice(0, 1000)
  const pdf = await htmlToPdf(bankAdviceHtml({
    company: co,
    month: d.run.month, date: new Date(`${today}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
    account: { bankName: acc.bank_name, branchName: acc.branch_name, accountName: acc.account_name, accountNo: acc.account_no, ifsc: acc.ifsc, accountType: acc.account_type },
    rows: d.rows, note,
  }))
  const csv = '﻿' + bankCsv(d.run.month, d.rows.map(r => ({ net: r.amount, employee: { code: r.code, name: r.name, accountHolder: r.holder, accountNo: r.accountNo, ifsc: r.ifsc, bankName: r.bank } })))
  const subject = `Salary transfer — ${label} — ${co.name} — ₹${total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
  const transport = makeTransport(s)
  let error = ''
  try {
    await transport.sendMail({
      from: mailFrom(s), to, cc: cc.length ? cc : undefined, replyTo: s.fromEmail, subject,
      text: `Dear Sir / Madam,\n\nPlease debit our account No. ${acc.account_no} and credit the salary for ${label} to ${d.rows.length} employee(s), total ₹${total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}.\n`
        + `The signed request (PDF) and the transfer file for upload (CSV) are attached.${note ? `\n\n${note}` : ''}\n\nRegards,\n${s.fromName || co.name}`,
      attachments: [
        { filename: `Salary-transfer-request-${d.run.month}.pdf`, content: pdf, contentType: 'application/pdf' },
        { filename: `salary-${d.run.month}.csv`, content: csv, contentType: 'text/csv; charset=utf-8' },
      ],
    })
  } catch (err) { error = mailErrorMessage(err) } finally { transport.close() }
  await pool.query(`INSERT INTO mail_log (tenant_id, doc_type, doc_no, to_addrs, subject, status, error, sent_by) VALUES ($1,'Salary bank file',$2,$3,$4,$5,$6,$7)`,
    [t, `SAL-${d.run.month}`, [...to, ...cc].join(', '), subject, error ? 'Failed' : 'Sent', error, req.user!.userId])
  if (error) throw new RuleError(`The bank file was not sent: ${error}`)
  await pool.query('UPDATE pay_runs SET bank_sent_at = NOW(), bank_sent_to = $2, bank_sent_by = $3, bank_account_id = $4 WHERE id = $1',
    [d.run.id, [...to, ...cc].join(', '), who(req), acc.id])
  res.json({ sentTo: [...to, ...cc], employees: d.rows.length, total })
})

async function runSlips(tenantId: number, runId: number, ids: unknown) {
  const { rows: [r] } = await pool.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2', [tenantId, runId])
  if (!r) throw new RuleError('Pay run not found.')
  if (r.status === 'Draft') throw new RuleError('Finalise the run before sending payslips.')
  const only = Array.isArray(ids) ? ids.map(Number).filter(Boolean) : null
  const { rows } = await pool.query(`SELECT p.id, p.employee_id, e.email, e.phone, e.name FROM payslips p JOIN employees e ON e.id = p.employee_id WHERE p.run_id = $1 AND ($2::int[] IS NULL OR p.id = ANY($2))`, [runId, only])
  return { run: r, slips: rows }
}

router.post('/runs/:rid/email', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const { run, slips } = await runSlips(t, id(req.params.rid), req.body?.payslipIds)
  const s = await loadEmail(t)
  if (!isMailReady(s)) throw new RuleError('Email is not set up yet — an Admin can set it up in Business Control → Email.')
  const label = monthLabel(run.month)
  const transport = makeTransport(s)
  const result = { sent: 0, failed: [] as string[], skipped: [] as string[] }
  try {
    for (const x of slips) {
      if (!x.email) { result.skipped.push(`${x.name} (no email)`); continue }
      const out = await slipPdf(t, x.id)
      if (!out) continue
      let status: 'Sent' | 'Failed' = 'Sent', error = ''
      try {
        await transport.sendMail({
          from: mailFrom(s), to: x.email, replyTo: s.fromEmail, subject: `Payslip for ${label}`,
          text: `Dear ${x.name},\n\nPlease find your payslip for ${label} attached.\n\nRegards,\n${s.fromName || 'HR'}`,
          attachments: [{ filename: out.filename, content: out.pdf, contentType: 'application/pdf' }],
        })
        await pool.query('UPDATE payslips SET emailed_at = NOW() WHERE id = $1', [x.id])
        result.sent++
      } catch (err) { status = 'Failed'; error = mailErrorMessage(err); result.failed.push(`${x.name}: ${error}`) }
      await pool.query(`INSERT INTO mail_log (tenant_id, doc_type, doc_no, to_addrs, subject, status, error, sent_by) VALUES ($1,'Payslip',$2,$3,$4,$5,$6,$7)`,
        [t, `${out.p.employee.code}-${run.month}`, x.email, `Payslip for ${label}`, status, error, req.user!.userId])
    }
  } finally { transport.close() }
  res.json(result)
})

router.post('/runs/:rid/whatsapp', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [flag] } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'whatsapp'`, [t])
  if (!flag?.enabled) throw new RuleError('Install the WhatsApp Business extension to send payslips on WhatsApp.')
  const wa = await loadWa(pool, t)
  if (!connected(wa)) throw new RuleError('Connect WhatsApp first (WhatsApp → Settings).')
  const { run, slips } = await runSlips(t, id(req.params.rid), req.body?.payslipIds)
  const label = monthLabel(run.month)
  const result = { sent: 0, failed: [] as string[], skipped: [] as string[] }
  for (const x of slips) {
    if (!x.phone) { result.skipped.push(`${x.name} (no mobile)`); continue }
    const out = await slipPdf(t, x.id)
    if (!out) continue
    try {
      await sendDocumentPdf(pool, t, wa, { to: x.phone, name: x.name, pdf: out.pdf, filename: out.filename, title: `Payslip ${label}`, message: `Your payslip for ${label}`, ref: `payslip:${x.id}`, author: who(req) })
      await pool.query('UPDATE payslips SET whatsapp_at = NOW() WHERE id = $1', [x.id])
      result.sent++
    } catch (err) { result.failed.push(`${x.name}: ${(err as Error).message}`) }
  }
  res.json(result)
})

/** PF (ECR), ESI, PT and TDS figures for a finalised month */
router.get('/runs/:rid/statutory', READ, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [r] } = await pool.query('SELECT * FROM pay_runs WHERE tenant_id = $1 AND id = $2', [t, id(req.params.rid)])
  if (!r) { res.status(404).json({ error: 'Pay run not found' }); return }
  const { rows } = await pool.query(`SELECT * FROM payslips WHERE run_id = $1 ORDER BY employee->>'code'`, [r.id])
  const amt = (lines: { code: string; amount: number }[], code: string) => lines.filter(l => l.code === code).reduce((s, l) => s + Number(l.amount), 0)
  const list = rows.map(p => {
    const info = (p.adjustments?._info ?? {}) as Record<string, number | boolean>
    const e = p.employee
    return {
      code: e.code, name: e.name, pan: e.pan, uan: e.uan, esiNo: e.esiNo, gross: Number(p.gross), payableDays: Number(p.payable_days), lopDays: Number(p.lop_days),
      pfWages: Number(info.pfWages) || 0, epsWages: Number(info.epsWages) || 0, pfEmployee: amt(p.deductions, 'PF'), eps: amt(p.employer, 'EPS'), epfEmployer: amt(p.employer, 'EPF_ER'), pfAdmin: amt(p.employer, 'PF_ADMIN'),
      esiCovered: !!info.esiCovered, esiWages: Number(info.esiWages) || 0, esiEmployee: amt(p.deductions, 'ESI'), esiEmployer: amt(p.employer, 'ESI_ER'),
      pt: amt(p.deductions, 'PT'), tds: amt(p.deductions, 'TDS'),
    }
  })
  res.json({ run: runOut(r), rows: list })
})

// ── Self-service ────────────────────────────────────────────────────────────────
async function myEmployeeId(tenantId: number, userId: number) {
  const { rows } = await pool.query('SELECT id FROM employees WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId])
  return rows[0]?.id as number | undefined
}
router.get('/me/payslips', async (req, res) => {
  const t = req.user!.tenantId
  const eid = await myEmployeeId(t, req.user!.userId)
  if (!eid) { res.json([]); return }
  const { rows } = await pool.query(
    `SELECT p.id, r.month, r.status, r.pay_date, p.gross, p.total_deductions, p.net FROM payslips p JOIN pay_runs r ON r.id = p.run_id
      WHERE p.tenant_id = $1 AND p.employee_id = $2 AND r.status <> 'Draft' ORDER BY r.month DESC LIMIT 36`, [t, eid])
  res.json(rows.map(x => ({ id: x.id, month: x.month, monthLabel: monthLabel(x.month), status: x.status, payDate: x.pay_date ? sqlDate(x.pay_date) : null, gross: Number(x.gross), deductions: Number(x.total_deductions), net: Number(x.net) })))
})
router.get('/me/payslips/:pid/pdf', async (req, res) => {
  const t = req.user!.tenantId
  const eid = await myEmployeeId(t, req.user!.userId)
  const out = eid ? await slipPdf(t, id(req.params.pid), eid) : null
  if (!out) { res.status(404).json({ error: 'Payslip not found' }); return }
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`)
  res.send(out.pdf)
})

export default router
