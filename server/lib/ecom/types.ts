/**
 * E-commerce connectors — one shape for every store platform.
 * Each connector turns its platform's orders / listings into these normalised records,
 * so the sync code (sync.ts) never needs to know which platform it is talking to.
 */
export type Platform = 'shopify' | 'woocommerce' | 'amazon' | 'flipkart'

/** A connected store as the connectors see it (credentials already decrypted) */
export type Channel = {
  id: number; tenantId: number; platform: Platform; name: string; storeUrl: string
  creds: Record<string, string>
  settings: ChannelSettings
  /** Connector-owned state: cached tokens, location ids, cursors */
  state: Record<string, unknown>
}

export type ChannelSettings = {
  /** Turn orders into invoices automatically (else they wait in Online Orders) */
  autoInvoice: boolean
  /** Push ERP stock to the store */
  stockSync: boolean
  /** Units held back from the store (safety stock) */
  stockBuffer: number
  /** 'match' = find / create each buyer as a customer; 'channel' = one customer for the whole channel */
  customerMode: 'match' | 'channel'
  /** Hold orders with unknown SKUs in "Needs Mapping" instead of invoicing them without stock */
  holdUnmapped: boolean
  /** GST % used when the store sends no tax rate (marketplaces, prices incl. GST) */
  defaultTaxPct: number
  /** Put returned items back into stock when a refund lists them */
  restockOnRefund: boolean
  branchCode: string
  /** Only orders on / after this date are imported (avoid importing years of history) */
  importFrom: string
}

export const DEFAULT_SETTINGS: ChannelSettings = {
  autoInvoice: true, stockSync: true, stockBuffer: 0, customerMode: 'match', holdUnmapped: true,
  defaultTaxPct: 18, restockOnRefund: true, branchCode: '', importFrom: '',
}

export type OrderLine = {
  externalProductId: string; externalVariantId: string; sku: string; name: string
  qty: number
  /** Value of the line after discounts, EXCLUDING tax */
  net: number
  tax: number
  /** Tax rate if the store sent one (else derived from tax / net, or the channel default) */
  taxPct: number | null
}

export type Refund = { externalId: string; date: string; amount: number; lines: { sku: string; externalVariantId: string; qty: number; restock: boolean }[]; note: string }

export type ExtOrder = {
  externalId: string; orderNo: string; date: string
  customer: { name: string; email: string; phone: string; address: string; state: string }
  currency: string
  /** Paid online already (vs cash on delivery / unpaid) */
  prepaid: boolean
  storeStatus: string
  cancelled: boolean
  /** Not ready to bill yet (e.g. awaiting payment) — skipped until it changes */
  pending: boolean
  lines: OrderLine[]
  shipping: { net: number; tax: number }
  total: number
  refunds: Refund[]
}

export type ExtListing = {
  externalId: string; externalVariantId: string; sku: string; name: string
  price: number | null; qty: number | null
  meta: Record<string, unknown>
}

export type WebhookResult = { orderIds: string[] } | { ignore: true }

export interface Connector {
  /** Check the credentials; returns a label for the store and state to keep (e.g. location id) */
  test(ch: Channel): Promise<{ label: string; state?: Record<string, unknown> }>
  /** Orders created or changed since the given time */
  fetchOrders(ch: Channel, since: Date): Promise<ExtOrder[]>
  fetchOrder?(ch: Channel, externalId: string): Promise<ExtOrder | null>
  /** Store catalogue (null = platform can't list it; listings are looked up by SKU instead) */
  fetchListings(ch: Channel): Promise<ExtListing[] | null>
  /** Look up listings by SKU (platforms without a catalogue listing) */
  lookupSkus?(ch: Channel, skus: string[]): Promise<ExtListing[]>
  setStock(ch: Channel, items: { link: LinkRef; qty: number }[]): Promise<{ id: number; error?: string }[]>
  setPrice?(ch: Channel, link: LinkRef, price: number, mrp?: number): Promise<void>
  /** Create a listing for an ERP product (Shopify / WooCommerce only) */
  createListing?(ch: Channel, p: { name: string; sku: string; price: number; qty: number; description: string }): Promise<ExtListing>
  /** Register order webhooks pointing at url (Shopify / WooCommerce) */
  registerWebhooks?(ch: Channel, url: string, secret: string): Promise<string[]>
  /** Verify a webhook and say which orders it is about */
  parseWebhook?(ch: Channel, headers: Record<string, string | string[] | undefined>, raw: Buffer, body: unknown, secret: string): WebhookResult
}

export type LinkRef = { id: number; externalId: string; externalVariantId: string; sku: string; meta: Record<string, unknown> }

/** A readable error from a store API */
export class StoreError extends Error {
  constructor(message: string, public status?: number) { super(message) }
}
