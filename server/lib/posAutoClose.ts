/**
 * POS auto-close (POS → Config → Shift & cash → Close shifts automatically). Every minute, for each
 * organisation that turned it on: every shift still open from before the latest closing time
 * (in the organisation's time zone) is closed — whether or not anyone is signed in.
 *
 *   closing time 23:00, now 23:05 → shifts opened before 23:00 today are closed
 *   a night shift opened at 23:30 stays open until 23:00 tomorrow
 *   server down at 23:00 → closed at the next run (the shift's closed time is still 23:00)
 *
 * Nobody counted the drawer: the closing balance and difference stay empty, `auto_closed` is set,
 * and the closing email says the cash was not counted. Closing is one UPDATE … WHERE status = 'Open',
 * so two API replicas never close (or email) the same shift twice.
 * Disable with POS_AUTOCLOSE=off.
 */
import pool, { masterPool, runWithTenant, PLATFORM_TENANT_ID } from '../db.js'
import { listTenantIds } from './tenant-db.js'
import { loadPosSettings } from './posSettings.js'
import { notifyPosSession, sessionBills, summarise, type SessionRow } from './posSession.js'

/** Close one organisation's overdue shifts; returns how many were closed */
export async function autoCloseShifts(tenantId: number): Promise<number> {
  return runWithTenant(tenantId, async () => {
    const settings = await loadPosSettings(tenantId)
    if (!settings.autoClose) return 0
    const { rows: [t] } = await masterPool.query<{ timezone: string }>('SELECT timezone FROM tenants WHERE id = $1', [tenantId])
    const tz = t?.timezone || 'Asia/Kolkata'
    // The latest closing time that has passed: today's, or yesterday's if today's is still ahead
    const { rows: [c] } = await pool.query<{ cutoff: Date }>(
      `WITH c AS (SELECT (date_trunc('day', now() AT TIME ZONE $1) + $2::time) AT TIME ZONE $1 AS today_cut)
       SELECT CASE WHEN today_cut > now() THEN today_cut - interval '1 day' ELSE today_cut END AS cutoff FROM c`,
      [tz, settings.autoCloseTime])
    const { rows: open } = await pool.query<SessionRow>(
      `SELECT * FROM pos_cash_sessions WHERE tenant_id = $1 AND status = 'Open' AND opened_at < $2 ORDER BY id`, [tenantId, c.cutoff])
    let closed = 0
    for (const s of open) {
      const closedAt = new Date(c.cutoff).toISOString()
      const expected = summarise(s, await sessionBills(pool, tenantId, { ...s, closed_at: closedAt })).expected
      const note = `Closed automatically at ${settings.autoCloseTime} — cash not counted.`
      const { rowCount } = await pool.query(
        `UPDATE pos_cash_sessions SET status = 'Closed', closed_at = $1, closing_balance = NULL, expected_balance = $2::numeric,
                difference = NULL, auto_closed = TRUE, notes = CASE WHEN COALESCE(notes, '') = '' THEN $3 ELSE notes || ' · ' || $3 END
          WHERE id = $4 AND tenant_id = $5 AND status = 'Open'`,
        [closedAt, expected, note, s.id, tenantId])
      if (!rowCount) continue                 // closed meanwhile (by the cashier or another replica)
      closed++
      console.info(`[pos] t${tenantId}: shift ${s.id} (${s.counter_name || 'POS'}, ${s.cashier_name}) closed automatically at ${settings.autoCloseTime}`)
      await notifyPosSession(tenantId, s.id, 'closed')
    }
    return closed
  })
}

let busy = false
async function tick() {
  if (busy) return
  busy = true
  try {
    for (const id of [PLATFORM_TENANT_ID, ...await listTenantIds()]) {
      try { await autoCloseShifts(id) }
      catch (e) {
        // A tenant without the column yet (migration pending) or an unreachable DB — try next minute
        if (!/auto_closed|does not exist/.test((e as Error).message)) console.error(`[pos] auto-close t${id}:`, (e as Error).message)
      }
    }
  } finally { busy = false }
}

export function startPosAutoClose() {
  if (process.env.POS_AUTOCLOSE === 'off' || process.env.NODE_ENV === 'test') return
  const run = () => { tick().catch(e => console.error('[pos] auto-close:', (e as Error).message)) }
  setTimeout(run, 30_000)
  setInterval(run, 60_000).unref()
}
