/**
 * Fleet & Vehicle Tracking — advanced options  (/api/fleet, next to routes/fleet.ts)
 *
 *   /settings                    speed limit and "no GPS" minutes for alerts
 *   /services, /service-*        service schedules (every N km / N days), due status, service records
 *   /expenses, /expenses/summary fuel & other costs, mileage (km/l) from full-tank fills, cost per km
 *   /geofences                   circular zones; entering / leaving raises alerts (lib/fleetTrack.ts)
 *   /alerts                      over-speed and geofence alerts, plus vehicles with no recent GPS
 *   /reports                     utilisation per vehicle and per driver for a date range
 */
import { Router, type RequestHandler } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { bookFleetCost, unbookFleetCost } from '../lib/fleetBooks.js'
import { cashBankAccounts } from '../lib/sales-effects.js'
import type { PoolClient } from 'pg'
import { forgetFleetSettings } from '../lib/fleetTrack.js'
import { tenantTimeZone, dayIn } from '../lib/tenantTime.js'

const router = Router()
router.use(authenticate)
const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'vehicle'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'Fleet & Vehicle Tracking is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')
/** A record and its voucher together, or neither */
async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e }
  finally { c.release() }
}

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const money = (v: unknown, label: string) => { const n = Math.round((Number(v) || 0) * 100) / 100; if (n < 0 || n > 10_000_000) throw new RuleError(`${label} is not valid.`); return n }
const optInt = (v: unknown, label: string, max = 10_000_000) => {
  if (v === undefined || v === null || v === '') return null
  const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 0 || n > max) throw new RuleError(`${label} is not valid.`); return n
}
const dateStr = (v: unknown, label: string, required = true) => {
  const s = str(v, 10)
  if (!s) { if (required) throw new RuleError(`${label} is required.`); return null }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new RuleError(`${label} is not a valid date.`)
  return s
}
/** Date range from the query (default: this month to today) plus the tenant's time zone for ::date casts */
const range = async (t: number, q: Record<string, unknown>) => {
  const tz = await tenantTimeZone(pool, t)
  const today = dayIn(new Date(), tz)
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(q.from ?? '')) ? String(q.from) : `${today.slice(0, 8)}01`
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(q.to ?? '')) ? String(q.to) : today
  return { from, to, tz }
}
async function ownVehicle(t: number, id: unknown) {
  const { rows } = await pool.query('SELECT id, reg_no, odometer FROM fleet_vehicles WHERE id = $1 AND tenant_id = $2', [Number(id), t])
  if (!rows[0]) throw new RuleError('Vehicle not found.')
  return rows[0] as { id: number; reg_no: string; odometer: number }
}

// ── Settings ──────────────────────────────────────────────────────────────────
router.get('/settings', async (req, res) => {
  const { rows } = await pool.query('SELECT speed_limit, no_gps_minutes FROM fleet_settings WHERE tenant_id = $1', [req.user!.tenantId])
  res.json({ speedLimit: rows[0]?.speed_limit ?? 80, noGpsMinutes: rows[0]?.no_gps_minutes ?? 15 })
})
router.put('/settings', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as Record<string, unknown>
  const speedLimit = optInt(b.speedLimit, 'Speed limit', 300) ?? 80, noGps = optInt(b.noGpsMinutes, 'No-GPS minutes', 1440) ?? 15
  await pool.query(`INSERT INTO fleet_settings (tenant_id, speed_limit, no_gps_minutes) VALUES ($1,$2,$3)
                    ON CONFLICT (tenant_id) DO UPDATE SET speed_limit = $2, no_gps_minutes = $3`, [t, speedLimit, Math.max(1, noGps)])
  forgetFleetSettings(t)
  res.json({ speedLimit, noGpsMinutes: Math.max(1, noGps) })
})

// ── Maintenance ───────────────────────────────────────────────────────────────
const DUE_SOON_KM = 500, DUE_SOON_DAYS = 7

/** Schedules with their next due point and status: overdue / due soon / ok */
router.get('/services', async (req, res) => {
  const t = req.user!.tenantId, tz = await tenantTimeZone(pool, t)
  const { rows } = await pool.query(
    `SELECT s.*, v.reg_no, v.name AS vehicle_name, v.odometer, s.last_date::text AS last_date,
            CASE WHEN s.every_km   IS NOT NULL THEN COALESCE(s.last_km, 0) + s.every_km END AS next_km,
            CASE WHEN s.every_days IS NOT NULL THEN (COALESCE(s.last_date, (s.created_at AT TIME ZONE $2)::date) + s.every_days)::text END AS next_date
       FROM fleet_service_schedules s JOIN fleet_vehicles v ON v.id = s.vehicle_id
      WHERE s.tenant_id = $1 ORDER BY v.reg_no, s.name`, [t, tz])
  const today = new Date(`${dayIn(new Date(), tz)}T00:00:00Z`)
  res.json(rows.map(r => {
    const kmLeft = r.next_km != null ? r.next_km - r.odometer : null
    const daysLeft = r.next_date ? Math.round((new Date(`${r.next_date}T00:00:00Z`).getTime() - today.getTime()) / 86_400_000) : null
    const due = !r.active ? 'Paused'
      : (kmLeft != null && kmLeft <= 0) || (daysLeft != null && daysLeft <= 0) ? 'Overdue'
      : (kmLeft != null && kmLeft <= DUE_SOON_KM) || (daysLeft != null && daysLeft <= DUE_SOON_DAYS) ? 'Due Soon' : 'OK'
    return { ...toCamel(r), kmLeft, daysLeft, due }
  }))
})

function cleanSchedule(b: Record<string, unknown>) {
  const name = str(b.name, 80)
  if (!name) throw new RuleError('Service name is required, e.g. Engine oil.')
  const everyKm = optInt(b.everyKm, 'Every km', 500_000), everyDays = optInt(b.everyDays, 'Every days', 3650)
  if (!everyKm && !everyDays) throw new RuleError('Set "every km", "every days" or both.')
  return { name, everyKm: everyKm || null, everyDays: everyDays || null, lastKm: optInt(b.lastKm, 'Last done at km'), lastDate: dateStr(b.lastDate, 'Last done on', false), active: b.active === undefined ? true : !!b.active, notes: str(b.notes, 500) }
}
router.post('/service-schedules', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, v = await ownVehicle(t, req.body.vehicleId), s = cleanSchedule(req.body)
  const { rows } = await pool.query(
    `INSERT INTO fleet_service_schedules (tenant_id, vehicle_id, name, every_km, every_days, last_km, last_date, active, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [t, v.id, s.name, s.everyKm, s.everyDays, s.lastKm ?? v.odometer, s.lastDate ?? dayIn(new Date(), await tenantTimeZone(pool, t)), s.active, s.notes])
  res.status(201).json(toCamel(rows[0]))
})
router.put('/service-schedules/:id', WRITERS, async (req, res) => {
  const s = cleanSchedule(req.body)
  const { rows } = await pool.query(
    `UPDATE fleet_service_schedules SET name=$3, every_km=$4, every_days=$5, last_km=$6, last_date=$7, active=$8, notes=$9
      WHERE id = $1 AND tenant_id = $2 RETURNING *`, [Number(req.params.id), req.user!.tenantId, s.name, s.everyKm, s.everyDays, s.lastKm, s.lastDate, s.active, s.notes])
  if (!rows[0]) { res.status(404).json({ error: 'Schedule not found' }); return }
  res.json(toCamel(rows[0]))
})
router.delete('/service-schedules/:id', WRITERS, async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM fleet_service_schedules WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), req.user!.tenantId])
  if (!rowCount) { res.status(404).json({ error: 'Schedule not found' }); return }
  res.json({ ok: true })
})

function cleanRecord(b: Record<string, unknown>) {
  return { date: dateStr(b.date, 'Service date')!, odometer: optInt(b.odometer, 'Odometer'), cost: money(b.cost, 'Cost'), vendor: str(b.vendor, 120), notes: str(b.notes, 1000) }
}
/** Service done: a record is added and the schedule restarts from this km / date */
router.post('/service-schedules/:id/done', WRITERS, async (req, res) => {
  const u = req.user!, r = cleanRecord(req.body)
  const { rows: s } = await pool.query('SELECT * FROM fleet_service_schedules WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), u.tenantId])
  if (!s[0]) { res.status(404).json({ error: 'Schedule not found' }); return }
  const v = await ownVehicle(u.tenantId, s[0].vehicle_id)
  const odo = r.odometer ?? v.odometer
  await tx(async c => {
    const { rows: [rec] } = await c.query(
      `INSERT INTO fleet_service_records (tenant_id, vehicle_id, schedule_id, date, odometer, name, cost, vendor, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [u.tenantId, v.id, s[0].id, r.date, odo, s[0].name, r.cost, r.vendor, r.notes, u.name ?? u.email])
    // The cost in the books: repairs & maintenance, paid from the account chosen
    const b = await bookFleetCost(c, u.tenantId, `FLS-${rec.id}`, { date: r.date, amount: r.cost ?? 0, category: 'Service', paidFrom: req.body.paidFrom, label: `${v.reg_no} · ${s[0].name}${r.vendor ? ` · ${r.vendor}` : ''}` })
    await c.query('UPDATE fleet_service_records SET paid_from = $2, voucher_no = $3 WHERE id = $1', [rec.id, b.paidFrom, b.voucherNo])
  })
  await pool.query('UPDATE fleet_service_schedules SET last_km = $2, last_date = $3 WHERE id = $1', [s[0].id, odo, r.date])
  if (odo > v.odometer) await pool.query('UPDATE fleet_vehicles SET odometer = $2 WHERE id = $1', [v.id, odo])
  res.json({ ok: true })
})
router.get('/service-records', async (req, res) => {
  const t = req.user!.tenantId, vid = Number(req.query.vehicleId) || null
  const { rows } = await pool.query(
    `SELECT r.*, v.reg_no FROM fleet_service_records r JOIN fleet_vehicles v ON v.id = r.vehicle_id
      WHERE r.tenant_id = $1 AND ($2::int IS NULL OR r.vehicle_id = $2) ORDER BY r.date DESC, r.id DESC LIMIT 500`, [t, vid])
  res.json(rows.map(toCamel))
})
/** A one-off repair / service not on a schedule */
router.post('/service-records', WRITERS, async (req, res) => {
  const u = req.user!, v = await ownVehicle(u.tenantId, req.body.vehicleId), r = cleanRecord(req.body), name = str(req.body.name, 120)
  if (!name) throw new RuleError('What was done? e.g. Brake pads replaced.')
  const rows = await tx(async c => {
    const { rows } = await c.query(
      `INSERT INTO fleet_service_records (tenant_id, vehicle_id, date, odometer, name, cost, vendor, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [u.tenantId, v.id, r.date, r.odometer, name, r.cost, r.vendor, r.notes, u.name ?? u.email])
    const b = await bookFleetCost(c, u.tenantId, `FLS-${rows[0].id}`, { date: r.date, amount: r.cost ?? 0, category: 'Service', paidFrom: req.body.paidFrom, label: `${v.reg_no} · ${name}${r.vendor ? ` · ${r.vendor}` : ''}` })
    return (await c.query('UPDATE fleet_service_records SET paid_from = $2, voucher_no = $3 WHERE id = $1 RETURNING *', [rows[0].id, b.paidFrom, b.voucherNo])).rows
  })
  if (r.odometer && r.odometer > v.odometer) await pool.query('UPDATE fleet_vehicles SET odometer = $2 WHERE id = $1', [v.id, r.odometer])
  res.status(201).json(toCamel(rows[0]))
})
router.delete('/service-records/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const rowCount = await tx(async c => {
    const { rowCount } = await c.query('DELETE FROM fleet_service_records WHERE id = $1 AND tenant_id = $2', [id, t])
    if (rowCount) await unbookFleetCost(c, t, `FLS-${id}`)   // its cost comes out of the books
    return rowCount
  })
  if (!rowCount) { res.status(404).json({ error: 'Record not found' }); return }
  res.json({ ok: true })
})

// ── Fuel & expenses ───────────────────────────────────────────────────────────
const CATEGORIES = ['Fuel', 'Repair', 'Toll', 'Parking', 'Fine', 'Insurance', 'Other']
function cleanExpense(b: Record<string, unknown>) {
  const category = str(b.category, 12)
  if (!CATEGORIES.includes(category)) throw new RuleError('Choose a category.')
  const amount = money(b.amount, 'Amount')
  if (!(amount > 0)) throw new RuleError('Enter the amount.')
  const litres = category === 'Fuel' && b.litres !== '' && b.litres != null ? money(b.litres, 'Litres') : null
  return { category, amount, litres, date: dateStr(b.date, 'Date')!, odometer: optInt(b.odometer, 'Odometer'), fullTank: category === 'Fuel' && !!b.fullTank,
    vendor: str(b.vendor, 120), notes: str(b.notes, 1000), tripId: Number(b.tripId) || null }
}
router.get('/expenses', async (req, res) => {
  const t = req.user!.tenantId, { from, to } = await range(t, req.query as Record<string, unknown>), vid = Number(req.query.vehicleId) || null
  const { rows } = await pool.query(
    `SELECT e.*, v.reg_no FROM fleet_expenses e JOIN fleet_vehicles v ON v.id = e.vehicle_id
      WHERE e.tenant_id = $1 AND e.date BETWEEN $2 AND $3 AND ($4::int IS NULL OR e.vehicle_id = $4) ORDER BY e.date DESC, e.id DESC LIMIT 2000`, [t, from, to, vid])
  res.json(rows.map(toCamel))
})
/** GET /expenses/payment-accounts — the cash and bank accounts a fleet cost can be paid from */
router.get('/expenses/payment-accounts', async (req, res) => { res.json(await cashBankAccounts(pool, req.user!.tenantId)) })
const expenseLabel = (regNo: string, e: { category: string; vendor: string; notes: string }) =>
  [`${regNo} · ${e.category}`, e.vendor, e.notes].filter(Boolean).join(' · ').slice(0, 300)
router.post('/expenses', WRITERS, async (req, res) => {
  const u = req.user!, v = await ownVehicle(u.tenantId, req.body.vehicleId), e = cleanExpense(req.body)
  const rows = await tx(async c => {
    const { rows } = await c.query(
      `INSERT INTO fleet_expenses (tenant_id, vehicle_id, trip_id, date, category, amount, litres, odometer, full_tank, vendor, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [u.tenantId, v.id, e.tripId, e.date, e.category, e.amount, e.litres, e.odometer, e.fullTank, e.vendor, e.notes, u.name ?? u.email])
    // In the books: DR the category's expense, CR the cash / bank account it was paid from
    const b = await bookFleetCost(c, u.tenantId, `FLX-${rows[0].id}`, { date: e.date, amount: e.amount, category: e.category, paidFrom: req.body.paidFrom, label: expenseLabel(v.reg_no, e) })
    return (await c.query('UPDATE fleet_expenses SET paid_from = $2, voucher_no = $3 WHERE id = $1 RETURNING *', [rows[0].id, b.paidFrom, b.voucherNo])).rows
  })
  if (e.odometer && e.odometer > v.odometer) await pool.query('UPDATE fleet_vehicles SET odometer = $2 WHERE id = $1', [v.id, e.odometer])
  res.status(201).json(toCamel({ ...rows[0], reg_no: v.reg_no }))
})
router.put('/expenses/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, v = await ownVehicle(t, req.body.vehicleId), e = cleanExpense(req.body), id = Number(req.params.id)
  const rows = await tx(async c => {
    const { rows } = await c.query(
      `UPDATE fleet_expenses SET vehicle_id=$3, date=$4, category=$5, amount=$6, litres=$7, odometer=$8, full_tank=$9, vendor=$10, notes=$11
        WHERE id = $1 AND tenant_id = $2 RETURNING *`, [id, t, v.id, e.date, e.category, e.amount, e.litres, e.odometer, e.fullTank, e.vendor, e.notes])
    if (!rows[0]) return rows
    // Booked again as it is now (the earlier booking reversed); paid from the account chosen, else as before
    const b = await bookFleetCost(c, t, `FLX-${id}`, { date: e.date, amount: e.amount, category: e.category, paidFrom: req.body.paidFrom ?? rows[0].paid_from, label: expenseLabel(v.reg_no, e) })
    return (await c.query('UPDATE fleet_expenses SET paid_from = $2, voucher_no = $3 WHERE id = $1 RETURNING *', [id, b.paidFrom, b.voucherNo])).rows
  })
  if (!rows[0]) { res.status(404).json({ error: 'Expense not found' }); return }
  res.json(toCamel({ ...rows[0], reg_no: v.reg_no }))
})
router.delete('/expenses/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const rowCount = await tx(async c => {
    const { rowCount } = await c.query('DELETE FROM fleet_expenses WHERE id = $1 AND tenant_id = $2', [id, t])
    if (rowCount) await unbookFleetCost(c, t, `FLX-${id}`)   // out of the books too
    return rowCount
  })
  if (!rowCount) { res.status(404).json({ error: 'Expense not found' }); return }
  res.json({ ok: true })
})

/**
 * Mileage between full-tank fills: km since the previous full tank ÷ litres added since then
 * (including the closing fill). Only fills with an odometer reading count.
 */
function mileage(fills: { odometer: number | null; litres: number | null; full_tank: boolean }[]): number | null {
  const list = fills.filter(f => f.odometer != null).sort((a, b) => a.odometer! - b.odometer!)
  let prevFull: number | null = null, litres = 0, km = 0, used = 0
  for (const f of list) {
    if (prevFull != null) litres += Number(f.litres) || 0
    if (f.full_tank) {
      if (prevFull != null && litres > 0 && f.odometer! > prevFull) { km += f.odometer! - prevFull; used += litres }
      prevFull = f.odometer; litres = 0
    }
  }
  return used > 0 ? Math.round((km / used) * 100) / 100 : null
}

/** Per vehicle for the range: fuel, other costs, km driven (trips), mileage, cost per km */
router.get('/expenses/summary', async (req, res) => {
  const t = req.user!.tenantId, { from, to, tz } = await range(t, req.query as Record<string, unknown>)
  const [{ rows: vehicles }, { rows: exp }, { rows: trips }, { rows: svc }] = await Promise.all([
    pool.query('SELECT id, reg_no, name, type FROM fleet_vehicles WHERE tenant_id = $1 ORDER BY reg_no', [t]),
    pool.query('SELECT vehicle_id, category, amount, litres, odometer, full_tank FROM fleet_expenses WHERE tenant_id = $1 AND date BETWEEN $2 AND $3', [t, from, to]),
    pool.query(`SELECT vehicle_id, SUM(CASE WHEN end_odometer IS NOT NULL AND start_odometer IS NOT NULL THEN end_odometer - start_odometer ELSE gps_km END)::float AS km
                  FROM fleet_trips WHERE tenant_id = $1 AND status = 'Completed' AND (ended_at AT TIME ZONE $4)::date BETWEEN $2 AND $3 GROUP BY vehicle_id`, [t, from, to, tz]),
    pool.query('SELECT vehicle_id, SUM(cost)::float AS cost FROM fleet_service_records WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 GROUP BY vehicle_id', [t, from, to]),
  ])
  res.json({ from, to, vehicles: vehicles.map(v => {
    const mine = exp.filter(e => e.vehicle_id === v.id)
    const fuel = mine.filter(e => e.category === 'Fuel')
    const fuelCost = fuel.reduce((s, e) => s + Number(e.amount), 0)
    const otherCost = mine.filter(e => e.category !== 'Fuel').reduce((s, e) => s + Number(e.amount), 0)
    const serviceCost = Number(svc.find(s => s.vehicle_id === v.id)?.cost ?? 0)
    const km = Number(trips.find(x => x.vehicle_id === v.id)?.km ?? 0)
    const total = fuelCost + otherCost + serviceCost
    return { vehicleId: v.id, regNo: v.reg_no, name: v.name, type: v.type,
      litres: Math.round(fuel.reduce((s, e) => s + (Number(e.litres) || 0), 0) * 100) / 100, fuelCost, otherCost, serviceCost, totalCost: total,
      km: Math.round(km * 10) / 10, kmpl: mileage(fuel), costPerKm: km > 0 ? Math.round((total / km) * 100) / 100 : null }
  }) })
})

// ── Geofences ─────────────────────────────────────────────────────────────────
function cleanZone(b: Record<string, unknown>) {
  const name = str(b.name, 80)
  if (!name) throw new RuleError('Zone name is required, e.g. Office yard.')
  const lat = Number(b.lat), lng = Number(b.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new RuleError('Enter the zone centre (latitude, longitude).')
  const radius = optInt(b.radiusM, 'Radius', 100_000) ?? 500
  if (radius < 50) throw new RuleError('Radius must be at least 50 m.')
  return { name, lat, lng, radius, enter: b.alertEnter === undefined ? true : !!b.alertEnter, exit: b.alertExit === undefined ? true : !!b.alertExit, active: b.active === undefined ? true : !!b.active }
}
router.get('/geofences', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM fleet_geofences WHERE tenant_id = $1 ORDER BY name', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
router.post('/geofences', WRITERS, async (req, res) => {
  const z = cleanZone(req.body)
  const { rows } = await pool.query(`INSERT INTO fleet_geofences (tenant_id, name, lat, lng, radius_m, alert_enter, alert_exit, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user!.tenantId, z.name, z.lat, z.lng, z.radius, z.enter, z.exit, z.active])
  res.status(201).json(toCamel(rows[0]))
})
router.put('/geofences/:id', WRITERS, async (req, res) => {
  const z = cleanZone(req.body)
  const { rows } = await pool.query(`UPDATE fleet_geofences SET name=$3, lat=$4, lng=$5, radius_m=$6, alert_enter=$7, alert_exit=$8, active=$9 WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    [Number(req.params.id), req.user!.tenantId, z.name, z.lat, z.lng, z.radius, z.enter, z.exit, z.active])
  if (!rows[0]) { res.status(404).json({ error: 'Zone not found' }); return }
  res.json(toCamel(rows[0]))
})
router.delete('/geofences/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rowCount } = await pool.query('DELETE FROM fleet_geofences WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!rowCount) { res.status(404).json({ error: 'Zone not found' }); return }
  await pool.query('UPDATE fleet_vehicles SET inside_geofences = array_remove(inside_geofences, $2) WHERE tenant_id = $1', [t, id])
  res.json({ ok: true })
})

// ── Alerts ────────────────────────────────────────────────────────────────────
router.get('/alerts', async (req, res) => {
  const t = req.user!.tenantId, all = req.query.all === '1'
  const [{ rows: alerts }, { rows: s }] = await Promise.all([
    pool.query(`SELECT a.*, v.reg_no FROM fleet_alerts a LEFT JOIN fleet_vehicles v ON v.id = a.vehicle_id
                 WHERE a.tenant_id = $1 ${all ? '' : 'AND a.acknowledged_at IS NULL'} ORDER BY a.created_at DESC LIMIT 300`, [t]),
    pool.query('SELECT no_gps_minutes FROM fleet_settings WHERE tenant_id = $1', [t]),
  ])
  const minutes = Number(s[0]?.no_gps_minutes ?? 15)
  // Vehicles on a running trip that have gone quiet (derived, not stored)
  const { rows: silent } = await pool.query(
    `SELECT v.id AS vehicle_id, v.reg_no, v.last_seen, t.trip_no FROM fleet_vehicles v
       JOIN fleet_trips t ON t.vehicle_id = v.id AND t.status = 'Started'
      WHERE v.tenant_id = $1 AND (v.last_seen IS NULL OR v.last_seen < NOW() - make_interval(mins => $2))`, [t, minutes])
  res.json({ alerts: alerts.map(toCamel), noGps: silent.map(toCamel), noGpsMinutes: minutes })
})
router.post('/alerts/:id/ack', WRITERS, async (req, res) => {
  const { rowCount } = await pool.query('UPDATE fleet_alerts SET acknowledged_at = NOW(), acknowledged_by = $3 WHERE id = $1 AND tenant_id = $2 AND acknowledged_at IS NULL',
    [Number(req.params.id), req.user!.tenantId, req.user!.name ?? req.user!.email])
  res.json({ ok: true, updated: rowCount })
})
router.post('/alerts/ack-all', WRITERS, async (req, res) => {
  const { rowCount } = await pool.query('UPDATE fleet_alerts SET acknowledged_at = NOW(), acknowledged_by = $2 WHERE tenant_id = $1 AND acknowledged_at IS NULL',
    [req.user!.tenantId, req.user!.name ?? req.user!.email])
  res.json({ ok: true, updated: rowCount })
})

// ── Reports ───────────────────────────────────────────────────────────────────
/** Utilisation per vehicle and per driver for trips completed in the range */
router.get('/reports', async (req, res) => {
  const t = req.user!.tenantId, { from, to, tz } = await range(t, req.query as Record<string, unknown>)
  const km = `CASE WHEN tr.end_odometer IS NOT NULL AND tr.start_odometer IS NOT NULL THEN tr.end_odometer - tr.start_odometer ELSE tr.gps_km END`
  const hours = `EXTRACT(EPOCH FROM (tr.ended_at - tr.started_at)) / 3600`
  const [{ rows: veh }, { rows: drv }, { rows: rev }, { rows: pay }, { rows: exp }, { rows: svc }, { rows: alerts }] = await Promise.all([
    pool.query(`SELECT v.id, v.reg_no, v.name, v.type, COUNT(tr.id)::int AS trips, COALESCE(SUM(${km}),0)::float AS km, COALESCE(SUM(${hours}),0)::float AS hours
                  FROM fleet_vehicles v LEFT JOIN fleet_trips tr ON tr.vehicle_id = v.id AND tr.status = 'Completed' AND (tr.ended_at AT TIME ZONE $4)::date BETWEEN $2 AND $3
                 WHERE v.tenant_id = $1 GROUP BY v.id ORDER BY v.reg_no`, [t, from, to, tz]),
    pool.query(`SELECT d.id, d.name, COUNT(tr.id)::int AS trips, COALESCE(SUM(${km}),0)::float AS km, COALESCE(SUM(${hours}),0)::float AS hours
                  FROM fleet_drivers d LEFT JOIN fleet_trips tr ON tr.driver_id = d.id AND tr.status = 'Completed' AND (tr.ended_at AT TIME ZONE $4)::date BETWEEN $2 AND $3
                 WHERE d.tenant_id = $1 GROUP BY d.id ORDER BY d.name`, [t, from, to, tz]),
    pool.query(`SELECT vehicle_id, SUM(final_total)::float AS revenue FROM travel_bookings WHERE tenant_id = $1 AND status = 'Completed' AND (start_at AT TIME ZONE $4)::date BETWEEN $2 AND $3 GROUP BY vehicle_id`, [t, from, to, tz]),
    pool.query(`SELECT driver_id, SUM(driver_payout)::float AS payout, SUM(final_total)::float AS revenue FROM travel_bookings WHERE tenant_id = $1 AND status = 'Completed' AND (start_at AT TIME ZONE $4)::date BETWEEN $2 AND $3 GROUP BY driver_id`, [t, from, to, tz]),
    pool.query('SELECT vehicle_id, SUM(amount)::float AS cost FROM fleet_expenses WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 GROUP BY vehicle_id', [t, from, to]),
    pool.query('SELECT vehicle_id, SUM(cost)::float AS cost FROM fleet_service_records WHERE tenant_id = $1 AND date BETWEEN $2 AND $3 GROUP BY vehicle_id', [t, from, to]),
    pool.query(`SELECT driver_id, COUNT(*) FILTER (WHERE kind = 'overspeed')::int AS overspeed FROM fleet_alerts WHERE tenant_id = $1 AND (created_at AT TIME ZONE $4)::date BETWEEN $2 AND $3 GROUP BY driver_id`, [t, from, to, tz]),
  ])
  const r1 = (n: number) => Math.round(n * 10) / 10
  res.json({
    from, to,
    vehicles: veh.map(v => {
      const cost = Number(exp.find(e => e.vehicle_id === v.id)?.cost ?? 0) + Number(svc.find(s => s.vehicle_id === v.id)?.cost ?? 0)
      const revenue = Number(rev.find(r => r.vehicle_id === v.id)?.revenue ?? 0)
      return { id: v.id, regNo: v.reg_no, name: v.name, type: v.type, trips: v.trips, km: r1(v.km), hours: r1(v.hours), revenue, cost,
        profit: revenue - cost, costPerKm: v.km > 0 ? Math.round((cost / v.km) * 100) / 100 : null, revenuePerKm: v.km > 0 ? Math.round((revenue / v.km) * 100) / 100 : null }
    }),
    drivers: drv.map(d => ({ id: d.id, name: d.name, trips: d.trips, km: r1(d.km), hours: r1(d.hours),
      revenue: Number(pay.find(p => p.driver_id === d.id)?.revenue ?? 0), payout: Number(pay.find(p => p.driver_id === d.id)?.payout ?? 0),
      overspeed: Number(alerts.find(a => a.driver_id === d.id)?.overspeed ?? 0) })),
  })
})

export default router
