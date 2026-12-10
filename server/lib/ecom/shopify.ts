/**
 * Shopify — Admin REST API with a custom app's Admin API access token.
 * Store owner: Settings → Apps → Develop apps → create app → Admin API scopes
 *   read_orders, read_products, write_products, read_inventory, write_inventory, read_locations
 * → install → copy the Admin API access token (and the API secret key, for webhooks).
 * creds: { domain: 'mystore.myshopify.com', token, apiSecret?, apiVersion? }
 */
import crypto from 'node:crypto'
import { http, num, r2, gstRate } from './http.js'
import { StoreError, type Channel, type Connector, type ExtListing, type ExtOrder, type OrderLine } from './types.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const API_VERSION = '2025-07'

const shopDomain = (ch: Channel) => {
  const d = String(ch.creds.domain || ch.storeUrl).trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(d)) throw new StoreError('Enter the store\'s myshopify.com address, e.g. mystore.myshopify.com')
  return d
}
const base = (ch: Channel) => `https://${shopDomain(ch)}/admin/api/${ch.creds.apiVersion || API_VERSION}`
const call = <T = J>(ch: Channel, path: string, o: { method?: string; body?: unknown } = {}) => {
  if (!ch.creds.token) throw new StoreError('Admin API access token is missing.')
  return http<T>(path.startsWith('http') ? path : `${base(ch)}${path}`, { ...o, headers: { 'X-Shopify-Access-Token': ch.creds.token } })
}
const nextLink = (h: Headers) => /<([^>]+)>;\s*rel="next"/.exec(h.get('link') ?? '')?.[1] ?? null

/** All pages of a list endpoint (Shopify cursor pagination via the Link header) */
async function all(ch: Channel, path: string, key: string, max = 2500): Promise<J[]> {
  const out: J[] = []
  let url: string | null = path
  while (url && out.length < max) {
    const { data, headers }: { data: J; headers: Headers } = await call(ch, url)
    out.push(...(data[key] ?? []))
    url = nextLink(headers)
  }
  return out
}

function toOrder(o: J, defaultTax: number): ExtOrder {
  const incl = !!o.taxes_included
  const lines: OrderLine[] = (o.line_items ?? []).map((li: J) => {
    const gross = num(li.price) * num(li.quantity)
    const disc = (li.discount_allocations ?? []).reduce((s: number, d: J) => s + num(d.amount), 0) || num(li.total_discount)
    const tax = (li.tax_lines ?? []).reduce((s: number, t: J) => s + num(t.price), 0)
    const net = r2(gross - disc - (incl ? tax : 0))
    const rate = (li.tax_lines ?? []).reduce((s: number, t: J) => s + num(t.rate), 0)
    return {
      externalProductId: String(li.product_id ?? ''), externalVariantId: String(li.variant_id ?? ''), sku: String(li.sku ?? ''),
      name: [li.title, li.variant_title].filter(Boolean).join(' — ') || li.name, qty: num(li.quantity), net, tax: r2(tax),
      taxPct: rate > 0 ? r2(rate * 100) : tax > 0 ? gstRate(tax, net, defaultTax) : 0,
    }
  })
  const ship = (o.shipping_lines ?? []).reduce((a: { net: number; tax: number }, s: J) => {
    const tax = (s.tax_lines ?? []).reduce((x: number, t: J) => x + num(t.price), 0)
    const price = num(s.discounted_price ?? s.price)
    return { net: a.net + price - (incl ? tax : 0), tax: a.tax + tax }
  }, { net: 0, tax: 0 })
  const a = o.shipping_address ?? o.billing_address ?? {}
  const cust = o.customer ?? {}
  const gateways: string[] = o.payment_gateway_names ?? []
  const cod = gateways.some(g => /cash on delivery|\bcod\b/i.test(g))
  return {
    externalId: String(o.id), orderNo: String(o.name ?? o.order_number), date: o.created_at,
    customer: {
      name: a.name || [cust.first_name, cust.last_name].filter(Boolean).join(' ') || o.email || 'Online customer',
      email: o.email ?? cust.email ?? '', phone: a.phone || o.phone || cust.phone || '',
      address: [a.address1, a.address2, a.city, a.province, a.zip, a.country].filter(Boolean).join(', '), state: a.province ?? '',
    },
    currency: o.currency ?? 'INR', prepaid: !cod && ['paid', 'partially_refunded', 'refunded'].includes(o.financial_status),
    storeStatus: [o.financial_status, o.fulfillment_status ?? 'unfulfilled'].filter(Boolean).join(' / '),
    cancelled: !!o.cancelled_at || o.financial_status === 'voided', pending: false,
    lines, shipping: { net: r2(ship.net), tax: r2(ship.tax) }, total: num(o.total_price),
    refunds: (o.refunds ?? []).map((rf: J) => ({
      externalId: String(rf.id), date: rf.created_at, note: rf.note ?? '',
      amount: r2((rf.transactions ?? []).filter((t: J) => t.kind === 'refund' && t.status === 'success').reduce((s: number, t: J) => s + num(t.amount), 0)),
      lines: (rf.refund_line_items ?? []).map((rl: J) => ({ sku: String(rl.line_item?.sku ?? ''), externalVariantId: String(rl.line_item?.variant_id ?? ''), qty: num(rl.quantity), restock: rl.restock_type !== 'no_restock' })),
    })),
  }
}

const listing = (p: J, v: J): ExtListing => ({
  externalId: String(p.id), externalVariantId: String(v.id), sku: String(v.sku ?? ''),
  name: p.variants?.length > 1 ? `${p.title} — ${v.title}` : p.title, price: num(v.price), qty: v.inventory_quantity ?? null,
  meta: { inventoryItemId: String(v.inventory_item_id ?? '') },
})

export const shopify: Connector = {
  async test(ch) {
    const { data } = await call(ch, '/shop.json')
    const { data: loc } = await call(ch, '/locations.json')
    const primary = (loc.locations ?? []).find((l: J) => l.id === data.shop?.primary_location_id) ?? (loc.locations ?? []).find((l: J) => l.active)
    return { label: `${data.shop?.name} (${data.shop?.currency})`, state: { locationId: primary ? String(primary.id) : '' } }
  },
  async fetchOrders(ch, since) {
    const orders = await all(ch, `/orders.json?status=any&limit=250&updated_at_min=${encodeURIComponent(since.toISOString())}`, 'orders', 1000)
    return orders.map(o => toOrder(o, ch.settings.defaultTaxPct))
  },
  async fetchOrder(ch, id) {
    const { data } = await call(ch, `/orders/${encodeURIComponent(id)}.json`)
    return data.order ? toOrder(data.order, ch.settings.defaultTaxPct) : null
  },
  async fetchListings(ch) {
    const products = await all(ch, '/products.json?limit=250&fields=id,title,variants', 'products', 5000)
    return products.flatMap(p => (p.variants ?? []).map((v: J) => listing(p, v)))
  },
  async setStock(ch, items) {
    const locationId = String(ch.state.locationId ?? '')
    if (!locationId) throw new StoreError('No Shopify location yet — press "Test connection" again.')
    const out = []
    for (const it of items) {
      try {
        const inventoryItemId = String(it.link.meta.inventoryItemId ?? '')
        if (!inventoryItemId) throw new StoreError('Missing inventory item id — re-import the catalogue.')
        await call(ch, '/inventory_levels/set.json', { method: 'POST', body: { location_id: Number(locationId), inventory_item_id: Number(inventoryItemId), available: Math.max(0, Math.floor(it.qty)) } })
        out.push({ id: it.link.id })
      } catch (e) { out.push({ id: it.link.id, error: (e as Error).message }) }
    }
    return out
  },
  async setPrice(ch, link, price, mrp) {
    await call(ch, `/variants/${link.externalVariantId}.json`, { method: 'PUT', body: { variant: { id: Number(link.externalVariantId), price: price.toFixed(2), ...(mrp && mrp > price ? { compare_at_price: mrp.toFixed(2) } : {}) } } })
  },
  async createListing(ch, p) {
    const { data } = await call(ch, '/products.json', { method: 'POST', body: { product: { title: p.name, body_html: p.description, status: 'active', variants: [{ sku: p.sku, price: p.price.toFixed(2), inventory_management: 'shopify' }] } } })
    return listing(data.product, data.product.variants[0])
  },
  async registerWebhooks(ch, url) {
    const { data } = await call(ch, '/webhooks.json')
    const have = new Set((data.webhooks ?? []).filter((w: J) => w.address === url).map((w: J) => w.topic))
    const topics = ['orders/create', 'orders/updated', 'orders/cancelled', 'refunds/create']
    for (const topic of topics.filter(t => !have.has(t))) await call(ch, '/webhooks.json', { method: 'POST', body: { webhook: { topic, address: url, format: 'json' } } })
    return topics
  },
  parseWebhook(ch, headers, raw, body) {
    const sig = String(headers['x-shopify-hmac-sha256'] ?? '')
    const secret = ch.creds.apiSecret
    if (!secret) throw new StoreError('Add the app\'s API secret key to accept webhooks.')
    const want = crypto.createHmac('sha256', secret).update(raw).digest('base64')
    if (!sig || sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) throw new StoreError('Webhook signature does not match.', 401)
    const b = body as J
    const id = String(headers['x-shopify-topic'] ?? '').startsWith('refunds/') ? b.order_id : b.id
    return id ? { orderIds: [String(id)] } : { ignore: true }
  },
}
