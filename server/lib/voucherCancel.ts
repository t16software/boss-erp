/**
 * Cancel a voucher (Accounting Vouchers, expense vouchers): never deletes — posts the reversing
 * entry REV-<voucher no> dated today and records who cancelled it and why.
 */
import pool from '../db.js'
import { RuleError, todayStr } from './sales-rules.js'
import { checkPostable, insertLines, type JournalLine } from './journal.js'

type Who = { tenantId: number; name?: string; email: string }

/** onlyType: refuse a voucher of another type (the expense page cancels expenses only) */
export async function cancelVoucher(u: Who, id: number, reasonIn: unknown, onlyType?: string): Promise<Record<string, unknown> | null> {
  const reason = String(reasonIn ?? '').trim().slice(0, 300)
  if (!reason) throw new RuleError('Give a reason for cancelling the voucher.')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM vouchers WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, u.tenantId])
    const v = rows[0]
    if (!v || (onlyType && v.type !== onlyType)) { await client.query('ROLLBACK'); return null }
    if (v.status === 'Cancelled') throw new RuleError(`Voucher ${v.voucher_no} is already cancelled.`)

    const { rows: orig } = await client.query('SELECT coa_code, debit, credit, branch_code FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2', [u.tenantId, v.voucher_no])
    const reversal: JournalLine[] = orig.map(l => ({ coaCode: l.coa_code, debit: Number(l.credit), credit: Number(l.debit), branchCode: l.branch_code, narration: `Cancelled ${v.voucher_no}: ${reason}` }))
    const today = todayStr()
    await checkPostable(u.tenantId, today, reversal)
    const reversalNo = `REV-${v.voucher_no}`.slice(0, 40)
    await insertLines(client, u.tenantId, reversalNo, today, reversal)
    const { rows: upd } = await client.query(
      `UPDATE vouchers SET status = 'Cancelled', reversal_no = $3, cancel_reason = $4, cancelled_by = $5, cancelled_at = NOW()
        WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [v.id, u.tenantId, reversalNo, reason, u.name ?? u.email])
    await client.query('COMMIT')
    return upd[0]
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
