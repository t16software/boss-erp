import { afterEach, describe, expect, it, vi } from 'vitest'
import { affectedBy, neededOn, ALL_SHARED } from './liveRefresh'

describe('what each page re-reads at once', () => {
  it('the POS register only needs products', () => {
    expect(neededOn('/pos')).toEqual(['products'])
  })
  it('stock pages need products and movements; purchases need their documents', () => {
    expect(neededOn('/inventory')).toEqual(['products', 'inventory'])
    expect(neededOn('/products')).toEqual(['products', 'inventory'])
    expect(neededOn('/purchases')).toEqual(['purchases', 'products'])
    expect(neededOn('/ledgers')).toEqual(['ledger'])
  })
  it('the dashboard and pages not listed get everything', () => {
    expect(neededOn('/')).toEqual(ALL_SHARED)
    expect(neededOn('/dashboard')).toEqual(ALL_SHARED)
    expect(neededOn('/posters')).toEqual(ALL_SHARED)
  })
})

describe('live refresh rules', () => {
  it('a received GRN refreshes stock, movements, purchases and the ledger', () => {
    expect(affectedBy('/purchase-flow/grns/12').sort()).toEqual(['inventory', 'ledger', 'products', 'purchases'])
  })
  it('a purchase order only refreshes purchase documents', () => {
    expect(affectedBy('/purchase-flow/orders')).toEqual(['purchases'])
  })
  it('sales invoices, credit notes and POS sales refresh stock and the ledger', () => {
    for (const p of ['/sales-flow/invoices/3', '/sales-flow/credit-notes', '/pos/orders/9/void']) {
      expect(affectedBy(p)).toEqual(expect.arrayContaining(['sales', 'products', 'inventory', 'ledger']))
    }
  })
  it('a proposal does not touch stock', () => {
    expect(affectedBy('/sales-flow/proposals/1')).toEqual(['sales'])
  })
  it('stock adjustments and movements refresh stock and the ledger', () => {
    expect(affectedBy('/inventory/adjustments/4')).toEqual(expect.arrayContaining(['products', 'inventory', 'ledger']))
  })
  it('settings and unrelated saves refresh nothing', () => {
    expect(affectedBy('/config/flags')).toEqual([])
    expect(affectedBy('/activity-logs')).toEqual([])
    expect(affectedBy('/productsX')).toEqual([])
  })
})

describe('onApiChange', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

  it('reports successful saves, not reads or failures', async () => {
    const responses = [new Response('{}', { status: 201 }), new Response('[]', { status: 200 }), new Response('{}', { status: 400 })]
    vi.stubGlobal('fetch', vi.fn(async () => responses.shift()!))
    const { onApiChange } = await import('./api')
    const seen: string[] = []
    onApiChange(c => seen.push(`${c.method} ${c.path}`))
    await fetch('/api/purchase-flow/grns', { method: 'POST' })
    await fetch('/api/products')
    await fetch('/api/sales-flow/invoices/2', { method: 'PUT' })
    await new Promise(r => setTimeout(r, 0))
    expect(seen).toEqual(['POST /purchase-flow/grns'])
  })
})
