/**
 * WhatsApp background work, every minute for organisations with the extension installed and
 * connected: automatic notifications (status changes, overdue reminders) and campaign sending.
 * Disable with WHATSAPP_JOBS=off (e.g. on extra API replicas; an advisory lock also stops doubles).
 */
import { poolForTenant, runWithTenant } from '../../db.js'
import { listTenantIds } from '../tenant-db.js'
import { runCampaigns, runNotifications } from './service.js'

let busy = false
async function tick() {
  if (busy) return
  busy = true
  try {
    for (const t of await listTenantIds()) {
      const pool = poolForTenant(t)
      try {
        const { rows } = await pool.query(
          `SELECT 1 FROM feature_flags f JOIN wa_settings s ON s.tenant_id = f.tenant_id WHERE f.tenant_id = $1 AND f.key = 'whatsapp' AND f.enabled AND s.status = 'Connected'`, [t])
        if (!rows[0]) continue
        const lock = await pool.connect()
        try {
          const { rows: [l] } = await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`wa:${t}`])
          if (!l.ok) continue
          await runWithTenant(t, async () => {
            await runCampaigns(pool, t).catch(e => console.error(`[wa] campaigns t${t}:`, (e as Error).message))
            await runNotifications(pool, t).catch(e => console.error(`[wa] notifications t${t}:`, (e as Error).message))
          })
          await lock.query('SELECT pg_advisory_unlock(hashtext($1))', [`wa:${t}`])
        } finally { lock.release() }
      } catch (e) {
        if (!/wa_settings|does not exist/.test((e as Error).message)) console.error(`[wa] tenant ${t}:`, (e as Error).message)
      }
    }
  } finally { busy = false }
}

export function startWhatsAppJobs() {
  if (process.env.WHATSAPP_JOBS === 'off' || process.env.NODE_ENV === 'test') return
  // A run that fails as a whole (e.g. the database briefly unreachable) is retried next minute
  const run = () => { tick().catch(e => console.error('[wa] jobs:', (e as Error).message)) }
  setTimeout(run, 30_000)
  setInterval(run, 60_000).unref()
}
