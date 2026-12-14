/**
 * Header search: sales & purchase documents, products, customers and vendors (GET /api/search).
 * Ctrl+K or "/" focuses it. Choosing a result opens the module / section and types the
 * document number or name into that page's own search box, so the record is shown filtered.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, Receipt, ShoppingCart, Package, UserCheck, Truck, Loader2, X } from 'lucide-react'
import { api } from '../../services/api'
import { useShell } from '../../contexts/ShellContext'
import type { ModuleKey } from '../../types'
import type { SalesTab, PurchaseTab } from '../../contexts/ShellContext'

type DocHit = { kind: string; id: number; no: string; date: string; amount: number | null; status: string; party: string | null }
type ProductHit = { id: number; code: string; name: string; type: string; unit: string; hsn: string; stock: number; price: number; status: string }
type PartyHit = { id: number; code: string; name: string; contact: string; phone: string; email: string; gstin: string; status: string }
type Results = { sales: DocHit[]; purchases: DocHit[]; products: ProductHit[]; customers: PartyHit[]; vendors: PartyHit[] }

type Item = { key: string; group: string; icon: React.ReactNode; title: string; sub: string; right?: string; open: () => void }

const SALES_KIND: Record<string, { label: string; tab: SalesTab }> = {
  sinv: { label: 'Invoice', tab: 'invoice' }, prop: { label: 'Quotation', tab: 'proposal' }, dv: { label: 'Delivery', tab: 'delivery' },
  cn: { label: 'Credit note', tab: 'credit-note' }, pi: { label: 'Proforma', tab: 'proforma' },
}
const PURCHASE_KIND: Record<string, { label: string; tab: PurchaseTab }> = {
  pr: { label: 'Request', tab: 'request' }, pq: { label: 'Quotation', tab: 'quotation' }, po: { label: 'Purchase order', tab: 'order' },
  grn: { label: 'GRN', tab: 'grn' }, pinv: { label: 'Invoice', tab: 'invoice' }, dn: { label: 'Debit note', tab: 'debit-note' },
}

const inr = (n: number | null) => !n ? '' : '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 })   // deliveries carry no amount
const dmy = (d: string) => d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''

/**
 * After navigating, type the text into the new page's own search box. Waits until the address
 * is the target page (the previous page stays mounted for a moment and has a search box too).
 */
function prefillPageSearch(path: string, text: string) {
  const started = Date.now()
  // The address changes before React draws the new page, so wait for the new page element itself
  // (each page change mounts a fresh .page-anim). On the same page there is nothing to wait for.
  const before = document.querySelector('.page-anim')
  const samePage = window.location.pathname === path
  const tryFill = () => {
    const page = document.querySelector('.page-anim')
    const ready = window.location.pathname === path && page && (samePage || page !== before)
    const input = ready
      ? [...page.querySelectorAll<HTMLInputElement>('input.coa-search')].find(i => i.offsetParent)
      : undefined
    if (input) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return
    }
    if (Date.now() - started < 4000) window.setTimeout(tryFill, 120)
  }
  window.setTimeout(tryFill, 60)
}

export default function HeaderSearch() {
  const { moduleAccess, onModuleChange, onSalesTabChange, onPurchaseTabChange, onProductTabChange, onCustomerTabChange, onVendorTabChange } = useShell()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [res, setRes] = useState<Results | null>(null)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const seq = useRef(0)

  // Ctrl+K / "/" focuses the search from anywhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
        e.preventDefault(); inputRef.current?.focus(); inputRef.current?.select(); setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Debounced search
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setRes(null); setLoading(false); return }
    setLoading(true)
    const my = ++seq.current
    const id = window.setTimeout(() => {
      api.get<Results>(`/search?q=${encodeURIComponent(term)}`)
        .then(r => { if (my === seq.current) { setRes(r); setActive(0) } })
        .catch(() => { if (my === seq.current) setRes({ sales: [], purchases: [], products: [], customers: [], vendors: [] }) })
        .finally(() => { if (my === seq.current) setLoading(false) })
    }, 220)
    return () => window.clearTimeout(id)
  }, [q])

  const close = () => { setOpen(false); inputRef.current?.blur() }
  const go = (module: ModuleKey, setTab: () => void, text: string) => {
    prefillPageSearch('/' + module, text)   // capture the current page before navigating
    onModuleChange(module); setTab()
    setQ(''); setRes(null); close()
  }

  const items = useMemo<Item[]>(() => {
    if (!res) return []
    const out: Item[] = []
    if (moduleAccess['sales']) res.sales.forEach(d => {
      const k = SALES_KIND[d.kind]; if (!k) return
      out.push({ key: `s-${d.kind}-${d.id}`, group: 'Sales', icon: <Receipt size={15}/>, title: d.no,
        sub: [k.label, d.party, dmy(d.date), d.status].filter(Boolean).join(' · '), right: inr(d.amount),
        open: () => go('sales', () => onSalesTabChange(k.tab), d.no) })
    })
    if (moduleAccess['purchases']) res.purchases.forEach(d => {
      const k = PURCHASE_KIND[d.kind]; if (!k) return
      out.push({ key: `p-${d.kind}-${d.id}`, group: 'Purchases', icon: <ShoppingCart size={15}/>, title: d.no,
        sub: [k.label, d.party, dmy(d.date), d.status].filter(Boolean).join(' · '), right: inr(d.amount),
        open: () => go('purchases', () => onPurchaseTabChange(k.tab), d.no) })
    })
    if (moduleAccess['products']) res.products.forEach(p => out.push({ key: `pr-${p.id}`, group: 'Products', icon: <Package size={15}/>, title: p.name,
      sub: [p.code, p.type, p.type === 'Service' ? '' : `Stock ${p.stock} ${p.unit}`, p.hsn ? `HSN ${p.hsn}` : ''].filter(Boolean).join(' · '), right: inr(p.price),
      open: () => go('products', () => onProductTabChange('products'), p.code) }))
    if (moduleAccess['customers']) res.customers.forEach(c => out.push({ key: `c-${c.id}`, group: 'Customers', icon: <UserCheck size={15}/>, title: c.name,
      sub: [c.code, c.contact, c.phone, c.gstin].filter(Boolean).join(' · '),
      open: () => go('customers', () => onCustomerTabChange('customers'), c.code) }))
    if (moduleAccess['vendors']) res.vendors.forEach(v => out.push({ key: `v-${v.id}`, group: 'Vendors', icon: <Truck size={15}/>, title: v.name,
      sub: [v.code, v.contact, v.phone, v.gstin].filter(Boolean).join(' · '),
      open: () => go('vendors', () => onVendorTabChange('vendors'), v.code) }))
    return out
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res, moduleAccess])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { if (q) setQ(''); else close(); return }
    if (!items.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => (a + 1) % items.length) }
    if (e.key === 'ArrowUp')   { e.preventDefault(); setActive(a => (a - 1 + items.length) % items.length) }
    if (e.key === 'Enter')     { e.preventDefault(); items[active]?.open() }
  }

  // keep the highlighted row in view
  useEffect(() => { boxRef.current?.querySelector('.hs-item.active')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const showPanel = open && q.trim().length >= 2
  let lastGroup = ''
  return (
    <div className={`hs${open ? ' focused' : ''}`} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false) }}>
      <Search size={15} className="hs-icon"/>
      <input maxLength={100} ref={inputRef} className="hs-input" value={q} placeholder="Search sales, purchases, products…"
        onChange={e => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
        aria-label="Search" role="combobox" aria-expanded={showPanel} aria-controls="hs-results" autoComplete="off"/>
      {q ? <button type="button" className="hs-clear" onClick={() => { setQ(''); inputRef.current?.focus() }} aria-label="Clear search"><X size={13}/></button>
         : <kbd className="hs-kbd">Ctrl K</kbd>}

      {showPanel && (
        <div className="hs-panel" id="hs-results" role="listbox" ref={boxRef}>
          {loading && !res && <div className="hs-empty"><Loader2 size={15} className="hs-spin"/> Searching…</div>}
          {res && items.length === 0 && !loading && <div className="hs-empty">No matches for “{q.trim()}”</div>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? it.group : null
            lastGroup = it.group
            return (
              <div key={it.key}>
                {head && <div className="hs-group">{head}</div>}
                <button type="button" role="option" aria-selected={i === active}
                  className={`hs-item${i === active ? ' active' : ''}`}
                  onMouseEnter={() => setActive(i)} onMouseDown={e => e.preventDefault()} onClick={it.open}>
                  <span className={`hs-item-icon hs-g-${it.group.toLowerCase()}`}>{it.icon}</span>
                  <span className="hs-item-text">
                    <span className="hs-item-title">{it.title}</span>
                    <span className="hs-item-sub">{it.sub}</span>
                  </span>
                  {it.right && <span className="hs-item-right">{it.right}</span>}
                </button>
              </div>
            )
          })}
          {items.length > 0 && <div className="hs-foot"><span>↑ ↓ to move</span><span>Enter to open</span><span>Esc to close</span></div>}
        </div>
      )}
    </div>
  )
}
