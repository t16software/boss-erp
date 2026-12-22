/**
 * Products added automatically when new items come in on a purchase (GRN received, direct purchase invoice posted —
 * server: lib/purchase-effects.ts addNewPurchaseProducts). The save message names them, and the app's product
 * list reloads so they can be sold straight away.
 */
export const PRODUCTS_CHANGED = 'boss:products-changed'

/** " · Added to Products: Brake Pad (P007), …" — and tell the app to reload its products */
export function newProductsNote(doc: object | null | undefined): string {
  const added = (doc as { addedProducts?: string[] } | null | undefined)?.addedProducts ?? []
  if (!added.length) return ''
  window.dispatchEvent(new Event(PRODUCTS_CHANGED))
  return ` · Added to Products: ${added.join(', ')} — set their selling price in Products`
}
