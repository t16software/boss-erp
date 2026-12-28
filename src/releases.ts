/**
 * Release notes — what users see under "What's new" (login page, sidebar, and once after each update).
 *
 * To release a new version:
 *   1. Raise the version in package.json — Major.Minor.Patch:
 *        npm version patch --no-git-tag-version   fixes only            1.4.0 → 1.4.1
 *        npm version minor --no-git-tag-version   new features          1.4.1 → 1.5.0
 *        npm version major --no-git-tag-version   big / breaking change 1.5.0 → 2.0.0
 *   2. Add an entry at the TOP of RELEASES below with the same version.
 * The build stops if package.json's version has no entry here, so a release never ships without notes.
 *
 * Write for the people using BOSS: what they can now do, in plain words — not file names or code.
 */
export type Release = {
  version: string
  /** YYYY-MM-DD */
  date: string
  /** One line shown next to the version */
  title: string
  added?: string[]
  improved?: string[]
  fixed?: string[]
}

export const RELEASES: Release[] = [
  {
    version: '1.7.0',
    date: '2026-12-28',
    title: 'Goods leave stock with the delivery challan, and every stock is in a bin',
    added: [
      'Every business has a main store: Warehouse → Main Store › Main Zone › Main Aisle › Main Rack › Main Bin, with unlimited space. All products and their stock are kept in a bin — the Main Bin unless you choose another.',
      'Each product has a home bin (Products → Edit → Home Bin): its stock goes in there. Goods go out from wherever they are.',
      'See where your stock is: Warehouse → Bins shows what each bin holds, Inventory → Stocks the bins of each product, and Movements the bin of each movement.',
      'Move stock between bins with a transfer (Inventory → New Movement → Transfer, From Bin / To Bin) — also between two bins of the same store.',
      'A bin that holds stock, or the main bin, can’t be deleted — nor the rack, aisle, zone or location it is in.',
      'Units are picked, not typed: every unit box (sales and purchase lines, Quick Invoice, Quick GRN, products, invoice defaults) is a search-and-select list — type “kilo” to find Kg, “sq” for Sq ft. A unit saved earlier with another spelling is kept.',
    ],
    improved: [
      'Stock moves when goods leave your store: a delivery challan takes them out of stock when it goes out — In Transit, or straight to Delivered. A sales invoice bills the goods and no longer moves stock. POS bills work as before — the goods leave at the counter.',
      'A challan that went out and is cancelled means the goods came back: they return to stock (and their cost leaves the accounts). A draft challan never moved anything, so cancelling it changes nothing. A challan in transit can also be set back to Draft, which brings its goods back.',
      'The cost of the goods goes with them: a challan that goes out books it (Cost of Goods Sold against Stock in Hand, on voucher DLV-<challan no.> — a Delivery Note in the Day Book), so the stock in hand in your accounts always matches the goods in the store.',
      'Every invoice with goods shows where they are — Not delivered, Partly delivered, In transit or Delivered, per product. Use “Create delivery challan” on the invoice to send what is left.',
      'Invoices booked before this update keep the stock they took. A challan made for one of them now delivers on paper only — the goods are not taken out twice.',
      'A credit note can put back into stock only goods that were delivered.',
    ],
    fixed: [
      'Delivered challans that were never invoiced had no cost of goods in the accounts; it is booked now.',
      'Sale proposals and packing lists had two “Internal notes” boxes — and the extra one was printed on the document. It is gone; anything typed in it is now in the internal notes, which are never printed.',
      'Quantities follow their unit: things you count (Nos, Pcs, Box, Set, Pack …) go up and down in whole numbers — 10 → 9 → 8, not 9.99 — and 9.5 becomes 10; things you measure (Kg, Litre, Metre …) keep decimals. In every quantity box: sales and purchase documents, Quick Invoice, Quick GRN, inventory, products and manufacturing.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-28',
    title: 'Delivery challans and invoices take stock out once, and invoices show what is delivered',
    added: [
      'Invoices show their delivery: Delivered, Partly delivered or Not delivered (Sales → Invoice). Open an invoice to see each product’s delivered quantity and the challans that delivered it.',
      'Create a delivery challan from an invoice (Sales → Invoice → Create delivery challan). It brings only what is not delivered yet, so an invoice can be delivered in parts on several challans.',
      'One delivery challan can be billed on several invoices: “Create invoice” on a challan brings only what is not billed yet, and says so when the challan is fully billed.',
      'Delivery challans show the invoice they deliver (For SINV-…) and the invoices raised from them (Invoiced · SINV-…).',
      'A deleted customer or vendor is marked on their documents: the name stays as it was, with a small mark next to it — point at it or tap it to see that the customer or vendor has been deleted. In sales and purchase lists, document headers and the dashboard.',
    ],
    improved: [
      'A sale’s goods leave stock once, whichever comes first — the delivery challan or the invoice. An invoice raised from a challan takes out only the products or quantities the challan did not deliver; a challan made against a booked invoice, only what the invoice did not take.',
      'A delivery challan can be cancelled after an invoice was raised from it, and an invoice after its challans were delivered — stock stays right, the other document then carries the goods.',
      'Security updates for sending email and making PDFs.',
    ],
    fixed: [
      'An invoice made with “Create invoice” on a delivery challan took the goods out of stock a second time. Those invoices are now linked to their challan and the extra stock is back.',
      'Marking a GST return filed, or saving the GST registration date, between midnight and 5:30 am said the date was in the future.',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-27',
    title: 'Accounts you can trust, payments by cash or bank, document verification and quick add everywhere',
    added: [
      'Record payment: when you mark an invoice Paid (or a credit / debit note Settled), choose the cash or bank account the money went through and the date — the receipt or payment is booked there. The account you used last time is suggested.',
      'Fleet costs are in the accounts: fuel, repairs, tolls, parking, fines and insurance (Fleet → Fuel & Expenses) and services with a cost (Fleet → Service) are booked to their expense account, paid from the cash or bank account you choose. Editing or deleting one corrects the books.',
      'Opening stock is in the accounts: a product added with stock (or an Opening Stock movement) puts its value into Stock in Hand, against Opening Balance Equity.',
      'Document verification: anyone can check that an invoice, quotation, delivery challan, letter or other document is genuine at your verification page (/verify/your-code). They enter the document number and their details, confirm a code sent to their email, and see the date, status, value and who issued it — never the line items or the text of a letter.',
      'BOSS letter design for letters, with your colours, contact details and seal.',
      'Quick Access → Record Expense: a simple expense voucher — what it was for, paid from cash or bank, the amount and a note.',
      'Add a product, customer or vendor wherever you pick one: type a name that is not in the list and choose "+ Add …" — on sales and purchase lines, inventory movements, BOMs, store product links, Quick Invoice, Quick GRN and the POS search. A new product can start with opening stock.',
      'Quick Invoice and Quotation are saved: Save draft, Save & post, or Save quotation — then open it in Sales.',
      'Internal notes on every record: customers, vendors, products, vouchers, letters, CRM leads and deals, employees, assets, work orders, BOMs, vehicles, cab bookings, stock adjustments and POS bills — for your team only.',
      'Delete all in Sales and Purchases (Admins): draft documents are deleted together; posted ones are kept and listed with the reason. Deleted documents can be restored.',
      'Restore deleted sales and purchase documents from Show Deleted, with Restore and Activity log on each one; every restore is in the activity log as "Restored".',
      'POS Config → Products on phones: show the product list or the grid.',
      'POS receipt design “Prices include GST” (POS → Config → Receipt): each item at its price with GST in it, no subtotal or tax lines — the receipt just says “Prices are inclusive of GST”. The usual design, with GST shown separately, stays as it was.',
      'Delete all business data (Tenant Management → Controls, platform administrator, for organisations used for testing): needs the organisation code, the platform’s delete key and a code sent to the business email. The business profile, settings and users stay.',
    ],
    improved: [
      'POS card and UPI payments go to the bank, cash to Cash in Hand — a split bill is shared between them.',
      'POS split payments show every part — on the bill, in Orders and on the receipt (Cash ₹680 · UPI ₹500).',
      'POS dashboard: the payment mix counts each part of a split bill under its own method, recent orders show "Cash + UPI", the sales chart reads 1am … 12pm, and the figures say they cover all counters.',
      'POS: amounts can never be negative and have at most 8 digits.',
      'POS → New Customer: a cleaner form, and the customer is saved before being put on the bill.',
      'History never changes: a document keeps the customer or vendor as they were on it, even if they are later edited or deleted.',
      'Reports → Finance: the balance sheet now balances (profit to date under equity), and cash & bank, receivables, payables and GST are taken from your own chart of accounts.',
      'Trial Balance: a new financial year starts income and expenses at nil, with earlier years’ profit in Retained Earnings.',
      'An invoice created as Paid is received on its own date.',
      'Vendors → Add: Group and Payment terms start empty; choosing a group fills in its payment terms.',
      'The dashboard’s recent purchases show their invoice numbers.',
    ],
    fixed: [
      'Searching in Purchases no longer stops the page with "Cannot access \'docVendor\' before initialization".',
      'Stock in Hand no longer goes below zero for stock you started with; earlier opening stock has been put into the books.',
      'POS card / UPI receipts that were booked as cash have been moved to the bank.',
      'The POS discount button showed "%%".',
      'Email codes starting with 0 (e.g. 020575) keep their zero when typed.',
      'Chart tooltips show two decimals (₹1,50,101.40).',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-20',
    title: 'Access & flow controls, internal notes and searchable lists',
    added: [
      'BOSS or Tally accounts for each organisation (Tenant Management → Configure → Access & flow → Modules). Tally accounts: Ledgers & Groups under Tally’s groups (Sundry Debtors, Sundry Creditors, Duties & Taxes, Bank Accounts …) with Dr / Cr, the menu in Gateway of Tally order, Profit & Loss A/c and Balance Sheet in Tally’s two-sided format, and the voucher keys F4 Contra, F5 Payment, F6 Receipt, F7 Journal, F8 Sales, F9 Purchase. The books are the same either way.',
      'Accounts → Trial Balance (opening, debit, credit, closing — click an account for its statement), Day Book (every voucher with its lines), Cash Flow (operating, investing, financing) and Bank Reconciliation (bank dates, import the bank statement CSV to clear matching entries, balance as per bank).',
      'Access & flow (Tenant Management): choose which pages and actions an organisation can use, which steps of a flow are on, which step must come first, and which documents need approval before posting.',
      'Data rules per organisation: import / export, delete rules, back-dated entries with a lock date, and record and storage limits.',
      'Internal notes on sales and purchase documents — for your team only, never printed or sent to customers.',
      'Pay your BOSS Cloud bill from Billing & Plan: scan the UPI QR (amount and bill number filled in) or pay by bank transfer, then send the UTR — the bill shows "Verifying" until it is confirmed.',
      'Recurring invoices that repeat by themselves (Sales → Invoice → Recurring: weekly, monthly, quarterly or yearly, with an end date): on each due date the next invoice is made with the same customer, lines and prices — saved as a draft for you to check, or posted and emailed to the customer as a PDF. "↻ Recurring" lists every schedule with its next date, renewal warnings 30 days before it ends, and pause, resume or stop.',
      'Payroll → Pay Runs → Bank File: see every salary transfer (employee, account, IFSC, amount, total) on screen, then "Send to bank" — the bank gets a transfer request letter (PDF: debit our account, credit these employees) and the file for upload (CSV). The bank’s address is remembered for next month, and the run shows when it was sent.',
      'New items on a purchase join Products by themselves: when a GRN is received (or a purchase invoice is posted without a GRN), any item not in Products yet is added — code P…, cost, unit, GST % and HSN from the line, an SAC code (99…) makes it a service — so its stock comes in and its cost goes to Inventory. Quick GRN can take such an item too: search, then "New item". The save message lists what was added.',
      'Quick GRN: add a new vendor straight from the "Who is this delivery from?" list — they are saved with the next vendor code and chosen for the delivery.',
      'Add a customer while making a sales document: type a name that is not in the list and choose "+ Add customer" — a short form saves them and they are selected straight away.',
      'Fill a new customer or vendor from their GSTIN: type it, press "Fetch details", and the registered name, address and state are filled in (with a warning if the registration is not active) — on the Customers and Vendors forms and when adding one from a document or Quick GRN.',
      'The app version is shown on the sign-in page and at the bottom of the menu, with this "What\'s new" list.',
    ],
    improved: [
      'POS: the cashier can raise a line’s price in the cart (never below the price list — use a discount to sell for less), switched on or off in POS → Config → Billing rules → Change prices; on phones the products show as a compact list; the bill discount starts in ₹; Orders can be shown for Today, This week or This month with the sales total; the POS overview shows GST collected (CGST / SGST / IGST).',
      'Number boxes everywhere: typing 1 into a box that shows 0 gives 1, not 01.',
      'Product stickers redesigned and opened from each product (Products → the barcode icon on a product row): real, scannable barcodes and QR codes of the product code (made in the browser), the full product name fitted on every label, labels at their real size, Price tag or Clean style, an optional shop name, MRP incl. GST, your brand colour and "Stickers = stock"; your label settings are remembered.',
      'Whole-rupee prices (Business Control → Finance & Tax → Prices): when on, product prices and the prices on sales, purchase and POS lines are whole rupees — ₹199.50 becomes ₹200 as you leave the box and when saved.',
      'Products: a Columns button shows or hides columns — Type, Category, Unit, prices, GST, HSN, Stock, Status, and more on request: selling price incl. GST, margin, reorder level, stock value, description, branch and date added; remembered on this device. The select boxes in the header and rows now line up.',
      'Every new record starts with its code filled in, and you can still change it: products P001…, vendors V001…, customers C001…, employees and assets from their number series, accounts by type (1xxx assets … 5xxx expenses), warehouse WH-01 / Z-01 / A-01 / R-01 / B-01, and from the name for departments (Human Resources → HR), branches, leave types, work centres, tour packages, bus routes and organisations; coupons get a random code.',
      'BOSS is now BOSS Cloud — the Business Operating System Software.',
      'A new sign-in page: it fits every screen without scrolling and stays steady when a sign-in error appears.',
      'Every list that picks a customer, vendor, product, account or employee is now a search box: type to filter, use ↑ ↓ and Enter to pick.',
      'CRM → "Assigned to" on leads, deals, lead sources and lead imports: search your organisation’s users by name, role or email and pick one (inactive users are left out). A deal’s Contact is a search box too — pick a contact (their company fills in), or type a new name and choose "+ Add contact" to save it and use it straight away.',
      'Text that matches nothing in a list is removed when you press Enter or Esc or leave the field, so a document can\'t keep the wrong pick.',
      'PDF views fit phone and tablet screens; printed documents keep the date and section borders.',
      'Quick Access → Sales Invoice and Quotation on a phone: step by step like Quick GRN — choose the customer, add items with + / −, see the total, then Preview, Email or Print.',
      'Restoring a deleted record is now recorded in the activity log.',
      'Accounts lists each screen once: Trial Balance replaces General Ledger, Journal Entries lists journal vouchers only (every voucher is in the Day Book), and with the Vouchers extension installed vouchers are made only there. Roles that had General Ledger get the new books.',
    ],
    fixed: [
      'Saving a new journal voucher no longer fails with "The request body must be a JSON object".',
      'Restore is no longer offered for documents deleted permanently.',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-19',
    title: 'Activity log, GST returns and organisation plans',
    added: [
      'Activity log: who changed what and when, with the history of each record.',
      'GST: returns, GSTR-2B matching and filing status — switched off automatically for months the business was not registered.',
      'Billing & Plan: Super Admin can change an organisation\'s plan; monthly bills are marked paid by the Super Admin, and the organisation\'s Admin can see its plan and bills.',
      'Reports → Data explorer: products and customers with Excel-style filters and charts.',
      'POS: "Hide out of stock" switch at the counter.',
    ],
    improved: [
      'The installed app (Home Screen) always moves to the latest release.',
      'POS product search also looks in the description, word by word.',
    ],
    fixed: ['Dashboard revenue now matches the sales reports.'],
  },
  {
    version: '1.2.0',
    date: '2026-12-17',
    title: 'Roles for every page, stock movements and POS shifts',
    added: [
      'Roles and page permissions cover every page, including Warehouse; users can be given a custom role.',
      'Stock movements, a Receive goods page and "keep me signed in".',
      'POS shifts can close automatically at a set time; dark POS theme and POS settings.',
      'Number series, bank accounts and discount policy settings.',
      'GST rate slabs, bulk delete with re-upload, and pull to refresh in the installed app.',
    ],
    improved: [
      'Phones and tablets: no zoom on forms, no sideways shake, and the app opens on the Workspace.',
      'Branding: logo upload, theme presets and a cleaner sign-in form.',
    ],
    fixed: ['Signing out clears the whole session.'],
  },
  {
    version: '1.1.0',
    date: '2026-12-15',
    title: 'Branches, organisation set-up files and ledger checks',
    added: [
      'Branch scoping: records belong to a branch and users see their own branches.',
      'Organisation configuration import / export, with page data files.',
      'Document storage and a check of sent e-mails.',
    ],
    improved: [
      'Ledger integrity checks and locking of sales stages once a later document exists.',
      'POS product cards and CRM board columns redesigned.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-08',
    title: 'First release of BOSS',
    added: ['Sales, purchases, inventory, POS, accounts, HR, payroll, CRM and the other modules, for many organisations on one platform.'],
  },
]
