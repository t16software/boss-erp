import { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import JsBarcode from 'jsbarcode'
import {
  Search, X, Plus, Minus, Trash2, CreditCard, Banknote, Smartphone,
  User, Clock, CheckCircle2, Receipt, ShoppingBag, Tag, Printer,
  BarChart2, Percent, FileText, TrendingUp, Barcode,
  Settings, Save, Split, IndianRupee, LayoutDashboard,
  Maximize2, Minimize2, Monitor, Eye, Keyboard, Monitor as CounterIcon,
} from 'lucide-react'
import { useShell } from '../../contexts/ShellContext'
import type { Product, ProductCategory, Customer, PosOrder, PosCartItem, PosPaymentMethod, PosConfig, PosCashSession, PosCounter } from '../../types'
import { localToday } from '../../services/dates'
import { api } from '../../services/api'

type Props = {
  products: Product[]
  categories: ProductCategory[]
  customers: Customer[]
  orders: PosOrder[]
  canWrite: boolean
  tenantId: number
  cashierId: number
  cashierName: string
  posConfig: PosConfig
  onUpdateConfig: (cfg: PosConfig) => void
  cashSessions: PosCashSession[]
  onUpdateSessions: (s: PosCashSession[]) => void
  initialView?: 'register' | 'config'
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  onAddCustomer: (c: Customer) => void
  /** Save a completed sale (order + paid invoice, one transaction); resolves with the saved order */
  onCheckout: (order: PosOrder) => Promise<PosOrder>
  /** Void a sale: invoice cancelled, stock and accounts reversed */
  onVoid: (id: number) => Promise<PosOrder>
  gstEnabled?: boolean
  defaultGstType?: 'cgst_sgst' | 'igst'
  gstin?: string
}

type View = 'pos' | 'history' | 'dashboard' | 'config' | 'shortcuts' | 'sessions'

type HeldOrder = {
  items: PosCartItem[]
  customerId: number | null
  note: string
  label: string
  orderDiscType: 'pct' | 'fixed'
  orderDiscValue: number
}

function recalcItem(i: PosCartItem): PosCartItem {
  const base = i.qty * i.unitPrice
  const disc = base * (i.discountPct / 100)
  const taxable = base - disc
  const tax = taxable * (i.taxPct / 100)
  return { ...i, discountAmount: disc, taxAmount: tax, total: taxable + tax }
}

function calcTotals(items: PosCartItem[]) {
  let subtotal = 0, totalDiscount = 0, totalTax = 0
  for (const it of items) {
    subtotal      += it.qty * it.unitPrice
    totalDiscount += it.discountAmount
    totalTax      += it.taxAmount
  }
  return { subtotal, totalDiscount, totalTax, grandTotal: subtotal - totalDiscount + totalTax }
}

const PAY_METHODS: { value: PosPaymentMethod; label: string; icon: React.ReactNode }[] = [
  { value: 'Cash',   label: 'Cash',   icon: <Banknote   size={15}/> },
  { value: 'Card',   label: 'Card',   icon: <CreditCard size={15}/> },
  { value: 'UPI',    label: 'UPI',    icon: <Smartphone size={15}/> },
]

function fmtDate(d: string) {
  return new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function fmtCurrency(n: number) {
  const v = Number(n) || 0
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function Rs({ n }: { n: number; size?: number }) {
  return <span className="pos-amt">{fmtCurrency(n)}</span>
}
/** Build a UPI payment URL for QR code generation */
function buildUpiUrl(vpa: string, name: string, amount: number, note: string) {
  const params = new URLSearchParams({
    pa: vpa, pn: name, am: amount.toFixed(2), cu: 'INR', tn: note,
  })
  return `upi://pay?${params.toString()}`
}

/** Render a QR code using qrserver.com (reliable, no CORS) */
function UpiQrCode({ upiUrl }: { upiUrl: string }) {
  const encoded = encodeURIComponent(upiUrl)
  const src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encoded}&margin=4`
  return (
    <div className="pos-upi-qr-wrap">
      <img src={src} alt="UPI QR Code" className="pos-upi-qr-img" width={180} height={180}
        onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}/>
      <div className="pos-upi-qr-label">Scan to pay via UPI</div>
    </div>
  )
}

/** Render a CODE128 barcode SVG inline via JsBarcode */
function BarcodeImg({ value, width = 1.6, height = 40 }: { value: string; width?: number; height?: number }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    if (ref.current && value) {
      try {
        JsBarcode(ref.current, value, { format: 'CODE128', width, height, displayValue: true, fontSize: 10, margin: 4 })
      } catch { /* invalid value */ }
    }
  }, [value, width, height])
  return <svg ref={ref} style={{ maxWidth: '100%' }}/>
}
// ── Receipt Modal ─────────────────────────────────────────────────────────────
function ReceiptModal({ order, storeName, cashierName, receiptFooter, onClose }: { order: PosOrder; storeName: string; cashierName: string; receiptFooter: string; onClose: () => void }) {
  const handlePrint = () => {
    const el = document.getElementById('pos-receipt-printable')
    if (!el) return
    const win = window.open('', '_blank', 'width=400,height=650,noopener')
    if (!win) return
    win.document.write(`<html><head><title>Receipt ${order.orderNo}</title><style>
      body{font-family:'Courier New',monospace;font-size:12px;margin:0;padding:16px;width:340px;}
      .center{text-align:center;}.bold{font-weight:bold;}
      hr{border:none;border-top:1px dashed #000;margin:6px 0;}
      .row{display:flex;justify-content:space-between;margin:2px 0;}
      .grand{display:flex;justify-content:space-between;font-weight:bold;font-size:14px;margin-top:4px;padding-top:4px;border-top:2px solid #000;}
      table{width:100%;border-collapse:collapse;}th{text-align:left;font-size:11px;border-bottom:1px dashed #000;padding:2px 0;}
      td{padding:2px 0;vertical-align:top;}.right{text-align:right;}.disc{color:#666;font-size:11px;}
    </style></head><body>${el.innerHTML}</body></html>`)
    win.document.close(); win.print(); win.close()
  }
  return (
    <div className="pos-receipt-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="pos-receipt-modal">
        <div className="pos-receipt-modal-header">
          <h3>Receipt</h3>
          <div style={{ display:'flex', gap:'0.5rem' }}>
            <button className="pos-receipt-print-btn" onClick={handlePrint}><Printer size={14}/> Print</button>
            <button className="pos-pay-close" onClick={onClose}><X size={16}/></button>
          </div>
        </div>
        <div id="pos-receipt-printable" className="pos-receipt-body">
          <div className="pos-receipt-store center">
            <div className="pos-receipt-store-name bold">{storeName || 'POS Terminal'}</div>
            <div className="pos-receipt-store-sub">{order.branchCode} &mdash; {fmtDate(order.date)}</div>
          </div>
          <hr className="pos-receipt-divider"/>
          <div className="pos-receipt-meta">
            <div className="row"><span>Order</span><b>{order.orderNo}</b></div>
            <div className="row"><span>Cashier</span><b>{cashierName}</b></div>
            <div className="row"><span>Customer</span><b>{order.customerName}</b></div>
          </div>
          <hr className="pos-receipt-divider"/>
          <table className="pos-receipt-items">
            <thead><tr><th>Item</th><th className="right">Qty</th><th className="right">Rate</th><th className="right">Amt</th></tr></thead>
            <tbody>
              {order.items.map((it, idx) => (
                <tr key={idx}>
                  <td>
                    <div>{it.productName}</div>
                    {it.discountPct > 0 && <div className="disc">-{it.discountPct}% disc</div>}
                    {it.taxPct > 0 && <div className="disc">+{it.taxPct}% tax</div>}
                  </td>
                  <td className="right">{it.qty}</td>
                  <td className="right">{fmtCurrency(it.unitPrice)}</td>
                  <td className="right">{fmtCurrency(it.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <hr className="pos-receipt-divider"/>
          <div className="pos-receipt-totals">
            <div className="row"><span>Subtotal</span><span>{fmtCurrency(order.subtotal)}</span></div>
            {order.totalDiscount > 0 && <div className="row disc"><span>Discount</span><span>-{fmtCurrency(order.totalDiscount)}</span></div>}
            {order.cgst  != null && order.cgst  > 0 && <div className="row"><span>CGST</span><span>{fmtCurrency(order.cgst)}</span></div>}
            {order.sgst  != null && order.sgst  > 0 && <div className="row"><span>SGST</span><span>{fmtCurrency(order.sgst)}</span></div>}
            {order.igst  != null && order.igst  > 0 && <div className="row"><span>IGST</span><span>{fmtCurrency(order.igst)}</span></div>}
            {order.totalTax > 0 && order.cgst == null && order.igst == null && <div className="row"><span>Tax</span><span>{fmtCurrency(order.totalTax)}</span></div>}
            <div className="grand"><span>TOTAL</span><span>{fmtCurrency(order.grandTotal)}</span></div>
          </div>
          <hr className="pos-receipt-divider"/>
          <div className="pos-receipt-payment">
            <div className="row"><span>Payment</span><span>{order.paymentMethod}</span></div>
            {order.splitPayment && <div className="row disc"><span>Split</span><span>{order.splitPayment}</span></div>}
            <div className="row"><span>Paid</span><span>{fmtCurrency(order.amountPaid)}</span></div>
            {order.change > 0 && <div className="row"><span>Change</span><span>{fmtCurrency(order.change)}</span></div>}
          </div>
          {order.note && (<><hr className="pos-receipt-divider"/><div className="pos-receipt-note">Note: {order.note}</div></>)}
          <hr className="pos-receipt-divider"/>
          <div className="pos-receipt-barcode center">
            <BarcodeImg value={order.orderNo} width={1.4} height={36}/>
          </div>
          <hr className="pos-receipt-divider"/>
          <div className="pos-receipt-footer center">{receiptFooter || 'Thank you for your purchase!'}</div>
        </div>
        <button className="pos-pay-confirm-btn" onClick={onClose} style={{ margin:'0.75rem 1rem 1rem' }}>Done</button>
      </div>
    </div>
  )
}

export default function POSPage({
  products, categories, customers, orders,
  canWrite, tenantId, cashierId, cashierName,
  posConfig, onUpdateConfig, cashSessions, onUpdateSessions,
  initialView = 'register',
  onError, onSuccess, onAddCustomer, onCheckout, onVoid,
  gstEnabled = false, defaultGstType = 'cgst_sgst', gstin,
}: Props) {
  const { onModuleChange, workspaceMode, brandName } = useShell()

  const [isPosFullscreen, setIsPosFullscreen] = useState(false)
  const [showExitWarning, setShowExitWarning] = useState(false)
  const pendingExit = useRef(false)

  const togglePosFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsPosFullscreen(true)).catch(() => {})
    } else {
      document.exitFullscreen().then(() => setIsPosFullscreen(false)).catch(() => {})
    }
  }

  // PWA install prompt
  const [installPrompt, setInstallPrompt] = useState<Event & { prompt: () => void } | null>(null)
  const [appInstalled, setAppInstalled] = useState(false)
  useEffect(() => {
    const handler = (e: Event) => { e.preventDefault(); setInstallPrompt(e as Event & { prompt: () => void }) }
    const installedHandler = () => setAppInstalled(true)
    window.addEventListener('beforeinstallprompt', handler)
    window.addEventListener('appinstalled', installedHandler)
    return () => { window.removeEventListener('beforeinstallprompt', handler); window.removeEventListener('appinstalled', installedHandler) }
  }, [])
  const searchRef      = useRef<HTMLInputElement>(null)
  const tenderedRef    = useRef<HTMLInputElement>(null)
  const chargeButtonRef = useRef<HTMLButtonElement>(null)

  // view & search
  const [searchQ,          setSearchQ]          = useState('')
  const [activeCat,        setActiveCat]        = useState<number | null>(null)
  const [view,             setView]             = useState<View>(initialView === 'config' ? 'config' : 'pos')
  const [histSearch,       setHistSearch]       = useState('')
  const [histStatusFilter, setHistStatusFilter] = useState<'all' | 'Paid' | 'Void'>('all')

  // counter selection
  const counters = posConfig.counters ?? []
  const [selectedCounterId, setSelectedCounterId] = useState<number | null>(
    counters.length === 1 ? counters[0].id : null
  )
  const [showCounterSelect, setShowCounterSelect] = useState(false)
  const selectedCounter = counters.find(c => c.id === selectedCounterId) ?? null

  // cart
  const [cartItems,          setCartItems]          = useState<PosCartItem[]>([])
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null)
  const [orderNote,          setOrderNote]          = useState('')
  const [showNoteInput,      setShowNoteInput]      = useState(false)
  const [orderDiscType,      setOrderDiscType]      = useState<'pct' | 'fixed'>('pct')
  const [orderDiscValue,     setOrderDiscValue]     = useState<number | ''>('')

  // held · full panel shown/hidden
  const [heldOrders,     setHeldOrders]     = useState<HeldOrder[]>([])
  const [showHeldPanel,  setShowHeldPanel]  = useState(false)

  // payment modal
  const [payModal,       setPayModal]       = useState(false)
  const [charging,       setCharging]       = useState(false)
  const [payMethod,      setPayMethod]      = useState<PosPaymentMethod>('Cash')
  const [amountTendered, setAmountTendered] = useState('')
  const [splitEnabled,   setSplitEnabled]   = useState(false)
  const [splitMethod,    setSplitMethod]    = useState<PosPaymentMethod>('UPI')
  const [splitAmt,       setSplitAmt]       = useState('')

  // cash drawer
  const [showOpenCash,     setShowOpenCash]     = useState(false)
  const [showCloseCash,    setShowCloseCash]    = useState(false)
  const [openingBalance,   setOpeningBalance]   = useState('')
  const [closingBalance,   setClosingBalance]   = useState('')
  const [sessionNotes,     setSessionNotes]     = useState('')

  // GST type for current order — the default from Business Control → Invoice Settings
  const [gstType, setGstType] = useState<'cgst_sgst' | 'igst'>(defaultGstType)
  useEffect(() => {
    api.get<{ gstType?: string }>('/config/invoice-defaults')
      .then(d => setGstType(d?.gstType === 'inter' ? 'igst' : 'cgst_sgst'))
      .catch(() => { /* keep the default */ })
  }, [])

  // receipt
  const [receiptOrder, setReceiptOrder] = useState<PosOrder | null>(null)

  // customer search
  const [custSearch,  setCustSearch]  = useState('')
  const [custDropOpen, setCustDropOpen] = useState(false)
  const custRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!custDropOpen) return
    const handler = (e: MouseEvent) => { if (custRef.current && !custRef.current.contains(e.target as Node)) setCustDropOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [custDropOpen])
  // quick-add customer
  const [showAddCust,   setShowAddCust]   = useState(false)
  const [newCustName,   setNewCustName]   = useState('')
  const [newCustPhone,  setNewCustPhone]  = useState('')
  const [newCustEmail,  setNewCustEmail]  = useState('')

  // POS config local editing state
  const [cfgUpiVpa,         setCfgUpiVpa]         = useState(posConfig.upi.vpa)
  const [cfgUpiName,        setCfgUpiName]        = useState(posConfig.upi.name)
  const [cfgUpiDesc,        setCfgUpiDesc]        = useState(posConfig.upi.description)
  const [cfgFooter,         setCfgFooter]         = useState(posConfig.receiptFooter)
  const [cfgAllowDisc,      setCfgAllowDisc]      = useState(posConfig.allowCashDiscount)
  const [cfgRequireCust,    setCfgRequireCust]    = useState(posConfig.requireCustomer)
  // Counter management (local)
  const [cfgCounters,       setCfgCounters]       = useState<PosCounter[]>(posConfig.counters ?? [])
  const [newCounterName,    setNewCounterName]    = useState('')
  // Receipt design (local)
  const [cfgShowHeader,  setCfgShowHeader]  = useState(true)
  const [cfgHeaderText,  setCfgHeaderText]  = useState('')
  const [cfgShowGst,     setCfgShowGst]     = useState(false)
  const [cfgPaperWidth,  setCfgPaperWidth]  = useState<'58mm' | '80mm'>('80mm')
  // Hardware (local)
  const [cfgPrinterType, setCfgPrinterType] = useState<'browser' | 'thermal' | 'none'>('browser')
  const [cfgPrinterIp,   setCfgPrinterIp]   = useState('')
  const [cfgBarcodeMode, setCfgBarcodeMode] = useState(true)
  const [cfgCashDrawer,  setCfgCashDrawer]  = useState(false)
  const [cfgScannerType, setCfgScannerType] = useState<'usb' | 'serial' | 'bluetooth' | 'none'>('usb')
  const [cfgScannerPort, setCfgScannerPort] = useState('')
  // config tab
  const [cfgTab, setCfgTab] = useState<'general' | 'receipt' | 'counters' | 'hardware'>('general')
  // receipt preview modal
  const [showReceiptPreview, setShowReceiptPreview] = useState(false)
  const [receiptPreviewFull, setReceiptPreviewFull] = useState(false)

  const handlePrintTest = () => {
    const win = window.open('', '_blank', 'width=420,height=680')
    if (!win) return
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Receipt Test</title><style>body{font-family:'Courier New',monospace;font-size:12px;margin:0;padding:12px;width:${cfgPaperWidth}}.c{text-align:center}.b{font-weight:700}hr{border:none;border-top:1px dashed #999;margin:5px 0}table{width:100%;border-collapse:collapse}td,th{font-size:11px;padding:2px 0}.r{text-align:right}.row{display:flex;justify-content:space-between}</style></head><body>${cfgShowHeader ? `<div class="c b">${brandName}</div>` : ''}${cfgHeaderText ? `<div class="c">${cfgHeaderText}</div>` : ''}<hr><div class="row"><span>Order</span><b>#TEST-001</b></div><div class="row"><span>Date</span><span>${new Date().toLocaleDateString()}</span></div><hr><table><thead><tr><th style="text-align:left">Item</th><th class="r">Qty</th><th class="r">Amt</th></tr></thead><tbody><tr><td>Sample Product</td><td class="r">2</td><td class="r">₹200.00</td></tr><tr><td>Another Item</td><td class="r">1</td><td class="r">₹150.00</td></tr></tbody></table><hr><div class="row b"><span>TOTAL</span><span>₹350.00</span></div><div class="row"><span>Cash</span><span>₹350.00</span></div><hr><div class="c">${cfgFooter || 'Thank you for your purchase!'}</div><script>window.onload=function(){window.print();window.close();}</script></body></html>`)
    win.document.close()
  }

  // sync config form when prop changes (e.g., switching tabs)
  useEffect(() => {
    setCfgUpiVpa(posConfig.upi.vpa)
    setCfgUpiName(posConfig.upi.name)
    setCfgUpiDesc(posConfig.upi.description)
    setCfgFooter(posConfig.receiptFooter)
    setCfgAllowDisc(posConfig.allowCashDiscount)
    setCfgRequireCust(posConfig.requireCustomer)
    setCfgCounters(posConfig.counters ?? [])
  }, [posConfig])

  // -- Auto open-cash: when entering register view, require active session -----
  const hasActiveSession = cashSessions.some(s => s.tenantId === tenantId && s.status === 'Open')
  // On the Register, billing is blocked until a shift is open — the open-cash form cannot be dismissed
  const openCashRequired = view === 'pos' && !hasActiveSession
  const openCashVisible = !hasActiveSession && (showOpenCash || (openCashRequired && !showCounterSelect))
  const openingError = openingBalance.trim() !== '' && (Number.isNaN(Number(openingBalance)) || Number(openingBalance) < 0)
    ? 'Opening balance cannot be negative.' : ''
  const canOpenShift = openingBalance.trim() !== '' && !openingError && (counters.length === 0 || selectedCounterId !== null)
  function openShift() {
    if (!canOpenShift) return
    const bal = Math.round(Number(openingBalance) * 100) / 100
    const counter = counters.find(c => c.id === selectedCounterId)
    const session: PosCashSession = {
      id: Date.now(), tenantId, cashierId, cashierName,
      counterId: counter?.id, counterName: counter?.name,
      openedAt: new Date().toISOString(), openingBalance: bal, status: 'Open',
    }
    onUpdateSessions([...cashSessions, session])
    setOpeningBalance('')
    setShowOpenCash(false)
    onSuccess(`Shift opened with ${fmtCurrency(bal)} in the drawer.`)
  }
  useEffect(() => {
    if (view !== 'pos') return
    if (!hasActiveSession) {
      // If multiple counters and none selected, show counter select first
      // (the open-cash form itself shows by itself while there is no shift — see openCashRequired)
      if (counters.length > 1 && selectedCounterId === null) setShowCounterSelect(true)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  const tenantProducts   = useMemo(() => products.filter(p => p.tenantId === tenantId && p.status === 'Active'), [products, tenantId])
  const tenantCategories = useMemo(() => categories.filter(c => c.tenantId === tenantId), [categories, tenantId])
  const tenantCustomers  = useMemo(() => customers.filter(c => c.tenantId === tenantId && c.status === 'Active'), [customers, tenantId])
  const tenantOrders     = useMemo(() => orders.filter(o => o.tenantId === tenantId), [orders, tenantId])

  const filteredCusts = useMemo(() => {
    const q = custSearch.toLowerCase()
    return q ? tenantCustomers.filter(c => c.name.toLowerCase().includes(q) || (c.phone ?? '').includes(q)) : tenantCustomers
  }, [tenantCustomers, custSearch])
  const selectedCustName = tenantCustomers.find(c => c.id === selectedCustomerId)?.name ?? ''

  const filteredProducts = useMemo(() => {
    const q = searchQ.toLowerCase()
    return tenantProducts.filter(p => {
      const matchQ   = !q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)
      const matchCat = activeCat === null || p.categoryId === activeCat
      return matchQ && matchCat
    })
  }, [tenantProducts, searchQ, activeCat])

  // ── totals ────────────────────────────────────────────────────────────────
  const cartTotals   = useMemo(() => calcTotals(cartItems), [cartItems])
  const orderDiscAmt = useMemo(() => {
    if (!orderDiscValue) return 0
    const v = Number(orderDiscValue)
    return orderDiscType === 'pct'
      ? cartTotals.grandTotal * Math.min(v, 100) / 100
      : Math.min(v, cartTotals.grandTotal)
  }, [cartTotals.grandTotal, orderDiscType, orderDiscValue])
  const grandTotal    = Math.max(0, cartTotals.grandTotal - orderDiscAmt)

  const tenderedNum   = parseFloat(amountTendered) || 0
  const splitAmtNum   = parseFloat(splitAmt) || 0
  const primaryAmtNum = splitEnabled ? Math.max(0, grandTotal - splitAmtNum) : grandTotal
  const change        = payMethod === 'Cash' && !splitEnabled ? Math.max(0, tenderedNum - grandTotal) : 0

  // smart quick-tender amounts
  const quickAmounts = useMemo(() => {
    const base = grandTotal
    const candidates = [base, Math.ceil(base/10)*10, Math.ceil(base/50)*50, Math.ceil(base/100)*100, Math.ceil(base/500)*500]
    return [...new Set(candidates)].filter(v => v >= base).slice(0, 5)
  }, [grandTotal])


  // ── keyboard shortcuts ────────────────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if (e.key === 'F2') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select() }
      if (e.key === 'Escape') {
        if (receiptOrder)  { setReceiptOrder(null); return }
        if (payModal)      { setPayModal(false); return }
        if (showHeldPanel) { setShowHeldPanel(false); return }
        if (showOpenCash && !openCashRequired) { setShowOpenCash(false); return }
        if (showCloseCash) { setShowCloseCash(false); return }
      }
      if (e.key === 'F8' && !payModal && !receiptOrder && view === 'pos') {
        e.preventDefault()
        if (cartItems.length > 0 && canWrite && !(posConfig.requireCustomer && !selectedCustomerId) && hasActiveSession) {
          openPayModal()
        }
      }
      if (e.key === 'F3' && !inInput && view === 'pos') { e.preventDefault(); setCustDropOpen(true) }
      if (e.key === 'F4' && !inInput && view === 'pos') { e.preventDefault(); if (cartItems.length > 0) holdOrder() }
      if (e.key === 'F5' && !inInput && view === 'pos') { e.preventDefault(); if (cartItems.length > 0) clearCart() }
      if (e.key === 'F9' && !inInput) { e.preventDefault(); setView(v => v === 'pos' ? 'history' : 'pos') }
      if (e.key === 'F11') { e.preventDefault(); togglePosFullscreen() }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })

  // ── cart mutations ────────────────────────────────────────────────────────
  const addToCart = (p: Product) => {
    if (!canWrite) return
    setCartItems(prev => {
      const idx = prev.findIndex(i => i.productId === p.id)
      if (idx !== -1) return prev.map((i, n) => n === idx ? recalcItem({ ...i, qty: i.qty + 1 }) : i)
      return [...prev, recalcItem({
        productId: p.id, productCode: p.code, productName: p.name,
        unit: p.unit, qty: 1, unitPrice: p.sellingPrice,
        discountPct: 0, taxPct: p.taxPct, discountAmount: 0, taxAmount: 0, total: 0,
      })]
    })
  }

  // barcode / quick-add: Enter on search adds exact code match or single result
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    const exact = tenantProducts.find(p => p.code.toLowerCase() === searchQ.trim().toLowerCase())
    if (exact) { addToCart(exact); setSearchQ(''); onSuccess(`Added: ${exact.name}`); return }
    if (filteredProducts.length === 1) { addToCart(filteredProducts[0]); setSearchQ('') }
  }

  const setQty = (productId: number, qty: number) => {
    if (qty < 1) { removeItem(productId); return }
    setCartItems(prev => prev.map(i => i.productId === productId ? recalcItem({ ...i, qty }) : i))
  }

  const setDiscount = (productId: number, pct: number) => {
    const v = Math.min(100, Math.max(0, pct))
    setCartItems(prev => prev.map(i => i.productId === productId ? recalcItem({ ...i, discountPct: v }) : i))
  }

  const removeItem = (productId: number) => setCartItems(prev => prev.filter(i => i.productId !== productId))

  const clearCart = () => {
    setCartItems([]); setSelectedCustomerId(null); setAmountTendered('')
    setOrderNote(''); setShowNoteInput(false); setOrderDiscValue('')
    setSplitEnabled(false); setSplitAmt('')
  }

  const holdOrder = () => {
    if (cartItems.length === 0) return
    const label = `Hold ${heldOrders.length + 1} — ${cartItems.length} item(s)`
    setHeldOrders(prev => [...prev, {
      items: cartItems, customerId: selectedCustomerId, note: orderNote, label,
      orderDiscType, orderDiscValue: Number(orderDiscValue) || 0,
    }])
    clearCart(); onSuccess('Order held')
  }

  // -- charge -----------------------------------------------------------------
  const openPayModal = useCallback(() => {
    setPayMethod('Cash')
    setSplitEnabled(false)
    setSplitAmt('')
    setAmountTendered(String(grandTotal))
    setPayModal(true)
  }, [grandTotal])

  const handleConfirmPayment = async () => {
    if (!canWrite || cartItems.length === 0 || charging) return
    if (payMethod === 'Cash' && !splitEnabled && tenderedNum < grandTotal) {
      onError('Amount tendered is less than total'); return
    }
    if (splitEnabled) {
      if (splitAmtNum <= 0) { onError('Enter a valid split amount'); return }
      if (splitAmtNum >= grandTotal) { onError('Split amount must be less than the total'); return }
    }
    const newId    = Math.max(0, ...orders.map(o => o.id)) + 1
    const orderNo  = `POS-${String(newId).padStart(5, '0')}`
    const customer = tenantCustomers.find(c => c.id === selectedCustomerId)
    const cgst = gstEnabled && gstType === 'cgst_sgst' ? cartTotals.totalTax / 2 : 0
    const sgst = gstEnabled && gstType === 'cgst_sgst' ? cartTotals.totalTax / 2 : 0
    const igst = gstEnabled && gstType === 'igst' ? cartTotals.totalTax : 0
    const newOrder: PosOrder = {
      id: newId, orderNo, date: new Date().toISOString().slice(0, 16),
      customerId: selectedCustomerId,
      customerName: customer?.name ?? 'Walk-in Customer',
      cashierId, items: cartItems,
      subtotal:      cartTotals.subtotal,
      totalDiscount: cartTotals.totalDiscount + orderDiscAmt,
      totalTax:      cartTotals.totalTax,
      grandTotal,
      amountPaid: payMethod === 'Cash' && !splitEnabled ? tenderedNum : grandTotal,
      change:     payMethod === 'Cash' && !splitEnabled ? change : 0,
      paymentMethod: payMethod, status: 'Paid',
      branchCode: '', tenantId,   // server tags the organisation's active branch
      note:             orderNote.trim() || undefined,
      orderDiscountAmt: orderDiscAmt > 0 ? orderDiscAmt : undefined,
      splitPayment:     splitEnabled ? `${splitMethod}: ${fmtCurrency(splitAmtNum)}` : undefined,
      gstType:  gstEnabled ? gstType : undefined,
      cgst:     gstEnabled && cgst > 0 ? cgst : undefined,
      sgst:     gstEnabled && sgst > 0 ? sgst : undefined,
      igst:     gstEnabled && igst > 0 ? igst : undefined,
      gstin:    gstEnabled && gstin ? gstin : undefined,
    }
    // The server numbers the order and books the sale; keep the cart if it fails so nothing is lost
    setCharging(true)
    try {
      const saved = await onCheckout(newOrder)
      setPayModal(false)
      setReceiptOrder({ ...newOrder, ...saved, items: saved.items?.length ? saved.items : newOrder.items })
      clearCart()
      onSuccess(`${saved.orderNo} — ${fmtCurrency(grandTotal)} collected`)
    } catch (err) {
      onError(`Sale not saved: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setCharging(false)
    }
  }

  const voidOrder = async (id: number) => {
    try {
      const saved = await onVoid(id)
      onSuccess(`${saved.orderNo} voided — stock and accounts reversed`)
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    }
  }

  // ── order history filter ──────────────────────────────────────────────────
  const filteredHistory = useMemo(() => {
    const q = histSearch.toLowerCase()
    return tenantOrders.filter(o => {
      const matchQ = !q || o.orderNo.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) || o.paymentMethod.toLowerCase().includes(q)
      const matchS = histStatusFilter === 'all' || o.status === histStatusFilter
      return matchQ && matchS
    })
  }, [tenantOrders, histSearch, histStatusFilter])

  const todayStr       = localToday()
  const todayOrders    = useMemo(() => tenantOrders.filter(o => o.status === 'Paid' && o.date.startsWith(todayStr)), [tenantOrders, todayStr])
  const todaySales     = todayOrders.reduce((s, o) => s + o.grandTotal, 0)
  const todayItems     = todayOrders.reduce((s, o) => s + (o.items ?? []).reduce((c, i) => c + i.qty, 0), 0)
  const todayAvgTicket = todayOrders.length > 0 ? todaySales / todayOrders.length : 0

  const payBreakdown = useMemo(() => {
    const methods: PosPaymentMethod[] = ['Cash', 'Card', 'UPI', 'Credit']
    return methods.map(m => ({
      method: m,
      count: todayOrders.filter(o => o.paymentMethod === m).length,
      total: todayOrders.filter(o => o.paymentMethod === m).reduce((s, o) => s + o.grandTotal, 0),
    })).filter(b => b.count > 0)
  }, [todayOrders])

  const topProducts = useMemo(() => {
    const map: Record<number, { name: string; qty: number; revenue: number }> = {}
    todayOrders.forEach(o => (o.items ?? []).forEach(it => {
      if (!map[it.productId]) map[it.productId] = { name: it.productName, qty: 0, revenue: 0 }
      map[it.productId].qty     += it.qty
      map[it.productId].revenue += it.total
    }))
    return Object.values(map).sort((a, b) => b.revenue - a.revenue).slice(0, 5)
  }, [todayOrders])

  return (
    <div className="pos-shell">


      {/* Install banner: shown when running as popup and PWA not yet installed */}
      {installPrompt && !appInstalled && window.opener && (
        <div className="pos-install-banner">
          <Monitor size={14}/>
          <span>Install POS as a desktop app to remove the address bar.</span>
          <button className="pos-install-banner-btn"
            onClick={() => { installPrompt.prompt(); setInstallPrompt(null) }}>
            Install Now
          </button>
          <button className="pos-install-banner-dismiss" onClick={() => setInstallPrompt(null)} title="Dismiss"><X size={13}/></button>
        </div>
      )}
      {/* ── Top bar ──────────────────────────────────────────────────────── */}
      <div className="pos-topbar">
        <div className="pos-topbar-left">
          <ShoppingBag size={18}/>
          <span className="pos-topbar-title">{brandName}</span>
          <span className="pos-topbar-cashier">Cashier: <b>{cashierName}</b></span>
          {selectedCounter && (
            <span className="pos-topbar-counter" title="Active counter">
              <CounterIcon size={11}/> {selectedCounter.name}
            </span>
          )}
          {!hasActiveSession && (
            <span className="pos-topbar-no-session">No active session</span>
          )}
        </div>
        <div className="pos-topbar-center">
          <nav className="pos-nav" aria-label="POS">
            {([
              ['pos', <ShoppingBag size={14}/>, 'Register'],
              ['history', <Clock size={14}/>, 'Orders'],
              ['dashboard', <BarChart2 size={14}/>, 'Dashboard'],
              ['sessions', <IndianRupee size={14}/>, 'Sessions'],
              ['config', <Settings size={14}/>, 'Config'],
              ['shortcuts', <Keyboard size={14}/>, 'Shortcuts'],
            ] as [View, React.ReactNode, string][]).map(([v, icon, label]) => (
              <button key={v} className={`pos-nav-btn${view === v ? ' active' : ''}`} onClick={() => setView(v)} title={label}>
                {icon}<span>{label}</span>
              </button>
            ))}
          </nav>
        </div>
        <div className="pos-topbar-right">
          <div className="pos-today-sales">
            <span className="pos-today-label">Today</span>
            <span className="pos-today-value">{fmtCurrency(todaySales)}</span>
          </div>
          {counters.length > 1 && (
            <button className="pos-counter-select-btn" onClick={() => setShowCounterSelect(true)}
              title="Change counter">
              <CounterIcon size={13}/>
              {selectedCounter ? selectedCounter.name : 'Select Counter'}
            </button>
          )}
          <button
            className={`pos-cash-session-btn${hasActiveSession ? ' open' : ' closed'}`}
            onClick={() => {
              const open = cashSessions.find(s => s.tenantId === tenantId && s.status === 'Open')
              if (open) setShowCloseCash(true); else setShowOpenCash(true)
            }}
          >
            <IndianRupee size={13}/>
            {hasActiveSession ? 'Close Cash' : 'Open Cash'}
          </button>
          {heldOrders.length > 0 && (
            <button className="pos-held-badge" onClick={() => setShowHeldPanel(true)}>
              <Clock size={13}/> {heldOrders.length} held
            </button>
          )}
          {installPrompt && !appInstalled && (
            <button className="pos-install-btn"
              title="Install POS as desktop app"
              onClick={() => { installPrompt.prompt(); setInstallPrompt(null) }}>
              <Monitor size={14}/> Install App
            </button>
          )}
          <button className="pos-exit-btn"
            onClick={() => { if (hasActiveSession) { setShowExitWarning(true) } else { onModuleChange(workspaceMode ? 'workspace' : 'dashboard') } }}
            title={workspaceMode ? 'Back to Workspace' : 'Leave POS and open the full app'}>
            <LayoutDashboard size={14}/><span>{workspaceMode ? 'Workspace' : 'App Mode'}</span>
          </button>
          <button className="pos-topbar-fs-btn" onClick={togglePosFullscreen}
            title={isPosFullscreen ? 'Exit full screen (F11)' : 'Full screen (F11)'}>
            {isPosFullscreen ? <Minimize2 size={16}/> : <Maximize2 size={16}/> }
          </button>
        </div>
      </div>

      {/* ════════ REGISTER ════════════════════════════════════════════════ */}
      {view === 'pos' && (
        <div className="pos-body">

          {/* Left: catalogue */}
          <div className="pos-left">
            <div className="pos-search-row">
              <div className="pos-search-wrap">
                <Barcode size={14} className="pos-search-icon"/>
                <input
                  ref={searchRef}
                  className="pos-search-input"
                  placeholder="Search or scan barcode — Enter to quick-add (F2)"
                  value={searchQ}
                  onChange={e => setSearchQ(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                />
                {searchQ && <button className="pos-search-clear" onClick={() => setSearchQ('')}><X size={13}/></button>}
              </div>
            </div>
            <div className="pos-cat-bar">
              <button className={`pos-cat-chip${activeCat === null ? ' active' : ''}`} onClick={() => setActiveCat(null)}>
                All ({tenantProducts.length})
              </button>
              {tenantCategories.map(c => (
                <button key={c.id}
                  className={`pos-cat-chip${activeCat === c.id ? ' active' : ''}`}
                  style={{ '--cat-color': c.color } as React.CSSProperties}
                  onClick={() => setActiveCat(activeCat === c.id ? null : c.id)}
                >
                  <span className="pos-cat-dot" style={{ background: c.color }}/>{c.name}
                </button>
              ))}
            </div>
            <div className="pos-product-grid">
              {filteredProducts.length === 0 && <div className="pos-empty-products">No products found</div>}
              {filteredProducts.map(p => {
                const cat     = tenantCategories.find(c => c.id === p.categoryId)
                const inCart  = cartItems.find(i => i.productId === p.id)
                const noStock = p.type !== 'Service' && p.stockQty <= 0
                return (
                  <button key={p.id}
                    className={`pos-product-card${noStock ? ' out-of-stock' : ''}${inCart ? ' in-cart' : ''}`}
                    onClick={() => !noStock && addToCart(p)} disabled={noStock || !canWrite}
                    title={noStock ? 'Out of stock' : p.name}
                  >
                    <div className="pos-product-name">
                      {cat && <span className="pos-product-cat-dot" style={{ background: cat.color ?? 'var(--bp)' }}/>}
                      <span className="pos-product-name-text">{p.name}</span>
                    </div>
                    <div className="pos-product-code">{p.code}</div>
                    <div className="pos-product-price"><Rs n={p.sellingPrice} size={13}/></div>
                    <div className={`pos-product-stock${noStock ? ' zero' : p.type !== 'Service' && p.stockQty <= p.reorderLevel ? ' low' : ''}`}>
                      {noStock ? 'Out of stock' : p.type === 'Service' ? 'Service' : `Stock: ${p.stockQty} ${p.unit}`}
                    </div>
                    {inCart && <div className="pos-product-in-cart-badge">{inCart.qty}</div>}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right: order panel */}
          <div className="pos-right">
            <div className="pos-order-header">
              <div className="pos-order-title">
                <span className="pos-order-icon"><Receipt size={15}/></span>
                <span className="pos-order-title-text">
                  Current Order
                  <small>{cartItems.length ? `${cartItems.length} item${cartItems.length === 1 ? '' : 's'} · ${cartItems.reduce((n, i) => n + i.qty, 0)} qty` : 'No items yet'}</small>
                </span>
              </div>
              <div className="pos-order-actions">
                {heldOrders.length > 0 && (
                  <button className="pos-held-btn" onClick={() => setShowHeldPanel(true)}>
                    <Clock size={14}/> Held ({heldOrders.length})
                  </button>
                )}
                <button
                  className={`pos-note-toggle-btn${showNoteInput || orderNote ? ' active' : ''}`}
                  onClick={() => setShowNoteInput(p => !p)} title="Add order note"
                ><FileText size={14}/> {orderNote ? '' : 'Note'}</button>
                {cartItems.length > 0 && (
                  <button className="pos-clear-btn" onClick={clearCart}><X size={14}/> Clear</button>
                )}
              </div>
            </div>

            {/* Customer */}
            <div className="pos-customer-row" ref={custRef}>
              <User size={13} className="pos-customer-icon"/>
              <div className="pos-cust-search-wrap">
                <input
                  className={`pos-cust-search-input${selectedCustomerId ? ' has-customer' : ''}`}
                  placeholder={selectedCustomerId ? selectedCustName : 'Walk-in / search customer (F3)'}
                  value={custSearch}
                  onChange={e => { setCustSearch(e.target.value); setCustDropOpen(true) }}
                  onFocus={() => setCustDropOpen(true)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') { setCustDropOpen(false); setCustSearch('') }
                    if (e.key === 'Enter' && filteredCusts.length === 1) {
                      setSelectedCustomerId(filteredCusts[0].id)
                      setCustSearch(''); setCustDropOpen(false)
                    }
                  }}
                />
                {selectedCustomerId && (
                  <button className="pos-cust-clear-btn" title="Remove customer (back to walk-in)" aria-label="Remove customer" onClick={() => { setSelectedCustomerId(null); setCustSearch('') }}>
                    <X size={11}/>
                  </button>
                )}
                {custDropOpen && (
                  <div className="pos-cust-dropdown">
                    <div className="pos-cust-drop-item pos-cust-walk-in"
                      onMouseDown={() => { setSelectedCustomerId(null); setCustSearch(''); setCustDropOpen(false) }}>
                      Walk-in Customer
                    </div>
                    {filteredCusts.slice(0, 20).map(c => (
                      <div key={c.id} className={`pos-cust-drop-item${c.id === selectedCustomerId ? ' selected' : ''}`}
                        onMouseDown={() => { setSelectedCustomerId(c.id); setCustSearch(''); setCustDropOpen(false) }}>
                        <span className="pos-cust-drop-name">{c.name}</span>
                        {c.phone && <span className="pos-cust-drop-phone">{c.phone}</span>}
                      </div>
                    ))}
                    {filteredCusts.length === 0 && <div className="pos-cust-drop-empty">No customers found</div>}
                  </div>
                )}
              </div>
              <button className="pos-add-cust-btn" title="Add new customer" onClick={() => { setNewCustName(''); setNewCustPhone(''); setNewCustEmail(''); setShowAddCust(true) }}>
                <Plus size={13}/>
              </button>
            </div>

            {/* Order note */}
            {showNoteInput && (
              <div className="pos-note-section">
                <textarea
                  className="pos-note-textarea"
                  placeholder="Order note, special instructions..."
                  value={orderNote}
                  onChange={e => setOrderNote(e.target.value)}
                  maxLength={120}
                  rows={2}
                  autoFocus
                />
                <div className="pos-note-footer">
                  {orderNote && (
                    <button className="pos-note-clear-btn" onClick={() => { setOrderNote(''); setShowNoteInput(false) }}>
                      <X size={11}/> Clear
                    </button>
                  )}
                  <span className="pos-note-count">{orderNote.length}/120</span>
                </div>
              </div>
            )}

            {/* Cart */}
            <div className="pos-cart">
              {cartItems.length === 0 ? (
                <div className="pos-cart-empty">
                  <ShoppingBag size={32} className="pos-cart-empty-icon"/>
                  <p>Add products from the catalogue</p>
                  <p className="pos-cart-hint">F2 to search &middot; Enter to quick-add by code &middot; F8 to charge</p>
                </div>
              ) : (
                <table className="pos-cart-table">
                  <thead><tr><th>Product</th><th>Qty</th>{posConfig.allowCashDiscount && <th>Disc%</th>}<th className="pos-th-right">Total</th><th></th></tr></thead>
                  <tbody>
                    {cartItems.map(item => (
                      <tr key={item.productId}>
                        <td>
                          <div className="pos-cart-item-name">{item.productName}</div>
                          <div className="pos-cart-item-sub">
                            <Rs n={item.unitPrice} size={11}/> &times; {item.qty} {item.unit}
                            {item.taxPct > 0 && <span className="pos-cart-tax-badge">+{item.taxPct}% tax</span>}
                          </div>
                        </td>
                        <td>
                          <div className="pos-qty-ctrl">
                            <button onClick={() => setQty(item.productId, item.qty - 1)}><Minus size={11}/></button>
                            <span>{item.qty}</span>
                            <button onClick={() => setQty(item.productId, item.qty + 1)}><Plus size={11}/></button>
                          </div>
                        </td>
                        {posConfig.allowCashDiscount && (
                          <td>
                            <input className="pos-disc-input" type="number" min={0} max={100} step={0.5}
                              value={item.discountPct}
                              onChange={e => setDiscount(item.productId, Number(e.target.value))}/>
                          </td>
                        )}
                        <td className="pos-td-right"><Rs n={item.total}/></td>
                        <td><button className="pos-remove-btn" onClick={() => removeItem(item.productId)}><Trash2 size={13}/></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Order-level discount */}
            {cartItems.length > 0 && posConfig.allowCashDiscount && (
              <div className="pos-order-disc-section">
                <span className="pos-order-disc-label2"><Tag size={12}/> Discount</span>
                <div className="pos-disc-type-pills">
                  <button className={`pos-disc-type-pill${orderDiscType === 'pct' ? ' active' : ''}`}
                    onClick={() => { setOrderDiscType('pct'); setOrderDiscValue('') }}
                  ><Percent size={11}/> %</button>
                  <button className={`pos-disc-type-pill${orderDiscType === 'fixed' ? ' active' : ''}`}
                    onClick={() => { setOrderDiscType('fixed'); setOrderDiscValue('') }}
                  ><IndianRupee size={11}/> </button>
                </div>
                <div className="pos-order-disc-input-wrap">
                  <input className="pos-order-disc-input2" type="number" min={0}
                    max={orderDiscType === 'pct' ? 100 : cartTotals.grandTotal} step={0.5}
                    value={orderDiscValue} placeholder="0"
                    onChange={e => setOrderDiscValue(e.target.value === '' ? '' : Number(e.target.value))}/>
                  <span className="pos-order-disc-suffix">{orderDiscType === 'pct' ? '%' : ''}</span>
                  {orderDiscValue !== '' && orderDiscValue !== 0 && (
                    <button className="pos-disc-clear" onClick={() => setOrderDiscValue('')}><X size={11}/></button>
                  )}
                </div>
                {orderDiscAmt > 0 && (
                  <span className="pos-order-disc-saving-amt" style={{ marginLeft: 'auto' }}>-<Rs n={orderDiscAmt}/></span>
                )}
              </div>
            )}

            {/* Totals */}
            <div className="pos-totals">
              <div className="pos-totals-row"><span>Subtotal</span><span><Rs n={cartTotals.subtotal}/></span></div>
              {cartTotals.totalDiscount > 0 && (
                <div className="pos-totals-row pos-totals-disc"><span>Item Discounts</span><span>-<Rs n={cartTotals.totalDiscount}/></span></div>
              )}
              {orderDiscAmt > 0 && (
                <div className="pos-totals-row pos-totals-disc">
                  <span>Order Discount {orderDiscType === 'pct' ? `(${orderDiscValue}%)` : ''}</span>
                  <span>-<Rs n={orderDiscAmt}/></span>
                </div>
              )}
              {gstEnabled && cartTotals.totalTax > 0 && gstType === 'cgst_sgst' && (
                <>
                  <div className="pos-totals-row pos-totals-gst"><span>CGST</span><span><Rs n={cartTotals.totalTax / 2}/></span></div>
                  <div className="pos-totals-row pos-totals-gst"><span>SGST</span><span><Rs n={cartTotals.totalTax / 2}/></span></div>
                </>
              )}
              {gstEnabled && cartTotals.totalTax > 0 && gstType === 'igst' && (
                <div className="pos-totals-row pos-totals-gst"><span>IGST</span><span><Rs n={cartTotals.totalTax}/></span></div>
              )}
              {!gstEnabled && cartTotals.totalTax > 0 && (
                <div className="pos-totals-row"><span>Tax</span><span><Rs n={cartTotals.totalTax}/></span></div>
              )}
              <div className="pos-totals-grand"><span>Total</span><span><Rs n={grandTotal} size={14}/></span></div>
            </div>

            {/* Charge bar */}
            <div className="pos-charge-bar">
              {!hasActiveSession && (
                <div className="pos-no-session-hint">
                  <IndianRupee size={13}/> Open cash drawer to start billing
                  <button className="pos-open-session-inline-btn" onClick={() => setShowOpenCash(true)}>Open Cash</button>
                </div>
              )}
              {hasActiveSession && posConfig.requireCustomer && !selectedCustomerId && cartItems.length > 0 && (
                <div className="pos-require-customer-hint">Select a customer to proceed</div>
              )}
              <div className="pos-charge-bar-btns">
                <button className="pos-hold-btn" onClick={holdOrder} disabled={cartItems.length === 0}>
                  <Clock size={14}/> Hold
                </button>
                <button ref={chargeButtonRef} className="pos-charge-btn"
                  onClick={openPayModal}
                  disabled={cartItems.length === 0 || !canWrite || !hasActiveSession || (posConfig.requireCustomer && !selectedCustomerId)}>
                  <CheckCircle2 size={16}/> PAYMENT · <Rs n={grandTotal} size={14}/>
                  <span className="pos-charge-shortcut">F8</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ════════ ORDER HISTORY ═══════════════════════════════════════════ */}
      {view === 'history' && (
        <div className="pos-history">
          <div className="pos-history-toolbar">
            <div className="pos-search-wrap pos-hist-search">
              <Search size={14} className="pos-search-icon"/>
              <input className="pos-search-input" placeholder="Search by order no, customer, payment..."
                value={histSearch} onChange={e => setHistSearch(e.target.value)}/>
              {histSearch && <button className="pos-search-clear" onClick={() => setHistSearch('')}><X size={13}/></button>}
            </div>
            <div className="pos-hist-status-filters">
              {(['all', 'Paid', 'Void'] as const).map(s => (
                <button key={s} className={`pos-hist-filter-btn${histStatusFilter === s ? ' active' : ''}`}
                  onClick={() => setHistStatusFilter(s)}>{s === 'all' ? 'All' : s}</button>
              ))}
            </div>
            <div className="pos-history-stats">
              <span className="pos-hist-stat"><b>{tenantOrders.filter(o => o.status === 'Paid').length}</b> paid</span>
              <span className="pos-hist-stat pos-hist-stat-void"><b>{tenantOrders.filter(o => o.status === 'Void').length}</b> voided</span>
            </div>
          </div>
          <div className="pos-history-table-wrap">
            <table className="pos-history-table">
              <thead>
                <tr>
                  <th>Order No</th><th>Date</th><th>Customer</th><th>Items</th>
                  <th>Payment</th><th className="pos-th-right">Total</th><th>Status</th><th></th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.length === 0 && (
                  <tr><td colSpan={8} className="pos-hist-empty">No orders found</td></tr>
                )}
                {filteredHistory.map(o => (
                  <tr key={o.id} className={o.status === 'Void' ? 'pos-hist-void' : ''}>
                    <td className="pos-hist-orderno">{o.orderNo}</td>
                    <td>{fmtDate(o.date)}</td>
                    <td>
                      <div>{o.customerName}</div>
                      {o.note && <div className="pos-hist-note">{o.note}</div>}
                    </td>
                    <td>{o.items.length} item{o.items.length !== 1 ? 's' : ''}</td>
                    <td>
                      <span className="pos-pay-method-badge">{o.paymentMethod}</span>
                      {o.splitPayment && <div className="pos-hist-split">{o.splitPayment}</div>}
                    </td>
                    <td className="pos-td-right pos-hist-total"><Rs n={o.grandTotal}/></td>
                    <td><span className={`pos-status-badge pos-status-${o.status.toLowerCase()}`}>{o.status}</span></td>
                    <td className="pos-hist-actions">
                      {o.status === 'Paid' && canWrite && (
                        <button className="pos-void-btn" title="Void"
                          onClick={() => { if (window.confirm(`Void order ${o.orderNo}?`)) voidOrder(o.id) }}>
                          <X size={13}/>
                        </button>
                      )}
                      <button className="pos-print-btn" title="View receipt" onClick={() => setReceiptOrder(o)}>
                        <Printer size={13}/>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ════════ DASHBOARD ═══════════════════════════════════════════════ */}
      {view === 'dashboard' && (
        <div className="pos-dashboard">
          <div className="pos-dash-section-title">Today's Shift Summary</div>
          <div className="pos-dash-kpis">
            <div className="pos-dash-kpi">
              <div className="pos-dash-kpi-icon" style={{ background:'#dcfce7', color:'#16a34a' }}><TrendingUp size={20}/></div>
              <div className="pos-dash-kpi-body"><div className="pos-dash-kpi-val">{fmtCurrency(todaySales)}</div><div className="pos-dash-kpi-label">Total Revenue</div></div>
            </div>
            <div className="pos-dash-kpi">
              <div className="pos-dash-kpi-icon" style={{ background:'#dbeafe', color:'#2563eb' }}><Receipt size={20}/></div>
              <div className="pos-dash-kpi-body"><div className="pos-dash-kpi-val">{todayOrders.length}</div><div className="pos-dash-kpi-label">Transactions</div></div>
            </div>
            <div className="pos-dash-kpi">
              <div className="pos-dash-kpi-icon" style={{ background:'#fef9c3', color:'#ca8a04' }}><ShoppingBag size={20}/></div>
              <div className="pos-dash-kpi-body"><div className="pos-dash-kpi-val">{todayItems}</div><div className="pos-dash-kpi-label">Items Sold</div></div>
            </div>
            <div className="pos-dash-kpi">
              <div className="pos-dash-kpi-icon" style={{ background:'#ede9fe', color:'#7c3aed' }}><Tag size={20}/></div>
              <div className="pos-dash-kpi-body"><div className="pos-dash-kpi-val">{fmtCurrency(todayAvgTicket)}</div><div className="pos-dash-kpi-label">Avg Ticket</div></div>
            </div>
          </div>

          <div className="pos-dash-row">
            <div className="pos-dash-card">
              <div className="pos-dash-card-title">Payment Methods</div>
              {payBreakdown.length === 0 ? <div className="pos-dash-empty">No transactions today</div> : (
                <div className="pos-dash-pay-list">
                  {payBreakdown.map(b => (
                    <div key={b.method} className="pos-dash-pay-row">
                      <span className="pos-pay-method-badge">{b.method}</span>
                      <div className="pos-dash-pay-bar-wrap">
                        <div className="pos-dash-pay-bar" style={{ width:`${(b.total/todaySales)*100}%` }}/>
                      </div>
                      <span className="pos-dash-pay-pct">{Math.round((b.total/todaySales)*100)}%</span>
                      <span className="pos-dash-pay-amt">{fmtCurrency(b.total)}</span>
                      <span className="pos-dash-pay-count">{b.count} orders</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="pos-dash-card">
              <div className="pos-dash-card-title">Top Products Today</div>
              {topProducts.length === 0 ? <div className="pos-dash-empty">No sales today</div> : (
                <table className="pos-dash-top-table">
                  <thead><tr><th>#</th><th>Product</th><th className="pos-th-right">Qty</th><th className="pos-th-right">Revenue</th></tr></thead>
                  <tbody>
                    {topProducts.map((p, i) => (
                      <tr key={p.name}>
                        <td className="pos-dash-rank">{i+1}</td>
                        <td>{p.name}</td>
                        <td className="pos-td-right">{p.qty}</td>
                        <td className="pos-td-right pos-hist-total">{fmtCurrency(p.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="pos-dash-card pos-dash-recent-card">
            <div className="pos-dash-card-title">Recent Orders</div>
            {todayOrders.length === 0 ? <div className="pos-dash-empty">No orders today</div> : (
              <div className="pos-dash-recent-list">
                {todayOrders.slice(0, 8).map(o => (
                  <div key={o.id} className="pos-dash-recent-row" onClick={() => setReceiptOrder(o)}>
                    <span className="pos-hist-orderno">{o.orderNo}</span>
                    <span className="pos-dash-recent-cust">{o.customerName}</span>
                    <span className="pos-pay-method-badge">{o.paymentMethod}</span>
                    <span className="pos-hist-total">{fmtCurrency(o.grandTotal)}</span>
                    <span className={`pos-status-badge pos-status-${o.status.toLowerCase()}`}>{o.status}</span>
                    <button className="pos-print-btn" onClick={e => { e.stopPropagation(); setReceiptOrder(o) }}><Printer size={12}/></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ════════ PAYMENT MODAL ═══════════════════════════════════════════ */}

      {/* -------- CONFIG VIEW ---------------------------------------------- */}
      {view === 'config' && (
        <div className="pos-config">

          {/* -- Toolbar -- */}
          <div className="pos-config-toolbar">
            <span className="pos-config-title"><Settings size={14}/> POS Configuration</span>
            <button className="pos-config-save-btn"
              onClick={() => {
                onUpdateConfig({
                  tenantId,
                  upi: { vpa: cfgUpiVpa, name: cfgUpiName, description: cfgUpiDesc },
                  receiptFooter: cfgFooter,
                  allowCashDiscount: cfgAllowDisc,
                  requireCustomer: cfgRequireCust,
                  counters: cfgCounters,
                })
                onSuccess('POS configuration saved.')
              }}
            >
              <Save size={13}/> Save
            </button>
          </div>

          {/* -- Tab bar -- */}
          <div className="cfg-tab-bar">
            <button className={`cfg-tab-btn${cfgTab === 'general'  ? ' active' : ''}`} onClick={() => setCfgTab('general')}>
              <Tag size={14}/> General
            </button>
            <button className={`cfg-tab-btn${cfgTab === 'receipt'  ? ' active' : ''}`} onClick={() => setCfgTab('receipt')}>
              <Receipt size={14}/> Receipt
            </button>
            <button className={`cfg-tab-btn${cfgTab === 'counters' ? ' active' : ''}`} onClick={() => setCfgTab('counters')}>
              <CounterIcon size={14}/> Counters
            </button>
            <button className={`cfg-tab-btn${cfgTab === 'hardware' ? ' active' : ''}`} onClick={() => setCfgTab('hardware')}>
              <Monitor size={14}/> Hardware
            </button>
          </div>

          {/* -- Tab panels -- */}
          <div className="pos-config-body">
            <div className="pos-cfg-cards-row">

              {/* ── GENERAL ── */}
              {cfgTab === 'general' && (<>

                <section className="settings-section">
                  <div className="settings-section-header">
                    <Tag size={15}/><span>Checkout Rules</span>
                  </div>
                  <div className="pos-cfg-field-col">
                    <label className="settings-field">
                      <span>Cash Discount</span>
                      <div className="settings-toggle-row">
                        <input type="checkbox" id="cfg-allow-disc" checked={cfgAllowDisc}
                          onChange={e => setCfgAllowDisc(e.target.checked)}/>
                        <label htmlFor="cfg-allow-disc" className="settings-toggle-label">
                          {cfgAllowDisc ? 'Allowed at checkout' : 'Not allowed'}
                        </label>
                      </div>
                    </label>
                    <label className="settings-field">
                      <span>Customer Selection</span>
                      <div className="settings-toggle-row">
                        <input type="checkbox" id="cfg-req-cust" checked={cfgRequireCust}
                          onChange={e => setCfgRequireCust(e.target.checked)}/>
                        <label htmlFor="cfg-req-cust" className="settings-toggle-label">
                          {cfgRequireCust ? 'Required before billing' : 'Optional'}
                        </label>
                      </div>
                    </label>
                  </div>
                </section>

                <section className="settings-section">
                  <div className="settings-section-header">
                    <Smartphone size={15}/><span>UPI Payment</span>
                  </div>
                  <div className="pos-cfg-field-col">
                    <label className="settings-field">
                      <span>UPI VPA</span>
                      <input type="text" value={cfgUpiVpa}
                        onChange={e => setCfgUpiVpa(e.target.value)}
                        placeholder="merchant@upi"/>
                    </label>
                    <label className="settings-field">
                      <span>Merchant Name</span>
                      <input type="text" value={cfgUpiName}
                        onChange={e => setCfgUpiName(e.target.value)}
                        placeholder="My Store"/>
                    </label>
                    <label className="settings-field">
                      <span>Payment Description</span>
                      <input type="text" value={cfgUpiDesc}
                        onChange={e => setCfgUpiDesc(e.target.value)}
                        placeholder="POS Payment"/>
                    </label>
                    {cfgUpiVpa && (
                      <div className="pos-cfg-qr">
                        <p className="pos-cfg-qr-label">QR Preview</p>
                        <UpiQrCode upiUrl={buildUpiUrl(cfgUpiVpa, cfgUpiName, 0, cfgUpiDesc)}/>
                        <div className="pos-upi-vpa">{cfgUpiVpa}</div>
                      </div>
                    )}
                  </div>
                </section>

              </>)}

              {/* ── RECEIPT ── */}
              {cfgTab === 'receipt' && (

                <section className="settings-section">
                  <div className="settings-section-header">
                    <Receipt size={15}/><span>Receipt Design</span>
                  </div>
                  <div className="pos-cfg-field-col">
                    <label className="settings-field">
                      <span>Footer Text</span>
                      <input type="text" value={cfgFooter}
                        onChange={e => setCfgFooter(e.target.value)}
                        placeholder="Thank you for your purchase!"/>
                    </label>
                    <label className="settings-field">
                      <span>Header / Store Tagline</span>
                      <input type="text" value={cfgHeaderText}
                        onChange={e => setCfgHeaderText(e.target.value)}
                        placeholder="Your trusted local store"/>
                    </label>
                    <label className="settings-field" style={{ maxWidth: '160px' }}>
                      <span>Paper Width</span>
                      <select value={cfgPaperWidth} onChange={e => setCfgPaperWidth(e.target.value as '58mm' | '80mm')}>
                        <option value="58mm">58 mm</option>
                        <option value="80mm">80 mm</option>
                      </select>
                    </label>
                    <label className="settings-field">
                      <span>Header on Receipt</span>
                      <div className="settings-toggle-row">
                        <input type="checkbox" id="cfg-show-hdr" checked={cfgShowHeader}
                          onChange={e => setCfgShowHeader(e.target.checked)}/>
                        <label htmlFor="cfg-show-hdr" className="settings-toggle-label">
                          {cfgShowHeader ? 'Shown' : 'Hidden'}
                        </label>
                      </div>
                    </label>
                    <label className="settings-field">
                      <span>GST on Receipt</span>
                      <div className="settings-toggle-row">
                        <input type="checkbox" id="cfg-show-gst" checked={cfgShowGst}
                          onChange={e => setCfgShowGst(e.target.checked)}/>
                        <label htmlFor="cfg-show-gst" className="settings-toggle-label">
                          {cfgShowGst ? 'Shown' : 'Hidden'}
                        </label>
                      </div>
                    </label>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                    <button className="pos-cfg-preview-btn" onClick={() => setShowReceiptPreview(true)}>
                      <Eye size={11}/> Preview
                    </button>
                    <button className="pos-cfg-preview-btn" onClick={handlePrintTest}>
                      <Printer size={11}/> Print Test
                    </button>
                  </div>
                </section>

              )}

              {/* ── COUNTERS ── */}
              {cfgTab === 'counters' && (

                <section className="settings-section">
                  <div className="settings-section-header">
                    <CounterIcon size={15}/><span>Cash Counters</span>
                  </div>
                  <p className="cfg-panel-desc" style={{ margin: '0 0 0.5rem' }}>
                    Create counters for multiple billing stations (Main Counter, Counter 2…).
                  </p>
                  <div className="pos-cfg-counter-list">
                    {cfgCounters.map((ct, idx) => (
                      <div key={ct.id} className="pos-cfg-counter-row">
                        <span className="pos-cfg-counter-name">
                          {ct.name}
                          {idx === 0 && <span className="pos-cfg-counter-default-badge"> (default)</span>}
                        </span>
                        <button className="pos-cfg-counter-del"
                          disabled={idx === 0}
                          title={idx === 0 ? 'Default counter cannot be deleted' : 'Delete counter'}
                          onClick={() => setCfgCounters(prev => prev.filter(c => c.id !== ct.id))}>
                          <X size={12}/>
                        </button>
                      </div>
                    ))}
                    {cfgCounters.length === 0 && (
                      <div className="pos-cfg-counter-empty">No counters — billing uses default mode.</div>
                    )}
                  </div>
                  <div className="pos-cfg-counter-add-row" style={{ marginTop: '0.75rem' }}>
                    <input className="pos-cfg-counter-input" type="text"
                      placeholder="Counter name, e.g. Main Counter"
                      value={newCounterName} onChange={e => setNewCounterName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && newCounterName.trim()) {
                          setCfgCounters(prev => [...prev, { id: Date.now(), name: newCounterName.trim(), tenantId }])
                          setNewCounterName('')
                        }
                      }}
                    />
                    <button className="pos-cfg-counter-add-btn"
                      disabled={!newCounterName.trim()}
                      onClick={() => {
                        if (!newCounterName.trim()) return
                        setCfgCounters(prev => [...prev, { id: Date.now(), name: newCounterName.trim(), tenantId }])
                        setNewCounterName('')
                      }}>
                      <Plus size={13}/> Add
                    </button>
                  </div>
                </section>

              )}

              {/* ── HARDWARE ── */}
              {cfgTab === 'hardware' && (<>

                <section className="settings-section">
                  <div className="settings-section-header">
                    <Printer size={15}/><span>Receipt Printer</span>
                  </div>
                  <div className="pos-cfg-field-col">
                    <label className="settings-field">
                      <span>Printer Type</span>
                      <select value={cfgPrinterType} onChange={e => setCfgPrinterType(e.target.value as 'browser' | 'thermal' | 'none')}>
                        <option value="browser">Browser Print</option>
                        <option value="thermal">Thermal (ESC/POS)</option>
                        <option value="none">No Printer</option>
                      </select>
                    </label>
                    {cfgPrinterType === 'thermal' ? (
                      <label className="settings-field">
                        <span>Printer IP / Port</span>
                        <input type="text" value={cfgPrinterIp}
                          onChange={e => setCfgPrinterIp(e.target.value)}
                          placeholder="192.168.1.100:9100"/>
                      </label>
                    ) : null}
                    <label className="settings-field">
                      <span>Cash Drawer</span>
                      <div className="settings-toggle-row">
                        <input type="checkbox" id="cfg-cash-drawer" checked={cfgCashDrawer}
                          onChange={e => setCfgCashDrawer(e.target.checked)}/>
                        <label htmlFor="cfg-cash-drawer" className="settings-toggle-label">
                          {cfgCashDrawer ? 'Opens on payment' : 'Disabled'}
                        </label>
                      </div>
                    </label>
                  </div>
                </section>

                <section className="settings-section">
                  <div className="settings-section-header">
                    <Barcode size={15}/><span>Barcode Scanner</span>
                  </div>
                  <div className="pos-cfg-field-col">
                    <label className="settings-field">
                      <span>Scanner Type</span>
                      <select value={cfgScannerType} onChange={e => setCfgScannerType(e.target.value as 'usb' | 'serial' | 'bluetooth' | 'none')}>
                        <option value="usb">USB HID (Keyboard mode)</option>
                        <option value="serial">Serial / RS-232</option>
                        <option value="bluetooth">Bluetooth</option>
                        <option value="none">None</option>
                      </select>
                    </label>
                    {cfgScannerType === 'serial' ? (
                      <label className="settings-field">
                        <span>COM Port</span>
                        <input type="text" value={cfgScannerPort}
                          onChange={e => setCfgScannerPort(e.target.value)}
                          placeholder="COM3 or /dev/ttyUSB0"/>
                      </label>
                    ) : null}
                    <label className="settings-field">
                      <span>Scanner Input</span>
                      <div className="settings-toggle-row">
                        <input type="checkbox" id="cfg-barcode-mode" checked={cfgBarcodeMode}
                          onChange={e => setCfgBarcodeMode(e.target.checked)}/>
                        <label htmlFor="cfg-barcode-mode" className="settings-toggle-label">
                          {cfgBarcodeMode ? 'Enabled on this terminal' : 'Disabled'}
                        </label>
                      </div>
                    </label>
                  </div>
                </section>

              </>)}

            </div>
          </div>
        </div>
      )}

      {/* -------- SESSIONS VIEW -------------------------------------- */}
      {view === 'sessions' && (
        <div className="pos-sessions-page">
          <div className="pos-sessions-toolbar">
            <span className="pos-sessions-title"><IndianRupee size={14}/> Cash Session History</span>
            <div className="pos-history-stats">
              <span className="pos-hist-stat"><b>{cashSessions.filter(s => s.tenantId === tenantId && s.status === 'Open').length}</b> open</span>
              <span className="pos-hist-stat"><b>{cashSessions.filter(s => s.tenantId === tenantId && s.status === 'Closed').length}</b> closed</span>
            </div>
          </div>
          <div className="pos-sessions-body pos-history-table-wrap">
            <table className="pos-history-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Counter</th>
                  <th>Cashier</th>
                  <th>Opened</th>
                  <th>Closed</th>
                  <th className="pos-th-right">Opening Bal.</th>
                  <th className="pos-th-right">Closing Bal.</th>
                  <th className="pos-th-right">Expected</th>
                  <th className="pos-th-right">Difference</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {cashSessions.filter(s => s.tenantId === tenantId).length === 0 && (
                  <tr><td colSpan={10} className="pos-hist-empty">No cash sessions recorded yet.</td></tr>
                )}
                {[...cashSessions].filter(s => s.tenantId === tenantId).reverse().map(s => (
                  <tr key={s.id}>
                    <td><span className={`pos-status-badge pos-status-${s.status.toLowerCase()}`}>{s.status}</span></td>
                    <td>{s.counterName ?? '—'}</td>
                    <td>{s.cashierName}</td>
                    <td>{fmtDate(s.openedAt)}</td>
                    <td>{s.closedAt ? fmtDate(s.closedAt) : '—'}</td>
                    <td className="pos-td-right"><Rs n={s.openingBalance}/></td>
                    <td className="pos-td-right">{s.status === 'Closed' && s.closingBalance !== undefined ? <Rs n={s.closingBalance}/> : '—'}</td>
                    <td className="pos-td-right">{s.status === 'Closed' && s.expectedBalance !== undefined ? <Rs n={s.expectedBalance ?? 0}/> : '—'}</td>
                    <td className={`pos-td-right pos-cfg-diff${(s.difference ?? 0) < 0 ? ' neg' : (s.difference ?? 0) > 0 ? ' pos' : ''}`}>
                      {s.status === 'Closed' && s.difference !== undefined
                        ? <>{(s.difference ?? 0) >= 0 ? '+' : ''}<Rs n={s.difference ?? 0}/></>
                        : '—'}
                    </td>
                    <td className="pos-sessions-notes">{s.notes ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* -------- SPLIT PAYMENT MODAL ---------------------------------- */}
      {payModal && (
        <div className="pos-pay-overlay" onClick={e => e.target === e.currentTarget && setPayModal(false)}>
          <div className="pos-pay-modal">
            <div className="pos-pay-modal-header">
              <h3>Payment</h3>
              <button className="pos-pay-close" onClick={() => setPayModal(false)}><X size={16}/></button>
            </div>
            <div className="pos-pay-amount-display">
              <span className="pos-pay-amount-label">Amount Due</span>
              <span className="pos-pay-amount-value"><Rs n={grandTotal} size={20}/></span>
              {gstEnabled && cartTotals.totalTax > 0 && (
                <div className="pos-pay-gst-breakdown">
                  {gstType === 'cgst_sgst'
                    ? <><span>CGST {fmtCurrency(cartTotals.totalTax / 2)}</span><span className="pos-pay-gst-sep">+</span><span>SGST {fmtCurrency(cartTotals.totalTax / 2)}</span></>
                    : <span>IGST {fmtCurrency(cartTotals.totalTax)}</span>
                  }
                </div>
              )}
            </div>

            {/* Method selector */}
            <div className="pos-pay-methods">
              {PAY_METHODS.map(m => (
                <button key={m.value}
                  className={`pos-pay-method${payMethod === m.value && !splitEnabled ? ' active' : ''}`}
                  onClick={() => { setPayMethod(m.value); setSplitEnabled(false); setSplitAmt('') }}>
                  {m.icon} {m.label}
                </button>
              ))}
              <button
                className={`pos-pay-method split${splitEnabled ? ' active' : ''}`}
                onClick={() => { setSplitEnabled(s => !s); setSplitAmt('') }}>
                <Split size={15}/> Split
              </button>
            </div>

            {/* Cash: tendered + quick amounts */}
            {payMethod === 'Cash' && !splitEnabled && (
              <div className="pos-pay-cash-section">
                <div className="pos-pay-inline-cash-row">
                  <label className="pos-pay-label">Tendered</label>
                  <input ref={tenderedRef} className="pos-pay-tendered"
                    type="number" min={grandTotal} step={0.01}
                    value={amountTendered} onChange={e => setAmountTendered(e.target.value)}
                    placeholder={grandTotal.toFixed(2)}/>
                </div>
                <div className="pos-quick-amounts">
                  {quickAmounts.map(val => (
                    <button key={val}
                      className={`pos-quick-amt-btn${parseFloat(amountTendered) === val ? ' active' : ''}`}
                      onClick={() => setAmountTendered(val.toFixed(2))}>
                      <Rs n={val} size={11}/>
                    </button>
                  ))}
                </div>
                {tenderedNum >= grandTotal && (
                  <div className="pos-change-row">
                    <span>Change</span>
                    <span className="pos-change-value"><Rs n={change} size={14}/></span>
                  </div>
                )}
              </div>
            )}

            {/* UPI: QR code */}
            {payMethod === 'UPI' && !splitEnabled && posConfig.upi.vpa && (
              <div style={{ padding: '0.75rem 1.25rem 0.5rem', textAlign: 'center' }}>
                <UpiQrCode upiUrl={buildUpiUrl(posConfig.upi.vpa, posConfig.upi.name, grandTotal, posConfig.upi.description)}/>
                <div className="pos-upi-vpa">{posConfig.upi.vpa}</div>
                <div className="pos-upi-merchant">{posConfig.upi.name}</div>
              </div>
            )}

            {/* Split: two-leg selector */}
            {splitEnabled && (
              <div className="pos-split-panel">
                <div className="pos-split-row-header">Split between two methods</div>
                <div className="pos-split-ctrl">
                  <div className="pos-split-leg">
                    <select className="pos-split-method-select" value={payMethod}
                      onChange={e => setPayMethod(e.target.value as PosPaymentMethod)}>
                      {PAY_METHODS.map(m => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                    <span className="pos-split-leg-amt"><Rs n={primaryAmtNum} size={11}/></span>
                  </div>
                  <span className="pos-split-plus">+</span>
                  <div className="pos-split-leg">
                    <select className="pos-split-method-select" value={splitMethod}
                      onChange={e => setSplitMethod(e.target.value as PosPaymentMethod)}>
                      {PAY_METHODS.filter(m => m.value !== payMethod).map(m => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                    <input className="pos-split-input" type="number" placeholder="Amount"
                      min={0.01} max={grandTotal - 0.01} step={0.01}
                      value={splitAmt} onChange={e => setSplitAmt(e.target.value)}/>
                  </div>
                </div>
              </div>
            )}

            <button className="pos-pay-confirm-btn" onClick={() => void handleConfirmPayment()}
              disabled={
                charging ||
                (payMethod === 'Cash' && !splitEnabled && amountTendered !== '' && tenderedNum < grandTotal) ||
                (splitEnabled && (splitAmtNum <= 0 || splitAmtNum >= grandTotal))
              }>
              <CheckCircle2 size={16}/> Confirm Payment
            </button>
          </div>
        </div>
      )}

      {showHeldPanel && (
        <div className="pos-pay-overlay" onClick={e => e.target === e.currentTarget && setShowHeldPanel(false)}>
          <div className="pos-held-modal">
            <div className="pos-pay-modal-header">
              <h3>Held Orders ({heldOrders.length})</h3>
              <button className="pos-pay-close" onClick={() => setShowHeldPanel(false)}><X size={16}/></button>
            </div>
            {heldOrders.length === 0 && <p className="pos-held-empty">No held orders.</p>}
            {heldOrders.map((h, idx) => {
              const total = h.items.reduce((s, i) => s + i.total, 0)
              return (
                <div key={idx} className="pos-held-item">
                  <div className="pos-held-item-info">
                    <span className="pos-held-label">{h.label}</span>
                    <span className="pos-held-meta">{h.items.length} item{h.items.length !== 1 ? 's' : ''} · <Rs n={total}/></span>
                  </div>
                  <div className="pos-held-actions">
                    <button className="pos-held-recall-btn" onClick={() => {
                      setCartItems(h.items)
                      setSelectedCustomerId(h.customerId)
                      setOrderNote(h.note)
                      setOrderDiscType(h.orderDiscType)
                      setOrderDiscValue(h.orderDiscValue)
                      setHeldOrders(prev => prev.filter((_, i) => i !== idx))
                      setShowHeldPanel(false)
                      setView('pos')
                    }}>Recall</button>
                    <button className="pos-held-delete-btn" onClick={() => setHeldOrders(prev => prev.filter((_, i) => i !== idx))}>
                      <Trash2 size={13}/>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* -------- OPEN CASH SESSION ----------------------------------------
           Billing needs an open shift: on the Register this form cannot be dismissed
           until the counter and opening balance are filled in. */}
      {openCashVisible && (
        <div className="pos-pay-overlay" onClick={e => { if (!openCashRequired && e.target === e.currentTarget) setShowOpenCash(false) }}>
          <div className="pos-cash-modal pos-open-cash-modal" role="dialog" aria-modal="true" aria-label="Open cash register">
            <div className="pos-pay-modal-header">
              <h3><IndianRupee size={15}/> Open Cash Register</h3>
              {!openCashRequired && <button className="pos-pay-close" onClick={() => setShowOpenCash(false)}><X size={16}/></button>}
            </div>
            <form className="pos-open-cash-body" onSubmit={e => { e.preventDefault(); openShift() }}>
              <div className="pos-open-cash-welcome">
                <ShoppingBag size={28} className="pos-open-cash-icon"/>
                <div className="pos-open-cash-welcome-text">
                  <strong>Welcome, {cashierName}!</strong>
                  <p>Open your shift to start billing — count the cash in the drawer and enter it below.</p>
                </div>
              </div>
              {counters.length > 0 && (
                <div className="pos-open-cash-counter-sel">
                  <label className="pos-cash-label">Counter <span className="pos-req">*</span></label>
                  <div className="pos-counter-chips">
                    {counters.map(ct => (
                      <button type="button" key={ct.id}
                        className={`pos-counter-chip${selectedCounterId === ct.id ? ' active' : ''}`}
                        onClick={() => setSelectedCounterId(ct.id)}>
                        <CounterIcon size={12}/> {ct.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <label className="pos-cash-label" htmlFor="pos-opening-balance">Opening balance (₹) <span className="pos-req">*</span></label>
              <div className="pos-cash-input-wrap">
                <span className="pos-cash-input-prefix">₹</span>
                <input id="pos-opening-balance" className={`pos-cash-input${openingError ? ' invalid' : ''}`} type="number" min={0} step={0.01} inputMode="decimal"
                  placeholder="Cash in the drawer now" value={openingBalance} autoFocus required
                  onChange={e => setOpeningBalance(e.target.value)}/>
              </div>
              {openingError
                ? <div className="pos-open-cash-error">{openingError}</div>
                : <div className="pos-open-cash-hint">Enter 0 if the drawer is empty. Press Enter to open the shift.</div>}
              <button type="submit" className="pos-pay-confirm-btn" style={{ margin: '0.6rem 0 0' }} disabled={!canOpenShift}>
                <IndianRupee size={15}/> Open Shift &amp; Start Billing
              </button>
              {openCashRequired && (
                <div className="pos-open-cash-links">
                  <button type="button" onClick={() => { setShowOpenCash(false); setView('history') }}>View orders</button>
                  <span>·</span>
                  <button type="button" onClick={() => { onModuleChange(workspaceMode ? 'workspace' : 'dashboard') }}>Leave POS</button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* -------- CLOSE CASH SESSION ---------------------------------------- */}
      {showCloseCash && (() => {
        const activeSession = cashSessions.find(s => s.tenantId === tenantId && s.status === 'Open')
        if (!activeSession) return null
        const sessionOrders = orders.filter(o =>
          o.tenantId === tenantId && o.status === 'Paid' &&
          new Date(o.date) >= new Date(activeSession.openedAt)
        )
        const cashSales = sessionOrders.filter(o => o.paymentMethod === 'Cash').reduce((s, o) => s + o.grandTotal, 0)
        const cardSales = sessionOrders.filter(o => o.paymentMethod === 'Card').reduce((s, o) => s + o.grandTotal, 0)
        const upiSales  = sessionOrders.filter(o => o.paymentMethod === 'UPI').reduce((s, o) => s + o.grandTotal, 0)
        const totalSales = sessionOrders.reduce((s, o) => s + o.grandTotal, 0)
        const expected = activeSession.openingBalance + cashSales
        const closing = parseFloat(closingBalance) || 0
        const diff = closing - expected
        return (
          <div className="pos-pay-overlay" onClick={e => e.target === e.currentTarget && setShowCloseCash(false)}>
            <div className="pos-cash-modal pos-cash-modal-close">
              <div className="pos-pay-modal-header">
                <h3><IndianRupee size={15}/> Close Cash Register</h3>
                <button className="pos-pay-close" onClick={() => setShowCloseCash(false)}><X size={16}/></button>
              </div>
              {/* Session summary */}
              <div className="pos-close-cash-summary">
                <div className="pos-close-cash-section-title">Session Summary</div>
                <div className="pos-cash-summary">
                  <div className="pos-cash-row"><span>Opened</span><span>{fmtDate(activeSession.openedAt)}</span></div>
                  {activeSession.counterName && <div className="pos-cash-row"><span>Counter</span><span>{activeSession.counterName}</span></div>}
                  <div className="pos-cash-row"><span>Total Transactions</span><b>{sessionOrders.length}</b></div>
                  <div className="pos-cash-row"><span>Total Sales</span><b>{fmtCurrency(totalSales)}</b></div>
                  <div className="pos-cash-row pos-cash-method-row"><span>Cash Sales</span><span>{fmtCurrency(cashSales)}</span></div>
                  {cardSales > 0 && <div className="pos-cash-row pos-cash-method-row"><span>Card Sales</span><span>{fmtCurrency(cardSales)}</span></div>}
                  {upiSales > 0 && <div className="pos-cash-row pos-cash-method-row"><span>UPI Sales</span><span>{fmtCurrency(upiSales)}</span></div>}
                </div>
                <div className="pos-close-cash-section-title" style={{ marginTop: '0.75rem' }}>Cash Count</div>
                <div className="pos-cash-summary">
                  <div className="pos-cash-row"><span>Opening Balance</span><span>{fmtCurrency(activeSession.openingBalance)}</span></div>
                  <div className="pos-cash-row"><span>Cash Sales</span><span>+ {fmtCurrency(cashSales)}</span></div>
                  <div className="pos-cash-row pos-cash-expected"><span>Expected Closing</span><b>{fmtCurrency(expected)}</b></div>
                </div>
              </div>
              <label className="pos-cash-label">Actual cash counted (₹)</label>
              <input className="pos-cash-input" type="number" min={0} step={0.01}
                placeholder="Enter the actual cash in drawer" value={closingBalance} autoFocus
                onChange={e => setClosingBalance(e.target.value)}/>
              {closingBalance !== '' && (
                <div className={`pos-cash-diff${diff < 0 ? ' neg' : diff > 0 ? ' pos' : ' exact'}`}>
                  <span className="pos-cash-diff-label">Difference</span>
                  <span className="pos-cash-diff-val">{diff > 0 ? '+' : diff < 0 ? '−' : ''}{fmtCurrency(Math.abs(diff))}</span>
                  <span className="pos-cash-diff-status">{diff < 0 ? '▼ Short' : diff > 0 ? '▲ Over' : '✓ Exact'}</span>
                </div>
              )}
              <label className="pos-cash-label" style={{ marginTop: 12 }}>Notes (optional)</label>
              <input className="pos-cash-input" type="text" placeholder="Any discrepancy notes..."
                value={sessionNotes} onChange={e => setSessionNotes(e.target.value)}/>
              <button className="pos-pay-confirm-btn" style={{ margin: '1rem 0 0' }} onClick={() => {
                const updated = cashSessions.map(s =>
                  s.id === activeSession.id
                    ? { ...s, closedAt: new Date().toISOString(), closingBalance: closing, expectedBalance: expected, difference: diff, notes: sessionNotes, status: 'Closed' as const }
                    : s
                )
                onUpdateSessions(updated)
                setClosingBalance('')
                setSessionNotes('')
                setShowCloseCash(false)
                onSuccess('Cash register closed. Difference: ' + (diff >= 0 ? '+' : '') + fmtCurrency(diff))
                if (pendingExit.current) {
                  pendingExit.current = false
                  onModuleChange(workspaceMode ? 'workspace' : 'dashboard')
                }
              }}>
                Close Shift
              </button>
            </div>
          </div>
        )
      })()}

      {/* -------- EXIT WARNING (session still open) -------------------------- */}
      {showExitWarning && (
        <div className="pos-pay-overlay" onClick={() => setShowExitWarning(false)}>
          <div className="pos-cash-modal" style={{ maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div className="pos-pay-modal-header">
              <h3><IndianRupee size={15}/> Cash Session Still Open</h3>
              <button className="pos-pay-close" onClick={() => setShowExitWarning(false)}><X size={16}/></button>
            </div>
            <div style={{ padding: '1rem 1.25rem', fontSize: '0.88rem', color: '#475569', lineHeight: 1.6 }}>
              You have an <strong>open cash session</strong>. Please close the cash register before leaving the POS.
            </div>
            <div style={{ display: 'flex', gap: '0.6rem', padding: '0 1.25rem 1.25rem', justifyContent: 'flex-end' }}>
              <button className="pos-pay-cancel-btn" onClick={() => setShowExitWarning(false)}>Stay in POS</button>
              <button className="pos-pay-cancel-btn" style={{ color: '#dc2626', borderColor: '#fca5a5' }}
                onClick={() => { setShowExitWarning(false); onModuleChange(workspaceMode ? 'workspace' : 'dashboard') }}>
                Exit Anyway
              </button>
              <button className="pos-pay-confirm-btn" style={{ margin: 0 }}
                onClick={() => { setShowExitWarning(false); pendingExit.current = true; setShowCloseCash(true) }}>
                <IndianRupee size={13}/> Close Cash &amp; Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* -------- RECEIPT MODAL -------------------------------------------- */}
      {receiptOrder && (
        <ReceiptModal order={receiptOrder} storeName={brandName} cashierName={cashierName} receiptFooter={posConfig.receiptFooter} onClose={() => setReceiptOrder(null)}/>
      )}

      {/* -------- RECEIPT PREVIEW MODAL ------------------------------------- */}
      {showReceiptPreview && (() => {
        const previewBody = (
          <div className="pos-cfg-preview-body">
            <div className="pos-receipt-preview">
              {cfgShowHeader && <div className="prv-center prv-bold" style={{ fontSize: 13 }}>{brandName}</div>}
              {cfgHeaderText && <div className="prv-center" style={{ fontSize: 11, color: '#666' }}>{cfgHeaderText}</div>}
              <hr className="pos-receipt-divider"/>
              <div className="prv-row" style={{ fontSize: 11 }}><span>Order</span><b>#TEST-001</b></div>
              <div className="prv-row" style={{ fontSize: 11 }}><span>Cashier</span><b>{cashierName}</b></div>
              <div className="prv-row" style={{ fontSize: 11 }}><span>Date</span><span>{new Date().toLocaleDateString()}</span></div>
              <hr className="pos-receipt-divider"/>
              <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse' }}>
                <thead><tr>
                  <th style={{ textAlign: 'left' }}>Item</th>
                  <th style={{ textAlign: 'right' }}>Qty</th>
                  <th style={{ textAlign: 'right' }}>Amt</th>
                </tr></thead>
                <tbody>
                  <tr><td>Sample Product</td><td style={{ textAlign: 'right' }}>2</td><td style={{ textAlign: 'right' }}>₹200.00</td></tr>
                  <tr><td>Another Item</td><td style={{ textAlign: 'right' }}>1</td><td style={{ textAlign: 'right' }}>₹150.00</td></tr>
                </tbody>
              </table>
              <hr className="pos-receipt-divider"/>
              <div className="prv-row prv-bold" style={{ fontSize: 12 }}><span>TOTAL</span><span>₹350.00</span></div>
              <div className="prv-row" style={{ fontSize: 11 }}><span>Cash</span><span>₹350.00</span></div>
              <hr className="pos-receipt-divider"/>
              <div className="pos-receipt-preview-barcode">
                <BarcodeImg value="TEST-001" width={1.2} height={30}/>
              </div>
              <hr className="pos-receipt-divider"/>
              <div className="prv-center" style={{ fontSize: 11, color: '#555' }}>{cfgFooter || 'Thank you for your purchase!'}</div>
            </div>
            <div className="pos-receipt-preview-label">{cfgPaperWidth} — {cfgPrinterType === 'browser' ? 'Browser print' : cfgPrinterType === 'thermal' ? 'Thermal (ESC/POS)' : 'No printer'}</div>
          </div>
        )

        if (receiptPreviewFull) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={() => setShowReceiptPreview(false)}><X size={14}/> Close</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>Receipt Preview</h4>
                <button className="pos-cfg-preview-act-btn accent" onClick={handlePrintTest}><Printer size={11}/> Print Test</button>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setReceiptPreviewFull(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', justifyContent: 'center', paddingTop: '2rem' }}>
                {previewBody}
              </div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay" onClick={() => setShowReceiptPreview(false)}>
            <div className="coa-modal" style={{ width: 'min(360px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 style={{ margin: 0, color: '#fff', fontSize: '0.95rem', fontWeight: 700 }}><Receipt size={14} style={{ verticalAlign: 'middle', marginRight: 6 }}/>Receipt Preview</h4>
                <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title="Print Test" onClick={handlePrintTest}><Printer size={13}/></button>
                  <button className="coa-modal-close" title="Full Page" onClick={() => setReceiptPreviewFull(true)}><Maximize2 size={13}/></button>
                  <button className="coa-modal-close" onClick={() => setShowReceiptPreview(false)}><X size={15}/></button>
                </div>
              </div>
              <div className="coa-modal-body" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', background: '#f8fafc', gap: '0.5rem' }}>
                {previewBody}
              </div>
            </div>
          </div>
        )
      })()}

      {/* -------- COUNTER SELECT MODAL ------------------------------------- */}
      {showCounterSelect && (
        <div className="pos-pay-overlay" onClick={e => e.target === e.currentTarget && setShowCounterSelect(false)}>
          <div className="pos-cash-modal">
            <div className="pos-pay-modal-header">
              <h3><CounterIcon size={15}/> Select Counter</h3>
              <button className="pos-pay-close" onClick={() => setShowCounterSelect(false)}><X size={16}/></button>
            </div>
            <div className="pos-counter-select-body">
              <p className="pos-counter-select-hint">Choose your billing counter for this session:</p>
              <div className="pos-counter-select-grid">
                {counters.map(ct => (
                  <button key={ct.id}
                    className={`pos-counter-select-card${selectedCounterId === ct.id ? ' active' : ''}`}
                    onClick={() => {
                      setSelectedCounterId(ct.id)
                      setShowCounterSelect(false)
                      if (!hasActiveSession) setShowOpenCash(true)
                    }}>
                    <CounterIcon size={24}/>
                    <span>{ct.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* -------- SHORTCUTS VIEW -------------------------------------------- */}
      {view === 'shortcuts' && (
        <div className="pos-shortcuts-page">
          <div className="pos-shortcuts-header">
            <Keyboard size={14}/> Keyboard Shortcuts
          </div>
          <div className="pos-shortcuts-grid pos-history-table-wrap">
            <div className="pos-shortcuts-section">
              <div className="pos-shortcuts-section-title">Register</div>
              <table className="pos-shortcuts-table">
                <tbody>
                  <tr><td><kbd>F2</kbd></td><td>Focus search / barcode input</td></tr>
                  <tr><td><kbd>Enter</kbd></td><td>Quick-add product by exact barcode</td></tr>
                  <tr><td><kbd>F3</kbd></td><td>Open customer search</td></tr>
                  <tr><td><kbd>F4</kbd></td><td>Hold current order</td></tr>
                  <tr><td><kbd>F5</kbd></td><td>Clear cart</td></tr>
                  <tr><td><kbd>F8</kbd></td><td>Charge / open payment</td></tr>
                </tbody>
              </table>
            </div>
            <div className="pos-shortcuts-section">
              <div className="pos-shortcuts-section-title">Navigation</div>
              <table className="pos-shortcuts-table">
                <tbody>
                  <tr><td><kbd>F9</kbd></td><td>Toggle Register / Orders history</td></tr>
                  <tr><td><kbd>F11</kbd></td><td>Toggle full screen</td></tr>
                  <tr><td><kbd>Esc</kbd></td><td>Close modal / receipt</td></tr>
                </tbody>
              </table>
            </div>
            <div className="pos-shortcuts-section">
              <div className="pos-shortcuts-section-title">Payment Modal</div>
              <table className="pos-shortcuts-table">
                <tbody>
                  <tr><td><kbd>Esc</kbd></td><td>Cancel / close payment</td></tr>
                  <tr><td><kbd>Enter</kbd></td><td>Confirm payment (when valid)</td></tr>
                </tbody>
              </table>
            </div>
            <div className="pos-shortcuts-section">
              <div className="pos-shortcuts-section-title">Tips</div>
              <table className="pos-shortcuts-table">
                <tbody>
                  <tr><td><kbd>Barcode scan</kbd></td><td>USB scanner auto-types into search; Enter to add</td></tr>
                  <tr><td><kbd>Tab</kbd></td><td>Navigate between fields in payment modal</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* -------- QUICK-ADD CUSTOMER MODAL --------------------------------- */}
      {showAddCust && (
        <div className="pos-modal-overlay" onClick={() => setShowAddCust(false)}>
          <div className="pos-addcust-modal" onClick={e => e.stopPropagation()}>
            <div className="pos-addcust-header">
              <span className="pos-addcust-title"><User size={14}/> New Customer</span>
              <button className="pos-modal-close" onClick={() => setShowAddCust(false)}><X size={15}/></button>
            </div>
            <div className="pos-addcust-body">
              <label className="pos-addcust-label">Name <span className="pos-addcust-req">*</span></label>
              <input className="pos-addcust-input" type="text" placeholder="Customer name"
                value={newCustName} onChange={e => setNewCustName(e.target.value)}
                autoFocus maxLength={80}/>
              <label className="pos-addcust-label">Phone <span className="pos-addcust-req">*</span></label>
              <input className="pos-addcust-input" type="tel" placeholder="Phone number"
                value={newCustPhone} onChange={e => setNewCustPhone(e.target.value)} maxLength={20}/>
              <label className="pos-addcust-label">Email</label>
              <input className="pos-addcust-input" type="email" placeholder="Email (optional)"
                value={newCustEmail} onChange={e => setNewCustEmail(e.target.value)} maxLength={80}/>
            </div>
            <div className="pos-addcust-footer">
              <button className="pos-addcust-cancel" onClick={() => setShowAddCust(false)}>Cancel</button>
              <button className="pos-addcust-confirm"
                disabled={!newCustName.trim() || !newCustPhone.trim()}
                onClick={() => {
                  const nc: Customer = {
                    id: Date.now(),
                    tenantId,
                    code: `CUST-${Date.now()}`,
                    name: newCustName.trim(),
                    group: 'Retail',
                    contact: newCustName.trim(),
                    email: newCustEmail.trim(),
                    phone: newCustPhone.trim(),
                    address: '',
                    gstNo: '',
                    creditLimit: 0,
                    paymentTerms: 'Immediate',
                    status: 'Active',
                  }
                  onAddCustomer(nc)
                  setSelectedCustomerId(nc.id)
                  setShowAddCust(false)
                  onSuccess(`Customer "${nc.name}" added`)
                }}>
                <Plus size={13}/> Add Customer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
