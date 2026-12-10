/**
 * Fleet location feed — one entry point for every GPS source:
 *   phone   the driver's tracking page in a browser (/track/<key>)
 *   app     Traccar Client / OsmAnd-protocol apps on the driver's phone (tracks in background)
 *   device  GPS trackers forwarded by a Traccar server (OsmAnd protocol)
 *
 * A tracking key (master table fleet_track_keys) names the organisation and the driver or
 * vehicle. A driver's points go to the vehicle of their running trip (else their assigned
 * vehicle). Points during a running trip are tied to it and add to its GPS distance.
 */
import crypto from 'node:crypto'
import { masterPool, poolForTenant } from '../db.js'

export type TrackKey = { key: string; tenantId: number; kind: 'driver' | 'vehicle'; refId: number }
export type TrackPoint = { lat: number; lng: number; speed?: number | null; heading?: number | null; accuracy?: number | null; at?: Date }

export const newTrackKey = () => crypto.randomBytes(18).toString('base64url')

/** Existing key for a driver / vehicle, or a new one */
export async function trackKeyFor(tenantId: number, kind: TrackKey['kind'], refId: number, regenerate = false): Promise<string> {
  if (regenerate) await masterPool.query('DELETE FROM fleet_track_keys WHERE tenant_id = $1 AND kind = $2 AND ref_id = $3', [tenantId, kind, refId])
  const { rows } = await masterPool.query<{ key: string }>('SELECT key FROM fleet_track_keys WHERE tenant_id = $1 AND kind = $2 AND ref_id = $3', [tenantId, kind, refId])
  if (rows[0]) return rows[0].key
  const key = newTrackKey()
  await masterPool.query('INSERT INTO fleet_track_keys (key, tenant_id, kind, ref_id) VALUES ($1,$2,$3,$4)', [key, tenantId, kind, refId])
  return key
}

export async function resolveTrackKey(key: unknown): Promise<TrackKey | null> {
  const k = String(key ?? '').trim()
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(k)) return null
  const { rows } = await masterPool.query('SELECT key, tenant_id, kind, ref_id FROM fleet_track_keys WHERE key = $1', [k])
  return rows[0] ? { key: rows[0].key, tenantId: rows[0].tenant_id, kind: rows[0].kind, refId: rows[0].ref_id } : null
}

/** Great-circle distance in km */
export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371, toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

// One point per key every few seconds is plenty — protects the database from a chatty device
const lastAccepted = new Map<string, number>()
const MIN_INTERVAL_MS = 4000

export const validPoint = (p: TrackPoint) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0)

/** Store a location. Returns what it was attached to, or null when skipped (too soon / nothing to attach to). */
export async function recordLocation(tk: TrackKey, p: TrackPoint, source: 'phone' | 'app' | 'device') {
  const now = Date.now()
  if (now - (lastAccepted.get(tk.key) ?? 0) < MIN_INTERVAL_MS) return null
  lastAccepted.set(tk.key, now)

  const db = poolForTenant(tk.tenantId)
  let vehicleId: number | null = null, driverId: number | null = null
  if (tk.kind === 'vehicle') vehicleId = tk.refId
  else {
    driverId = tk.refId
    const { rows } = await db.query(
      `SELECT d.vehicle_id, (SELECT t.vehicle_id FROM fleet_trips t WHERE t.tenant_id = d.tenant_id AND t.driver_id = d.id AND t.status = 'Started' ORDER BY t.started_at DESC LIMIT 1) AS trip_vehicle
         FROM fleet_drivers d WHERE d.id = $1 AND d.tenant_id = $2`, [driverId, tk.tenantId])
    if (!rows[0]) return null
    vehicleId = rows[0].trip_vehicle ?? rows[0].vehicle_id ?? null
  }
  if (!vehicleId) return null

  // The running trip of this vehicle (or of this driver)
  const { rows: trips } = await db.query(
    `SELECT id, driver_id FROM fleet_trips WHERE tenant_id = $1 AND status = 'Started' AND (vehicle_id = $2 OR ($3::int IS NOT NULL AND driver_id = $3))
      ORDER BY started_at DESC LIMIT 1`, [tk.tenantId, vehicleId, driverId])
  const trip = trips[0] ?? null
  const at = p.at && !isNaN(p.at.getTime()) && Math.abs(p.at.getTime() - now) < 7 * 86400_000 ? p.at : new Date(now)

  const client = await db.connect()
  try {
    await client.query('BEGIN')
    // Add to the trip's GPS distance — ignore jitter (< 10 m) and impossible jumps (> 200 km/h)
    if (trip) {
      const { rows: prev } = await client.query(
        'SELECT lat, lng, recorded_at FROM fleet_locations WHERE trip_id = $1 ORDER BY recorded_at DESC LIMIT 1', [trip.id])
      if (prev[0]) {
        const km = haversineKm(prev[0].lat, prev[0].lng, p.lat, p.lng)
        const hours = Math.max((at.getTime() - new Date(prev[0].recorded_at).getTime()) / 3_600_000, 1 / 3600)
        if (km > 0.01 && km / hours < 200 && (p.accuracy == null || p.accuracy < 100)) {
          await client.query('UPDATE fleet_trips SET gps_km = gps_km + $1 WHERE id = $2', [Math.round(km * 100) / 100, trip.id])
        }
      }
    }
    await client.query(
      `INSERT INTO fleet_locations (tenant_id, vehicle_id, driver_id, trip_id, lat, lng, speed, heading, accuracy, source, recorded_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [tk.tenantId, vehicleId, driverId ?? trip?.driver_id ?? null, trip?.id ?? null, p.lat, p.lng, p.speed ?? null, p.heading ?? null, p.accuracy ?? null, source, at])
    await client.query(
      `UPDATE fleet_vehicles SET last_lat = $2, last_lng = $3, last_speed = $4, last_heading = $5, last_seen = $6, last_source = $7
        WHERE id = $1 AND (last_seen IS NULL OR last_seen <= $6)`,
      [vehicleId, p.lat, p.lng, p.speed ?? null, p.heading ?? null, at, source])
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  // Alerts never block storing the point
  await checkAlerts(tk.tenantId, vehicleId, driverId ?? trip?.driver_id ?? null, trip?.id ?? null, p).catch(err => console.error('[fleet] alert check failed:', (err as Error).message))
  return { vehicleId, tripId: trip?.id ?? null }
}

// ── Alerts: over-speed and geofence enter / leave ─────────────────────────────
const settingsCache = new Map<number, { at: number; speedLimit: number }>()
async function speedLimitFor(tenantId: number) {
  const c = settingsCache.get(tenantId)
  if (c && Date.now() - c.at < 60_000) return c.speedLimit
  const { rows } = await poolForTenant(tenantId).query('SELECT speed_limit FROM fleet_settings WHERE tenant_id = $1', [tenantId])
  const speedLimit = Number(rows[0]?.speed_limit ?? 80)
  settingsCache.set(tenantId, { at: Date.now(), speedLimit })
  return speedLimit
}
export const forgetFleetSettings = (tenantId: number) => settingsCache.delete(tenantId)

const OVERSPEED_COOLDOWN_MIN = 10

async function checkAlerts(tenantId: number, vehicleId: number, driverId: number | null, tripId: number | null, p: TrackPoint) {
  const db = poolForTenant(tenantId)
  const { rows: [v] } = await db.query('SELECT reg_no, inside_geofences, last_overspeed_at FROM fleet_vehicles WHERE id = $1', [vehicleId])
  if (!v) return
  const alert = (kind: string, message: string, geofenceId: number | null = null) => db.query(
    `INSERT INTO fleet_alerts (tenant_id, vehicle_id, driver_id, trip_id, kind, message, lat, lng, speed, geofence_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [tenantId, vehicleId, driverId, tripId, kind, message.slice(0, 300), p.lat, p.lng, p.speed ?? null, geofenceId])

  // Over-speed — at most one alert per vehicle every few minutes
  const limit = await speedLimitFor(tenantId)
  if (limit > 0 && p.speed != null && p.speed > limit &&
      (!v.last_overspeed_at || Date.now() - new Date(v.last_overspeed_at).getTime() > OVERSPEED_COOLDOWN_MIN * 60_000)) {
    await alert('overspeed', `${v.reg_no} at ${Math.round(p.speed)} km/h (limit ${limit})`)
    await db.query('UPDATE fleet_vehicles SET last_overspeed_at = NOW() WHERE id = $1', [vehicleId])
  }

  // Geofences — compare the zones the vehicle is in now with the last point
  const { rows: zones } = await db.query('SELECT id, name, lat, lng, radius_m, alert_enter, alert_exit FROM fleet_geofences WHERE tenant_id = $1 AND active', [tenantId])
  const was = new Set<number>(v.inside_geofences ?? [])
  const now = new Set<number>(zones.filter(z => haversineKm(z.lat, z.lng, p.lat, p.lng) * 1000 <= z.radius_m).map(z => z.id))
  for (const z of zones) {
    if (now.has(z.id) && !was.has(z.id) && z.alert_enter) await alert('geofence_enter', `${v.reg_no} entered ${z.name}`, z.id)
    if (!now.has(z.id) && was.has(z.id) && z.alert_exit) await alert('geofence_exit', `${v.reg_no} left ${z.name}`, z.id)
  }
  const nowList = [...now].sort((a, b) => a - b), wasList = [...was].sort((a, b) => a - b)
  if (nowList.join() !== wasList.join()) await db.query('UPDATE fleet_vehicles SET inside_geofences = $2 WHERE id = $1', [vehicleId, nowList])
}
