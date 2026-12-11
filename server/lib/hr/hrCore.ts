/**
 * HR core: settings, working days, the monthly attendance sheet (which drives loss-of-pay in
 * payroll) and leave balances.
 *
 * Attendance codes: P present · A absent · HD half day (half LOP) · L paid leave · LOP unpaid leave
 *                   H holiday · WO weekly off. Unmarked working days follow the "unmarked days count
 *                   as present" setting.
 */
import type { PoolClient } from 'pg'
import { RuleError, sqlDate } from '../sales-rules.js'
import { normaliseSettings, type PayrollSettings } from './statutory.js'

type Q = Pick<PoolClient, 'query'>
export type AttCode = 'P' | 'A' | 'HD' | 'L' | 'LOP' | 'H' | 'WO'
export type HrSettings = { weekOffs: number[]; unmarkedPresent: boolean; leaveYearStart: number; payroll: PayrollSettings }

export async function hrSettings(db: Q, tenantId: number): Promise<HrSettings> {
  const { rows } = await db.query('SELECT * FROM hr_settings WHERE tenant_id = $1', [tenantId])
  const r = rows[0]
  return {
    weekOffs: Array.isArray(r?.week_offs) ? r.week_offs.map(Number) : [0],
    unmarkedPresent: r?.unmarked_present ?? true,
    leaveYearStart: Number(r?.leave_year_start) || 4,
    payroll: normaliseSettings(r?.payroll),
  }
}

// ── Dates ───────────────────────────────────────────────────────────────────────
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const parseDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = parseDay(from); iso(d) <= to; d.setDate(d.getDate() + 1)) out.push(iso(d))
  return out
}
export const monthBounds = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return { first: `${month}-01`, last: iso(new Date(y, m, 0)), days: new Date(y, m, 0).getDate() }
}
export const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)

export async function holidaySet(db: Q, tenantId: number, from: string, to: string) {
  const { rows } = await db.query('SELECT date, name FROM hr_holidays WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND NOT optional', [tenantId, from, to])
  return new Map(rows.map(r => [sqlDate(r.date), String(r.name)]))
}

/** Working days in a range (not a weekly off, not a holiday) */
export async function workingDays(db: Q, tenantId: number, from: string, to: string, s?: HrSettings) {
  const st = s ?? await hrSettings(db, tenantId)
  const hol = await holidaySet(db, tenantId, from, to)
  return daysBetween(from, to).filter(d => !st.weekOffs.includes(parseDay(d).getDay()) && !hol.has(d))
}

// ── Monthly attendance sheet ────────────────────────────────────────────────────
export type DayCell = { date: string; code: AttCode | '-'; marked: boolean; note?: string }
export type MonthSheet = { employeeId: number; days: DayCell[]; counts: Record<string, number>; lopDays: number; payableDays: number; notEmployedDays: number }

/** Every employee's day-by-day sheet for a month, with LOP and payable days */
export async function monthSheets(db: Q, tenantId: number, month: string, employees: { id: number; doj: unknown; exitDate?: unknown; exit_date?: unknown }[], s?: HrSettings): Promise<Map<number, MonthSheet>> {
  const st = s ?? await hrSettings(db, tenantId)
  const { first, last, days } = monthBounds(month)
  const hol = await holidaySet(db, tenantId, first, last)
  const ids = employees.map(e => e.id)
  const { rows } = ids.length ? await db.query('SELECT employee_id, date, status, note FROM attendance WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 AND employee_id = ANY($4)', [tenantId, first, last, ids]) : { rows: [] }
  const marked = new Map<string, { status: AttCode; note: string }>()
  for (const r of rows) marked.set(`${r.employee_id}|${sqlDate(r.date)}`, { status: r.status, note: r.note })
  const out = new Map<number, MonthSheet>()
  for (const e of employees) {
    const doj = sqlDate(e.doj), exit = (e.exitDate ?? e.exit_date) ? sqlDate(e.exitDate ?? e.exit_date) : ''
    const cells: DayCell[] = []
    const counts: Record<string, number> = { P: 0, A: 0, HD: 0, L: 0, LOP: 0, H: 0, WO: 0, '-': 0 }
    for (const d of daysBetween(first, last)) {
      let cell: DayCell
      if (d < doj || (exit && d > exit)) cell = { date: d, code: '-', marked: false }
      else {
        const m = marked.get(`${e.id}|${d}`)
        if (m) cell = { date: d, code: m.status, marked: true, note: m.note || undefined }
        else if (hol.has(d)) cell = { date: d, code: 'H', marked: false, note: hol.get(d) }
        else if (st.weekOffs.includes(parseDay(d).getDay())) cell = { date: d, code: 'WO', marked: false }
        else cell = { date: d, code: st.unmarkedPresent ? 'P' : 'A', marked: false }
      }
      counts[cell.code] = (counts[cell.code] ?? 0) + 1
      cells.push(cell)
    }
    const lopDays = counts.A + counts.LOP + counts.HD * 0.5
    out.set(e.id, { employeeId: e.id, days: cells, counts, lopDays, notEmployedDays: counts['-'], payableDays: Math.max(0, days - counts['-'] - lopDays) })
  }
  return out
}

// ── Leave ───────────────────────────────────────────────────────────────────────
/** Leave year a date falls in (the calendar year the leave year starts in) */
export const leaveYearOf = (date: string, startMonth: number) => { const [y, m] = date.split('-').map(Number); return m >= startMonth ? y : y - 1 }
export const leaveYearRange = (year: number, startMonth: number) => {
  const from = iso(new Date(year, startMonth - 1, 1)), to = iso(new Date(year + 1, startMonth - 1, 0))
  return { from, to }
}

export type Balance = { leaveTypeId: number; code: string; name: string; paid: boolean; quota: number; carried: number; adjusted: number; used: number; pending: number; available: number }

/** Leave balances for an employee in a leave year (quota pro-rated for a mid-year joiner, carry-forward capped) */
export async function balances(db: Q, tenantId: number, employeeId: number, year: number, s?: HrSettings): Promise<Balance[]> {
  const st = s ?? await hrSettings(db, tenantId)
  const { rows: [emp] } = await db.query('SELECT doj FROM employees WHERE tenant_id = $1 AND id = $2', [tenantId, employeeId])
  if (!emp) return []
  const doj = sqlDate(emp.doj)
  const { rows: types } = await db.query('SELECT * FROM leave_types WHERE tenant_id = $1 AND active ORDER BY code', [tenantId])
  const firstYear = leaveYearOf(doj, st.leaveYearStart)

  const yearFigures = async (t: { id: number; annual_quota: string; paid: boolean }, y: number) => {
    const { from, to } = leaveYearRange(y, st.leaveYearStart)
    let quota = Number(t.annual_quota)
    if (y === firstYear && doj > from) {               // joined during this leave year → pro-rata by whole months left
      const monthsLeft = 12 - ((Number(doj.slice(5, 7)) - st.leaveYearStart + 12) % 12)
      quota = Math.floor((quota * monthsLeft / 12) * 2) / 2
    }
    const { rows: [u] } = await db.query(
      `SELECT COALESCE(SUM(CASE WHEN status = 'Approved' THEN days END), 0) AS used, COALESCE(SUM(CASE WHEN status = 'Pending' THEN days END), 0) AS pending
         FROM leave_requests WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND from_date BETWEEN $4 AND $5`,
      [tenantId, employeeId, t.id, from, to])
    const { rows: [a] } = await db.query('SELECT COALESCE(SUM(days), 0) AS adj FROM leave_adjustments WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND leave_year = $4', [tenantId, employeeId, t.id, y])
    return { quota, used: Number(u.used), pending: Number(u.pending), adjusted: Number(a.adj) }
  }

  const out: Balance[] = []
  for (const t of types) {
    // Carry forward year by year from the joining year (capped each year)
    let carried = 0
    for (let y = firstYear; y < year; y++) {
      const f = await yearFigures(t, y)
      const left = f.quota + carried + f.adjusted - f.used
      carried = t.paid ? Math.max(0, Math.min(Number(t.carry_forward_max), left)) : 0
    }
    const f = year >= firstYear ? await yearFigures(t, year) : { quota: 0, used: 0, pending: 0, adjusted: 0 }
    const available = t.paid ? f.quota + carried + f.adjusted - f.used - f.pending : Infinity
    out.push({ leaveTypeId: t.id, code: t.code, name: t.name, paid: t.paid, quota: f.quota, carried, adjusted: f.adjusted, used: f.used, pending: f.pending, available: Number.isFinite(available) ? Math.round(available * 100) / 100 : -1 })
  }
  return out
}

/** Validate a leave application and work out the days it uses (working days only) */
export async function checkLeave(db: Q, tenantId: number, o: { employeeId: number; leaveTypeId: number; from: string; to: string; halfDay: boolean; excludeId?: number }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.from) || !/^\d{4}-\d{2}-\d{2}$/.test(o.to) || o.to < o.from) throw new RuleError('Choose valid from / to dates.')
  if (o.halfDay && o.from !== o.to) throw new RuleError('A half-day leave is for a single day.')
  const st = await hrSettings(db, tenantId)
  const { rows: [t] } = await db.query('SELECT * FROM leave_types WHERE tenant_id = $1 AND id = $2 AND active', [tenantId, o.leaveTypeId])
  if (!t) throw new RuleError('Choose a leave type.')
  const { rows: [emp] } = await db.query('SELECT doj, exit_date, status FROM employees WHERE tenant_id = $1 AND id = $2', [tenantId, o.employeeId])
  if (!emp) throw new RuleError('Employee not found.')
  if (emp.status === 'Exited') throw new RuleError('This employee has left.')
  if (o.from < sqlDate(emp.doj)) throw new RuleError('Leave can\'t start before the joining date.')
  if (leaveYearOf(o.from, st.leaveYearStart) !== leaveYearOf(o.to, st.leaveYearStart)) throw new RuleError('Split the leave at the start of the new leave year.')
  const work = await workingDays(db, tenantId, o.from, o.to, st)
  if (!work.length) throw new RuleError('Those dates are all weekly offs or holidays — no leave needed.')
  const days = o.halfDay ? 0.5 : work.length
  const { rows: clash } = await db.query(
    `SELECT id, from_date, to_date FROM leave_requests WHERE tenant_id = $1 AND employee_id = $2 AND status IN ('Pending','Approved')
        AND from_date <= $4 AND to_date >= $3 AND ($5::int IS NULL OR id <> $5) LIMIT 1`,
    [tenantId, o.employeeId, o.from, o.to, o.excludeId ?? null])
  if (clash[0]) throw new RuleError(`Overlaps another leave (${sqlDate(clash[0].from_date)} – ${sqlDate(clash[0].to_date)}).`)
  if (t.paid) {
    const b = (await balances(db, tenantId, o.employeeId, leaveYearOf(o.from, st.leaveYearStart), st)).find(x => x.leaveTypeId === t.id)
    if (b && b.available < days) throw new RuleError(`Not enough ${t.name} left: ${b.available} day(s) available, ${days} asked. Use an unpaid leave type for the rest.`)
  }
  return { days, workDays: work, type: t }
}

/** Approved leave → attendance rows on its working days (L paid, LOP unpaid; a half-day unpaid leave is HD) */
export async function markLeaveAttendance(db: Q, tenantId: number, req: { id: number; employee_id: number; from_date: unknown; to_date: unknown; half_day: boolean; leave_type_id: number }) {
  const { rows: [t] } = await db.query('SELECT paid, code FROM leave_types WHERE id = $1', [req.leave_type_id])
  const days = await workingDays(db, tenantId, sqlDate(req.from_date), sqlDate(req.to_date))
  const code: AttCode = req.half_day ? (t?.paid ? 'L' : 'HD') : (t?.paid ? 'L' : 'LOP')
  for (const d of days) {
    await db.query(
      `INSERT INTO attendance (tenant_id, employee_id, date, status, leave_request_id, note) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (employee_id, date) DO UPDATE SET status = EXCLUDED.status, leave_request_id = EXCLUDED.leave_request_id, note = EXCLUDED.note, updated_at = NOW()`,
      [tenantId, req.employee_id, d, code, req.id, `${t?.code ?? 'Leave'}${req.half_day ? ' (half day)' : ''}`])
  }
}
export async function clearLeaveAttendance(db: Q, tenantId: number, leaveRequestId: number) {
  await db.query('DELETE FROM attendance WHERE tenant_id = $1 AND leave_request_id = $2', [tenantId, leaveRequestId])
}

/** Is a month's payroll already finalised? (then its attendance and leave are locked) */
export async function monthLocked(db: Q, tenantId: number, date: string) {
  const { rows } = await db.query(`SELECT 1 FROM pay_runs WHERE tenant_id = $1 AND month = $2 AND status <> 'Draft'`, [tenantId, date.slice(0, 7)])
  return rows.length > 0
}

