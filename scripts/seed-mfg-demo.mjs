/**
 * Manufacturing / MRP demo data — a furniture workshop — through the live API (plain JS).
 *   node scripts/seed-mfg-demo.mjs        seed the demo organisation (skips if it already has BOMs)
 * Also called at the end of scripts/seed-demo.mjs.
 *
 * Creates: raw materials (with opening stock and reorder levels), a seat-cushion sub-assembly,
 * three finished products, five work centres, BOMs with routing, work orders in every stage
 * (two completed last month and posted to accounts, one in progress, one released) and an accepted
 * customer order that the MRP plan turns into make / buy suggestions.
 * Back-dated posting is switched on only while last month's production is posted, then restored.
 * Environment: SEED_API (default http://localhost:5000/api), SEED_DEMO_EMAIL, SEED_DEMO_PASSWORD
 */
const API = process.env.SEED_API ?? 'http://localhost:5000/api'
const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const dayOf = (monthOffset, d) => { const x = new Date(); x.setDate(1); x.setMonth(x.getMonth() + monthOffset); x.setDate(d); return ymd(x) }
const today = () => ymd(new Date())

export async function seedMfg({ api = API, token, log = console.log }) {
  const call = async (method, path, body) => {
    const r = await fetch(api + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await r.text(); let j; try { j = JSON.parse(text) } catch { j = text }
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${j?.error ?? text}`)
    return j
  }
  await call('PUT', '/config/flags/mrp', { enabled: true })
  if ((await call('GET', '/mfg/boms')).length) { log('Manufacturing: BOMs already there — skipped'); return }

  // ── Products ──
  const cats = await call('GET', '/products/categories').catch(() => [])
  let rawCat = cats.find(c => c.name === 'Raw Materials')?.id
  if (!rawCat) rawCat = (await call('POST', '/products/categories', { name: 'Raw Materials', color: '#a16207' })).id
  const furnCat = cats.find(c => c.name === 'Furniture')?.id ?? null
  const existing = await call('GET', '/products')
  const P = {}
  const product = async (p) => {
    const have = existing.find(x => x.code === p.code)
    P[p.code] = have ?? await call('POST', '/products', { status: 'Active', taxPct: 18, ...p })
  }
  for (const p of [
    { code: 'RM001', name: 'Plywood 18mm (8×4 sheet)',      unit: 'Sheet', purchasePrice: 2450, hsn: '4412', stockQty: 30,  reorderLevel: 15 },
    { code: 'RM002', name: 'Decorative Laminate 1mm',       unit: 'Sheet', purchasePrice: 1150, hsn: '4823', stockQty: 40,  reorderLevel: 20 },
    { code: 'RM003', name: 'PVC Edge Band Tape 22mm',       unit: 'Mtr',   purchasePrice: 18,   hsn: '3920', stockQty: 400, reorderLevel: 150 },
    { code: 'RM004', name: 'Soft-close Hinge',              unit: 'Nos',   purchasePrice: 85,   hsn: '8302', stockQty: 24,  reorderLevel: 30 },
    { code: 'RM005', name: 'Telescopic Drawer Channel (pair)', unit: 'Set', purchasePrice: 220, hsn: '8302', stockQty: 30,  reorderLevel: 12 },
    { code: 'RM006', name: 'Wood Screws (box of 100)',      unit: 'Box',   purchasePrice: 160,  hsn: '7318', stockQty: 18,  reorderLevel: 6 },
    { code: 'RM007', name: 'HR Foam 50mm (sheet)',          unit: 'Sheet', purchasePrice: 1600, hsn: '3921', stockQty: 4,   reorderLevel: 4 },
    { code: 'RM008', name: 'Upholstery Fabric (grey)',      unit: 'Mtr',   purchasePrice: 320,  hsn: '5407', stockQty: 12,  reorderLevel: 20 },
    { code: 'RM009', name: 'Powder-coated Steel Chair Frame', unit: 'Nos', purchasePrice: 1450, hsn: '9401', stockQty: 30,  reorderLevel: 10 },
    { code: 'RM010', name: 'Wood Adhesive',                 unit: 'Kg',    purchasePrice: 380,  hsn: '3506', stockQty: 25,  reorderLevel: 8 },
    { code: 'RM011', name: 'PU Lacquer (matt)',             unit: 'Ltr',   purchasePrice: 650,  hsn: '3208', stockQty: 20,  reorderLevel: 8 },
    { code: 'RM012', name: 'Wood Offcuts & Chips',          unit: 'Kg',    purchasePrice: 6,    hsn: '4401', stockQty: 0,   reorderLevel: 0 },
  ]) await product({ ...p, type: 'Raw Material', categoryId: rawCat, sellingPrice: 0 })
  await product({ code: 'SA001', name: 'Seat Cushion Assembly', type: 'Finished Goods', unit: 'Nos', purchasePrice: 0, sellingPrice: 0, hsn: '9401', stockQty: 0, reorderLevel: 0, categoryId: rawCat })
  for (const p of [
    { code: 'FG001', name: 'Executive Office Table 5ft', unit: 'Nos', sellingPrice: 18500, hsn: '9403', reorderLevel: 2 },
    { code: 'FG002', name: 'Storage Cabinet 3-door',     unit: 'Nos', sellingPrice: 14500, hsn: '9403', reorderLevel: 2 },
    { code: 'FG003', name: 'Upholstered Visitor Chair',  unit: 'Nos', sellingPrice: 5200,  hsn: '9401', reorderLevel: 6 },
  ]) await product({ ...p, type: 'Finished Goods', categoryId: furnCat, purchasePrice: 0, stockQty: 0 })

  // ── Work centres ──
  const W = {}
  for (const w of [
    { code: 'CUT', name: 'Panel Saw & Cutting', kind: 'Machine', costPerHour: 450 },
    { code: 'EDGE', name: 'Edge Banding Machine', kind: 'Machine', costPerHour: 350 },
    { code: 'ASSY', name: 'Assembly Bench', kind: 'Labour', costPerHour: 250 },
    { code: 'UPH', name: 'Upholstery Bay', kind: 'Labour', costPerHour: 300 },
    { code: 'FIN', name: 'Finishing & Polish Booth', kind: 'Line', costPerHour: 280 },
  ]) W[w.code] = await call('POST', '/mfg/work-centres', { ...w, hoursPerDay: 8 })

  // ── BOMs with routing ──
  const c = (code, qty, scrapPct = 0) => ({ kind: 'component', productId: P[code].id, qty, scrapPct })
  const by = (code, qty) => ({ kind: 'byproduct', productId: P[code].id, qty })
  const op = (seq, name, wc, setupHours, hoursPerUnit) => ({ seq, name, workCentreId: W[wc].id, setupHours, hoursPerUnit })
  const B = {}
  B.SA001 = await call('POST', '/mfg/boms', { productId: P.SA001.id, outputQty: 1, overheadPct: 5, notes: 'Foam cushion with fabric cover on a ply base',
    lines: [c('RM007', 0.25, 5), c('RM008', 0.9, 8), c('RM001', 0.08), c('RM010', 0.1)], operations: [op(10, 'Cut foam & fabric, upholster', 'UPH', 0.2, 0.5)] })
  B.FG001 = await call('POST', '/mfg/boms', { productId: P.FG001.id, outputQty: 1, overheadPct: 10, notes: '5ft x 2.5ft top, modesty panel, 3-drawer pedestal',
    lines: [c('RM001', 1.25, 8), c('RM002', 1.5, 5), c('RM003', 14, 10), c('RM005', 3), c('RM004', 2), c('RM006', 0.3), c('RM010', 0.4), c('RM011', 0.5), by('RM012', 3)],
    operations: [op(10, 'Panel cutting', 'CUT', 0.5, 0.6), op(20, 'Edge banding', 'EDGE', 0.25, 0.4), op(30, 'Assembly & hardware', 'ASSY', 0, 1.5), op(40, 'Lacquer finish', 'FIN', 0.25, 0.8)] })
  B.FG002 = await call('POST', '/mfg/boms', { productId: P.FG002.id, outputQty: 1, overheadPct: 10, notes: '6ft x 3ft, 3 doors, 4 shelves',
    lines: [c('RM001', 1.5, 8), c('RM002', 2, 5), c('RM003', 20, 10), c('RM004', 6), c('RM006', 0.4), c('RM010', 0.5), c('RM011', 0.6), by('RM012', 4)],
    operations: [op(10, 'Panel cutting', 'CUT', 0.5, 0.75), op(20, 'Edge banding', 'EDGE', 0.25, 0.5), op(30, 'Assembly & door fitting', 'ASSY', 0, 2), op(40, 'Lacquer finish', 'FIN', 0.25, 1)] })
  B.FG003 = await call('POST', '/mfg/boms', { productId: P.FG003.id, outputQty: 1, overheadPct: 8, notes: 'Steel frame with upholstered seat and back',
    lines: [c('RM009', 1), c('SA001', 1), c('RM006', 0.1)], operations: [op(10, 'Fit cushion to frame', 'ASSY', 0, 0.6)] })

  // ── Work orders ──
  const cfg = await call('GET', '/config')
  const restore = cfg?.backDatedEntries === false
  if (restore) await call('PUT', '/config', { ...cfg, backDatedEntries: true })
  const done = []
  try {
    // Last month: tables and cushions made and posted
    const wo1 = await call('POST', '/mfg/work-orders', { productId: P.FG001.id, qty: 10, plannedStart: dayOf(-1, 3), plannedEnd: dayOf(-1, 14), priority: 'High', reference: 'Showroom stock' })
    await call('POST', `/mfg/work-orders/${wo1.id}/release`)
    await call('POST', `/mfg/work-orders/${wo1.id}/issue`, { date: dayOf(-1, 4) })
    const d1 = await call('GET', `/mfg/work-orders/${wo1.id}`)
    const actual = { 'Panel cutting': 6.8, 'Edge banding': 4.5, 'Assembly & hardware': 16, 'Lacquer finish': 8.5 }
    for (const o of d1.operations) await call('PUT', `/mfg/operations/${o.id}`, { status: 'Done', actualHours: actual[o.name] ?? o.plannedHours, operator: o.name === 'Assembly & hardware' ? 'Murugan' : 'Selvam' })
    const lam = d1.materials.find(m => m.productId === P.RM002.id)
    await call('POST', `/mfg/work-orders/${wo1.id}/complete`, { date: dayOf(-1, 15), qtyGood: 10, qtyRejected: 0, returns: lam ? [{ materialId: lam.id, qty: 0.5 }] : [] })
    done.push(d1.woNo)

    const wo2 = await call('POST', '/mfg/work-orders', { productId: P.SA001.id, qty: 12, plannedStart: dayOf(-1, 10), plannedEnd: dayOf(-1, 16), reference: 'For visitor chairs' })
    await call('POST', `/mfg/work-orders/${wo2.id}/issue`, { date: dayOf(-1, 11) })
    const d2 = await call('GET', `/mfg/work-orders/${wo2.id}`)
    for (const o of d2.operations) await call('PUT', `/mfg/operations/${o.id}`, { status: 'Done', actualHours: 6.5, operator: 'Lakshmi' })
    await call('POST', `/mfg/work-orders/${wo2.id}/complete`, { date: dayOf(-1, 17), qtyGood: 11, qtyRejected: 1 })
    done.push(d2.woNo)
  } finally {
    if (restore) await call('PUT', '/config', { ...(await call('GET', '/config')), backDatedEntries: false })
  }
  // This month: chairs in progress (materials issued, cushion fitting half done), cabinets released
  const wo3 = await call('POST', '/mfg/work-orders', { productId: P.FG003.id, qty: 10, plannedStart: today(), plannedEnd: dayOf(0, 28), reference: 'Visitor chairs' })
  await call('POST', `/mfg/work-orders/${wo3.id}/issue`, { date: today() })
  const d3 = await call('GET', `/mfg/work-orders/${wo3.id}`)
  if (d3.operations[0]) await call('PUT', `/mfg/operations/${d3.operations[0].id}`, { status: 'In Progress', actualHours: 3, operator: 'Murugan' })
  const wo4 = await call('POST', '/mfg/work-orders', { productId: P.FG002.id, qty: 4, plannedStart: dayOf(0, 20), plannedEnd: dayOf(0, 27), priority: 'Normal', reference: 'Branch office cabinets' })
  await call('POST', `/mfg/work-orders/${wo4.id}/release`)

  // ── A confirmed customer order that drives the plan ──
  const customers = await call('GET', '/customers')
  const cust = customers.find(x => /coastal|metro|tech/i.test(x.name)) ?? customers[0]
  if (cust) {
    const items = [['FG001', 8], ['FG003', 24], ['FG002', 3]].map(([code, qty], i) => {
      const p = P[code]; const amount = qty * Number(p.sellingPrice), tax = amount * 0.18
      return { id: i + 1, productId: p.id, productName: p.name, description: p.name, qty, unit: p.unit, unitPrice: Number(p.sellingPrice), discountPct: 0, taxPct: 18, amount, discountAmount: 0, taxAmount: tax, total: amount + tax }
    })
    const sum = k => items.reduce((s, i) => s + i[k], 0)
    await call('POST', '/sales-flow/proposals', { date: today(), validUntil: dayOf(1, 10), customerId: cust.id, subject: 'Office furniture — new branch fit-out', status: 'Accepted',
      items, subtotal: sum('amount'), totalDiscount: 0, totalTax: sum('taxAmount'), grandTotal: sum('total'), email: cust.email ?? '', terms: 'Delivery within 4 weeks of order. 50% advance.' })
  }
  const plan = await call('GET', '/mfg/planning')
  log(`Manufacturing: 14 materials, 4 BOMs, 5 work centres, work orders ${done.join(', ')} completed + 1 in progress + 1 released; plan suggests ${plan.filter(r => r.action === 'make' && r.suggested > 0).length} to make, ${plan.filter(r => r.action === 'buy' && r.suggested > 0).length} to buy`)
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/').replace(/^(?!\/)/, '/')}`) {
  const email = (process.env.SEED_DEMO_EMAIL ?? 'demo@freerp.io').toLowerCase()
  const password = process.env.SEED_DEMO_PASSWORD ?? (process.env.NODE_ENV === 'production' ? null : 'Demo@123')
  if (!password) throw new Error('Set SEED_DEMO_PASSWORD')
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`Login failed: ${j.error ?? r.status}`)
  await seedMfg({ token: j.token })
}
