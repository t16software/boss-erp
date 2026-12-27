import { Fragment, useState, useMemo, useRef, useEffect, useCallback } from 'react'
import {
  Search, X, Plus, Minus, Trash2, CreditCard, Banknote, Smartphone,
  User, Clock, CheckCircle2, Receipt, ShoppingBag, Tag, Printer,
  BarChart2, Percent, FileText, Barcode,
  Settings, Split, IndianRupee, LayoutDashboard,
  Maximize2, Minimize2, Monitor, Keyboard, Monitor as CounterIcon, Sun, Moon, AlertTriangle, LogOut, ChevronRight, ChevronLeft,
} from 'lucide-react'
import { useShell } from '../../contexts/ShellContext'
import type { Product, ProductCategory, Customer, PosOrder, PosCartItem, PosPaymentMethod, PosConfig, PosCashSession, PosSettings } from '../../types'
import { localToday } from '../../services/dates'
import PosDashboard from './PosDashboard'
import PosConfigPanel from './PosConfigPanel'
import './posDark.css'
import { fmtDate, fmtCurrency, buildUpiUrl, UpiQrCode, ReceiptPaper, printReceipt, playBeep, posAmount, blockSignKeys, clampPos, POS_MAX, paymentsOf, paymentParts } from './posShared'
import { posSettingsOf, loadPosDevice, loadPosTheme, savePosTheme } from '../../services/posSettings'
import { usePageAccess } from '../../services/rolePermissions'

/** Local calendar day of an order (dates are stored as UTC timestamps) */
const localDay = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10)
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
import { api } from '../../services/api'
import { useDiscountPolicy, capDiscount } from '../../services/discountPolicy'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone } from '../shared/fieldErrors'
import PhoneInput from '../shared/PhoneInput'
import BranchTag, { branchOf } from '../shared/BranchTag'
import { wholeRupeePricesOn } from '../../services/numberInputs'
import { RecordInternalNotes } from '../shared/InternalNotes'
import { useQuickProduct } from '../shared/QuickProduct'
import { announceCustomer } from '../../services/customerQuickAdd'
import { logActivity, buildSummary } from '../../services/activity-log'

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

/** A fresh checkout reference for a cart (32 letters / digits) */
function newCartRef(): string {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, '')
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('')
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

function Rs({ n }: { n: number; size?: number }) {
  return <span className="pos-amt">{fmtCurrency(n)}</span>
}
// ── Receipt Modal ─────────────────────────────────────────────────────────────
function ReceiptModal({ order, storeName, cashierName, receiptFooter, settings, autoPrint, onClose }: {
  order: PosOrder; storeName: string; cashierName: string; receiptFooter: string
  settings: PosSettings; autoPrint: boolean; onClose: () => void
}) {
  const handlePrint = () => printReceipt(document.getElementById('pos-receipt-printable'), `Receipt ${order.orderNo}`, settings.paperWidth)
  // POS → Config → Receipt → Print automatically: once, when the bill's receipt opens
  const printed = useRef(false)
  useEffect(() => {
    if (!autoPrint || printed.current) return
    printed.current = true
    printReceipt(document.getElementById('pos-receipt-printable'), `Receipt ${order.orderNo}`, settings.paperWidth)
  }, [autoPrint, order.orderNo, settings.paperWidth])
  return (
    <div className="pos-receipt-overlay">
      <div className="pos-receipt-modal">
        <div className="pos-receipt-modal-header">
          <h3>Receipt</h3>
          <div style={{ display:'flex', gap:'0.5rem' }}>
            <button className="pos-receipt-print-btn" onClick={handlePrint}><Printer size={14}/> Print</button>
            <button className="pos-pay-close" onClick={onClose}><X size={16}/></button>
          </div>
        </div>
        <ReceiptPaper id="pos-receipt-printable" order={order} storeName={storeName} cashierName={cashierName} footer={receiptFooter} settings={settings}/>
        <button className="pos-pay-confirm-btn" onClick={onClose} style={{ margin:'0.75rem 1rem 1rem' }}>Done</button>
      </div>
    </div>
  )
}

/** Goods with no stock (services never run out) */
const isOutOfStock = (p: Product) => p.type !== 'Service' && p.stockQty <= 0
/** This device's choice of hiding out-of-stock items on the register */
const HIDE_OOS_KEY = 'boss.pos.hideOos'

export default function POSPage({
  products, categories, customers, orders,
  canWrite, tenantId, cashierId, cashierName,
  posConfig, onUpdateConfig, cashSessions, onUpdateSessions,
  initialView = 'register',
  onError, onSuccess, onCheckout, onVoid,
  gstEnabled = false, defaultGstType = 'cgst_sgst', gstin,
}: Props) {
  const { onModuleChange, workspaceMode, brandName, activeUser } = useShell()
  const canPage = usePageAccess()
  // POS → Config: store-wide settings, this device's printer, and the cashier's own light / dark choice
  const settings = useMemo(() => posSettingsOf(posConfig), [posConfig])
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadPosTheme(cashierId, posSettingsOf(posConfig).defaultTheme))
  const toggleTheme = () => setTheme(t => { const next = t === 'dark' ? 'light' : 'dark'; savePosTheme(cashierId, next); return next })
  const payMethods = useMemo(() => PAY_METHODS.filter(m => settings.paymentMethods.includes(m.value)), [settings.paymentMethods])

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
  // Phones: the register shows one panel at a time — the products, or the order (CSS decides when)
  const [mobilePane, setMobilePane] = useState<'products' | 'order'>('products')
  // Sidebar "Open Register" / "POS Config" switch the view while the page stays open (same tab)
  const [lastInitial, setLastInitial] = useState(initialView)
  if (lastInitial !== initialView) { setLastInitial(initialView); setView(initialView === 'config' ? 'config' : 'pos') }
  const [histSearch,       setHistSearch]       = useState('')
  const [histStatusFilter, setHistStatusFilter] = useState<'all' | 'Paid' | 'Void'>('all')
  const [histPeriod,       setHistPeriod]       = useState<'all' | 'today' | 'week' | 'month'>('all')
  // Orders: rows opened to show their items (click a row or its arrow)
  const [histOpen,         setHistOpen]         = useState<Set<number>>(new Set())
  const toggleHist = (id: number) => setHistOpen(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })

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
  const [addingCust, setAddingCust] = useState(false)
  const [orderNote,          setOrderNote]          = useState('')
  const [showNoteInput,      setShowNoteInput]      = useState(false)
  const [orderDiscType,      setOrderDiscType]      = useState<'pct' | 'fixed'>('fixed')   // ₹ off the bill by default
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
  const payFe = useFieldErrors({ amountTendered, splitAmt })
  /**
   * One reference per cart, sent with the sale: if the reply to a charge is lost and the cashier charges
   * again, the server returns the sale already booked instead of billing twice. A changed cart is a new sale.
   */
  const [cartRef, setCartRef] = useState(newCartRef)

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
  const custFe = useFieldErrors({ newCustName, newCustPhone, newCustEmail })

  // Business Control → Discounts decides whether the POS gives discounts, and how much
  const discPolicy = useDiscountPolicy()
  // This device's printer (POS → Config → This device) — read again after the config page
  const device = useMemo(() => { void view; return loadPosDevice() }, [view])
  const [closeNoteErr, setCloseNoteErr] = useState('')


  // -- Auto open-cash: when entering register view, require active session -----
  // This register's shift: the cashier's own, else the one open on the chosen counter (the server books the
  // bill to it) — but only once this cashier chose to bill on it: another cashier's drawer is never taken
  // over without asking (e.g. the next person signing in on the same till)
  const ownShift = cashSessions.find(s => s.tenantId === tenantId && s.status === 'Open' && s.cashierId === cashierId)
  const counterShift = ownShift ? undefined
    : cashSessions.find(s => s.tenantId === tenantId && s.status === 'Open' && selectedCounterId !== null && s.counterId === selectedCounterId)
  const [joinedShiftId, setJoinedShiftId] = useState<number | null>(null)
  const myShift = ownShift ?? (counterShift && counterShift.id === joinedShiftId ? counterShift : undefined)
  /** Someone else's shift is open on the chosen counter and this cashier hasn't chosen to bill on it */
  const othersShift = !myShift && counterShift ? counterShift : undefined
  const hasActiveSession = !!myShift
  /** Bills of a shift: by the shift they were booked to (older bills: the cashier's since it opened) */
  const shiftBills = (shift: PosCashSession) => orders.filter(o => o.tenantId === tenantId && o.status === 'Paid' &&
    (o.sessionId != null ? o.sessionId === shift.id : o.cashierId === shift.cashierId && new Date(o.date) >= new Date(shift.openedAt)))
  // On the Register, billing is blocked until a shift is open — the open-cash form cannot be dismissed
  const openCashRequired = view === 'pos' && !hasActiveSession
  const openCashVisible = !hasActiveSession && (showOpenCash || (openCashRequired && !showCounterSelect))
  const openingError = openingBalance.trim() !== '' && (Number.isNaN(Number(openingBalance)) || Number(openingBalance) < 0)
    ? 'Opening balance cannot be negative.' : ''
  const shiftFe = useFieldErrors({ openingBalance, selectedCounterId })
  function openShift() {
    if (othersShift) return   // the counter is in use — the cashier chooses above
    if (!shiftFe.validate({
      selectedCounterId: counters.length > 0 && selectedCounterId === null && 'Choose your counter.',
      openingBalance:    openingBalance.trim() === '' ? 'Enter the cash in the drawer (0 if empty).' : openingError,
    })) return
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

  // "Hide out of stock" on the register: starts from POS → Config, the cashier can switch it here
  // (remembered on this device)
  const [hideOos, setHideOosState] = useState<boolean>(() => {
    try { const v = localStorage.getItem(HIDE_OOS_KEY); if (v === '1' || v === '0') return v === '1' } catch { /* private mode */ }
    return settings.hideOutOfStock
  })
  const setHideOos = (v: boolean) => { setHideOosState(v); try { localStorage.setItem(HIDE_OOS_KEY, v ? '1' : '0') } catch { /* private mode */ } }
  const outOfStock = useMemo(() => tenantProducts.filter(isOutOfStock).length, [tenantProducts])

  const { filteredProducts, hiddenMatches } = useMemo(() => {
    // Code, name and description; every word typed must appear (in any order), e.g. "tyre 155"
    const words = searchQ.toLowerCase().split(/\s+/).filter(Boolean)
    const matching = tenantProducts.filter(p => {
      const text     = `${p.code} ${p.name} ${p.description ?? ''}`.toLowerCase()
      const matchQ   = words.every(w => text.includes(w))
      const matchCat = activeCat === null || p.categoryId === activeCat
      return matchQ && matchCat
    })
    const shown = hideOos ? matching.filter(p => !isOutOfStock(p)) : matching
    // how many the search / category found that are left out only for being out of stock
    return { filteredProducts: shown, hiddenMatches: matching.length - shown.length }
  }, [tenantProducts, searchQ, activeCat, hideOos])

  // ── totals ────────────────────────────────────────────────────────────────
  const cartTotals   = useMemo(() => calcTotals(cartItems), [cartItems])
  const orderDiscAmt = useMemo(() => {
    if (!orderDiscValue) return 0
    const v = Number(orderDiscValue)
    // Never more than the bill discount Business Control allows
    const maxAmt = cartTotals.grandTotal * discPolicy.posMaxBillPct / 100
    return orderDiscType === 'pct'
      ? cartTotals.grandTotal * Math.min(v, discPolicy.posMaxBillPct) / 100
      : Math.min(v, maxAmt)
  }, [cartTotals.grandTotal, orderDiscType, orderDiscValue, discPolicy.posMaxBillPct])
  const grandTotal    = Math.max(0, cartTotals.grandTotal - orderDiscAmt)

  const tenderedNum   = parseFloat(amountTendered) || 0
  const splitAmtNum   = parseFloat(splitAmt) || 0
  const primaryAmtNum = splitEnabled ? Math.max(0, grandTotal - splitAmtNum) : grandTotal
  const change        = payMethod === 'Cash' && !splitEnabled ? Math.max(0, tenderedNum - grandTotal) : 0

  // smart quick-tender amounts
  const quickAmounts = useMemo(() => {
    const base = grandTotal
    // POS → Config → Quick cash: the store's note amounts, else round-ups of the bill
    if (settings.quickCashNotes.length) return [base, ...settings.quickCashNotes.filter(n => n > base)].slice(0, 5)
    const candidates = [base, Math.ceil(base/10)*10, Math.ceil(base/50)*50, Math.ceil(base/100)*100, Math.ceil(base/500)*500]
    return [...new Set(candidates)].filter(v => v >= base).slice(0, 5)
  }, [grandTotal, settings.quickCashNotes])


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
        if (showExitWarning) { setShowExitWarning(false); return }
      }
      if (e.key === 'F8' && !payModal && !receiptOrder && view === 'pos') {
        e.preventDefault()
        if (cartItems.length > 0 && canWrite && !(posConfig.requireCustomer && !selectedCustomerId) && hasActiveSession) {
          openPayModal()
        }
      }
      if (e.key === 'F3' && !inInput && view === 'pos') { e.preventDefault(); setCustDropOpen(true) }
      if (e.key === 'F4' && !inInput && view === 'pos') { e.preventDefault(); if (cartItems.length > 0 && settings.allowHold) holdOrder() }
      if (e.key === 'F5' && !inInput && view === 'pos') { e.preventDefault(); if (cartItems.length > 0) clearCart() }
      if (e.key === 'F9' && !inInput) { e.preventDefault(); setView(v => v === 'pos' ? 'history' : 'pos') }
      if (e.key === 'F11') { e.preventDefault(); togglePosFullscreen() }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })

  // ── cart mutations ────────────────────────────────────────────────────────
  // "+ Add product" from the search: once App has the new product, it goes into the cart
  const quickProduct = useQuickProduct(tenantId, 'POS')
  const pendingAdd = useRef<number | null>(null)
  const addToCart = (p: Product) => {
    if (!canWrite) return
    if (settings.beepOnAdd) playBeep()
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
  useEffect(() => {
    const id = pendingAdd.current
    const p = id ? products.find(x => x.id === id) : undefined
    if (p) { pendingAdd.current = null; setSearchQ(''); addToCart(p) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products])

  // barcode / quick-add: Enter on search adds exact code match or single result
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    const exact = tenantProducts.find(p => p.code.toLowerCase() === searchQ.trim().toLowerCase())
    if (exact) { addToCart(exact); setSearchQ(''); onSuccess(`Added: ${exact.name}`); return }
    if (filteredProducts.length === 1) { addToCart(filteredProducts[0]); setSearchQ('') }
  }

  const setQty = (productId: number, qty: number) => {
    if (qty < 1) { removeItem(productId); return }
    const q = Math.min(qty, Math.floor(POS_MAX))   // 8 digits at most
    setCartItems(prev => prev.map(i => i.productId === productId ? recalcItem({ ...i, qty: q }) : i))
  }

  const setDiscount = (productId: number, pct: number) => {
    const v = capDiscount(pct, discPolicy.posMaxLinePct)
    setCartItems(prev => prev.map(i => i.productId === productId ? recalcItem({ ...i, discountPct: v }) : i))
  }

  // The cashier may change a line's price — up, never below the price list (the server checks too)
  const [priceDraft, setPriceDraft] = useState<Record<number, string>>({})
  const listPrice = (productId: number) => tenantProducts.find(x => x.id === productId)?.sellingPrice ?? 0
  const commitPrice = (productId: number) => {
    const raw = priceDraft[productId]
    if (raw === undefined) return
    setPriceDraft(d => { const n = { ...d }; delete n[productId]; return n })
    const min = listPrice(productId)
    const v = wholeRupeePricesOn() ? Math.round(Number(raw) || 0) : Math.round((Number(raw) || 0) * 100) / 100
    if (v < min) { onError(`The price can't go below ₹${min.toFixed(2)} — use a discount to sell for less.`); return }
    setCartItems(prev => prev.map(i => i.productId === productId ? recalcItem({ ...i, unitPrice: v }) : i))
  }

  const removeItem = (productId: number) => setCartItems(prev => prev.filter(i => i.productId !== productId))
  useEffect(() => { setCartRef(newCartRef()) }, [cartItems, selectedCustomerId, orderDiscType, orderDiscValue])

  // Prices and GST rates follow the product list: a price changed since the item went in the cart
  // (the server refuses the old one) is updated here, so charging again uses the current price
  useEffect(() => {
    setCartItems(prev => {
      let changed = false
      const next = prev.map(i => {
        const p = tenantProducts.find(x => x.id === i.productId)
        if (!p) return i
        // Price changes switched off (POS → Config): back to the price list
        const price = settings.allowPriceEdit ? Math.max(i.unitPrice, p.sellingPrice) : p.sellingPrice
        if (i.unitPrice === price && p.taxPct === i.taxPct) return i
        changed = true
        return recalcItem({ ...i, unitPrice: price, taxPct: p.taxPct })
      })
      return changed ? next : prev
    })
  }, [tenantProducts, settings.allowPriceEdit])

  const clearCart = () => {
    setMobilePane('products')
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
    setPayMethod(settings.defaultPaymentMethod)
    setSplitMethod(payMethods.find(m => m.value !== settings.defaultPaymentMethod)?.value ?? settings.defaultPaymentMethod)
    setSplitEnabled(false)
    setSplitAmt('')
    setAmountTendered(String(grandTotal))
    payFe.reset()
    setPayModal(true)
  }, [grandTotal, settings.defaultPaymentMethod, payMethods])

  const handleConfirmPayment = async () => {
    if (!canWrite || cartItems.length === 0 || charging) return
    if (!payFe.validate({
      amountTendered: payMethod === 'Cash' && !splitEnabled && tenderedNum < grandTotal && 'Amount tendered is less than the total.',
      splitAmt:       splitEnabled && (splitAmtNum <= 0 ? 'Enter a valid split amount.' : splitAmtNum >= grandTotal && 'Split amount must be less than the total.'),
    })) return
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
      clientRef: cartRef, counterId: myShift?.counterId ?? selectedCounterId ?? undefined,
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
      const msg = err instanceof Error ? err.message : String(err)
      // No reply (connection dropped): the sale may have been booked — charging again is safe, it won't bill twice
      onError(/fetch|network|load failed/i.test(msg)
        ? 'No reply from the server — the connection may have dropped. Press Charge again: if the sale went through, it will not be billed twice.'
        : `Sale not saved: ${msg}`)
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
  // Today / this week (from Monday) / this month, by the bill's local day
  const periodOrders = useMemo(() => {
    if (histPeriod === 'all') return tenantOrders
    const t = localToday()
    const d = new Date(`${t}T00:00:00`)
    const from = histPeriod === 'today' ? t
      : histPeriod === 'week' ? localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).toISOString())
      : `${t.slice(0, 7)}-01`
    return tenantOrders.filter(o => { const day = localDay(o.date); return day >= from && day <= t })
  }, [tenantOrders, histPeriod])
  const filteredHistory = useMemo(() => {
    const q = histSearch.toLowerCase()
    return periodOrders.filter(o => {
      const matchQ = !q || o.orderNo.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) || o.paymentMethod.toLowerCase().includes(q)
      const matchS = histStatusFilter === 'all' || o.status === histStatusFilter
      return matchQ && matchS
    })
  }, [periodOrders, histSearch, histStatusFilter])

  const todayStr       = localToday()
  const todayOrders    = useMemo(() => tenantOrders.filter(o => o.status === 'Paid' && localDay(o.date) === todayStr), [tenantOrders, todayStr])
  const todaySales     = todayOrders.reduce((s, o) => s + o.grandTotal, 0)


  return (
    <div className={`pos-shell${theme === 'dark' ? ' pos-dark' : ''}`} data-pos-theme={theme}>
      {quickProduct.dialog}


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
          <span className="pos-brand-tile" aria-hidden><ShoppingBag size={18}/></span>
          <span className="pos-topbar-id">
            <span className="pos-topbar-title">{brandName}</span>
            {/* Phones: shift status, cashier and counter in one line under the name */}
            <span className="pos-m-sub">
              <i className={`pos-m-dot${hasActiveSession ? ' on' : ''}`} aria-hidden/>
              <span>{hasActiveSession ? 'Shift open' : 'No shift'} · {cashierName}{selectedCounter ? ` · ${selectedCounter.name}` : ''}</span>
            </span>
          </span>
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
              <button key={v} className={`pos-nav-btn pos-nav-btn--${v}${view === v ? ' active' : ''}`} onClick={() => setView(v)} title={label}
                aria-current={view === v ? 'page' : undefined}>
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
              if (myShift) setShowCloseCash(true); else setShowOpenCash(true)
            }}
          >
            <IndianRupee size={13}/>
            <span className="pos-cash-label">{hasActiveSession ? 'Close Cash' : 'Open Cash'}</span>
            <span className="pos-cash-short" aria-hidden>{hasActiveSession ? 'Close' : 'Open'}</span>
          </button>
          <button type="button" className="pos-theme-btn" onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
            {theme === 'dark' ? <Sun size={15}/> : <Moon size={15}/>}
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
        <div className={`pos-body pos-pane--${mobilePane}`}>

          {/* Left: catalogue */}
          <div className="pos-left">
            <div className="pos-search-row">
              <div className="pos-search-wrap">
                <Barcode size={14} className="pos-search-icon"/>
                <input maxLength={100}
                  ref={searchRef}
                  className="pos-search-input"
                  placeholder="Search code, name, description or scan — Enter to quick-add (F2)"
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
              <button type="button" role="switch" aria-checked={hideOos} className={`pos-oos-toggle${hideOos ? ' on' : ''}`}
                onClick={() => setHideOos(!hideOos)} title={hideOos ? 'Out-of-stock items are hidden — click to show them' : 'Hide items with no stock'}>
                <span className="pos-oos-switch" aria-hidden><span/></span>
                Hide out of stock{outOfStock > 0 && <em>{outOfStock}</em>}
              </button>
            </div>
            <div className={`pos-product-grid pos-grid--${settings.gridDensity} pos-m-${settings.mobileProductView === 'grid' ? 'grid' : 'list'}`}>
              {filteredProducts.length === 0 && (
                <div className="pos-empty-products">
                  {hiddenMatches > 0
                    ? <>{hiddenMatches} matching item{hiddenMatches === 1 ? ' is' : 's are'} out of stock and hidden. <button type="button" className="pos-oos-show" onClick={() => setHideOos(false)}>Show them</button></>
                    : <>No products found{quickProduct.onCreate && searchQ.trim().length >= 2 && (
                        <> — <button type="button" className="pos-oos-show" onClick={() => void quickProduct.onCreate?.(searchQ.trim())?.then(id => {
                          if (!id) return
                          // The new product reaches the register's list through App; add it once it is there
                          pendingAdd.current = id
                        })}>Add product “{searchQ.trim()}”</button></>
                      )}</>}
                </div>
              )}
              {filteredProducts.map(p => {
                const cat     = tenantCategories.find(c => c.id === p.categoryId)
                const inCart  = cartItems.find(i => i.productId === p.id)
                const noStock = p.type !== 'Service' && p.stockQty <= 0
                const isService = p.type === 'Service'
                const low = !noStock && !isService && p.stockQty <= p.reorderLevel
                const initials = p.name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?'
                return (
                  <button key={p.id}
                    className={`pos-product-card${noStock ? ' out-of-stock' : ''}${inCart ? ' in-cart' : ''}`}
                    style={{ '--cat': cat?.color ?? 'var(--bp)' } as React.CSSProperties}
                    onClick={() => !noStock && addToCart(p)} disabled={noStock || !canWrite}
                    title={noStock ? `${p.name} — out of stock` : `Add ${p.name}`}
                    aria-label={`${p.name}, ${fmtCurrency(p.sellingPrice)}${inCart ? `, ${inCart.qty} in cart` : ''}${noStock ? ', out of stock' : ''}`}
                  >
                    <div className="pos-pc-head">
                      <span className="pos-pc-avatar" aria-hidden>{initials}</span>
                      <span className="pos-pc-cat">{cat?.name ?? (isService ? 'Service' : 'Product')}</span>
                      {inCart && <span className="pos-pc-qty" aria-hidden>×{inCart.qty}</span>}
                    </div>
                    <div className="pos-pc-name">{p.name}</div>
                    {settings.showProductCode && <div className="pos-pc-code">{p.code}{p.unit ? ` · ${p.unit}` : ''}</div>}
                    <div className="pos-pc-foot">
                      <span className="pos-pc-price"><Rs n={p.sellingPrice}/></span>
                      {(settings.showStock || noStock) && (
                        <span className={`pos-pc-stock${noStock ? ' zero' : low ? ' low' : isService ? ' service' : ''}`}>
                          {noStock ? 'Out of stock' : isService ? 'Service' : low ? `Low · ${p.stockQty}` : `${p.stockQty} in stock`}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>

            {/* Phones: the order as a bar at the bottom — tap to open it */}
            <button type="button" className={`pos-m-orderbar${cartItems.length ? '' : ' is-empty'}`} onClick={() => setMobilePane('order')}>
              <span className="pos-m-orderbar-icon"><ShoppingBag size={18}/>{cartItems.length > 0 && <i>{cartItems.reduce((n, i) => n + i.qty, 0)}</i>}</span>
              <span className="pos-m-orderbar-text">
                <small>{cartItems.length ? `${cartItems.length} item${cartItems.length === 1 ? '' : 's'}` : 'No items yet'}</small>
                <b><Rs n={grandTotal}/></b>
              </span>
              <span className="pos-m-orderbar-go">View order <ChevronRight size={16}/></span>
            </button>
          </div>

          {/* Right: order panel */}
          <div className="pos-right">
            <div className="pos-order-header">
              <button type="button" className="pos-m-back" onClick={() => setMobilePane('products')} aria-label="Back to products">
                <ChevronLeft size={18}/>
              </button>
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
                <input maxLength={100}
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
              <button className="pos-add-cust-btn" title="Add new customer" onClick={() => { setNewCustName(''); setNewCustPhone(''); setNewCustEmail(''); custFe.reset(); setShowAddCust(true) }}>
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
                  <thead><tr><th>Product</th><th>Qty</th>{discPolicy.posEnabled && <th title={`Up to ${discPolicy.posMaxLinePct}%`}>Disc%</th>}<th className="pos-th-right">Total</th><th></th></tr></thead>
                  <tbody>
                    {cartItems.map(item => (
                      <tr key={item.productId}>
                        <td className="pos-c-name">
                          <div className="pos-cart-item-name">{item.productName}</div>
                          <div className="pos-cart-item-sub">
                            {canWrite && settings.allowPriceEdit ? (
                              <span className="pos-price-edit" title={`Change the price — not below ₹${listPrice(item.productId).toFixed(2)}`}>
                                ₹<input className="pos-price-input" inputMode="decimal" aria-label={`Price of ${item.productName}`}
                                  value={priceDraft[item.productId] ?? String(item.unitPrice)}
                                  onChange={e => setPriceDraft(d => ({ ...d, [item.productId]: posAmount(e.target.value) }))}
                                  onBlur={() => commitPrice(item.productId)}
                                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur() } if (e.key === 'Escape') { setPriceDraft(d => { const n = { ...d }; delete n[item.productId]; return n }); (e.target as HTMLInputElement).blur() } }}/>
                              </span>
                            ) : <Rs n={item.unitPrice} size={11}/>} &times; {item.qty} {item.unit}
                            {item.unitPrice > listPrice(item.productId) + 0.005 && <span className="pos-cart-tax-badge pos-price-up" title={`Price list ₹${listPrice(item.productId).toFixed(2)}`}>price raised</span>}
                            {item.taxPct > 0 && <span className="pos-cart-tax-badge">+{item.taxPct}% tax</span>}
                          </div>
                        </td>
                        <td className="pos-c-qty">
                          <div className="pos-qty-ctrl">
                            <button onClick={() => setQty(item.productId, item.qty - 1)}><Minus size={11}/></button>
                            <span>{item.qty}</span>
                            <button onClick={() => setQty(item.productId, item.qty + 1)}><Plus size={11}/></button>
                          </div>
                        </td>
                        {discPolicy.posEnabled && (
                          <td className="pos-c-disc">
                            <input className="pos-disc-input" type="number" min={0} max={discPolicy.posMaxLinePct} step={0.5} aria-label="Discount %"
                              value={item.discountPct} onKeyDown={blockSignKeys}
                              onChange={e => setDiscount(item.productId, clampPos(Number(e.target.value), discPolicy.posMaxLinePct))}/>
                          </td>
                        )}
                        <td className="pos-td-right pos-c-total"><Rs n={item.total}/></td>
                        <td className="pos-c-del"><button className="pos-remove-btn" onClick={() => removeItem(item.productId)} aria-label={`Remove ${item.productName}`}><Trash2 size={13}/></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Order-level discount */}
            {cartItems.length > 0 && discPolicy.posEnabled && discPolicy.posMaxBillPct > 0 && (
              <div className="pos-order-disc-section">
                <span className="pos-order-disc-label2"><Tag size={12}/> Discount</span>
                <div className="pos-disc-type-pills">
                  <button className={`pos-disc-type-pill${orderDiscType === 'pct' ? ' active' : ''}`}
                    onClick={() => { setOrderDiscType('pct'); setOrderDiscValue('') }}
                    aria-label="Discount in percent" title="Percent"
                  ><Percent size={12}/></button>
                  <button className={`pos-disc-type-pill${orderDiscType === 'fixed' ? ' active' : ''}`}
                    onClick={() => { setOrderDiscType('fixed'); setOrderDiscValue('') }}
                    aria-label="Discount in rupees" title="Rupees"
                  ><IndianRupee size={12}/></button>
                </div>
                <div className="pos-order-disc-input-wrap">
                  <input className="pos-order-disc-input2" type="number" min={0}
                    max={orderDiscType === 'pct' ? discPolicy.posMaxBillPct : Math.floor(cartTotals.grandTotal * discPolicy.posMaxBillPct) / 100} step={0.5}
                    value={orderDiscValue} placeholder="0" onKeyDown={blockSignKeys}
                    onChange={e => setOrderDiscValue(e.target.value === '' ? '' : clampPos(Number(posAmount(e.target.value))))}/>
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
                {settings.allowHold && (
                  <button className="pos-hold-btn" onClick={holdOrder} disabled={cartItems.length === 0}>
                    <Clock size={14}/> Hold
                  </button>
                )}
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
              <input maxLength={100} className="pos-search-input" placeholder="Search by order no, customer, payment..."
                value={histSearch} onChange={e => setHistSearch(e.target.value)}/>
              {histSearch && <button className="pos-search-clear" onClick={() => setHistSearch('')}><X size={13}/></button>}
            </div>
            <div className="pos-hist-status-filters" role="group" aria-label="Period">
              {([['all', 'All time'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month']] as const).map(([k, label]) => (
                <button key={k} className={`pos-hist-filter-btn${histPeriod === k ? ' active' : ''}`} aria-pressed={histPeriod === k}
                  onClick={() => setHistPeriod(k)}>{label}</button>
              ))}
            </div>
            <div className="pos-hist-status-filters">
              {(['all', 'Paid', 'Void'] as const).map(s => (
                <button key={s} className={`pos-hist-filter-btn${histStatusFilter === s ? ' active' : ''}`}
                  onClick={() => setHistStatusFilter(s)}>{s === 'all' ? 'All' : s}</button>
              ))}
            </div>
            <div className="pos-history-stats">
              <span className="pos-hist-stat"><b>{periodOrders.filter(o => o.status === 'Paid').length}</b> paid</span>
              <span className="pos-hist-stat pos-hist-stat-void"><b>{periodOrders.filter(o => o.status === 'Void').length}</b> voided</span>
              <span className="pos-hist-stat pos-hist-stat-total"><b><Rs n={periodOrders.filter(o => o.status === 'Paid').reduce((s, o) => s + (Number(o.grandTotal) || 0), 0)}/></b> sales</span>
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
                {filteredHistory.map(o => {
                  const open = histOpen.has(o.id)
                  return (<Fragment key={o.id}>
                  <tr className={`pos-hist-row${o.status === 'Void' ? ' pos-hist-void' : ''}${open ? ' open' : ''}`} onClick={() => toggleHist(o.id)}
                    aria-expanded={open} title={open ? 'Hide items' : 'Show items'}>
                    <td className="pos-hist-orderno">
                      <button type="button" className="pos-hist-toggle" aria-label={`${open ? 'Hide' : 'Show'} items of ${o.orderNo}`} aria-expanded={open}
                        onClick={e => { e.stopPropagation(); toggleHist(o.id) }}><ChevronRight size={14}/></button>
                      {o.orderNo}<BranchTag code={branchOf(o)}/>
                    </td>
                    <td>{fmtDate(o.date)}</td>
                    <td>
                      <div>{o.customerName}</div>
                      {o.note && <div className="pos-hist-note">{o.note}</div>}
                    </td>
                    <td>{o.items.length} item{o.items.length !== 1 ? 's' : ''}</td>
                    <td>
                      {paymentParts(o).length > 1 ? (
                        <div className="pos-hist-pays" title="Split payment">
                          {paymentParts(o).map(([m, amt]) => <span key={m} className="pos-pay-method-badge">{m} <b><Rs n={amt}/></b></span>)}
                        </div>
                      ) : <span className="pos-pay-method-badge">{o.paymentMethod}</span>}
                    </td>
                    <td className="pos-td-right pos-hist-total"><Rs n={o.grandTotal}/></td>
                    <td><span className={`pos-status-badge pos-status-${o.status.toLowerCase()}`}>{o.status}</span></td>
                    <td className="pos-hist-actions" onClick={e => e.stopPropagation()}>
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
                  {open && (
                    <tr className="pos-hist-detail">
                      <td colSpan={8}>
                        <table className="pos-hist-items">
                          <thead><tr><th>Item</th><th className="pos-th-right">Qty</th><th className="pos-th-right">Price</th><th className="pos-th-right">Disc</th><th className="pos-th-right">GST</th><th className="pos-th-right">Amount</th></tr></thead>
                          <tbody>
                            {o.items.map((it, n) => (
                              <tr key={n}>
                                <td><b>{it.productName}</b>{it.productCode && <span className="pos-hist-code">{it.productCode}</span>}</td>
                                <td className="pos-td-right">{it.qty} {it.unit}</td>
                                <td className="pos-td-right"><Rs n={it.unitPrice}/></td>
                                <td className="pos-td-right">{Number(it.discountAmount) > 0 ? <>-<Rs n={it.discountAmount}/>{it.discountPct ? <small> ({it.discountPct}%)</small> : null}</> : '—'}</td>
                                <td className="pos-td-right">{Number(it.taxAmount) > 0 ? <><Rs n={it.taxAmount}/><small> ({it.taxPct}%)</small></> : '—'}</td>
                                <td className="pos-td-right"><b><Rs n={it.total}/></b></td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr><td colSpan={5}>Subtotal</td><td className="pos-td-right"><Rs n={o.subtotal}/></td></tr>
                            {Number(o.totalDiscount) > 0 && <tr><td colSpan={5}>Discount</td><td className="pos-td-right">-<Rs n={o.totalDiscount}/></td></tr>}
                            {Number(o.totalTax) > 0 && <tr><td colSpan={5}>GST</td><td className="pos-td-right"><Rs n={o.totalTax}/></td></tr>}
                            <tr className="pos-hist-grand"><td colSpan={5}>Total</td><td className="pos-td-right"><Rs n={o.grandTotal}/></td></tr>
                            {paymentParts(o).map(([m, amt]) => (
                              <tr key={m} className="pos-hist-paid"><td colSpan={5}>Paid by {m}{paymentParts(o).length > 1 ? ' (split)' : ''}</td><td className="pos-td-right"><Rs n={amt}/></td></tr>
                            ))}
                            {Number(o.change) > 0 && <tr className="pos-hist-paid"><td colSpan={5}>Change given</td><td className="pos-td-right"><Rs n={o.change}/></td></tr>}
                          </tfoot>
                        </table>
                        <RecordInternalNotes path="pos/orders" id={o.id} party="customer" readOnly={!canWrite}/>
                      </td>
                    </tr>
                  )}
                  </Fragment>)
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ════════ DASHBOARD ═══════════════════════════════════════════════ */}
      {view === 'dashboard' && (
        <div className="pos-dashboard">
          <PosDashboard orders={tenantOrders} counterName={selectedCounter?.name} onOpenOrder={setReceiptOrder}/>
        </div>
      )}

      {/* ════════ PAYMENT MODAL ═══════════════════════════════════════════ */}

      {/* -------- CONFIG VIEW ---------------------------------------------- */}
      {view === 'config' && (
        <PosConfigPanel
          posConfig={posConfig} tenantId={tenantId} brandName={brandName} cashierName={cashierName}
          canEdit={canWrite && canPage('pos.config', 'edit')}
          discount={{ enabled: discPolicy.posEnabled, maxLinePct: discPolicy.posMaxLinePct, maxBillPct: discPolicy.posMaxBillPct }}
          onSave={onUpdateConfig} onSuccess={onSuccess}
        />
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
                    <td>
                      <span className={`pos-status-badge pos-status-${s.status.toLowerCase()}`}>{s.status}</span>
                      {s.autoClosed && <span className="pos-auto-tag" title="Closed automatically at the closing time — the cash was not counted">Auto</span>}
                    </td>
                    <td>{s.counterName ?? '—'}</td>
                    <td>{s.cashierName}</td>
                    <td>{fmtDate(s.openedAt)}</td>
                    <td>{s.closedAt ? fmtDate(s.closedAt) : '—'}</td>
                    <td className="pos-td-right"><Rs n={s.openingBalance}/></td>
                    <td className="pos-td-right">{s.status === 'Closed' && s.closingBalance !== undefined ? <Rs n={s.closingBalance}/> : s.autoClosed ? <span className="pos-not-counted">Not counted</span> : '—'}</td>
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
        <div className="pos-pay-overlay">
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
              {payMethods.map(m => (
                <button key={m.value}
                  className={`pos-pay-method${payMethod === m.value && !splitEnabled ? ' active' : ''}`}
                  onClick={() => { setPayMethod(m.value); setSplitEnabled(false); setSplitAmt('') }}>
                  {m.icon} {m.label}
                </button>
              ))}
              {settings.allowSplit && payMethods.length > 1 && (
                <button
                  className={`pos-pay-method split${splitEnabled ? ' active' : ''}`}
                  onClick={() => {
                    setSplitEnabled(on => !on); setSplitAmt('')
                    if (splitMethod === payMethod) setSplitMethod(payMethods.find(m => m.value !== payMethod)?.value ?? splitMethod)
                  }}>
                  <Split size={15}/> Split
                </button>
              )}
            </div>

            {/* Cash: tendered + quick amounts */}
            {payMethod === 'Cash' && !splitEnabled && (
              <div className="pos-pay-cash-section">
                <div className="pos-pay-inline-cash-row">
                  <label className="pos-pay-label">Tendered</label>
                  <input ref={tenderedRef} className={payFe.cls('amountTendered', 'pos-pay-tendered')}
                    type="text" inputMode="decimal" maxLength={11}
                    value={amountTendered} onChange={e => setAmountTendered(posAmount(e.target.value))}
                    placeholder={grandTotal.toFixed(2)}/>
                </div>
                <FieldError msg={payFe.errors.amountTendered}/>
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
                      {payMethods.map(m => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                    <span className="pos-split-leg-amt"><Rs n={primaryAmtNum} size={11}/></span>
                  </div>
                  <span className="pos-split-plus">+</span>
                  <div className="pos-split-leg">
                    <select className="pos-split-method-select" value={splitMethod}
                      onChange={e => setSplitMethod(e.target.value as PosPaymentMethod)}>
                      {payMethods.filter(m => m.value !== payMethod).map(m => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                    <input className={payFe.cls('splitAmt', 'pos-split-input')} type="text" inputMode="decimal" maxLength={11} placeholder="Amount"
                      value={splitAmt} onChange={e => setSplitAmt(posAmount(e.target.value))}/>
                  </div>
                  <FieldError msg={payFe.errors.splitAmt}/>
                </div>
              </div>
            )}

            <button className="pos-pay-confirm-btn" onClick={() => void handleConfirmPayment()}
              disabled={charging}>
              <CheckCircle2 size={16}/> Confirm Payment
            </button>
          </div>
        </div>
      )}

      {showHeldPanel && (
        <div className="pos-pay-overlay">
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
        <div className="pos-pay-overlay">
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
                  <FieldError msg={shiftFe.errors.selectedCounterId}/>
                </div>
              )}
              {othersShift ? (
                <div className="pos-open-cash-taken">
                  <p>
                    <strong>{othersShift.counterName ?? 'This counter'}</strong> already has a shift open by <strong>{othersShift.cashierName}</strong> since{' '}
                    {new Date(othersShift.openedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.
                  </p>
                  <p className="pos-open-cash-hint">Bill on that shift (the bills go into the same drawer), {counters.length > 1 ? 'choose another counter, ' : ''}or ask {othersShift.cashierName} to close it first.</p>
                  <button type="button" className="pos-pay-confirm-btn" style={{ margin: '0.6rem 0 0' }} onClick={() => setJoinedShiftId(othersShift.id)}>
                    <IndianRupee size={15}/> Bill on {othersShift.cashierName}'s shift
                  </button>
                </div>
              ) : <>
              <label className="pos-cash-label" htmlFor="pos-opening-balance">Opening balance (₹) <span className="pos-req">*</span></label>
              <div className="pos-cash-input-wrap">
                <span className="pos-cash-input-prefix">₹</span>
                <input id="pos-opening-balance" className={`pos-cash-input${openingError || shiftFe.errors.openingBalance ? ' invalid input-error' : ''}`} type="text" inputMode="decimal" maxLength={11}
                  placeholder="Cash in the drawer now" value={openingBalance} autoFocus
                  onChange={e => setOpeningBalance(posAmount(e.target.value))}/>
              </div>
              {openingError || shiftFe.errors.openingBalance
                ? <div className="pos-open-cash-error field-error">{openingError || shiftFe.errors.openingBalance}</div>
                : <div className="pos-open-cash-hint">Enter 0 if the drawer is empty. Press Enter to open the shift.</div>}
              <button type="submit" className="pos-pay-confirm-btn" style={{ margin: '0.6rem 0 0' }}>
                <IndianRupee size={15}/> Open Shift &amp; Start Billing
              </button>
              </>}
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
        const activeSession = myShift
        if (!activeSession) return null
        const sessionOrders = shiftBills(activeSession)
        // A split bill ("UPI: ₹500.00") counts its parts under each method — the same rule as the closing email
        const paid = (method: string) => sessionOrders.reduce((s, o) => s + (paymentsOf(o)[method] ?? 0), 0)
        const cashSales = paid('Cash'), cardSales = paid('Card'), upiSales = paid('UPI')
        const totalSales = sessionOrders.reduce((s, o) => s + o.grandTotal, 0)
        const expected = activeSession.openingBalance + cashSales
        const closing = parseFloat(closingBalance) || 0
        const diff = closing - expected
        // POS → Config → Shift & cash: cashiers may count blind; a big difference needs a note
        const blind = settings.blindClose && activeUser.role !== 'Admin' && activeUser.role !== 'Super Admin'
        const overLimit = settings.varianceLimit > 0 && closingBalance !== '' && Math.abs(diff) > settings.varianceLimit
        return (
          <div className="pos-pay-overlay">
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
                  {!blind && <>
                    <div className="pos-cash-row"><span>Total Sales</span><b>{fmtCurrency(totalSales)}</b></div>
                    <div className="pos-cash-row pos-cash-method-row"><span>Cash Sales</span><span>{fmtCurrency(cashSales)}</span></div>
                    {cardSales > 0 && <div className="pos-cash-row pos-cash-method-row"><span>Card Sales</span><span>{fmtCurrency(cardSales)}</span></div>}
                    {upiSales > 0 && <div className="pos-cash-row pos-cash-method-row"><span>UPI Sales</span><span>{fmtCurrency(upiSales)}</span></div>}
                  </>}
                </div>
                {blind ? (
                  <p className="pos-blind-note">Count every note and coin in the drawer and enter the total. The expected amount is checked after you close.</p>
                ) : <>
                  <div className="pos-close-cash-section-title" style={{ marginTop: '0.75rem' }}>Cash Count</div>
                  <div className="pos-cash-summary">
                    <div className="pos-cash-row"><span>Opening Balance</span><span>{fmtCurrency(activeSession.openingBalance)}</span></div>
                    <div className="pos-cash-row"><span>Cash Sales</span><span>+ {fmtCurrency(cashSales)}</span></div>
                    <div className="pos-cash-row pos-cash-expected"><span>Expected Closing</span><b>{fmtCurrency(expected)}</b></div>
                  </div>
                </>}
              </div>
              <label className="pos-cash-label">Actual cash counted (₹)</label>
              <input className="pos-cash-input" type="text" inputMode="decimal" maxLength={11}
                placeholder="Enter the actual cash in drawer" value={closingBalance} autoFocus
                onChange={e => setClosingBalance(posAmount(e.target.value))}/>
              {closingBalance !== '' && !blind && (
                <div className={`pos-cash-diff${diff < 0 ? ' neg' : diff > 0 ? ' pos' : ' exact'}`}>
                  <span className="pos-cash-diff-label">Difference</span>
                  <span className="pos-cash-diff-val">{diff > 0 ? '+' : diff < 0 ? '−' : ''}{fmtCurrency(Math.abs(diff))}</span>
                  <span className="pos-cash-diff-status">{diff < 0 ? '▼ Short' : diff > 0 ? '▲ Over' : '✓ Exact'}</span>
                </div>
              )}
              <label className="pos-cash-label" style={{ marginTop: 12 }}>
                Notes {overLimit ? <span className="req">*</span> : '(optional)'}
              </label>
              <input maxLength={2000} className={`pos-cash-input${closeNoteErr ? ' input-error' : ''}`} type="text"
                placeholder={overLimit ? 'Why the count is different…' : 'Any discrepancy notes...'}
                value={sessionNotes} onChange={e => { setSessionNotes(e.target.value); setCloseNoteErr('') }}/>
              {overLimit && (
                <small className={closeNoteErr ? 'field-error' : 'pos-cash-hint'}>
                  {closeNoteErr || (blind ? "The count doesn't match the register — add a note for the manager."
                    : `The difference is more than ${fmtCurrency(settings.varianceLimit)} — add a note.`)}
                </small>
              )}
              <button className="pos-pay-confirm-btn" style={{ margin: '1rem 0 0' }} onClick={() => {
                if (overLimit && !sessionNotes.trim()) { setCloseNoteErr('A note is required for this difference.'); return }
                setCloseNoteErr('')
                const updated = cashSessions.map(s =>
                  s.id === activeSession.id
                    ? { ...s, closedAt: new Date().toISOString(), closingBalance: closing, expectedBalance: expected, difference: diff, notes: sessionNotes, status: 'Closed' as const }
                    : s
                )
                onUpdateSessions(updated)
                setClosingBalance('')
                setSessionNotes('')
                setShowCloseCash(false)
                onSuccess(blind ? 'Cash register closed.' : 'Cash register closed. Difference: ' + (diff >= 0 ? '+' : '') + fmtCurrency(diff))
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
      {showExitWarning && (() => {
        const open = myShift
        const bills = open ? shiftBills(open) : []
        const sales = bills.reduce((t, o) => t + o.grandTotal, 0)
        const cash = bills.reduce((t, o) => t + (paymentsOf(o).Cash ?? 0), 0)
        // Cashiers who count blind don't see the drawer total here either
        const blind = settings.blindClose && activeUser.role !== 'Admin' && activeUser.role !== 'Super Admin'
        const mins = open ? Math.max(0, Math.round((Date.now() - new Date(open.openedAt).getTime()) / 60000)) : 0
        const since = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`
        const leave = () => { setShowExitWarning(false); onModuleChange(workspaceMode ? 'workspace' : 'dashboard') }
        return (
          <div className="pos-pay-overlay">
            <div className="pos-exit-modal" role="alertdialog" aria-modal="true" aria-labelledby="pos-exit-title" aria-describedby="pos-exit-text">
              <button className="pos-exit-x" onClick={() => setShowExitWarning(false)} aria-label="Stay in POS"><X size={16}/></button>
              <div className="pos-exit-hero">
                <span className="pos-exit-icon" aria-hidden><AlertTriangle size={22}/></span>
                <h3 id="pos-exit-title">Your shift is still open</h3>
                <p id="pos-exit-text">Close the register before you leave, so the cash count and the closing summary are recorded.</p>
              </div>

              {open && (
                <div className="pos-exit-summary">
                  <div className="pos-exit-summary-head">
                    <span><CounterIcon size={13}/> {open.counterName || 'POS register'}</span>
                    <span className="pos-exit-live"><i aria-hidden/> Open · {since}</span>
                  </div>
                  <dl className="pos-exit-stats">
                    <div><dt>Cashier</dt><dd>{open.cashierName || '—'}</dd></div>
                    <div><dt>Opened</dt><dd>{fmtDate(open.openedAt)}</dd></div>
                    <div><dt>Bills</dt><dd>{bills.length}</dd></div>
                    {!blind && <div><dt>Sales</dt><dd>{fmtCurrency(sales)}</dd></div>}
                    {!blind && <div className="wide"><dt>Cash expected in drawer</dt><dd>{fmtCurrency(open.openingBalance + cash)}</dd></div>}
                  </dl>
                </div>
              )}

              <div className="pos-exit-actions">
                <button className="pos-exit-primary" autoFocus
                  onClick={() => { setShowExitWarning(false); pendingExit.current = true; setShowCloseCash(true) }}>
                  <LogOut size={15}/> Close shift &amp; exit
                </button>
                <button className="pos-exit-secondary" onClick={() => setShowExitWarning(false)}>Stay in POS</button>
              </div>
              <div className="pos-exit-leave">
                <button className="pos-exit-link" onClick={leave}>Leave without closing</button>
                <span>The shift stays open — close it later from POS.</span>
              </div>
            </div>
          </div>
        )
      })()}

      {/* -------- RECEIPT MODAL -------------------------------------------- */}
      {receiptOrder && (
        <ReceiptModal order={receiptOrder} storeName={brandName} cashierName={cashierName} receiptFooter={posConfig.receiptFooter}
          settings={settings} autoPrint={settings.autoPrint && device.printer !== 'none'} onClose={() => setReceiptOrder(null)}/>
      )}

      {/* -------- COUNTER SELECT MODAL ------------------------------------- */}
      {showCounterSelect && (
        <div className="pos-pay-overlay">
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
        <div className="pos-modal-overlay">
          <div className="pos-addcust-modal" role="dialog" aria-modal="true" aria-label="New customer" onClick={e => e.stopPropagation()}>
            <div className="pos-pay-modal-header">
              <h3><User size={16}/> New Customer</h3>
              <button className="pos-pay-close" aria-label="Close" onClick={() => setShowAddCust(false)}><X size={17}/></button>
            </div>
            <div className="pos-addcust-body">
              <label className="pos-addcust-label">Name <span className="pos-addcust-req">*</span></label>
              <input className={custFe.cls('newCustName', 'pos-addcust-input')} type="text" placeholder="Customer name"
                value={newCustName} onChange={e => setNewCustName(e.target.value)}
                autoFocus maxLength={80}/>
              <FieldError msg={custFe.errors.newCustName}/>
              <label className="pos-addcust-label">Phone <span className="pos-addcust-req">*</span></label>
              <PhoneInput className={custFe.cls('newCustPhone', 'pos-addcust-input')}
                value={newCustPhone} onChange={e => setNewCustPhone(e.target.value)}/>
              <FieldError msg={custFe.errors.newCustPhone}/>
              <label className="pos-addcust-label">Email</label>
              <input className={custFe.cls('newCustEmail', 'pos-addcust-input')} type="email" placeholder="Email (optional)"
                value={newCustEmail} onChange={e => setNewCustEmail(e.target.value)} maxLength={80}/>
              <FieldError msg={custFe.errors.newCustEmail}/>
            </div>
            <div className="pos-addcust-footer">
              <button className="pos-addcust-cancel" onClick={() => setShowAddCust(false)}>Cancel</button>
              <button className="pos-addcust-confirm" disabled={addingCust}
                onClick={async () => {
                  if (!custFe.validate({
                    newCustName:  !newCustName.trim() && 'Customer name is required.',
                    newCustPhone: !newCustPhone ? 'Phone is required.' : !isPhone(newCustPhone) && 'Enter a 10-digit phone number.',
                    newCustEmail: !!newCustEmail.trim() && !EMAIL_RE.test(newCustEmail.trim()) && 'Enter a valid email address.',
                  })) return
                  // Saved first, then selected by its real id (a made-up id would leave the bill pointing at nothing)
                  setAddingCust(true)
                  try {
                    const { code } = await api.get<{ code: string }>('/customers/next-code')
                    const created = await api.post<Customer>('/customers', {
                      code, name: newCustName.trim(), group: '', contact: newCustName.trim(), contacts: [],
                      email: newCustEmail.trim(), phone: newCustPhone.trim(), address: '', gstNo: '',
                      creditLimit: 0, paymentTerms: 'Immediate', status: 'Active', tenantId,
                    })
                    void logActivity({ tenantId, docType: 'customer', docId: created.id, docNo: created.code, action: 'created',
                      notes: buildSummary([['Name', created.name], ['Added from', 'POS']]) })
                    announceCustomer({ ...created, creditLimit: Number(created.creditLimit) || 0 })
                    setSelectedCustomerId(created.id)
                    setShowAddCust(false)
                    onSuccess(`Customer "${created.name}" added`)
                  } catch (e) { onError(e instanceof Error ? e.message : 'Could not add the customer') } finally { setAddingCust(false) }
                }}>
                <Plus size={13}/> {addingCust ? 'Adding…' : 'Add Customer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
