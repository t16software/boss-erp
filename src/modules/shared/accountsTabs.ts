// ─── Accounts tab strip ───────────────────────────────────────────────────────
// Shared by Chart of Accounts, Ledgers and Accounting Vouchers so the strip is the same on
// every Accounts page. "Vouchers" appears only when the Accounting Vouchers extension is installed.

export type AccountsTab = { key: string; label: string; mod: string; tab: string | undefined }

const BASE_TABS: AccountsTab[] = [
  { key: 'coa',      label: 'Chart of Accounts',    mod: 'coa',                 tab: undefined },
  { key: 'journal',  label: 'Journal Entries',      mod: 'ledgers',             tab: 'journal' },
  { key: 'gl',       label: 'General Ledger',       mod: 'ledgers',             tab: 'gl' },
  { key: 'soa',      label: 'Statement of Accounts', mod: 'ledgers',            tab: 'soa' },
]
const VOUCHERS_TAB: AccountsTab = { key: 'vouchers', label: 'Vouchers', mod: 'accounting-vouchers', tab: undefined }

export const accountsTabs = (showVouchers?: boolean): AccountsTab[] => (showVouchers ? [...BASE_TABS, VOUCHERS_TAB] : BASE_TABS)
