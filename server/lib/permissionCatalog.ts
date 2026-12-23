/**
 * The page × event catalog behind Roles & Permissions — what a role can be allowed, page by page.
 *
 * Each module has pages; each page has the events that make sense for it (an invoice can be paid,
 * a work order released, a POS shift closed …). The server decides the event of a request from:
 *   1. an action path on the page (…/void, …/release, …/close …)  → `actions`
 *   2. a status change in a normal save (status Paid / Cancelled …) → `status`
 *   3. the method: GET view · POST create · PUT/PATCH edit · DELETE (or …/restore) delete
 * Events marked `screen` (print, export …) happen in the browser; the screens hide those buttons.
 */

export type EventDef = { key: string; label: string; hint: string; screen?: boolean }
export const EVENT_DEFS: Record<string, EventDef> = {
  view:     { key: 'view',     label: 'View',            hint: 'See the list and open records' },
  create:   { key: 'create',   label: 'Create',          hint: 'Add new records' },
  edit:     { key: 'edit',     label: 'Edit',            hint: 'Change existing records' },
  delete:   { key: 'delete',   label: 'Delete',          hint: 'Delete and restore records' },
  approve:  { key: 'approve',  label: 'Approve / status', hint: 'Change status — approve, post, send, accept, receive…' },
  payment:  { key: 'payment',  label: 'Record payment',  hint: 'Mark as paid / record the payment' },
  cancel:   { key: 'cancel',   label: 'Cancel',          hint: 'Cancel the document' },
  convert:  { key: 'convert',  label: 'Convert',         hint: 'Convert into the next document (e.g. invoice)' },
  void:     { key: 'void',     label: 'Void / refund',   hint: 'Void or refund a bill' },
  print:    { key: 'print',    label: 'Print / PDF',     hint: 'Print or save as PDF', screen: true },
  email:    { key: 'email',    label: 'Email / send',    hint: 'Email or send the document' },
  export:   { key: 'export',   label: 'Export',          hint: 'Download / export data', screen: true },
  import:   { key: 'import',   label: 'Import',          hint: 'Import from a file' },
  open:     { key: 'open',     label: 'Open shift',      hint: 'Open the cash register' },
  close:    { key: 'close',    label: 'Close shift',     hint: 'Close the cash register' },
  release:  { key: 'release',  label: 'Release',         hint: 'Release the order to the floor' },
  issue:    { key: 'issue',    label: 'Issue material',  hint: 'Issue materials to production' },
  complete: { key: 'complete', label: 'Complete',        hint: 'Mark as completed / done' },
  start:    { key: 'start',    label: 'Start',           hint: 'Start the trip / job' },
  assign:   { key: 'assign',   label: 'Assign',          hint: 'Assign people or vehicles' },
  transfer: { key: 'transfer', label: 'Transfer',        hint: 'Move to another location / custodian' },
  dispose:  { key: 'dispose',  label: 'Dispose',         hint: 'Sell or write off' },
  finalise: { key: 'finalise', label: 'Finalise',        hint: 'Finalise / lock the run' },
  send:     { key: 'send',     label: 'Send',            hint: 'Send messages / campaigns' },
  sync:     { key: 'sync',     label: 'Sync / publish',  hint: 'Sync or publish to the store' },
}

export type PageDef = {
  key: string; label: string; api: string[]; events: string[]
  /** [path suffix pattern, event] — checked first */
  actions?: [RegExp, string][]
  /** A save that changes `status` (table row by the id in the path): status → event, else `other` */
  status?: { table: string; map?: Record<string, string>; other: string }
  /** Document types of /api/mail/send that belong to this page (emailing them = email) */
  docTypes?: string[]
}
/** older: areas that gave a role this module before it had its own (roles saved with only those keep it) */
export type ModuleDef = { key: string; label: string; group: string; legacy: string[]; older?: string[]; pages: PageDef[] }

const CRUD = ['view', 'create', 'edit', 'delete']
const DOC = (extra: string[]) => [...CRUD, ...extra]

export const CATALOG: ModuleDef[] = [
  // ── General ──────────────────────────────────────────────────────────────────
  { key: 'dashboard', label: 'Dashboard', group: 'General', legacy: [], pages: [
    { key: 'dashboard.home', label: 'Dashboard', api: [], events: ['view'] },
  ] },
  // Topbar ⚡ Quick Access — each item can be given or kept from a role
  { key: 'quick', label: 'Quick access', group: 'General', legacy: [], pages: [
    { key: 'quick.invoice', label: 'Quick sales invoice', api: [], events: ['view'] },
    { key: 'quick.quotation', label: 'Quick quotation', api: [], events: ['view'] },
    { key: 'quick.letter', label: 'Create letter', api: [], events: ['view'] },
    { key: 'quick.grn', label: 'Receive goods (GRN)', api: [], events: ['view'] },
    { key: 'quick.expense', label: 'Record expense', api: ['/api/expenses'], events: ['view', 'create', 'cancel'], actions: [[/\/cancel$/, 'cancel']] },
  ] },
  // ── Sales ────────────────────────────────────────────────────────────────────
  { key: 'customers', label: 'Customers', group: 'Sales', legacy: ['customer'], pages: [
    { key: 'customers.list', label: 'Customers', api: ['/api/customers'], events: DOC(['import', 'export']) },
    { key: 'customers.groups', label: 'Customer groups', api: ['/api/customers/groups'], events: CRUD },
  ] },
  { key: 'sales', label: 'Sales', group: 'Sales', legacy: ['sales', 'sf'], pages: [
    { key: 'sales.proposal', label: 'Proposals / quotations', api: ['/api/sales-flow/proposals'], events: DOC(['approve', 'print', 'email']),
      actions: [[/\/status$/, 'approve']], status: { table: 'proposals', other: 'approve' }, docTypes: ['proposal'] },
    { key: 'sales.proforma', label: 'Proforma invoices', api: ['/api/sales-flow/proforma'], events: DOC(['approve', 'convert', 'print', 'email']),
      status: { table: 'proforma_invoices', map: { Converted: 'convert' }, other: 'approve' }, docTypes: ['proforma'] },
    { key: 'sales.packing', label: 'Packing lists', api: ['/api/sales-flow/packing-lists'], events: DOC(['approve', 'print', 'email']),
      status: { table: 'packing_lists', other: 'approve' }, docTypes: ['packing-list'] },
    { key: 'sales.delivery', label: 'Delivery challans', api: ['/api/sales-flow/delivery-vouchers'], events: DOC(['approve', 'print', 'email']),
      status: { table: 'delivery_vouchers', other: 'approve' }, docTypes: ['delivery'] },
    { key: 'sales.invoice', label: 'Sales invoices', api: ['/api/sales-flow/invoices'], events: DOC(['approve', 'payment', 'cancel', 'print', 'email']),
      status: { table: 'sales_invoices', map: { Paid: 'payment', Cancelled: 'cancel' }, other: 'approve' }, docTypes: ['invoice'] },
    { key: 'sales.orders', label: 'Sales orders (classic)', api: ['/api/sales'], events: DOC(['approve']) },
    { key: 'sales.creditNote', label: 'Credit notes', api: ['/api/sales-flow/credit-notes'], events: DOC(['approve', 'cancel', 'print', 'email']),
      status: { table: 'credit_notes', map: { Cancelled: 'cancel' }, other: 'approve' }, docTypes: ['credit-note'] },
  ] },
  { key: 'pos', label: 'POS', group: 'Sales', legacy: ['pos'], pages: [
    { key: 'pos.register', label: 'POS billing', api: ['/api/pos/orders'], events: ['view', 'create', 'void', 'print'],
      actions: [[/\/(void|refund)$/, 'void']] },
    { key: 'pos.shift', label: 'Cash register shifts', api: ['/api/pos/sessions'], events: ['view', 'open', 'close'],
      actions: [[/\/close$/, 'close'], [/^\/api\/pos\/sessions$/, 'open']] },
    { key: 'pos.config', label: 'POS setup', api: ['/api/pos/config'], events: ['view', 'edit'] },
  ] },
  { key: 'crm', label: 'CRM', group: 'Sales', legacy: ['crm'], pages: [
    { key: 'crm.leads', label: 'Leads', api: ['/api/crm/leads'], events: DOC(['convert', 'assign']), actions: [[/\/convert$/, 'convert']] },
    { key: 'crm.deals', label: 'Deals / pipeline', api: ['/api/crm/deals'], events: DOC(['approve', 'convert']),
      actions: [[/\/stage$/, 'approve'], [/\/customer$/, 'convert']] },
    { key: 'crm.activities', label: 'Activities', api: ['/api/crm/activities'], events: DOC(['complete']), actions: [[/\/done$/, 'complete']] },
    { key: 'crm.other', label: 'Contacts & capture', api: ['/api/crm'], events: CRUD },
  ] },
  { key: 'ecommerce', label: 'E-Commerce', group: 'Sales', legacy: ['ecommerce'], pages: [
    { key: 'ecommerce.store', label: 'Channels & orders', api: ['/api/ecommerce'], events: DOC(['sync']),
      actions: [[/\/(sync|publish|import-listings|webhooks|test)$/, 'sync']] },
  ] },
  // ── Purchases ────────────────────────────────────────────────────────────────
  { key: 'vendors', label: 'Vendors', group: 'Purchases', legacy: ['vendor'], pages: [
    { key: 'vendors.list', label: 'Vendors', api: ['/api/vendors'], events: DOC(['import', 'export']) },
    { key: 'vendors.groups', label: 'Vendor groups', api: ['/api/vendors/groups'], events: CRUD },
  ] },
  { key: 'purchases', label: 'Purchases', group: 'Purchases', legacy: ['purchase', 'pf'], pages: [
    { key: 'purchases.request', label: 'Purchase requests', api: ['/api/purchase-flow/requests'], events: DOC(['approve', 'print', 'email']),
      status: { table: 'purchase_requests', other: 'approve' }, docTypes: ['purchase-request'] },
    { key: 'purchases.rfq', label: 'Requests for quotation', api: ['/api/purchase-flow/quotations'], events: DOC(['approve', 'print', 'email']),
      status: { table: 'purchase_quotations', other: 'approve' }, docTypes: ['purchase-quotation'] },
    { key: 'purchases.order', label: 'Purchase orders', api: ['/api/purchase-flow/orders', '/api/purchases'], events: DOC(['approve', 'cancel', 'print', 'email']),
      status: { table: 'purchase_flow_orders', map: { Cancelled: 'cancel' }, other: 'approve' }, docTypes: ['purchase-order'] },
    { key: 'purchases.grn', label: 'Goods received (GRN)', api: ['/api/purchase-flow/grns'], events: DOC(['approve', 'print']),
      status: { table: 'grns', other: 'approve' }, docTypes: ['grn'] },
    { key: 'purchases.invoice', label: 'Purchase invoices', api: ['/api/purchase-flow/invoices'], events: DOC(['approve', 'payment', 'cancel', 'print']),
      status: { table: 'purchase_invoices', map: { Paid: 'payment', Cancelled: 'cancel' }, other: 'approve' }, docTypes: ['purchase-invoice'] },
    { key: 'purchases.debitNote', label: 'Debit notes', api: ['/api/purchase-flow/debit-notes'], events: DOC(['approve', 'cancel', 'print', 'email']),
      status: { table: 'debit_notes', map: { Cancelled: 'cancel' }, other: 'approve' }, docTypes: ['debit-note'] },
  ] },
  // ── Inventory & production ───────────────────────────────────────────────────
  { key: 'products', label: 'Products', group: 'Inventory & production', legacy: ['product'], pages: [
    { key: 'products.list', label: 'Products', api: ['/api/products'], events: DOC(['import', 'export', 'print']) },
    { key: 'products.categories', label: 'Product categories', api: ['/api/products/categories'], events: CRUD },
  ] },
  { key: 'inventory', label: 'Inventory', group: 'Inventory & production', legacy: ['inventory'], pages: [
    { key: 'inventory.stock', label: 'Stock & movements', api: ['/api/inventory/movements', '/api/inventory'], events: ['view', 'create', 'export'] },
    { key: 'inventory.adjustment', label: 'Stock adjustments', api: ['/api/inventory/adjustments'], events: DOC(['approve']),
      status: { table: 'stock_adjustments', other: 'approve' } },
    { key: 'inventory.valuation', label: 'Stock valuation', api: [], events: ['view', 'export'] },
  ] },
  { key: 'mrp', label: 'Manufacturing', group: 'Inventory & production', legacy: ['mrp'], pages: [
    { key: 'mrp.bom', label: 'Bills of materials', api: ['/api/mfg/boms'], events: DOC(['approve']), actions: [[/\/new-version$/, 'approve']] },
    { key: 'mrp.workOrder', label: 'Work orders', api: ['/api/mfg/work-orders', '/api/mfg/summary'], events: DOC(['release', 'issue', 'complete', 'cancel', 'print']),
      actions: [[/\/release$/, 'release'], [/\/issue$/, 'issue'], [/\/complete$/, 'complete'], [/\/cancel$/, 'cancel']] },
    { key: 'mrp.jobCard', label: 'Job cards / operations', api: ['/api/mfg/operations'], events: ['view', 'edit'] },
    { key: 'mrp.planning', label: 'Planning (MRP)', api: ['/api/mfg/planning'], events: ['view', 'create'] },
    { key: 'mrp.workCentre', label: 'Work centres', api: ['/api/mfg/work-centres'], events: CRUD },
  ] },
  // ── Finance ──────────────────────────────────────────────────────────────────
  { key: 'coa', label: 'Chart of Accounts', group: 'Finance', legacy: ['coa'], pages: [
    { key: 'coa.accounts', label: 'Chart of accounts', api: ['/api/coa'], events: DOC(['import', 'export']) },
  ] },
  { key: 'ledgers', label: 'Ledgers & Vouchers', group: 'Finance', legacy: ['ledger'], pages: [
    { key: 'ledgers.journal', label: 'Journal entries', api: ['/api/ledger'], events: ['view', 'create', 'export', 'print'] },
    { key: 'ledgers.gl', label: 'General ledger', api: [], events: ['view', 'export', 'print'] },
    { key: 'ledgers.soa', label: 'Statement of accounts', api: [], events: ['view', 'export', 'print'] },
    { key: 'ledgers.tb', label: 'Trial balance', api: ['/api/books/trial-balance'], events: ['view', 'export', 'print'] },
    { key: 'ledgers.daybook', label: 'Day book', api: ['/api/books/day-book'], events: ['view', 'export', 'print'] },
    { key: 'ledgers.cashflow', label: 'Cash flow', api: ['/api/books/cash-flow'], events: ['view', 'export', 'print'] },
    // Setting bank dates / importing a statement is an edit (PUT / POST)
    { key: 'ledgers.bankreco', label: 'Bank reconciliation', api: ['/api/books/bank-reco'], events: ['view', 'edit', 'import', 'export', 'print'],
      actions: [[/\/import$/, 'import']] },
    { key: 'ledgers.vouchers', label: 'Vouchers', api: ['/api/vouchers'], events: DOC(['cancel', 'print']), actions: [[/\/cancel$/, 'cancel']] },
  ] },
  { key: 'gst', label: 'GST', group: 'Finance', legacy: ['gst'], pages: [
    { key: 'gst.returns', label: 'GST returns (GSTR-1, 3B, purchases & 2B, ITC, HSN)', api: ['/api/gst'], events: ['view', 'export', 'import', 'edit'],
      actions: [[/\/json$/, 'export'], [/\/2b$/, 'import'], [/\/filings(\/\d+)?$/, 'edit']] },
    { key: 'gst.ewb', label: 'E-way bills', api: ['/api/gst/ewb'], events: ['view', 'create', 'print'] },
    { key: 'gst.setup', label: 'GST settings & rate slabs', api: ['/api/config/gst-rates', '/api/gst/settings'], events: ['view', 'edit'] },
  ] },
  // One page per report tab — each report is its own API, so the server enforces them too
  { key: 'reports', label: 'Reports', group: 'Finance', legacy: ['reports'], pages: [
    { key: 'reports.sales', label: 'Sales report', api: ['/api/reports/sales'], events: ['view', 'export', 'print'] },
    { key: 'reports.purchases', label: 'Purchase report', api: ['/api/reports/purchases'], events: ['view', 'export', 'print'] },
    { key: 'reports.inventory', label: 'Inventory report', api: ['/api/reports/inventory'], events: ['view', 'export', 'print'] },
    { key: 'reports.finance', label: 'Finance report', api: ['/api/reports/finance'], events: ['view', 'export', 'print'] },
    { key: 'reports.customers', label: 'Customer report', api: ['/api/reports/customers'], events: ['view', 'export', 'print'] },
    { key: 'reports.vendors', label: 'Vendor report', api: ['/api/reports/vendors'], events: ['view', 'export', 'print'] },
    { key: 'reports.gst', label: 'GST report', api: ['/api/reports/gst'], events: ['view', 'export', 'print'] },
    // Products / customers sheet with column filters — reads the Products / Customers lists (their own permissions apply)
    { key: 'reports.explorer', label: 'Data explorer (products, customers)', api: [], events: ['view', 'export'] },
  ] },
  { key: 'documents', label: 'Documents', group: 'Finance', legacy: ['documents'], pages: [
    { key: 'documents.files', label: 'Document storage', api: ['/api/documents'], events: ['view', 'create', 'delete'] },
  ] },
  // ── People ───────────────────────────────────────────────────────────────────
  { key: 'hrm', label: 'HRMS', group: 'People', legacy: ['hrm'], pages: [
    { key: 'hrm.employees', label: 'Employees', api: ['/api/hrm/employees', '/api/hrm/documents', '/api/hrm/salaries', '/api/hrm/linkable-users'], events: CRUD },
    { key: 'hrm.attendance', label: 'Attendance', api: ['/api/hrm/attendance'], events: ['view', 'create', 'edit'] },
    { key: 'hrm.leave', label: 'Leave', api: ['/api/hrm/leaves'], events: ['view', 'create', 'approve'], actions: [[/\/decision$/, 'approve']] },
    { key: 'hrm.setup', label: 'HR setup (holidays, leave types)', api: ['/api/hrm/holidays', '/api/hrm/leave-types', '/api/hrm/settings'], events: ['view', 'edit'] },
  ] },
  { key: 'payroll', label: 'Payroll', group: 'People', legacy: ['payroll'], pages: [
    { key: 'payroll.runs', label: 'Payroll runs', api: ['/api/payroll/runs', '/api/payroll/preview', '/api/payroll/payslip-preview'], events: ['view', 'create', 'edit', 'finalise', 'payment', 'email'],
      actions: [[/\/(finalise|reopen)$/, 'finalise'], [/\/pay$/, 'payment'], [/\/(email|whatsapp)$/, 'email'], [/\/recalculate$/, 'edit']] },
    { key: 'payroll.payslips', label: 'Payslips', api: ['/api/payroll/payslips'], events: ['view', 'print'] },
    { key: 'payroll.setup', label: 'Payroll setup', api: ['/api/payroll/settings', '/api/payroll/pay-accounts'], events: ['view', 'edit'] },
  ] },
  // ── Operations ───────────────────────────────────────────────────────────────
  { key: 'assets', label: 'Assets', group: 'Operations', legacy: ['assets'], pages: [
    { key: 'assets.register', label: 'Asset register', api: ['/api/assets'], events: DOC(['transfer', 'dispose']),
      actions: [[/\/transfer$/, 'transfer'], [/\/dispose$/, 'dispose'], [/\/maintenance$/, 'edit']] },
    { key: 'assets.depreciation', label: 'Depreciation', api: ['/api/assets/depreciation'], events: ['view', 'create', 'delete'], actions: [[/\/undo$/, 'delete']] },
  ] },
  { key: 'vehicle', label: 'Fleet', group: 'Operations', legacy: ['vehicle'], pages: [
    { key: 'fleet.vehicles', label: 'Vehicles & drivers', api: ['/api/fleet/vehicles', '/api/fleet/drivers'], events: CRUD },
    { key: 'fleet.trips', label: 'Trips', api: ['/api/fleet/trips'], events: DOC(['start', 'complete', 'cancel']),
      actions: [[/\/start$/, 'start'], [/\/complete$/, 'complete'], [/\/cancel$/, 'cancel']] },
    { key: 'fleet.service', label: 'Service & expenses', api: ['/api/fleet/service-records', '/api/fleet/service-schedules', '/api/fleet/expenses', '/api/fleet/services'], events: DOC(['complete']),
      actions: [[/\/done$/, 'complete']] },
    { key: 'fleet.tracking', label: 'Live tracking & alerts', api: ['/api/fleet'], events: ['view', 'edit'] },
  ] },
  { key: 'travel', label: 'Tours & Travel', group: 'Operations', legacy: ['travel'], pages: [
    { key: 'travel.bookings', label: 'Cab bookings', api: ['/api/travel/bookings', '/api/travel/quote'], events: DOC(['approve', 'assign', 'complete', 'cancel', 'convert']),
      actions: [[/\/confirm$/, 'approve'], [/\/assign$/, 'assign'], [/\/complete$/, 'complete'], [/\/cancel$/, 'cancel'], [/\/invoice$/, 'convert']] },
    { key: 'travel.packages', label: 'Tour packages', api: ['/api/travel/packages', '/api/travel/package-bookings'], events: DOC(['approve', 'convert']),
      actions: [[/\/status$/, 'approve'], [/\/invoice$/, 'convert']] },
    { key: 'travel.bus', label: 'Bus routes & tickets', api: ['/api/travel/bus-routes', '/api/travel/bus-trips', '/api/travel/tickets'], events: DOC(['approve', 'cancel', 'convert']),
      actions: [[/\/status$/, 'approve'], [/\/cancel$/, 'cancel'], [/\/invoice$/, 'convert'], [/\/book$/, 'create']] },
    { key: 'travel.setup', label: 'Tariffs, coupons & availability', api: ['/api/travel/tariffs', '/api/travel/coupons', '/api/travel/availability', '/api/travel'], events: CRUD },
  ] },
  // Warehouse (sidebar → Warehouse): its own module, one page per tab
  { key: 'warehouse', label: 'Warehouse', group: 'Inventory & production', legacy: ['warehouse'], older: ['inventory'], pages: [
    { key: 'warehouse.locations', label: 'Locations (warehouses & stores)', api: ['/api/inventory/locations'], events: CRUD },
    { key: 'warehouse.zones', label: 'Zones', api: ['/api/inventory/zones'], events: CRUD },
    { key: 'warehouse.aisles', label: 'Aisles', api: ['/api/inventory/aisles'], events: CRUD },
    { key: 'warehouse.racks', label: 'Racks', api: ['/api/inventory/racks'], events: CRUD },
    { key: 'warehouse.bins', label: 'Bins', api: ['/api/inventory/bins'], events: CRUD },
  ] },
  { key: 'projects', label: 'Projects', group: 'Operations', legacy: ['projects'], pages: [
    { key: 'projects.board', label: 'Projects & tasks', api: [], events: CRUD },
  ] },
  { key: 'maintenance', label: 'Maintenance', group: 'Operations', legacy: ['maintenance'], pages: [
    { key: 'maintenance.jobs', label: 'Maintenance jobs', api: [], events: CRUD },
  ] },
  { key: 'budget', label: 'Budget', group: 'Finance', legacy: ['budget'], pages: [
    { key: 'budget.plans', label: 'Budgets', api: [], events: CRUD },
  ] },
  { key: 'recruitment', label: 'Recruitment', group: 'People', legacy: ['recruitment'], pages: [
    { key: 'recruitment.hiring', label: 'Jobs & candidates', api: [], events: CRUD },
  ] },
  { key: 'helpdesk', label: 'Helpdesk', group: 'Support', legacy: ['helpdesk'], pages: [
    { key: 'helpdesk.tickets', label: 'Tickets', api: [], events: CRUD },
  ] },
  { key: 'surveys', label: 'Surveys', group: 'Support', legacy: ['surveys'], pages: [
    { key: 'surveys.forms', label: 'Surveys & feedback', api: [], events: CRUD },
  ] },
  // ── Communication ────────────────────────────────────────────────────────────
  { key: 'whatsapp', label: 'WhatsApp', group: 'Communication', legacy: ['whatsapp'], pages: [
    { key: 'whatsapp.inbox', label: 'Inbox & contacts', api: ['/api/whatsapp/contacts', '/api/whatsapp/window', '/api/whatsapp/send-document', '/api/whatsapp/summary'], events: ['view', 'send', 'edit'],
      actions: [[/\/send(-document)?$/, 'send'], [/\/file$/, 'send']] },
    { key: 'whatsapp.campaigns', label: 'Campaigns', api: ['/api/whatsapp/campaigns'], events: DOC(['send', 'cancel']),
      actions: [[/\/send$/, 'send'], [/\/cancel$/, 'cancel'], [/\/preview$/, 'view']] },
    { key: 'whatsapp.setup', label: 'Templates & settings', api: ['/api/whatsapp/templates', '/api/whatsapp/settings', '/api/whatsapp/notify', '/api/whatsapp'], events: ['view', 'edit'] },
  ] },
  { key: 'chatbot', label: 'AI Chatbot', group: 'Communication', legacy: ['chatbot'], pages: [
    { key: 'chatbot.bot', label: 'Chatbot setup & conversations', api: ['/api/ai'], events: ['view', 'edit'] },
  ] },
]

export const ALL_PAGES = CATALOG.flatMap(m => m.pages.map(p => ({ ...p, module: m })))

/**
 * Pages split into several since a role was saved: a role holding the old page gets the same events
 * on each new one (only where the role holds none of the new pages yet). Saving the role in the
 * editor stores the new pages, so this only bridges roles saved before the split.
 */
/** Stored with every role saved since the split pages exist: its pages are exactly what it holds (no carry-over) */
export const PAGE_SPLITS: Record<string, string[]> = {
  'reports.all': ['reports.sales', 'reports.purchases', 'reports.inventory', 'reports.finance', 'reports.customers', 'reports.vendors', 'reports.gst', 'reports.explorer'],
  'ledgers.journal': ['ledgers.gl', 'ledgers.soa', 'ledgers.tb', 'ledgers.daybook', 'ledgers.cashflow', 'ledgers.bankreco'],
  // The books of account (Trial Balance took over General Ledger): roles saved before get them as they had General Ledger
  'ledgers.gl': ['ledgers.tb', 'ledgers.daybook', 'ledgers.cashflow', 'ledgers.bankreco'],
  'gst.returns': ['gst.ewb', 'gst.setup'],
  'inventory.stock': ['inventory.valuation'],
  'inventory.locations': ['warehouse.locations', 'warehouse.zones', 'warehouse.aisles', 'warehouse.racks', 'warehouse.bins'],
}
/**
 * Marks of the splits a saved role already has (newest first): a role saved with a mark holds exactly its
 * pages for the splits up to then, and only later splits carry over. 1 = reports / GST / ledgers / stock valuation,
 * 2 = Warehouse as its own module, 3 = the books of account.
 */
export const SPLITS_MARK = 'meta.splits.v3'
const SPLIT_MARKS: [string, number][] = [['meta.splits.v3', 3], ['meta.splits.v2', 2], ['meta.splits.done', 1]]
/** Which mark first includes each split (unlisted = 1) — 3: the books of account */
const SPLIT_SINCE: Record<string, number> = { 'inventory.locations': 2, 'ledgers.gl': 3 }
export const splitsVersion = (perms: readonly string[]) => SPLIT_MARKS.find(([m]) => perms.includes(m))?.[1] ?? 0
export const splitsAfter = (version: number) => Object.entries(PAGE_SPLITS).filter(([old]) => (SPLIT_SINCE[old] ?? 1) > version)

/**
 * Modules switched off unless the organisation turns them on (feature flags; src/App.tsx DEFAULT_ENABLED).
 * Dashboard and Quick access are part of every organisation.
 */
export const DEFAULT_OFF_MODULES = new Set(['pos', 'crm', 'hrm', 'vehicle', 'assets', 'projects', 'payroll', 'mrp', 'helpdesk',
  'whatsapp', 'budget', 'recruitment', 'maintenance', 'surveys', 'travel', 'ecommerce', 'chatbot'])
export const PAGE_BY_KEY = new Map(ALL_PAGES.map(p => [p.key, p]))
export const MODULE_BY_KEY = new Map(CATALOG.map(m => [m.key, m]))
/** Longest API prefix first, so /api/customers/groups wins over /api/customers */
export const API_PREFIXES = ALL_PAGES.flatMap(p => p.api.map(prefix => ({ prefix, page: p }))).sort((a, b) => b.prefix.length - a.prefix.length)
export const PAGE_BY_DOCTYPE = new Map(ALL_PAGES.flatMap(p => (p.docTypes ?? []).map(d => [d, p] as const)))
