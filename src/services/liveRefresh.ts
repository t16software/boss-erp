/**
 * Live refresh — which shared data to re-read after a save.
 *
 * Saving one document often changes other data on the server: a GRN adds stock and stock
 * movements, an invoice posts to the ledger, a credit note can put goods back. The app keeps
 * products, stock, documents and the ledger in shared state (App.tsx), so after every successful
 * save (api.ts → onApiChange) it re-reads the parts that save can have changed.
 * Add a rule here when a new server route changes stock, documents or the books as a side effect.
 */
export type SharedData = 'products' | 'inventory' | 'purchases' | 'sales' | 'ledger'

export const ALL_SHARED: SharedData[] = ['products', 'inventory', 'purchases', 'sales', 'ledger']

/** Matches a path starting with these segments: '/sales' matches /sales and /sales/3, not /sales-flow */
const under = (segments: string) => new RegExp(`^/(${segments})(/|$)`)

/** API path (after /api) → what saving there can change. Every matching rule counts. */
const RULES: [RegExp, SharedData[]][] = [
  // Purchases: GRNs / invoices / debit notes move stock and post to the ledger
  [under('purchase-flow/(grns|invoices|debit-notes)'), ['purchases', 'products', 'inventory', 'ledger']],
  [under('purchase-flow'),                             ['purchases']],
  [under('purchases'),                                 ['purchases', 'products', 'inventory', 'ledger']],
  // Sales: deliveries / invoices / credit notes move stock and post to the ledger
  [under('sales-flow/(delivery-vouchers|invoices|credit-notes)'), ['sales', 'products', 'inventory', 'ledger']],
  [under('sales-flow'),                                ['sales']],
  [under('sales'),                                     ['sales', 'products', 'inventory', 'ledger']],
  // POS checkout / void books an invoice (stock out, sale, receipt)
  [under('pos/orders'),                                ['sales', 'products', 'inventory', 'ledger']],
  // Inventory: movements and adjustments change stock (adjustments also the books)
  [under('inventory/(movements|adjustments)'),         ['products', 'inventory', 'ledger']],
  [under('inventory'),                                 ['inventory']],
  // Products: opening stock on create is a stock movement
  [under('products'),                                  ['products', 'inventory']],
  // Manufacturing and online orders move stock, book invoices and post to the ledger
  [under('mfg|ecommerce'),                             ['products', 'inventory', 'sales', 'ledger']],
  // Imports can create products with opening stock
  [under('data-file|tenants/\\d+/config'),             ['products', 'inventory']],
  // Accounting: vouchers, payroll, assets, bank accounts, chart of accounts
  [under('vouchers|ledger|coa|payroll|assets|bank-accounts'), ['ledger']],
]

/**
 * What each page shows from the shared data. After a save only that is re-read at once; the rest is
 * marked out of date and re-read when a page that shows it opens — so a busy POS register re-reads
 * products after each sale, not every document and the whole ledger. Pages not listed (dashboard,
 * reports, customers / vendors with their balances …) show a bit of everything.
 */
const PAGE_NEEDS: [RegExp, SharedData[]][] = [
  [/^\/pos(\/|$)/,                                                    ['products']],
  [/^\/(inventory|warehouse|products|mrp|ecommerce)(\/|$)/,           ['products', 'inventory']],
  [/^\/(purchases|purchase-flow)(\/|$)/,                              ['purchases', 'products']],
  [/^\/(sales|sales-flow)(\/|$)/,                                     ['sales', 'products']],
  [/^\/(ledgers|coa|accounting-vouchers|assets|payroll)(\/|$)/,       ['ledger']],
]

/** Shared data the page at this route shows */
export function neededOn(pathname: string): SharedData[] {
  for (const [re, data] of PAGE_NEEDS) if (re.test(pathname)) return data
  return ALL_SHARED
}

/** What a successful save at this API path (e.g. "/purchase-flow/grns/12") can have changed */
export function affectedBy(path: string): SharedData[] {
  const p = path.split('?')[0]
  const out = new Set<SharedData>()
  for (const [re, data] of RULES) if (re.test(p)) data.forEach(d => out.add(d))
  return [...out]
}
