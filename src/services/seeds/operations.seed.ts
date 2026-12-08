// ─── Operations Seed Data (Purchase Flow, Sales Flow, Inventory, POS) ────────
import type {
  PurchaseFlowData, SalesFlowData,
  StockLocation, StockMovement, StockAdjustment, InventoryData,
  PosOrder,
} from '../../types'

export const DEFAULT_PURCHASE_FLOW_DATA: PurchaseFlowData = {
  requests: [
    {
      id: 1, prNo: 'PR-26001', date: '2026-04-01', requestedBy: 'Arun Kumar',
      department: 'Operations', branchCode: 'CHN', tenantId: 1, status: 'Approved', notes: 'Urgent – Q1 restock',
      items: [
        { id: 1, productName: 'Office Chairs', qty: 10, unit: 'Nos', unitPrice: 3500,  taxPct: 18, amount: 35000, taxAmount:  6300, total:  41300 },
        { id: 2, productName: 'LED Monitors',  qty: 5,  unit: 'Nos', unitPrice: 12000, taxPct: 18, amount: 60000, taxAmount: 10800, total:  70800 },
      ],
    },
    {
      id: 2, prNo: 'PR-26002', date: '2026-04-05', requestedBy: 'Meena R',
      department: 'IT', branchCode: 'MUM', tenantId: 1, status: 'Pending Approval', notes: '',
      items: [
        { id: 1, productName: 'Network Switches', qty: 4, unit: 'Nos', unitPrice: 8000, taxPct: 18, amount: 32000, taxAmount: 5760, total: 37760 },
      ],
    },
  ],
  quotations: [
    {
      id: 1, pqNo: 'PQ-26001', date: '2026-04-03', prId: 1, vendorId: 1,
      branchCode: 'CHN', tenantId: 1, status: 'Accepted', notes: 'Vendor confirmed delivery in 7 days',
      items: [
        { id: 1, productName: 'Office Chairs', qty: 10, unit: 'Nos', unitPrice: 3400,  taxPct: 18, amount: 34000, taxAmount:  6120, total:  40120 },
        { id: 2, productName: 'LED Monitors',  qty: 5,  unit: 'Nos', unitPrice: 11800, taxPct: 18, amount: 59000, taxAmount: 10620, total:  69620 },
      ],
      subtotal: 93000, totalTax: 16740, grandTotal: 109740,
    },
  ],
  orders: [
    {
      id: 1, pfPoNo: 'PFPO-26001', date: '2026-04-04', pqId: 1, vendorId: 1,
      branchCode: 'CHN', tenantId: 1, status: 'Sent', notes: '',
      items: [
        { id: 1, productName: 'Office Chairs', qty: 10, unit: 'Nos', unitPrice: 3400,  taxPct: 18, amount: 34000, taxAmount:  6120, total:  40120 },
        { id: 2, productName: 'LED Monitors',  qty: 5,  unit: 'Nos', unitPrice: 11800, taxPct: 18, amount: 59000, taxAmount: 10620, total:  69620 },
      ],
      subtotal: 93000, totalTax: 16740, grandTotal: 109740,
    },
  ],
  grns: [
    {
      id: 1, grnNo: 'GRN-26001', date: '2026-04-07', pfPoId: 1, vendorId: 1,
      branchCode: 'CHN', tenantId: 1, status: 'Received', notes: 'All items received in good condition',
      items: [
        { id: 1, productName: 'Office Chairs', qty: 10, unit: 'Nos', unitPrice: 3400,  taxPct: 18, amount: 34000, taxAmount:  6120, total:  40120 },
        { id: 2, productName: 'LED Monitors',  qty: 5,  unit: 'Nos', unitPrice: 11800, taxPct: 18, amount: 59000, taxAmount: 10620, total:  69620 },
      ],
    },
  ],
  invoices: [
    {
      id: 1, pinvNo: 'PINV-26001', date: '2026-04-08', dueDate: '2026-05-08',
      grnId: 1, vendorId: 1, branchCode: 'CHN', tenantId: 1, status: 'Posted', notes: '',
      items: [
        { id: 1, productName: 'Office Chairs', qty: 10, unit: 'Nos', unitPrice: 3400,  taxPct: 18, amount: 34000, taxAmount:  6120, total:  40120 },
        { id: 2, productName: 'LED Monitors',  qty: 5,  unit: 'Nos', unitPrice: 11800, taxPct: 18, amount: 59000, taxAmount: 10620, total:  69620 },
      ],
      subtotal: 93000, totalTax: 16740, grandTotal: 109740,
    },
  ],
  debitNotes: [],
}

export const DEFAULT_SALES_FLOW_DATA: SalesFlowData = {
  proposals: [
    {
      id: 1, propNo: 'PROP-26001', date: '2026-04-02', validUntil: '2026-04-16',
      customerId: 1, branchCode: 'CHN', tenantId: 1, status: 'Accepted', notes: 'Client approved Q1 pricing',
      items: [
        { id: 1, productName: 'Industrial Pumps', qty: 5, unit: 'Nos', unitPrice: 45000, discountPct: 5, taxPct: 18, amount: 225000, discountAmount: 11250, taxAmount: 38475, total: 252225 },
      ],
      subtotal: 225000, totalDiscount: 11250, totalTax: 38475, grandTotal: 252225,
    },
    {
      id: 2, propNo: 'PROP-26002', date: '2026-04-08', validUntil: '2026-04-22',
      customerId: 2, branchCode: 'MUM', tenantId: 1, status: 'Sent', notes: 'Awaiting client response',
      items: [
        { id: 1, productName: 'Ball Valves', qty: 100, unit: 'Nos', unitPrice: 1200, discountPct: 10, taxPct: 12, amount: 120000, discountAmount: 12000, taxAmount: 12960, total: 120960 },
      ],
      subtotal: 120000, totalDiscount: 12000, totalTax: 12960, grandTotal: 120960,
    },
  ],
  packingLists: [
    {
      id: 1, plNo: 'PL-26001', date: '2026-04-05', proposalId: 1,
      customerId: 1, branchCode: 'CHN', tenantId: 1, status: 'Dispatched', notes: '',
      items: [
        { id: 1, productName: 'Industrial Pumps', qty: 5, unit: 'Nos', packedQty: 5 },
      ],
    },
  ],
  deliveryVouchers: [
    {
      id: 1, dvNo: 'DV-26001', date: '2026-04-06', plId: 1,
      customerId: 1, branchCode: 'CHN', tenantId: 1,
      deliveryAddress: '12, Industrial Estate, Chennai 600002',
      notes: 'Delivered by Shree Transport', status: 'Delivered',
    },
  ],
  invoices: [
    {
      id: 1, sinvNo: 'SINV-26001', date: '2026-04-07', dueDate: '2026-05-07',
      dvId: 1, customerId: 1, branchCode: 'CHN', tenantId: 1, status: 'Posted', notes: '',
      items: [
        { id: 1, productName: 'Industrial Pumps', qty: 5, unit: 'Nos', unitPrice: 45000, discountPct: 5, taxPct: 18, amount: 225000, discountAmount: 11250, taxAmount: 38475, total: 252225 },
      ],
      subtotal: 225000, totalDiscount: 11250, totalTax: 38475, grandTotal: 252225,
    },
  ],
  creditNotes: [],
  proformaInvoices: [
    {
      id: 1, piNo: 'PI-26001', date: '2026-04-01', proposalId: 2,
      customerId: 2, branchCode: 'MUM', tenantId: 1, status: 'Sent', notes: 'Pre-shipment proforma',
      items: [
        { id: 1, productName: 'Ball Valves', qty: 100, unit: 'Nos', unitPrice: 1200, discountPct: 10, taxPct: 12, amount: 120000, discountAmount: 12000, taxAmount: 12960, total: 120960 },
      ],
      subtotal: 120000, totalDiscount: 12000, totalTax: 12960, grandTotal: 120960,
    },
  ],
}

export const DEFAULT_INVENTORY_LOCATIONS: StockLocation[] = [
  { id: 1, code: 'WH-CHN',  name: 'Chennai Main Warehouse', type: 'Warehouse', address: '45, Industrial Area, Chennai 600010', status: 'Active', tenantId: 1 },
  { id: 2, code: 'WH-BLR',  name: 'Bengaluru Warehouse',    type: 'Warehouse', address: '12, IT Park, Bengaluru 560001',      status: 'Active', tenantId: 1 },
  { id: 3, code: 'STR-CHN', name: 'Chennai Retail Store',   type: 'Store',     address: '78, MG Road, Chennai 600002',       status: 'Active', tenantId: 1 },
  { id: 4, code: 'GDN-CHN', name: 'Chennai Godown',         type: 'Godown',    address: '100, Ambattur Industrial Estate',   status: 'Active', tenantId: 1 },
]

export const DEFAULT_STOCK_MOVEMENTS: StockMovement[] = [
  { id: 1, movNo: 'MOV-26001', date: '2026-04-05', type: 'Purchase Receipt',  productId: 3,  productCode: 'P003', productName: 'Steel Rods (10mm)',     unit: 'Kg',  qty: 50, unitCost: 800,   totalCost: 40000, fromLocationId: null, toLocationId: 1,    referenceNo: 'PO-26001',   branchCode: 'CHN', notes: 'Received from vendor',             tenantId: 1 },
  { id: 2, movNo: 'MOV-26002', date: '2026-04-06', type: 'Transfer In',       productId: 3,  productCode: 'P003', productName: 'Steel Rods (10mm)',     unit: 'Kg',  qty: 20, unitCost: 800,   totalCost: 16000, fromLocationId: 1,    toLocationId: 4,    referenceNo: 'TRF-001',    branchCode: 'CHN', notes: 'Moved to godown',                   tenantId: 1 },
  { id: 3, movNo: 'MOV-26003', date: '2026-04-07', type: 'Sales Delivery',    productId: 8,  productCode: 'P008', productName: 'Finished Steel Frames', unit: 'Nos', qty: 30, unitCost: 1800,  totalCost: 54000, fromLocationId: 1,    toLocationId: null, referenceNo: 'SO-26001',   branchCode: 'CHN', notes: 'Dispatched to Sunrise Retail',      tenantId: 1 },
  { id: 4, movNo: 'MOV-26004', date: '2026-04-08', type: 'Purchase Receipt',  productId: 1,  productCode: 'P001', productName: 'Office Chair',          unit: 'Nos', qty: 10, unitCost: 3400,  totalCost: 34000, fromLocationId: null, toLocationId: 2,    referenceNo: 'PFPO-26001', branchCode: 'BLR', notes: '',                                  tenantId: 1 },
  { id: 5, movNo: 'MOV-26005', date: '2026-04-08', type: 'Purchase Receipt',  productId: 2,  productCode: 'P002', productName: 'LED Monitor 24"',       unit: 'Nos', qty: 5,  unitCost: 11800, totalCost: 59000, fromLocationId: null, toLocationId: 2,    referenceNo: 'PFPO-26001', branchCode: 'BLR', notes: '',                                  tenantId: 1 },
  { id: 6, movNo: 'MOV-26006', date: '2026-04-10', type: 'Transfer In',       productId: 1,  productCode: 'P001', productName: 'Office Chair',          unit: 'Nos', qty: 5,  unitCost: 3400,  totalCost: 17000, fromLocationId: 2,    toLocationId: 3,    referenceNo: 'TRF-002',    branchCode: 'CHN', notes: 'Store replenishment',               tenantId: 1 },
  { id: 7, movNo: 'MOV-26007', date: '2026-04-12', type: 'Opening Stock',     productId: 6,  productCode: 'P006', productName: 'USB-C Hub 7-port',      unit: 'Nos', qty: 30, unitCost: 1800,  totalCost: 54000, fromLocationId: null, toLocationId: 1,    referenceNo: 'OPEN-2026',  branchCode: 'CHN', notes: 'Opening balance',                   tenantId: 1 },
  { id: 8, movNo: 'MOV-26008', date: '2026-04-14', type: 'Adjustment Out',    productId: 4,  productCode: 'P004', productName: 'Cardboard Boxes (L)',   unit: 'Nos', qty: 10, unitCost: 45,    totalCost:   450, fromLocationId: 1,    toLocationId: null, referenceNo: 'ADJ-26001',  branchCode: 'CHN', notes: 'Damaged boxes written off',         tenantId: 1 },
]

export const DEFAULT_STOCK_ADJUSTMENTS: StockAdjustment[] = [
  {
    id: 1, adjNo: 'ADJ-26001', date: '2026-04-14', locationId: 1, reason: 'Physical Count',
    status: 'Posted', approvedBy: 'Arun Kumar', branchCode: 'CHN', tenantId: 1,
    notes: 'Monthly physical stock count - April 2026',
    totalVarianceCost: -450,
    items: [
      { id: 1, productId: 4, productCode: 'P004', productName: 'Cardboard Boxes (L)', unit: 'Nos', systemQty: 1010, physicalQty: 1000, variance: -10, unitCost: 45,  varianceCost:   -450 },
      { id: 2, productId: 3, productCode: 'P003', productName: 'Steel Rods (10mm)',   unit: 'Kg',  systemQty:  500, physicalQty:  500, variance:   0, unitCost: 800, varianceCost:      0 },
    ],
  },
  {
    id: 2, adjNo: 'ADJ-26002', date: '2026-04-10', locationId: 2, reason: 'Damage / Expiry',
    status: 'Draft', branchCode: 'BLR', tenantId: 1,
    notes: 'Minor damage to laptop stands found during inspection',
    totalVarianceCost: -6400,
    items: [
      { id: 1, productId: 7, productCode: 'P007', productName: 'Laptop Stand', unit: 'Nos', systemQty: 18, physicalQty: 16, variance: -2, unitCost: 3200, varianceCost: -6400 },
    ],
  },
]

export const DEFAULT_INVENTORY_DATA: InventoryData = {
  locations:       DEFAULT_INVENTORY_LOCATIONS,
  zones:           [],
  aisles:          [],
  racks:           [],
  bins:            [],
  movements:       DEFAULT_STOCK_MOVEMENTS,
  adjustments:     DEFAULT_STOCK_ADJUSTMENTS,
  valuationMethod: 'Weighted Average',
}

export const DEFAULT_POS_ORDERS: PosOrder[] = [
  {
    id: 1, orderNo: 'POS-00001', date: '2026-04-20T10:15', customerId: null,
    customerName: 'Walk-in Customer', cashierId: 1,
    items: [
      { productId: 1, productCode: 'PRD-001', productName: 'Widget A',   unit: 'pcs', qty: 2, unitPrice:  500, discountPct: 0, taxPct: 18, discountAmount:  0, taxAmount:   180,  total:  1180   },
      { productId: 2, productCode: 'PRD-002', productName: 'Gadget B',   unit: 'pcs', qty: 1, unitPrice: 1200, discountPct: 5, taxPct: 12, discountAmount: 60, taxAmount:   134.4, total: 1274.4 },
    ],
    subtotal: 2200, totalDiscount: 60, totalTax: 314.4, grandTotal: 2454.4,
    amountPaid: 2500, change: 45.6, paymentMethod: 'Cash', status: 'Paid', branchCode: 'HO', tenantId: 1,
  },
  {
    id: 2, orderNo: 'POS-00002', date: '2026-04-20T11:42', customerId: 1,
    customerName: 'Acme Corp', cashierId: 1,
    items: [
      { productId: 3, productCode: 'PRD-003', productName: 'Component X', unit: 'pcs', qty: 5, unitPrice: 300, discountPct: 10, taxPct: 18, discountAmount: 150, taxAmount: 243, total: 1593 },
    ],
    subtotal: 1500, totalDiscount: 150, totalTax: 243, grandTotal: 1593,
    amountPaid: 1593, change: 0, paymentMethod: 'Card', status: 'Paid', branchCode: 'HO', tenantId: 1,
  },
  {
    id: 3, orderNo: 'POS-00003', date: '2026-04-21T09:30', customerId: null,
    customerName: 'Walk-in Customer', cashierId: 1,
    items: [
      { productId: 1, productCode: 'PRD-001', productName: 'Widget A', unit: 'pcs', qty: 1, unitPrice: 500, discountPct: 0, taxPct: 18, discountAmount: 0, taxAmount: 90, total: 590 },
    ],
    subtotal: 500, totalDiscount: 0, totalTax: 90, grandTotal: 590,
    amountPaid: 590, change: 0, paymentMethod: 'UPI', status: 'Paid', branchCode: 'HO', tenantId: 1,
  },
]
