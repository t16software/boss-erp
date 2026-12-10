/**
 * Fleet & Vehicle Tracking extension  (/api/fleet)  — module key "vehicle"
 *
 *   /vehicles        fleet register, document expiries, GPS device key
 *   /drivers         drivers, licence, assigned vehicle, private tracking link
 *   /trips           scheduled → started → completed / cancelled, with odometer and GPS distance
 *   /trips/:id/path  the GPS trail of a trip
 *   /live            every vehicle's latest position for the live map
 *
 * GPS points arrive through /api/track (public, by tracking key) — see routes/track.ts.
 */
import { Router, type RequestHandler } from 'express'
import type { Pool, PoolClient } from 'pg'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo } from '../lib/sales-rules.js'
import { trackKeyFor } from '../lib/fleetTrack.js'
import { masterPool } from '../db.js'

const router = Router()
router.use(authenticate)

const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'vehicle'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'Fleet & Vehicle Tracking is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')

export const VEHICLE_TYPES = ['Car', 'SUV', 'MUV', 'Tempo Traveller', 'Mini Bus', 'Bus', 'Van', 'Truck', 'Bike', 'Other']
const FUEL_TYPES = ['Diesel', 'Petrol', 'CNG', 'Electric', 'Hybrid']
const VEHICLE_STATUSES = ['Available', 'On Trip', 'Maintenance', 'Inactive']
const DRIVER_STATUSES = ['Active', 'Off Duty', 'Inactive']

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const intIn = (v: unknown, min: number, max: number, def: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def }
const dateOrNull = (v: unknown, label: string) => {
  const s = str(v, 10)
  if (!s) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new RuleError(`${label} is not a valid date.`)
  return s
}
const duplicate = (err: unknown) => (err as { code?: string }).code === '23505'

// ── Vehicles ──────────────────────────────────────────────────────────────────
function cleanVehicle(b: Record<string, unknown>) {
  const regNo = str(b.regNo, 20).toUpperCase().replace(/\s+/g, ' ')
  if (!/^[A-Z0-9][A-Z0-9 -]{3,19}$/.test(regNo)) throw new RuleError('Enter the registration number, e.g. TN 09 AB 1234.')
  const type = str(b.type, 30) || 'Car'
  if (!VEHICLE_TYPES.includes(type)) throw new RuleError('Unknown vehicle type.')
  const fuelType = str(b.fuelType, 15) || 'Diesel'
  if (!FUEL_TYPES.includes(fuelType)) throw new RuleError('Unknown fuel type.')
  const status = str(b.status, 15) || 'Available'
  if (!VEHICLE_STATUSES.includes(status)) throw new RuleError('Unknown vehicle status.')
  const ownership = str(b.ownership, 15) === 'Attached' ? 'Attached' : 'Own'
  return {
    regNo, type, fuelType, status, ownership,
    name: str(b.name, 80), ownerName: ownership === 'Attached' ? str(b.ownerName, 120) : '',
    seats: intIn(b.seats, 1, 100, 4), odometer: intIn(b.odometer, 0, 9_999_999, 0),
    insuranceExpiry: dateOrNull(b.insuranceExpiry, 'Insurance expiry'), permitExpiry: dateOrNull(b.permitExpiry, 'Permit expiry'),
    fitnessExpiry: dateOrNull(b.fitnessExpiry, 'Fitness expiry'), pucExpiry: dateOrNull(b.pucExpiry, 'PUC expiry'),
    notes: str(b.notes, 1000),
  }
}

router.get('/vehicles', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM fleet_vehicles WHERE tenant_id = $1 ORDER BY reg_no', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

router.post('/vehicles', WRITERS, async (req, res) => {
  const v = cleanVehicle(req.body)
  try {
    const { rows } = await pool.query(
      `INSERT INTO fleet_vehicles (tenant_id, reg_no, name, type, seats, fuel_type, ownership, owner_name, status, odometer,
         insurance_expiry, permit_expiry, fitness_expiry, puc_expiry, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [req.user!.tenantId, v.regNo, v.name, v.type, v.seats, v.fuelType, v.ownership, v.ownerName, v.status === 'On Trip' ? 'Available' : v.status, v.odometer,
        v.insuranceExpiry, v.permitExpiry, v.fitnessExpiry, v.pucExpiry, v.notes])
    res.status(201).json(toCamel(rows[0]))
  } catch (err) {
    if (duplicate(err)) throw new RuleError(`Vehicle ${v.regNo} is already in the fleet.`)
    throw err
  }
})

router.put('/vehicles/:id', WRITERS, async (req, res) => {
  const v = cleanVehicle(req.body)
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: cur } = await pool.query('SELECT status FROM fleet_vehicles WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!cur[0]) { res.status(404).json({ error: 'Vehicle not found' }); return }
  // "On Trip" is set by trips only
  const status = cur[0].status === 'On Trip' ? 'On Trip' : v.status === 'On Trip' ? cur[0].status : v.status
  try {
    const { rows } = await pool.query(
      `UPDATE fleet_vehicles SET reg_no=$3, name=$4, type=$5, seats=$6, fuel_type=$7, ownership=$8, owner_name=$9, status=$10, odometer=$11,
         insurance_expiry=$12, permit_expiry=$13, fitness_expiry=$14, puc_expiry=$15, notes=$16
       WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [id, t, v.regNo, v.name, v.type, v.seats, v.fuelType, v.ownership, v.ownerName, status, v.odometer,
        v.insuranceExpiry, v.permitExpiry, v.fitnessExpiry, v.pucExpiry, v.notes])
    res.json(toCamel(rows[0]))
  } catch (err) {
    if (duplicate(err)) throw new RuleError(`Vehicle ${v.regNo} is already in the fleet.`)
    throw err
  }
})

router.delete('/vehicles/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: used } = await pool.query('SELECT 1 FROM fleet_trips WHERE vehicle_id = $1 AND tenant_id = $2 LIMIT 1', [id, t])
  if (used.length) throw new RuleError('This vehicle has trips — set it to Inactive instead of deleting it.')
  const { rowCount } = await pool.query('DELETE FROM fleet_vehicles WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!rowCount) { res.status(404).json({ error: 'Vehicle not found' }); return }
  await masterPool.query(`DELETE FROM fleet_track_keys WHERE tenant_id = $1 AND kind = 'vehicle' AND ref_id = $2`, [t, id])
  res.json({ ok: true })
})

/** GPS device key for a vehicle (Traccar / OsmAnd "device identifier") */
router.post('/vehicles/:id/device-key', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows } = await pool.query('SELECT 1 FROM fleet_vehicles WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!rows[0]) { res.status(404).json({ error: 'Vehicle not found' }); return }
  res.json({ key: await trackKeyFor(t, 'vehicle', id, (req.body as { regenerate?: boolean }).regenerate === true) })
})

// ── Drivers ───────────────────────────────────────────────────────────────────
async function cleanDriver(t: number, b: Record<string, unknown>) {
  const name = str(b.name, 120)
  if (!name) throw new RuleError('Driver name is required.')
  const status = str(b.status, 15) || 'Active'
  if (!DRIVER_STATUSES.includes(status)) throw new RuleError('Unknown driver status.')
  const vehicleId = b.vehicleId ? Number(b.vehicleId) : null
  if (vehicleId) {
    const { rows } = await pool.query('SELECT 1 FROM fleet_vehicles WHERE id = $1 AND tenant_id = $2', [vehicleId, t])
    if (!rows[0]) throw new RuleError('Assigned vehicle not found.')
  }
  // Pay rule for the payout of each completed booking (Tours & Travel)
  const payType = str(b.payType, 10) || 'none'
  if (!['none', 'per_trip', 'percent', 'per_km', 'per_day'].includes(payType)) throw new RuleError('Unknown pay type.')
  const payRate = Math.round((Number(b.payRate) || 0) * 100) / 100
  if (payRate < 0 || (payType === 'percent' && payRate > 100)) throw new RuleError('Pay rate is not valid.')
  return { name, status, vehicleId, phone: str(b.phone, 20), licenseNo: str(b.licenseNo, 30).toUpperCase(), licenseExpiry: dateOrNull(b.licenseExpiry, 'Licence expiry'), notes: str(b.notes, 1000), payType, payRate: payType === 'none' ? 0 : payRate }
}

router.get('/drivers', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM fleet_drivers WHERE tenant_id = $1 ORDER BY name', [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

router.post('/drivers', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, d = await cleanDriver(t, req.body)
  const { rows } = await pool.query(
    `INSERT INTO fleet_drivers (tenant_id, name, phone, license_no, license_expiry, status, vehicle_id, notes, pay_type, pay_rate)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [t, d.name, d.phone, d.licenseNo, d.licenseExpiry, d.status, d.vehicleId, d.notes, d.payType, d.payRate])
  res.status(201).json(toCamel(rows[0]))
})

router.put('/drivers/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, d = await cleanDriver(t, req.body)
  const { rows } = await pool.query(
    `UPDATE fleet_drivers SET name=$3, phone=$4, license_no=$5, license_expiry=$6, status=$7, vehicle_id=$8, notes=$9, pay_type=$10, pay_rate=$11
      WHERE id = $1 AND tenant_id = $2 RETURNING *`, [Number(req.params.id), t, d.name, d.phone, d.licenseNo, d.licenseExpiry, d.status, d.vehicleId, d.notes, d.payType, d.payRate])
  if (!rows[0]) { res.status(404).json({ error: 'Driver not found' }); return }
  res.json(toCamel(rows[0]))
})

router.delete('/drivers/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows: used } = await pool.query('SELECT 1 FROM fleet_trips WHERE driver_id = $1 AND tenant_id = $2 LIMIT 1', [id, t])
  if (used.length) throw new RuleError('This driver has trips — set them to Inactive instead of deleting.')
  const { rowCount } = await pool.query('DELETE FROM fleet_drivers WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!rowCount) { res.status(404).json({ error: 'Driver not found' }); return }
  await masterPool.query(`DELETE FROM fleet_track_keys WHERE tenant_id = $1 AND kind = 'driver' AND ref_id = $2`, [t, id])
  res.json({ ok: true })
})

/** The driver's private tracking key (their link /track/<key> and their Traccar Client "device identifier") */
router.post('/drivers/:id/link', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows } = await pool.query('SELECT 1 FROM fleet_drivers WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!rows[0]) { res.status(404).json({ error: 'Driver not found' }); return }
  res.json({ key: await trackKeyFor(t, 'driver', id, (req.body as { regenerate?: boolean }).regenerate === true) })
})

// ── Trips ─────────────────────────────────────────────────────────────────────
type Stop = { name: string; lat?: number; lng?: number }
function cleanStops(v: unknown): Stop[] {
  const list = Array.isArray(v) ? v : []
  if (list.length > 20) throw new RuleError('Up to 20 stops per trip.')
  return list.map(s => {
    const o = (s ?? {}) as Record<string, unknown>
    const lat = Number(o.lat), lng = Number(o.lng)
    const ok = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    return { name: str(o.name, 120), ...(ok ? { lat, lng } : {}) }
  }).filter(s => s.name || s.lat != null)
}

async function cleanTrip(t: number, b: Record<string, unknown>) {
  const vehicleId = Number(b.vehicleId) || null
  const driverId = Number(b.driverId) || null
  if (!vehicleId) throw new RuleError('Choose a vehicle.')
  const { rows: v } = await pool.query('SELECT status FROM fleet_vehicles WHERE id = $1 AND tenant_id = $2', [vehicleId, t])
  if (!v[0]) throw new RuleError('Vehicle not found.')
  if (v[0].status === 'Inactive') throw new RuleError('This vehicle is inactive.')
  if (driverId) {
    const { rows: d } = await pool.query('SELECT status FROM fleet_drivers WHERE id = $1 AND tenant_id = $2', [driverId, t])
    if (!d[0]) throw new RuleError('Driver not found.')
    if (d[0].status === 'Inactive') throw new RuleError('This driver is inactive.')
  }
  const scheduled = str(b.scheduledAt, 30)
  const scheduledAt = scheduled ? new Date(scheduled) : null
  if (scheduledAt && isNaN(scheduledAt.getTime())) throw new RuleError('Scheduled time is not valid.')
  const pickup = str(b.pickup, 200), dropoff = str(b.dropoff, 200)
  if (!pickup) throw new RuleError('Enter the pickup location.')
  return { vehicleId, driverId, scheduledAt, pickup, dropoff, customerName: str(b.customerName, 120), customerPhone: str(b.customerPhone, 20), stops: cleanStops(b.stops), notes: str(b.notes, 1000) }
}

router.get('/trips', async (req, res) => {
  const t = req.user!.tenantId, q = req.query as Record<string, string>
  const params: unknown[] = [t], where = ['t.tenant_id = $1']
  if (['Scheduled', 'Started', 'Completed', 'Cancelled'].includes(q.status)) { params.push(q.status); where.push(`t.status = $${params.length}`) }
  const { rows } = await pool.query(
    `SELECT t.*, v.reg_no AS vehicle_reg, v.name AS vehicle_name, d.name AS driver_name, d.phone AS driver_phone
       FROM fleet_trips t LEFT JOIN fleet_vehicles v ON v.id = t.vehicle_id LEFT JOIN fleet_drivers d ON d.id = t.driver_id
      WHERE ${where.join(' AND ')} ORDER BY COALESCE(t.started_at, t.scheduled_at, t.created_at) DESC LIMIT 1000`, params)
  res.json(rows.map(toCamel))
})

router.post('/trips', WRITERS, async (req, res) => {
  const u = req.user!, tr = await cleanTrip(u.tenantId, req.body)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const tripNo = await nextDocNo(client, 'fleet_trips', 'trip_no', u.tenantId, null, 'TRP-')
    const { rows } = await client.query(
      `INSERT INTO fleet_trips (tenant_id, trip_no, vehicle_id, driver_id, customer_name, customer_phone, pickup, dropoff, stops, scheduled_at, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [u.tenantId, tripNo, tr.vehicleId, tr.driverId, tr.customerName, tr.customerPhone, tr.pickup, tr.dropoff, JSON.stringify(tr.stops), tr.scheduledAt, tr.notes, u.name ?? u.email])
    await client.query('COMMIT')
    res.status(201).json(toCamel(rows[0]))
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally { client.release() }
})

router.put('/trips/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, tr = await cleanTrip(t, req.body)
  const { rows } = await pool.query(
    `UPDATE fleet_trips SET vehicle_id=$3, driver_id=$4, customer_name=$5, customer_phone=$6, pickup=$7, dropoff=$8, stops=$9, scheduled_at=$10, notes=$11
      WHERE id = $1 AND tenant_id = $2 AND status = 'Scheduled' RETURNING *`,
    [Number(req.params.id), t, tr.vehicleId, tr.driverId, tr.customerName, tr.customerPhone, tr.pickup, tr.dropoff, JSON.stringify(tr.stops), tr.scheduledAt, tr.notes])
  if (!rows[0]) throw new RuleError('Only scheduled trips can be edited.')
  res.json(toCamel(rows[0]))
})

/** Start a trip: vehicle goes On Trip, start odometer recorded. Shared with the driver's tracking page. */
export async function startTrip(db: Pool, tenantId: number, tripId: number, odometer?: unknown, driverId?: number) {
  const client: PoolClient = await db.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM fleet_trips WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [tripId, tenantId])
    const trip = rows[0]
    if (!trip || (driverId && trip.driver_id !== driverId)) throw Object.assign(new RuleError('Trip not found.'), { status: 404 })
    if (trip.status !== 'Scheduled') throw new RuleError(`Trip ${trip.trip_no} is already ${trip.status.toLowerCase()}.`)
    const { rows: busy } = await client.query(`SELECT trip_no FROM fleet_trips WHERE tenant_id = $1 AND vehicle_id = $2 AND status = 'Started' AND id <> $3`, [tenantId, trip.vehicle_id, tripId])
    if (busy[0]) throw new RuleError(`The vehicle is already on trip ${busy[0].trip_no}. Complete that first.`)
    const { rows: veh } = await client.query('SELECT odometer, status FROM fleet_vehicles WHERE id = $1 FOR UPDATE', [trip.vehicle_id])
    if (veh[0]?.status === 'Inactive' || veh[0]?.status === 'Maintenance') throw new RuleError(`The vehicle is in ${veh[0].status.toLowerCase()} — change its status first.`)
    const start = odometer === undefined || odometer === null || odometer === '' ? veh[0]?.odometer ?? null : Math.round(Number(odometer))
    if (start != null && (!Number.isFinite(start) || start < 0)) throw new RuleError('Start odometer is not valid.')
    const { rows: upd } = await client.query(
      `UPDATE fleet_trips SET status = 'Started', started_at = NOW(), start_odometer = $2 WHERE id = $1 RETURNING *`, [tripId, start])
    await client.query(`UPDATE fleet_vehicles SET status = 'On Trip' WHERE id = $1`, [trip.vehicle_id])
    await client.query('COMMIT')
    return upd[0]
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally { client.release() }
}

/** Complete a trip: end odometer recorded, vehicle odometer updated, vehicle Available again. */
export async function completeTrip(db: Pool, tenantId: number, tripId: number, odometer?: unknown, driverId?: number) {
  const client: PoolClient = await db.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM fleet_trips WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [tripId, tenantId])
    const trip = rows[0]
    if (!trip || (driverId && trip.driver_id !== driverId)) throw Object.assign(new RuleError('Trip not found.'), { status: 404 })
    if (trip.status !== 'Started') throw new RuleError(`Trip ${trip.trip_no} is not running.`)
    let end: number | null = odometer === undefined || odometer === null || odometer === '' ? null : Math.round(Number(odometer))
    if (end != null && (!Number.isFinite(end) || end < 0)) throw new RuleError('End odometer is not valid.')
    if (end == null && trip.start_odometer != null) end = trip.start_odometer + Math.round(Number(trip.gps_km) || 0)
    if (end != null && trip.start_odometer != null && end < trip.start_odometer) throw new RuleError(`End odometer can't be below the start reading (${trip.start_odometer}).`)
    const { rows: upd } = await client.query(
      `UPDATE fleet_trips SET status = 'Completed', ended_at = NOW(), end_odometer = $2 WHERE id = $1 RETURNING *`, [tripId, end])
    await client.query(
      `UPDATE fleet_vehicles SET status = CASE WHEN status = 'On Trip' THEN 'Available' ELSE status END,
         odometer = GREATEST(odometer, COALESCE($2, odometer)) WHERE id = $1`, [trip.vehicle_id, end])
    await client.query('COMMIT')
    return upd[0]
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally { client.release() }
}

router.post('/trips/:id/start', WRITERS, async (req, res) => {
  res.json(toCamel(await startTrip(pool, req.user!.tenantId, Number(req.params.id), (req.body as { odometer?: unknown }).odometer)))
})
router.post('/trips/:id/complete', WRITERS, async (req, res) => {
  res.json(toCamel(await completeTrip(pool, req.user!.tenantId, Number(req.params.id), (req.body as { odometer?: unknown }).odometer)))
})
router.post('/trips/:id/cancel', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, reason = str((req.body as { reason?: unknown }).reason, 300)
  if (!reason) throw new RuleError('Give a reason for cancelling the trip.')
  const { rows } = await pool.query(
    `UPDATE fleet_trips SET status = 'Cancelled', ended_at = CASE WHEN status = 'Started' THEN NOW() ELSE ended_at END,
       notes = TRIM(BOTH E'\\n' FROM notes || E'\\nCancelled: ' || $3)
     WHERE id = $1 AND tenant_id = $2 AND status IN ('Scheduled','Started') RETURNING *`, [Number(req.params.id), t, reason])
  if (!rows[0]) throw new RuleError('Only scheduled or running trips can be cancelled.')
  await pool.query(`UPDATE fleet_vehicles SET status = 'Available' WHERE id = $1 AND status = 'On Trip'
                      AND NOT EXISTS (SELECT 1 FROM fleet_trips WHERE vehicle_id = $1 AND status = 'Started')`, [rows[0].vehicle_id])
  res.json(toCamel(rows[0]))
})

router.get('/trips/:id/path', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT lat, lng, speed, recorded_at FROM fleet_locations l JOIN fleet_trips t ON t.id = l.trip_id
      WHERE l.trip_id = $1 AND t.tenant_id = $2 ORDER BY l.recorded_at LIMIT 5000`, [Number(req.params.id), req.user!.tenantId])
  res.json(rows.map(toCamel))
})

// ── Live map ──────────────────────────────────────────────────────────────────
router.get('/live', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT v.id, v.reg_no, v.name, v.type, v.status, v.last_lat, v.last_lng, v.last_speed, v.last_heading, v.last_seen, v.last_source,
            t.id AS trip_id, t.trip_no, t.pickup, t.dropoff, t.customer_name, COALESCE(td.name, ad.name) AS driver_name, COALESCE(td.phone, ad.phone) AS driver_phone
       FROM fleet_vehicles v
       LEFT JOIN LATERAL (SELECT * FROM fleet_trips x WHERE x.vehicle_id = v.id AND x.status = 'Started' ORDER BY x.started_at DESC LIMIT 1) t ON TRUE
       LEFT JOIN fleet_drivers td ON td.id = t.driver_id
       LEFT JOIN LATERAL (SELECT name, phone FROM fleet_drivers d WHERE d.vehicle_id = v.id AND d.status <> 'Inactive' ORDER BY d.id LIMIT 1) ad ON TRUE
      WHERE v.tenant_id = $1 AND v.status <> 'Inactive' ORDER BY v.reg_no`, [req.user!.tenantId])
  res.json(rows.map(toCamel))
})

export default router
