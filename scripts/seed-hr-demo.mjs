/**
 * HRMS & Payroll demo data, through the live API (plain JS — runs in the production image too).
 *   node scripts/seed-hr-demo.mjs              seed the demo organisation (skips if it already has employees)
 *   SEED_HR_FORCE=1 node scripts/seed-hr-demo.mjs   seed even if employees exist (adds another set)
 * Also called at the end of scripts/seed-demo.mjs.
 *
 * Creates: departments, holidays, 10 employees (salaries, statutory and bank details, one linked to
 * the demo login for "My HR"), leave history and pending requests, attendance marks, and payroll —
 * the two previous months finalised and paid (posted to accounts), the current month as a draft.
 * All dates are relative to today. Back-dated posting is switched on only while the earlier months
 * are posted, then put back as it was.
 *
 * Environment: SEED_API (default http://localhost:5000/api), SEED_DEMO_EMAIL, SEED_DEMO_PASSWORD
 */
const API = process.env.SEED_API ?? 'http://localhost:5000/api'

const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const monthOf = (offset) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}` }
const lastDay = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate() }
/** n-th working (Mon–Sat) day of a month, as YYYY-MM-DD */
const workDay = (m, n) => { const [y, mo] = m.split('-').map(Number); let c = 0; for (let d = 1; d <= lastDay(m); d++) { const dt = new Date(y, mo - 1, d); if (dt.getDay() !== 0 && ++c === n) return ymd(dt) } return `${m}-01` }

export async function seedHr({ api = API, token, log = console.log, force = false }) {
  const call = async (method, path, body) => {
    const r = await fetch(api + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await r.text(); let j; try { j = JSON.parse(text) } catch { j = text }
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${j?.error ?? text}`)
    return j
  }
  for (const k of ['hrm', 'payroll']) await call('PUT', `/config/flags/${k}`, { enabled: true })
  const existing = await call('GET', '/hrm/employees')
  if (existing.length && !force) { log(`HR: ${existing.length} employee(s) already there — skipped (SEED_HR_FORCE=1 to add more)`); return }

  const M2 = monthOf(-2), M1 = monthOf(-1), M0 = monthOf(0)
  const thisYear = new Date().getFullYear()

  // ── Settings ──
  await call('PUT', '/hrm/settings', { weekOffs: [0], unmarkedPresent: true, leaveYearStart: 4 })
  await call('PUT', '/payroll/settings', { pfEnabled: true, pfWageCeiling: 15000, pfOnFullBasic: false, pfAdminCharges: true, esiEnabled: true, esiCeiling: 21000, ptEnabled: true, ptState: 'TN', ptSlabs: [], ptFebruaryExtra: 0, tdsEnabled: true })

  // ── Departments ──
  const depts = {}
  const have = await call('GET', '/departments')
  for (const [code, name] of [['ACC', 'Accounts & Finance'], ['SAL', 'Sales'], ['OPS', 'Operations'], ['STR', 'Stores & Dispatch'], ['HR', 'Human Resources']]) {
    depts[code] = have.find(d => d.code === code) ?? await call('POST', '/departments', { code, name, active: true })
  }

  // ── Holidays (this and next calendar year where known) ──
  const fixed = [['01-15', 'Pongal'], ['01-26', 'Republic Day'], ['04-14', 'Tamil New Year'], ['05-01', 'May Day'], ['08-15', 'Independence Day'], ['10-02', 'Gandhi Jayanti'], ['12-25', 'Christmas']]
  const moving = { 2025: [['10-20', 'Deepavali']], 2026: [['11-08', 'Deepavali']], 2027: [['10-29', 'Deepavali']] }
  for (const y of [thisYear, thisYear + 1]) for (const [md, name] of [...fixed, ...(moving[y] ?? [])]) await call('POST', '/hrm/holidays', { date: `${y}-${md}`, name }).catch(() => {})
  await call('POST', '/hrm/holidays', { date: `${thisYear}-11-01`, name: 'Optional — Kannada Rajyotsava', optional: true }).catch(() => {})

  // ── Employees ──
  const users = await call('GET', '/hrm/linkable-users')
  const me = users.find(u => !u.employeeId && /demo/i.test(u.email)) ?? users.find(u => !u.employeeId)
  const bank = (no, name = 'HDFC Bank', ifsc = 'HDFC0001234') => ({ bankName: name, accountNo: no, ifsc })
  const people = [
    { key: 'kavya', name: 'Kavya Srinivasan', designation: 'Accounts Manager', dept: 'ACC', doj: '2021-06-14', gender: 'Female', email: 'kavya@demotraders.example', phone: '+91 98400 21001', pan: 'BKSPS4521K', uan: '101234567801', ...bank('50100045211001'), taxRegime: 'new', userId: me?.id, salary: { basic: 45000, hra: 22500, special: 15000, conveyance: 1600 } },
    { key: 'rahul', name: 'Rahul Menon', designation: 'Sales Manager', dept: 'SAL', doj: '2020-02-03', gender: 'Male', email: 'rahul@demotraders.example', phone: '+91 98400 21002', pan: 'AMRPM8812L', uan: '101234567802', ...bank('50100045211002'), taxRegime: 'old', declaredDeductions: 175000, salary: { basic: 60000, hra: 30000, special: 25000 } },
    { key: 'priya', name: 'Priya Raman', designation: 'Sales Executive', dept: 'SAL', doj: '2023-07-10', gender: 'Female', email: 'priya@demotraders.example', phone: '+91 98400 21003', pan: 'CDPPR1290M', uan: '101234567803', esiNo: '3112345678', ...bank('20012345678', 'State Bank of India', 'SBIN0000912'), manager: 'rahul', salary: { basic: 12000, hra: 5000, special: 2500, conveyance: 1000 } },
    { key: 'arjun', name: 'Arjun Prakash', designation: 'Sales Executive', dept: 'SAL', doj: '2024-01-22', gender: 'Male', phone: '+91 98400 21004', pan: 'EFHPA4471N', uan: '101234567804', esiNo: '3112345679', ...bank('20012345679', 'State Bank of India', 'SBIN0000912'), manager: 'rahul', salary: { basic: 11500, hra: 4600, special: 2400 } },
    { key: 'suresh', name: 'Suresh Babu', designation: 'Operations Lead', dept: 'OPS', doj: '2019-11-04', gender: 'Male', email: 'suresh@demotraders.example', phone: '+91 98400 21005', pan: 'GHKPS7720P', uan: '101234567805', ...bank('50100045211005'), salary: { basic: 32000, hra: 16000, special: 9000 } },
    { key: 'meena', name: 'Meena Sundaram', designation: 'Store Keeper', dept: 'STR', doj: '2022-03-01', gender: 'Female', phone: '+91 98400 21006', pan: 'JKLPM3356Q', uan: '101234567806', esiNo: '3112345680', ...bank('6611002345', 'Indian Bank', 'IDIB000T014'), manager: 'suresh', salary: { basic: 10500, hra: 4200, conveyance: 1600 } },
    { key: 'ganesh', name: 'Ganesh Kumar', designation: 'Delivery Driver', dept: 'STR', doj: '2023-09-18', gender: 'Male', phone: '+91 98400 21007', uan: '101234567807', esiNo: '3112345681', ...bank('6611002346', 'Indian Bank', 'IDIB000T014'), manager: 'suresh', salary: { basic: 9500, hra: 3800, special: 1700 } },
    { key: 'anitha', name: 'Anitha Joseph', designation: 'HR Executive', dept: 'HR', doj: '2022-08-08', gender: 'Female', email: 'anitha@demotraders.example', phone: '+91 98400 21008', pan: 'MNOPJ6612R', uan: '101234567808', ...bank('50100045211008'), salary: { basic: 22000, hra: 11000, special: 5500 } },
    // Contract staff: no PF / ESI
    { key: 'vijay', name: 'Vijay Anand', designation: 'IT Consultant (contract)', dept: 'OPS', doj: '2025-05-05', gender: 'Male', email: 'vijay@consult.example', phone: '+91 98400 21009', pan: 'QRSPA9934S', employmentType: 'Contract', pfApplicable: false, esiApplicable: false, ...bank('50100045211009'), salary: { basic: 40000, special: 15000 } },
    // Joined in the middle of last month (pro-rata first salary)
    { key: 'deepa', name: 'Deepa Krishnan', designation: 'Accounts Assistant', dept: 'ACC', doj: `${M1}-16`, gender: 'Female', phone: '+91 98400 21010', pan: 'TUVPK2245T', ...bank('50100045211010'), manager: 'kavya', salary: { basic: 14000, hra: 5600, special: 2400 } },
  ]
  const E = {}
  for (const p of people) {
    const { key, dept, manager, salary, ...rest } = p
    E[key] = await call('POST', '/hrm/employees', { status: 'Active', employmentType: 'Full-time', taxRegime: 'new', workState: 'Tamil Nadu', ...rest, departmentId: depts[dept]?.id, managerId: manager ? E[manager].id : null, salary })
  }
  // Someone who left at the end of last month (paid for the two earlier months only)
  E.ravi = await call('POST', '/hrm/employees', { name: 'Ravi Shankar', designation: 'Sales Executive', departmentId: depts.SAL.id, doj: '2023-02-01', gender: 'Male', phone: '+91 98400 21011', pan: 'WXYPS5561U', uan: '101234567811', esiNo: '3112345682', ...bank('20012345680', 'State Bank of India', 'SBIN0000912'), status: 'Active', taxRegime: 'new', workState: 'Tamil Nadu', salary: { basic: 12500, hra: 5000, special: 2000 } })
  // A salary revision this year (increment)
  await call('POST', `/hrm/employees/${E.suresh.id}/salaries`, { effectiveFrom: `${M1}-01`, basic: 35000, hra: 17500, special: 9500, notes: 'Annual increment' })

  // ── Leave ──
  const types = await call('GET', '/hrm/leave-types')
  const T = Object.fromEntries(types.map(t => [t.code, t.id]))
  // If the dates land on a holiday, move the leave a day later (up to 3 tries)
  const shift = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return ymd(x) }
  const leave = async (who, code, from, to, extra = {}) => {
    for (let n = 0; n < 4; n++) {
      try { return await call('POST', '/hrm/leaves', { employeeId: E[who].id, leaveTypeId: T[code], fromDate: shift(from, n), toDate: shift(to ?? from, n), ...extra }) }
      catch (e) { if (n === 3 || !/weekly offs or holidays/.test(e.message)) { log(`  (leave skipped: ${e.message})`); return } }
    }
  }
  await leave('priya', 'CL', workDay(M2, 6), workDay(M2, 7), { reason: 'Family function', approve: true })
  await leave('meena', 'SL', workDay(M2, 12), null, { reason: 'Fever', approve: true })
  await leave('ganesh', 'LOP', workDay(M2, 15), workDay(M2, 16), { reason: 'Personal work (no leave left)', approve: true })
  await leave('kavya', 'EL', workDay(M1, 10), workDay(M1, 13), { reason: 'Vacation', approve: true })
  await leave('arjun', 'CL', workDay(M1, 4), null, { halfDay: true, reason: 'Bank work', approve: true })
  await leave('anitha', 'SL', workDay(M1, 18), workDay(M1, 19), { reason: 'Doctor advised rest', approve: true })
  await leave('rahul', 'EL', workDay(M0, 18), workDay(M0, 20), { reason: 'Travelling home' })        // pending
  await leave('priya', 'SL', workDay(M0, 3), null, { reason: 'Unwell' })                            // pending
  await leave('meena', 'CL', workDay(M0, 22), null, { reason: 'School admission' })                  // pending

  // ── Attendance marks (absent / half day) ──
  const mark = (who, date, status) => call('PUT', '/hrm/attendance', { employeeId: E[who].id, date, status }).catch(() => {})
  await mark('ganesh', workDay(M2, 20), 'A')
  await mark('arjun', workDay(M2, 9), 'HD')
  await mark('ravi', workDay(M1, 8), 'A')
  await mark('meena', workDay(M1, 14), 'HD')
  await mark('ganesh', workDay(M0, 2), 'A')

  // Ravi leaves at the end of last month
  await call('PUT', `/hrm/employees/${E.ravi.id}`, { ...flat(E.ravi), status: 'Exited', exitDate: `${M1}-${pad(lastDay(M1))}` })

  // ── Payroll: two earlier months finalised and paid, this month as a draft ──
  const cfg = await call('GET', '/config')
  const restore = cfg?.backDatedEntries === false
  if (restore) await call('PUT', '/config', { ...cfg, backDatedEntries: true })
  try {
    for (const m of [M2, M1]) {
      const run = await call('POST', '/payroll/runs', { month: m })
      const slips = (await call('GET', `/payroll/runs/${run.id}`)).payslips
      const slipOf = k => slips.find(s => s.employeeId === E[k].id)
      if (m === M2) {
        // Festival bonus for the sales team; canteen recovery for one
        for (const k of ['rahul', 'priya', 'arjun', 'ravi']) if (slipOf(k)) await call('PUT', `/payroll/payslips/${slipOf(k).id}`, { adjustments: { bonus: k === 'rahul' ? 10000 : 3000 } })
        if (slipOf('suresh')) await call('PUT', `/payroll/payslips/${slipOf('suresh').id}`, { adjustments: { otherDeduction: 600, otherDeductionLabel: 'Canteen' } })
      } else {
        if (slipOf('priya')) await call('PUT', `/payroll/payslips/${slipOf('priya').id}`, { adjustments: { otherEarning: 1500, otherEarningLabel: 'Sales incentive' } })
      }
      await call('POST', `/payroll/runs/${run.id}/finalise`)
      const [y, mo] = m.split('-').map(Number)
      await call('POST', `/payroll/runs/${run.id}/pay`, { date: ymd(new Date(y, mo, 1)) })
      log(`  payroll ${m}: ${slips.length} payslips, finalised and paid`)
    }
  } finally {
    if (restore) await call('PUT', '/config', { ...(await call('GET', '/config')), backDatedEntries: false })
  }
  await call('POST', '/payroll/runs', { month: M0 })
  log(`  payroll ${M0}: draft`)
  log(`HR: ${Object.keys(E).length} employees, ${Object.keys(depts).length} departments, leave and attendance${me ? `; ${me.email} linked to Kavya Srinivasan (My HR)` : ''}`)

  function flat(e) {
    return { name: e.name, email: e.email, phone: e.phone, gender: e.gender, dob: e.dob, doj: e.doj, designation: e.designation, departmentId: e.departmentId, employmentType: e.employmentType,
      workState: e.workState, managerId: e.managerId, userId: e.userId, pan: e.pan, uan: e.uan, esiNo: e.esiNo, bankName: e.bankName, accountHolder: e.accountHolder, accountNo: e.accountNo, ifsc: e.ifsc,
      taxRegime: e.taxRegime, declaredDeductions: Number(e.declaredDeductions) || 0, pfApplicable: e.pfApplicable, esiApplicable: e.esiApplicable, ptApplicable: e.ptApplicable }
  }
}

// Standalone: sign in as the demo user and seed
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/').replace(/^(?!\/)/, '/')}`) {
  const email = (process.env.SEED_DEMO_EMAIL ?? 'demo@freerp.io').toLowerCase()
  const password = process.env.SEED_DEMO_PASSWORD ?? (process.env.NODE_ENV === 'production' ? null : 'Demo@123')
  if (!password) throw new Error('Set SEED_DEMO_PASSWORD')
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`Login failed: ${j.error ?? r.status}`)
  await seedHr({ token: j.token, force: process.env.SEED_HR_FORCE === '1' })
}
