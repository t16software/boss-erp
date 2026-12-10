/** Shared types and platform info for the E-Commerce Integration screens */
export type Platform = 'shopify' | 'woocommerce' | 'amazon' | 'flipkart'
export type Settings = {
  autoInvoice: boolean; stockSync: boolean; stockBuffer: number; customerMode: 'match' | 'channel'; holdUnmapped: boolean
  defaultTaxPct: number; restockOnRefund: boolean; branchCode: string; importFrom: string
}
export type Channel = {
  id: number; platform: Platform; name: string; storeUrl: string; active: boolean; status: 'New' | 'Connected' | 'Error'; lastError: string
  ordersSyncedAt: string | null; stockSyncedAt: string | null; creds: Record<string, string | boolean>; settings: Settings
  webhooks: { url: string; topics: string[]; at: string } | null; label: string; orders: number; attention: number; linked: number
}
export type OrderLine = { sku: string; name: string; qty: number; net: number; tax: number; taxPct: number | null; shipping?: boolean }
export type Order = {
  id: number; channelId: number; channelName: string; platform: Platform; externalId: string; orderNo: string; orderDate: string
  customerName: string; customerEmail: string; customerPhone: string; shipTo: string; payment: 'Prepaid' | 'COD'; storeStatus: string
  status: 'New' | 'Needs Mapping' | 'Invoiced' | 'Cancelled' | 'Refunded' | 'Part Refunded' | 'Skipped' | 'Error'
  currency: string; total: number; tax: number; lines: OrderLine[]; refunds: { externalId: string; date: string; amount: number; note: string; cn?: string }[]
  refundedAmount: number; invoiceId: number | null; invoiceNo: string; creditNotes: string[]; error: string; importedAt: string
}
export type Link = {
  id: number; channelId: number; channelName: string; platform: Platform; productId: number | null; productCode: string | null; productName: string | null
  stockQty: number | null; sellingPrice: number | null; externalId: string; externalVariantId: string; externalSku: string; externalName: string
  externalPrice: number | null; externalQty: number | null; syncStock: boolean; pushedQty: number | null; pushedAt: string | null; lastError: string
}
export type LogRow = { id: number; channelId: number | null; channelName: string | null; kind: string; ok: boolean; message: string; createdAt: string }
export type Product = { id: number; code: string; name: string; type: string; stockQty: number; sellingPrice: number; status: string }

type Field = { key: string; label: string; secret?: boolean; placeholder?: string; options?: { value: string; label: string }[]; help?: string }
export const PLATFORMS: Record<Platform, { label: string; colour: string; mark: string; kind: 'Store' | 'Marketplace'; fields: Field[]; steps: string[]; notes: string }> = {
  shopify: {
    label: 'Shopify', colour: '#5e8e3e', mark: 'S', kind: 'Store',
    fields: [
      { key: 'domain', label: 'Store address', placeholder: 'mystore.myshopify.com' },
      { key: 'token', label: 'Admin API access token', secret: true, placeholder: 'shpat_…' },
      { key: 'apiSecret', label: 'API secret key (for webhooks)', secret: true, help: 'Optional — signs instant order webhooks. Without it, orders are checked every 5 minutes.' },
    ],
    steps: ['Shopify admin → Settings → Apps and sales channels → Develop apps → Create an app.',
      'Configuration → Admin API scopes: read_orders, read_products, write_products, read_inventory, write_inventory, read_locations.',
      'Install the app, then copy the Admin API access token (shown once) and the API secret key.'],
    notes: 'Orders, refunds and cancellations sync instantly with webhooks. Products can be published from the ERP.',
  },
  woocommerce: {
    label: 'WooCommerce', colour: '#7f54b3', mark: 'W', kind: 'Store',
    fields: [
      { key: 'url', label: 'Store URL', placeholder: 'https://shop.example.com' },
      { key: 'key', label: 'Consumer key', secret: true, placeholder: 'ck_…' },
      { key: 'secret', label: 'Consumer secret', secret: true, placeholder: 'cs_…' },
    ],
    steps: ['WordPress admin → WooCommerce → Settings → Advanced → REST API → Add key.',
      'Permissions: Read/Write. Copy the consumer key and secret.',
      'The store must use https:// and pretty permalinks (Settings → Permalinks, anything except "Plain").'],
    notes: 'Webhooks bring orders instantly. Processing / on-hold / completed orders are billed; pending payment waits.',
  },
  amazon: {
    label: 'Amazon', colour: '#ff9900', mark: 'a', kind: 'Marketplace',
    fields: [
      { key: 'sellerId', label: 'Seller ID (Merchant Token)', placeholder: 'A1B2C3D4E5F6G7' },
      { key: 'marketplaceId', label: 'Marketplace', options: [{ value: 'A21TJRUUN4KGV', label: 'Amazon.in (India)' }, { value: 'A2VIGQ35RCS4UG', label: 'Amazon.ae (UAE)' }, { value: 'A1F83G8C2ARO7P', label: 'Amazon.co.uk' }, { value: 'ATVPDKIKX0DER', label: 'Amazon.com (US)' }] },
      { key: 'region', label: 'API region', options: [{ value: 'eu', label: 'Europe (India, UAE, UK, EU)' }, { value: 'na', label: 'North America' }, { value: 'fe', label: 'Far East (Japan, Singapore, Australia)' }] },
      { key: 'clientId', label: 'LWA client ID', placeholder: 'amzn1.application-oa2-client.…' },
      { key: 'clientSecret', label: 'LWA client secret', secret: true },
      { key: 'refreshToken', label: 'Refresh token', secret: true, placeholder: 'Atzr|…' },
    ],
    steps: ['Seller Central → Apps and Services → Develop Apps (register as a private developer first).',
      'Add a new app client with roles: Product Listing, Inventory and Order Tracking, Pricing, Finance and Accounting.',
      'Authorize the app for your own account to get the refresh token; copy the LWA client ID and secret.'],
    notes: 'Checked every 10 minutes. Buyer details are restricted, so sales are billed to one "Amazon Customers" account. Stock updates apply to self-fulfilled offers (not FBA).',
  },
  flipkart: {
    label: 'Flipkart', colour: '#2874f0', mark: 'F', kind: 'Marketplace',
    fields: [
      { key: 'appId', label: 'Application ID' },
      { key: 'appSecret', label: 'Application secret', secret: true },
      { key: 'locationId', label: 'Location ID (warehouse)', placeholder: 'LOC…', help: 'The pickup location whose stock is updated.' },
    ],
    steps: ['Flipkart Seller Hub → Manage Profile → Developer Access (Seller API) → create a self-access application.',
      'Copy the application ID and secret.',
      'Find the Location ID of your pickup address (Seller API location / onboarding details).'],
    notes: 'Checked every 10 minutes. Flipkart prices include GST, split at each product\'s GST rate. Record customer returns from the order ("Record refund / return").',
  },
}
