/**
 * E-Commerce Integration extension  (/api/ecommerce)  — module key "ecommerce"
 *
 *   /channels                 connected stores: add / edit / test / register webhooks / sync now
 *   /orders                   orders pulled from the stores, what they became; invoice now, skip, record refund
 *   /links                    ERP product ↔ store listing; import catalogue, publish product, push price
 *   /log                      recent sync activity
 * Public webhooks are in routes/ecomWebhook.ts. The sync itself is lib/ecom/sync.ts.
 */
import crypto from 'node:crypto'
import { Router, type Request, type RequestHandler } from 'express'
import pool, { masterPool } from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError } from '../lib/sales-rules.js'
import { CONNECTORS, PLATFORM_LABEL, importListings, loadChannel, log, manualRefund, publishProduct, pushPrice, runChannel, sealCreds, toChannel, upsertOrder } from '../lib/ecom/sync.js'
import { DEFAULT_SETTINGS, type Platform } from '../lib/ecom/types.js'

const router = Router()
router.use(authenticate)
const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'ecommerce'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'E-Commerce Integration is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
const WRITERS = requireRole('Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant')
const ADMINS = requireRole('Super Admin', 'Admin')

const PLATFORMS: Platform[] = ['shopify', 'woocommerce', 'amazon', 'flipkart']
/** Credential fields per platform; secrets are never sent back to the browser */
const CRED_FIELDS: Record<Platform, { key: string; secret: boolean }[]> = {
  shopify: [{ key: 'domain', secret: false }, { key: 'token', secret: true }, { key: 'apiSecret', secret: true }],
  woocommerce: [{ key: 'url', secret: false }, { key: 'key', secret: true }, { key: 'secret', secret: true }],
  amazon: [{ key: 'sellerId', secret: false }, { key: 'marketplaceId', secret: false }, { key: 'region', secret: false }, { key: 'clientId', secret: false }, { key: 'clientSecret', secret: true }, { key: 'refreshToken', secret: true }],
  flipkart: [{ key: 'appId', secret: false }, { key: 'appSecret', secret: true }, { key: 'locationId', secret: false }],
}
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)

/** Channel as the browser sees it: plain fields shown, secrets only as "set" */
function publicChannel(r: Record<string, unknown>) {
  const ch = toChannel(r)
  const creds: Record<string, string | boolean> = {}
  for (const f of CRED_FIELDS[ch.platform]) creds[f.key] = f.secret ? !!ch.creds[f.key] : ch.creds[f.key] ?? ''
  const { credentials: _c, state, ...rest } = r
  const s = (state ?? {}) as Record<string, unknown>
  return { ...toCamel(rest), creds, settings: ch.settings, webhooks: s.webhooks ?? null, label: s.label ?? '' }
}

function cleanSettings(b: unknown) {
  const s = (b ?? {}) as Record<string, unknown>
  const n = (v: unknown, d: number, max: number) => { const x = Number(v); return Number.isFinite(x) && x >= 0 && x <= max ? x : d }
  const importFrom = str(s.importFrom, 10)
  if (importFrom && !/^\d{4}-\d{2}-\d{2}$/.test(importFrom)) throw new RuleError('Import start date is not valid.')
  return {
    autoInvoice: s.autoInvoice === undefined ? DEFAULT_SETTINGS.autoInvoice : !!s.autoInvoice,
    stockSync: s.stockSync === undefined ? DEFAULT_SETTINGS.stockSync : !!s.stockSync,
    stockBuffer: n(s.stockBuffer, 0, 100000),
    customerMode: s.customerMode === 'channel' ? 'channel' : 'match',
    holdUnmapped: s.holdUnmapped === undefined ? true : !!s.holdUnmapped,
    defaultTaxPct: n(s.defaultTaxPct, 18, 100),
    restockOnRefund: s.restockOnRefund === undefined ? true : !!s.restockOnRefund,
    branchCode: str(s.branchCode, 20), importFrom,
  }
}

// ── Channels ──────────────────────────────────────────────────────────────────
router.get('/channels', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.*, (SELECT COUNT(*)::int FROM ecom_orders o WHERE o.channel_id = c.id) AS orders,
            (SELECT COUNT(*)::int FROM ecom_orders o WHERE o.channel_id = c.id AND o.status IN ('Needs Mapping','Error')) AS attention,
            (SELECT COUNT(*)::int FROM ecom_product_links k WHERE k.channel_id = c.id AND k.product_id IS NOT NULL) AS linked
       FROM ecom_channels c WHERE c.tenant_id = $1 ORDER BY c.id`, [req.user!.tenantId])
  res.json(rows.map(publicChannel))
})

router.post('/channels', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as Record<string, unknown>
  const platform = String(b.platform) as Platform
  if (!PLATFORMS.includes(platform)) throw new RuleError('Choose a platform.')
  const name = str(b.name, 80) || PLATFORM_LABEL[platform]
  const creds: Record<string, string> = {}
  for (const f of CRED_FIELDS[platform]) creds[f.key] = str((b.creds as Record<string, unknown> | undefined)?.[f.key], 2000)
  const settings = { ...cleanSettings(b.settings), ...(platform === 'amazon' || platform === 'flipkart' ? { customerMode: 'channel' } : {}) }
  const { rows } = await pool.query(
    `INSERT INTO ecom_channels (tenant_id, platform, name, store_url, credentials, settings) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [t, platform, name, str(creds.domain || creds.url, 200), sealCreds(creds), JSON.stringify(settings)])
  res.status(201).json(publicChannel(rows[0]))
})

router.put('/channels/:id', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, ch = await loadChannel(pool, t, Number(req.params.id)), b = req.body as Record<string, unknown>
  // A blank secret keeps the stored one
  const creds = { ...ch.creds }
  for (const f of CRED_FIELDS[ch.platform]) {
    const v = (b.creds as Record<string, unknown> | undefined)?.[f.key]
    if (typeof v === 'string' && (v.trim() || !f.secret)) creds[f.key] = str(v, 2000)
  }
  const { rows } = await pool.query(
    `UPDATE ecom_channels SET name = $3, store_url = $4, credentials = $5, settings = $6, active = $7 WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    [ch.id, t, str(b.name, 80) || ch.name, str(creds.domain || creds.url, 200), sealCreds(creds), JSON.stringify(cleanSettings(b.settings)), b.active === undefined ? true : !!b.active])
  res.json(publicChannel(rows[0]))
})

router.delete('/channels/:id', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM ecom_orders WHERE channel_id = $1 AND invoice_id IS NOT NULL', [id])
  const { rowCount } = await pool.query('DELETE FROM ecom_channels WHERE id = $1 AND tenant_id = $2', [id, t])
  if (!rowCount) { res.status(404).json({ error: 'Channel not found' }); return }
  await masterPool.query('DELETE FROM ecom_webhook_keys WHERE tenant_id = $1 AND channel_id = $2', [t, id])
  res.json({ ok: true, invoicesKept: rows[0].n })
})

router.post('/channels/:id/test', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, ch = await loadChannel(pool, t, Number(req.params.id))
  try {
    const r = await CONNECTORS[ch.platform].test(ch)
    const state = { ...ch.state, ...(r.state ?? {}), label: r.label }
    await pool.query(`UPDATE ecom_channels SET status = 'Connected', last_error = '', state = $2 WHERE id = $1`, [ch.id, JSON.stringify(state)])
    await log(pool, ch, 'connect', true, `Connected: ${r.label}`)
    res.json({ ok: true, label: r.label })
  } catch (e) {
    const msg = (e as Error).message
    await pool.query(`UPDATE ecom_channels SET status = 'Error', last_error = $2 WHERE id = $1`, [ch.id, msg.slice(0, 1000)])
    await log(pool, ch, 'connect', false, msg)
    res.json({ ok: false, error: msg })
  }
})

/** Public API base the store calls. PUBLIC_API_URL is the server origin (as for CRM lead capture), e.g. https://erp.example.com */
function apiBase(req: Request) {
  const origin = (process.env.PUBLIC_API_URL ?? '').replace(/\/+$/, '').replace(/\/api$/, '')
  if (origin) return `${origin}/api`
  const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol).split(',')[0]
  return `${proto}://${req.headers['x-forwarded-host'] ?? req.get('host')}/api`
}

router.post('/channels/:id/webhooks', ADMINS, async (req, res) => {
  const t = req.user!.tenantId, ch = await loadChannel(pool, t, Number(req.params.id))
  const con = CONNECTORS[ch.platform]
  if (!con.registerWebhooks) throw new RuleError(`${PLATFORM_LABEL[ch.platform]} has no order webhooks — orders are checked every 10 minutes.`)
  const base = apiBase(req)
  if (!/^https:\/\//.test(base)) throw new RuleError(`Webhooks need a public https address (now ${base}). Set PUBLIC_API_URL on the server, e.g. https://erp.example.com.`)
  if (ch.platform === 'shopify' && !ch.creds.apiSecret) throw new RuleError('Add the app\'s API secret key first — it signs Shopify webhooks.')
  const { rows } = await masterPool.query('SELECT token FROM ecom_webhook_keys WHERE tenant_id = $1 AND channel_id = $2', [t, ch.id])
  const token = rows[0]?.token ?? crypto.randomBytes(24).toString('base64url')
  if (!rows[0]) await masterPool.query('INSERT INTO ecom_webhook_keys (token, tenant_id, channel_id) VALUES ($1,$2,$3)', [token, t, ch.id])
  const secret = ch.platform === 'shopify' ? ch.creds.apiSecret : (ch.creds.webhookSecret || crypto.randomBytes(24).toString('base64url'))
  if (!ch.creds.webhookSecret && ch.platform !== 'shopify') await pool.query('UPDATE ecom_channels SET credentials = $2 WHERE id = $1', [ch.id, sealCreds({ ...ch.creds, webhookSecret: secret })])
  const url = `${base}/public/ecom/${token}`
  const topics = await con.registerWebhooks({ ...ch, creds: { ...ch.creds, webhookSecret: secret } }, url, secret)
  await pool.query(`UPDATE ecom_channels SET state = state || $2 WHERE id = $1`, [ch.id, JSON.stringify({ webhooks: { url, topics, at: new Date().toISOString() } })])
  await log(pool, ch, 'webhook', true, `Webhooks registered: ${topics.join(', ')}`)
  res.json({ url, topics })
})

router.post('/channels/:id/sync', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id), what = String((req.body as { what?: string }).what ?? 'all')
  const ch = await loadChannel(pool, t, id)
  if (ch.platform && (await pool.query('SELECT status FROM ecom_channels WHERE id = $1', [id])).rows[0]?.status === 'New') throw new RuleError('Test the connection first.')
  const r = await runChannel(t, id, { orders: what !== 'stock', stock: what !== 'orders', forceStock: what === 'stock' })
  if ((r as { busy?: boolean }).busy) throw new RuleError('A sync for this channel is already running — try again in a minute.')
  res.json(r)
})

// ── Orders ────────────────────────────────────────────────────────────────────
router.get('/orders', async (req, res) => {
  const t = req.user!.tenantId, ch = Number(req.query.channelId) || null
  const { rows } = await pool.query(
    `SELECT o.*, c.name AS channel_name, c.platform FROM ecom_orders o JOIN ecom_channels c ON c.id = o.channel_id
      WHERE o.tenant_id = $1 AND ($2::int IS NULL OR o.channel_id = $2) ORDER BY o.order_date DESC LIMIT 2000`, [t, ch])
  res.json(rows.map(toCamel))
})

async function orderChannel(t: number, orderId: number) {
  const { rows } = await pool.query('SELECT channel_id, external_id FROM ecom_orders WHERE id = $1 AND tenant_id = $2', [orderId, t])
  if (!rows[0]) throw Object.assign(new RuleError('Order not found.'), { status: 404 })
  return { ch: await loadChannel(pool, t, rows[0].channel_id), externalId: rows[0].external_id as string }
}

/** Invoice now (after mapping SKUs, or when auto-invoice is off), or retry an order in error */
router.post('/orders/:id/invoice', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id)
  const { ch, externalId } = await orderChannel(t, id)
  await pool.query(`UPDATE ecom_orders SET status = CASE WHEN status IN ('Skipped','Error','Needs Mapping') THEN 'New' ELSE status END WHERE id = $1`, [id])
  // Fresh copy from the store when it can give one; else the stored lines
  const con = CONNECTORS[ch.platform]
  const fresh = con.fetchOrder ? await con.fetchOrder(ch, externalId).catch(() => null) : null
  let result: string
  if (fresh) result = await upsertOrder(pool, ch, fresh, { forceInvoice: true })
  else {
    const { rows: [o] } = await pool.query('SELECT * FROM ecom_orders WHERE id = $1', [id])
    result = await upsertOrder(pool, ch, {
      externalId, orderNo: o.order_no, date: new Date(o.order_date).toISOString(), customer: { name: o.customer_name, email: o.customer_email, phone: o.customer_phone, address: o.ship_to, state: '' },
      currency: o.currency, prepaid: o.payment === 'Prepaid', storeStatus: o.store_status, cancelled: o.status === 'Cancelled', pending: false,
      lines: (o.lines ?? []).filter((l: { shipping?: boolean }) => !l.shipping), shipping: (o.lines ?? []).filter((l: { shipping?: boolean }) => l.shipping).reduce((s: { net: number; tax: number }, l: { net: number; tax: number }) => ({ net: s.net + l.net, tax: s.tax + l.tax }), { net: 0, tax: 0 }),
      total: Number(o.total), refunds: [],
    }, { forceInvoice: true })
  }
  const { rows } = await pool.query('SELECT o.*, c.name AS channel_name, c.platform FROM ecom_orders o JOIN ecom_channels c ON c.id = o.channel_id WHERE o.id = $1', [id])
  res.json({ result, order: toCamel(rows[0]) })
})

router.post('/orders/:id/skip', WRITERS, async (req, res) => {
  const { rowCount } = await pool.query(`UPDATE ecom_orders SET status = 'Skipped', updated_at = NOW() WHERE id = $1 AND tenant_id = $2 AND invoice_id IS NULL`, [Number(req.params.id), req.user!.tenantId])
  if (!rowCount) throw new RuleError('Only orders without an invoice can be skipped.')
  res.json({ ok: true })
})

router.post('/orders/:id/refund', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, id = Number(req.params.id), b = req.body as Record<string, unknown>
  const { ch } = await orderChannel(t, id)
  const lines = (Array.isArray(b.lines) ? b.lines : []).map((l: Record<string, unknown>) => ({ sku: str(l.sku, 120), qty: Math.max(0, Math.floor(Number(l.qty) || 0)) }))
  const result = await manualRefund(pool, ch, id, { amount: Math.round((Number(b.amount) || 0) * 100) / 100, lines, restock: b.restock !== false, note: str(b.note, 300) })
  res.json({ result })
})

// ── Product links ─────────────────────────────────────────────────────────────
router.get('/links', async (req, res) => {
  const t = req.user!.tenantId, ch = Number(req.query.channelId) || null
  const { rows } = await pool.query(
    `SELECT k.*, c.name AS channel_name, c.platform, p.code AS product_code, p.name AS product_name, p.stock_qty, p.selling_price
       FROM ecom_product_links k JOIN ecom_channels c ON c.id = k.channel_id LEFT JOIN products p ON p.id = k.product_id
      WHERE k.tenant_id = $1 AND ($2::int IS NULL OR k.channel_id = $2) ORDER BY (k.product_id IS NULL) DESC, k.external_name LIMIT 5000`, [t, ch])
  res.json(rows.map(toCamel))
})

router.post('/channels/:id/import-listings', WRITERS, async (req, res) => {
  const ch = await loadChannel(pool, req.user!.tenantId, Number(req.params.id))
  res.json(await importListings(pool, ch))
})

router.post('/channels/:id/publish', WRITERS, async (req, res) => {
  const ch = await loadChannel(pool, req.user!.tenantId, Number(req.params.id))
  res.json(await publishProduct(pool, ch, Number((req.body as { productId?: unknown }).productId)))
})

router.put('/links/:id', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as { productId?: unknown; syncStock?: unknown }
  const productId = b.productId === null || b.productId === '' ? null : Number(b.productId)
  if (productId) {
    const { rowCount } = await pool.query('SELECT 1 FROM products WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL', [productId, t])
    if (!rowCount) throw new RuleError('Product not found.')
  }
  const { rows } = await pool.query(
    `UPDATE ecom_product_links SET product_id = $3, sync_stock = $4, pushed_qty = CASE WHEN product_id IS DISTINCT FROM $3 THEN NULL ELSE pushed_qty END
      WHERE id = $1 AND tenant_id = $2 RETURNING *`, [Number(req.params.id), t, productId, b.syncStock === undefined ? true : !!b.syncStock])
  if (!rows[0]) { res.status(404).json({ error: 'Link not found' }); return }
  res.json(toCamel(rows[0]))
})

/** Link a store SKU by hand (platforms that can't list their catalogue, or a missing listing) */
router.post('/channels/:id/links', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, ch = await loadChannel(pool, t, Number(req.params.id)), b = req.body as Record<string, unknown>
  const sku = str(b.sku, 120), productId = Number(b.productId) || null
  if (!sku) throw new RuleError('Enter the store SKU.')
  const con = CONNECTORS[ch.platform]
  const found = con.lookupSkus ? (await con.lookupSkus(ch, [sku]))[0] : null
  const { rows } = await pool.query(
    `INSERT INTO ecom_product_links (tenant_id, channel_id, product_id, external_id, external_variant_id, external_sku, external_name, external_price, external_qty, meta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (channel_id, external_id, external_variant_id) DO UPDATE SET product_id = EXCLUDED.product_id RETURNING *`,
    [t, ch.id, productId, found?.externalId ?? sku, found?.externalVariantId ?? sku, sku, found?.name ?? str(b.name, 250) ?? sku, found?.price ?? null, found?.qty ?? null, JSON.stringify(found?.meta ?? {})])
  res.status(201).json({ ...toCamel(rows[0]), foundOnStore: !!found })
})

router.delete('/links/:id', WRITERS, async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM ecom_product_links WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), req.user!.tenantId])
  if (!rowCount) { res.status(404).json({ error: 'Link not found' }); return }
  res.json({ ok: true })
})

router.post('/links/:id/price', WRITERS, async (req, res) => {
  const t = req.user!.tenantId, b = req.body as { price?: unknown; mrp?: unknown }
  const { rows } = await pool.query('SELECT channel_id FROM ecom_product_links WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), t])
  if (!rows[0]) { res.status(404).json({ error: 'Link not found' }); return }
  const ch = await loadChannel(pool, t, rows[0].channel_id)
  const price = await pushPrice(pool, ch, Number(req.params.id), Number(b.price) > 0 ? Number(b.price) : undefined, Number(b.mrp) > 0 ? Number(b.mrp) : undefined)
  res.json({ ok: true, price })
})

// ── Log ───────────────────────────────────────────────────────────────────────
router.get('/log', async (req, res) => {
  const t = req.user!.tenantId, ch = Number(req.query.channelId) || null
  const { rows } = await pool.query(
    `SELECT l.*, c.name AS channel_name FROM ecom_sync_log l LEFT JOIN ecom_channels c ON c.id = l.channel_id
      WHERE l.tenant_id = $1 AND ($2::int IS NULL OR l.channel_id = $2) ORDER BY l.id DESC LIMIT 300`, [t, ch])
  res.json(rows.map(toCamel))
})

export default router
