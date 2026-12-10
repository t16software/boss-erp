/**
 * Amazon — Selling Partner API (private seller app).
 * Seller Central → Apps & Services → Develop Apps: register a private app (roles: Product Listing,
 * Inventory and Order Tracking, Pricing, Finance and Accounting), self-authorize it → refresh token.
 * Requests carry only an LWA access token (AWS request signing is no longer required).
 * creds: { clientId, clientSecret, refreshToken, sellerId, marketplaceId (default India), region: na | eu | fe }
 *
 * Orders, refunds and listings are polled (Amazon has no simple webhooks). Buyer details are
 * restricted data, so orders are billed to one customer for the channel by default.
 * Stock updates apply to merchant-fulfilled (MFN / Easy Ship / Self Ship) offers; FBA stock is Amazon's.
 */
import { http, num, r2, gstRate, sleep } from './http.js'
import { StoreError, type Channel, type Connector, type ExtListing, type ExtOrder, type OrderLine } from './types.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const INDIA = 'A21TJRUUN4KGV'
const HOSTS: Record<string, string> = { na: 'https://sellingpartnerapi-na.amazon.com', eu: 'https://sellingpartnerapi-eu.amazon.com', fe: 'https://sellingpartnerapi-fe.amazon.com' }
const tokens = new Map<number, { token: string; until: number }>()

async function accessToken(ch: Channel) {
  const hit = tokens.get(ch.id)
  if (hit && hit.until > Date.now() + 60_000) return hit.token
  const { clientId, clientSecret, refreshToken } = ch.creds
  if (!clientId || !clientSecret || !refreshToken) throw new StoreError('LWA client id, client secret and refresh token are required.')
  const { data } = await http<J>('https://api.amazon.com/auth/o2/token', { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret } })
  tokens.set(ch.id, { token: data.access_token, until: Date.now() + num(data.expires_in) * 1000 })
  return data.access_token as string
}
const host = (ch: Channel) => HOSTS[ch.creds.region || 'eu'] ?? HOSTS.eu
const mkt = (ch: Channel) => ch.creds.marketplaceId || INDIA
async function call<T = J>(ch: Channel, path: string, o: { method?: string; body?: unknown } = {}) {
  return http<T>(`${host(ch)}${path}`, { ...o, headers: { 'x-amz-access-token': await accessToken(ch) }, retries: 3 })
}
const amt = (m: J | undefined) => num(m?.Amount ?? m?.CurrencyAmount)

function toOrder(ch: Channel, o: J, items: J[]): ExtOrder {
  // On amazon.in item prices include GST; elsewhere they don't
  const incl = mkt(ch) === INDIA
  const lines: OrderLine[] = items.map(it => {
    const tax = amt(it.ItemTax) - amt(it.PromotionDiscountTax)
    const gross = amt(it.ItemPrice) - amt(it.PromotionDiscount)
    const net = r2(incl ? gross - tax : gross)
    return { externalProductId: String(it.ASIN ?? ''), externalVariantId: String(it.ASIN ?? ''), sku: String(it.SellerSKU ?? ''), name: it.Title ?? it.SellerSKU,
      qty: num(it.QuantityOrdered), net, tax: r2(tax), taxPct: gstRate(tax, net, ch.settings.defaultTaxPct) }
  })
  const shipTax = items.reduce((s, it) => s + amt(it.ShippingTax) - amt(it.ShippingDiscountTax), 0)
  const shipGross = items.reduce((s, it) => s + amt(it.ShippingPrice) - amt(it.ShippingDiscount), 0)
  const a = o.ShippingAddress ?? {}
  return {
    externalId: o.AmazonOrderId, orderNo: o.AmazonOrderId, date: o.PurchaseDate,
    customer: { name: a.Name || 'Amazon customer', email: o.BuyerInfo?.BuyerEmail ?? '', phone: '', address: [a.City, a.StateOrRegion, a.PostalCode].filter(Boolean).join(', '), state: a.StateOrRegion ?? '' },
    currency: o.OrderTotal?.CurrencyCode ?? 'INR', prepaid: o.PaymentMethod !== 'COD',
    storeStatus: `${o.OrderStatus} / ${o.FulfillmentChannel === 'AFN' ? 'FBA' : 'Self'}${o.PaymentMethod === 'COD' ? ' / COD' : ''}`,
    cancelled: o.OrderStatus === 'Canceled', pending: ['Pending', 'PendingAvailability', 'Unfulfillable'].includes(o.OrderStatus),
    lines, shipping: { net: r2(incl ? shipGross - shipTax : shipGross), tax: r2(shipTax) }, total: amt(o.OrderTotal), refunds: [],
  }
}

async function itemsOf(ch: Channel, orderId: string): Promise<J[]> {
  const out: J[] = []
  let next = ''
  do {
    const { data } = await call(ch, `/orders/v0/orders/${encodeURIComponent(orderId)}/orderItems${next ? `?NextToken=${encodeURIComponent(next)}` : ''}`)
    out.push(...(data.payload?.OrderItems ?? []))
    next = data.payload?.NextToken ?? ''
  } while (next)
  return out
}

const fromListing = (x: J): ExtListing => ({
  externalId: String(x.summaries?.[0]?.asin ?? x.sku), externalVariantId: String(x.summaries?.[0]?.asin ?? x.sku), sku: String(x.sku),
  name: x.summaries?.[0]?.itemName ?? x.sku, price: x.offers?.[0]?.price?.amount != null ? num(x.offers[0].price.amount) : null,
  qty: x.fulfillmentAvailability?.find((f: J) => f.fulfillmentChannelCode === 'DEFAULT')?.quantity ?? null, meta: {},
})

/** Max orders whose items are read per run (getOrderItems allows ~0.5 requests / second) */
const ITEM_CALLS_PER_RUN = 40

export const amazon: Connector = {
  async test(ch) {
    if (!ch.creds.sellerId) throw new StoreError('Seller ID (Merchant Token) is required.')
    const { data } = await call(ch, '/sellers/v1/marketplaceParticipations')
    const m = (data.payload ?? []).find((p: J) => p.marketplace?.id === mkt(ch))
    if (!m) throw new StoreError(`This seller account is not selling on marketplace ${mkt(ch)}.`)
    return { label: `${m.marketplace.name} · ${m.storeName ?? ch.creds.sellerId}` }
  },
  async fetchOrders(ch, since) {
    // LastUpdatedAfter must be at least 2 minutes in the past
    const after = new Date(Math.min(since.getTime(), Date.now() - 3 * 60_000)).toISOString()
    const headers: J[] = []
    let next = ''
    do {
      const q = next ? `NextToken=${encodeURIComponent(next)}` : `LastUpdatedAfter=${encodeURIComponent(after)}&MaxResultsPerPage=100`
      const { data } = await call(ch, `/orders/v0/orders?MarketplaceIds=${mkt(ch)}&${q}`)
      headers.push(...(data.payload?.Orders ?? []))
      next = data.payload?.NextToken ?? ''
      if (next) await sleep(1000)
    } while (next && headers.length < 500)
    const out: ExtOrder[] = []
    let calls = 0
    for (const o of headers.sort((a, b) => String(a.LastUpdateDate).localeCompare(String(b.LastUpdateDate)))) {
      const needItems = !['Pending', 'Canceled'].includes(o.OrderStatus)
      // The rest next run: sync resumes from this order's update time
      if (needItems && calls >= ITEM_CALLS_PER_RUN) { ch.state.resumeFrom = o.LastUpdateDate; break }
      const items = needItems ? (calls++, await itemsOf(ch, o.AmazonOrderId)) : []
      if (needItems) await sleep(2100)
      out.push(toOrder(ch, o, items))
    }
    // Refunds posted since then (Finances API)
    try {
      const { data } = await call(ch, `/finances/v0/financialEvents?PostedAfter=${encodeURIComponent(after)}&MaxResultsPerPage=100`)
      for (const ev of data.payload?.FinancialEvents?.RefundEventList ?? []) {
        const lines = (ev.ShipmentItemAdjustmentList ?? []).map((li: J) => ({ sku: String(li.SellerSKU ?? ''), externalVariantId: '', qty: num(li.QuantityShipped), restock: ch.settings.restockOnRefund }))
        const amount = (ev.ShipmentItemAdjustmentList ?? []).reduce((s: number, li: J) =>
          s + (li.ItemChargeAdjustmentList ?? []).reduce((x: number, c: J) => x + amt(c.ChargeAmount), 0)
            + (li.PromotionAdjustmentList ?? []).reduce((x: number, c: J) => x + amt(c.PromotionAmount), 0), 0)
        const refund = { externalId: `${ev.AmazonOrderId}:${ev.PostedDate}`, date: ev.PostedDate, amount: r2(Math.abs(amount)), lines, note: 'Amazon refund' }
        const known = out.find(o => o.externalId === ev.AmazonOrderId)
        if (known) known.refunds.push(refund)
        else out.push({ externalId: ev.AmazonOrderId, refundOnly: true, refunds: [refund] } as unknown as ExtOrder)
      }
    } catch (e) { if (!(e instanceof StoreError && e.status === 403)) throw e } // Finance role not granted → skip refunds
    return out
  },
  async fetchListings(ch) {
    try {
      const out: ExtListing[] = []
      let token = ''
      do {
        const { data } = await call(ch, `/listings/2021-08-01/items/${encodeURIComponent(ch.creds.sellerId)}?marketplaceIds=${mkt(ch)}&includedData=summaries,offers,fulfillmentAvailability&pageSize=20${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`)
        out.push(...(data.items ?? []).map(fromListing))
        token = data.pagination?.nextToken ?? ''
        if (token) await sleep(250)
      } while (token && out.length < 5000)
      return out
    } catch (e) { if (e instanceof StoreError && (e.status === 400 || e.status === 404)) return null; throw e }
  },
  async lookupSkus(ch, skus) {
    const out: ExtListing[] = []
    for (const sku of skus) {
      try {
        const { data } = await call(ch, `/listings/2021-08-01/items/${encodeURIComponent(ch.creds.sellerId)}/${encodeURIComponent(sku)}?marketplaceIds=${mkt(ch)}&includedData=summaries,offers,fulfillmentAvailability`)
        out.push(fromListing({ ...data, sku }))
      } catch (e) { if (!(e instanceof StoreError && e.status === 404)) throw e }
      await sleep(250)
    }
    return out
  },
  async setStock(ch, items) {
    const out = []
    for (const it of items) {
      try {
        const { data } = await call(ch, `/listings/2021-08-01/items/${encodeURIComponent(ch.creds.sellerId)}/${encodeURIComponent(it.link.sku)}?marketplaceIds=${mkt(ch)}`, {
          method: 'PATCH', body: { productType: 'PRODUCT', patches: [{ op: 'replace', path: '/attributes/fulfillment_availability', value: [{ fulfillment_channel_code: 'DEFAULT', quantity: Math.max(0, Math.floor(it.qty)) }] }] },
        })
        const errs = (data.issues ?? []).filter((i: J) => i.severity === 'ERROR')
        out.push(data.status === 'INVALID' || errs.length ? { id: it.link.id, error: errs.map((i: J) => i.message).join('; ') || 'Rejected by Amazon' } : { id: it.link.id })
      } catch (e) { out.push({ id: it.link.id, error: (e as Error).message }) }
      await sleep(250)
    }
    return out
  },
  async setPrice(ch, link, price) {
    const { data } = await call(ch, `/listings/2021-08-01/items/${encodeURIComponent(ch.creds.sellerId)}/${encodeURIComponent(link.sku)}?marketplaceIds=${mkt(ch)}`, {
      method: 'PATCH', body: { productType: 'PRODUCT', patches: [{ op: 'replace', path: '/attributes/purchasable_offer', value: [{ marketplace_id: mkt(ch), currency: 'INR', our_price: [{ schedule: [{ value_with_tax: r2(price) }] }] }] }] },
    })
    if (data.status === 'INVALID') throw new StoreError((data.issues ?? []).map((i: J) => i.message).join('; ') || 'Price rejected by Amazon')
  },
}
