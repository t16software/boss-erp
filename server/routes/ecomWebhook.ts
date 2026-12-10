/**
 * Public store webhooks  (/api/public/ecom/:token)  — no sign-in.
 * The token (master table ecom_webhook_keys) names the organisation and channel; the platform's
 * signature (HMAC of the raw body) proves the call came from the store. The order is then read
 * back from the store's API (never trusted from the body) and synced after the reply is sent,
 * so the store gets its 200 within its time limit.
 */
import { Router } from 'express'
import { masterPool, poolForTenant, runWithTenant } from '../db.js'
import { CONNECTORS, loadChannel, log, upsertOrder } from '../lib/ecom/sync.js'
import { StoreError } from '../lib/ecom/types.js'

const router = Router()

router.post('/:token', async (req, res) => {
  const token = String(req.params.token)
  if (!/^[A-Za-z0-9_-]{20,48}$/.test(token)) { res.status(404).end(); return }
  const { rows } = await masterPool.query('SELECT tenant_id, channel_id FROM ecom_webhook_keys WHERE token = $1', [token])
  if (!rows[0]) { res.status(404).end(); return }
  const { tenant_id: t, channel_id: id } = rows[0]
  const pool = poolForTenant(t)
  const ch = await loadChannel(pool, t, id).catch(() => null)
  const con = ch && CONNECTORS[ch.platform]
  if (!ch || !con?.parseWebhook) { res.status(404).end(); return }
  const raw = (req as typeof req & { rawBody?: Buffer }).rawBody ?? Buffer.from('')
  let parsed
  try { parsed = con.parseWebhook(ch, req.headers, raw, req.body, ch.creds.webhookSecret ?? '') }
  catch (e) {
    await log(pool, ch, 'webhook', false, (e as Error).message).catch(() => {})
    res.status(e instanceof StoreError && e.status === 401 ? 401 : 400).end(); return
  }
  res.status(200).json({ ok: true })
  if ('ignore' in parsed || !con.fetchOrder) return
  void runWithTenant(t, async () => {
    for (const orderId of parsed.orderIds) {
      try {
        const o = await con.fetchOrder!(ch, orderId)
        if (!o) continue
        const r = await upsertOrder(pool, ch, o)
        await log(pool, ch, 'webhook', true, `Order ${o.orderNo}: ${r}`)
      } catch (e) { await log(pool, ch, 'webhook', false, `Order ${orderId}: ${(e as Error).message}`).catch(() => {}) }
    }
  })
})

export default router
