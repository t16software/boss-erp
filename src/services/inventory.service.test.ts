import { describe, expect, it } from 'vitest'
import { stockLedger } from './inventory.service'
import type { StockMovement } from '../types'

const mov = (id: number, date: string, type: StockMovement['type'], qty: number, productId = 1): StockMovement => ({
  id, movNo: `MOV-${id}`, date, type, productId, productCode: 'P', productName: 'P', unit: 'Nos', qty, unitCost: 10, totalCost: qty * 10,
  fromLocationId: null, toLocationId: null, referenceNo: '', branchCode: '', notes: '', tenantId: 1,
})

describe('stock ledger', () => {
  const movements = [
    mov(3, '2026-12-02', 'Sales Delivery', 4),
    mov(1, '2026-12-01', 'Purchase Receipt', 10),
    mov(2, '2026-12-01', 'Purchase Return', 2),
    mov(4, '2026-12-03', 'Sales Return', 1),
    mov(5, '2026-12-03', 'Transfer Out', 3),
    mov(6, '2026-12-03', 'Transfer In', 3),
    mov(7, '2026-12-04', 'Purchase Receipt', 99, 2),   // another product
  ]

  it('runs the balance oldest first, with in / out per movement', () => {
    const { rows, totalIn, totalOut, drift } = stockLedger(movements, 1, 5)
    expect(rows.map(r => [r.id, r.inQty, r.outQty, r.balance])).toEqual([
      [1, 10, 0, 10], [2, 0, 2, 8], [3, 0, 4, 4], [4, 1, 0, 5], [5, 0, 3, 2], [6, 3, 0, 5],
    ])
    expect([totalIn, totalOut, drift]).toEqual([14, 9, 0])
  })

  it('reports stock the movements do not explain', () => {
    expect(stockLedger(movements, 1, 8).drift).toBe(3)
  })
})
