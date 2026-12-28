// ─── Operations Domain Types (Purchase Flow, Sales Flow, Inventory, POS) ─────

// ─── Purchase Flow ────────────────────────────────────────────────────────────
export type PFItem = {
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

export type PRStatus = 'Draft' | 'Pending Approval' | 'Approved' | 'Rejected' | 'Cancelled'
export type PurchaseRequest = {
  id: number; prNo: string; date: string; requestedBy: string; department: string
  branchCode: string; items: PFItem[]; notes: string; status: PRStatus; tenantId: number
}

export type PQStatus = 'Draft' | 'Sent' | 'Accepted' | 'Rejected' | 'Cancelled'
export type PurchaseQuotation = {
  id: number; pqNo: string; date: string; prId: number | null; vendorId: number
  branchCode: string; items: PFItem[]; subtotal: number; totalTax: number
  grandTotal: number; notes: string; status: PQStatus; tenantId: number
}

export type PFOrderStatus = 'Draft' | 'Approved' | 'Sent' | 'Executed' | 'Cancelled'
export type PurchaseFlowOrder = {
  id: number; pfPoNo: string; date: string; pqId: number | null; vendorId: number
  branchCode: string; items: PFItem[]; subtotal: number; totalTax: number
  grandTotal: number; notes: string; status: PFOrderStatus; tenantId: number
}

export type GRNStatus = 'Draft' | 'Received' | 'Partial' | 'Cancelled'
export type GoodsReceiveNote = {
  id: number; grnNo: string; date: string; pfPoId: number | null; vendorId: number
  branchCode: string; items: PFItem[]; notes: string; status: GRNStatus; tenantId: number
}

export type PInvStatus = 'Draft' | 'Posted' | 'Paid' | 'Overdue' | 'Cancelled'
export type PurchaseInvoice = {
  id: number; pinvNo: string; date: string; dueDate: string; grnId: number | null; vendorId: number
  branchCode: string; items: PFItem[]; subtotal: number; totalTax: number
  grandTotal: number; notes: string; status: PInvStatus; tenantId: number
}

export type DebitNoteStatus = 'Draft' | 'Issued' | 'Settled' | 'Cancelled'
export type DebitNote = {
  id: number; dnNo: string; date: string; pinvId: number | null; vendorId: number
  branchCode: string; reason: string; amount: number; notes: string
  status: DebitNoteStatus; tenantId: number
}

export type PurchaseFlowData = {
  requests: PurchaseRequest[]
  quotations: PurchaseQuotation[]
  orders: PurchaseFlowOrder[]
  grns: GoodsReceiveNote[]
  invoices: PurchaseInvoice[]
  debitNotes: DebitNote[]
}

// ─── Sales Flow ───────────────────────────────────────────────────────────────
export type SFItem = {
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

export type PLItem = {
  id: number
  productName: string
  qty: number
  unit: string
  packedQty: number
}

export type ProposalStatus = 'Draft' | 'Sent' | 'Accepted' | 'Rejected' | 'Cancelled'
export type Proposal = {
  id: number; propNo: string; date: string; validUntil: string; customerId: number
  branchCode: string; items: SFItem[]; subtotal: number; totalDiscount: number
  totalTax: number; grandTotal: number; notes: string; status: ProposalStatus; tenantId: number
}

export type PackingListStatus = 'Draft' | 'Packed' | 'Dispatched' | 'Cancelled'
export type PackingList = {
  id: number; plNo: string; date: string; proposalId: number | null; customerId: number
  branchCode: string; items: PLItem[]; notes: string; status: PackingListStatus; tenantId: number
}

export type DVStatus = 'Draft' | 'In Transit' | 'Delivered' | 'Cancelled'
export type DeliveryVoucher = {
  id: number; dvNo: string; date: string; plId: number | null; customerId: number
  branchCode: string; deliveryAddress: string; notes: string; status: DVStatus; tenantId: number
}

export type SInvStatus = 'Draft' | 'Posted' | 'Paid' | 'Overdue' | 'Cancelled'
export type SalesInvoice = {
  id: number; sinvNo: string; date: string; dueDate: string; dvId: number | null; customerId: number
  branchCode: string; items: SFItem[]; subtotal: number; totalDiscount: number
  totalTax: number; grandTotal: number; notes: string; status: SInvStatus; tenantId: number
}

export type CreditNoteStatus = 'Draft' | 'Issued' | 'Settled' | 'Cancelled'
export type CreditNote = {
  id: number; cnNo: string; date: string; sinvId: number | null; customerId: number
  branchCode: string; reason: string; amount: number; notes: string
  status: CreditNoteStatus; tenantId: number
}

export type ProformaInvStatus = 'Draft' | 'Sent' | 'Converted' | 'Cancelled'
export type ProformaInvoice = {
  id: number; piNo: string; date: string; proposalId: number | null; customerId: number
  branchCode: string; items: SFItem[]; subtotal: number; totalDiscount: number
  totalTax: number; grandTotal: number; notes: string; status: ProformaInvStatus; tenantId: number
}

export type SalesFlowData = {
  proposals: Proposal[]
  packingLists: PackingList[]
  deliveryVouchers: DeliveryVoucher[]
  invoices: SalesInvoice[]
  creditNotes: CreditNote[]
  proformaInvoices: ProformaInvoice[]
}

// ─── Inventory ────────────────────────────────────────────────────────────────
export type StockLocationStatus = 'Active' | 'Inactive'

export type StockLocation = {
  id: number
  code: string
  name: string
  type: 'Warehouse' | 'Store' | 'Godown' | 'Transit'
  address: string
  status: StockLocationStatus
  tenantId: number
}

export type MovementType =
  | 'Purchase Receipt' | 'Sales Delivery' | 'Transfer In' | 'Transfer Out'
  | 'Opening Stock' | 'Adjustment In' | 'Adjustment Out' | 'Purchase Return' | 'Sales Return'
  | 'Production In' | 'Production Out'

export type StockMovement = {
  id: number; movNo: string; date: string; type: MovementType
  productId: number; productCode: string; productName: string; unit: string
  qty: number; unitCost: number; totalCost: number
  fromLocationId: number | null; toLocationId: number | null
  /** The bin the goods went into / came out of — every movement has one (migration 0121) */
  binId?: number | null
  referenceNo: string; branchCode: string; notes: string; tenantId: number
}

export type AdjustmentReason =
  | 'Physical Count' | 'Damage / Expiry' | 'Theft / Loss'
  | 'Correction' | 'Opening Balance' | 'Other'

export type StockAdjustmentStatus = 'Draft' | 'Posted' | 'Rejected'

export type StockAdjustmentItem = {
  id: number; productId: number; productCode: string; productName: string; unit: string
  systemQty: number; physicalQty: number; variance: number
  unitCost: number; varianceCost: number
}

export type StockAdjustment = {
  id: number; adjNo: string; date: string; locationId: number
  reason: AdjustmentReason; status: StockAdjustmentStatus
  items: StockAdjustmentItem[]; totalVarianceCost: number
  approvedBy?: string; notes: string; branchCode: string; tenantId: number
}

export type ValuationMethod = 'FIFO' | 'Weighted Average' | 'Standard Cost'

export type InventoryValuationRow = {
  productId: number; productCode: string; productName: string; unit: string
  stockQty: number; avgCost: number; totalValue: number
  reorderLevel: number; status: 'OK' | 'Low Stock' | 'Out of Stock'
  unitsSold: number; cogsAmount: number
}

// ─── Warehouse hierarchy ──────────────────────────────────────────────────────
export type ZoneType = 'Fast Moving' | 'Cold Storage' | 'Bulk' | 'Fragile' | 'Hazardous' | 'Standard'

export type WarehouseZone = {
  id: number; tenantId: number; locationId: number
  code: string; name: string; zoneType: ZoneType
  description: string; status: 'Active' | 'Inactive'
}

export type AisleType = 'Walking' | 'Vehicle'

export type WarehouseAisle = {
  id: number; tenantId: number; zoneId: number
  code: string; name: string; aisleType: AisleType
  status: 'Active' | 'Inactive'
}

export type WarehouseRack = {
  id: number; tenantId: number; aisleId: number
  code: string; name: string; levels: number
  status: 'Active' | 'Inactive'
}

export type WarehouseBin = {
  id: number; tenantId: number; rackId: number
  /** capacity 0 = unlimited */
  code: string; name: string; capacity: number
  status: 'Active' | 'Inactive'
  /** The location's default bin: stock is kept here unless a bin is chosen */
  isDefault?: boolean
}

export type InventoryData = {
  locations: StockLocation[]
  zones: WarehouseZone[]
  aisles: WarehouseAisle[]
  racks: WarehouseRack[]
  bins: WarehouseBin[]
  movements: StockMovement[]
  adjustments: StockAdjustment[]
  valuationMethod: ValuationMethod
}

// ─── POS ──────────────────────────────────────────────────────────────────────
export type PosPaymentMethod = 'Cash' | 'Card' | 'UPI' | 'Credit'
export type PosOrderStatus   = 'Paid' | 'Void' | 'Held'

export type PosUpiConfig = {
  vpa: string
  name: string
  description: string
}

export type PosCounter = {
  id: number
  name: string
  tenantId: number
}

export type PosCashSession = {
  id: number; tenantId: number; cashierId: number; cashierName: string
  counterId?: number; counterName?: string
  openedAt: string; openingBalance: number
  closedAt?: string; closingBalance?: number; expectedBalance?: number
  difference?: number; notes?: string; status: 'Open' | 'Closed'
  /** Closed by POS auto-close — the cash was not counted */
  autoClosed?: boolean
}

/** POS → Config settings — defaults and rules in src/services/posSettings.ts (server: lib/posSettings.ts) */
export type PosSettings = {
  paymentMethods: PosPaymentMethod[]
  defaultPaymentMethod: PosPaymentMethod
  allowSplit: boolean
  allowHold: boolean
  /** The cashier may raise a line's price in the cart (never below the price list) */
  allowPriceEdit: boolean
  /** Fixed note amounts for the quick-cash buttons; empty = smart round-ups */
  quickCashNotes: number[]
  defaultTheme: 'light' | 'dark'
  gridDensity: 'compact' | 'comfortable' | 'large'
  /** Products on phones: compact list or grid of cards */
  mobileProductView: 'list' | 'grid'
  showStock: boolean
  showProductCode: boolean
  hideOutOfStock: boolean
  beepOnAdd: boolean
  paperWidth: '58mm' | '80mm'
  /** standard: GST shown separately; inclusive: prices with GST in them and "Prices are inclusive of GST" only */
  receiptStyle: 'standard' | 'inclusive'
  showStoreName: boolean
  headerText: string
  showCashier: boolean
  showCustomer: boolean
  showTaxBreakup: boolean
  showBarcode: boolean
  autoPrint: boolean
  blindClose: boolean
  /** |counted − expected| above this needs a note at close; 0 = no limit */
  varianceLimit: number
  emailOnOpen: boolean
  emailOnClose: boolean
  extraEmails: string[]
  /** Close every open shift at autoCloseTime (HH:MM, organisation time zone), even with nobody signed in */
  autoClose: boolean
  autoCloseTime: string
}

export type PosConfig = {
  tenantId: number
  upi: PosUpiConfig
  receiptFooter: string
  allowCashDiscount: boolean
  requireCustomer: boolean
  counters?: PosCounter[]
  settings?: PosSettings
}

export type PosCartItem = {
  productId: number; productCode: string; productName: string; unit: string
  qty: number; unitPrice: number; discountPct: number; taxPct: number
  discountAmount: number; taxAmount: number; total: number
}

export type PosOrder = {
  /** Shift the bill was booked to; the cart's checkout reference; the counter it was rung up on */
  sessionId?: number | null; clientRef?: string; counterId?: number
  id: number; orderNo: string; date: string
  customerId: number | null; customerName: string; cashierId: number
  items: PosCartItem[]; subtotal: number; totalDiscount: number
  totalTax: number; grandTotal: number; amountPaid: number; change: number
  paymentMethod: PosPaymentMethod; status: PosOrderStatus
  branchCode: string; tenantId: number
  note?: string; orderDiscountAmt?: number; splitPayment?: string
  gstType?: 'cgst_sgst' | 'igst'
  cgst?: number; sgst?: number; igst?: number
  gstin?: string
}
