/**
 * Quick GRN — receive goods from a vendor on one phone-friendly page (/quick-grn, opened from the
 * topbar Quick Access menu). It saves a real GRN through the purchase API, so the goods go into stock
 * (Purchase Receipt movements) exactly as a GRN made on the Purchases page.
 *
 * Pick the vendor → optionally load one of their open purchase orders (what is still due on it) →
 * scan or search products → adjust quantities and costs → Receive into stock.
 * Against a purchase order the GRN is "Partial" when less than is due arrives, else "Received".
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, CalendarDays, ChevronRight, ClipboardList, Minus, PackageCheck, PackageOpen, Plus, ScanLine, Search, Trash2, Truck, UserPlus, X } from 'lucide-react'
import { api, decodeJwt, getToken } from '../../services/api'
import { defaultBranch, loadBranchScope } from '../../services/branchScope'
import { localToday } from '../../services/dates'
import { newProductsNote } from '../../services/newProducts'
import type { Branch, Product } from '../../types'
import './QuickGrnPage.css'
import { QuickCustomerDialog } from '../shared/QuickCustomer'
import { useQuickProduct } from '../shared/QuickProduct'
import { qtyProps } from '../../services/units'
import { UnitSelect } from '../shared/UnitSelect'

type Vendor = { id: number; code?: string; name: string; status?: string; deletedAt?: string | null }
type DocItem = { productId?: number | null; productName: string; qty: number; unit?: string; unitPrice?: number; taxPct?: number }
type PoDoc = { id: number; docNo: string; vendorId: number; status: string; date: string; items: DocItem[]; deletedAt?: string | null }
type GrnDoc = { id: number; docNo: string; pfPoId?: number | null; status: string; items: DocItem[]; deletedAt?: string | null }

type Line = {
  key: number
  productId: number
  name: string
  code: string
  unit: string
  qty: number
  cost: number
  taxPct: number
  /** Still due on the loaded purchase order (before this GRN) */
  due?: number
}

const OPEN_PO = ['Approved', 'Sent']
const RECEIVED = ['Received', 'Partial']
const inr = (n: number) => '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const qtyFmt = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })
const norm = (s: string) => s.trim().toLowerCase()
const prettyDate = (d: string) => { const t = new Date(`${d}T00:00:00`); return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) }

/** Initials on a colour picked from the name — vendors and products are easier to tell apart at a glance */
function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const words = name.trim().split(/\s+/)
  const initials = ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? words[0]?.[1] ?? '')).toUpperCase()
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360
  return <span className="qg-avatar" style={{ width: size, height: size, '--qg-hue': h } as React.CSSProperties} aria-hidden>{initials}</span>
}

/** Numbered step heading; shows a tick once the step is complete */
function Step({ n, title, done, aside }: { n: number; title: string; done?: boolean; aside?: React.ReactNode }) {
  return (
    <div className="qg-step">
      <span className={`qg-step-n${done ? ' done' : ''}`}>{done ? <Check size={14} strokeWidth={3}/> : n}</span>
      <h2>{title}</h2>
      {aside && <span className="qg-step-aside">{aside}</span>}
    </div>
  )
}

function Progress({ value, max, tone }: { value: number; max: number; tone?: 'warn' | 'ok' }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return <span className={`qg-progress${tone ? ` ${tone}` : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><span style={{ width: `${pct}%` }}/></span>
}

export default function QuickGrnPage() {
  const me = decodeJwt<{ name?: string; email?: string }>(getToken())
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [vendors, setVendors] = useState<Vendor[]>([])
  const [orders, setOrders] = useState<PoDoc[]>([])
  const [grns, setGrns] = useState<GrnDoc[]>([])
  const [branches, setBranches] = useState<Branch[]>([])

  const [vendorId, setVendorId] = useState<number | null>(null)
  const [vendorQuery, setVendorQuery] = useState('')
  /** The vendor picker opens as soon as the page loads — the first thing to answer is who the delivery is from */
  const [pickerOpen, setPickerOpen] = useState(true)
  /** "Add new vendor" from the picker: the short form, then the new vendor is chosen */
  const [addVendor, setAddVendor] = useState<string | null>(null)
  const tenantId = decodeJwt<{ tenantId?: number }>(getToken())?.tenantId ?? 0
  const [poId, setPoId] = useState<number | null>(null)
  const [date, setDate] = useState(localToday())
  const [vendorRef, setVendorRef] = useState('')
  const [receiver, setReceiver] = useState(me?.name ?? '')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [scan, setScan] = useState('')
  const [scanMsg, setScanMsg] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [done, setDone] = useState<{ docNo: string; status: string; lines: Line[]; stock: Record<number, number>; value: number; added?: string[] } | null>(null)
  const keyRef = useRef(1)
  const scanRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    document.title = 'Receive goods'
    Promise.all([
      api.get<Product[]>('/products'),
      api.get<Vendor[]>('/vendors'),
      api.get<PoDoc[]>('/purchase-flow/orders').catch(() => [] as PoDoc[]),
      api.get<GrnDoc[]>('/purchase-flow/grns').catch(() => [] as GrnDoc[]),
      api.get<Branch[]>('/branches').catch(() => [] as Branch[]),
      // The user's branch — a branch user's GRN belongs to their own branch (defaultBranch reads it)
      loadBranchScope(),
    ]).then(([p, v, o, g, b]) => {
      setProducts(p.filter(x => !x.deletedAt && x.status === 'Active' && x.type !== 'Service'))
      setVendors(v.filter(x => !x.deletedAt && x.status !== 'Inactive'))
      setOrders(o.filter(x => !x.deletedAt)); setGrns(g.filter(x => !x.deletedAt)); setBranches(b)
    }).catch(e => setLoadError(e instanceof Error ? e.message : 'Could not load products and vendors'))
      .finally(() => setLoading(false))
  }, [])

  // Leaving with items on the page asks first
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (lines.length && !done) e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [lines.length, done])

  const vendor = vendors.find(v => v.id === vendorId) ?? null
  const productOf = (it: DocItem) => products.find(p => (it.productId && p.id === Number(it.productId)) || norm(p.name) === norm(it.productName))

  /** Per purchase order: what was ordered and what is still due, per product (due = ordered − received on its GRNs) */
  const poQty = useMemo(() => {
    const map = new Map<number, { ordered: Map<number, number>; due: Map<number, number> }>()
    for (const po of orders) {
      const ordered = new Map<number, number>()
      for (const it of po.items ?? []) { const p = productOf(it); if (p) ordered.set(p.id, (ordered.get(p.id) ?? 0) + Number(it.qty || 0)) }
      const due = new Map(ordered)
      for (const g of grns.filter(g => g.pfPoId === po.id && RECEIVED.includes(g.status))) {
        for (const it of g.items ?? []) { const p = productOf(it); if (p && due.has(p.id)) due.set(p.id, Math.max(0, due.get(p.id)! - Number(it.qty || 0))) }
      }
      map.set(po.id, { ordered, due })
    }
    return map
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, grns, products])
  const dueOf = (po: number) => poQty.get(po)?.due ?? new Map<number, number>()
  const sum = (m?: Map<number, number>) => [...(m?.values() ?? [])].reduce((s, n) => s + n, 0)

  const openOrders = useMemo(() => orders
    .filter(o => o.vendorId === vendorId && OPEN_PO.includes(o.status))
    .map(o => ({ po: o, ordered: sum(poQty.get(o.id)?.ordered), left: sum(poQty.get(o.id)?.due) }))
    .filter(x => x.left > 0)
    .sort((a, b) => b.po.date.localeCompare(a.po.date)), [orders, vendorId, poQty])

  /** Open purchase orders (with something still due) per vendor */
  const openPoCount = useMemo(() => {
    const m = new Map<number, number>()
    for (const o of orders) if (OPEN_PO.includes(o.status) && sum(poQty.get(o.id)?.due) > 0) m.set(o.vendorId, (m.get(o.vendorId) ?? 0) + 1)
    return m
  }, [orders, poQty])

  /** Every vendor matching the search — those with open purchase orders first, then A–Z */
  const vendorMatches = useMemo(() => {
    const q = norm(vendorQuery)
    return (q ? vendors.filter(v => norm(v.name).includes(q) || norm(v.code ?? '').includes(q)) : vendors)
      .slice().sort((a, b) => (openPoCount.get(b.id) ?? 0) - (openPoCount.get(a.id) ?? 0) || a.name.localeCompare(b.name))
  }, [vendors, vendorQuery, openPoCount])

  const productMatches = useMemo(() => {
    const q = norm(scan)
    if (!q) return []
    return products.filter(p => norm(p.name).includes(q) || norm(p.code).includes(q)).slice(0, 6)
  }, [products, scan])

  const pickVendor = (v: Vendor) => {
    setVendorId(v.id); setVendorQuery(''); setPickerOpen(false); setErrors(e => ({ ...e, vendor: '' }))
    if (poId && orders.find(o => o.id === poId)?.vendorId !== v.id) { setPoId(null); setLines([]) }
  }

  const loadPo = (po: PoDoc) => {
    if (poId === po.id) { setPoId(null); setLines(ls => ls.map(l => ({ ...l, due: undefined }))); return }
    const due = dueOf(po.id)
    const next: Line[] = []
    for (const it of po.items ?? []) {
      const p = productOf(it)
      const left = p ? due.get(p.id) ?? 0 : 0
      if (!p || left <= 0 || next.some(l => l.productId === p.id)) continue
      next.push({ key: keyRef.current++, productId: p.id, name: p.name, code: p.code, unit: it.unit || p.unit || 'Nos', qty: left,
        cost: Number(it.unitPrice ?? p.purchasePrice) || 0, taxPct: Number(it.taxPct ?? p.taxPct) || 0, due: left })
    }
    setPoId(po.id); setLines(next); setErrors(e => ({ ...e, items: '' }))
  }

  // Add the scanned name to Products now (with its details), then receive it
  const quickProduct = useQuickProduct(tenantId, 'Quick GRN', true)
  const addToProductsNow = (text: string) => {
    void quickProduct.onCreate?.(text)?.then(id => {
      if (!id) return
      api.get<Product>(`/products/${id}`).then(p => { setProducts(l => (l.some(x => x.id === p.id) ? l : [...l, p])); addProduct(p); setScan('') }).catch(() => {})
    })
  }
  const addProduct = (p: Product, qty = 1) => {
    setLines(ls => {
      const at = ls.findIndex(l => l.productId === p.id)
      if (at >= 0) return ls.map((l, i) => i === at ? { ...l, qty: l.qty + qty } : l)
      return [...ls, { key: keyRef.current++, productId: p.id, name: p.name, code: p.code, unit: p.unit || 'Nos', qty,
        cost: Number(p.purchasePrice) || 0, taxPct: Number(p.taxPct) || 0, due: poId ? dueOf(poId).get(p.id) : undefined }]
    })
    setScan(''); setScanMsg(`${p.name} added`); setErrors(e => ({ ...e, items: '' }))
    scanRef.current?.focus()
  }

  /** An item not in Products yet: received like any other, and added to Products when the GRN is saved as received */
  const addNewItem = (raw: string) => {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 120)
    if (!name) return
    setLines(ls => {
      const at = ls.findIndex(l => !l.productId && l.name.toLowerCase() === name.toLowerCase())
      if (at >= 0) return ls.map((l, i) => i === at ? { ...l, qty: l.qty + 1 } : l)
      return [...ls, { key: keyRef.current++, productId: 0, name, code: 'New item', unit: 'Nos', qty: 1, cost: 0, taxPct: 18 }]
    })
    setScan(''); setScanMsg(`${name} added as a new item — enter its cost`); setErrors(e => ({ ...e, items: '' }))
  }

  /** Enter in the scan box: an exact code (barcode scanners type it and press Enter), else the only match */
  const onScanEnter = () => {
    const q = norm(scan)
    if (!q) return
    const exact = products.find(p => norm(p.code) === q)
    if (exact) return addProduct(exact)
    if (productMatches.length === 1) return addProduct(productMatches[0])
    setScanMsg(productMatches.length ? 'Several products match — tap one below' : `No product matches "${scan.trim()}"`)
  }

  const setLine = (key: number, patch: Partial<Line>) => setLines(ls => ls.map(l => l.key === key ? { ...l, ...patch } : l))
  /** +/− from the latest quantity, so quick repeated taps all count */
  const bumpQty = (key: number, by: number) =>
    setLines(ls => ls.map(l => l.key === key ? { ...l, qty: Math.max(0, +(l.qty + by).toFixed(3)) } : l))
  const removeLine = (key: number) => setLines(ls => ls.filter(l => l.key !== key))

  const totals = useMemo(() => {
    const units = lines.reduce((s, l) => s + (Number(l.qty) || 0), 0)
    const subtotal = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0)
    const tax = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.cost) || 0) * (Number(l.taxPct) || 0) / 100, 0)
    return { units, subtotal, tax, value: subtotal + tax }
  }, [lines])

  /** Against a purchase order: Partial when less than what is due arrives */
  const status = useMemo(() => {
    if (!poId) return 'Received'
    for (const [pid, left] of dueOf(poId)) {
      if (left <= 0) continue
      const got = lines.find(l => l.productId === pid)?.qty ?? 0
      if (got < left) return 'Partial'
    }
    return 'Received'
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poId, poQty, lines])

  const submit = async (asDraft = false) => {
    const errs: Record<string, string> = {}
    if (!vendorId) errs.vendor = 'Choose the vendor the goods came from.'
    if (!date) errs.date = 'Enter the date the goods arrived.'
    if (!lines.length) errs.items = 'Add at least one product.'
    const badLine = lines.find(l => !(Number(l.qty) > 0) || Number(l.cost) < 0)
    if (badLine) errs.items = `${badLine.name}: quantity must be more than 0 and cost can't be negative.`
    setErrors(errs)
    if (Object.values(errs).some(Boolean)) { window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    setSaving(true); setSaveError('')
    try {
      const saved = await api.post<{ docNo: string; status: string; addedProducts?: string[] }>('/purchase-flow/grns', {
        vendorId, date, status: asDraft ? 'Draft' : status, pfPoId: poId, receiver: receiver.trim(),
        branchCode: defaultBranch(branches), taxMode: 'exclusive', gstType: 'cgst_sgst',
        notes: [vendorRef.trim() && `Vendor DC / bill: ${vendorRef.trim()}`, notes.trim()].filter(Boolean).join('\n'),
        items: lines.map(l => ({ productId: l.productId || null, productName: l.name, qty: Number(l.qty), unit: l.unit, unitPrice: Number(l.cost) || 0, taxPct: l.taxPct, discountPct: 0 })),
      })
      const fresh = await api.get<Product[]>('/products').catch(() => [] as Product[])
      const stock: Record<number, number> = {}
      for (const p of fresh) stock[p.id] = Number(p.stockQty) || 0
      newProductsNote(saved)
      setDone({ docNo: saved.docNo, status: saved.status, lines, stock, value: totals.value, added: saved.addedProducts ?? [] })
      window.scrollTo({ top: 0 })
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save the GRN')
    } finally { setSaving(false) }
  }

  const startOver = () => {
    setDone(null); setLines([]); setPoId(null); setVendorRef(''); setNotes(''); setSaveError(''); setErrors({})
    // Refresh what is still due on purchase orders
    api.get<GrnDoc[]>('/purchase-flow/grns').then(g => setGrns(g.filter(x => !x.deletedAt))).catch(() => {})
  }

  if (loading) return <div className="qg qg-center"><div className="qg-spinner" aria-label="Loading"/><p className="qg-muted">Loading vendors and products…</p></div>
  if (loadError) return <div className="qg qg-center"><p className="qg-alert">{loadError}</p></div>

  // ── Saved ──────────────────────────────────────────────────────────────────
  if (done) {
    const received = done.status !== 'Draft'
    const units = done.lines.reduce((s, l) => s + l.qty, 0)
    return (
      <div className="qg">
        <header className="qg-hero qg-hero-done">
          <div className="qg-hero-in">
            <span className="qg-done-badge"><Check size={34} strokeWidth={3}/></span>
            <p className="qg-hero-kicker">{received ? (done.status === 'Partial' ? 'Partly received' : 'Goods received') : 'Saved as draft'}</p>
            <h1>{done.docNo}</h1>
            <p className="qg-hero-sub">{received ? `${vendor?.name ?? 'Vendor'} · in stock now` : 'Nothing has moved yet — mark it Received on the Purchases page when the goods arrive.'}</p>
          </div>
        </header>
        <main className="qg-main qg-main-lift">
          <section className="qg-card">
            <div className="qg-stats">
              <div><span>Items</span><strong>{done.lines.length}</strong></div>
              <div><span>Units</span><strong>{qtyFmt(units)}</strong></div>
              <div><span>Value</span><strong>{inr(done.value)}</strong></div>
            </div>
          </section>
          <section className="qg-card">
            <ul className="qg-done-list">
              {done.lines.map(l => (
                <li key={l.key}>
                  <Avatar name={l.name} size={36}/>
                  <div className="qg-done-name"><strong>{l.name}</strong><span>{l.code}</span></div>
                  <div className="qg-done-qty">
                    <strong>+{qtyFmt(l.qty)} {l.unit}</strong>
                    {received && done.stock[l.productId] !== undefined && <span>{qtyFmt(done.stock[l.productId])} in stock</span>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
          {!!done.added?.length && (
            <section className="qg-card qg-added">
              <strong>Added to Products</strong>
              <p>{done.added.join(', ')} — set the selling price and category in Products before selling them.</p>
            </section>
          )}
          <div className="qg-done-actions">
            <button type="button" className="qg-btn qg-btn-primary" onClick={startOver}><Plus size={18}/> Receive more goods</button>
            <a className="qg-btn" href="/purchases">Open Purchases</a>
          </div>
        </main>
      </div>
    )
  }

  // ── Form ───────────────────────────────────────────────────────────────────
  return (
    <>
    <div className="qg">
      <header className="qg-hero">
        <div className="qg-hero-top">
          <button type="button" className="qg-hero-btn" aria-label="Close" onClick={() => window.close()}><ArrowLeft size={20}/></button>
          <span className={`qg-status qg-status-${status.toLowerCase()}`}>{status}</span>
        </div>
        <div className="qg-hero-in">
          <p className="qg-hero-kicker"><PackageCheck size={15}/> Goods Received Note</p>
          <h1>Receive goods</h1>
          <p className="qg-hero-sub"><CalendarDays size={14}/> {prettyDate(date)}{receiver ? ` · ${receiver}` : ''}</p>
        </div>
      </header>

      <main className="qg-main qg-main-lift">
        {/* 1 · Vendor */}
        <section className="qg-card">
          <Step n={1} title="Vendor" done={!!vendor}/>
          {vendor ? (
            <div className="qg-chosen">
              <Avatar name={vendor.name}/>
              <div className="qg-chosen-name"><strong>{vendor.name}</strong>{vendor.code && <span>{vendor.code}</span>}</div>
              <button type="button" className="qg-link" onClick={() => setPickerOpen(true)}>Change</button>
            </div>
          ) : (
            <>
              <button type="button" className="qg-choose" onClick={() => setPickerOpen(true)}>
                <span className="qg-choose-icon"><Truck size={20}/></span>
                <span className="qg-option-text"><span>Choose vendor</span><small>Who is this delivery from?</small></span>
                <ChevronRight size={20}/>
              </button>
              {errors.vendor && <p className="qg-error">{errors.vendor}</p>}
            </>
          )}

          {vendor && openOrders.length > 0 && (
            <div className="qg-pos">
              <p className="qg-label"><ClipboardList size={14}/> Open purchase orders</p>
              <div className="qg-po-list">
                {openOrders.map(({ po, ordered, left }) => (
                  <button type="button" key={po.id} className={`qg-po${poId === po.id ? ' on' : ''}`} onClick={() => loadPo(po)} aria-pressed={poId === po.id}>
                    <span className="qg-po-head"><strong>{po.docNo}</strong>{poId === po.id ? <span className="qg-po-tick"><Check size={13} strokeWidth={3}/></span> : <span className="qg-po-cta">Load</span>}</span>
                    <span className="qg-po-meta">{prettyDate(po.date)}</span>
                    <Progress value={ordered - left} max={ordered}/>
                    <span className="qg-po-meta"><b>{qtyFmt(left)}</b> still due of {qtyFmt(ordered)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* 2 · Items */}
        <section className="qg-card">
          <Step n={2} title="Items" done={lines.length > 0} aside={lines.length > 0 && `${lines.length} added`}/>
          <div className="qg-picker">
            <label className="qg-search qg-scan">
              <ScanLine size={18}/>
              <input ref={scanRef} value={scan} onChange={e => { setScan(e.target.value); setScanMsg('') }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onScanEnter() } }}
                placeholder="Scan barcode or search product" aria-label="Scan or search product" autoComplete="off" enterKeyHint="done"/>
              {scan && <button type="button" className="qg-icon-btn" aria-label="Clear" onClick={() => setScan('')}><X size={16}/></button>}
            </label>
            {productMatches.length > 0 && (
              <ul className="qg-options" role="listbox">
                {productMatches.map(p => (
                  <li key={p.id}>
                    <button type="button" onClick={() => addProduct(p)}>
                      <Avatar name={p.name} size={34}/>
                      <span className="qg-option-text"><span>{p.name}</span><small>{p.code} · {qtyFmt(p.stockQty)} {p.unit} in stock</small></span>
                      <Plus size={18} className="qg-option-add"/>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {scan.trim().length >= 2 && productMatches.length === 0 && (
              <button type="button" className="qg-new-item" onClick={() => addNewItem(scan)}>
                <Plus size={18}/>
                <span><b>New item “{scan.trim()}”</b><small>Not in Products yet — it is added to Products when you save the GRN as received</small></span>
              </button>
            )}
            {scan.trim().length >= 2 && productMatches.length === 0 && (
              <button type="button" className="qg-new-item" onClick={() => addToProductsNow(scan.trim())}>
                <Plus size={18}/>
                <span><b>Add “{scan.trim()}” to Products now</b><small>Set its code, HSN, prices and GST first, then receive it</small></span>
              </button>
            )}
            {scanMsg && <p className="qg-toast" role="status"><Check size={14}/> {scanMsg}</p>}
            {errors.items && <p className="qg-error">{errors.items}</p>}
          </div>

          {lines.length === 0 ? (
            <div className="qg-empty-lines">
              <span className="qg-empty-icon"><PackageOpen size={28}/></span>
              <strong>No items yet</strong>
              <p>Scan a barcode or type a product name{vendor && openOrders.length ? ' — or load a purchase order above' : ''}.</p>
            </div>
          ) : (
            <ul className="qg-lines">
              {lines.map(l => {
                const short = l.due !== undefined && l.qty < l.due
                const over = l.due !== undefined && l.qty > l.due
                return (
                  <li key={l.key} className="qg-line">
                    <div className="qg-line-head">
                      <Avatar name={l.name} size={38}/>
                      <div className="qg-line-name"><strong>{l.name}</strong><span>{l.productId ? l.code : <em className="qg-new-tag">New item</em>} · {l.unit}</span></div>
                      <button type="button" className="qg-icon-btn qg-remove" aria-label={`Remove ${l.name}`} onClick={() => removeLine(l.key)}><Trash2 size={17}/></button>
                    </div>
                    <div className="qg-line-body">
                      <div className="qg-stepper" role="group" aria-label={`Quantity of ${l.name}`}>
                        <button type="button" aria-label="Less" onClick={() => bumpQty(l.key, -1)}><Minus size={18} strokeWidth={2.5}/></button>
                        <input inputMode="decimal" {...qtyProps(l.unit)} value={l.qty} onChange={e => setLine(l.key, { qty: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })} aria-label="Quantity"/>
                        <button type="button" aria-label="More" onClick={() => bumpQty(l.key, 1)}><Plus size={18} strokeWidth={2.5}/></button>
                      </div>
                      <label className="qg-cost">
                        <span>Cost / {l.unit}</span>
                        <span className="qg-cost-box"><i>₹</i><input inputMode="decimal" value={l.cost} onChange={e => setLine(l.key, { cost: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })}/></span>
                      </label>
                    </div>
                    {!l.productId && (
                      <div className="qg-new-fields">
                        <label>Unit<UnitSelect value={l.unit} onChange={v => setLine(l.key, { unit: v })} ariaLabel={`Unit of ${l.name}`}/></label>
                        <label>GST %<select value={l.taxPct} onChange={e => setLine(l.key, { taxPct: Number(e.target.value) })} aria-label={`GST of ${l.name}`}>
                          {[0, 5, 12, 18, 28].map(r => <option key={r} value={r}>{r}%</option>)}
                        </select></label>
                      </div>
                    )}
                    {l.due !== undefined && (
                      <div className="qg-line-due">
                        <Progress value={l.qty} max={l.due} tone={short ? 'warn' : 'ok'}/>
                        <span className={short || over ? 'qg-warn' : 'qg-okay'}>
                          {short ? `${qtyFmt(l.due - l.qty)} short of ${qtyFmt(l.due)} due` : over ? `${qtyFmt(l.qty - l.due)} more than the ${qtyFmt(l.due)} due` : `All ${qtyFmt(l.due)} due`}
                        </span>
                      </div>
                    )}
                    <div className="qg-line-foot">
                      <span>{qtyFmt(l.qty)} × {inr(l.cost)}{l.taxPct ? ` + ${l.taxPct}% GST` : ''}</span>
                      <strong>{inr(l.qty * l.cost)}</strong>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {lines.length > 0 && (
            <dl className="qg-totals">
              <div><dt>Subtotal</dt><dd>{inr(totals.subtotal)}</dd></div>
              <div><dt>GST</dt><dd>{inr(totals.tax)}</dd></div>
              <div className="qg-totals-grand"><dt>Total</dt><dd>{inr(totals.value)}</dd></div>
            </dl>
          )}
        </section>

        {/* 3 · Details */}
        <section className="qg-card">
          <Step n={3} title="Details" done={!!date && !!receiver.trim()}/>
          <div className="qg-grid">
            <label className="qg-field">
              <span>Date received</span>
              <input type="date" value={date} max={localToday()} onChange={e => setDate(e.target.value)}/>
              {errors.date && <em className="qg-error">{errors.date}</em>}
            </label>
            <label className="qg-field">
              <span>Vendor DC / bill no.</span>
              <input value={vendorRef} maxLength={60} onChange={e => setVendorRef(e.target.value)} placeholder="Optional"/>
            </label>
            <label className="qg-field">
              <span>Received by</span>
              <input value={receiver} maxLength={80} onChange={e => setReceiver(e.target.value)} placeholder="Name"/>
            </label>
          </div>
          <label className="qg-field qg-notes">
            <span>Notes</span>
            <textarea rows={2} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Damaged boxes, batch numbers … (optional)"/>
          </label>
        </section>

        {saveError && <p className="qg-alert" role="alert">{saveError}</p>}
      </main>

      <footer className="qg-foot">
        <div className="qg-foot-in">
          <div className="qg-foot-sum">
            <span>{lines.length} item{lines.length === 1 ? '' : 's'} · {qtyFmt(totals.units)} units</span>
            <strong>{inr(totals.value)}</strong>
          </div>
          <div className="qg-foot-actions">
            <button type="button" className="qg-btn qg-btn-ghost" disabled={saving} onClick={() => void submit(true)}>Draft</button>
            <button type="button" className="qg-btn qg-btn-primary" disabled={saving} onClick={() => void submit(false)}>
              {saving ? <span className="qg-btn-spin" aria-hidden/> : <PackageCheck size={19}/>} {saving ? 'Saving…' : status === 'Partial' ? 'Receive partial' : 'Receive into stock'}
            </button>
          </div>
        </div>
      </footer>

      {pickerOpen && (
        <VendorSheet
          vendors={vendorMatches} total={vendors.length} query={vendorQuery} onQuery={setVendorQuery}
          openPoCount={openPoCount} currentId={vendorId} onPick={pickVendor} onClose={() => { setPickerOpen(false); setVendorQuery('') }}
          onAdd={name => setAddVendor(name)}
        />
      )}
    </div>
    {/* Outside .qg so the app's form styles apply */}
    {quickProduct.dialog}
    {addVendor !== null && (
      <QuickCustomerDialog kind="vendor" from="Quick GRN" name={addVendor} tenantId={tenantId} onClose={() => setAddVendor(null)}
        onCreated={c => {
          const v: Vendor = { id: c.id, code: c.code, name: c.name, status: c.status }
          setVendors(prev => [...prev, v])
          setAddVendor(null)
          pickVendor(v)
        }}/>
    )}
    </>
  )
}

/** Who the delivery is from — full screen on phones, a centred panel on wider screens */
function VendorSheet({ vendors, total, query, onQuery, openPoCount, currentId, onPick, onClose, onAdd }: {
  vendors: Vendor[]; total: number; query: string; onQuery: (q: string) => void
  openPoCount: Map<number, number>; currentId: number | null
  onPick: (v: Vendor) => void; onClose: () => void
  /** "Add new vendor" — the typed name, if it names no vendor */
  onAdd: (name: string) => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = '' }
  }, [onClose])
  const withPo = vendors.filter(v => openPoCount.get(v.id))
  const others = vendors.filter(v => !openPoCount.get(v.id))
  const row = (v: Vendor) => {
    const n = openPoCount.get(v.id) ?? 0
    return (
      <li key={v.id}>
        <button type="button" className={currentId === v.id ? 'on' : undefined} onClick={() => onPick(v)}>
          <Avatar name={v.name} size={40}/>
          <span className="qg-option-text"><span>{v.name}</span>{v.code && <small>{v.code}</small>}</span>
          {n > 0 && <span className="qg-po-badge">{n} open order{n === 1 ? '' : 's'}</span>}
          {currentId === v.id ? <Check size={18} className="qg-option-add"/> : <ChevronRight size={18} className="qg-sheet-chev"/>}
        </button>
      </li>
    )
  }
  return (
    <div className="qg-sheet-backdrop" onClick={onClose}>
      <div className="qg-sheet" role="dialog" aria-modal="true" aria-labelledby="qg-sheet-title" onClick={e => e.stopPropagation()}>
        <div className="qg-sheet-head">
          <div>
            <h2 id="qg-sheet-title">Who is this delivery from?</h2>
            <p>Choose the vendor to receive goods from</p>
          </div>
          <button type="button" className="qg-icon-btn" aria-label="Close" onClick={onClose}><X size={20}/></button>
        </div>
        <label className="qg-search qg-sheet-search">
          <Search size={18}/>
          <input autoFocus value={query} onChange={e => onQuery(e.target.value)} placeholder="Search vendor name or code" aria-label="Vendor" autoComplete="off" enterKeyHint="search"
            onKeyDown={e => { if (e.key === 'Enter' && vendors.length === 1) onPick(vendors[0]) }}/>
          {query && <button type="button" className="qg-icon-btn" aria-label="Clear search" onClick={() => onQuery('')}><X size={16}/></button>}
        </label>
        {(() => {
          const typed = query.trim()
          const isNew = !!typed && !vendors.some(v => norm(v.name) === norm(typed))
          return (
            <button type="button" className="qg-choose qg-add-vendor" onClick={() => onAdd(isNew ? typed : '')}>
              <span className="qg-choose-icon"><UserPlus size={20}/></span>
              <span className="qg-option-text"><span>{isNew ? `Add “${typed}” as a new vendor` : 'Add new vendor'}</span><small>Saved to your vendors — GSTIN can fill the details</small></span>
              <ChevronRight size={20}/>
            </button>
          )
        })()}
        <div className="qg-sheet-body">
          {vendors.length === 0 ? (
            <p className="qg-sheet-empty">{total ? `No vendor matches "${query.trim()}" — add them above.` : 'No vendors yet — add your first one above.'}</p>
          ) : (
            <>
              {withPo.length > 0 && <p className="qg-label"><ClipboardList size={14}/> With open purchase orders</p>}
              {withPo.length > 0 && <ul className="qg-options" role="listbox">{withPo.map(row)}</ul>}
              {others.length > 0 && withPo.length > 0 && <p className="qg-label">All vendors</p>}
              {others.length > 0 && <ul className="qg-options" role="listbox">{others.map(row)}</ul>}
            </>
          )}
        </div>
        <p className="qg-sheet-foot">{query ? `${vendors.length} of ${total} vendors` : `${total} vendor${total === 1 ? '' : 's'}`}</p>
      </div>
    </div>
  )
}
