// ─── Finance Seed Data (COA, Ledgers, Branches, Documents, Notifications) ────
import type { CoaAccount, LedgerEntry, Branch, Document, DocFolder, Notification } from '../../types'

export const DEFAULT_COA: CoaAccount[] = [
  // ── ASSETS ─────────────────────────────────────────────────────
  { id:  1, code:'1000', name:'Cash in Hand',           type:'Asset',     group:'Cash & Bank',     normalBalance:'Debit',  openingBalance:50000,   active:true,  tenantId:1 },
  { id:  2, code:'1010', name:'Petty Cash',              type:'Asset',     group:'Cash & Bank',     normalBalance:'Debit',  openingBalance:5000,    active:true,  tenantId:1 },
  { id:  3, code:'1020', name:'HDFC Bank Current A/C',   type:'Asset',     group:'Cash & Bank',     normalBalance:'Debit',  openingBalance:320000,  active:true,  tenantId:1 },
  { id:  4, code:'1030', name:'ICICI Savings A/C',       type:'Asset',     group:'Cash & Bank',     normalBalance:'Debit',  openingBalance:85000,   active:true,  tenantId:1 },
  { id:  5, code:'1100', name:'Accounts Receivable',     type:'Asset',     group:'Receivables',     normalBalance:'Debit',  openingBalance:125000,  active:true,  tenantId:1 },
  { id:  6, code:'1110', name:'GST Input Credit (CGST)', type:'Asset',     group:'Receivables',     normalBalance:'Debit',  openingBalance:18000,   active:true,  tenantId:1 },
  { id:  7, code:'1120', name:'GST Input Credit (SGST)', type:'Asset',     group:'Receivables',     normalBalance:'Debit',  openingBalance:18000,   active:true,  tenantId:1 },
  { id:  8, code:'1130', name:'GST Input Credit (IGST)', type:'Asset',     group:'Receivables',     normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id:  9, code:'1200', name:'Inventory / Stock',       type:'Asset',     group:'Inventory',       normalBalance:'Debit',  openingBalance:450000,  active:true,  tenantId:1 },
  { id: 10, code:'1300', name:'Prepaid Expenses',        type:'Asset',     group:'Other Current',   normalBalance:'Debit',  openingBalance:12000,   active:true,  tenantId:1 },
  { id: 11, code:'1310', name:'Advance to Suppliers',    type:'Asset',     group:'Other Current',   normalBalance:'Debit',  openingBalance:25000,   active:true,  tenantId:1 },
  { id: 12, code:'1500', name:'Land & Building',         type:'Asset',     group:'Fixed Assets',    normalBalance:'Debit',  openingBalance:1500000, active:true,  tenantId:1 },
  { id: 13, code:'1510', name:'Plant & Machinery',       type:'Asset',     group:'Fixed Assets',    normalBalance:'Debit',  openingBalance:800000,  active:true,  tenantId:1 },
  { id: 14, code:'1520', name:'Furniture & Fittings',    type:'Asset',     group:'Fixed Assets',    normalBalance:'Debit',  openingBalance:120000,  active:true,  tenantId:1 },
  { id: 15, code:'1530', name:'Computer Equipment',      type:'Asset',     group:'Fixed Assets',    normalBalance:'Debit',  openingBalance:95000,   active:true,  tenantId:1 },
  { id: 16, code:'1540', name:'Accumulated Depreciation',type:'Asset',     group:'Fixed Assets',    normalBalance:'Credit', openingBalance:280000,  active:true,  tenantId:1 },
  // ── LIABILITIES ──────────────────────────────────────────────────────────
  { id: 17, code:'2000', name:'Accounts Payable',        type:'Liability', group:'Payables',        normalBalance:'Credit', openingBalance:95000,   active:true,  tenantId:1 },
  { id: 18, code:'2010', name:'Accrued Expenses',        type:'Liability', group:'Payables',        normalBalance:'Credit', openingBalance:28000,   active:true,  tenantId:1 },
  { id: 19, code:'2100', name:'GST Payable (CGST)',      type:'Liability', group:'Tax Liabilities', normalBalance:'Credit', openingBalance:12000,   active:true,  tenantId:1 },
  { id: 20, code:'2110', name:'GST Payable (SGST)',      type:'Liability', group:'Tax Liabilities', normalBalance:'Credit', openingBalance:12000,   active:true,  tenantId:1 },
  { id: 21, code:'2120', name:'GST Payable (IGST)',      type:'Liability', group:'Tax Liabilities', normalBalance:'Credit', openingBalance:0,       active:true,  tenantId:1 },
  { id: 22, code:'2200', name:'TDS Payable',             type:'Liability', group:'Tax Liabilities', normalBalance:'Credit', openingBalance:8500,    active:true,  tenantId:1 },
  { id: 23, code:'2300', name:'Bank Overdraft',          type:'Liability', group:'Bank',            normalBalance:'Credit', openingBalance:0,       active:false, tenantId:1 },
  { id: 24, code:'2400', name:'Long-term Loan',          type:'Liability', group:'Loans',           normalBalance:'Credit', openingBalance:500000,  active:true,  tenantId:1 },
  // ── EQUITY ───────────────────────────────────────────────────────────────
  { id: 25, code:'3000', name:"Owner's Capital",         type:'Equity',    group:'Capital',         normalBalance:'Credit', openingBalance:2000000, active:true,  tenantId:1 },
  { id: 26, code:'3100', name:'Retained Earnings',       type:'Equity',    group:'Capital',         normalBalance:'Credit', openingBalance:380000,  active:true,  tenantId:1 },
  { id: 27, code:'3200', name:'Current Year Profit',     type:'Equity',    group:'Capital',         normalBalance:'Credit', openingBalance:0,       active:true,  tenantId:1 },
  // ── INCOME ───────────────────────────────────────────────────────────────
  { id: 28, code:'4000', name:'Sales Revenue',           type:'Income',    group:'Direct Income',   normalBalance:'Credit', openingBalance:0,       active:true,  tenantId:1 },
  { id: 29, code:'4010', name:'Service Income',          type:'Income',    group:'Direct Income',   normalBalance:'Credit', openingBalance:0,       active:true,  tenantId:1 },
  { id: 30, code:'4100', name:'Interest Income',         type:'Income',    group:'Other Income',    normalBalance:'Credit', openingBalance:0,       active:true,  tenantId:1 },
  { id: 31, code:'4110', name:'Discount Received',       type:'Income',    group:'Other Income',    normalBalance:'Credit', openingBalance:0,       active:true,  tenantId:1 },
  // ── EXPENSES ─────────────────────────────────────────────────────────────
  { id: 32, code:'5000', name:'Cost of Goods Sold',      type:'Expense',   group:'Direct Expense',  normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id: 33, code:'5100', name:'Salaries & Wages',        type:'Expense',   group:'Operating',       normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id: 34, code:'5110', name:'Employee Benefits',       type:'Expense',   group:'Operating',       normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id: 35, code:'5200', name:'Rent Expense',            type:'Expense',   group:'Operating',       normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id: 36, code:'5210', name:'Utilities',               type:'Expense',   group:'Operating',       normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id: 37, code:'5300', name:'Advertising & Marketing', type:'Expense',   group:'Operating',       normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id: 38, code:'5400', name:'Depreciation Expense',    type:'Expense',   group:'Non-Cash',        normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id: 39, code:'5500', name:'Bank Charges & Interest', type:'Expense',   group:'Finance',         normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
  { id: 40, code:'5600', name:'Miscellaneous Expense',   type:'Expense',   group:'Operating',       normalBalance:'Debit',  openingBalance:0,       active:true,  tenantId:1 },
]

export const DEFAULT_LEDGERS: LedgerEntry[] = [
  { id: 1, voucherNo: 'JV-24001', date: '2026-04-01', coaCode: '1000', debit: 25000, credit: 0,     branchCode: 'CHN', tenantId: 1, narration: 'Opening balance' },
  { id: 2, voucherNo: 'JV-24002', date: '2026-04-02', coaCode: '4000', debit: 0,     credit: 25000, branchCode: 'CHN', tenantId: 1, narration: 'Sales receipt' },
]

export const DEFAULT_BRANCHES: Branch[] = [
  { id: 1, code: 'CHN', name: 'Chennai',    currency: 'INR', status: 'Active', tenantId: 1 },
  { id: 2, code: 'BLR', name: 'Bengaluru',  currency: 'INR', status: 'Active', tenantId: 1 },
]

export const DEFAULT_FOLDERS: DocFolder[] = [
  { id: 1, name: 'Sales',     parentId: null, tenantId: 1, createdAt: '2026-04-01', color: '#3b82f6' },
  { id: 2, name: 'Purchases', parentId: null, tenantId: 1, createdAt: '2026-04-01', color: '#f59e0b' },
  { id: 3, name: 'Finance',   parentId: null, tenantId: 1, createdAt: '2026-04-01', color: '#10b981' },
  { id: 4, name: 'Invoices',  parentId: 1,    tenantId: 1, createdAt: '2026-04-02', color: '#6366f1' },
  { id: 5, name: 'Proposals', parentId: 1,    tenantId: 1, createdAt: '2026-04-02' },
]

export const DEFAULT_DOCUMENTS: Document[] = [
  { id: 1, name: 'Invoice_Apr2026.pdf',      type: 'PDF',         size: '145 KB', uploadedBy: 'Arun Kumar', uploadedAt: '2026-04-10', tenantId: 1, folderId: 4, linkedModule: 'sales-invoice',  linkedNo: 'SINV-0001', description: 'April 2026 sales invoice' },
  { id: 2, name: 'Balance_Sheet.xlsx',       type: 'Spreadsheet', size: '230 KB', uploadedBy: 'Priya S',    uploadedAt: '2026-04-11', tenantId: 1, folderId: 3, linkedModule: 'general',         description: 'Monthly balance sheet' },
  { id: 3, name: 'Receipt_scan.jpg',         type: 'Image',       size: '89 KB',  uploadedBy: 'Meena R',    uploadedAt: '2026-04-12', tenantId: 1, folderId: 2, linkedModule: 'purchase-grn',   linkedNo: 'GRN-0001',  description: 'GRN receipt scan' },
  { id: 4, name: 'PurchaseOrder_PO042.pdf',  type: 'PDF',         size: '78 KB',  uploadedBy: 'Arun Kumar', uploadedAt: '2026-04-13', tenantId: 1, folderId: 2, linkedModule: 'purchase-order', linkedNo: 'PO-0001',   description: 'Vendor purchase order copy' },
  { id: 5, name: 'Proposal_Q1.docx',         type: 'Other',       size: '55 KB',  uploadedBy: 'Priya S',    uploadedAt: '2026-04-14', tenantId: 1, folderId: 5, linkedModule: 'proposal',        linkedNo: 'PROP-0001', description: 'Q1 customer proposal' },
]

export const DEFAULT_NOTIFICATIONS: Notification[] = [
  { id: 1, channel: 'Email',    subject: 'Ledger posted JV-24001',   status: 'Sent',    recipient: 'arun@acme.com',  sentAt: '2026-04-01 10:00', tenantId: 1 },
  { id: 2, channel: 'SMS',      subject: 'OTP for login',            status: 'Sent',    recipient: '+91-9999000001', sentAt: '2026-04-14 09:10', tenantId: 1 },
  { id: 3, channel: 'WhatsApp', subject: 'Invoice payment reminder', status: 'Pending', recipient: '+91-9999000002', sentAt: '2026-04-14 09:30', tenantId: 1 },
]
