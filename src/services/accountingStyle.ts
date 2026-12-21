/**
 * Accounting style — set per organisation by the Super Admin (Tenant Management → Access & flow → Modules): BOSS or Tally.
 * Tally style shows the same books with Tally's words and groups: Ledgers under Sundry Debtors, Sundry Creditors,
 * Bank Accounts, Cash-in-Hand, Duties & Taxes, Stock-in-Hand, Capital Account, Sales / Purchase Accounts,
 * Direct / Indirect Incomes and Expenses … It changes only what is shown — ledgers, groups and postings are the same,
 * so an organisation can switch at any time.
 */
import type { SystemConfig } from '../types'

export type AccountingStyle = 'boss' | 'tally'
export const styleOf = (cfg?: Pick<SystemConfig, 'accountingStyle'> | null): AccountingStyle => cfg?.accountingStyle === 'tally' ? 'tally' : 'boss'

type Acct = { code?: string; name?: string; type?: string; group?: string; account_group?: string; accountGroup?: string }

/** The Tally group a BOSS account sits under (from its group, type, code and name) */
export function tallyGroup(a: Acct): string {
  const group = String(a.group ?? a.accountGroup ?? a.account_group ?? '').toLowerCase()
  const name = String(a.name ?? '').toLowerCase()
  const type = String(a.type ?? '')
  const code = String(a.code ?? '')
  if (/gst|tds|tcs|cess|tax/.test(name) || /tax/.test(group)) return 'Duties & Taxes'
  if (group.includes('cash') || group.includes('bank')) {
    if (type === 'Liability') return /overdraft|od\b/.test(name) ? 'Bank OD A/c' : 'Loans (Liability)'
    return /cash/.test(name) && !/bank/.test(name) ? 'Cash-in-Hand' : 'Bank Accounts'
  }
  switch (type) {
    case 'Asset':
      if (group.includes('receiv') || /debtor/.test(name)) return 'Sundry Debtors'
      if (group.includes('invent') || /stock/.test(name)) return 'Stock-in-Hand'
      if (group.includes('fixed')) return 'Fixed Assets'
      if (/advance|deposit/.test(name)) return 'Loans & Advances (Asset)'
      if (group.includes('invest')) return 'Investments'
      return 'Current Assets'
    case 'Liability':
      if (group.includes('payab') && /creditor|payable/.test(name) && !/salary|wage/.test(name)) return 'Sundry Creditors'
      if (group.includes('loan') || /loan/.test(name)) return 'Loans (Liability)'
      if (/salary|wage|provision/.test(name)) return 'Provisions'
      return 'Current Liabilities'
    case 'Equity':
      if (/retained|reserve|surplus|profit/.test(name)) return 'Reserves & Surplus'
      return 'Capital Account'
    case 'Income':
      if (group.includes('direct') && !group.includes('indirect') && !group.includes('other')) return /sale|revenue/.test(name) || code === '4001' ? 'Sales Accounts' : 'Direct Incomes'
      return 'Indirect Incomes'
    case 'Expense':
      if (group.includes('direct') && !group.includes('indirect')) return /purchase|cogs|cost of goods/.test(name) || code === '5001' ? 'Purchase Accounts' : 'Direct Expenses'
      return 'Indirect Expenses'
  }
  return 'Suspense A/c'
}

/** Tally's own order of groups (Balance Sheet first, then Profit & Loss), and the side each primary group sits on */
export const TALLY_GROUPS: { name: string; head: string }[] = [
  { name: 'Capital Account', head: 'Capital Account' }, { name: 'Reserves & Surplus', head: 'Capital Account' },
  { name: 'Loans (Liability)', head: 'Loans (Liability)' }, { name: 'Bank OD A/c', head: 'Loans (Liability)' },
  { name: 'Current Liabilities', head: 'Current Liabilities' }, { name: 'Duties & Taxes', head: 'Current Liabilities' },
  { name: 'Provisions', head: 'Current Liabilities' }, { name: 'Sundry Creditors', head: 'Current Liabilities' },
  { name: 'Fixed Assets', head: 'Fixed Assets' }, { name: 'Investments', head: 'Investments' },
  { name: 'Current Assets', head: 'Current Assets' }, { name: 'Stock-in-Hand', head: 'Current Assets' },
  { name: 'Sundry Debtors', head: 'Current Assets' }, { name: 'Cash-in-Hand', head: 'Current Assets' },
  { name: 'Bank Accounts', head: 'Current Assets' }, { name: 'Loans & Advances (Asset)', head: 'Current Assets' },
  { name: 'Sales Accounts', head: 'Sales Accounts' }, { name: 'Purchase Accounts', head: 'Purchase Accounts' },
  { name: 'Direct Incomes', head: 'Direct Incomes' }, { name: 'Direct Expenses', head: 'Direct Expenses' },
  { name: 'Indirect Incomes', head: 'Indirect Incomes' }, { name: 'Indirect Expenses', head: 'Indirect Expenses' },
  { name: 'Suspense A/c', head: 'Suspense A/c' },
]
export const tallyOrder = (group: string) => { const i = TALLY_GROUPS.findIndex(g => g.name === group); return i < 0 ? 999 : i }

/** Words that differ between the two styles */
const WORDS = {
  boss:  { account: 'Account', accounts: 'Accounts', group: 'Group', chart: 'Chart of Accounts', statement: 'Statement of Accounts', journal: 'Journal Entries', gl: 'General Ledger', newAccount: 'Add Account' },
  tally: { account: 'Ledger', accounts: 'Ledgers', group: 'Under (Group)', chart: 'Ledgers & Groups', statement: 'Ledger Account', journal: 'Journal Vouchers', gl: 'Ledger Vouchers', newAccount: 'Create Ledger' },
} as const
export type Word = keyof typeof WORDS.boss
export const word = (style: AccountingStyle, w: Word) => WORDS[style][w]
