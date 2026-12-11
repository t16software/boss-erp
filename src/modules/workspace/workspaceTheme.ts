/**
 * Shared look of each module in Workspace mode — the tile colour and caption, reused by the
 * focused sidebar so a module keeps the same colour from its tile to its pages.
 */
export const MODULE_ACCENTS: Record<string, string> = {
  // Default order, six a row — every tile differs from its neighbours across and down
  // Row 1: fuchsia · sky · indigo · teal · orange · purple
  dashboard: '#c026d3', customers: '#0ea5e9', sales: '#4f46e5', pos: '#0d9488', vendors: '#f97316', purchases: '#9333ea',
  // Row 2: gold · emerald · pink · violet · cyan · rose
  products: '#ca8a04', inventory: '#059669', warehouse: '#db2777', coa: '#7c3aed', documents: '#0891b2', gst: '#e11d48',
  // Row 3: blue · amber
  reports: '#2563eb', __bc__: '#d97706',
  // Extensions
  crm: '#0284c7', vehicle: '#65a30d', travel: '#0d9488', ecommerce: '#ea580c', chatbot: '#7c3aed',
  hrm: '#6366f1', payroll: '#16a34a', mrp: '#b45309', whatsapp: '#06b6d4', 'accounting-vouchers': '#475569',
  templates: '#be185d', extensions: '#0e7490', settings: '#64748b',
}

/** Short line under each tile title / sidebar header */
export const SCENE_CAPTIONS: Record<string, string> = {
  dashboard: 'Today at a glance', customers: 'Accounts, groups & credit', sales: 'Quotes, invoices & receipts', pos: 'Counter sales & cash',
  vendors: 'Suppliers & terms', purchases: 'Orders, GRNs & bills', products: 'Catalogue & pricing',
  inventory: 'Stock levels & movements', warehouse: 'Locations, racks & bins', coa: 'Ledgers & journals',
  documents: 'Files & folders', gst: 'Returns & tax reports', reports: 'Business insights',
  __bc__: 'Company, people & settings', templates: 'Print & email layouts',
  crm: 'Leads, deals & pipeline', vehicle: 'Live map, trips & drivers', travel: 'Cabs, tours & bus seats', ecommerce: 'Online orders, stock & listings', chatbot: 'Website bot & AI assistant',
  whatsapp: 'Chats, templates & campaigns', 'accounting-vouchers': 'Payments, receipts & journals',
  hrm: 'Employees & attendance', payroll: 'Salaries & payslips', mrp: 'BOMs, work orders & planning', projects: 'Tasks & timesheets',
  assets: 'Asset register', helpdesk: 'Tickets & SLAs', notifications: 'Alerts & reminders',
}
