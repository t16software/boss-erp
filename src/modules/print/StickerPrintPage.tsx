import { useState, useEffect, useRef } from 'react'
import { Package, Printer, Search, X, QrCode, Barcode, Plus, Minus, ChevronDown } from 'lucide-react'
import type { Product } from '../../types'

/* ─── Sticker size options ────────────────────────────────────────────────── */
type StickerSize = { label: string; w: number; h: number; cols: number }
const STICKER_SIZES: StickerSize[] = [
  { label: '38 × 25 mm',  w: 144, h: 94,  cols: 4 },
  { label: '50 × 30 mm',  w: 189, h: 113, cols: 3 },
  { label: '60 × 40 mm',  w: 227, h: 151, cols: 3 },
  { label: '100 × 50 mm', w: 378, h: 189, cols: 2 },
]

type CodeType = 'qr' | 'barcode'

type StickerItem = { product: Product; qty: number }

/* ─── Tiny SVG QR placeholder ────────────────────────────────────────────── */
function QrPlaceholder({ size, color }: { size: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <rect x="0" y="0" width="40" height="40" fill="#fff"/>
      <rect x="2" y="2" width="12" height="12" fill="none" stroke={color} strokeWidth="1.5"/>
      <rect x="4.5" y="4.5" width="7" height="7" fill={color}/>
      <rect x="26" y="2" width="12" height="12" fill="none" stroke={color} strokeWidth="1.5"/>
      <rect x="28.5" y="4.5" width="7" height="7" fill={color}/>
      <rect x="2" y="26" width="12" height="12" fill="none" stroke={color} strokeWidth="1.5"/>
      <rect x="4.5" y="28.5" width="7" height="7" fill={color}/>
      {[18,21,24,18,24,21,18,21,24].map((x, i) => (
        <rect key={i} x={x} y={[2,2,2,5,5,8,8,8,8][i]} width="3" height="3" fill={color} opacity="0.8"/>
      ))}
      {[18,21,24,27,30,27,30].map((x, i) => (
        <rect key={i} x={x} y={[18,18,18,18,18,21,24][i]} width="3" height="3" fill={color} opacity="0.8"/>
      ))}
      {[18,21,24,18,24].map((x, i) => (
        <rect key={i} x={x} y={[27,27,27,30,33][i]} width="3" height="3" fill={color} opacity="0.8"/>
      ))}
    </svg>
  )
}

/* ─── Barcode placeholder (CSS stripes) ─────────────────────────────────── */
function BarcodePlaceholder({ width, height, color }: { width: number; height: number; color: string }) {
  const bars = [3,1,2,1,3,2,1,1,2,3,1,2,1,3,1,2,2,1,1,3,2,1]
  let x = 0
  return (
    <svg width={width} height={height} viewBox={`0 0 ${bars.reduce((a,b) => a+b,0)+4} ${height}`} preserveAspectRatio="none">
      <rect width="100%" height="100%" fill="#fff"/>
      {bars.map((w, i) => {
        const rx = x + 2; x += w
        return i % 2 === 0
          ? <rect key={i} x={rx} y="0" width={w} height={height} fill={color}/>
          : null
      })}
    </svg>
  )
}

/* ─── Single sticker ─────────────────────────────────────────────────────── */
function Sticker({ product, size, codeType, primaryColor, showPrice, showCode }: {
  product: Product
  size: StickerSize
  codeType: CodeType
  primaryColor: string
  showPrice: boolean
  showCode: boolean
}) {
  const codeSize = Math.min(size.h - 40, size.w - 20)
  return (
    <div style={{
      width: size.w, height: size.h,
      border: '1px solid #e2e8f0', borderRadius: 4,
      background: '#fff', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', gap: 3,
      padding: '4px 6px', boxSizing: 'border-box', overflow: 'hidden',
      pageBreakInside: 'avoid',
    }}>
      {/* Product name */}
      <div style={{ fontSize: Math.max(7, size.w / 22), fontWeight: 700, color: '#0f172a', textAlign: 'center', lineHeight: 1.2, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {product.name}
      </div>
      {/* Code visual */}
      {codeType === 'qr'
        ? <QrPlaceholder size={Math.min(codeSize * 0.6, 48)} color={primaryColor}/>
        : <BarcodePlaceholder width={size.w - 16} height={Math.min(codeSize * 0.45, 36)} color={primaryColor}/>}
      {/* SKU code */}
      {showCode && (
        <div style={{ fontSize: Math.max(6, size.w / 26), color: '#64748b', letterSpacing: 1 }}>
          {product.code || `SKU-${product.id}`}
        </div>
      )}
      {/* Price */}
      {showPrice && (
        <div style={{ fontSize: Math.max(7, size.w / 20), fontWeight: 800, color: primaryColor }}>
          ₹{Number(product.sellingPrice).toFixed(2)}
        </div>
      )}
    </div>
  )
}

/* ─── Main page ──────────────────────────────────────────────────────────── */
export default function StickerPrintPage() {
  const [products, setProducts]   = useState<Product[]>([])
  const [items, setItems]         = useState<StickerItem[]>([])
  const [search, setSearch]       = useState('')
  const [showDropdown, setShowDropdown] = useState(false)
  const [codeType, setCodeType]   = useState<CodeType>('qr')
  const [sizeIdx, setSizeIdx]     = useState(0)
  const [primaryColor, setPrimary] = useState('#025864')
  const [showPrice, setShowPrice] = useState(true)
  const [showCode, setShowCode]   = useState(true)
  const [loading, setLoading]     = useState(true)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const token = localStorage.getItem('freerp_jwt') ?? ''
    fetch('/api/products', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then((rows: Product[]) => setProducts(rows.filter(p => !p.deletedAt)))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const filtered = products.filter(p =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    (p.code ?? '').toLowerCase().includes(search.toLowerCase())
  ).slice(0, 10)

  const addItem = (product: Product) => {
    setItems(prev => {
      const existing = prev.find(i => i.product.id === product.id)
      if (existing) return prev.map(i => i.product.id === product.id ? { ...i, qty: i.qty + 1 } : i)
      return [...prev, { product, qty: 1 }]
    })
    setSearch('')
    setShowDropdown(false)
  }

  const changeQty = (id: number, delta: number) => {
    setItems(prev => prev
      .map(i => i.product.id === id ? { ...i, qty: Math.max(0, i.qty + delta) } : i)
      .filter(i => i.qty > 0)
    )
  }

  const removeItem = (id: number) => setItems(prev => prev.filter(i => i.product.id !== id))

  const size = STICKER_SIZES[sizeIdx]

  // Expand items by qty to create the sticker grid
  const stickers = items.flatMap(i => Array.from({ length: i.qty }, () => i.product))

  const handlePrint = () => {
    const printArea = document.getElementById('sticker-print-area')
    if (!printArea) return
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).map(s => s.outerHTML).join('\n')
    const win = window.open('', '_blank', 'width=900,height=700')
    if (!win) return
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Sticker Print</title>${styles}
      <style>
        @page { margin: 8mm; }
        body  { margin: 0; background: #fff; }
        #sticker-print-area { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px; }
      </style>
    </head><body>${printArea.outerHTML}</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => { win.print(); win.close() }, 400)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#f1f5f9', fontFamily: 'system-ui,-apple-system,sans-serif' }}>
      {/* Top bar */}
      <div style={{ background: '#0f172a', color: '#fff', padding: '10px 20px', display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0 }}>
        <button onClick={() => window.close()} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.6)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}>✕</button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Package size={16} color="#94a3b8"/>
          <span style={{ fontWeight: 700, fontSize: 14 }}>Product Sticker Print</span>
        </div>
        <div style={{ flex: 1 }}/>
        <button
          onClick={handlePrint}
          disabled={stickers.length === 0}
          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 18px', background: stickers.length === 0 ? '#334155' : '#025864', color: '#fff', border: 'none', borderRadius: 7, fontWeight: 700, fontSize: 13, cursor: stickers.length === 0 ? 'not-allowed' : 'pointer', opacity: stickers.length === 0 ? 0.5 : 1 }}
        >
          <Printer size={14}/> Print {stickers.length > 0 ? `${stickers.length} sticker${stickers.length > 1 ? 's' : ''}` : ''}
        </button>
      </div>

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* ── Sidebar ── */}
        <div style={{ width: 300, background: '#fff', borderRight: '1px solid #e2e8f0', overflow: 'auto', flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '16px 16px 0', borderBottom: '1px solid #f1f5f9' }}>
            <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a', marginBottom: 10 }}>Add Products</div>
            {/* Search */}
            <div style={{ position: 'relative', marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1.5px solid #e2e8f0', borderRadius: 8, padding: '7px 10px', background: '#f8fafc' }}>
                <Search size={13} color="#94a3b8"/>
                <input maxLength={100}
                  ref={searchRef}
                  value={search}
                  onChange={e => { setSearch(e.target.value); setShowDropdown(true) }}
                  onFocus={() => setShowDropdown(true)}
                  placeholder="Search by name or SKU…"
                  style={{ border: 'none', background: 'none', outline: 'none', fontSize: 12, flex: 1, color: '#0f172a' }}
                />
                {search && <button onClick={() => { setSearch(''); setShowDropdown(false) }} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}><X size={12} color="#94a3b8"/></button>}
              </div>
              {/* Dropdown */}
              {showDropdown && search && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1.5px solid #e2e8f0', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,.1)', zIndex: 20, maxHeight: 240, overflow: 'auto', marginTop: 4 }}>
                  {loading && <div style={{ padding: '10px 12px', fontSize: 12, color: '#94a3b8' }}>Loading…</div>}
                  {!loading && filtered.length === 0 && <div style={{ padding: '10px 12px', fontSize: 12, color: '#94a3b8' }}>No products found</div>}
                  {filtered.map(p => (
                    <button key={p.id} onClick={() => addItem(p)}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 12px', border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left' }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#f0f7ff')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'none')}
                    >
                      <div style={{ width: 28, height: 28, borderRadius: 6, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <Package size={13} color="#64748b"/>
                      </div>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: '#0f172a' }}>{p.name}</div>
                        <div style={{ fontSize: 10, color: '#64748b' }}>{p.code || `SKU-${p.id}`} · ₹{p.sellingPrice}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Selected items */}
          <div style={{ flex: 1, overflow: 'auto', padding: '10px 16px' }}>
            {items.length === 0 && (
              <div style={{ textAlign: 'center', padding: '30px 0', color: '#94a3b8', fontSize: 12 }}>
                <QrCode size={32} strokeWidth={1} style={{ marginBottom: 8, display: 'block', margin: '0 auto 8px' }}/>
                Search and add products to print stickers
              </div>
            )}
            {items.map(item => (
              <div key={item.product.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid #f1f5f9' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.product.name}</div>
                  <div style={{ fontSize: 10, color: '#64748b' }}>{item.product.code || `SKU-${item.product.id}`}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <button onClick={() => changeQty(item.product.id, -1)} style={{ width: 22, height: 22, borderRadius: 5, border: '1.5px solid #e2e8f0', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Minus size={10}/>
                  </button>
                  <span style={{ minWidth: 22, textAlign: 'center', fontSize: 12, fontWeight: 700 }}>{item.qty}</span>
                  <button onClick={() => changeQty(item.product.id, 1)} style={{ width: 22, height: 22, borderRadius: 5, border: '1.5px solid #e2e8f0', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Plus size={10}/>
                  </button>
                </div>
                <button onClick={() => removeItem(item.product.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: '#94a3b8' }}>
                  <X size={14}/>
                </button>
              </div>
            ))}
          </div>

          {/* Options */}
          <div style={{ borderTop: '1px solid #e2e8f0', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 12, color: '#475569', marginBottom: 2 }}>Sticker Options</div>

            {/* Code type */}
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#64748b', marginBottom: 5 }}>Code Type</div>
              <div style={{ display: 'flex', gap: 6 }}>
                {(['qr', 'barcode'] as CodeType[]).map(t => (
                  <button key={t} onClick={() => setCodeType(t)}
                    style={{ flex: 1, padding: '6px 0', border: `1.5px solid ${codeType === t ? primaryColor : '#e2e8f0'}`, borderRadius: 7, background: codeType === t ? `${primaryColor}15` : '#fff', color: codeType === t ? primaryColor : '#64748b', fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                    {t === 'qr' ? <QrCode size={12}/> : <Barcode size={12}/>}
                    {t === 'qr' ? 'QR Code' : 'Barcode'}
                  </button>
                ))}
              </div>
            </div>

            {/* Sticker size */}
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#64748b', marginBottom: 5 }}>Sticker Size</div>
              <div style={{ position: 'relative' }}>
                <select value={sizeIdx} onChange={e => setSizeIdx(Number(e.target.value))}
                  style={{ width: '100%', padding: '7px 28px 7px 10px', border: '1.5px solid #e2e8f0', borderRadius: 7, fontSize: 12, background: '#fff', cursor: 'pointer', appearance: 'none', color: '#0f172a' }}>
                  {STICKER_SIZES.map((s, i) => <option key={i} value={i}>{s.label}</option>)}
                </select>
                <ChevronDown size={12} style={{ position: 'absolute', right: 9, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: '#64748b' }}/>
              </div>
            </div>

            {/* Colour */}
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#64748b', marginBottom: 5 }}>Accent Colour</div>
              <input type="color" value={primaryColor} onChange={e => setPrimary(e.target.value)}
                style={{ width: '100%', height: 32, border: '1.5px solid #e2e8f0', borderRadius: 7, padding: '2px 4px', cursor: 'pointer' }}/>
            </div>

            {/* Toggles */}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={showPrice} onChange={e => setShowPrice(e.target.checked)}/> Show price
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={showCode} onChange={e => setShowCode(e.target.checked)}/> Show SKU code
            </label>
          </div>
        </div>

        {/* ── Preview canvas ── */}
        <div style={{ flex: 1, overflow: 'auto', padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          {stickers.length === 0 ? (
            <div style={{ marginTop: 80, textAlign: 'center', color: '#94a3b8' }}>
              <QrCode size={48} strokeWidth={1} style={{ display: 'block', margin: '0 auto 12px' }}/>
              <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>No stickers yet</div>
              <div style={{ fontSize: 13 }}>Add products from the sidebar to preview stickers</div>
            </div>
          ) : (
            <>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 16, alignSelf: 'flex-start' }}>
                {stickers.length} sticker{stickers.length > 1 ? 's' : ''} · {size.label} · {codeType === 'qr' ? 'QR Code' : 'Barcode'}
              </div>
              <div
                id="sticker-print-area"
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: 12, background: '#fff', borderRadius: 10, boxShadow: '0 2px 12px rgba(0,0,0,.08)', maxWidth: size.w * size.cols + (size.cols - 1) * 6 + 24 }}
              >
                {stickers.map((product, i) => (
                  <Sticker
                    key={i}
                    product={product}
                    size={size}
                    codeType={codeType}
                    primaryColor={primaryColor}
                    showPrice={showPrice}
                    showCode={showCode}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
