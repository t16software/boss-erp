// ─── Trade Seed Data (Vendors, Customers, Products, Orders) ──────────────────
import type {
  Vendor, VendorGroupDef, Customer, CustomerGroupDef, ProductCategory, Product,
  PurchaseOrder, SalesOrder,
} from '../../types'

export const DEFAULT_VENDOR_GROUPS: VendorGroupDef[] = [
  { id: 1, name: 'Standard',   paymentTerms: '30 days',   creditLimit:   200_000, color: '#3b82f6', description: 'Standard vendors with regular terms',     tenantId: 1 },
  { id: 2, name: 'Preferred',  paymentTerms: '45 days',   creditLimit:   500_000, color: '#8b5cf6', description: 'Preferred vendors with extended credit',   tenantId: 1 },
  { id: 3, name: 'Strategic',  paymentTerms: '60 days',   creditLimit: 1_000_000, color: '#0D9488', description: 'Strategic partners and key suppliers',      tenantId: 1 },
  { id: 4, name: 'Occasional', paymentTerms: 'Immediate', creditLimit:    50_000, color: '#f59e0b', description: 'One-time or occasional vendors',            tenantId: 1 },
  { id: 5, name: 'Other',      paymentTerms: '30 days',   creditLimit:   100_000, color: '#94a3b8', description: 'Miscellaneous vendor segment',              tenantId: 1 },
]

export const DEFAULT_VENDORS: Vendor[] = [
  { id: 1, code: 'V001', name: 'Steel World Pvt Ltd',   group: 'Strategic',  contact: 'Rajesh Kumar', email: 'rajesh@steelworld.com', phone: '+91-9876543210', address: '45, Industrial Area, Chennai', gstNo: '33AABCS1234A1Z5', paymentTerms: '30 days',   status: 'Active',   tenantId: 1 },
  { id: 2, code: 'V002', name: 'Tech Supplies India',   group: 'Preferred',  contact: 'Anita Sharma', email: 'anita@techsupplies.in', phone: '+91-9988776655', address: '12, IT Park, Bengaluru',      gstNo: '29AABCT5678B2Z3', paymentTerms: '15 days',   status: 'Active',   tenantId: 1 },
  { id: 3, code: 'V003', name: 'Global Packaging Co',   group: 'Standard',   contact: 'Mohan Das',    email: 'mohan@globalpkg.com',   phone: '+91-9765432109', address: '78, MG Road, Chennai',        gstNo: '33AABCG9012C3Z1', paymentTerms: 'Immediate', status: 'Active',   tenantId: 1 },
  { id: 4, code: 'V004', name: 'Office Essentials Ltd', group: 'Occasional', contact: 'Suman Patel',  email: 'suman@officeess.com',   phone: '+91-9654321098', address: '34, Commercial St, Mumbai',   gstNo: '',               paymentTerms: '7 days',    status: 'Inactive', tenantId: 1 },
]

export const DEFAULT_CUSTOMER_GROUPS: CustomerGroupDef[] = [
  { id: 1, name: 'Retail',      paymentTerms: 'Immediate', creditLimit:    50_000, color: '#3b82f6', description: 'Walk-in and retail buyers',       tenantId: 1 },
  { id: 2, name: 'Wholesale',   paymentTerms: '30 days',   creditLimit:   200_000, color: '#8b5cf6', description: 'Bulk purchase customers',          tenantId: 1 },
  { id: 3, name: 'Corporate',   paymentTerms: '45 days',   creditLimit:   500_000, color: '#0D9488', description: 'Corporate accounts with contracts', tenantId: 1 },
  { id: 4, name: 'Government',  paymentTerms: '60 days',   creditLimit: 1_000_000, color: '#f59e0b', description: 'Government and PSU buyers',         tenantId: 1 },
  { id: 5, name: 'Distributor', paymentTerms: '30 days',   creditLimit:   300_000, color: '#ec4899', description: 'Distribution channel partners',     tenantId: 1 },
  { id: 6, name: 'Other',       paymentTerms: '30 days',   creditLimit:   100_000, color: '#94a3b8', description: 'Miscellaneous customer segment',    tenantId: 1 },
]

export const DEFAULT_CUSTOMERS: Customer[] = [
  { id: 1, code: 'C001', name: 'Sunrise Retail Chain', group: 'Retail',      contact: 'Pradeep Nair', email: 'pradeep@sunriseretail.com', phone: '+91-9876500001', address: '100, Anna Salai, Chennai',     gstNo: '33AABCS0001N1Z2', creditLimit: 500000, paymentTerms: '30 days', status: 'Active', tenantId: 1 },
  { id: 2, code: 'C002', name: 'Metro Constructions',  group: 'Corporate',   contact: 'Deepa Menon',  email: 'deepa@metroconstruct.com',  phone: '+91-9876500002', address: '22, Hosur Road, Bengaluru',    gstNo: '29AABCM0002D2Z4', creditLimit: 250000, paymentTerms: '45 days', status: 'Active', tenantId: 1 },
  { id: 3, code: 'C003', name: 'QuickMart Stores',     group: 'Wholesale',   contact: 'Arjun Reddy',  email: 'arjun@quickmart.com',       phone: '+91-9876500003', address: '55, Jubilee Hills, Hyderabad', gstNo: '36AABCQ0003A3Z6', creditLimit: 100000, paymentTerms: '15 days', status: 'Active', tenantId: 1 },
  { id: 4, code: 'C004', name: 'Horizon Exports Ltd',  group: 'Distributor', contact: 'Kavitha Iyer', email: 'kavitha@horizonexp.com',    phone: '+91-9876500004', address: '9, Boat Club Rd, Chennai',     gstNo: '33AABCH0004K4Z8', creditLimit: 750000, paymentTerms: '60 days', status: 'Active', tenantId: 1 },
]

export const DEFAULT_PRODUCT_CATEGORIES: ProductCategory[] = [
  { id: 1, name: 'Office Supplies',  color: '#3b82f6', tenantId: 1 },
  { id: 2, name: 'IT & Electronics', color: '#8b5cf6', tenantId: 1 },
  { id: 3, name: 'Steel & Metals',   color: '#f59e0b', tenantId: 1 },
  { id: 4, name: 'Packaging',        color: '#10b981', tenantId: 1 },
  { id: 5, name: 'Services',         color: '#6366f1', tenantId: 1 },
  { id: 6, name: 'Industrial',       color: '#ef4444', tenantId: 1 },
]

export const DEFAULT_PRODUCTS: Product[] = [
  { id:  1, code: 'P001', name: 'Office Chair',          type: 'Goods',          categoryId: 1, unit: 'Nos', purchasePrice: 3400,  sellingPrice: 4200,  taxPct: 18, hsn: '9401', stockQty: 25,   reorderLevel: 5,   status: 'Active',   tenantId: 1 },
  { id:  2, code: 'P002', name: 'LED Monitor 24"',       type: 'Goods',          categoryId: 2, unit: 'Nos', purchasePrice: 11800, sellingPrice: 14500, taxPct: 18, hsn: '8528', stockQty: 12,   reorderLevel: 3,   status: 'Active',   tenantId: 1 },
  { id:  3, code: 'P003', name: 'Steel Rods (10mm)',     type: 'Raw Material',   categoryId: 3, unit: 'Kg',  purchasePrice: 800,   sellingPrice: 950,   taxPct: 18, hsn: '7214', stockQty: 500,  reorderLevel: 100, status: 'Active',   tenantId: 1 },
  { id:  4, code: 'P004', name: 'Cardboard Boxes (L)',   type: 'Goods',          categoryId: 4, unit: 'Nos', purchasePrice: 45,    sellingPrice: 65,    taxPct: 12, hsn: '4819', stockQty: 1000, reorderLevel: 200, status: 'Active',   tenantId: 1 },
  { id:  5, code: 'P005', name: 'Assembly Service',      type: 'Service',        categoryId: 5, unit: 'Job', purchasePrice: 0,     sellingPrice: 8000,  taxPct: 18, hsn: '9987', stockQty: 0,    reorderLevel: 0,   status: 'Active',   tenantId: 1 },
  { id:  6, code: 'P006', name: 'USB-C Hub 7-port',      type: 'Goods',          categoryId: 2, unit: 'Nos', purchasePrice: 1800,  sellingPrice: 2400,  taxPct: 18, hsn: '8473', stockQty: 30,   reorderLevel: 10,  status: 'Active',   tenantId: 1 },
  { id:  7, code: 'P007', name: 'Laptop Stand',          type: 'Goods',          categoryId: 2, unit: 'Nos', purchasePrice: 2500,  sellingPrice: 3200,  taxPct: 18, hsn: '8473', stockQty: 18,   reorderLevel: 5,   status: 'Active',   tenantId: 1 },
  { id:  8, code: 'P008', name: 'Finished Steel Frames', type: 'Finished Goods', categoryId: 3, unit: 'Nos', purchasePrice: 1800,  sellingPrice: 2200,  taxPct: 18, hsn: '7308', stockQty: 45,   reorderLevel: 10,  status: 'Active',   tenantId: 1 },
  { id:  9, code: 'P009', name: 'Industrial Pumps',      type: 'Goods',          categoryId: 6, unit: 'Nos', purchasePrice: 38000, sellingPrice: 45000, taxPct: 18, hsn: '8413', stockQty: 8,    reorderLevel: 2,   status: 'Active',   tenantId: 1 },
  { id: 10, code: 'P010', name: 'Laptop Stand Pro',      type: 'Goods',          categoryId: 2, unit: 'Nos', purchasePrice: 3200,  sellingPrice: 4100,  taxPct: 18, hsn: '8473', stockQty: 0,    reorderLevel: 5,   status: 'Inactive', tenantId: 1 },
]

export const DEFAULT_PURCHASE_ORDERS: PurchaseOrder[] = [
  {
    id: 1, poNo: 'PO-26001', date: '2026-04-05', vendorId: 1, status: 'Received',
    branchCode: 'CHN', tenantId: 1, notes: 'Urgent steel delivery',
    items: [
      { id: 1, productName: 'Steel Rods (10mm)', qty: 50, unit: 'Kg',  unitPrice: 800,  taxPct: 18, amount: 40000, taxAmount: 7200, total: 47200 },
      { id: 2, productName: 'Steel Sheets',      qty: 20, unit: 'Nos', unitPrice: 1500, taxPct: 18, amount: 30000, taxAmount: 5400, total: 35400 },
    ],
    subtotal: 70000, totalTax: 12600, grandTotal: 82600,
  },
  {
    id: 2, poNo: 'PO-26002', date: '2026-04-08', vendorId: 2, status: 'Ordered',
    branchCode: 'BLR', tenantId: 1, notes: '',
    items: [
      { id: 1, productName: 'Laptop Stand',     qty: 10, unit: 'Nos', unitPrice: 2500, taxPct: 18, amount: 25000, taxAmount: 4500, total: 29500 },
      { id: 2, productName: 'USB-C Hub 7-port', qty: 15, unit: 'Nos', unitPrice: 1800, taxPct: 18, amount: 27000, taxAmount: 4860, total: 31860 },
    ],
    subtotal: 52000, totalTax: 9360, grandTotal: 61360,
  },
  {
    id: 3, poNo: 'PO-26003', date: '2026-04-12', vendorId: 3, status: 'Draft',
    branchCode: 'CHN', tenantId: 1, notes: 'Monthly packing order',
    items: [
      { id: 1, productName: 'Cardboard Boxes (L)', qty: 200, unit: 'Nos', unitPrice: 45, taxPct: 12, amount: 9000, taxAmount: 1080, total: 10080 },
    ],
    subtotal: 9000, totalTax: 1080, grandTotal: 10080,
  },
]

export const DEFAULT_SALES_ORDERS: SalesOrder[] = [
  {
    id: 1, soNo: 'SO-26001', date: '2026-04-03', customerId: 1, status: 'Invoiced',
    branchCode: 'CHN', tenantId: 1, notes: 'Priority delivery',
    items: [
      { id: 1, productName: 'Finished Steel Frames', qty: 30, unit: 'Nos', unitPrice: 2200, discountPct: 5, taxPct: 18, amount: 66000, discountAmount: 3300, taxAmount: 11286, total: 73986 },
      { id: 2, productName: 'Assembly Service',       qty: 1,  unit: 'Job', unitPrice: 8000, discountPct: 0, taxPct: 18, amount:  8000, discountAmount:    0, taxAmount:  1440, total:  9440 },
    ],
    subtotal: 74000, totalDiscount: 3300, totalTax: 12726, grandTotal: 83426,
  },
  {
    id: 2, soNo: 'SO-26002', date: '2026-04-07', customerId: 2, status: 'Shipped',
    branchCode: 'BLR', tenantId: 1, notes: '',
    items: [
      { id: 1, productName: 'Concrete Mix (50Kg)', qty: 100, unit: 'Bags', unitPrice: 350, discountPct: 2, taxPct: 12, amount: 35000, discountAmount: 700, taxAmount: 4116, total: 38416 },
    ],
    subtotal: 35000, totalDiscount: 700, totalTax: 4116, grandTotal: 38416,
  },
  {
    id: 3, soNo: 'SO-26003', date: '2026-04-11', customerId: 3, status: 'Confirmed',
    branchCode: 'CHN', tenantId: 1, notes: 'Spring promotion',
    items: [
      { id: 1, productName: 'Product Bundle A', qty: 50, unit: 'Nos', unitPrice: 499, discountPct: 10, taxPct: 18, amount: 24950, discountAmount: 2495, taxAmount: 4041, total: 26496 },
      { id: 2, productName: 'Product Bundle B', qty: 25, unit: 'Nos', unitPrice: 799, discountPct: 10, taxPct: 18, amount: 19975, discountAmount: 1998, taxAmount: 3236, total: 21213 },
    ],
    subtotal: 44925, totalDiscount: 4493, totalTax: 7277, grandTotal: 47709,
  },
  {
    id: 4, soNo: 'SO-26004', date: '2026-04-14', customerId: 4, status: 'Draft',
    branchCode: 'CHN', tenantId: 1, notes: 'Export shipment pending customs',
    items: [
      { id: 1, productName: 'Export Grade Steel Rods', qty: 200, unit: 'Kg', unitPrice: 950, discountPct: 3, taxPct: 0, amount: 190000, discountAmount: 5700, taxAmount: 0, total: 184300 },
    ],
    subtotal: 190000, totalDiscount: 5700, totalTax: 0, grandTotal: 184300,
  },
]
