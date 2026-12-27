/**
 * POS demo data, through the live API (plain JS — runs in the production image too).
 *   node --env-file=.env scripts/seed-pos-demo.mjs     add today's register sales to the demo organisation
 * Also called at the end of scripts/seed-demo.mjs.
 *
 * Two shifts today: a morning shift (closed, the drawer counted to the rupee) and the current shift (left open).
 * 16 bills: cash with change, UPI, card, line and bill discounts, named customers, one voided bill, and 8 split
 * bills covering every pair of methods (Cash + UPI, Card + Cash, UPI + Card …) — so the POS dashboard's payment
 * mix, the shift summaries and the receipts all have split payments to show.
 * The server prices every line and settles every payment; nothing here is trusted beyond product, qty and discount.
 *
 * Environment: SEED_API (default http://localhost:5000/api), SEED_DEMO_EMAIL, SEED_DEMO_PASSWORD
 */
const API = process.env.SEED_API ?? 'http://localhost:5000/api'

/** product code, qty, line discount % */
const MORNING = [
  { lines: [['P003', 2]], pay: 'Cash', tender: true },
  { lines: [['P004', 1], ['P003', 1]], pay: 'UPI' },
  { lines: [['P002', 2, 5]], pay: 'Card' },
  { lines: [['P001', 1]], pay: 'Card', split: ['UPI', 4750] },
  { lines: [['P003', 3], ['P004', 2]], pay: 'Cash', split: ['UPI', 2000] },
  { lines: [['S001', 1], ['P004', 1]], pay: 'UPI', split: ['Card', 1000], customer: 'C003' },
  { lines: [['P005', 1]], pay: 'Card', split: ['Cash', 2000], orderDisc: 1010, customer: 'C001' },
  { lines: [['P003', 1]], pay: 'Cash' },
]
const NOW = [
  { lines: [['P002', 1]], pay: 'Cash', tender: true },
  { lines: [['P001', 1, 10]], pay: 'UPI', split: ['Cash', 1500] },
  { lines: [['P004', 3]], pay: 'Card' },
  { lines: [['P003', 2], ['P002', 1]], pay: 'Cash', split: ['Card', 3000], customer: 'C001' },
  { lines: [['P001', 2]], pay: 'UPI' },
  { lines: [['P004', 1]], pay: 'Cash', void: true },
  { lines: [['P003', 4, 5]], pay: 'Card', split: ['UPI', 1200], orderDisc: 200 },
  { lines: [['S001', 2]], pay: 'Cash', split: ['UPI', 500], customer: 'C011' },
]

export async function seedPos({ api = API, token, log = console.log }) {
  const call = async (method, path, body) => {
    const r = await fetch(api + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await r.text(); let j; try { j = JSON.parse(text) } catch { j = text }
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${j?.error ?? text}`)
    return j
  }
  const products = await call('GET', '/products')
  const customers = await call('GET', '/customers')
  const P = Object.fromEntries(products.map(p => [p.code, p]))
  const C = Object.fromEntries(customers.map(c => [c.code, c]))
  const missing = [...MORNING, ...NOW].flatMap(b => b.lines.map(([code]) => code)).filter(code => !P[code])
  if (missing.length) { log(`POS: products ${[...new Set(missing)].join(', ')} not found — skipped (run the demo seed first)`); return }

  // What the server will charge (same rounding as routes/pos.ts) — only used for the cash handed over
  const r2 = n => Math.round(n * 100) / 100
  const estimate = b => r2(b.lines.reduce((s, [code, qty, disc = 0]) => {
    const p = P[code], base = qty * Number(p.sellingPrice), d = base * disc / 100
    return s + r2(base - d + (base - d) * Number(p.taxPct) / 100)
  }, 0) - (b.orderDisc ?? 0))

  const sell = async (b) => {
    const total = estimate(b)
    const order = await call('POST', '/pos/orders', {
      items: b.lines.map(([code, qty, disc = 0]) => ({ productId: P[code].id, qty, discountPct: disc, unitPrice: Number(P[code].sellingPrice), taxPct: Number(P[code].taxPct) })),
      orderDiscountAmt: b.orderDisc ?? 0,
      paymentMethod: b.pay,
      // Cash handed over: the next ₹500 note above the bill, so there is change to give
      amountPaid: b.pay === 'Cash' && !b.split ? (b.tender ? Math.ceil((total + 1) / 500) * 500 : total) : total,
      splitPayment: b.split ? `${b.split[0]}: ₹${b.split[1].toFixed(2)}` : undefined,
      customerId: b.customer ? C[b.customer]?.id ?? null : null,
      gstType: 'cgst_sgst',
      note: b.void ? 'Customer changed their mind' : undefined,
    })
    if (b.void) await call('PATCH', `/pos/orders/${order.id}/void`)
    return order
  }

  // Morning: the shift already open (or a new one), sold, then counted and closed
  const sessions = await call('GET', '/pos/sessions')
  const me = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).userId
  let morning = sessions.find(s => s.status === 'Open' && s.cashierId === me)
  if (!morning) morning = await call('POST', '/pos/sessions', { openingBalance: 3000, notes: 'Morning shift' })
  const sold = []
  for (const b of MORNING) sold.push(await sell(b))
  const sum = await call('GET', `/pos/sessions/${morning.id}/summary`)
  await call('PUT', `/pos/sessions/${morning.id}/close`, { closingBalance: sum.expected, notes: 'Morning shift — drawer counted, matches' })

  // Now: a new shift, left open
  await call('POST', '/pos/sessions', { openingBalance: 2000, notes: 'Evening shift' })
  for (const b of NOW) sold.push(await sell(b))

  const splits = [...MORNING, ...NOW].filter(b => b.split).length
  log(`POS: ${sold.length} bills (${splits} split, 1 voided) in 2 shifts — morning closed at ₹${Number(sum.expected).toFixed(2)} cash, evening open`)
}

// Run on its own: sign in as the demo login and seed
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/').replace(/^(?!\/)/, '/')}`) {
  const email = (process.env.SEED_DEMO_EMAIL ?? 'demo@freerp.io').toLowerCase()
  const password = process.env.SEED_DEMO_PASSWORD ?? (process.env.NODE_ENV === 'production' ? null : 'Demo@123')
  if (!password) throw new Error('Set SEED_DEMO_PASSWORD')
  const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`Sign in as ${email} → ${r.status} ${j.error ?? ''}`)
  await seedPos({ token: j.token })
}
