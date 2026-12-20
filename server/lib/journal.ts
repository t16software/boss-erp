/**
 * Posting a balanced voucher to the ledger — shared by manual journal entries (/api/ledger)
 * and the Accounting Vouchers extension (/api/vouchers), so both follow the same rules:
 * 2+ lines, one side per line, debits = credits, active accounts, the posting lock date
 * and the back-dated-entries setting.
 */
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { RuleError, sqlDate, todayStr } from './sales-rules.js'
import { platformDateRules } from './tenantPolicy.js'

export type JournalLine = { coaCode: string; debit: number; credit: number; branchCode?: string; narration?: string }

const round2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100

/** Clean amounts and check the lines balance. Returns the cleaned lines. */
export function checkLines(raw: Array<Partial<JournalLine>>): JournalLine[] {
  const lines = raw.map(l => ({ ...l, coaCode: String(l.coaCode ?? '').trim(), debit: round2(l.debit), credit: round2(l.credit) }))
  if (lines.length < 2) throw new RuleError('A voucher needs at least two lines (a debit and a credit).')
  lines.forEach((l, i) => {
    if (!l.coaCode) throw new RuleError(`Line ${i + 1}: choose an account.`)
    if (l.debit < 0 || l.credit < 0) throw new RuleError(`Line ${i + 1}: amounts can't be negative.`)
    if ((l.debit > 0) === (l.credit > 0)) throw new RuleError(`Line ${i + 1}: enter either a debit or a credit amount.`)
  })
  const dr = lines.reduce((s, l) => s + l.debit, 0), cr = lines.reduce((s, l) => s + l.credit, 0)
  if (Math.abs(dr - cr) > 0.005) throw new RuleError(`Voucher doesn't balance: debits ₹${dr.toFixed(2)} ≠ credits ₹${cr.toFixed(2)}.`)
  return lines
}

/** Accounts exist and are active; the date is allowed by the lock date and back-dating setting */
export async function checkPostable(tenantId: number, date: string, lines: JournalLine[], db: Pick<PoolClient, 'query'> = pool) {
  // `db`: pass the transaction when the accounts may have just been created in it
  const codes = [...new Set(lines.map(l => l.coaCode))]
  const { rows: accts } = await db.query('SELECT code FROM coa_accounts WHERE tenant_id = $1 AND active AND code = ANY($2)', [tenantId, codes])
  const missing = codes.filter(c => !accts.some(a => a.code === c))
  if (missing.length) throw new RuleError(`Unknown or inactive account: ${missing.join(', ')}.`)

  const { rows: cfg } = await db.query('SELECT posting_lock_date, back_dated_entries FROM system_config WHERE tenant_id = $1', [tenantId])
  const lock = cfg[0]?.posting_lock_date ? sqlDate(cfg[0].posting_lock_date) : ''
  if (lock && date <= lock) throw new RuleError(`Books are locked up to ${lock}. Choose a later date.`)
  if (cfg[0]?.back_dated_entries === false && date < todayStr()) throw new RuleError('Back-dated entries are switched off in Settings.')
  // The platform's rules for this organisation (Tenant Management → Access & flow)
  const platform = await platformDateRules(tenantId)
  if (platform.lockDate && date <= platform.lockDate) throw new RuleError(`Books are locked up to ${platform.lockDate} for your organisation. Choose a later date.`)
  if (!platform.backDated && date < todayStr()) throw new RuleError('Back-dated entries are not allowed for your organisation.')
}

/** Write the lines under one voucher number (inside the caller's transaction) */
export async function insertLines(client: PoolClient, tenantId: number, voucherNo: string, date: string, lines: JournalLine[]) {
  // Last line of defence for every writer (payroll, assets, production, vouchers): never an unbalanced voucher
  const dr = lines.reduce((s, l) => s + round2(l.debit), 0), cr = lines.reduce((s, l) => s + round2(l.credit), 0)
  if (Math.abs(dr - cr) > 0.01) throw new Error(`Ledger imbalance on ${voucherNo}: DR ${dr.toFixed(2)} ≠ CR ${cr.toFixed(2)}`)
  const inserted = []
  for (const l of lines) {
    const { rows } = await client.query(
      `INSERT INTO ledger_entries (tenant_id, voucher_no, date, coa_code, debit, credit, branch_code, narration)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [tenantId, voucherNo, date, l.coaCode, l.debit, l.credit, l.branchCode ?? '', l.narration ?? ''])
    inserted.push(rows[0])
  }
  return inserted
}

/** Is a voucher number already used in the ledger? */
export async function voucherNoTaken(client: PoolClient, tenantId: number, voucherNo: string) {
  const { rowCount } = await client.query('SELECT 1 FROM ledger_entries WHERE tenant_id = $1 AND voucher_no = $2 LIMIT 1', [tenantId, voucherNo])
  return !!rowCount
}
