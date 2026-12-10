/**
 * Public GPS feed  (/api/track)  — no sign-in; a secret tracking key identifies the driver or vehicle.
 *
 *   GET  /me?key=             the driver's page: who they are, their vehicle, today's trips
 *   POST /ping                { key, lat, lng, speed (km/h), heading, accuracy } from the driver's page
 *   POST /trips/:id/start     { key, odometer? }  driver starts their own trip
 *   POST /trips/:id/complete  { key, odometer? }  driver completes their own trip
 *   GET|POST /osmand          OsmAnd protocol — Traccar Client app (background tracking on the
 *                             driver's phone) and Traccar servers forwarding GPS hardware.
 *                             Device identifier = the driver's or vehicle's tracking key.
 */
import { Router } from 'express'
import { poolForTenant } from '../db.js'
import { toCamel } from '../lib/transform.js'
import { resolveTrackKey, recordLocation, validPoint, type TrackPoint } from '../lib/fleetTrack.js'
import { startTrip, completeTrip } from './fleet.js'

const router = Router()

const num = (v: unknown) => { const n = Number(v); return v === undefined || v === null || v === '' || !Number.isFinite(n) ? null : n }

/** A valid key of an organisation that still has the extension installed (drivers only, unless anyKind) */
async function liveKey(key: unknown, anyKind = false) {
  const tk = await resolveTrackKey(key)
  if (!tk || (!anyKind && tk.kind !== 'driver')) return null
  const { rows } = await poolForTenant(tk.tenantId).query(`SELECT 1 FROM feature_flags WHERE tenant_id = $1 AND key = 'vehicle' AND enabled`, [tk.tenantId])
  return rows[0] ? tk : null
}

router.get('/me', async (req, res) => {
  const tk = await liveKey(req.query.key)
  if (!tk) { res.status(404).json({ error: 'This tracking link is not valid any more. Ask your office for a new one.' }); return }
  const db = poolForTenant(tk.tenantId)
  const { rows: d } = await db.query(
    `SELECT d.id, d.name, d.status, v.reg_no AS vehicle_reg, v.name AS vehicle_name, t.name AS org_name
       FROM fleet_drivers d LEFT JOIN fleet_vehicles v ON v.id = d.vehicle_id JOIN tenants t ON t.id = d.tenant_id
      WHERE d.id = $1 AND d.tenant_id = $2`, [tk.refId, tk.tenantId])
  if (!d[0]) { res.status(404).json({ error: 'Driver not found.' }); return }
  const { rows: trips } = await db.query(
    `SELECT t.id, t.trip_no, t.status, t.pickup, t.dropoff, t.stops, t.customer_name, t.customer_phone, t.scheduled_at, t.started_at,
            t.start_odometer, t.gps_km, v.reg_no AS vehicle_reg, v.odometer AS vehicle_odometer
       FROM fleet_trips t LEFT JOIN fleet_vehicles v ON v.id = t.vehicle_id
      WHERE t.tenant_id = $1 AND t.driver_id = $2 AND (t.status = 'Started' OR (t.status = 'Scheduled' AND (t.scheduled_at IS NULL OR t.scheduled_at < NOW() + INTERVAL '2 days')))
      ORDER BY (t.status = 'Started') DESC, t.scheduled_at NULLS LAST LIMIT 20`, [tk.tenantId, tk.refId])
  res.json({ driver: toCamel(d[0]), trips: trips.map(toCamel) })
})

router.post('/ping', async (req, res) => {
  const b = req.body as Record<string, unknown>
  const tk = await liveKey(b.key)
  if (!tk) { res.status(404).json({ error: 'This tracking link is not valid any more.' }); return }
  const p: TrackPoint = { lat: Number(b.lat), lng: Number(b.lng), speed: num(b.speed), heading: num(b.heading), accuracy: num(b.accuracy) }
  if (!validPoint(p)) { res.status(400).json({ error: 'Location is not valid.' }); return }
  const r = await recordLocation(tk, p, 'phone')
  res.json({ ok: true, recorded: !!r, tripId: r?.tripId ?? null })
})

router.post('/trips/:id/start', async (req, res) => {
  const b = req.body as Record<string, unknown>
  const tk = await liveKey(b.key)
  if (!tk) { res.status(404).json({ error: 'This tracking link is not valid any more.' }); return }
  res.json(toCamel(await startTrip(poolForTenant(tk.tenantId), tk.tenantId, Number(req.params.id), b.odometer, tk.refId)))
})

router.post('/trips/:id/complete', async (req, res) => {
  const b = req.body as Record<string, unknown>
  const tk = await liveKey(b.key)
  if (!tk) { res.status(404).json({ error: 'This tracking link is not valid any more.' }); return }
  res.json(toCamel(await completeTrip(poolForTenant(tk.tenantId), tk.tenantId, Number(req.params.id), b.odometer, tk.refId)))
})

/**
 * OsmAnd protocol. Classic form: ?id=KEY&lat=..&lon=..&speed=<knots>&bearing=..&accuracy=..&timestamp=<unix s>
 * New Traccar Client (JSON): { device_id, location: { timestamp, coords: { latitude, longitude, speed <m/s>, heading, accuracy } } }
 */
router.all('/osmand', async (req, res) => {
  const q = { ...(req.query as Record<string, unknown>), ...(typeof req.body === 'object' && req.body ? req.body as Record<string, unknown> : {}) }
  const loc = q.location as { timestamp?: unknown; coords?: Record<string, unknown> } | undefined
  const key = q.id ?? q.deviceid ?? q.device_id
  const tk = await liveKey(key, true)
  if (!tk) { res.status(404).send('Unknown device'); return }

  let p: TrackPoint
  if (loc?.coords) {
    const c = loc.coords
    const ms = num(c.speed)
    p = { lat: Number(c.latitude), lng: Number(c.longitude), speed: ms != null && ms >= 0 ? ms * 3.6 : null, heading: num(c.heading), accuracy: num(c.accuracy),
          at: loc.timestamp ? new Date(String(loc.timestamp)) : undefined }
  } else {
    const knots = num(q.speed)
    const ts = num(q.timestamp)
    p = { lat: Number(q.lat), lng: Number(q.lon ?? q.lng), speed: knots != null ? knots * 1.852 : null, heading: num(q.bearing ?? q.heading), accuracy: num(q.accuracy),
          at: ts != null ? new Date(ts > 1e12 ? ts : ts * 1000) : q.timestamp ? new Date(String(q.timestamp)) : undefined }
  }
  if (!validPoint(p)) { res.status(400).send('Invalid location'); return }
  await recordLocation(tk, p, tk.kind === 'vehicle' ? 'device' : 'app')
  res.status(200).send('OK')
})

export default router
