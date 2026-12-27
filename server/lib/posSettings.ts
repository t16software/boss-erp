/**
 * POS → Config settings (pos_config.settings JSONB): how the register checks out, shows products,
 * prints receipts and handles shifts. Unknown / bad values fall back to the defaults, so an older
 * row ('{}') behaves exactly as before. The client mirror is src/services/posSettings.ts.
 */
import pool from '../db.js'

export const PAY_METHODS = ['Cash', 'Card', 'UPI'] as const
type PayMethod = typeof PAY_METHODS[number]

export type PosSettings = {
  // Checkout
  paymentMethods: PayMethod[]
  defaultPaymentMethod: PayMethod
  allowSplit: boolean
  allowHold: boolean
  /** The cashier may raise a line's price in the cart (never below the price list) */
  allowPriceEdit: boolean
  /** Fixed note amounts for the quick-cash buttons; empty = smart round-ups */
  quickCashNotes: number[]
  // Register
  defaultTheme: 'light' | 'dark'
  gridDensity: 'compact' | 'comfortable' | 'large'
  /** Products on phones: a compact list (one per row) or a grid of cards (2 across, 3 when compact) */
  mobileProductView: 'list' | 'grid'
  showStock: boolean
  showProductCode: boolean
  hideOutOfStock: boolean
  beepOnAdd: boolean
  // Receipt
  paperWidth: '58mm' | '80mm'
  /** standard: GST shown separately (subtotal, CGST / SGST); inclusive: prices with GST in them, "Inclusive of GST" only */
  receiptStyle: 'standard' | 'inclusive'
  showStoreName: boolean
  headerText: string
  showCashier: boolean
  showCustomer: boolean
  showTaxBreakup: boolean
  showBarcode: boolean
  autoPrint: boolean
  // Shift & cash
  blindClose: boolean
  /** |counted − expected| above this needs a note at close; 0 = no limit */
  varianceLimit: number
  emailOnOpen: boolean
  emailOnClose: boolean
  /** Extra addresses for the shift emails, besides the Admins */
  extraEmails: string[]
  /** Close every open shift at autoCloseTime (HH:MM, organisation time zone) — lib/posAutoClose.ts */
  autoClose: boolean
  autoCloseTime: string
}

export const POS_SETTINGS_DEFAULTS: PosSettings = {
  paymentMethods: ['Cash', 'Card', 'UPI'], defaultPaymentMethod: 'Cash', allowSplit: true, allowHold: true, allowPriceEdit: true, quickCashNotes: [],
  defaultTheme: 'light', gridDensity: 'comfortable', mobileProductView: 'list', showStock: true, showProductCode: true, hideOutOfStock: false, beepOnAdd: false,
  paperWidth: '80mm', receiptStyle: 'standard', showStoreName: true, headerText: '', showCashier: true, showCustomer: true, showTaxBreakup: true, showBarcode: true, autoPrint: false,
  blindClose: false, varianceLimit: 0, emailOnOpen: true, emailOnClose: true, extraEmails: [],
  autoClose: false, autoCloseTime: '23:00',
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const bool = (v: unknown, d: boolean) => typeof v === 'boolean' ? v : d
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => list.includes(v as T) ? v as T : d

export function cleanPosSettings(raw: unknown): PosSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = POS_SETTINGS_DEFAULTS
  const methods = Array.isArray(r.paymentMethods) ? PAY_METHODS.filter(m => (r.paymentMethods as unknown[]).includes(m)) : d.paymentMethods
  const paymentMethods = methods.length ? methods : ['Cash' as PayMethod]
  const notes = Array.isArray(r.quickCashNotes)
    ? [...new Set(r.quickCashNotes.map(Number).filter(n => Number.isFinite(n) && n > 0 && n <= 1_000_000).map(n => Math.round(n * 100) / 100))].sort((a, b) => a - b).slice(0, 8)
    : d.quickCashNotes
  const limit = Number(r.varianceLimit)
  return {
    paymentMethods,
    defaultPaymentMethod: paymentMethods.includes(r.defaultPaymentMethod as PayMethod) ? r.defaultPaymentMethod as PayMethod : paymentMethods[0],
    allowSplit: bool(r.allowSplit, d.allowSplit) && paymentMethods.length > 1,
    allowHold: bool(r.allowHold, d.allowHold),
    allowPriceEdit: bool(r.allowPriceEdit, d.allowPriceEdit),
    quickCashNotes: notes,
    defaultTheme: pick(r.defaultTheme, ['light', 'dark'] as const, d.defaultTheme),
    gridDensity: pick(r.gridDensity, ['compact', 'comfortable', 'large'] as const, d.gridDensity),
    mobileProductView: pick(r.mobileProductView, ['list', 'grid'] as const, d.mobileProductView),
    showStock: bool(r.showStock, d.showStock),
    showProductCode: bool(r.showProductCode, d.showProductCode),
    hideOutOfStock: bool(r.hideOutOfStock, d.hideOutOfStock),
    beepOnAdd: bool(r.beepOnAdd, d.beepOnAdd),
    paperWidth: pick(r.paperWidth, ['58mm', '80mm'] as const, d.paperWidth),
    receiptStyle: pick(r.receiptStyle, ['standard', 'inclusive'] as const, d.receiptStyle),
    showStoreName: bool(r.showStoreName, d.showStoreName),
    headerText: typeof r.headerText === 'string' ? r.headerText.trim().slice(0, 200) : d.headerText,
    showCashier: bool(r.showCashier, d.showCashier),
    showCustomer: bool(r.showCustomer, d.showCustomer),
    showTaxBreakup: bool(r.showTaxBreakup, d.showTaxBreakup),
    showBarcode: bool(r.showBarcode, d.showBarcode),
    autoPrint: bool(r.autoPrint, d.autoPrint),
    blindClose: bool(r.blindClose, d.blindClose),
    varianceLimit: Number.isFinite(limit) && limit > 0 ? Math.min(Math.round(limit * 100) / 100, 1_000_000) : 0,
    emailOnOpen: bool(r.emailOnOpen, d.emailOnOpen),
    emailOnClose: bool(r.emailOnClose, d.emailOnClose),
    extraEmails: Array.isArray(r.extraEmails)
      ? [...new Set(r.extraEmails.map(e => String(e).trim().toLowerCase()).filter(e => EMAIL_RE.test(e)))].slice(0, 5)
      : d.extraEmails,
    autoClose: bool(r.autoClose, d.autoClose),
    autoCloseTime: typeof r.autoCloseTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.autoCloseTime) ? r.autoCloseTime : d.autoCloseTime,
  }
}

export async function loadPosSettings(tenantId: number): Promise<PosSettings> {
  const { rows: [r] } = await pool.query('SELECT settings FROM pos_config WHERE tenant_id = $1', [tenantId])
  return cleanPosSettings(r?.settings)
}
