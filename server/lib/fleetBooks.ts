/**
 * Fleet costs in the books — a fuel fill, repair, toll, fine … (Fleet → Fuel & Expenses) and a service with a cost
 * (Fleet → Service) are money spent:
 *   DR the expense for its category   CR the cash / bank account it was paid from
 * Vouchers FLX-<expense id> and FLS-<service record id>; an edit reverses the booking and books it again
 * (FLX-12-2 …), a delete reverses it.
 */
import type { PoolClient } from 'pg'
import { accountFor, postVoucher, openPaymentVoucher, moneyAccount, type AccountRole } from './sales-effects.js'
import { reverseVoucher, todayStr } from './sales-rules.js'

/** Which expense account a category goes to */
const ROLE: Record<string, AccountRole> = {
  Fuel: 'vehicleFuel', Repair: 'vehicleRepairs', Service: 'vehicleRepairs', Insurance: 'insurance', Fine: 'finesPenalties',
}

/** Undo the booking of a fleet cost (edit / delete) */
export async function unbookFleetCost(c: PoolClient, tenantId: number, prefix: string, branch = '') {
  const { open } = await openPaymentVoucher(c, tenantId, prefix)
  if (open) await reverseVoucher(c, tenantId, open, todayStr(), branch)
}

/** Book (or re-book) a fleet cost; returns the voucher and the account paid from (nothing for a zero cost) */
export async function bookFleetCost(c: PoolClient, tenantId: number, prefix: string, o: {
  date: string; amount: number; category: string; paidFrom: unknown; label: string; branch?: string
}): Promise<{ voucherNo: string | null; paidFrom: string | null }> {
  await unbookFleetCost(c, tenantId, prefix, o.branch ?? '')
  if (!(o.amount > 0)) return { voucherNo: null, paidFrom: null }
  const from = await moneyAccount(c, tenantId, o.paidFrom)
  const expense = await accountFor(c, tenantId, ROLE[o.category] ?? 'vehicleRunning')
  const { next } = await openPaymentVoucher(c, tenantId, prefix)
  await postVoucher(c, tenantId, next, o.date, o.branch ?? '', [
    { coaCode: expense, debit: o.amount, credit: 0, narration: o.label },
    { coaCode: from,    debit: 0, credit: o.amount, narration: o.label },
  ])
  return { voucherNo: next, paidFrom: from }
}
