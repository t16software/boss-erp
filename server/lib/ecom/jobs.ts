/**
 * Background sync. Every minute: for each organisation with E-Commerce Integration installed,
 * pull orders from channels that are due (Shopify / WooCommerce every 5 min — webhooks bring
 * them sooner; Amazon / Flipkart every 10 min) and push stock every 10 min, or within a minute
 * after a sale / refund changed stock ("dirty").
 * Disable with ECOM_SYNC=off (e.g. on extra API replicas; an advisory lock also stops doubles).
 */
import { poolForTenant } from '../../db.js'
import { listTenantIds } from '../tenant-db.js'
import { runChannel, takeStockDirty } from './sync.js'

const ORDER_MIN: Record<string, number> = { shopify: 5, woocommerce: 5, amazon: 10, flipkart: 10 }
const STOCK_MIN = 10
let busy = false
async function tick() {
  if (busy) return
  busy = true
  try {
    for (const t of await listTenantIds()) {
      try {
        const pool = poolForTenant(t)
        const { rows: f } = await pool.query(`SELECT 1 FROM feature_flags WHERE tenant_id = $1 AND key = 'ecommerce' AND enabled`, [t])
        if (!f[0]) continue
        const { rows } = await pool.query(
          `SELECT id, platform, orders_synced_at, stock_synced_at, (settings->>'stockSync')::boolean IS NOT FALSE AS stock_on
             FROM ecom_channels WHERE tenant_id = $1 AND active AND status <> 'New'`, [t])
        const isDirty = takeStockDirty(t)
        for (const ch of rows) {
          const ago = (d: Date | null) => (d ? (Date.now() - new Date(d).getTime()) / 60_000 : Infinity)
          const orders = ago(ch.orders_synced_at) >= (ORDER_MIN[ch.platform] ?? 10)
          const stock = ch.stock_on && (isDirty || ago(ch.stock_synced_at) >= STOCK_MIN)
          if (orders || stock) await runChannel(t, ch.id, { orders, stock })
        }
      } catch (e) {
        // A tenant without the tables yet (migration pending) or an unreachable DB — try next tick
        if (!/ecom_channels|does not exist/.test((e as Error).message)) console.error(`[ecom] tenant ${t}:`, (e as Error).message)
      }
    }
  } finally { busy = false }
}

export function startEcomJobs() {
  if (process.env.ECOM_SYNC === 'off' || process.env.NODE_ENV === 'test') return
  // A run that fails as a whole (e.g. the database briefly unreachable) is retried next minute
  const run = () => { tick().catch(e => console.error('[ecom] jobs:', (e as Error).message)) }
  setTimeout(run, 20_000)
  setInterval(run, 60_000).unref()
}
