/**
 * Tours & Travel extension  (/api/travel)  — module key "travel"
 *
 *   /tariffs                     price plans (local / outstation / transfer / daily)
 *   /quote                       fare for a plan + trip details (estimate preview)
 *   /bookings                    cab bookings: Enquiry → Confirmed → Assigned (fleet trip) → Completed | Cancelled
 *   /packages, /package-bookings tour packages with itineraries, and their bookings
 *   /bus-routes, /bus-trips      routes, departures, seat map and tickets
 *   /coupons                     discount coupons (cab / tour / bus)
 *   /availability                vehicle & driver timeline, and clash check before assigning
 *   …/invoice                    sales invoice for a completed booking (lib/travelBilling.ts)
 *
 * Fares always come from lib/travelFare.ts. A booking keeps a copy of its price plan, so later
 * changes to the plan don't change its bill. Assigning a cab creates a Fleet trip when the
 * Fleet & Vehicle Tracking extension is installed.
 */
import { Router, type RequestHandler } from 'express'
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo } from '../lib/sales-rules.js'
import { calculateFare, discountOn, type Tariff, type PlanType, type Discount } from '../lib/travelFare.js'
import { couponDiscount, useCoupon, manualDiscount, invoiceBooking, clashes, driverPayout, type CouponScope } from '../lib/travelBilling.js'
import { round2 } from '../lib/sales-effects.js'
import { sqlDate } from '../lib/sales-rules.js'
import { dayIn, tenantTimeZone, tenantToday } from '../lib/tenantTime.js'

const router = Router()
router.use(authenticate)

const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'travel'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'Tours & Travel is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')

const PLAN_TYPES: PlanType[] = ['local', 'outstation', 'transfer', 'daily']
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const money = (v: unknown, label: string, max = 10_000_000) => {
  const x = Math.round((Number(v) || 0) * 100) / 100
  if (x < 0 || x > max) throw new RuleError(`${label} is not valid.`)
  return x
}
const int = (v: unknown, min: number, max: number, label: string) => {
  const x = Math.round(Number(v))
  if (!Number.isFinite(x) || x < min || x > max) throw new RuleError(`${label} must be between ${min} and ${max}.`)
  return x
}
const when = (v: unknown, label: string, required = true): Date | null => {
  const s = str(v, 40)
  if (!s) { if (required) throw new RuleError(`${label} is required.`); return null }
  const d = new Date(s)
  if (isNaN(d.getTime())) throw new RuleError(`${label} is not valid.`)
  return d
}
const isDuplicate = (e: unknown) => (e as { code?: string }).code === '23505'
async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e }
  finally { c.release() }
}
const timeZone = (t: number) => tenantTimeZone(pool, t)
/** Discount chosen on a form: a coupon code, else a manual % / flat discount */
async function formDiscount(t: number, b: Record<string, unknown>, scope: CouponScope, gross: number, on: string): Promise<(Discount & { code?: string; id?: number }) | null> {
  const code = str(b.couponCode, 30)
  if (code) return couponDiscount(pool, t, code, scope, gross, on)
  return manualDiscount(b)
}
async function fleetInstalled(t: number) {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'vehicle'`, [t])
  return !!rows[0]?.enabled
}

// ── Price plans ───────────────────────────────────────────────────────────────
function cleanTariff(b: Record<string, unknown>) {
  const name = str(b.name, 100)
  if (!name) throw new RuleError('Plan name is required.')
  const planType = str(b.planType, 12) as PlanType
  if (!PLAN_TYPES.includes(planType)) throw new RuleError('Choose a plan type.')
  return {
    name, planType, vehicleType: str(b.vehicleType, 30) || 'Car',
    baseFare: money(b.baseFare, 'Base fare'), includedKm: money(b.includedKm, 'Included km'), includedHours: money(b.includedHours, 'Included hours', 720),
    perKm: money(b.perKm, 'Rate per km', 100_000), perHour: money(b.perHour, 'Rate per hour', 100_000), minKmPerDay: money(b.minKmPerDay, 'Minimum km per day', 5000),
    driverAllowance: money(b.driverAllowance, 'Driver allowance', 100_000), nightCharge: money(b.nightCharge, 'Night charge', 100_000),
    gstPct: money(b.gstPct ?? 5, 'GST %', 28), active: b.active === undefined ? true : !!b.active, notes: str(b.notes, 1000),
  }
}
const tariffCols = 'name, plan_type, vehicle_type, base_fare, included_km, included_hours, per_km, per_hour, min_km_per_day, driver_allowance, night_charge, gst_pct, active, notes'
const tariffVals = (x: ReturnType<typeof cleanTariff>) => [x.name, x.planType, x.vehicleType, x.baseFare, x.includedKm, x.includedHours, x.perKm, x.perHour, x.minKmPerDay, x.driverAllowance, x.nightCharge, x.gstPct, x.active, x.notes]
const asTariff = (r: Record<string, unknown>): Tariff => ({
  name: String(r.name), plan_type: r.plan_type as PlanType, base_fare: Number(r.base_fare), included_km: Number(r.included_km), included_hours: Number(r.included_hours),
  per_km: Number(r.per_km), per_hour: Number(r.per_hour), min_km_per_day: Number(r.min_km_per_day), driver_allowance: Number(r.driver_allowance),
  night_charge: Number(r.night_charge), gst_pct: Number(r.gst_pct),
})

router.get('/tariffs', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM travel_tariffs WHERE tenant_id = $1 ORDER BY active DESC, plan_type, name', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
router.post('/tariffs', WRITERS, async (req, res) => {
  const x = cleanTariff(req.body)
  const { rows } = await pool.query(`INSERT INTO travel_tariffs (tenant_id, ${tariffCols}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`, [req.user!.tenantId, ...tariffVals(x)])
  res.status(201).json(toCamel(rows[0]))
})
router.put('/tariffs/:id', WRITERS, async (req, res) => {
  const x = cleanTariff(req.body)
  const sets = tariffCols.split(', ').map((c, i) => `${c} = $${i + 3}`).join(', ')
  const { rows } = await pool.query(`UPDATE travel_tariffs SET ${sets} WHERE id = $1 AND tenant_id = $2 RETURNING *`, [Number(req.params.id), req.user!.tenantId, ...tariffVals(x)])
  if (!rows[0]) { res.status(404).json({ error: 'Price plan not found' }); return }
  res.json(toCamel(rows[0]))
})
router.delete('/tariffs/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: used } = await pool.query('SELECT 1 FROM travel_bookings WHERE tariff_id = $1 AND tenant_id = $2 LIMIT 1', [id, t])
  if (used.length) throw new RuleError('This plan is used by bookings — switch it off (inactive) instead of deleting it.')
  const { rowCount } = await pool.query('DELETE FROM travel_tariffs WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!rowCount) { res.status(404).json({ error: 'Price plan not found' }); return }
  res.json({ ok: true })
})

/** POST /quote { tariffId, startAt, endAt?, km, hours?, tolls?, parking? } — fare preview */
router.post('/quote', async (req, res) => {
  const t = req.user!.tenantId, b = req.body as Record<string, unknown>
  const { rows } = await pool.query('SELECT * FROM travel_tariffs WHERE id = $1 AND tenant_id = $2', [Number(b.tariffId), t])
  if (!rows[0]) throw new RuleError('Choose a price plan.')
  const startAt = when(b.startAt, 'Pickup time')!
  const input = { startAt, endAt: when(b.endAt, 'Return time', false), km: Number(b.km) || 0, hours: Number(b.hours) || 0, tolls: Number(b.tolls) || 0, parking: Number(b.parking) || 0, timeZone: await timeZone(t) }
  const gross = calculateFare(asTariff(rows[0]), input).gross
  const discount = await formDiscount(t, b, 'cab', gross, dayIn(startAt, await timeZone(t)))
  res.json(calculateFare(asTariff(rows[0]), { ...input, discount }))
})

// ── Cab bookings ──────────────────────────────────────────────────────────────
async function cleanBooking(t: number, b: Record<string, unknown>) {
  const customerName = str(b.customerName, 120)
  if (!customerName) throw new RuleError('Customer name is required.')
  const pickup = str(b.pickup, 200)
  if (!pickup) throw new RuleError('Pickup location is required.')
  const { rows } = await pool.query('SELECT * FROM travel_tariffs WHERE id = $1 AND tenant_id = $2', [Number(b.tariffId), t])
  if (!rows[0]) throw new RuleError('Choose a price plan.')
  const startAt = when(b.startAt, 'Pickup time')!
  const endAt = when(b.endAt, 'Return time', false)
  if (endAt && endAt <= startAt) throw new RuleError('Return time must be after the pickup time.')
  const estKm = money(b.estKm, 'Estimated km', 100_000), estHours = money(b.estHours, 'Estimated hours', 2000)
  const tariff = rows[0]
  const fareIn = { startAt, endAt, km: estKm, hours: estHours, timeZone: await timeZone(t) }
  const discount = await formDiscount(t, b, 'cab', calculateFare(asTariff(tariff), fareIn).gross, dayIn(startAt, fareIn.timeZone))
  const fare = calculateFare(asTariff(tariff), { ...fareIn, discount })
  return {
    customerName, pickup, startAt, endAt, estKm, estHours, tariff, fare, discount,
    customerPhone: str(b.customerPhone, 20), customerEmail: str(b.customerEmail, 160), dropoff: str(b.dropoff, 200),
    advance: money(b.advance, 'Advance'), notes: str(b.notes, 1000),
  }
}

const BOOKING_SELECT = `SELECT b.*, v.reg_no AS vehicle_reg, d.name AS driver_name, ft.trip_no AS fleet_trip_no, ft.status AS fleet_trip_status
  FROM travel_bookings b LEFT JOIN fleet_vehicles v ON v.id = b.vehicle_id LEFT JOIN fleet_drivers d ON d.id = b.driver_id
  LEFT JOIN fleet_trips ft ON ft.id = b.fleet_trip_id`

router.get('/bookings', async (req, res) => {
  const { rows } = await pool.query(`${BOOKING_SELECT} WHERE b.tenant_id = $1 ORDER BY b.start_at DESC LIMIT 2000`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

router.post('/bookings', WRITERS, async (req, res) => {
  const u = req.user!, x = await cleanBooking(u.tenantId, req.body)
  const status = (req.body as { status?: string }).status === 'Confirmed' ? 'Confirmed' : 'Enquiry'
  const row = await tx(async c => {
    const no = await nextDocNo(c, 'travel_bookings', 'booking_no', u.tenantId, null, 'BK-')
    const { rows } = await c.query(
      `INSERT INTO travel_bookings (tenant_id, booking_no, customer_name, customer_phone, customer_email, tariff_id, tariff_name, plan_type, vehicle_type,
         pickup, dropoff, start_at, end_at, est_km, est_hours, estimate, estimated_total, advance, status, notes, created_by, discount_type, discount_value, coupon_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING id`,
      [u.tenantId, no, x.customerName, x.customerPhone, x.customerEmail, x.tariff.id, x.tariff.name, x.tariff.plan_type, x.tariff.vehicle_type,
        x.pickup, x.dropoff, x.startAt, x.endAt, x.estKm, x.estHours, JSON.stringify({ tariff: x.tariff, fare: x.fare, discount: x.discount }), x.fare.total, x.advance, status, x.notes, u.name ?? u.email,
        x.discount?.type ?? 'none', x.discount?.value ?? 0, x.discount?.code ?? ''])
    if (x.discount?.id) await useCoupon(c, x.discount.id)
    return rows[0].id
  })
  const { rows } = await pool.query(`${BOOKING_SELECT} WHERE b.id = $1`, [row])
  res.status(201).json(toCamel(rows[0]))
})

router.put('/bookings/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id), x = await cleanBooking(t, req.body)
  const { rows: before } = await pool.query('SELECT coupon_code FROM travel_bookings WHERE id = $1 AND tenant_id = $2', [id, t])
  const { rows: upd } = await pool.query(
    `UPDATE travel_bookings SET customer_name=$3, customer_phone=$4, customer_email=$5, tariff_id=$6, tariff_name=$7, plan_type=$8, vehicle_type=$9,
       pickup=$10, dropoff=$11, start_at=$12, end_at=$13, est_km=$14, est_hours=$15, estimate=$16, estimated_total=$17, advance=$18, notes=$19,
       discount_type=$20, discount_value=$21, coupon_code=$22
     WHERE id = $1 AND tenant_id = $2 AND status IN ('Enquiry','Confirmed') RETURNING id`,
    [id, t, x.customerName, x.customerPhone, x.customerEmail, x.tariff.id, x.tariff.name, x.tariff.plan_type, x.tariff.vehicle_type,
      x.pickup, x.dropoff, x.startAt, x.endAt, x.estKm, x.estHours, JSON.stringify({ tariff: x.tariff, fare: x.fare, discount: x.discount }), x.fare.total, x.advance, x.notes,
      x.discount?.type ?? 'none', x.discount?.value ?? 0, x.discount?.code ?? ''])
  if (!upd[0]) throw new RuleError('Only enquiries and confirmed bookings can be edited.')
  if (x.discount?.id && String(before[0]?.coupon_code ?? '').toUpperCase() !== String(x.discount.code).toUpperCase()) await useCoupon(pool, x.discount.id)
  const { rows } = await pool.query(`${BOOKING_SELECT} WHERE b.id = $1`, [id])
  res.json(toCamel(rows[0]))
})

router.post('/bookings/:id/confirm', WRITERS, async (req, res) => {
  const { rows } = await pool.query(`UPDATE travel_bookings SET status = 'Confirmed' WHERE id = $1 AND tenant_id = $2 AND status = 'Enquiry' RETURNING id`, [Number(req.params.id), req.user!.tenantId])
  if (!rows[0]) throw new RuleError('Only enquiries can be confirmed.')
  res.json({ ok: true })
})

/** Assign a vehicle (and driver) — creates or updates the booking's Fleet trip */
router.post('/bookings/:id/assign', WRITERS, async (req, res) => {
  const u = req.user!, id = Number(req.params.id), b = req.body as Record<string, unknown>
  if (!(await fleetInstalled(u.tenantId))) throw new RuleError('Install Fleet & Vehicle Tracking to assign vehicles and drivers.')
  const vehicleId = Number(b.vehicleId) || 0, driverId = Number(b.driverId) || null
  await tx(async c => {
    const { rows } = await c.query('SELECT * FROM travel_bookings WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, u.tenantId])
    const bk = rows[0]
    if (!bk) throw Object.assign(new RuleError('Booking not found.'), { status: 404 })
    if (!['Enquiry', 'Confirmed', 'Assigned'].includes(bk.status)) throw new RuleError(`A ${bk.status.toLowerCase()} booking can't be assigned.`)
    const { rows: v } = await c.query('SELECT status FROM fleet_vehicles WHERE id = $1 AND tenant_id = $2', [vehicleId, u.tenantId])
    if (!v[0]) throw new RuleError('Choose a vehicle.')
    if (v[0].status === 'Inactive' || v[0].status === 'Maintenance') throw new RuleError(`That vehicle is ${v[0].status.toLowerCase()}.`)
    if (driverId) {
      const { rows: d } = await c.query('SELECT status FROM fleet_drivers WHERE id = $1 AND tenant_id = $2', [driverId, u.tenantId])
      if (!d[0] || d[0].status === 'Inactive') throw new RuleError('That driver is not available.')
    }
    if (!b.force) {
      const from = new Date(bk.start_at), to = bk.end_at ? new Date(bk.end_at) : new Date(from.getTime() + Math.max(4, Number(bk.est_hours) || 0) * 3_600_000)
      const found = await clashes(c, u.tenantId, { vehicleId, driverId, from, to, bookingId: id, tripId: bk.fleet_trip_id })
      if (found.length) {
        const f = found[0]
        throw new RuleError(`The ${f.who} is already on ${f.ref} (${f.label}) at that time${found.length > 1 ? ` and ${found.length - 1} more` : ''} — choose another or assign anyway.`)
      }
    }
    let tripId = bk.fleet_trip_id
    if (tripId) {
      const { rows: tr } = await c.query('SELECT status FROM fleet_trips WHERE id = $1', [tripId])
      if (tr[0] && tr[0].status !== 'Scheduled') throw new RuleError(`The trip has already ${tr[0].status === 'Started' ? 'started' : 'ended'} — the vehicle can't be changed now.`)
      if (tr[0]) await c.query('UPDATE fleet_trips SET vehicle_id = $2, driver_id = $3 WHERE id = $1', [tripId, vehicleId, driverId])
      else tripId = null
    }
    if (!tripId) {
      const tripNo = await nextDocNo(c, 'fleet_trips', 'trip_no', u.tenantId, null, 'TRP-')
      const { rows: tr } = await c.query(
        `INSERT INTO fleet_trips (tenant_id, trip_no, vehicle_id, driver_id, customer_name, customer_phone, pickup, dropoff, scheduled_at, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [u.tenantId, tripNo, vehicleId, driverId, bk.customer_name, bk.customer_phone, bk.pickup, bk.dropoff, bk.start_at, `Booking ${bk.booking_no}`, u.name ?? u.email])
      tripId = tr[0].id
    }
    await c.query(`UPDATE travel_bookings SET status = 'Assigned', vehicle_id = $2, driver_id = $3, fleet_trip_id = $4 WHERE id = $1`, [id, vehicleId, driverId, tripId])
  })
  const { rows } = await pool.query(`${BOOKING_SELECT} WHERE b.id = $1`, [id])
  res.json(toCamel(rows[0]))
})

/** What the Fleet trip recorded — to pre-fill the final bill */
router.get('/bookings/:id/actuals', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT t.status, t.start_odometer, t.end_odometer, t.gps_km, t.started_at, t.ended_at FROM travel_bookings b JOIN fleet_trips t ON t.id = b.fleet_trip_id
      WHERE b.id = $1 AND b.tenant_id = $2`, [Number(req.params.id), req.user!.tenantId])
  const t = rows[0]
  if (!t) { res.json({ km: null, hours: null, tripStatus: null }); return }
  const km = t.end_odometer != null && t.start_odometer != null ? t.end_odometer - t.start_odometer : Number(t.gps_km) || null
  const hours = t.started_at && t.ended_at ? Math.round((new Date(t.ended_at).getTime() - new Date(t.started_at).getTime()) / 36_000) / 100 : null
  res.json({ km, hours, startedAt: t.started_at, endedAt: t.ended_at, tripStatus: t.status })
})

/** Complete with actuals → final fare (uses the plan as it was when booked) */
router.post('/bookings/:id/complete', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id), b = req.body as Record<string, unknown>
  const { rows } = await pool.query('SELECT * FROM travel_bookings WHERE id = $1 AND tenant_id = $2', [id, t])
  const bk = rows[0]
  if (!bk) { res.status(404).json({ error: 'Booking not found' }); return }
  if (!['Confirmed', 'Assigned'].includes(bk.status)) throw new RuleError('Only confirmed or assigned bookings can be completed.')
  const actualKm = money(b.actualKm, 'Actual km', 100_000)
  const actualHours = money(b.actualHours, 'Actual hours', 2000)
  const startAt = when(b.startedAt, 'Start time', false) ?? new Date(bk.start_at)
  const endAt = when(b.endedAt, 'End time', false) ?? (bk.end_at ? new Date(bk.end_at) : null)
  const tariff = (bk.estimate?.tariff ?? null) as Record<string, unknown> | null
  if (!tariff) throw new RuleError('The price plan of this booking is missing.')
  const discount = (bk.estimate?.discount ?? null) as Discount | null
  const fare = calculateFare(asTariff(tariff), { startAt, endAt, km: actualKm, hours: actualHours, tolls: money(b.tolls, 'Tolls'), parking: money(b.parking, 'Parking'), timeZone: await timeZone(t), discount })
  const { rows: drv } = bk.driver_id ? await pool.query('SELECT pay_type, pay_rate FROM fleet_drivers WHERE id = $1', [bk.driver_id]) : { rows: [] }
  const payout = driverPayout(drv[0], fare)
  await pool.query(
    `UPDATE travel_bookings SET status = 'Completed', actual_km = $2, actual_hours = $3, tolls = $4, parking = $5, final = $6, final_total = $7, driver_payout = $8 WHERE id = $1`,
    [id, actualKm, actualHours, fare.tolls, fare.parking, JSON.stringify(fare), fare.total, payout])
  const { rows: out } = await pool.query(`${BOOKING_SELECT} WHERE b.id = $1`, [id])
  res.json(toCamel(out[0]))
})

router.post('/bookings/:id/cancel', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id), reason = str((req.body as { reason?: unknown }).reason, 300)
  if (!reason) throw new RuleError('Give a reason for cancelling.')
  const charge = money((req.body as { cancelCharge?: unknown }).cancelCharge, 'Cancellation charge')
  await tx(async c => {
    const { rows } = await c.query(
      `UPDATE travel_bookings SET status = 'Cancelled', notes = TRIM(BOTH E'\\n' FROM notes || E'\\nCancelled: ' || $3),
              cancel_charge = $4, refund_amount = GREATEST(advance - $4, 0)
        WHERE id = $1 AND tenant_id = $2 AND status IN ('Enquiry','Confirmed','Assigned') RETURNING fleet_trip_id`, [id, t, reason, charge])
    if (!rows[0]) throw new RuleError('Only open bookings can be cancelled.')
    // A trip that hasn't started goes with it
    if (rows[0].fleet_trip_id) {
      await c.query(`UPDATE fleet_trips SET status = 'Cancelled', notes = TRIM(BOTH E'\\n' FROM notes || E'\\nBooking cancelled: ' || $2)
                      WHERE id = $1 AND status = 'Scheduled'`, [rows[0].fleet_trip_id, reason])
    }
  })
  res.json({ ok: true })
})

/** Bill a completed booking (or the charge of a cancelled one) as a sales invoice */
router.post('/bookings/:id/invoice', WRITERS, async (req, res) => {
  const u = req.user!, id = Number(req.params.id)
  const out = await tx(async c => {
    const { rows } = await c.query('SELECT * FROM travel_bookings WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, u.tenantId])
    const bk = rows[0]
    if (!bk) throw Object.assign(new RuleError('Booking not found.'), { status: 404 })
    if (bk.invoice_no) throw new RuleError(`Already billed on invoice ${bk.invoice_no}.`)
    const gstPct = Number(bk.estimate?.tariff?.gst_pct ?? 0)
    let lines, advance = Number(bk.advance)
    if (bk.status === 'Completed') {
      const fare = bk.final ?? {}
      const extras = round2(Number(fare.tolls ?? 0) + Number(fare.parking ?? 0))
      const km = fare.km ? ` · ${fare.km} km` : ''
      lines = [
        { productName: `Cab hire ${bk.booking_no} — ${bk.tariff_name}${bk.vehicle_type ? ` (${bk.vehicle_type})` : ''}${km}`, qty: 1, unitPrice: Number(fare.taxable ?? bk.final_total), taxPct: gstPct, unit: 'Trip' },
        { productName: 'Tolls & parking (at actuals)', qty: 1, unitPrice: extras, taxPct: 0 },
      ]
    } else if (bk.status === 'Cancelled' && Number(bk.cancel_charge) > 0) {
      lines = [{ productName: `Cancellation charge — ${bk.booking_no}`, qty: 1, unitPrice: Number(bk.cancel_charge), taxPct: 0 }]
      advance = Math.min(advance, Number(bk.cancel_charge))
    } else throw new RuleError('Only completed bookings, or cancelled ones with a cancellation charge, can be billed.')
    const inv = await invoiceBooking(c, u.tenantId, {
      customer: { name: bk.customer_name, phone: bk.customer_phone, email: bk.customer_email }, date: await tenantToday(c, u.tenantId), lines, advance,
      notes: `Booking ${bk.booking_no} · ${bk.pickup}${bk.dropoff ? ` → ${bk.dropoff}` : ''}`, by: u.name ?? u.email,
    })
    await c.query('UPDATE travel_bookings SET invoice_id = $2, invoice_no = $3 WHERE id = $1', [id, inv.id, inv.sinvNo])
    return inv
  })
  res.json(out)
})

// ── Tour packages ─────────────────────────────────────────────────────────────
function cleanPackage(b: Record<string, unknown>) {
  const code = str(b.code, 20).toUpperCase()
  if (!/^[A-Z0-9_-]{2,20}$/.test(code)) throw new RuleError('Package code: 2–20 letters, numbers, - or _.')
  const name = str(b.name, 120)
  if (!name) throw new RuleError('Package name is required.')
  const days = int(b.days, 1, 60, 'Days')
  const nights = int(b.nights ?? Math.max(0, days - 1), 0, 60, 'Nights')
  const itinerary = (Array.isArray(b.itinerary) ? b.itinerary : []).slice(0, 60).map((d, i) => {
    const o = (d ?? {}) as Record<string, unknown>
    return { day: i + 1, title: str(o.title, 120), details: str(o.details, 2000) }
  }).filter(d => d.title || d.details)
  return {
    code, name, days, nights, itinerary, destination: str(b.destination, 120),
    priceAdult: money(b.priceAdult, 'Adult price'), priceChild: money(b.priceChild, 'Child price'), gstPct: money(b.gstPct ?? 5, 'GST %', 28),
    inclusions: str(b.inclusions, 3000), exclusions: str(b.exclusions, 3000), active: b.active === undefined ? true : !!b.active,
  }
}
router.get('/packages', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM travel_packages WHERE tenant_id = $1 ORDER BY active DESC, name', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
router.post('/packages', WRITERS, async (req, res) => {
  const x = cleanPackage(req.body)
  try {
    const { rows } = await pool.query(
      `INSERT INTO travel_packages (tenant_id, code, name, destination, days, nights, price_adult, price_child, gst_pct, inclusions, exclusions, itinerary, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [req.user!.tenantId, x.code, x.name, x.destination, x.days, x.nights, x.priceAdult, x.priceChild, x.gstPct, x.inclusions, x.exclusions, JSON.stringify(x.itinerary), x.active])
    res.status(201).json(toCamel(rows[0]))
  } catch (e) { if (isDuplicate(e)) throw new RuleError(`Package code ${x.code} is already used.`); throw e }
})
router.put('/packages/:id', WRITERS, async (req, res) => {
  const x = cleanPackage(req.body)
  try {
    const { rows } = await pool.query(
      `UPDATE travel_packages SET code=$3, name=$4, destination=$5, days=$6, nights=$7, price_adult=$8, price_child=$9, gst_pct=$10, inclusions=$11, exclusions=$12, itinerary=$13, active=$14
        WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [Number(req.params.id), req.user!.tenantId, x.code, x.name, x.destination, x.days, x.nights, x.priceAdult, x.priceChild, x.gstPct, x.inclusions, x.exclusions, JSON.stringify(x.itinerary), x.active])
    if (!rows[0]) { res.status(404).json({ error: 'Package not found' }); return }
    res.json(toCamel(rows[0]))
  } catch (e) { if (isDuplicate(e)) throw new RuleError(`Package code ${x.code} is already used.`); throw e }
})
router.delete('/packages/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: used } = await pool.query('SELECT 1 FROM travel_package_bookings WHERE package_id = $1 AND tenant_id = $2 LIMIT 1', [id, t])
  if (used.length) throw new RuleError('This package has bookings — switch it off (inactive) instead of deleting it.')
  const { rowCount } = await pool.query('DELETE FROM travel_packages WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!rowCount) { res.status(404).json({ error: 'Package not found' }); return }
  res.json({ ok: true })
})

router.get('/package-bookings', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM travel_package_bookings WHERE tenant_id = $1 ORDER BY travel_date DESC, id DESC LIMIT 2000', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
router.post('/package-bookings', WRITERS, async (req, res) => {
  const u = req.user!, b = req.body as Record<string, unknown>
  const { rows: p } = await pool.query('SELECT * FROM travel_packages WHERE id = $1 AND tenant_id = $2 AND active', [Number(b.packageId), u.tenantId])
  if (!p[0]) throw new RuleError('Choose an active package.')
  const customerName = str(b.customerName, 120)
  if (!customerName) throw new RuleError('Customer name is required.')
  const travelDate = str(b.travelDate, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(travelDate)) throw new RuleError('Travel date is required.')
  const adults = int(b.adults ?? 1, 1, 500, 'Adults'), children = int(b.children ?? 0, 0, 500, 'Children')
  const pa = Number(p[0].price_adult), pc = Number(p[0].price_child), gstPct = Number(p[0].gst_pct)
  const subtotal = Math.round((adults * pa + children * pc) * 100) / 100
  const discount = await formDiscount(u.tenantId, b, 'tour', subtotal, travelDate)
  const discountAmount = discountOn(subtotal, discount)
  const gst = Math.round((subtotal - discountAmount) * gstPct) / 100
  const status = b.status === 'Confirmed' ? 'Confirmed' : 'Enquiry'
  const id = await tx(async c => {
    const no = await nextDocNo(c, 'travel_package_bookings', 'booking_no', u.tenantId, null, 'TB-')
    const { rows } = await c.query(
      `INSERT INTO travel_package_bookings (tenant_id, booking_no, package_id, package_name, customer_name, customer_phone, customer_email, travel_date,
         adults, children, price_adult, price_child, subtotal, gst_amount, total, advance, status, notes, created_by, discount_amount, coupon_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      [u.tenantId, no, p[0].id, p[0].name, customerName, str(b.customerPhone, 20), str(b.customerEmail, 160), travelDate,
        adults, children, pa, pc, subtotal, gst, round2(subtotal - discountAmount + gst), money(b.advance, 'Advance'), status, str(b.notes, 1000), u.name ?? u.email,
        discountAmount, discount?.code ?? ''])
    if (discount?.id) await useCoupon(c, discount.id)
    return rows[0].id
  })
  const { rows } = await pool.query('SELECT * FROM travel_package_bookings WHERE id = $1', [id])
  res.status(201).json(toCamel(rows[0]))
})
router.post('/package-bookings/:id/status', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as { status?: string; reason?: string; advance?: unknown; cancelCharge?: unknown }
  const next = String(b.status ?? '')
  const allowed: Record<string, string[]> = { Confirmed: ['Enquiry'], Completed: ['Confirmed'], Cancelled: ['Enquiry', 'Confirmed'] }
  if (!allowed[next]) throw new RuleError('Unknown status.')
  const reason = str(b.reason, 300)
  if (next === 'Cancelled' && !reason) throw new RuleError('Give a reason for cancelling.')
  const { rows } = await pool.query(
    `UPDATE travel_package_bookings SET status = $3, advance = COALESCE($5, advance),
       notes = CASE WHEN $4 <> '' THEN TRIM(BOTH E'\\n' FROM notes || E'\\nCancelled: ' || $4) ELSE notes END,
       cancel_charge = CASE WHEN $3 = 'Cancelled' THEN $7 ELSE cancel_charge END,
       refund_amount = CASE WHEN $3 = 'Cancelled' THEN GREATEST(COALESCE($5, advance) - $7, 0) ELSE refund_amount END
     WHERE id = $1 AND tenant_id = $2 AND status = ANY($6) RETURNING *`,
    [Number(req.params.id), t, next, reason, b.advance === undefined ? null : money(b.advance, 'Advance'), allowed[next], next === 'Cancelled' ? money(b.cancelCharge, 'Cancellation charge') : 0])
  if (!rows[0]) throw new RuleError(`This booking can't be moved to ${next}.`)
  res.json(toCamel(rows[0]))
})

/** Bill a tour booking: confirmed / completed → the package; cancelled → its cancellation charge */
router.post('/package-bookings/:id/invoice', WRITERS, async (req, res) => {
  const u = req.user!, id = Number(req.params.id)
  const out = await tx(async c => {
    const { rows } = await c.query(
      `SELECT pb.*, p.gst_pct, p.days, p.nights FROM travel_package_bookings pb LEFT JOIN travel_packages p ON p.id = pb.package_id
        WHERE pb.id = $1 AND pb.tenant_id = $2 FOR UPDATE OF pb`, [id, u.tenantId])
    const bk = rows[0]
    if (!bk) throw Object.assign(new RuleError('Booking not found.'), { status: 404 })
    if (bk.invoice_no) throw new RuleError(`Already billed on invoice ${bk.invoice_no}.`)
    const gstPct = Number(bk.subtotal) - Number(bk.discount_amount) > 0 ? round2(Number(bk.gst_amount) * 100 / (Number(bk.subtotal) - Number(bk.discount_amount))) : Number(bk.gst_pct ?? 0)
    let lines, advance = Number(bk.advance)
    if (bk.status === 'Confirmed' || bk.status === 'Completed') {
      const share = Number(bk.subtotal) > 0 ? (Number(bk.subtotal) - Number(bk.discount_amount)) / Number(bk.subtotal) : 1
      const label = `${bk.package_name} — ${bk.booking_no}, ${sqlDate(bk.travel_date)}`
      lines = [
        { productName: `${label} · Adult`, qty: bk.adults, unitPrice: round2(Number(bk.price_adult) * share), taxPct: gstPct, unit: 'Pax' },
        { productName: `${label} · Child`, qty: bk.children, unitPrice: round2(Number(bk.price_child) * share), taxPct: gstPct, unit: 'Pax' },
      ]
    } else if (bk.status === 'Cancelled' && Number(bk.cancel_charge) > 0) {
      lines = [{ productName: `Cancellation charge — ${bk.booking_no}`, qty: 1, unitPrice: Number(bk.cancel_charge), taxPct: 0 }]
      advance = Math.min(advance, Number(bk.cancel_charge))
    } else throw new RuleError('Only confirmed or completed bookings, or cancelled ones with a cancellation charge, can be billed.')
    const inv = await invoiceBooking(c, u.tenantId, {
      customer: { name: bk.customer_name, phone: bk.customer_phone, email: bk.customer_email }, date: await tenantToday(c, u.tenantId), lines, advance,
      notes: `Tour booking ${bk.booking_no}${bk.coupon_code ? ` · coupon ${bk.coupon_code}` : ''}`, by: u.name ?? u.email,
    })
    await c.query('UPDATE travel_package_bookings SET invoice_id = $2, invoice_no = $3 WHERE id = $1', [id, inv.id, inv.sinvNo])
    return inv
  })
  res.json(out)
})

// ── Bus routes, departures and seats ──────────────────────────────────────────
function cleanRoute(b: Record<string, unknown>) {
  const code = str(b.code, 20).toUpperCase()
  if (!/^[A-Z0-9_-]{2,20}$/.test(code)) throw new RuleError('Route code: 2–20 letters, numbers, - or _.')
  const name = str(b.name, 120), origin = str(b.origin, 120), destination = str(b.destination, 120)
  if (!origin || !destination) throw new RuleError('From and To are required.')
  const stops = (Array.isArray(b.stops) ? b.stops : []).slice(0, 40).map(s => {
    const o = (s ?? {}) as Record<string, unknown>
    return { name: str(o.name, 120), minutes: Math.max(0, Math.round(Number(o.minutes) || 0)) }
  }).filter(s => s.name)
  return { code, name: name || `${origin} – ${destination}`, origin, destination, stops, distanceKm: money(b.distanceKm, 'Distance', 10_000), defaultFare: money(b.defaultFare, 'Fare', 100_000), active: b.active === undefined ? true : !!b.active }
}
router.get('/bus-routes', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM travel_bus_routes WHERE tenant_id = $1 ORDER BY active DESC, name', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
router.post('/bus-routes', WRITERS, async (req, res) => {
  const x = cleanRoute(req.body)
  try {
    const { rows } = await pool.query(
      `INSERT INTO travel_bus_routes (tenant_id, code, name, origin, destination, stops, distance_km, default_fare, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [req.user!.tenantId, x.code, x.name, x.origin, x.destination, JSON.stringify(x.stops), x.distanceKm, x.defaultFare, x.active])
    res.status(201).json(toCamel(rows[0]))
  } catch (e) { if (isDuplicate(e)) throw new RuleError(`Route code ${x.code} is already used.`); throw e }
})
router.put('/bus-routes/:id', WRITERS, async (req, res) => {
  const x = cleanRoute(req.body)
  try {
    const { rows } = await pool.query(
      `UPDATE travel_bus_routes SET code=$3, name=$4, origin=$5, destination=$6, stops=$7, distance_km=$8, default_fare=$9, active=$10 WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [Number(req.params.id), req.user!.tenantId, x.code, x.name, x.origin, x.destination, JSON.stringify(x.stops), x.distanceKm, x.defaultFare, x.active])
    if (!rows[0]) { res.status(404).json({ error: 'Route not found' }); return }
    res.json(toCamel(rows[0]))
  } catch (e) { if (isDuplicate(e)) throw new RuleError(`Route code ${x.code} is already used.`); throw e }
})

const BUS_TRIP_SELECT = `SELECT bt.*, r.code AS route_code, r.name AS route_name, r.origin, r.destination, r.stops AS route_stops,
    v.reg_no AS vehicle_reg, d.name AS driver_name,
    (SELECT COUNT(*)::int FROM travel_seat_bookings s WHERE s.bus_trip_id = bt.id AND s.status = 'Booked') AS booked
  FROM travel_bus_trips bt JOIN travel_bus_routes r ON r.id = bt.route_id
  LEFT JOIN fleet_vehicles v ON v.id = bt.vehicle_id LEFT JOIN fleet_drivers d ON d.id = bt.driver_id`

router.get('/bus-trips', async (req, res) => {
  const { rows } = await pool.query(`${BUS_TRIP_SELECT} WHERE bt.tenant_id = $1 ORDER BY bt.departure_at DESC LIMIT 1000`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

/** Schedule a departure — seats from the bus (or given), and a Fleet trip when a bus is chosen */
router.post('/bus-trips', WRITERS, async (req, res) => {
  const u = req.user!, b = req.body as Record<string, unknown>
  const { rows: r } = await pool.query('SELECT * FROM travel_bus_routes WHERE id = $1 AND tenant_id = $2 AND active', [Number(b.routeId), u.tenantId])
  if (!r[0]) throw new RuleError('Choose an active route.')
  const departureAt = when(b.departureAt, 'Departure time')!
  const vehicleId = Number(b.vehicleId) || null, driverId = Number(b.driverId) || null
  let seats = Number(b.seats) || 0
  if (vehicleId) {
    if (!(await fleetInstalled(u.tenantId))) throw new RuleError('Install Fleet & Vehicle Tracking to put a bus on a departure.')
    const { rows: v } = await pool.query('SELECT seats, status FROM fleet_vehicles WHERE id = $1 AND tenant_id = $2', [vehicleId, u.tenantId])
    if (!v[0] || v[0].status === 'Inactive') throw new RuleError('Choose an active vehicle.')
    seats = seats || Number(v[0].seats)
  }
  seats = int(seats || 40, 1, 100, 'Seats')
  const fare = money(b.fare ?? r[0].default_fare, 'Fare', 100_000)
  const id = await tx(async c => {
    let tripId: number | null = null
    if (vehicleId) {
      const tripNo = await nextDocNo(c, 'fleet_trips', 'trip_no', u.tenantId, null, 'TRP-')
      const { rows: tr } = await c.query(
        `INSERT INTO fleet_trips (tenant_id, trip_no, vehicle_id, driver_id, pickup, dropoff, stops, scheduled_at, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [u.tenantId, tripNo, vehicleId, driverId, r[0].origin, r[0].destination, JSON.stringify((r[0].stops ?? []).map((s: { name: string }) => ({ name: s.name }))), departureAt, `Bus route ${r[0].code}`, u.name ?? u.email])
      tripId = tr[0].id
    }
    const { rows } = await c.query(
      `INSERT INTO travel_bus_trips (tenant_id, route_id, vehicle_id, driver_id, departure_at, fare, seats, fleet_trip_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [u.tenantId, r[0].id, vehicleId, driverId, departureAt, fare, seats, tripId])
    return rows[0].id
  })
  const { rows } = await pool.query(`${BUS_TRIP_SELECT} WHERE bt.id = $1`, [id])
  res.status(201).json(toCamel(rows[0]))
})

router.post('/bus-trips/:id/status', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id), next = String((req.body as { status?: string }).status ?? '')
  const allowed: Record<string, string[]> = { Open: ['Closed'], Closed: ['Open'], Departed: ['Open', 'Closed'], Cancelled: ['Open', 'Closed'] }
  if (!allowed[next]) throw new RuleError('Unknown status.')
  await tx(async c => {
    const { rows } = await c.query('UPDATE travel_bus_trips SET status = $3 WHERE id = $1 AND tenant_id = $2 AND status = ANY($4) RETURNING fleet_trip_id', [id, t, next, allowed[next]])
    if (!rows[0]) throw new RuleError(`This departure can't be marked ${next}.`)
    if (next === 'Cancelled') {
      await c.query(`UPDATE travel_seat_bookings SET status = 'Cancelled' WHERE bus_trip_id = $1 AND status = 'Booked'`, [id])
      if (rows[0].fleet_trip_id) await c.query(`UPDATE fleet_trips SET status = 'Cancelled' WHERE id = $1 AND status = 'Scheduled'`, [rows[0].fleet_trip_id])
    }
  })
  const { rows } = await pool.query(`${BUS_TRIP_SELECT} WHERE bt.id = $1`, [id])
  res.json(toCamel(rows[0]))
})

router.get('/bus-trips/:id/tickets', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT s.* FROM travel_seat_bookings s JOIN travel_bus_trips bt ON bt.id = s.bus_trip_id
      WHERE s.bus_trip_id = $1 AND bt.tenant_id = $2 ORDER BY s.status, s.seat_no`, [Number(req.params.id), req.user!.tenantId])
  res.json(rows.map(toCamel))
})

/** Book seats: { seats: [3, 4], passengerName, passengerPhone, boardingPoint } — one ticket per seat */
router.post('/bus-trips/:id/book', WRITERS, async (req, res) => {
  const u = req.user!, id = Number(req.params.id), b = req.body as Record<string, unknown>
  const passengerName = str(b.passengerName, 120)
  if (!passengerName) throw new RuleError('Passenger name is required.')
  const seats = [...new Set((Array.isArray(b.seats) ? b.seats : []).map(Number))].filter(n => Number.isInteger(n))
  if (!seats.length || seats.length > 20) throw new RuleError('Choose 1–20 seats.')
  const tickets = await tx(async c => {
    const { rows: bt } = await c.query('SELECT * FROM travel_bus_trips WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, u.tenantId])
    if (!bt[0]) throw Object.assign(new RuleError('Departure not found.'), { status: 404 })
    if (bt[0].status !== 'Open') throw new RuleError(`Booking is ${bt[0].status.toLowerCase()} for this departure.`)
    const bad = seats.find(n => n < 1 || n > bt[0].seats)
    if (bad) throw new RuleError(`Seat ${bad} doesn't exist on this bus (1–${bt[0].seats}).`)
    const { rows: taken } = await c.query(`SELECT seat_no FROM travel_seat_bookings WHERE bus_trip_id = $1 AND status = 'Booked' AND seat_no = ANY($2)`, [id, seats])
    if (taken.length) throw new RuleError(`Seat ${taken.map(r => r.seat_no).join(', ')} ${taken.length > 1 ? 'are' : 'is'} already booked.`)
    // A coupon lowers each ticket's fare equally
    const gross = Number(bt[0].fare) * seats.length
    const code = str(b.couponCode, 30)
    const coupon = code ? await couponDiscount(c, u.tenantId, code, 'bus', gross, dayIn(new Date(bt[0].departure_at), await tenantTimeZone(c, u.tenantId))) : null
    const fare = round2(Number(bt[0].fare) - discountOn(gross, coupon) / seats.length)
    if (coupon) await useCoupon(c, coupon.id)
    const out = []
    let ref = ''
    for (const seat of seats.sort((a, z) => a - z)) {
      const no = await nextDocNo(c, 'travel_seat_bookings', 'ticket_no', u.tenantId, null, 'TKT-')
      ref ||= no
      const { rows } = await c.query(
        `INSERT INTO travel_seat_bookings (tenant_id, bus_trip_id, ticket_no, seat_no, passenger_name, passenger_phone, boarding_point, fare, created_by, booking_ref, passenger_email)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [u.tenantId, id, no, seat, passengerName, str(b.passengerPhone, 20), str(b.boardingPoint, 120), fare, u.name ?? u.email, ref, str(b.passengerEmail, 160)])
      out.push(rows[0])
    }
    return out
  }).catch(e => { if (isDuplicate(e)) throw new RuleError('One of those seats was just booked by someone else — refresh the seat map.'); throw e })
  res.status(201).json(tickets.map(toCamel))
})

router.post('/tickets/:id/cancel', WRITERS, async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE travel_seat_bookings s SET status = 'Cancelled' FROM travel_bus_trips bt
      WHERE s.id = $1 AND s.bus_trip_id = bt.id AND bt.tenant_id = $2 AND s.status = 'Booked' AND bt.status IN ('Open','Closed') RETURNING s.*`,
    [Number(req.params.id), req.user!.tenantId])
  if (!rows[0]) throw new RuleError('Only booked tickets of an open departure can be cancelled.')
  res.json(toCamel(rows[0]))
})

/** Bill a group of tickets booked together (same booking ref) */
router.post('/tickets/:id/invoice', WRITERS, async (req, res) => {
  const u = req.user!, id = Number(req.params.id)
  const out = await tx(async c => {
    const { rows: one } = await c.query(
      `SELECT s.*, bt.departure_at, r.name AS route_name, r.code AS route_code FROM travel_seat_bookings s
         JOIN travel_bus_trips bt ON bt.id = s.bus_trip_id JOIN travel_bus_routes r ON r.id = bt.route_id
        WHERE s.id = $1 AND s.tenant_id = $2`, [id, u.tenantId])
    const tk = one[0]
    if (!tk) throw Object.assign(new RuleError('Ticket not found.'), { status: 404 })
    const { rows: group } = await c.query(
      `SELECT * FROM travel_seat_bookings WHERE bus_trip_id = $1 AND status = 'Booked' AND invoice_no = ''
          AND (id = $2 OR ($3 <> '' AND booking_ref = $3)) ORDER BY seat_no FOR UPDATE`, [tk.bus_trip_id, id, tk.booking_ref])
    if (!group.length) throw new RuleError(tk.invoice_no ? `Already billed on invoice ${tk.invoice_no}.` : 'Only booked tickets can be billed.')
    const dep = dayIn(new Date(tk.departure_at), await tenantTimeZone(c, u.tenantId))
    const inv = await invoiceBooking(c, u.tenantId, {
      customer: { name: tk.passenger_name, phone: tk.passenger_phone, email: tk.passenger_email ?? '' }, date: await tenantToday(c, u.tenantId),
      lines: [{ productName: `Bus ticket ${tk.route_code} ${tk.route_name}, ${dep} — seat${group.length > 1 ? 's' : ''} ${group.map(g => g.seat_no).join(', ')}`, qty: group.length, unitPrice: Number(group[0].fare), taxPct: 0, unit: 'Seat' }],
      advance: group.reduce((s, g) => s + Number(g.fare), 0),
      notes: `Tickets ${group.map(g => g.ticket_no).join(', ')}`, by: u.name ?? u.email,
    })
    await c.query('UPDATE travel_seat_bookings SET invoice_no = $2 WHERE id = ANY($1)', [group.map(g => g.id), inv.sinvNo])
    return { ...inv, tickets: group.length }
  })
  res.json(out)
})

// ── Coupons ───────────────────────────────────────────────────────────────────
function cleanCoupon(b: Record<string, unknown>) {
  const code = str(b.code, 30).toUpperCase().replace(/\s+/g, '')
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new RuleError('Coupon code: 3–30 letters / digits, e.g. DIWALI10.')
  const kind = b.kind === 'flat' ? 'flat' : 'pct'
  const value = money(b.value, 'Value', 1_000_000)
  if (!(value > 0) || (kind === 'pct' && value > 100)) throw new RuleError(kind === 'pct' ? 'Percentage must be 1–100.' : 'Enter the discount amount.')
  const appliesTo = ['all', 'cab', 'tour', 'bus'].includes(String(b.appliesTo)) ? String(b.appliesTo) : 'all'
  const d = (v: unknown, label: string) => { const x = str(v, 10); if (!x) return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(x)) throw new RuleError(`${label} is not a valid date.`); return x }
  const validFrom = d(b.validFrom, 'Valid from'), validTo = d(b.validTo, 'Valid to')
  if (validFrom && validTo && validTo < validFrom) throw new RuleError('"Valid to" is before "valid from".')
  return { code, kind, value, maxDiscount: money(b.maxDiscount, 'Max discount'), minAmount: money(b.minAmount, 'Minimum amount'), appliesTo, validFrom, validTo,
    maxUses: int(b.maxUses ?? 0, 0, 1_000_000, 'Max uses'), active: b.active === undefined ? true : !!b.active }
}
const couponVals = (x: ReturnType<typeof cleanCoupon>) => [x.code, x.kind, x.value, x.maxDiscount, x.minAmount, x.appliesTo, x.validFrom, x.validTo, x.maxUses, x.active]
const COUPON_COLS = `*, valid_from::text AS valid_from, valid_to::text AS valid_to`
router.get('/coupons', async (req, res) => {
  const { rows } = await pool.query(`SELECT ${COUPON_COLS} FROM travel_coupons WHERE tenant_id = $1 ORDER BY active DESC, code`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})
router.post('/coupons', WRITERS, async (req, res) => {
  const x = cleanCoupon(req.body)
  const { rows } = await pool.query(
    `INSERT INTO travel_coupons (tenant_id, code, kind, value, max_discount, min_amount, applies_to, valid_from, valid_to, max_uses, active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${COUPON_COLS}`, [req.user!.tenantId, ...couponVals(x)])
    .catch(e => { if (isDuplicate(e)) throw new RuleError(`Coupon ${x.code} already exists.`); throw e })
  res.status(201).json(toCamel(rows[0]))
})
router.put('/coupons/:id', WRITERS, async (req, res) => {
  const x = cleanCoupon(req.body)
  const { rows } = await pool.query(
    `UPDATE travel_coupons SET code=$3, kind=$4, value=$5, max_discount=$6, min_amount=$7, applies_to=$8, valid_from=$9, valid_to=$10, max_uses=$11, active=$12
      WHERE id = $1 AND tenant_id = $2 RETURNING ${COUPON_COLS}`, [Number(req.params.id), req.user!.tenantId, ...couponVals(x)])
    .catch(e => { if (isDuplicate(e)) throw new RuleError(`Coupon ${x.code} already exists.`); throw e })
  if (!rows[0]) { res.status(404).json({ error: 'Coupon not found' }); return }
  res.json(toCamel(rows[0]))
})
router.delete('/coupons/:id', WRITERS, async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM travel_coupons WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), req.user!.tenantId])
  if (!rowCount) { res.status(404).json({ error: 'Coupon not found' }); return }
  res.json({ ok: true })
})
/** Check a code against an amount: { code, scope, amount, on } → { discount, label } */
router.post('/coupons/check', async (req, res) => {
  const b = req.body as Record<string, unknown>
  const scope = (['cab', 'tour', 'bus'].includes(String(b.scope)) ? b.scope : 'cab') as CouponScope
  const amount = Number(b.amount) || 0
  // "on" may be a date or a timestamp — compare coupon validity in the organisation's calendar
  const on = str(b.on, 30), tz = await timeZone(req.user!.tenantId)
  const day = /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : on && !isNaN(Date.parse(on)) ? dayIn(new Date(on), tz) : dayIn(new Date(), tz)
  const d = await couponDiscount(pool, req.user!.tenantId, str(b.code, 30), scope, amount, day)
  res.json({ code: d.code, type: d.type, value: d.value, max: d.max ?? null, discount: discountOn(amount, d), label: d.label })
})

// ── Availability ──────────────────────────────────────────────────────────────
/** Clashes for a vehicle / driver over a booking's time (before assigning) */
router.get('/availability/check', async (req, res) => {
  const t = req.user!.tenantId, q = req.query as Record<string, string>
  const { rows } = await pool.query('SELECT start_at, end_at, est_hours, fleet_trip_id FROM travel_bookings WHERE id = $1 AND tenant_id = $2', [Number(q.bookingId), t])
  if (!rows[0]) { res.status(404).json({ error: 'Booking not found' }); return }
  const from = new Date(rows[0].start_at), to = rows[0].end_at ? new Date(rows[0].end_at) : new Date(from.getTime() + Math.max(4, Number(rows[0].est_hours) || 0) * 3_600_000)
  res.json(await clashes(pool, t, { vehicleId: Number(q.vehicleId) || null, driverId: Number(q.driverId) || null, from, to, bookingId: Number(q.bookingId), tripId: rows[0].fleet_trip_id }))
})

/** Timeline: each vehicle's bookings, Fleet trips and bus departures between from and to */
router.get('/availability', async (req, res) => {
  const t = req.user!.tenantId, q = req.query as Record<string, string>
  const from = when(q.from, 'From')!, to = when(q.to, 'To')!
  if (to <= from || to.getTime() - from.getTime() > 31 * 86_400_000) throw new RuleError('Choose a range of up to 31 days.')
  const [{ rows: vehicles }, { rows: bk }, { rows: trips }, { rows: bus }] = await Promise.all([
    pool.query(`SELECT id, reg_no, name, type, seats, status FROM fleet_vehicles WHERE tenant_id = $1 AND status <> 'Inactive' ORDER BY reg_no`, [t]),
    pool.query(
      `SELECT b.id, b.booking_no AS ref, b.vehicle_id, b.status, b.customer_name AS label, d.name AS driver, b.start_at AS f,
              COALESCE(b.end_at, b.start_at + make_interval(mins => GREATEST(240, (b.est_hours * 60)::int))) AS t
         FROM travel_bookings b LEFT JOIN fleet_drivers d ON d.id = b.driver_id
        WHERE b.tenant_id = $1 AND b.status IN ('Assigned','Completed') AND b.vehicle_id IS NOT NULL
          AND b.start_at < $3 AND COALESCE(b.end_at, b.start_at + make_interval(mins => GREATEST(240, (b.est_hours * 60)::int))) > $2`, [t, from, to]),
    pool.query(
      `SELECT tr.id, tr.trip_no AS ref, tr.vehicle_id, tr.status, tr.customer_name AS label, d.name AS driver, COALESCE(tr.started_at, tr.scheduled_at) AS f,
              COALESCE(tr.ended_at, CASE WHEN tr.status = 'Started' THEN GREATEST(NOW(), tr.started_at) ELSE tr.scheduled_at + INTERVAL '4 hours' END) AS t
         FROM fleet_trips tr LEFT JOIN fleet_drivers d ON d.id = tr.driver_id
        WHERE tr.tenant_id = $1 AND tr.status <> 'Cancelled' AND tr.vehicle_id IS NOT NULL AND COALESCE(tr.started_at, tr.scheduled_at) IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM travel_bookings b WHERE b.fleet_trip_id = tr.id)
          AND NOT EXISTS (SELECT 1 FROM travel_bus_trips bt WHERE bt.fleet_trip_id = tr.id)
          AND COALESCE(tr.started_at, tr.scheduled_at) < $3
          AND COALESCE(tr.ended_at, CASE WHEN tr.status = 'Started' THEN GREATEST(NOW(), tr.started_at) ELSE tr.scheduled_at + INTERVAL '4 hours' END) > $2`, [t, from, to]),
    pool.query(
      `SELECT bt.id, r.code AS ref, bt.vehicle_id, bt.status, r.name AS label, d.name AS driver, bt.departure_at AS f,
              bt.departure_at + make_interval(mins => GREATEST(240, (r.distance_km * 1.5)::int)) AS t
         FROM travel_bus_trips bt JOIN travel_bus_routes r ON r.id = bt.route_id LEFT JOIN fleet_drivers d ON d.id = bt.driver_id
        WHERE bt.tenant_id = $1 AND bt.status <> 'Cancelled' AND bt.vehicle_id IS NOT NULL
          AND bt.departure_at < $3 AND bt.departure_at + make_interval(mins => GREATEST(240, (r.distance_km * 1.5)::int)) > $2`, [t, from, to]),
  ])
  const block = (kind: string) => (r: Record<string, unknown>) => ({ kind, id: r.id, ref: r.ref, vehicleId: r.vehicle_id, status: r.status, label: r.label ?? '', driver: r.driver ?? '', from: r.f, to: r.t })
  res.json({ from, to, vehicles: vehicles.map(toCamel), blocks: [...bk.map(block('booking')), ...trips.map(block('trip')), ...bus.map(block('bus'))] })
})

export default router
