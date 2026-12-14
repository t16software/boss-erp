// ─── Finance Domain Types ─────────────────────────────────────────────────────

// ─── COA / Ledger ─────────────────────────────────────────────────────────────
export type CoaAccountType = 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense'
export type CoaNormalBalance = 'Debit' | 'Credit'

export type CoaAccount = {
  id: number
  code: string
  name: string
  type: CoaAccountType
  group: string
  normalBalance: CoaNormalBalance
  parentCode?: string
  openingBalance: number
  description?: string
  active: boolean
  tenantId: number
}

export type LedgerEntry = {
  id: number
  voucherNo: string
  date: string
  coaCode: string
  debit: number
  credit: number
  branchCode: string
  tenantId: number
  narration: string
}

// ─── Org ──────────────────────────────────────────────────────────────────────
export type Branch = {
  id: number
  code: string
  name: string
  currency: string
  status: 'Active' | 'Inactive'
  tenantId: number
  /** The organisation's main branch — records and users without a branch belong to it */
  isMain?: boolean
}

// ─── Documents ────────────────────────────────────────────────────────────────
export type DocLinkedModule =
  | 'sales-order' | 'sales-invoice' | 'purchase-order' | 'purchase-invoice'
  | 'purchase-grn' | 'sales-delivery' | 'credit-note' | 'debit-note'
  | 'proposal' | 'proforma' | 'stock-movement' | 'stock-adjustment'
  | 'customer' | 'vendor' | 'product' | 'general'

export type DocFolder = {
  id: number
  name: string
  parentId: number | null   // null = root
  tenantId: number
  createdAt: string
  color?: string            // optional accent color e.g. '#4f46e5'
}

export type Document = {
  id: number
  name: string
  type: 'PDF' | 'Image' | 'Spreadsheet' | 'Other'
  size: string
  uploadedBy: string
  uploadedAt: string
  tenantId: number
  folderId?: number | null
  linkedModule?: DocLinkedModule
  linkedNo?: string
  description?: string
  mime?: string
  bytes?: number
  hasFile?: boolean         // false: saved before uploads were stored — nothing to open
}

// ─── Notifications ────────────────────────────────────────────────────────────
export type Notification = {
  id: number
  channel: 'Email' | 'SMS' | 'WhatsApp' | 'In-App'
  subject: string
  status: 'Sent' | 'Pending' | 'Failed'
  recipient: string
  sentAt: string
  tenantId: number
}
