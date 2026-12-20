/**
 * WooCommerce — REST API v3 with a consumer key / secret (WooCommerce → Settings → Advanced →
 * REST API → Add key, permissions Read/Write). HTTPS only; the keys go as query parameters,
 * which works even where the host strips the Authorization header.
 * creds: { url: 'https://shop.example.com', key: 'ck_…', secret: 'cs_…' }
 */
import crypto from 'node:crypto'
import { http, num, r2, gstRate } from './http.js'
import { StoreError, type Channel, type Connector, type ExtListing, type ExtOrder, type OrderLine } from './types.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

function siteUrl(ch: Channel) {
  const u = String(ch.creds.url || ch.storeUrl).trim().replace(/\/+$/, '')
  if (!/^https:\/\/[^\s/]+/i.test(u)) throw new StoreError('Enter the store address starting with https://')
  return u
}
function url(ch: Channel, path: string, q: Record<string, string | number> = {}) {
  if (!ch.creds.key || !ch.creds.secret) throw new StoreError('Consumer key and secret are required.')
  const p = new URLSearchParams({ ...Object.fromEntries(Object.entries(q).map(([k, v]) => [k, String(v)])), consumer_key: ch.creds.key, consumer_secret: ch.creds.secret })
  return `${siteUrl(ch)}/wp-json/wc/v3${path}?${p}`
}
const call = <T = J>(ch: Channel, path: string, o: { method?: string; body?: unknown; q?: Record<string, string | number> } = {}) => http<T>(url(ch, path, o.q), { method: o.method, body: o.body })

async function pages(ch: Channel, path: string, q: Record<string, string | number>, max = 2000): Promise<J[]> {
  const out: J[] = []
  for (let page = 1; out.length < max; page++) {
    const { data, headers } = await call<J[]>(ch, path, { q: { ...q, per_page: 100, page } })
    out.push(...data)
    const total = Number(headers.get('x-wp-totalpages') ?? 1)
    if (page >= total || data.length === 0) break
  }
  return out
}

/** Order statuses that are real sales; pending / failed / draft are not billed yet */
const BILLABLE = ['processing', 'on-hold', 'completed', 'refunded']

async function toOrder(ch: Channel, o: J): Promise<ExtOrder> {
  const lines: OrderLine[] = (o.line_items ?? []).map((li: J) => {
    const net = num(li.total), tax = num(li.total_tax)
    return {
      externalProductId: String(li.product_id ?? ''), externalVariantId: String(li.variation_id || li.product_id || ''), sku: String(li.sku ?? ''),
      name: li.name, qty: num(li.quantity), net: r2(net), tax: r2(tax), taxPct: gstRate(tax, net, tax > 0 ? ch.settings.defaultTaxPct : 0),
    }
  })
  const b = o.billing ?? {}, s = o.shipping ?? {}
  const addr = s.address_1 ? s : b
  // Refund line items come from the refunds endpoint (quantities are negative there)
  let refunds: ExtOrder['refunds'] = []
  if ((o.refunds ?? []).length) {
    const { data } = await call<J[]>(ch, `/orders/${o.id}/refunds`)
    refunds = data.map(rf => ({
      externalId: String(rf.id), date: rf.date_created_gmt ? `${rf.date_created_gmt}Z` : rf.date_created, amount: Math.abs(num(rf.amount)), note: rf.reason ?? '',
      lines: (rf.line_items ?? []).map((rl: J) => ({ sku: String(rl.sku ?? ''), externalVariantId: String(rl.variation_id || rl.product_id || ''), qty: Math.abs(num(rl.quantity)), restock: ch.settings.restockOnRefund })),
    }))
  }
  return {
    externalId: String(o.id), orderNo: `#${o.number ?? o.id}`, date: o.date_created_gmt ? `${o.date_created_gmt}Z` : o.date_created,
    customer: {
      name: [b.first_name, b.last_name].filter(Boolean).join(' ') || b.company || b.email || 'Online customer', email: b.email ?? '', phone: b.phone || s.phone || '',
      address: [addr.address_1, addr.address_2, addr.city, addr.state, addr.postcode, addr.country].filter(Boolean).join(', '), state: addr.state ?? '',
    },
    currency: o.currency ?? 'INR', prepaid: o.payment_method !== 'cod' && !!o.date_paid,
    storeStatus: `${o.status}${o.payment_method_title ? ` / ${o.payment_method_title}` : ''}`,
    cancelled: o.status === 'cancelled', pending: !BILLABLE.includes(o.status) && o.status !== 'cancelled',
    lines, shipping: { net: r2(num(o.shipping_total)), tax: r2(num(o.shipping_tax)) }, total: num(o.total), refunds,
  }
}

const listing = (p: J, v?: J): ExtListing => ({
  externalId: String(p.id), externalVariantId: String(v?.id ?? p.id), sku: String((v ?? p).sku ?? ''),
  name: v ? `${p.name} — ${(v.attributes ?? []).map((a: J) => a.option).join(' / ')}` : p.name,
  price: (v ?? p).price !== '' ? num((v ?? p).price) : null, qty: (v ?? p).stock_quantity ?? null, meta: { variation: !!v },
})

export const woocommerce: Connector = {
  async test(ch) {
    await call(ch, '/orders', { q: { per_page: 1 } })
    const { data } = await call<J[]>(ch, '/settings/general')
    const cur = data.find(x => x.id === 'woocommerce_currency')?.value
    return { label: `${new URL(siteUrl(ch)).host}${cur ? ` (${cur})` : ''}` }
  },
  async fetchOrders(ch, since) {
    const list = await pages(ch, '/orders', { modified_after: since.toISOString().slice(0, 19), dates_are_gmt: 'true', orderby: 'modified', order: 'asc' }, 1000)
    const out: ExtOrder[] = []
    for (const o of list) out.push(await toOrder(ch, o))
    return out
  },
  async fetchOrder(ch, id) {
    const { data } = await call(ch, `/orders/${encodeURIComponent(id)}`)
    return data?.id ? toOrder(ch, data) : null
  },
  async fetchListings(ch) {
    const products = await pages(ch, '/products', { status: 'publish' }, 5000)
    const out: ExtListing[] = []
    for (const p of products) {
      if (p.type === 'variable') for (const v of await pages(ch, `/products/${p.id}/variations`, {}, 500)) out.push(listing(p, v))
      else out.push(listing(p))
    }
    return out
  },
  async setStock(ch, items) {
    const out = []
    for (const it of items) {
      try {
        const path = it.link.meta.variation ? `/products/${it.link.externalId}/variations/${it.link.externalVariantId}` : `/products/${it.link.externalId}`
        await call(ch, path, { method: 'PUT', body: { manage_stock: true, stock_quantity: Math.max(0, Math.floor(it.qty)) } })
        out.push({ id: it.link.id })
      } catch (e) { out.push({ id: it.link.id, error: (e as Error).message }) }
    }
    return out
  },
  async setPrice(ch, link, price, mrp) {
    const path = link.meta.variation ? `/products/${link.externalId}/variations/${link.externalVariantId}` : `/products/${link.externalId}`
    const body = mrp && mrp > price ? { regular_price: mrp.toFixed(2), sale_price: price.toFixed(2) } : { regular_price: price.toFixed(2), sale_price: '' }
    await call(ch, path, { method: 'PUT', body })
  },
  async createListing(ch, p) {
    const { data } = await call(ch, '/products', { method: 'POST', body: { name: p.name, type: 'simple', status: 'publish', sku: p.sku, regular_price: p.price.toFixed(2), description: p.description, manage_stock: true, stock_quantity: Math.max(0, Math.floor(p.qty)) } })
    return listing(data)
  },
  async registerWebhooks(ch, deliveryUrl, secret) {
    const { data } = await call<J[]>(ch, '/webhooks', { q: { per_page: 100 } })
    const have = new Set(data.filter(w => w.delivery_url === deliveryUrl && w.status === 'active').map(w => w.topic))
    const topics = ['order.created', 'order.updated']
    for (const topic of topics.filter(t => !have.has(t))) {
      await call(ch, '/webhooks', { method: 'POST', body: { name: `BOSS Cloud ${topic}`, topic, delivery_url: deliveryUrl, secret, status: 'active' } })
    }
    return topics
  },
  parseWebhook(_ch, headers, raw, body, secret) {
    // WooCommerce pings the URL with a form post when a webhook is saved
    if (!headers['x-wc-webhook-signature']) return { ignore: true }
    const want = crypto.createHmac('sha256', secret).update(raw).digest('base64')
    const sig = String(headers['x-wc-webhook-signature'])
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) throw new StoreError('Webhook signature does not match.', 401)
    const id = (body as J)?.id
    return id ? { orderIds: [String(id)] } : { ignore: true }
  },
}
