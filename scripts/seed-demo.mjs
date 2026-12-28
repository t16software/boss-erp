/**
 * Rebuild the demo tenant (code DEMO) through the live API.
 * Usage: start the API server, then
 *   npm run seed:demo         replaces any existing DEMO tenant (its database is dropped) and signs it up again
 *   npm run seed:demo:data    (--into-existing) adds the demo data to the existing DEMO tenant, keeping its profile,
 *                             branding, settings and users — e.g. after Tenant Management → Controls → Delete all
 *                             business data. Refuses if it already has business data (customers, products, invoices).
 *
 * Environment:
 *   DATABASE_URL, DATABASE_SSL, DATABASE_SSL_NO_VERIFY, TENANT_DB_PREFIX — same as the server
 *   SEED_API            API base URL (default http://localhost:5000/api)
 *   SEED_DEMO_EMAIL     demo login email (default demo@freerp.io)
 *   SEED_DEMO_PASSWORD  demo login password (default Demo@123; required in production)
 *   SEED_DEMO_PLAN      platform plan name for the demo tenant (default Business)
 *   SEED_DEMO_CONFIRM   must be "yes" when NODE_ENV=production
 *   SEED_FRESH_BRANDING 1 = don't keep the previous demo tenant's logo / templates
 */
import pg from 'pg'
import bcrypt from 'bcryptjs'
import { seedHr } from './seed-hr-demo.mjs'
import { seedMfg } from './seed-mfg-demo.mjs'
import { seedPos } from './seed-pos-demo.mjs'
const PROD = process.env.NODE_ENV === 'production'
const API = process.env.SEED_API ?? 'http://localhost:5000/api'
const EMAIL = (process.env.SEED_DEMO_EMAIL ?? 'demo@freerp.io').toLowerCase()
const PASSWORD = process.env.SEED_DEMO_PASSWORD ?? (PROD ? null : 'Demo@123')
const PLAN = process.env.SEED_DEMO_PLAN ?? 'Business'
const INTO_EXISTING = process.argv.includes('--into-existing')
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
if (PROD && process.env.SEED_DEMO_CONFIRM !== 'yes') throw new Error('NODE_ENV=production: set SEED_DEMO_CONFIRM=yes to rebuild the demo tenant')
if (!PASSWORD || PASSWORD.length < 8) throw new Error('Set SEED_DEMO_PASSWORD (at least 8 characters)')

// Same database naming and SSL handling as server/db.ts
const base = new URL(process.env.DATABASE_URL)
const MASTER_DB = decodeURIComponent(base.pathname.replace(/^\//, ''))
const TENANT_PREFIX = process.env.TENANT_DB_PREFIX ?? `${MASTER_DB}_t_`
const ssl = process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: process.env.DATABASE_SSL_NO_VERIFY !== 'true' } : false
const tenantDb = (id) => `${TENANT_PREFIX}${Number(id)}`
const client = (db) => new pg.Client({ connectionString: db ? Object.assign(new URL(base), { pathname: `/${encodeURIComponent(db)}` }).toString() : base.toString(), ssl })

const post = (path, body, token) => fetch(API + path, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
}).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`POST ${path} → ${r.status} ${j.error ?? ''}`); return j })
const put = (path, body, token) => fetch(API + path, {
  method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
}).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`PUT ${path} → ${r.status} ${j.error ?? ''}`); return j })
// All dates are relative to the day the seed runs, so the demo never looks stale
const TODAY = new Date(); TODAY.setHours(0, 0, 0, 0)
const day = (offset) => { const d = new Date(TODAY); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

let tid, tdb, T
if (INTO_EXISTING) {
  // ── Into the existing DEMO organisation: no drop, no sign-up ──
  await fetch(API).catch(() => { throw new Error(`API not reachable at ${API} — start the server or set SEED_API`) })
  const m = client(); await m.connect()
  const found = (await m.query(`SELECT t.id FROM tenants t JOIN user_directory u ON u.tenant_id = t.id WHERE t.code = 'DEMO' AND lower(u.email) = $1`, [EMAIL])).rows
  await m.end()
  if (found.length !== 1) throw new Error(`No DEMO organisation with the login ${EMAIL} — run npm run seed:demo to create it`)
  tid = found[0].id
  tdb = client(tenantDb(tid)); await tdb.connect()
  const [{ n }] = (await tdb.query(`SELECT (SELECT COUNT(*) FROM customers) + (SELECT COUNT(*) FROM products) + (SELECT COUNT(*) FROM sales_invoices) + (SELECT COUNT(*) FROM vendors) AS n`)).rows
  if (Number(n) > 0) {
    await tdb.end()
    throw new Error(`The DEMO organisation already has business data (${n} customers / products / vendors / invoices). Delete it first (Tenant Management → Controls → Delete all business data), or run npm run seed:demo to rebuild it.`)
  }
  T = (await post('/auth/login', { email: EMAIL, password: PASSWORD }).catch(() => { throw new Error(`Could not sign in as ${EMAIL} — set SEED_DEMO_PASSWORD to the demo login's password`) })).token
  console.log(`Adding demo data to the existing DEMO organisation (tenant ${tid})`)
} else {
// Pre-flight checks before anything is dropped
// Plan IDs differ between databases — look the plan up by name
let planId
{
  const m = client(); await m.connect()
  planId = (await m.query(`SELECT id FROM plans WHERE tenant_id = 1 AND is_platform = TRUE AND status = 'Active' AND trim(name) = $1 ORDER BY id LIMIT 1`, [PLAN])).rows[0]?.id
  await m.end()
  if (!planId) throw new Error(`No active platform plan named "${PLAN}" (set SEED_DEMO_PLAN)`)
}
await fetch(API).catch(() => { throw new Error(`API not reachable at ${API} — start the server or set SEED_API`) })

// ── 0. Remove a previous (partial) demo tenant ────────────────────────────────
// Uploaded branding (logo / theme, and the Templates brand kit with seal + signature) is kept
// and put back on the new demo organisation. SEED_FRESH_BRANDING=1 starts from defaults.
let keptTheme = null, keptTemplates = null
{
  const m = client(); await m.connect()
  for (const { id, theme } of (await m.query(`SELECT id, theme FROM tenants WHERE code = 'DEMO'`)).rows) {
    // Only ever drop a tenant this script created: its sole login must be the demo email.
    // A real organisation that registered with code DEMO is left alone.
    const logins = (await m.query('SELECT lower(email) AS email FROM user_directory WHERE tenant_id = $1', [id])).rows.map(r => r.email)
    if (!logins.includes(EMAIL) || logins.some(e => e !== EMAIL)) {
      await m.end()
      throw new Error(`Tenant ${id} has code DEMO but is not the seeded demo tenant (logins: ${logins.join(', ') || 'none'}). Refusing to drop it.`)
    }
    if (!process.env.SEED_FRESH_BRANDING) {
      if (theme && Object.keys(theme).length) keptTheme = theme
      const old = client(tenantDb(id))
      try {
        await old.connect()
        const t = (await old.query('SELECT doc_templates FROM system_config WHERE tenant_id = $1', [id])).rows[0]?.doc_templates
        if (t && Object.keys(t).length) keptTemplates = t
      } catch { /* previous run never finished — nothing to keep */ }
      finally { await old.end().catch(() => {}) }
    }
    await m.query(`DROP DATABASE IF EXISTS "${tenantDb(id)}" WITH (FORCE)`)
    await m.query('DELETE FROM user_directory WHERE tenant_id = $1', [id])
    await m.query('DELETE FROM tenants WHERE id = $1', [id])
    console.log(`Removed previous demo tenant ${id}`)
  }
  await m.query(`SELECT setval('tenants_id_seq', (SELECT MAX(id) FROM tenants))`)
  await m.end()
}

// ── 1. Sign up the demo organisation (own database, default COA, admin user) ──
const ob = await post('/onboard', {
  orgName: 'Demo Traders Pvt Ltd', orgCode: 'DEMO', currency: 'INR', timezone: 'Asia/Kolkata',
  adminName: 'Demo Admin', adminEmail: EMAIL, adminPhone: '+91 98400 12345', planId,
})
tid = ob.user.tenantId
console.log(`Demo tenant ${tid} created`)

tdb = client(tenantDb(tid)); await tdb.connect()
// Known password for the demo login — no forced change, and a full session for the API calls below
await tdb.query('UPDATE app_users SET password_hash = $1, must_change_password = FALSE WHERE email = $2', [await bcrypt.hash(PASSWORD, 12), EMAIL])
T = (await post('/auth/login', { email: EMAIL, password: PASSWORD })).token
// Put the kept branding back (logo / theme on the organisation, brand kit + document designs in its settings)
if (keptTheme || keptTemplates) {
  const m = client(); await m.connect()
  if (keptTheme) await m.query('UPDATE tenants SET theme = $1::jsonb WHERE id = $2', [JSON.stringify(keptTheme), tid])
  await m.end()
  if (keptTemplates) await tdb.query('UPDATE system_config SET doc_templates = $1::jsonb WHERE tenant_id = $2', [JSON.stringify(keptTemplates), tid])
  console.log(`Kept branding: ${[keptTheme && 'logo / theme', keptTemplates && 'templates (seal, signature, brand kit)'].filter(Boolean).join(', ')}`)
}
const master = client(); await master.connect()
await master.query(`UPDATE tenants SET gst_no = '33AAACD1234F1Z5', address = '12, Anna Salai, Chennai, Tamil Nadu 600002', email = 'accounts@demotraders.example', phone = '+91 44 2345 6789', website = 'https://demotraders.example' WHERE id = $1`, [tid])
await master.end()
}

// ── 2. Masters ────────────────────────────────────────────────────────────────
const cats = {}
for (const [name, color] of [['Electronics', '#2563eb'], ['Furniture', '#9333ea'], ['Services', '#16a34a']]) cats[name] = (await post('/products/categories', { name, color }, T)).id

const P = {}
for (const p of [
  { code: 'P001', name: 'LED Monitor 24"',     type: 'Goods',   cat: 'Electronics', unit: 'Nos', purchasePrice: 9500, sellingPrice: 12500, taxPct: 18, hsn: '8528', stockQty: 40,  reorderLevel: 8 },
  { code: 'P002', name: 'Ergonomic Office Chair', type: 'Goods', cat: 'Furniture', unit: 'Nos', purchasePrice: 3400, sellingPrice: 4800,  taxPct: 18, hsn: '9401', stockQty: 60,  reorderLevel: 10 },
  { code: 'P003', name: 'Wireless Keyboard',   type: 'Goods',   cat: 'Electronics', unit: 'Nos', purchasePrice: 900,  sellingPrice: 1450,  taxPct: 18, hsn: '8471', stockQty: 120, reorderLevel: 20 },
  { code: 'P004', name: 'Laptop Stand',        type: 'Goods',   cat: 'Electronics', unit: 'Nos', purchasePrice: 1800, sellingPrice: 2600,  taxPct: 18, hsn: '8473', stockQty: 50,  reorderLevel: 10 },
  { code: 'P005', name: 'Standing Desk',       type: 'Goods',   cat: 'Furniture',   unit: 'Nos', purchasePrice: 14000, sellingPrice: 19500, taxPct: 18, hsn: '9403', stockQty: 12, reorderLevel: 3 },
  { code: 'S001', name: 'Installation & Setup', type: 'Service', cat: 'Services',   unit: 'Job', purchasePrice: 0,    sellingPrice: 1500,  taxPct: 18, hsn: '9987', stockQty: 0,   reorderLevel: 0 },
]) {
  const { cat, ...rest } = p
  P[p.code] = await post('/products', { ...rest, categoryId: cats[cat], status: 'Active' }, T)
}

const C = {}
for (const c of [
  { code: 'C001', name: 'Sharma Retail Stores',   contact: 'Rakesh Sharma', email: 'rakesh@sharmaretail.example', phone: '+91 98410 11111', address: '45, T Nagar, Chennai 600017',        gstNo: '33AABCS1111A1Z1', creditLimit: 200000, paymentTerms: '30 days' },
  { code: 'C002', name: 'Metro Constructions Ltd', contact: 'Anitha R',     email: 'purchase@metrocon.example',   phone: '+91 98410 22222', address: '8, OMR, Sholinganallur, Chennai 600119', gstNo: '33AABCM2222B1Z2', creditLimit: 500000, paymentTerms: '45 days' },
  { code: 'C003', name: 'Green Leaf Cafe',        contact: 'Vikram S',      email: 'hello@greenleaf.example',   phone: '+91 98410 33333', address: '3, Besant Nagar, Chennai 600090',     gstNo: '',                creditLimit: 0,      paymentTerms: 'Immediate' },
  { code: 'C004', name: 'Delhi Office Supplies',  contact: 'Neha Gupta',    email: 'orders@delhioffice.example',  phone: '+91 98110 44444', address: '21, Connaught Place, New Delhi 110001', gstNo: '07AABCD4444C1Z4', creditLimit: 300000, paymentTerms: '15 days' },
  // More parties for test invoices — Tamil Nadu (CGST + SGST) and other states (IGST)
  { code: 'C005', name: 'Coimbatore Textiles Pvt Ltd', contact: 'Karthik Raman', phone: '+91 94430 55501', email: 'accounts@cbetextiles.example', address: '22, Avinashi Road, Coimbatore, Tamil Nadu 641018', gstNo: '33AACCC5501E1Z2', creditLimit: 250000, paymentTerms: '30 days' },
  { code: 'C006', name: 'Madurai Medicals', contact: 'Priya Sundar', phone: '+91 94430 55502', email: 'priya@maduraimedicals.example', address: '7, Town Hall Road, Madurai, Tamil Nadu 625001', gstNo: '33AAFFM5502F1Z3', creditLimit: 100000, paymentTerms: '15 days' },
  { code: 'C007', name: 'Bangalore Tech Hub LLP', contact: 'Arjun Rao', phone: '+91 98450 55503', email: 'procure@blrtechhub.example', address: '91, Outer Ring Road, Bellandur, Bengaluru, Karnataka 560103', gstNo: '29AAKFB5503G1Z4', creditLimit: 400000, paymentTerms: '45 days' },
  { code: 'C008', name: 'Hyderabad Hospitality Group', contact: 'Sana Fatima', phone: '+91 98490 55504', email: 'purchase@hydhospitality.example', address: '3-6-112, Banjara Hills, Hyderabad, Telangana 500034', gstNo: '36AABCH5504H1Z5', creditLimit: 300000, paymentTerms: '30 days' },
  { code: 'C009', name: 'Mumbai Office Solutions', contact: 'Rohit Mehta', phone: '+91 98200 55505', email: 'rohit@mumbaioffice.example', address: '14, Andheri Kurla Road, Andheri East, Mumbai, Maharashtra 400059', gstNo: '27AAJCM5505J1Z6', creditLimit: 500000, paymentTerms: '30 days' },
  { code: 'C010', name: 'Kochi Marine Exports', contact: 'Anil Thomas', phone: '+91 94470 55506', email: 'anil@kochimarine.example', address: 'Willingdon Island, Kochi, Kerala 682003', gstNo: '32AADCK5506K1Z7', creditLimit: 0, paymentTerms: 'Immediate' },
  { code: 'C011', name: 'Ravi Kumar (Walk-in)', contact: 'Ravi Kumar', phone: '+91 90030 55507', email: '', address: '18, Velachery Main Road, Chennai, Tamil Nadu 600042', gstNo: '', creditLimit: 0, paymentTerms: 'Immediate' },
]) C[c.code] = await post('/customers', { ...c, status: 'Active' }, T)

const V = {}
for (const v of [
  { code: 'V001', name: 'Prime Electronics Distributors', contact: 'Suresh K', email: 'sales@primeelec.example', phone: '+91 98400 55555', gstNo: '33AABCP5555D1Z5', paymentTerms: '30 days' },
  { code: 'V002', name: 'Comfort Furniture Works',        contact: 'Lakshmi N', email: 'orders@comfortfw.example', phone: '+91 98400 66666', gstNo: '33AABCC6666E1Z6', paymentTerms: '45 days' },
  { code: 'V003', name: 'Chennai Steel Fabricators',   contact: 'Murugan S',      phone: '+91 94440 66601', email: 'sales@chennaisteel.example',      address: 'SIDCO Industrial Estate, Ambattur, Chennai, Tamil Nadu 600098', gstNo: '33AABFC6601L1Z8', paymentTerms: '30 days' },
  { code: 'V004', name: 'Delhi Electronics Wholesale', contact: 'Amit Bansal',    phone: '+91 98110 66602', email: 'orders@delhielectronics.example', address: 'Nehru Place, New Delhi 110019', gstNo: '07AACCD6602M1Z9', paymentTerms: '45 days' },
  { code: 'V005', name: 'Pune Packaging Industries',   contact: 'Sneha Kulkarni', phone: '+91 98220 66603', email: 'sneha@punepack.example',          address: 'Bhosari MIDC, Pune, Maharashtra 411026', gstNo: '27AAGCP6603N1Z1', paymentTerms: '30 days' },
  { code: 'V006', name: 'Kolkata Office Furniture Co', contact: 'Debashis Roy',   phone: '+91 98300 66604', email: 'roy@kolkatafurniture.example',    address: 'Park Street, Kolkata, West Bengal 700016', gstNo: '19AAHCK6604P1Z2', paymentTerms: '60 days' },
  { code: 'V007', name: 'Sri Lakshmi Logistics',       contact: 'Venkatesh',      phone: '+91 94450 66605', email: 'dispatch@srilakshmilogistics.example', address: 'Madhavaram, Chennai, Tamil Nadu 600060', gstNo: '33AAJFS6605Q1Z3', paymentTerms: '15 days' },
]) V[v.code] = await post('/vendors', { ...v, status: 'Active' }, T)

const line = (code, qty, discountPct = 0) => {
  const p = P[code]
  return { productId: p.id, productName: p.name, description: p.name, qty, unit: p.unit, unitPrice: p.sellingPrice, discountPct, taxPct: p.taxPct }
}
const calc = (items) => items.map((i, n) => {
  const amount = i.qty * i.unitPrice, discountAmount = amount * i.discountPct / 100, taxAmount = (amount - discountAmount) * i.taxPct / 100
  return { id: n + 1, ...i, amount, discountAmount, taxAmount, total: amount - discountAmount + taxAmount }
})
const sums = (items) => ({
  subtotal: items.reduce((s, i) => s + i.amount, 0), totalDiscount: items.reduce((s, i) => s + i.discountAmount, 0),
  totalTax: items.reduce((s, i) => s + i.taxAmount, 0), grandTotal: items.reduce((s, i) => s + i.total, 0),
})

// ── 2b. Opening capital: the owner puts ₹10 lakh into the bank and ₹50,000 cash ──
// (back-dated, so the setting is switched on just for this voucher)
await tdb.query('UPDATE system_config SET back_dated_entries = true')
try {
  await post('/ledger', [
    { voucherNo: 'JV-0001', date: day(-40), coaCode: '1002', debit: 1000000, credit: 0, narration: 'Opening capital introduced' },
    { voucherNo: 'JV-0001', date: day(-40), coaCode: '1001', debit: 50000,   credit: 0, narration: 'Opening capital introduced' },
    { voucherNo: 'JV-0001', date: day(-40), coaCode: '3001', debit: 0, credit: 1050000, narration: 'Opening capital introduced' },
  ], T)
} finally {
  await tdb.query('UPDATE system_config SET back_dated_entries = false')
}

// ── 3. Full cycle for Metro: proposal → packing list → delivery → invoice ──────
const metroItems = calc([line('P001', 10, 5), line('P002', 10, 5), line('S001', 1)])
const prop = await post('/sales-flow/proposals', {
  proposalNo: 'SP-0001', date: day(-20), validUntil: day(10), customerId: C.C002.id, subject: 'Office fit-out — 10 workstations',
  status: 'Accepted', items: metroItems, ...sums(metroItems), email: C.C002.email,
  terms: '50% advance, balance within 45 days of delivery.',
}, T)
const pl = await post('/sales-flow/packing-lists', {
  plNo: 'PL-0001', date: day(-15), proposalId: prop.id, customerId: C.C002.id, soRef: prop.proposalNo,
  deliveryAddress: C.C002.address, status: 'Dispatched', packingNotes: '20 cartons', carrier: 'In-house van',
  items: metroItems.filter(i => i.productName !== 'Installation & Setup').map(i => ({ productName: i.productName, qty: i.qty, unit: i.unit })),
  totalPackedQty: 20,
}, T)
const dv = await post('/sales-flow/delivery-vouchers', {
  dvNo: 'DC-0001', date: day(-14), plId: pl.id, customerId: C.C002.id, deliveryAddress: C.C002.address, status: 'Delivered',
  items: metroItems.map(i => ({ productId: i.productId, productName: i.productName, qty: i.qty, unit: i.unit })),
}, T)
await post('/sales-flow/invoices', {
  partyId: C.C002.id, dvId: dv.id, date: day(-14), status: 'Posted', items: metroItems, gstType: 'cgst_sgst',
  billTo: C.C002.address, shipTo: C.C002.address, notes: `Against ${prop.proposalNo} / ${dv.dvNo}`,
}, T)

// ── 4. Direct sales ───────────────────────────────────────────────────────────
const sharma = await post('/sales-flow/invoices', {
  partyId: C.C001.id, date: day(-10), status: 'Paid', items: calc([line('P003', 20), line('P004', 10)]), gstType: 'cgst_sgst',
  billTo: C.C001.address, shipTo: C.C001.address,
}, T)
const kumar = await post('/sales-flow/invoices', {
  partyId: C.C003.id, date: day(-6), status: 'Paid', items: calc([line('P002', 4), line('P005', 1)]), gstType: 'cgst_sgst',
  billTo: C.C003.address, shipTo: C.C003.address,
}, T)
const delhi = await post('/sales-flow/invoices', {
  partyId: C.C004.id, date: day(-30), status: 'Posted', items: calc([line('P001', 5), line('P003', 15)]), gstType: 'igst',
  billTo: C.C004.address, shipTo: C.C004.address,
}, T)
await put(`/sales-flow/invoices/${delhi.id}`, { ...delhi, status: 'Overdue' }, T)   // 15-day terms, 30 days old
// The goods leave stock with their delivery challans (an invoice bills them; it doesn't move stock)
for (const [inv, cust, date] of [[sharma, C.C001, day(-10)], [kumar, C.C003, day(-6)], [delhi, C.C004, day(-30)]]) {
  await post('/sales-flow/delivery-vouchers', {
    date, customerId: cust.id, sinvId: inv.id, deliveryAddress: cust.address, status: 'Delivered', notes: `Against ${inv.docNo}`,
    items: inv.items.filter(i => Object.values(P).find(p => p.id === i.productId)?.type !== 'Service')
      .map(i => ({ productId: i.productId, productName: i.productName, qty: i.qty, unit: i.unit })),
  }, T)
}
await post('/sales-flow/invoices', {
  partyId: C.C001.id, date: day(-1), status: 'Draft', items: calc([line('P005', 2), line('S001', 2)]), gstType: 'cgst_sgst',
  billTo: C.C001.address, shipTo: C.C001.address, notes: 'Awaiting PO confirmation',
}, T)

// ── 5. Return: 2 keyboards from Sharma ────────────────────────────────────────
await post('/sales-flow/credit-notes', {
  partyId: C.C001.id, sinvId: sharma.id, date: day(-4), status: 'Issued', reason: 'Goods returned — 2 damaged keyboards',
  amount: 2 * 1450 * 1.18, totalTax: 2 * 1450 * 0.18, gstType: 'cgst_sgst',
  items: [{ productName: 'Wireless Keyboard', qty: 2, unit: 'Nos', unitPrice: 1450, taxPct: 18, amount: 2900, taxAmount: 522, total: 3422 }],
}, T)

// ── 5b. Purchases: PO → GRN (stock in) → bill against the GRN; a direct bill, paid ──
const buy = (code, qty) => { const p = P[code]; return { productId: p.id, productName: p.name, qty, unit: p.unit, unitPrice: p.purchasePrice, taxPct: p.taxPct } }
const monitorsPo = [buy('P001', 15), buy('P003', 40)]
const po = await post('/purchase-flow/orders', {
  docNo: 'PO-0001', vendorId: V.V001.id, date: day(-12), status: 'Approved', items: calc(monitorsPo.map(i => ({ ...i, discountPct: 0 }))),
  ...sums(calc(monitorsPo.map(i => ({ ...i, discountPct: 0 })))), taxMode: 'exclusive', gstType: 'cgst_sgst', requester: 'Demo Admin', department: 'Stores',
}, T)
const grn = await post('/purchase-flow/grns', {
  vendorId: V.V001.id, pfPoId: po.id, date: day(-9), status: 'Received', items: monitorsPo, taxMode: 'exclusive', gstType: 'cgst_sgst', receiver: 'Stores',
}, T)
await post('/purchase-flow/invoices', {
  vendorId: V.V001.id, grnId: grn.id, date: day(-8), status: 'Posted', items: monitorsPo, taxMode: 'exclusive', gstType: 'cgst_sgst',
  notes: `Against ${po.docNo} / ${grn.docNo}`,
}, T)
await post('/purchase-flow/invoices', {
  vendorId: V.V002.id, date: day(-18), status: 'Paid', items: [buy('P002', 20), buy('P005', 4)], taxMode: 'exclusive', gstType: 'cgst_sgst',
}, T)

// ── 5c. A counter sale on the POS (order + paid invoice + stock in one go) ─────
// The register takes a sale only in an open shift: open the drawer, sell, close it (UPI → the cash is as it opened)
const shift = await post('/pos/sessions', { openingBalance: 2000, notes: 'Demo shift' }, T)
const posLines = [P.P003, P.P004].map(p => ({
  productId: p.id, productCode: p.code, productName: p.name, unit: p.unit, qty: 1, unitPrice: p.sellingPrice,
  discountPct: 0, taxPct: p.taxPct, discountAmount: 0, taxAmount: p.sellingPrice * p.taxPct / 100, total: p.sellingPrice * (1 + p.taxPct / 100),
}))
await post('/pos/orders', {
  items: posLines, subtotal: posLines.reduce((s, l) => s + l.unitPrice, 0), totalDiscount: 0,
  totalTax: posLines.reduce((s, l) => s + l.taxAmount, 0), grandTotal: posLines.reduce((s, l) => s + l.total, 0),
  amountPaid: posLines.reduce((s, l) => s + l.total, 0), paymentMethod: 'UPI', customerName: 'Walk-in Customer', gstType: 'cgst_sgst',
}, T)
await put(`/pos/sessions/${shift.id}/close`, { closingBalance: 2000, notes: 'Demo shift' }, T)

// ── 6. Open pipeline ──────────────────────────────────────────────────────────
const cafeItems = calc([line('P002', 6), line('S001', 1)])
const { grandTotal: cafeTotal, ...cafeSums } = sums(cafeItems)   // proforma maps grand_total ↔ amount
await post('/sales-flow/proforma', {
  docNo: 'PI-0001', date: day(-2), partyId: C.C003.id, status: 'Sent', items: cafeItems, ...cafeSums,
  amount: cafeTotal, taxMode: 'exclusive', gstType: 'cgst_sgst', notes: 'Advance payment requested',
}, T)
const delhiItems = calc([line('P005', 4, 10), line('P004', 8)])
await post('/sales-flow/proposals', {
  proposalNo: 'SP-0002', date: day(-3), validUntil: day(27), customerId: C.C004.id, subject: 'Standing desks for new Delhi office',
  status: 'Sent', items: delhiItems, ...sums(delhiItems), email: C.C004.email,
}, T)

// ── CRM extension: installed, with a small live pipeline ─────────────────────
// Only the platform administrator installs extensions (the demo Admin can't): the seed, run by the platform, adds it
await tdb.query(`INSERT INTO extension_installs (tenant_id, key) VALUES ($1, 'crm') ON CONFLICT (tenant_id, key) DO NOTHING`, [tid])
await put('/config/flags/crm', { enabled: true }, T)
const L = {}
for (const l of [
  { name: 'Anita Desai',    company: 'Coastal Foods Pvt Ltd',   email: 'anita@coastalfoods.example',  phone: '+91 98400 12345', source: 'Website',   status: 'Qualified', assignedTo: 'Demo Admin' },
  { name: 'Vikram Nair',    company: 'Nair Hospitality',        email: 'vikram@nairhotels.example',   phone: '+91 98450 22110', source: 'Referral',  status: 'Contacted', assignedTo: 'Demo Admin' },
  { name: 'Farah Khan',     company: 'Skyline Interiors',       email: 'farah@skyline.example',    phone: '+91 99300 44551', source: 'LinkedIn',  status: 'New',       assignedTo: 'Demo Admin' },
  { name: 'Suresh Babu',    company: 'Babu & Sons Traders',     email: '',                       phone: '+91 94440 77812', source: 'Walk-in',   status: 'New',       assignedTo: '' },
  { name: 'Meera Pillai',   company: 'Pillai Clinics',          email: 'meera@pillaiclinics.example', phone: '+91 98940 61234', source: 'Event',     status: 'Unqualified', assignedTo: 'Demo Admin', notes: 'Budget next financial year' },
]) L[l.name] = await post('/crm/leads', l, T)
const conv = await post(`/crm/leads/${L['Anita Desai'].id}/convert`, { createDeal: true, dealTitle: 'Coastal Foods – 6-outlet POS rollout', value: 185000 }, T)
await put(`/crm/deals/${conv.deal.id}`, { priority: 'Hot', expectedCloseDate: day(5), description: 'POS for 6 outlets: billing counters, receipt printers and stock sync with the central store.' }, T)
const D = { coastal: conv.deal }
for (const [key, d] of [
  ['nair',    { title: 'Nair Hospitality – office furniture', contactName: 'Vikram Nair', company: 'Nair Hospitality', value: 420000, stage: 'Proposal', probability: 50, expectedCloseDate: day(20), assignedTo: 'Demo Admin', priority: 'High', description: '40 workstations and 6 cabins for the new corporate office.' }],
  ['metro',   { title: 'Metro Constructions – site laptops',  contactName: 'Rajesh Kumar', company: 'Metro Constructions Ltd', value: 310000, stage: 'Negotiation', probability: 75, expectedCloseDate: day(-2), assignedTo: 'Demo Admin', priority: 'Hot', description: '12 rugged laptops for site engineers, 3-year warranty.' }],
  ['bangalore', { title: 'Bangalore Tech Hub – meeting room AV', contactName: 'Arjun Rao', company: 'Bangalore Tech Hub LLP', value: 145000, stage: 'Prospecting', probability: 25, expectedCloseDate: day(30), assignedTo: 'Demo Admin', priority: 'Low' }],
  ['green',   { title: 'Green Leaf Cafe – second outlet',     contactName: 'Lakshmi', company: 'Green Leaf Cafe', value: 95000, stage: 'Closed Won', probability: 100, expectedCloseDate: day(-5), assignedTo: 'Demo Admin', priority: 'Medium' }],
  ['skyline', { title: 'Skyline Interiors – showroom chairs', contactName: 'Farah Khan', company: 'Skyline Interiors', value: 60000, stage: 'Closed Lost', probability: 0, expectedCloseDate: day(-12), assignedTo: 'Demo Admin', priority: 'Low', lostReason: 'Price too high' }],
]) D[key] = await post('/crm/deals', d, T)
// The won deal belongs to an existing customer
await post(`/crm/deals/${D.green.id}/customer`, { customerId: C.C003.id }, T)
for (const c of [
  { name: 'Rajesh Kumar', company: 'Metro Constructions Ltd', position: 'Procurement Manager', email: 'purchase@metrocon.example', phone: '+91 98410 11111', source: 'Referral', tags: ['Key account'] },
  { name: 'Vikram Nair',  company: 'Nair Hospitality', position: 'Director', email: 'vikram@nairhotels.example', phone: '+91 98450 22110', source: 'Referral', tags: ['Decision maker'] },
]) await post('/crm/contacts', c, T)
for (const a of [
  { type: 'Call',    subject: 'Confirm outlet count with Anita',        relatedTo: 'Anita Desai',  dueDate: day(1),  createdBy: 'Demo Admin' },
  { type: 'Meeting', subject: 'Furniture walkthrough at Nair Hospitality', relatedTo: 'Vikram Nair', dueDate: day(3), createdBy: 'Demo Admin', description: 'Bring catalogue and sample chair' },
  { type: 'Email',   subject: 'Send revised laptop quote to Metro',      relatedTo: 'Rajesh Kumar', dueDate: day(-1), createdBy: 'Demo Admin' },
  { type: 'Task',    subject: 'Call back Suresh (walk-in enquiry)',      relatedTo: 'Suresh Babu',  dueDate: day(0),  createdBy: 'Demo Admin' },
  { type: 'Note',    subject: 'Wants delivery before the Pongal opening', relatedTo: 'Anita Desai', createdBy: 'Demo Admin', done: true, dealId: D.coastal.id, description: 'All 6 outlets must go live together. Asked for an on-site training day.' },
  { type: 'Call',    subject: 'Pricing discussion with Rajesh',           relatedTo: 'Rajesh Kumar', createdBy: 'Demo Admin', done: true, dealId: D.metro.id, description: 'Agreed 4% discount if PO is raised this month.' },
  { type: 'Meeting', subject: 'Final negotiation at Metro site office',  relatedTo: 'Rajesh Kumar', dueDate: day(2), createdBy: 'Demo Admin', dealId: D.metro.id },
]) await post('/crm/activities', a, T)

// Lead capture: a few connected channels, and leads that arrived through them
const pub = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => { if (!r.ok) throw new Error(`lead capture → ${r.status} ${JSON.stringify(await r.json().catch(() => ({})))}`) })
// Lead channels are set-up, kept when business data is deleted — use the one already there
const haveChannels = await fetch(API + '/crm/channels', { headers: { authorization: `Bearer ${T}` } }).then(r => r.ok ? r.json() : []).catch(() => [])
const channel = async (body) => haveChannels.find(c => c.name === body.name && c.kind === body.kind) ?? post('/crm/channels', body, T)
const chMeta = await channel({ name: 'Facebook & Instagram – Diwali offers', kind: 'meta', assignTo: 'Demo Admin' })
const chGoogle = await channel({ name: 'Google Ads – Billing software search', kind: 'google', assignTo: 'Demo Admin', campaignNames: [{ id: '20231', name: 'Billing software – Search' }] })
const chWeb = await channel({ name: 'Website enquiry form', kind: 'website', assignTo: 'Demo Admin', autoTask: false, defaultCampaign: 'Website enquiries' })
const metaLead = (id, platform, campaign, ad, fields) => pub(chMeta.endpoint, { object: 'page', entry: [{ id: '1', changes: [{ field: 'leadgen', value: {
  leadgen_id: id, platform, campaign_name: campaign, ad_name: ad, field_data: Object.entries(fields).map(([name, v]) => ({ name, values: [v] })) } }] }] })
await metaLead('DEMO-FB-1', 'fb', 'Diwali – Retail billing', 'Video – 30s', { full_name: 'Ramesh Pandian', phone_number: '+91 98940 12001', email: 'ramesh@pandianstores.example', company_name: 'Pandian Stores', 'how_many_outlets?': '3' })
await metaLead('DEMO-IG-1', 'ig', 'Diwali – Retail billing', 'Reel – Festive', { full_name: 'Divya Menon', phone_number: '+91 97450 22002', email: 'divya@menonboutique.example', company_name: 'Menon Boutique', 'how_many_outlets?': '1' })
await metaLead('DEMO-IG-2', 'ig', 'Instagram – Salon POS', 'Carousel – Features', { full_name: 'Karthik Raj', phone_number: '+91 99620 33003', company_name: 'Style Studio Salon' })
await pub(chGoogle.endpoint, { lead_id: 'DEMO-G-1', campaign_id: 20231, google_key: chGoogle.googleKey, user_column_data: [
  { column_id: 'FULL_NAME', string_value: 'Sanjay Gupta' }, { column_id: 'EMAIL', string_value: 'sanjay@guptadistributors.example' },
  { column_id: 'PHONE_NUMBER', string_value: '+91 98111 44004' }, { column_id: 'COMPANY_NAME', string_value: 'Gupta Distributors' }] })
await pub(chWeb.endpoint, { name: 'Lakshmi Narayanan', email: 'lakshmi@lnfoods.example', phone: '+91 94440 55005', company: 'LN Foods', message: 'Need GST billing with stock for 2 godowns', utm_source: 'newsletter', utm_campaign: 'December newsletter' })
await pub(chWeb.endpoint, { name: 'Divya M', phone: '97450-22002', message: 'Can you call after 5 pm?' })   // same person as the Instagram lead → merged

// HRMS & Payroll: employees, leave, attendance and three months of payroll (scripts/seed-hr-demo.mjs)
await seedHr({ api: API, token: T })

// Manufacturing / MRP: a furniture workshop — BOMs, routing, work orders and a plan (scripts/seed-mfg-demo.mjs)
await seedMfg({ api: API, token: T })

// POS: today's register — two shifts, 16 bills, 8 of them split between payment methods (scripts/seed-pos-demo.mjs)
await seedPos({ api: API, token: T })

// ── Summary ───────────────────────────────────────────────────────────────────
const q = async (sql) => (await tdb.query(sql)).rows
console.log('\nPurchase invoices:'); console.table(await q(`SELECT pinv_no, status, date::text, grand_total::float FROM purchase_invoices ORDER BY id`))
console.log('\nInvoices:'); console.table(await q(`SELECT sinv_no, status, date::text, due_date::text, grand_total::float FROM sales_invoices ORDER BY id`))
console.log('Stock:'); console.table(await q(`SELECT code, name, type, stock_qty::float FROM products ORDER BY code`))
const tb = (await q(`SELECT SUM(debit)::float dr, SUM(credit)::float cr FROM ledger_entries`))[0]
console.log('Trial balance DR/CR:', tb.dr, tb.cr)
console.log('Ledger by account:'); console.table(await q(`SELECT l.coa_code, a.name, SUM(l.debit)::float dr, SUM(l.credit)::float cr FROM ledger_entries l JOIN coa_accounts a ON a.code = l.coa_code GROUP BY 1,2 ORDER BY 1`))
await tdb.end()
// Don't write the production password into deploy logs
console.log(`\nLogin: ${EMAIL} / ${PROD ? '(SEED_DEMO_PASSWORD)' : PASSWORD}`)
