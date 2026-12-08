// ─── Ledger Service ───────────────────────────────────────────────────────────
// Enforces: double-entry awareness, posting lock date, back-dated entry flag.
import type { LedgerEntry, SystemConfig, ServiceResult } from '../types'
import { localToday } from './dates'

export function getLedgerTotals(
  entries: LedgerEntry[],
): { debit: number; credit: number; diff: number } {
  const debit  = entries.reduce((s, e) => s + Number(e.debit), 0)
  const credit = entries.reduce((s, e) => s + Number(e.credit), 0)
  return { debit, credit, diff: debit - credit }
}

export function addEntry(
  all: LedgerEntry[],
  data: Omit<LedgerEntry, 'id' | 'tenantId'>,
  config: SystemConfig,
  tenantId: number,
): ServiceResult<LedgerEntry[]> {
  if (!data.voucherNo.trim()) {
    return { ok: false, error: 'Voucher number is required.' }
  }
  if (data.debit < 0 || data.credit < 0) {
    return { ok: false, error: 'Debit and credit amounts must be non-negative.' }
  }
  if (data.debit === 0 && data.credit === 0) {
    return { ok: false, error: 'At least one of Debit or Credit must be greater than zero.' }
  }
  // Posting lock date: disallow entries on or before the lock date
  if (config.postingLockDate && data.date <= config.postingLockDate) {
    return {
      ok: false,
      error: `Posting date must be after the lock date (${config.postingLockDate}).`,
    }
  }
  // Back-dated entry guard
  if (!config.backDatedEntries) {
    const today = localToday()
    if (data.date < today) {
      return {
        ok: false,
        error: 'Back-dated entries are disabled. Enable them in Settings to allow past dates.',
      }
    }
  }
  const entry: LedgerEntry = {
    id: Date.now(),
    ...data,
    voucherNo: data.voucherNo.trim(),
    tenantId,
  }
  return { ok: true, data: [...all, entry] }
}
