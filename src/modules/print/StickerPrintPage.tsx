/**
 * Product stickers (Products → Print Stickers, opens in its own tab): choose products and how many of each,
 * the label size, a QR code or barcode of the product code (both real and scannable, drawn in the browser),
 * what the label shows, and the colour; the preview is the labels at their real size (mm), as they print.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import JsBarcode from 'jsbarcode'
import qrcode from 'qrcode-generator'
import { Barcode, Check, Minus, Package, Plus, Printer, QrCode, Search, Trash2, X, Layers, Ban } from 'lucide-react'
import type { Product } from '../../types'
import { api } from '../../services/api'
import './StickerPrintPage.css'

type Size = { key: string; label: string; w: number; h: number }
const SIZES: Size[] = [
  { key: '38x25', label: '38 × 25 mm', w: 38, h: 25 },
  { key: '50x30', label: '50 × 30 mm', w: 50, h: 30 },
  { key: '60x40', label: '60 × 40 mm', w: 60, h: 40 },
  { key: '100x50', label: '100 × 50 mm', w: 100, h: 50 },
]
type CodeType = 'qr' | 'barcode' | 'none'
type Item = { product: Product; qty: number }
const SWATCHES = ['#0f172a', '#2545d3', '#025864', '#047857', '#b45309', '#be123c', '#7c3aed']

const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const brandColour = () => {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--bp').trim()
  return /^#[0-9a-f]{6}$/i.test(v) ? v : '#2545d3'
}
/** Remember the label settings in this browser */
const SETTINGS_KEY = 'boss.stickers'
type Settings = { size: string; code: CodeType; color: string; showName: boolean; showPrice: boolean; inclGst: boolean; showCode: boolean; style: 'tag' | 'clean'; shop: string }
const loadSettings = (): Settings => {
  const d: Settings = { size: '50x30', code: 'barcode', color: '', showName: true, showPrice: true, inclGst: false, showCode: true, style: 'tag', shop: '' }
  try { return { ...d, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') } } catch { return d }
}

/** Dark enough to scan on white (relative luminance) */
const scannable = (hex: string) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return false
  const [r, g, b] = m.slice(1).map(x => { const c = parseInt(x, 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.25
}
const INK = '#111827'

/**
 * A real QR code of `value` (drawn here — nothing leaves the browser): rounded dots, and the three corner "eyes"
 * as rounded squares in the accent colour — dark ink instead when the colour is too light for a scanner.
 * Error correction Q (25%) leaves room for the rounded shapes.
 */
function QrSvg({ value, accent }: { value: string; accent: string }) {
  const svg = useMemo(() => {
    const q = qrcode(0, 'Q'); q.addData(value); q.make()
    const n = q.getModuleCount()
    const inEye = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7)
    let dots = ''
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!q.isDark(r, c) || inEye(r, c)) continue
      dots += `M${c + 0.5} ${r + 0.08}a0.42 0.42 0 1 1 0 0.84a0.42 0.42 0 1 1 0 -0.84z`
    }
    return { n, dots, eyes: [[0, 0], [n - 7, 0], [0, n - 7]] as [number, number][] }
  }, [value])
  const eye = scannable(accent) ? accent : INK
  return (
    <svg className="sk-qr" viewBox={`-1 -1 ${svg.n + 2} ${svg.n + 2}`} aria-label={`QR code ${value}`}>
      <rect x="-1" y="-1" width={svg.n + 2} height={svg.n + 2} rx="1.2" fill="#fff"/>
      <path d={svg.dots} fill={INK}/>
      {svg.eyes.map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <rect x={x + 0.5} y={y + 0.5} width="6" height="6" rx="1.6" fill="none" stroke={eye} strokeWidth="1"/>
          <rect x={x + 2} y={y + 2} width="3" height="3" rx="0.9" fill={eye}/>
        </g>
      ))}
    </svg>
  )
}

/** A real CODE128 barcode of `value` */
function BarSvg({ value, color }: { value: string; color: string }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    if (!ref.current) return
    try { JsBarcode(ref.current, value, { format: 'CODE128', displayValue: false, margin: 0, height: 40, width: 2, lineColor: color, background: 'transparent' }) } catch { /* not encodable */ }
  }, [value, color])
  return <svg ref={ref} className="sk-bar" preserveAspectRatio="none" aria-label={`Barcode ${value}`}/>
}

/**
 * One label: shop name · product name · code (QR beside the text on wide labels, barcode under the name)
 * · product code and the price — as a price tag in the accent colour, or as accent text (Clean).
 */
function Sticker({ p, size, s, color }: { p: Product; size: Size; s: Settings; color: string }) {
  const code = p.code || `P${p.id}`
  const price = s.inclGst ? Number(p.sellingPrice) * (1 + (Number(p.taxPct) || 0) / 100) : Number(p.sellingPrice)
  const side = s.code === 'qr' && size.w / size.h >= 1.4   // QR beside the text on wide labels
  // The whole name, always: as many lines as the layout has room for, the type made smaller until it fits
  // (down to 60%; only a name longer than that gets "…")
  const lines = size.key === '38x25' ? (side ? 3 : 2) : side || s.code === 'none' ? 4 : 2
  const nameRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = nameRef.current
    if (!el) return
    el.style.fontSize = ''
    el.style.webkitLineClamp = String(lines)
    const base = parseFloat(getComputedStyle(el).fontSize)
    let f = base
    // fits its lines and the room the label actually gives it
    const fits = () => el.scrollHeight <= Math.ceil(f * 1.15 * lines) + 1 && el.scrollHeight <= el.clientHeight + 1
    while (!fits() && f > base * 0.6) { f -= base * 0.04; el.style.fontSize = `${f}px` }
  }, [p.name, size.key, s.code, s.shop, s.showCode, s.showPrice, s.inclGst, lines])
  const [rupees, paise] = inr(price).split('.')
  return (
    <div className={`sk sk-${size.key} sk-code-${s.code} sk-style-${s.style}${side ? ' sk-side' : ''}`} style={{ width: `${size.w}mm`, height: `${size.h}mm`, '--sk': color } as React.CSSProperties}>
      {s.code === 'qr' && <div className="sk-codebox"><QrSvg value={code} accent={color}/></div>}
      <div className="sk-text">
        <div className="sk-head">
          {s.shop.trim() && <div className="sk-shop">{s.shop.trim()}</div>}
          {s.showName && <div className="sk-name" ref={nameRef} title={p.name}>{p.name}</div>}
        </div>
        {s.code === 'barcode' && <div className="sk-codebox"><BarSvg value={code} color={INK}/></div>}
        {(s.showCode || s.showPrice) && (
          <div className="sk-foot">
            {s.showCode && <span className="sk-sku">{code}</span>}
            {s.showPrice && (
              <span className="sk-price-wrap">
                {s.inclGst && <span className="sk-mrp">MRP</span>}
                <span className="sk-price">{rupees}<small>.{paise}</small></span>
                {s.inclGst && <span className="sk-taxnote">incl. of all taxes</span>}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default function StickerPrintPage() {
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<Item[]>([])
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [s, setS] = useState<Settings>(loadSettings)
  const color = s.color || brandColour()
  const searchRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)) } catch { /* not kept */ } }, [s])
  useEffect(() => {
    api.get<Product[]>('/products').then(rows => {
      const live = rows.filter(p => !(p as Product & { deletedAt?: string | null }).deletedAt && p.status !== 'Inactive')
      setProducts(live)
      // Opened from a product row (Products → Print stickers): that product is already added
      const want = new URLSearchParams(window.location.search).get('product')?.split(',').map(Number).filter(Boolean) ?? []
      const start = want.map(id => live.find(p => p.id === id)).filter((p): p is Product => !!p)
      if (start.length) setItems(prev => prev.length ? prev : start.map(p => ({ product: p, qty: 1 })))
    })
      .catch(() => {}).finally(() => setLoading(false))
  }, [])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const matches = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return products.filter(p => words.every(w => `${p.name} ${p.code}`.toLowerCase().includes(w))).slice(0, 12)
  }, [products, q])
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS(x => ({ ...x, [k]: v }))
  // Phones: the list closes after a pick so the page shows; on a desktop it stays open to add several
  const picked = () => { if (window.matchMedia('(max-width: 860px)').matches) { setOpen(false); searchRef.current?.blur() } }
  const add = (p: Product, n = 1) => setItems(prev => prev.some(i => i.product.id === p.id)
    ? prev.map(i => i.product.id === p.id ? { ...i, qty: Math.min(999, i.qty + n) } : i)
    : [...prev, { product: p, qty: n }])
  const setQty = (id: number, qty: number) => setItems(prev => prev.map(i => i.product.id === id ? { ...i, qty: Math.max(1, Math.min(999, qty || 1)) } : i))
  const remove = (id: number) => setItems(prev => prev.filter(i => i.product.id !== id))
  const asStock = () => setItems(prev => prev.map(i => ({ ...i, qty: Math.max(1, Math.min(999, Math.round(Number(i.product.stockQty) || 1))) })))

  const size = SIZES.find(x => x.key === s.size) ?? SIZES[1]
  const labels = items.flatMap(i => Array.from({ length: i.qty }, (_, n) => ({ p: i.product, k: `${i.product.id}-${n}` })))

  const print = () => {
    const area = document.getElementById('sk-sheet')
    if (!area) return
    const css = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map(x => x.outerHTML).join('\n')
    const win = window.open('', '_blank', 'width=900,height=700')
    if (!win) return
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Stickers</title>${css}
      <style>@page { margin: 5mm; } html, body { margin: 0; background: #fff; } .sk-sheet { box-shadow: none !important; border: 0 !important; padding: 0 !important; gap: 2mm !important; max-width: none !important; }</style>
      </head><body>${area.outerHTML}</body></html>`)
    win.document.close(); win.focus()
    setTimeout(() => { win.print(); win.close() }, 500)
  }

  return (
    <div className="skp">
      <header className="skp-top">
        <div className="skp-title">
          <span className="skp-icon"><Package size={18}/></span>
          <div><h1>Print product stickers</h1><p>{labels.length ? `${labels.length} sticker${labels.length === 1 ? '' : 's'} · ${size.label}` : 'Choose products, a label size and what to show'}</p></div>
        </div>
        <div className="skp-top-actions">
          <button type="button" className="skp-btn ghost" onClick={() => window.close()}><X size={15}/> Close</button>
          <button type="button" className="skp-btn primary" onClick={print} disabled={!labels.length}><Printer size={15}/> Print{labels.length ? ` ${labels.length}` : ''}</button>
        </div>
      </header>

      <div className="skp-body">
        <aside className="skp-panel">
          {/* 1 · Products */}
          <section className="skp-card">
            <div className="skp-card-head"><b>Products</b>{items.length > 0 && <button type="button" className="skp-link" onClick={asStock} title="One sticker for each item in stock"><Layers size={13}/> Stickers = stock</button>}</div>
            <div className="skp-search" ref={boxRef}>
              <Search size={15}/>
              <input ref={searchRef} value={q} placeholder={loading ? 'Loading products…' : 'Search name or code…'} aria-label="Search products"
                onChange={e => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)}
                onKeyDown={e => { if (e.key === 'Enter' && matches[0]) { add(matches[0]); setQ(''); picked() } if (e.key === 'Escape') setOpen(false) }}/>
              {q && <button type="button" className="skp-x" aria-label="Clear" onClick={() => { setQ(''); searchRef.current?.focus() }}><X size={14}/></button>}
              {open && (
                <ul className="skp-drop" role="listbox">
                  {matches.length === 0 && <li className="skp-none">{loading ? 'Loading…' : 'No products match'}</li>}
                  {matches.map(p => {
                    const inList = items.find(i => i.product.id === p.id)
                    return (
                      <li key={p.id}><button type="button" onClick={() => { add(p); setQ(''); searchRef.current?.focus(); picked() }}>
                        <span className="skp-avatar">{p.name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase()).join('')}</span>
                        <span className="skp-drop-text"><b>{p.name}</b><small>{p.code} · {inr(p.sellingPrice)}{p.type !== 'Service' ? ` · ${p.stockQty} in stock` : ''}</small></span>
                        {inList ? <span className="skp-added"><Check size={12}/> {inList.qty}</span> : <Plus size={16} className="skp-plus"/>}
                      </button></li>
                    )
                  })}
                </ul>
              )}
            </div>
            {items.length === 0
              ? <p className="skp-empty">Search above and pick products — each gets as many stickers as you set.</p>
              : (
                <ul className="skp-items">
                  {items.map(i => (
                    <li key={i.product.id}>
                      <div className="skp-item-text"><b>{i.product.name}</b><small>{i.product.code} · {inr(i.product.sellingPrice)}</small></div>
                      <div className="skp-step" role="group" aria-label={`Stickers of ${i.product.name}`}>
                        <button type="button" aria-label="Fewer" onClick={() => (i.qty > 1 ? setQty(i.product.id, i.qty - 1) : remove(i.product.id))}><Minus size={14}/></button>
                        <input inputMode="numeric" value={i.qty} aria-label="Stickers" onChange={e => setQty(i.product.id, Number(e.target.value.replace(/\D/g, '')))}/>
                        <button type="button" aria-label="More" onClick={() => setQty(i.product.id, i.qty + 1)}><Plus size={14}/></button>
                      </div>
                      <button type="button" className="skp-del" aria-label={`Remove ${i.product.name}`} onClick={() => remove(i.product.id)}><Trash2 size={15}/></button>
                    </li>
                  ))}
                </ul>
              )}
          </section>

          {/* 2 · Label */}
          <section className="skp-card">
            <div className="skp-card-head"><b>Label</b></div>
            <div className="skp-field-label">Size</div>
            <div className="skp-sizes">
              {SIZES.map(z => (
                <button key={z.key} type="button" className={s.size === z.key ? 'on' : ''} onClick={() => set('size', z.key)} aria-pressed={s.size === z.key}>
                  <span className="skp-size-art" style={{ aspectRatio: `${z.w} / ${z.h}` }}/>
                  {z.label}
                </button>
              ))}
            </div>
            <div className="skp-field-label">Code</div>
            <div className="skp-seg" role="group" aria-label="Code">
              {([['barcode', 'Barcode', <Barcode key="b" size={14}/>], ['qr', 'QR code', <QrCode key="q" size={14}/>], ['none', 'None', <Ban key="n" size={14}/>]] as const).map(([k, l, icon]) => (
                <button key={k} type="button" className={s.code === k ? 'on' : ''} aria-pressed={s.code === k} onClick={() => set('code', k)}>{icon} {l}</button>
              ))}
            </div>
            <div className="skp-field-label">Style</div>
            <div className="skp-seg" role="group" aria-label="Style">
              {([['tag', 'Price tag'], ['clean', 'Clean']] as const).map(([k, l]) => (
                <button key={k} type="button" className={s.style === k ? 'on' : ''} aria-pressed={s.style === k} onClick={() => set('style', k)}>{l}</button>
              ))}
            </div>
            <div className="skp-field-label">Shop name <span className="skp-opt">(optional)</span></div>
            <input className="skp-text-input" value={s.shop} maxLength={40} placeholder="e.g. Sri Lakshmi Stores" aria-label="Shop name"
              onChange={e => set('shop', e.target.value)}/>
            <div className="skp-field-label">Show</div>
            <div className="skp-toggles">
              {([['showName', 'Product name'], ['showPrice', 'Price'], ['inclGst', 'MRP incl. GST'], ['showCode', 'Product code']] as const).map(([k, l]) => (
                <label key={k} className={`skp-switch${k === 'inclGst' && !s.showPrice ? ' off' : ''}`}>
                  <input type="checkbox" checked={s[k]} disabled={k === 'inclGst' && !s.showPrice} onChange={e => set(k, e.target.checked)}/>
                  <span className="skp-switch-ui" aria-hidden/> {l}
                </label>
              ))}
            </div>
          </section>

          {/* 3 · Colour */}
          <section className="skp-card">
            <div className="skp-card-head"><b>Colour</b><small>price tag, shop name, QR corners</small></div>
            <div className="skp-swatches">
              <button type="button" className={!s.color ? 'on' : ''} style={{ background: brandColour() }} onClick={() => set('color', '')} title="Your brand colour" aria-label="Brand colour"/>
              {SWATCHES.map(c => <button key={c} type="button" className={s.color === c ? 'on' : ''} style={{ background: c }} onClick={() => set('color', c)} aria-label={c}/>)}
              <label className="skp-custom" title="Pick any colour"><input type="color" value={color} onChange={e => set('color', e.target.value)} aria-label="Custom colour"/><span>+</span></label>
            </div>
          </section>
        </aside>

        <main className="skp-preview">
          {labels.length === 0 ? (
            <div className="skp-preview-empty">
              <div className="skp-demo"><Sticker p={{ id: 0, code: 'P001', name: 'Your product name', sellingPrice: 199, taxPct: 18 } as Product} size={size} s={s} color={color}/></div>
              <b>Your stickers appear here</b>
              <span>At their real size, exactly as they print.</span>
            </div>
          ) : (
            <>
              <div className="skp-preview-head">{labels.length} sticker{labels.length === 1 ? '' : 's'} · {size.label} · {s.code === 'qr' ? 'QR code' : s.code === 'barcode' ? 'Barcode' : 'No code'}</div>
              <div id="sk-sheet" className="sk-sheet">
                {labels.map(l => <Sticker key={l.k} p={l.p} size={size} s={s} color={color}/>)}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
