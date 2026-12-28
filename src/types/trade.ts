// ─── Trade Domain Types (Vendors, Customers, Products, Orders) ───────────────

// ─── Product ──────────────────────────────────────────────────────────────────
export type ProductType = 'Goods' | 'Service' | 'Raw Material' | 'Finished Goods'

export type ProductCategory = {
  id: number
  name: string
  color: string
  tenantId: number
}

export type Product = {
  id: number
  code: string
  name: string
  type: ProductType
  categoryId: number | null
  unit: string
  purchasePrice: number
  sellingPrice: number
  taxPct: number
  hsn: string
  stockQty: number
  reorderLevel: number
  /** Home bin: where its stock goes in (the main bin unless chosen) */
  binId?: number | null
  description?: string
  status: 'Active' | 'Inactive'
  tenantId: number
  createdAt?: string
  deletedAt?: string | null
}

// ─── Vendor ───────────────────────────────────────────────────────────────────
export type VendorGroup = string

export type VendorGroupDef = {
  id: number
  name: string
  paymentTerms: string
  creditLimit: number
  color: string
  description: string
  tenantId: number
  minPurchaseValue?: number  // threshold for auto-type groups
  groupType?: 'normal' | 'auto'
}

export type Vendor = {
  id: number
  code: string
  name: string
  group: VendorGroup
  autoGroup?: string  // auto-assigned group (system-managed based on purchase threshold)
  contact: string
  email: string
  phone: string
  address: string
  gstNo: string
  /** GST state code of a party without a GSTIN (place of supply); a GSTIN's own state wins */
  stateCode?: string | null
  paymentTerms: string
  status: 'Active' | 'Inactive'
  tenantId: number
  createdAt?: string
}

// ─── Purchase Order ───────────────────────────────────────────────────────────
export type PurchaseOrderStatus = 'Draft' | 'Ordered' | 'Received' | 'Cancelled'

export type PurchaseOrderItem = {
  id: number
  productName: string
  qty: number
  unit: string
  unitPrice: number
  taxPct: number
  amount: number
  taxAmount: number
  total: number
}

export type PurchaseOrder = {
  id: number
  poNo: string
  date: string
  vendorId: number
  status: PurchaseOrderStatus
  branchCode: string
  items: PurchaseOrderItem[]
  subtotal: number
  totalTax: number
  grandTotal: number
  notes: string
  tenantId: number
  gstType?: 'cgst_sgst' | 'igst'
}

// ─── Customer ─────────────────────────────────────────────────────────────────
export type CustomerGroup = string

export type CustomerGroupDef = {
  id: number
  name: string
  paymentTerms: string
  creditLimit: number
  color: string
  description: string
  tenantId: number
  minPurchaseValue?: number  // threshold for auto-type groups
  groupType?: 'normal' | 'auto'  // 'normal' = manually assigned in customer form; 'auto' = threshold-based auto-assign only
}

export type CustomerContact = {
  name: string
  designation: string
  phone: string
  email: string
  isPrimary: boolean
}

export type Customer = {
  id: number
  code: string
  name: string
  group: CustomerGroup
  autoGroup?: string  // auto-assigned group (system-managed based on purchase threshold)
  contact: string     // primary contact's name (mirrors contacts[isPrimary] for older screens)
  contacts?: CustomerContact[]
  email: string
  phone: string
  address: string
  gstNo: string
  /** GST state code of a party without a GSTIN (place of supply); a GSTIN's own state wins */
  stateCode?: string | null
  creditLimit: number
  paymentTerms: string
  status: 'Active' | 'Inactive'
  tenantId: number
  createdAt?: string
  deletedAt?: string | null
}

// ─── Sales Order ──────────────────────────────────────────────────────────────
export type SalesOrderStatus = 'Draft' | 'Confirmed' | 'Shipped' | 'Invoiced' | 'Cancelled'

export type SalesOrderItem = {
  id: number
  productName: string
  qty: number
  unit: string
  unitPrice: number
  discountPct: number
  taxPct: number
  amount: number
  discountAmount: number
  taxAmount: number
  total: number
}

export type SalesOrder = {
  id: number
  soNo: string
  date: string
  customerId: number
  status: SalesOrderStatus
  branchCode: string
  items: SalesOrderItem[]
  subtotal: number
  totalDiscount: number
  totalTax: number
  grandTotal: number
  notes: string
  tenantId: number
}

// ─── Sales Proposal ───────────────────────────────────────────────────────────
export type SalesProposalStatus = 'Draft' | 'Sent' | 'Accepted' | 'Rejected' | 'Cancelled'

export type SalesProposalItem = {
  id: number
  description: string
  qty: number
  unit: string
  unitPrice: number
  discountPct: number
  taxPct: number
  amount: number
  discountAmount: number
  taxAmount: number
  total: number
}

export type SalesProposal = {
  id: number
  proposalNo: string
  date: string
  validUntil: string
  customerId: number
  email: string
  branchCode: string
  subject: string
  introText: string
  status: SalesProposalStatus
  items: SalesProposalItem[]
  subtotal: number
  totalDiscount: number
  totalTax: number
  grandTotal: number
  terms: string
  notes: string
  /** For the team only — never printed or sent */
  internalNotes?: string
  tenantId: number
  deletedAt?: string | null
}

