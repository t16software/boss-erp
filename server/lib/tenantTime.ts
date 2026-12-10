/**
 * Calendar days in the organisation's time zone (Settings → timezone, default Asia/Kolkata).
 * The server and database usually run in UTC, so "today" and "this timestamp's date" must be
 * worked out in the tenant's zone — otherwise anything after midnight IST lands on the previous day.
 */
import type { Pool, PoolClient } from 'pg'

type Q = Pick<Pool | PoolClient, 'query'>
const cache = new Map<number, { tz: string; at: number }>()

export async function tenantTimeZone(db: Q, tenantId: number): Promise<string> {
  const hit = cache.get(tenantId)
  if (hit && Date.now() - hit.at < 60_000) return hit.tz
  const { rows } = await db.query('SELECT timezone FROM system_config WHERE tenant_id = $1', [tenantId])
  let tz = String(rows[0]?.timezone || 'Asia/Kolkata')
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }) } catch { tz = 'Asia/Kolkata' }
  cache.set(tenantId, { tz, at: Date.now() })
  return tz
}

/** YYYY-MM-DD of a moment in a time zone */
export const dayIn = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

/** Today in the tenant's time zone */
export const tenantToday = async (db: Q, tenantId: number) => dayIn(new Date(), await tenantTimeZone(db, tenantId))
