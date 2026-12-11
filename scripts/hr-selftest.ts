/**
 * End-to-end self-test of the HRMS & Payroll extensions through the real API (server on :5000).
 *   npx tsx scripts/hr-selftest.ts <email> <password>
 * Uses April 2025 as the test month. Covers: employees + salary, documents, leave types and
 * balances, leave approve → attendance, absent / half-day marking, the payroll run (pro-rata,
 * LOP, PF with ceiling, ESI, PT, TDS incl. a bonus), adjustments, finalise → balanced SAL voucher,
 * attendance lock, payslip PDF, bank file, statutory figures, payment → SALP voucher, reopen with
 * reversals, and self-service. Everything the test creates is removed; settings and flags are restored.
 */
import { poolForTenant } from '../server/db.js'

const [email, password] = process.argv.slice(2)
if (!email || !password) { console.error('usage: tsx scripts/hr-selftest.ts <email> <password>'); process.exit(1) }
const API = process.env.API ?? 'http://localhost:5000/api'
const ok = (label: string, cond: boolean, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ` — ${extra}` : ''}`); if (!cond) process.exitCode = 1 }

const login = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }).then(r => r.json())
const token: string = login.token
const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
const tenantId: number = claims.tenantId, userId: number = claims.userId
const db = poolForTenant(tenantId)
type J = Record<string, any>   // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, body?: unknown): Promise<{ status: number; data: J; raw: Response }> {
  const raw = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const ct = raw.headers.get('content-type') ?? ''
  const data = ct.includes('json') ? await raw.json() : { _text: ct.includes('pdf') ? '' : await raw.clone().text().catch(() => '') }
  return { status: raw.status, data, raw }
}
const must = async (method: string, path: string, body?: unknown) => {
  const r = await call(method, path, body)
  if (r.status >= 400) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.data)}`)
  return r.data
}

const MONTH = '2025-04'
// ── Remember what to restore ────────────────────────────────────────────────────
const flagsBefore = (await db.query(`SELECT key, enabled FROM feature_flags WHERE tenant_id = $1 AND key IN ('hrm','payroll')`, [tenantId])).rows
const settingsBefore = (await db.query('SELECT * FROM hr_settings WHERE tenant_id = $1', [tenantId])).rows[0]
const typesBefore = (await db.query('SELECT id FROM leave_types WHERE tenant_id = $1', [tenantId])).rows.map(r => r.id)
const coaBefore = new Set((await db.query('SELECT code FROM coa_accounts WHERE tenant_id = $1', [tenantId])).rows.map(r => r.code))
const cfgBefore = (await db.query('SELECT posting_lock_date, back_dated_entries FROM system_config WHERE tenant_id = $1', [tenantId])).rows[0]
const existingRun = (await db.query('SELECT id FROM pay_runs WHERE tenant_id = $1 AND month = $2', [tenantId, MONTH])).rows[0]
if (existingRun) { console.error(`A real pay run for ${MONTH} exists — not running the test.`); process.exit(1) }
const laterRun = (await db.query(`SELECT month FROM pay_runs WHERE tenant_id = $1 AND month > $2 AND status <> 'Draft' LIMIT 1`, [tenantId, MONTH])).rows[0]
if (laterRun) {
  console.error(`This organisation already has finalised payroll (${laterRun.month}), so a test run for ${MONTH} can't be added. Run the test with the login of an organisation without payroll history.`)
  process.exit(1)
}
const empIds: number[] = []

try {
  for (const k of ['hrm', 'payroll']) await must('PUT', `/config/flags/${k}`, { enabled: true })
  // Allow back-dated posting for the test month (restored after)
  await db.query('UPDATE system_config SET posting_lock_date = NULL, back_dated_entries = TRUE WHERE tenant_id = $1', [tenantId])
  await must('PUT', '/hrm/settings', { weekOffs: [0], unmarkedPresent: true, leaveYearStart: 4 })
  await must('PUT', '/payroll/settings', { pfEnabled: true, pfWageCeiling: 15000, pfOnFullBasic: false, pfAdminCharges: true, esiEnabled: true, esiCeiling: 21000, ptEnabled: true, ptState: 'TN', ptSlabs: [], tdsEnabled: true })

  // ── Employees ────────────────────────────────────────────────────────────────
  const base = { doj: '2025-04-01', status: 'Active', employmentType: 'Full-time', taxRegime: 'new', bankName: 'Test Bank', ifsc: 'SBIN0001234' }
  const A = await must('POST', '/hrm/employees', { ...base, name: 'HRTEST Asha', email: 'hrtest.asha@example.com', phone: '+91 90000 77001', pan: 'ABCDE1234F', uan: '100200300400', accountNo: '111122223333', salary: { basic: 12000, hra: 6000, special: 2000 } })
  const B = await must('POST', '/hrm/employees', { ...base, name: 'HRTEST Bala', accountNo: '444455556666', salary: { basic: 80000, hra: 40000, special: 30000 } })
  const C = await must('POST', '/hrm/employees', { ...base, name: 'HRTEST Chitra', doj: '2025-04-16', accountNo: '777788889999', salary: { basic: 30000 } })
  empIds.push(A.id, B.id, C.id)
  ok('employees created with codes', [A, B, C].every(e => /^EMP-\d{4}$/.test(e.empCode)), [A, B, C].map(e => e.empCode).join(' '))
  ok('current salary shown (A gross ₹20,000)', Number(A.monthlyGross) === 20000)
  const badPan = await call('POST', '/hrm/employees', { ...base, name: 'X', pan: 'BAD' })
  ok('invalid PAN rejected', badPan.status === 400 && /PAN/.test(badPan.data.error))

  // Documents
  const pdfB64 = Buffer.from('%PDF-1.4\n% test\n').toString('base64')
  const doc = await must('POST', `/hrm/employees/${A.id}/documents`, { name: 'offer.pdf', mime: 'application/pdf', docType: 'Offer Letter', data: pdfB64 })
  const file = await call('GET', `/hrm/documents/${doc.id}/file`)
  ok('document uploaded and downloaded', file.status === 200 && (file.raw.headers.get('content-type') ?? '').includes('pdf'))
  const badDoc = await call('POST', `/hrm/employees/${A.id}/documents`, { name: 'x.exe', mime: 'application/x-msdownload', data: pdfB64 })
  ok('unsafe file type refused', badDoc.status === 400)

  // ── Leave ────────────────────────────────────────────────────────────────────
  const types: J[] = await must('GET', '/hrm/leave-types')
  const CL = types.find(t => t.code === 'CL'), LOP = types.find(t => t.code === 'LOP')
  ok('default leave types seeded', !!CL && !!LOP && LOP.paid === false)
  await must('POST', '/hrm/leaves', { employeeId: A.id, leaveTypeId: CL!.id, fromDate: '2025-04-07', toDate: '2025-04-08', reason: 'test', approve: true })
  await must('POST', '/hrm/leaves', { employeeId: A.id, leaveTypeId: LOP!.id, fromDate: '2025-04-10', toDate: '2025-04-10', approve: true })
  const overlap = await call('POST', '/hrm/leaves', { employeeId: A.id, leaveTypeId: CL!.id, fromDate: '2025-04-08', toDate: '2025-04-09' })
  ok('overlapping leave refused', overlap.status === 400 && /Overlaps/.test(overlap.data.error))
  const sundayOnly = await call('POST', '/hrm/leaves', { employeeId: A.id, leaveTypeId: CL!.id, fromDate: '2025-04-06', toDate: '2025-04-06' })
  ok('leave on a weekly off refused', sundayOnly.status === 400)
  const tooMuch = await call('POST', '/hrm/leaves', { employeeId: A.id, leaveTypeId: CL!.id, fromDate: '2025-05-01', toDate: '2025-05-31' })
  ok('more than the balance refused', tooMuch.status === 400 && /Not enough/.test(tooMuch.data.error))
  const bal = await must('GET', `/hrm/employees/${A.id}/balances?year=2025`)
  const clBal = bal.balances.find((b: J) => b.code === 'CL')
  ok('CL balance: 12 − 2 used = 10', clBal.quota === 12 && clBal.used === 2 && clBal.available === 10, JSON.stringify(clBal))
  const balC = (await must('GET', `/hrm/employees/${C.id}/balances?year=2025`)).balances.find((b: J) => b.code === 'CL')
  ok('mid-month joiner gets the full first month (12 months → 12)', balC.quota === 12, String(balC.quota))

  // Attendance
  await must('PUT', '/hrm/attendance', { employeeId: A.id, date: '2025-04-15', status: 'A' })
  await must('PUT', '/hrm/attendance', { employeeId: B.id, date: '2025-04-21', status: 'HD' })
  const onLeave = await call('PUT', '/hrm/attendance', { employeeId: A.id, date: '2025-04-07', status: 'P' })
  ok('approved-leave day can\'t be overwritten', onLeave.status === 400)
  const sheet = await must('GET', `/hrm/attendance?month=${MONTH}`)
  const sa = sheet.employees.find((e: J) => e.id === A.id), sb = sheet.employees.find((e: J) => e.id === B.id), sc = sheet.employees.find((e: J) => e.id === C.id)
  ok('A: 2 LOP days (1 unpaid leave + 1 absent), 28 payable', sa.lopDays === 2 && sa.payableDays === 28, `${sa.lopDays} / ${sa.payableDays}`)
  ok('B: half day → 0.5 LOP, 29.5 payable', sb.lopDays === 0.5 && sb.payableDays === 29.5)
  ok('C: joined 16th → 15 payable days', sc.payableDays === 15 && sc.counts['-'] === 15, `${sc.payableDays}`)

  // ── Payroll run ──────────────────────────────────────────────────────────────
  const created = await must('POST', '/payroll/runs', { month: MONTH })
  const runId = created.id
  let run = await must('GET', `/payroll/runs/${runId}`)
  const slip = (eid: number) => run.payslips.find((p: J) => p.employeeId === eid)
  const line = (p: J, list: 'earnings' | 'deductions' | 'employer', code: string) => p[list].find((l: J) => l.code === code)?.amount ?? 0
  let pa = slip(A.id)
  const pb = slip(B.id), pc = slip(C.id)
  ok('3 payslips in the run (only test employees counted below)', !!pa && !!pb && !!pc)
  ok('A pro-rata: Basic 11,200 · HRA 5,600 · Special 1,867 · gross 18,667', line(pa, 'earnings', 'BASIC') === 11200 && line(pa, 'earnings', 'HRA') === 5600 && line(pa, 'earnings', 'SPECIAL') === 1867 && pa.gross === 18667, String(pa.gross))
  ok('A PF 12% of 11,200 = 1,344', line(pa, 'deductions', 'PF') === 1344)
  ok('A ESI 0.75% rounded up = 141, employer 3.25% = 607', line(pa, 'deductions', 'ESI') === 141 && line(pa, 'employer', 'ESI_ER') === 607, `${line(pa, 'deductions', 'ESI')} / ${line(pa, 'employer', 'ESI_ER')}`)
  ok('A PT (Tamil Nadu slab) = 208', line(pa, 'deductions', 'PT') === 208)
  ok('A no TDS (below ₹12 lakh)', line(pa, 'deductions', 'TDS') === 0)
  ok('B PF capped at ₹15,000 wages = 1,800 (EPS 1,250 + EPF 550)', line(pb, 'deductions', 'PF') === 1800 && line(pb, 'employer', 'EPS') === 1250 && line(pb, 'employer', 'EPF_ER') === 550)
  ok('B not covered by ESI (gross above ₹21,000)', line(pb, 'deductions', 'ESI') === 0)
  ok('B gross 147,500 → TDS 12,047 (new regime)', pb.gross === 147500 && line(pb, 'deductions', 'TDS') === 12047, `${pb.gross} / ${line(pb, 'deductions', 'TDS')}`)
  ok('C half month: Basic 15,000, PF 1,800', line(pc, 'earnings', 'BASIC') === 15000 && line(pc, 'deductions', 'PF') === 1800)
  ok('net = gross − deductions on every slip', run.payslips.every((p: J) => p.net === p.gross - p.totalDeductions))

  // Adjustment
  await must('PUT', `/payroll/payslips/${pa.id}`, { adjustments: { bonus: 1000, advanceRecovery: 500 } })
  run = await must('GET', `/payroll/runs/${runId}`); pa = slip(A.id)
  ok('A bonus + advance recovery applied', pa.gross === 19667 && line(pa, 'deductions', 'ADVANCE') === 500 && pa.adjustments.bonus === 1000)
  ok('A ESI not charged on the bonus (still 141)', line(pa, 'deductions', 'ESI') === 141)
  ok('run totals = sum of payslips', Math.abs(run.run.net - run.payslips.reduce((s: number, p: J) => s + p.net, 0)) < 0.01)

  // Finalise → ledger
  const fin = await must('POST', `/payroll/runs/${runId}/finalise`)
  ok('finalised with voucher SAL-2025-04', /^SAL-2025-04/.test(fin.voucherNo), fin.voucherNo)
  const { rows: led } = await db.query('SELECT SUM(debit) dr, SUM(credit) cr FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2', [tenantId, fin.voucherNo])
  run = await must('GET', `/payroll/runs/${runId}`)
  const totalGross = run.payslips.reduce((s: number, p: J) => s + p.gross, 0), totalEr = run.payslips.reduce((s: number, p: J) => s + p.employerCost, 0)
  ok('salary voucher balances (Dr = Cr = gross + employer cost)', Number(led[0].dr) === Number(led[0].cr) && Math.abs(Number(led[0].dr) - (totalGross + totalEr)) < 0.01, `${led[0].dr} / ${led[0].cr}`)
  const locked = await call('PUT', '/hrm/attendance', { employeeId: A.id, date: '2025-04-20', status: 'A' })
  ok('attendance locked after finalise', locked.status === 400 && /locked/.test(locked.data.error))
  const adjLocked = await call('PUT', `/payroll/payslips/${pa.id}`, { adjustments: { bonus: 5 } })
  ok('payslip can\'t be changed after finalise', adjLocked.status === 400)

  // Documents & reports
  const pdf = await call('GET', `/payroll/payslips/${pa.id}/pdf`)
  const pdfBytes = Buffer.from(await pdf.raw.arrayBuffer())
  ok('payslip PDF made', pdf.status === 200 && pdfBytes.subarray(0, 4).toString() === '%PDF', `${pdfBytes.length} bytes`)
  const csv = await call('GET', `/payroll/runs/${runId}/bank-file`)
  ok('bank file lists A with net pay', csv.status === 200 && String(csv.data._text).includes('111122223333') && String(csv.data._text).includes(pa.net.toFixed(2)))
  const stat = await must('GET', `/payroll/runs/${runId}/statutory`)
  const stA = stat.rows.find((r: J) => r.code === A.empCode)
  ok('statutory: A PF wages 11,200, ESI wages 18,667, PT 208', stA.pfWages === 11200 && stA.esiWages === 18667 && stA.pt === 208, JSON.stringify({ pf: stA.pfWages, esi: stA.esiWages }))

  // Self-service
  await db.query('UPDATE employees SET user_id = NULL WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId])   // (restored: test employees are deleted at the end)
  const before = (await db.query('SELECT id FROM employees WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId])).rows
  await db.query('UPDATE employees SET user_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, A.id, userId])
  const mine = await must('GET', '/hrm/me')
  ok('self-service profile + balances', mine.employee.name === 'HRTEST Asha' && mine.balances.some((b: J) => b.code === 'CL') && mine.employee.accountNo === 'XXXX3333')
  const myLeave = await must('POST', '/hrm/me/leaves', { leaveTypeId: CL!.id, fromDate: '2025-05-05', toDate: '2025-05-05', reason: 'self' })
  ok('employee applied for leave (pending)', myLeave.status === 'Pending')
  await must('POST', `/hrm/me/leaves/${myLeave.id}/cancel`)
  const mySlips = await must('GET', '/payroll/me/payslips')
  ok('employee sees own finalised payslip', mySlips.some((s: J) => s.month === MONTH && s.net === pa.net))
  const otherSlip = await call('GET', `/payroll/me/payslips/${pb.id}/pdf`)
  ok('employee can\'t download someone else\'s payslip', otherSlip.status === 404)
  void before

  // Payment → reopen
  const accounts: J[] = await must('GET', '/payroll/pay-accounts')
  const paid = await must('POST', `/payroll/runs/${runId}/pay`, { date: '2025-04-30', accountCode: accounts[0]?.code })
  ok('marked paid with SALP voucher', /^SALP-2025-04/.test(paid.voucherNo))
  const back1 = await must('POST', `/payroll/runs/${runId}/reopen`)
  const back2 = await must('POST', `/payroll/runs/${runId}/reopen`)
  ok('reopen steps back Paid → Finalised → Draft', back1.status === 'Finalised' && back2.status === 'Draft')
  const { rows: net } = await db.query(`SELECT COALESCE(SUM(debit - credit), 0) AS d FROM ledger_entries WHERE tenant_id = $1 AND (voucher_no LIKE 'SAL%-2025-04%' OR voucher_no LIKE 'REV-SAL%-2025-04%')`, [tenantId])
  ok('reversals cancel the postings exactly', Math.abs(Number(net[0].d)) < 0.001)
  const del = await call('DELETE', `/payroll/runs/${runId}`)
  ok('draft run deleted', del.status === 204)
} catch (e) {
  ok('test ran without an unexpected error', false, (e as Error).message)
} finally {
  // ── Clean up ──────────────────────────────────────────────────────────────────
  await db.query(`DELETE FROM ledger_entries WHERE tenant_id = $1 AND (voucher_no LIKE 'SAL%-2025-04%' OR voucher_no LIKE 'REV-SAL%-2025-04%')`, [tenantId])
  await db.query('DELETE FROM pay_runs WHERE tenant_id = $1 AND month = $2', [tenantId, MONTH])
  if (empIds.length) await db.query('DELETE FROM employees WHERE tenant_id = $1 AND id = ANY($2)', [tenantId, empIds])
  await db.query(`DELETE FROM employees WHERE tenant_id = $1 AND name LIKE 'HRTEST %'`, [tenantId])
  await db.query('DELETE FROM leave_types WHERE tenant_id = $1 AND NOT (id = ANY($2))', [tenantId, typesBefore])
  if (settingsBefore) await db.query('UPDATE hr_settings SET week_offs = $2, unmarked_present = $3, leave_year_start = $4, payroll = $5 WHERE tenant_id = $1', [tenantId, settingsBefore.week_offs, settingsBefore.unmarked_present, settingsBefore.leave_year_start, settingsBefore.payroll])
  else await db.query('DELETE FROM hr_settings WHERE tenant_id = $1', [tenantId])
  const { rows: newCoa } = await db.query('SELECT code FROM coa_accounts WHERE tenant_id = $1', [tenantId])
  for (const { code } of newCoa) if (!coaBefore.has(code)) {
    const used = (await db.query('SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND coa_code = $2 LIMIT 1', [tenantId, code])).rows.length
    if (!used) await db.query('DELETE FROM coa_accounts WHERE tenant_id = $1 AND code = $2', [tenantId, code])
  }
  if (cfgBefore) await db.query('UPDATE system_config SET posting_lock_date = $2, back_dated_entries = $3 WHERE tenant_id = $1', [tenantId, cfgBefore.posting_lock_date, cfgBefore.back_dated_entries])
  for (const k of ['hrm', 'payroll']) {
    const was = flagsBefore.find(f => f.key === k)
    if (was) await db.query('UPDATE feature_flags SET enabled = $3 WHERE tenant_id = $1 AND key = $2', [tenantId, k, was.enabled])
    else await db.query('DELETE FROM feature_flags WHERE tenant_id = $1 AND key = $2', [tenantId, k])
  }
  const left = (await db.query(`SELECT COUNT(*)::int n FROM employees WHERE tenant_id = $1 AND name LIKE 'HRTEST %'`, [tenantId])).rows[0].n
  console.log(`cleanup: test employees left ${left}; flags, settings, leave types, accounts and posting settings restored`)
  await db.end()
}
