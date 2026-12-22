/**
 * HRMS extension  (/api/hrm)  — module key "hrm"
 *
 *   /settings                      week offs, unmarked days, leave year
 *   /employees                     employee master (+ /:id/salaries, /:id/documents, /:id/balances)
 *   /holidays                      holiday calendar
 *   /leave-types                   leave types and quotas
 *   /leaves                        leave requests: apply → approve / reject / cancel
 *   /attendance                    monthly register; mark one day or many
 *   /me                            self-service for the signed-in employee (profile, balances, leave)
 *
 * Access: hrm:read / hrm:write (Admin and Super Admin always). Self-service needs only a sign-in
 * linked to an employee record. Days in a month whose payroll is finalised can't be changed.
 */
import { Router, type RequestHandler } from 'express'
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, sqlDate } from '../lib/sales-rules.js'
import { assertSafeUpload } from '../lib/fileCheck.js'
import { tenantToday } from '../lib/tenantTime.js'
import { nextSeriesNo, seriesByKey } from '../lib/numberSeries.js'
import {
  hrSettings, monthSheets, isMonth, balances, checkLeave, markLeaveAttendance, clearLeaveAttendance,
  monthLocked, leaveYearOf, type AttCode,
} from '../lib/hr/hrCore.js'

const router = Router()
router.use(authenticate)

const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'hrm'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'HRMS is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)

/** hrm:read / hrm:write from the user's role (Admin and Super Admin have everything) */
export const can = (perm: string): RequestHandler => async (req, res, next) => {
  const { role, tenantId } = req.user!
  if (role === 'Super Admin' || role === 'Admin') return next()
  const { rows } = await pool.query('SELECT permissions FROM roles WHERE tenant_id = $1 AND name = $2', [tenantId, role])
  const perms: string[] = rows[0]?.permissions ?? []
  if (perms.includes(perm) || (perm.endsWith(':read') && perms.includes(perm.replace(':read', ':write')))) return next()
  res.status(403).json({ error: 'You don\'t have access to this. Ask an Admin to add it to your role.' })
}
const READ = can('hrm:read'), WRITE = can('hrm:write')

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const day = (v: unknown, label: string, required = true) => {
  const s = String(v ?? '').trim()
  if (!s && !required) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new RuleError(`${label}: choose a date.`)
  return s
}
const amount = (v: unknown, label: string) => {
  const x = Math.round((Number(v) || 0) * 100) / 100
  if (x < 0 || x > 100_000_000) throw new RuleError(`${label} is not valid.`)
  return x
}
const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new RuleError('Not found.'); return n }
const withTx = async <T>(fn: (c: PoolClient) => Promise<T>) => {
  const c = await pool.connect()
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
}
const ATT: AttCode[] = ['P', 'A', 'HD', 'L', 'LOP', 'H', 'WO']

// ── Settings ────────────────────────────────────────────────────────────────────
router.get('/settings', READ, async (req, res) => {
  const s = await hrSettings(pool, req.user!.tenantId)
  res.json({ weekOffs: s.weekOffs, unmarkedPresent: s.unmarkedPresent, leaveYearStart: s.leaveYearStart })
})
router.put('/settings', WRITE, async (req, res) => {
  const b = req.body ?? {}
  const weekOffs = Array.isArray(b.weekOffs) ? [...new Set(b.weekOffs.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6))] : [0]
  if (weekOffs.length > 3) throw new RuleError('Choose at most three weekly offs.')
  const start = Number(b.leaveYearStart) || 4
  if (start < 1 || start > 12) throw new RuleError('Leave year start month is not valid.')
  await pool.query(
    `INSERT INTO hr_settings (tenant_id, week_offs, unmarked_present, leave_year_start) VALUES ($1,$2,$3,$4)
     ON CONFLICT (tenant_id) DO UPDATE SET week_offs = $2, unmarked_present = $3, leave_year_start = $4, updated_at = NOW()`,
    [req.user!.tenantId, weekOffs, b.unmarkedPresent !== false, start])
  res.json({ weekOffs, unmarkedPresent: b.unmarkedPresent !== false, leaveYearStart: start })
})

// ── Employees ───────────────────────────────────────────────────────────────────
const EMP_SELECT = `
  SELECT e.*, d.name AS department_name, m.name AS manager_name, u.email AS user_email,
         s.basic, s.hra, s.conveyance, s.special, s.other_allowance, s.effective_from AS salary_from,
         (COALESCE(s.basic,0)+COALESCE(s.hra,0)+COALESCE(s.conveyance,0)+COALESCE(s.special,0)+COALESCE(s.other_allowance,0)) AS monthly_gross
    FROM employees e
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN employees m ON m.id = e.manager_id
    LEFT JOIN app_users u ON u.id = e.user_id
    LEFT JOIN LATERAL (SELECT * FROM employee_salaries x WHERE x.employee_id = e.id AND x.effective_from <= CURRENT_DATE ORDER BY x.effective_from DESC LIMIT 1) s ON TRUE`

router.get('/employees', READ, async (req, res) => {
  const { rows } = await pool.query(`${EMP_SELECT} WHERE e.tenant_id = $1 ORDER BY e.emp_code`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
/** GET /api/hrm/employees/next-code — the code a new employee will get (Number Series), shown on the form first */
router.get('/employees/next-code', READ, async (req, res, next) => {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const code = await nextSeriesNo(c, seriesByKey('employee')!, req.user!.tenantId)
    await c.query('COMMIT')
    res.json({ code })
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); next(err) } finally { c.release() }
})
router.get('/employees/:id', READ, async (req, res) => {
  const t = req.user!.tenantId, eid = id(req.params.id)
  const { rows: [e] } = await pool.query(`${EMP_SELECT} WHERE e.tenant_id = $1 AND e.id = $2`, [t, eid])
  if (!e) { res.status(404).json({ error: 'Employee not found' }); return }
  const { rows: sal } = await pool.query('SELECT * FROM employee_salaries WHERE tenant_id = $1 AND employee_id = $2 ORDER BY effective_from DESC', [t, eid])
  res.json({ ...toCamel(e), salaries: sal.map(toCamel) })
})

async function employeeFields(db: Pick<PoolClient, 'query'>, tenantId: number, b: Record<string, unknown>, selfId?: number) {
  const name = str(b.name, 120)
  if (!name) throw new RuleError('Employee name is required.')
  const email = str(b.email, 160)
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RuleError('Email address is not valid.')
  const pan = str(b.pan, 10).toUpperCase()
  if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) throw new RuleError('PAN should look like ABCDE1234F.')
  const ifsc = str(b.ifsc, 11).toUpperCase()
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new RuleError('IFSC should look like SBIN0001234.')
  const uan = str(b.uan, 12)
  if (uan && !/^\d{12}$/.test(uan)) throw new RuleError('UAN is 12 digits.')
  const accountNo = str(b.accountNo, 20).replace(/\s/g, '')
  if (accountNo && !/^\d{6,18}$/.test(accountNo)) throw new RuleError('Bank account number should be 6–18 digits.')
  const aadhaar = str(b.aadhaarLast4, 4)
  if (aadhaar && !/^\d{4}$/.test(aadhaar)) throw new RuleError('Enter only the last 4 digits of Aadhaar.')
  const doj = day(b.doj, 'Date of joining')!
  const exitDate = day(b.exitDate, 'Exit date', false)
  if (exitDate && exitDate < doj) throw new RuleError('Exit date is before the joining date.')
  const status = ['Active', 'On Notice', 'Exited'].includes(String(b.status)) ? String(b.status) : 'Active'
  if (status === 'Exited' && !exitDate) throw new RuleError('Enter the exit date for an employee who has left.')
  const deptId = b.departmentId ? Number(b.departmentId) : null
  if (deptId) { const { rows } = await db.query('SELECT 1 FROM departments WHERE tenant_id = $1 AND id = $2', [tenantId, deptId]); if (!rows.length) throw new RuleError('Department not found.') }
  const managerId = b.managerId ? Number(b.managerId) : null
  if (managerId && managerId === selfId) throw new RuleError('An employee can\'t report to themselves.')
  const userId = b.userId ? Number(b.userId) : null
  if (userId) {
    const { rows } = await db.query('SELECT 1 FROM app_users WHERE tenant_id = $1 AND id = $2', [tenantId, userId])
    if (!rows.length) throw new RuleError('That login was not found.')
    const { rows: taken } = await db.query('SELECT name FROM employees WHERE tenant_id = $1 AND user_id = $2 AND id <> $3', [tenantId, userId, selfId ?? 0])
    if (taken[0]) throw new RuleError(`That login is already linked to ${taken[0].name}.`)
  }
  return [
    name, email, str(b.phone, 30), str(b.gender, 20), day(b.dob, 'Date of birth', false), doj, exitDate, status, deptId, str(b.designation, 120),
    ['Full-time', 'Part-time', 'Contract', 'Intern'].includes(String(b.employmentType)) ? String(b.employmentType) : 'Full-time',
    str(b.branchCode, 20), str(b.workState, 40), managerId, userId, pan, aadhaar, uan, str(b.esiNo, 17),
    str(b.bankName, 80), str(b.accountHolder, 120), accountNo, ifsc, b.taxRegime === 'old' ? 'old' : 'new', amount(b.declaredDeductions, 'Declared deductions'),
    b.pfApplicable !== false, b.esiApplicable !== false, b.ptApplicable !== false, str(b.address, 500), str(b.emergencyContact, 160), str(b.notes, 1000),
  ]
}
const EMP_COLS = 'name, email, phone, gender, dob, doj, exit_date, status, department_id, designation, employment_type, branch_code, work_state, manager_id, user_id, pan, aadhaar_last4, uan, esi_no, bank_name, account_holder, account_no, ifsc, tax_regime, declared_deductions, pf_applicable, esi_applicable, pt_applicable, address, emergency_contact, notes'

router.post('/employees', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const row = await withTx(async c => {
    const vals = await employeeFields(c, t, req.body ?? {})
    const code = await nextDocNo(c, 'employees', 'emp_code', t, req.body?.empCode, 'EMP-')
    const ph = vals.map((_, i) => `$${i + 3}`).join(',')
    const { rows: [e] } = await c.query(`INSERT INTO employees (tenant_id, emp_code, ${EMP_COLS}) VALUES ($1,$2,${ph}) RETURNING id`, [t, code, ...vals])
    // Salary structure can be given with the new employee
    const s = req.body?.salary
    if (s && (Number(s.basic) > 0)) await c.query(
      `INSERT INTO employee_salaries (tenant_id, employee_id, effective_from, basic, hra, conveyance, special, other_allowance) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [t, e.id, vals[5], amount(s.basic, 'Basic'), amount(s.hra, 'HRA'), amount(s.conveyance, 'Conveyance'), amount(s.special, 'Special allowance'), amount(s.otherAllowance, 'Other allowance')])
    return e
  })
  const { rows: [e] } = await pool.query(`${EMP_SELECT} WHERE e.tenant_id = $1 AND e.id = $2`, [t, row.id])
  res.status(201).json(toCamel(e))
})
router.put('/employees/:id', WRITE, async (req, res) => {
  const t = req.user!.tenantId, eid = id(req.params.id)
  const vals = await employeeFields(pool, t, req.body ?? {}, eid)
  const sets = EMP_COLS.split(', ').map((c, i) => `${c} = $${i + 3}`).join(', ')
  const { rowCount } = await pool.query(`UPDATE employees SET ${sets}, updated_at = NOW() WHERE tenant_id = $1 AND id = $2`, [t, eid, ...vals])
  if (!rowCount) { res.status(404).json({ error: 'Employee not found' }); return }
  const { rows: [e] } = await pool.query(`${EMP_SELECT} WHERE e.tenant_id = $1 AND e.id = $2`, [t, eid])
  res.json(toCamel(e))
})
router.delete('/employees/:id', WRITE, async (req, res) => {
  const t = req.user!.tenantId, eid = id(req.params.id)
  const { rows } = await pool.query('SELECT 1 FROM payslips WHERE tenant_id = $1 AND employee_id = $2 LIMIT 1', [t, eid])
  if (rows.length) throw new RuleError('This employee has payslips, so the record is kept — set the status to Exited with the exit date instead.')
  await pool.query('DELETE FROM employees WHERE tenant_id = $1 AND id = $2', [t, eid])
  res.status(204).end()
})

// Salary structure history
router.post('/employees/:id/salaries', WRITE, async (req, res) => {
  const t = req.user!.tenantId, eid = id(req.params.id), b = req.body ?? {}
  const from = day(b.effectiveFrom, 'Effective from')!
  const basic = amount(b.basic, 'Basic')
  if (basic <= 0) throw new RuleError('Enter the monthly Basic.')
  const { rows: [e] } = await pool.query('SELECT doj FROM employees WHERE tenant_id = $1 AND id = $2', [t, eid])
  if (!e) { res.status(404).json({ error: 'Employee not found' }); return }
  if (from < sqlDate(e.doj)) throw new RuleError('A salary can\'t start before the joining date.')
  if (await monthLocked(pool, t, from)) throw new RuleError(`Payroll for ${from.slice(0, 7)} is finalised — choose a date in a later month.`)
  const { rows: [s] } = await pool.query(
    `INSERT INTO employee_salaries (tenant_id, employee_id, effective_from, basic, hra, conveyance, special, other_allowance, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (employee_id, effective_from) DO UPDATE SET basic = $4, hra = $5, conveyance = $6, special = $7, other_allowance = $8, notes = $9 RETURNING *`,
    [t, eid, from, basic, amount(b.hra, 'HRA'), amount(b.conveyance, 'Conveyance'), amount(b.special, 'Special allowance'), amount(b.otherAllowance, 'Other allowance'), str(b.notes, 300)])
  res.status(201).json(toCamel(s))
})
router.delete('/salaries/:sid', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [s] } = await pool.query('SELECT effective_from FROM employee_salaries WHERE tenant_id = $1 AND id = $2', [t, id(req.params.sid)])
  if (!s) { res.status(404).json({ error: 'Not found' }); return }
  if (await monthLocked(pool, t, sqlDate(s.effective_from))) throw new RuleError('That salary was used in a finalised payroll and is kept.')
  await pool.query('DELETE FROM employee_salaries WHERE tenant_id = $1 AND id = $2', [t, id(req.params.sid)])
  res.status(204).end()
})

// Documents (kept in the database; 5 MB each)
const DOC_TYPES = /^(application\/pdf|image\/(png|jpeg|webp)|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/
/** MIME → the extension whose signature the content must carry (see lib/fileCheck.ts) */
const DOC_EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' }
router.get('/employees/:id/documents', READ, async (req, res) => {
  const { rows } = await pool.query('SELECT id, name, doc_type, mime, size, uploaded_by, created_at FROM employee_documents WHERE tenant_id = $1 AND employee_id = $2 ORDER BY created_at DESC', [req.user!.tenantId, id(req.params.id)])
  res.json(rows.map(toCamel))
})
router.post('/employees/:id/documents', WRITE, async (req, res) => {
  const t = req.user!.tenantId, eid = id(req.params.id), b = req.body ?? {}
  const name = str(b.name, 160), mime = str(b.mime, 80)
  if (!name) throw new RuleError('File name is missing.')
  if (!DOC_TYPES.test(mime)) throw new RuleError('Upload a PDF, image (PNG / JPG / WebP) or Word file.')
  const buf = Buffer.from(String(b.data ?? ''), 'base64')
  if (!buf.length) throw new RuleError('The file is empty.')
  if (buf.length > 5 * 1024 * 1024) throw new RuleError('Files can be up to 5 MB.')
  assertSafeUpload(buf, DOC_EXT[mime])
  const { rows: [e] } = await pool.query('SELECT 1 FROM employees WHERE tenant_id = $1 AND id = $2', [t, eid])
  if (!e) { res.status(404).json({ error: 'Employee not found' }); return }
  const { rows: [d] } = await pool.query(
    `INSERT INTO employee_documents (tenant_id, employee_id, name, doc_type, mime, size, content, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id, name, doc_type, mime, size, uploaded_by, created_at`, [t, eid, name, str(b.docType, 40) || 'Other', mime, buf.length, buf, (req.user!.name ?? req.user!.email)])
  res.status(201).json(toCamel(d))
})
router.get('/documents/:docId/file', READ, async (req, res) => {
  const { rows: [d] } = await pool.query('SELECT name, mime, content FROM employee_documents WHERE tenant_id = $1 AND id = $2', [req.user!.tenantId, id(req.params.docId)])
  if (!d) { res.status(404).json({ error: 'Not found' }); return }
  res.setHeader('Content-Type', DOC_TYPES.test(d.mime) ? d.mime : 'application/octet-stream')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(d.name)}"`)
  res.send(d.content)
})
router.delete('/documents/:docId', WRITE, async (req, res) => {
  await pool.query('DELETE FROM employee_documents WHERE tenant_id = $1 AND id = $2', [req.user!.tenantId, id(req.params.docId)])
  res.status(204).end()
})

/** Sign-ins that can be linked to an employee for self-service */
router.get('/linkable-users', READ, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.role, e.id AS employee_id FROM app_users u LEFT JOIN employees e ON e.user_id = u.id AND e.tenant_id = u.tenant_id
      WHERE u.tenant_id = $1 AND u.status = 'Active' ORDER BY u.name`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

router.get('/employees/:id/balances', READ, async (req, res) => {
  const t = req.user!.tenantId
  const s = await hrSettings(pool, t)
  const year = Number(req.query.year) || leaveYearOf(await tenantToday(pool, t), s.leaveYearStart)
  res.json({ year, balances: await balances(pool, t, id(req.params.id), year, s) })
})
router.post('/employees/:id/leave-adjustments', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body ?? {}
  const days = Math.round((Number(b.days) || 0) * 2) / 2
  if (!days || Math.abs(days) > 365) throw new RuleError('Enter the days to add (or a negative number to take away).')
  const { rows: [lt] } = await pool.query('SELECT 1 FROM leave_types WHERE tenant_id = $1 AND id = $2', [t, Number(b.leaveTypeId)])
  if (!lt) throw new RuleError('Choose a leave type.')
  await pool.query('INSERT INTO leave_adjustments (tenant_id, employee_id, leave_type_id, leave_year, days, note) VALUES ($1,$2,$3,$4,$5,$6)',
    [t, id(req.params.id), Number(b.leaveTypeId), Number(b.year), days, str(b.note, 200) || 'Opening balance'])
  res.status(201).json({ ok: true })
})

// ── Holidays ────────────────────────────────────────────────────────────────────
router.get('/holidays', READ, async (req, res) => {
  const year = Number(req.query.year) || new Date().getFullYear()
  const { rows } = await pool.query(`SELECT * FROM hr_holidays WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date`, [req.user!.tenantId, `${year}-01-01`, `${year}-12-31`])
  res.json(rows.map(r => ({ ...toCamel(r), date: sqlDate(r.date) })))
})
router.post('/holidays', WRITE, async (req, res) => {
  const t = req.user!.tenantId, date = day(req.body?.date, 'Date')!, name = str(req.body?.name, 120)
  if (!name) throw new RuleError('Holiday name is required.')
  if (await monthLocked(pool, t, date)) throw new RuleError(`Payroll for ${date.slice(0, 7)} is finalised.`)
  const { rows: [h] } = await pool.query(
    `INSERT INTO hr_holidays (tenant_id, date, name, optional) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, date) DO UPDATE SET name = $3, optional = $4 RETURNING *`,
    [t, date, name, req.body?.optional === true])
  res.status(201).json({ ...toCamel(h), date: sqlDate(h.date) })
})
router.delete('/holidays/:hid', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [h] } = await pool.query('SELECT date FROM hr_holidays WHERE tenant_id = $1 AND id = $2', [t, id(req.params.hid)])
  if (h && await monthLocked(pool, t, sqlDate(h.date))) throw new RuleError('That month\'s payroll is finalised.')
  await pool.query('DELETE FROM hr_holidays WHERE tenant_id = $1 AND id = $2', [t, id(req.params.hid)])
  res.status(204).end()
})

// ── Leave types ─────────────────────────────────────────────────────────────────
const DEFAULT_TYPES = [
  ['CL', 'Casual Leave', 12, true, 0], ['SL', 'Sick Leave', 12, true, 6], ['EL', 'Earned Leave', 15, true, 30], ['LOP', 'Loss of Pay', 0, false, 0],
] as const
router.get('/leave-types', READ, async (req, res) => {
  const t = req.user!.tenantId
  let { rows } = await pool.query('SELECT * FROM leave_types WHERE tenant_id = $1 ORDER BY active DESC, code', [t])
  if (!rows.length) {
    for (const [code, name, quota, paid, cf] of DEFAULT_TYPES) await pool.query('INSERT INTO leave_types (tenant_id, code, name, annual_quota, paid, carry_forward_max) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [t, code, name, quota, paid, cf])
    ;({ rows } = await pool.query('SELECT * FROM leave_types WHERE tenant_id = $1 ORDER BY active DESC, code', [t]))
  }
  res.json(rows.map(toCamel))
})
const typeVals = (b: Record<string, unknown>) => {
  const code = str(b.code, 10).toUpperCase(), name = str(b.name, 80)
  if (!code || !name) throw new RuleError('Code and name are required.')
  const quota = Number(b.annualQuota) || 0, cf = Number(b.carryForwardMax) || 0
  if (quota < 0 || quota > 365 || cf < 0 || cf > 365) throw new RuleError('Days are not valid.')
  return [code, name, quota, b.paid !== false, b.paid === false ? 0 : cf, b.active !== false]
}
router.post('/leave-types', WRITE, async (req, res) => {
  const { rows: [r] } = await pool.query('INSERT INTO leave_types (tenant_id, code, name, annual_quota, paid, carry_forward_max, active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [req.user!.tenantId, ...typeVals(req.body ?? {})])
    .catch(e => { if (e.code === '23505') throw new RuleError('That code is already used.'); throw e })
  res.status(201).json(toCamel(r))
})
router.put('/leave-types/:lid', WRITE, async (req, res) => {
  const { rows: [r] } = await pool.query('UPDATE leave_types SET code = $3, name = $4, annual_quota = $5, paid = $6, carry_forward_max = $7, active = $8 WHERE tenant_id = $1 AND id = $2 RETURNING *', [req.user!.tenantId, id(req.params.lid), ...typeVals(req.body ?? {})])
    .catch(e => { if (e.code === '23505') throw new RuleError('That code is already used.'); throw e })
  if (!r) { res.status(404).json({ error: 'Not found' }); return }
  res.json(toCamel(r))
})
router.delete('/leave-types/:lid', WRITE, async (req, res) => {
  const t = req.user!.tenantId, lid = id(req.params.lid)
  const { rows } = await pool.query('SELECT 1 FROM leave_requests WHERE tenant_id = $1 AND leave_type_id = $2 LIMIT 1', [t, lid])
  if (rows.length) { await pool.query('UPDATE leave_types SET active = FALSE WHERE tenant_id = $1 AND id = $2', [t, lid]); res.json({ deactivated: true }); return }
  await pool.query('DELETE FROM leave_types WHERE tenant_id = $1 AND id = $2', [t, lid])
  res.status(204).end()
})

// ── Leave requests ──────────────────────────────────────────────────────────────
const LEAVE_SELECT = `SELECT l.*, e.emp_code, e.name AS employee_name, t.code AS type_code, t.name AS type_name, t.paid
                        FROM leave_requests l JOIN employees e ON e.id = l.employee_id JOIN leave_types t ON t.id = l.leave_type_id`
const leaveOut = (r: Record<string, unknown>) => ({ ...toCamel(r), fromDate: sqlDate(r.from_date), toDate: sqlDate(r.to_date), days: Number(r.days) })

router.get('/leaves', READ, async (req, res) => {
  const t = req.user!.tenantId
  const status = String(req.query.status ?? '')
  const { rows } = await pool.query(`${LEAVE_SELECT} WHERE l.tenant_id = $1 AND ($2 = '' OR l.status = $2) AND ($3::int IS NULL OR l.employee_id = $3) ORDER BY l.created_at DESC LIMIT 500`,
    [t, status, req.query.employeeId ? Number(req.query.employeeId) : null])
  res.json(rows.map(leaveOut))
})

async function applyLeave(c: PoolClient, tenantId: number, b: Record<string, unknown>, by: string, approveNow: boolean) {
  const employeeId = Number(b.employeeId), leaveTypeId = Number(b.leaveTypeId)
  const from = String(b.fromDate ?? ''), to = String(b.toDate ?? b.fromDate ?? ''), halfDay = b.halfDay === true
  const { days } = await checkLeave(c, tenantId, { employeeId, leaveTypeId, from, to, halfDay })
  if (approveNow && (await monthLocked(c, tenantId, from) || await monthLocked(c, tenantId, to))) throw new RuleError('Payroll for that month is finalised — leave can\'t be added there.')
  const { rows: [l] } = await c.query(
    `INSERT INTO leave_requests (tenant_id, employee_id, leave_type_id, from_date, to_date, half_day, days, reason, status, applied_by, decided_by, decided_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [tenantId, employeeId, leaveTypeId, from, to, halfDay, days, str(b.reason, 1000), approveNow ? 'Approved' : 'Pending', by, approveNow ? by : '', approveNow ? new Date() : null])
  if (approveNow) await markLeaveAttendance(c, tenantId, l)
  return l
}

router.post('/leaves', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const l = await withTx(c => applyLeave(c, t, req.body ?? {}, (req.user!.name ?? req.user!.email), req.body?.approve === true))
  const { rows: [r] } = await pool.query(`${LEAVE_SELECT} WHERE l.id = $1`, [l.id])
  res.status(201).json(leaveOut(r))
})

router.post('/leaves/:lid/decision', WRITE, async (req, res) => {
  const t = req.user!.tenantId, lid = id(req.params.lid)
  const action = String(req.body?.action)
  if (!['approve', 'reject', 'cancel'].includes(action)) throw new RuleError('Unknown action.')
  await withTx(async c => {
    const { rows: [l] } = await c.query('SELECT * FROM leave_requests WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [t, lid])
    if (!l) throw new RuleError('Leave request not found.')
    const locked = await monthLocked(c, t, sqlDate(l.from_date)) || await monthLocked(c, t, sqlDate(l.to_date))
    if (action === 'approve') {
      if (l.status !== 'Pending') throw new RuleError(`This request is already ${l.status.toLowerCase()}.`)
      if (locked) throw new RuleError('Payroll for that month is finalised — the leave can\'t be approved now.')
      await checkLeave(c, t, { employeeId: l.employee_id, leaveTypeId: l.leave_type_id, from: sqlDate(l.from_date), to: sqlDate(l.to_date), halfDay: l.half_day, excludeId: l.id })
      await c.query(`UPDATE leave_requests SET status = 'Approved', decided_by = $2, decided_at = NOW(), decision_note = $3 WHERE id = $1`, [lid, (req.user!.name ?? req.user!.email), str(req.body?.note, 300)])
      await markLeaveAttendance(c, t, l)
    } else {
      if (!['Pending', 'Approved'].includes(l.status)) throw new RuleError(`This request is already ${l.status.toLowerCase()}.`)
      if (l.status === 'Approved' && locked) throw new RuleError('Payroll for that month is finalised — reopen the pay run first.')
      await c.query(`UPDATE leave_requests SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1`, [lid, action === 'reject' ? 'Rejected' : 'Cancelled', (req.user!.name ?? req.user!.email), str(req.body?.note, 300)])
      await clearLeaveAttendance(c, t, lid)
    }
  })
  const { rows: [r] } = await pool.query(`${LEAVE_SELECT} WHERE l.id = $1`, [lid])
  res.json(leaveOut(r))
})

// ── Attendance ──────────────────────────────────────────────────────────────────
router.get('/attendance', READ, async (req, res) => {
  const t = req.user!.tenantId, month = String(req.query.month ?? '')
  if (!isMonth(month)) throw new RuleError('Choose a month.')
  const { rows: emps } = await pool.query(
    `SELECT e.id, e.emp_code, e.name, e.doj, e.exit_date, e.designation, d.name AS department_name FROM employees e LEFT JOIN departments d ON d.id = e.department_id
      WHERE e.tenant_id = $1 AND e.doj <= ($2 || '-01')::date + INTERVAL '1 month' - INTERVAL '1 day' AND (e.exit_date IS NULL OR e.exit_date >= ($2 || '-01')::date)
      ORDER BY e.emp_code`, [t, month])
  const sheets = await monthSheets(pool, t, month, emps)
  res.json({
    month, locked: await monthLocked(pool, t, `${month}-01`),
    employees: emps.map(e => ({ id: e.id, empCode: e.emp_code, name: e.name, designation: e.designation, departmentName: e.department_name, ...sheets.get(e.id) })),
  })
})

async function setDay(c: PoolClient, tenantId: number, employeeId: number, date: string, status: AttCode | null, note: string) {
  const { rows: [e] } = await c.query('SELECT doj, exit_date FROM employees WHERE tenant_id = $1 AND id = $2', [tenantId, employeeId])
  if (!e) throw new RuleError('Employee not found.')
  if (date < sqlDate(e.doj) || (e.exit_date && date > sqlDate(e.exit_date))) throw new RuleError('That day is outside the employee\'s employment.')
  const { rows: [cur] } = await c.query('SELECT leave_request_id FROM attendance WHERE employee_id = $1 AND date = $2', [employeeId, date])
  if (cur?.leave_request_id) throw new RuleError('This day is an approved leave — cancel the leave to change it.')
  if (!status) { await c.query('DELETE FROM attendance WHERE employee_id = $1 AND date = $2', [employeeId, date]); return }
  await c.query(
    `INSERT INTO attendance (tenant_id, employee_id, date, status, note) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (employee_id, date) DO UPDATE SET status = $4, note = $5, updated_at = NOW()`, [tenantId, employeeId, date, status, note])
}

router.put('/attendance', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body ?? {}
  const date = day(b.date, 'Date')!
  const status = b.status === null || b.status === '' ? null : String(b.status) as AttCode
  if (status && !ATT.includes(status)) throw new RuleError('Unknown attendance code.')
  if (await monthLocked(pool, t, date)) throw new RuleError('Payroll for this month is finalised — attendance is locked.')
  await withTx(c => setDay(c, t, Number(b.employeeId), date, status, str(b.note, 200)))
  res.json({ ok: true })
})
router.post('/attendance/bulk', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body ?? {}
  const dates: string[] = Array.isArray(b.dates) ? b.dates.map((d: unknown) => day(d, 'Date')!) : [day(b.date, 'Date')!]
  const ids: number[] = Array.isArray(b.employeeIds) ? b.employeeIds.map(Number).filter(Boolean) : []
  const status = b.status === null || b.status === '' ? null : String(b.status) as AttCode
  if (status && !ATT.includes(status)) throw new RuleError('Unknown attendance code.')
  if (!ids.length || !dates.length || dates.length > 31 || ids.length > 2000) throw new RuleError('Choose employees and days.')
  for (const d of new Set(dates.map(x => x.slice(0, 7)))) if (await monthLocked(pool, t, `${d}-01`)) throw new RuleError(`Payroll for ${d} is finalised — attendance is locked.`)
  let done = 0, skipped = 0
  await withTx(async c => {
    for (const eid of ids) for (const d of dates) {
      try { await c.query('SAVEPOINT a'); await setDay(c, t, eid, d, status, ''); await c.query('RELEASE SAVEPOINT a'); done++ }
      catch (e) { await c.query('ROLLBACK TO SAVEPOINT a'); if (e instanceof RuleError) skipped++; else throw e }
    }
  })
  res.json({ done, skipped })
})

// ── Self-service (any sign-in linked to an employee) ────────────────────────────
async function me(tenantId: number, userId: number) {
  const { rows: [e] } = await pool.query(`${EMP_SELECT} WHERE e.tenant_id = $1 AND e.user_id = $2`, [tenantId, userId])
  return e
}
/** GET /api/hrm/me/linked — is this sign-in an employee? (decides whether "My HR" is shown; never an error) */
router.get('/me/linked', async (req, res) => {
  res.json({ linked: !!(await me(req.user!.tenantId, req.user!.userId)) })
})
router.get('/me', async (req, res) => {
  const t = req.user!.tenantId
  const e = await me(t, req.user!.userId)
  if (!e) { res.status(404).json({ error: 'Your sign-in is not linked to an employee record.' }); return }
  const s = await hrSettings(pool, t)
  const today = await tenantToday(pool, t)
  const year = leaveYearOf(today, s.leaveYearStart)
  const { rows: leaves } = await pool.query(`${LEAVE_SELECT} WHERE l.tenant_id = $1 AND l.employee_id = $2 ORDER BY l.from_date DESC LIMIT 50`, [t, e.id])
  const { rows: types } = await pool.query('SELECT id, code, name, paid FROM leave_types WHERE tenant_id = $1 AND active ORDER BY code', [t])
  const sheet = (await monthSheets(pool, t, today.slice(0, 7), [e], s)).get(e.id)
  const c = toCamel(e) as Record<string, unknown>
  res.json({
    employee: { id: c.id, empCode: c.empCode, name: c.name, email: c.email, phone: c.phone, designation: c.designation, departmentName: c.departmentName, managerName: c.managerName, doj: sqlDate(e.doj), status: c.status, pan: c.pan, uan: c.uan, bankName: c.bankName, accountNo: e.account_no ? `XXXX${String(e.account_no).slice(-4)}` : '', ifsc: c.ifsc, taxRegime: c.taxRegime },
    year, balances: await balances(pool, t, e.id, year, s), leaves: leaves.map(leaveOut), leaveTypes: types.map(toCamel), month: today.slice(0, 7), attendance: sheet,
  })
})
router.post('/me/leaves', async (req, res) => {
  const t = req.user!.tenantId
  const e = await me(t, req.user!.userId)
  if (!e) { res.status(404).json({ error: 'Your sign-in is not linked to an employee record.' }); return }
  const l = await withTx(c => applyLeave(c, t, { ...(req.body ?? {}), employeeId: e.id }, (req.user!.name ?? req.user!.email), false))
  const { rows: [r] } = await pool.query(`${LEAVE_SELECT} WHERE l.id = $1`, [l.id])
  res.status(201).json(leaveOut(r))
})
router.post('/me/leaves/:lid/cancel', async (req, res) => {
  const t = req.user!.tenantId
  const e = await me(t, req.user!.userId)
  if (!e) { res.status(404).json({ error: 'Not linked to an employee.' }); return }
  const { rowCount } = await pool.query(`UPDATE leave_requests SET status = 'Cancelled', decided_by = $3, decided_at = NOW() WHERE tenant_id = $1 AND id = $2 AND employee_id = $4 AND status = 'Pending'`, [t, id(req.params.lid), (req.user!.name ?? req.user!.email), e.id])
  if (!rowCount) throw new RuleError('Only a pending request can be cancelled here — ask HR to cancel an approved leave.')
  res.json({ ok: true })
})

export default router
