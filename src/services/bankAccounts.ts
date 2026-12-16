/**
 * The organisation's bank accounts (Settings → Finance → Bank Accounts, /api/bank-accounts).
 * The default account is what documents print as "Bank Details".
 */
import { api } from './api'

export type BankAccountType = 'Current' | 'Savings' | 'OD' | 'CC' | 'Other'
export type BankAccount = {
  id: number
  label: string
  bankName: string; branchName: string
  accountName: string; accountNo: string
  ifsc: string; accountType: BankAccountType
  upiId: string; swiftCode: string
  /** Linked ledger account (Chart of Accounts code), '' when not linked */
  coaCode: string
  isDefault: boolean
  status: 'Active' | 'Inactive'
}
export type BankAccountDraft = Omit<BankAccount, 'id'>

export const emptyBankAccount = (): BankAccountDraft => ({
  label: '', bankName: '', branchName: '', accountName: '', accountNo: '', ifsc: '', accountType: 'Current',
  upiId: '', swiftCode: '', coaCode: '', isDefault: false, status: 'Active',
})

export const listBankAccounts = () => api.get<BankAccount[]>('/bank-accounts')

/** The account as printed on a document — the same lines the Brand Kit's "Bank details" text used */
export function formatBankAccount(a: Pick<BankAccount, 'bankName' | 'branchName' | 'accountName' | 'accountNo' | 'ifsc' | 'upiId' | 'swiftCode' | 'accountType'>): string {
  return [
    `Bank: ${a.bankName}${a.branchName ? `, ${a.branchName}` : ''}`,
    a.accountName && `A/c Name: ${a.accountName}`,
    `A/c No: ${a.accountNo}${a.accountType && a.accountType !== 'Other' ? ` (${a.accountType})` : ''}${a.ifsc ? ` · IFSC: ${a.ifsc}` : ''}`,
    a.swiftCode && `SWIFT: ${a.swiftCode}`,
    a.upiId && `UPI: ${a.upiId}`,
  ].filter(Boolean).join('\n')
}

/** Short name for pickers: "HDFC Current ··6789" or the label */
export const bankAccountName = (a: BankAccount) =>
  a.label || `${a.bankName} ${a.accountType} ··${a.accountNo.slice(-4)}`
