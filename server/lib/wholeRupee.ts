/**
 * Whole-rupee prices (Business Control → Finance & Tax, system_config.whole_rupee_prices): when an organisation
 * turns it on, prices are whole rupees — 199.50 → 200 (half-up). Applied where prices are saved, so imports,
 * old screens and the API follow it too:
 *   products            purchase_price / selling_price        (routes/products.ts)
 *   sales / purchases   each line's unitPrice before totals   (routes/sales-flow.ts, routes/purchase-flow.ts)
 *   POS                 each line's unitPrice                 (routes/pos.ts)
 * Totals can still carry paise (GST, % discounts); only the prices entered are whole.
 */
type Q = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }

export async function wholeRupeePrices(db: Q, tenantId: number): Promise<boolean> {
  const { rows } = await db.query('SELECT whole_rupee_prices FROM system_config WHERE tenant_id = $1', [tenantId])
    .catch(() => ({ rows: [] as Record<string, unknown>[] }))   // column not there yet (migration pending)
  return rows[0]?.whole_rupee_prices === true
}

/** 199.5 → 200, 199.49 → 199; anything that isn't a number is left for the usual checks */
export const roundRupee = (v: unknown): unknown => {
  const n = Number(v)
  return v === '' || v === null || v === undefined || !Number.isFinite(n) ? v : Math.round(n)
}

/** Document lines with whole-rupee unit prices (both camelCase and snake_case bodies) */
export function wholeRupeeLines(items: unknown): unknown {
  if (!Array.isArray(items)) return items
  return items.map(i => {
    if (!i || typeof i !== 'object') return i
    const l = { ...(i as Record<string, unknown>) }
    if ('unitPrice' in l) l.unitPrice = roundRupee(l.unitPrice)
    if ('unit_price' in l) l.unit_price = roundRupee(l.unit_price)
    return l
  })
}
