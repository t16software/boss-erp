/**
 * Flipkart — Seller API (self-access application from the Flipkart Seller API portal).
 * Token: client-credentials grant with the app id / secret (valid ~60 days, cached here).
 * creds: { appId, appSecret, locationId }  — locationId is the warehouse whose stock is updated
 *
 * Orders are read as shipments (pre-dispatch and post-dispatch); cancelled shipments cancel the
 * order. Prices on Flipkart include GST, so the tax is worked out from the product's GST rate.
 * Flipkart can't list the whole catalogue: listings are looked up by SKU (10 at a time).
 * Customer returns are recorded from the order ("Record refund / return").
 */
import { http, num, r2, sleep } from './http.js'
import { StoreError, type Channel, type Connector, type ExtListing, type ExtOrder } from './types.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const API = 'https://api.flipkart.net'
const tokens = new Map<number, { token: string; until: number }>()

async function accessToken(ch: Channel) {
  const hit = tokens.get(ch.id)
  if (hit && hit.until > Date.now() + 3600_000) return hit.token
  if (!ch.creds.appId || !ch.creds.appSecret) throw new StoreError('Application ID and secret are required.')
  const basic = Buffer.from(`${ch.creds.appId}:${ch.creds.appSecret}`).toString('base64')
  const { data } = await http<J>(`${API}/oauth-service/oauth/token?grant_type=client_credentials&scope=Seller_Api`, { headers: { Authorization: `Basic ${basic}` } })
  if (!data.access_token) throw new StoreError('Flipkart did not return an access token.')
  tokens.set(ch.id, { token: data.access_token, until: Date.now() + Math.min(num(data.expires_in) || 86400, 30 * 86400) * 1000 })
  return data.access_token as string
}
async function call<T = J>(ch: Channel, path: string, o: { method?: string; body?: unknown } = {}) {
  return http<T>(path.startsWith('http') ? path : `${API}${path}`, { ...o, headers: { Authorization: `Bearer ${await accessToken(ch)}` }, retries: 3 })
}

/** Shipments matching a filter, following nextPageUrl */
async function shipments(ch: Channel, filter: J): Promise<J[]> {
  const out: J[] = []
  let { data } = await call(ch, '/sellers/v3/shipments/filter/', { method: 'POST', body: { filter, pagination: { pageSize: 20 }, sort: { field: 'orderDate', order: 'asc' } } })
  out.push(...(data.shipments ?? []))
  while (data.hasMore && data.nextPageUrl && out.length < 1000) {
    await sleep(300)
    ;({ data } = await call(ch, data.nextPageUrl.startsWith('http') ? data.nextPageUrl : `/sellers${data.nextPageUrl}`))
    out.push(...(data.shipments ?? []))
  }
  return out
}

/** Flipkart prices include GST: split the tax out at the channel's default rate (product rate applied later in sync) */
function toOrders(ch: Channel, list: J[]): ExtOrder[] {
  const byOrder = new Map<string, ExtOrder>()
  for (const sh of list) for (const it of sh.orderItems ?? []) {
    const id = String(it.orderId)
    const o = byOrder.get(id) ?? {
      externalId: id, orderNo: id, date: it.orderDate,
      customer: { name: 'Flipkart customer', email: '', phone: '', address: '', state: '' },
      currency: 'INR', prepaid: true, storeStatus: '', cancelled: true, pending: false,
      lines: [], shipping: { net: 0, tax: 0 }, total: 0, refunds: [],
    } as ExtOrder
    const pc = it.priceComponents ?? {}
    const gross = num(pc.customerPrice ?? pc.sellingPrice)
    const rate = ch.settings.defaultTaxPct
    const net = r2(gross / (1 + rate / 100))
    if (it.status !== 'CANCELLED') o.cancelled = false
    o.lines.push({ externalProductId: String(it.fsn ?? ''), externalVariantId: String(it.listingId ?? it.fsn ?? ''), sku: String(it.sku ?? ''), name: String(it.sku ?? it.fsn),
      qty: it.status === 'CANCELLED' ? 0 : num(it.quantity), net: it.status === 'CANCELLED' ? 0 : net, tax: it.status === 'CANCELLED' ? 0 : r2(gross - net), taxPct: null })
    const shipGross = it.status === 'CANCELLED' ? 0 : num(pc.shippingCharge)
    o.shipping = { net: r2(o.shipping.net + shipGross / (1 + rate / 100)), tax: r2(o.shipping.tax + shipGross - shipGross / (1 + rate / 100)) }
    o.total = r2(o.total + (it.status === 'CANCELLED' ? 0 : num(pc.totalPrice ?? gross + shipGross)))
    o.storeStatus = [...new Set([...o.storeStatus.split(' / ').filter(Boolean), String(it.status)])].join(' / ')
    byOrder.set(id, o)
  }
  // Drop zero lines of cancelled items unless the whole order is cancelled
  for (const o of byOrder.values()) if (!o.cancelled) o.lines = o.lines.filter(l => l.qty > 0)
  return [...byOrder.values()]
}

const fromListing = (sku: string, x: J): ExtListing => ({
  externalId: String(x.product_id ?? sku), externalVariantId: String(x.listing_id ?? x.product_id ?? sku), sku, name: x.product_title ?? sku,
  price: x.price?.flipkart_selling_price ?? x.price?.selling_price ?? null,
  qty: (x.locations ?? []).reduce((s: number, l: J) => s + num(l.inventory), 0), meta: { productId: x.product_id, mrp: x.price?.mrp },
})

export const flipkart: Connector = {
  async test(ch) {
    await accessToken(ch)
    const now = new Date(), from = new Date(now.getTime() - 86400_000)
    await call(ch, '/sellers/v3/shipments/filter/', { method: 'POST', body: { filter: { type: 'preDispatch', states: ['APPROVED'], orderDate: { from: from.toISOString(), to: now.toISOString() } }, pagination: { pageSize: 1 } } })
    if (!ch.creds.locationId) throw new StoreError('Connected — now add the Location ID of your warehouse (Seller Hub → Manage Profile → Pickup addresses) for stock updates.')
    return { label: `Flipkart seller · location ${ch.creds.locationId}` }
  },
  async fetchOrders(ch, since) {
    const now = new Date()
    // Flipkart searches by order date: look back a little further than "since" for status changes
    const from = new Date(Math.min(since.getTime(), now.getTime() - 3 * 86400_000))
    const range = { from: from.toISOString(), to: now.toISOString() }
    const list = [
      ...await shipments(ch, { type: 'preDispatch', states: ['APPROVED', 'PACKING_IN_PROGRESS', 'FORM_FAILED', 'PACKED', 'READY_TO_DISPATCH'], orderDate: range }),
      ...await shipments(ch, { type: 'postDispatch', states: ['SHIPPED', 'DELIVERED', 'PICKUP_COMPLETE'], orderDate: range, shipmentTypes: ['NORMAL'] }),
      ...await shipments(ch, { type: 'postDispatch', states: ['SHIPPED', 'DELIVERED', 'PICKUP_COMPLETE'], orderDate: range, shipmentTypes: ['SELF'] }).catch(() => []),
    ]
    for (const cancellationType of ['buyerCancellation', 'sellerCancellation', 'marketplaceCancellation']) {
      list.push(...await shipments(ch, { type: 'cancelled', states: ['CANCELLED'], cancellationType, cancellationDate: range }).catch(() => []))
    }
    return toOrders(ch, list)
  },
  async fetchListings() { return null },
  async lookupSkus(ch, skus) {
    const out: ExtListing[] = []
    for (let i = 0; i < skus.length; i += 10) {
      const batch = skus.slice(i, i + 10)
      const { data } = await call(ch, '/sellers/listings/v3/details', { method: 'POST', body: { sku_ids: batch } })
      for (const [sku, x] of Object.entries((data.available ?? {}) as J)) out.push(fromListing(sku, x as J))
      await sleep(300)
    }
    return out
  },
  async setStock(ch, items) {
    if (!ch.creds.locationId) throw new StoreError('Add the Flipkart Location ID to update stock.')
    const out: { id: number; error?: string }[] = []
    for (let i = 0; i < items.length; i += 10) {
      const batch = items.slice(i, i + 10)
      const body: J = {}
      for (const it of batch) {
        const productId = String(it.link.meta.productId ?? it.link.externalId)
        body[it.link.sku] = { product_id: productId, locations: [{ id: ch.creds.locationId, inventory: Math.max(0, Math.floor(it.qty)) }] }
      }
      try {
        const { data } = await call(ch, '/sellers/listings/v3/update/inventory', { method: 'POST', body })
        for (const it of batch) {
          const r = (data as J)[it.link.sku]
          out.push(r?.status === 'failure' ? { id: it.link.id, error: [...(r.errors ?? []), ...(r.attribute_errors ?? [])].map((e: J) => e.description).join('; ') || 'Rejected by Flipkart' } : { id: it.link.id })
        }
      } catch (e) { for (const it of batch) out.push({ id: it.link.id, error: (e as Error).message }) }
      await sleep(300)
    }
    return out
  },
  async setPrice(ch, link, price, mrp) {
    const productId = String(link.meta.productId ?? link.externalId)
    const { data } = await call(ch, '/sellers/listings/v3/update/price', { method: 'POST', body: { [link.sku]: { product_id: productId, price: { mrp: r2(Math.max(mrp ?? 0, Number(link.meta.mrp) || 0, price)), selling_price: r2(price), currency: 'INR' } } } })
    const r = (data as J)[link.sku]
    if (r?.status === 'failure') throw new StoreError((r.errors ?? []).map((e: J) => e.description).join('; ') || 'Price rejected by Flipkart')
  },
}
