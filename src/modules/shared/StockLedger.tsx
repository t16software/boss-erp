/**
 * A product's stock movements as a ledger — date, type, reference, quantity in / out and the
 * running balance — newest first, with totals. Used in the product view and the inventory stock detail.
 *
 *   <StockLedger movements={inventoryData.movements} product={p}/>
 */
import { useMemo } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { Product, StockMovement } from '../../types'
import { stockLedger, type StockLedgerRow } from '../../services/inventory.service'

type Props = {
  movements: StockMovement[]
  product: Pick<Product, 'id' | 'stockQty' | 'unit'>
  /** Show only some rows (search / type filter) — balances still come from every movement */
  filter?: (m: StockLedgerRow) => boolean
  /** Scroll inside this height (px) instead of growing */
  maxHeight?: number
}

const qtyFmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 })

export default function StockLedger({ movements, product, filter, maxHeight }: Props) {
  const ledger = useMemo(() => stockLedger(movements, product.id, Number(product.stockQty) || 0), [movements, product.id, product.stockQty])
  const shown = useMemo(() => ledger.rows.filter(r => !filter || filter(r)).reverse(), [ledger.rows, filter])

  if (!ledger.rows.length) {
    return <p style={{ textAlign: 'center', color: '#94a3b8', padding: '1.5rem 0', fontSize: '0.82rem', margin: 0 }}>No stock movements yet — receipts, sales, returns and adjustments will appear here.</p>
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', fontSize: '0.78rem', color: '#475569' }}>
        <span>{ledger.rows.length} movement{ledger.rows.length === 1 ? '' : 's'}</span>
        <span>In <b style={{ color: '#15803d' }}>+{qtyFmt(ledger.totalIn)}</b></span>
        <span>Out <b style={{ color: '#b91c1c' }}>−{qtyFmt(ledger.totalOut)}</b></span>
        <span>Balance <b>{qtyFmt(ledger.totalIn - ledger.totalOut)} {product.unit}</b></span>
      </div>
      {ledger.drift !== 0 && (
        <p role="note" style={{ display: 'flex', gap: 6, alignItems: 'flex-start', margin: 0, padding: '0.4rem 0.6rem', fontSize: '0.75rem', color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 6 }}>
          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }}/>
          The product shows {qtyFmt(Number(product.stockQty) || 0)} in stock but its movements add up to {qtyFmt(ledger.totalIn - ledger.totalOut)}.
          Stock entered before movements were recorded explains the difference — post a stock adjustment to match a physical count.
        </p>
      )}
      <div className="coa-table-wrap" style={maxHeight ? { maxHeight, overflowY: 'auto' } : undefined}>
        <table className="coa-table">
          <thead>
            <tr>
              <th>Date</th><th>Type</th><th>Reference</th>
              <th style={{ textAlign: 'right' }}>In</th><th style={{ textAlign: 'right' }}>Out</th><th style={{ textAlign: 'right' }}>Balance</th>
              <th style={{ textAlign: 'right' }}>Unit Cost</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.id} title={[r.movNo, r.notes].filter(Boolean).join(' — ')}>
                <td style={{ color: '#475569', whiteSpace: 'nowrap' }}>{r.date}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.type}</td>
                <td style={{ color: '#64748b' }}>{r.referenceNo || r.movNo}</td>
                <td className="inv-num" style={{ color: '#15803d' }}>{r.inQty ? `+${qtyFmt(r.inQty)}` : ''}</td>
                <td className="inv-num" style={{ color: '#b91c1c' }}>{r.outQty ? `−${qtyFmt(r.outQty)}` : ''}</td>
                <td className="inv-num" style={{ fontWeight: 600 }}>{qtyFmt(r.balance)}</td>
                <td className="inv-num">₹{Number(r.unitCost).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', color: '#94a3b8' }}>No movements match</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
