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
