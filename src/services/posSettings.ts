/**
 * POS → Config settings on the client: defaults (same as server/lib/posSettings.ts), the per-device
 * hardware settings and each cashier's light / dark choice (both kept in this browser only).
 */
import type { PosConfig, PosSettings } from '../types'

export const POS_SETTINGS_DEFAULTS: PosSettings = {
  paymentMethods: ['Cash', 'Card', 'UPI'], defaultPaymentMethod: 'Cash', allowSplit: true, allowHold: true, allowPriceEdit: true, quickCashNotes: [],
  defaultTheme: 'light', gridDensity: 'comfortable', mobileProductView: 'list', showStock: true, showProductCode: true, hideOutOfStock: false, beepOnAdd: false,
  paperWidth: '80mm', receiptStyle: 'standard', showStoreName: true, headerText: '', showCashier: true, showCustomer: true, showTaxBreakup: true, showBarcode: true, autoPrint: false,
  blindClose: false, varianceLimit: 0, emailOnOpen: true, emailOnClose: true, extraEmails: [],
  autoClose: false, autoCloseTime: '23:00',
}

/** The config's settings with every field present */
export const posSettingsOf = (cfg: Pick<PosConfig, 'settings'> | null | undefined): PosSettings =>
  ({ ...POS_SETTINGS_DEFAULTS, ...(cfg?.settings ?? {}) })

// ── This device: printer / drawer / scanner ───────────────────────────────────
export type PosDevice = {
  printer: 'browser' | 'thermal' | 'none'
  printerAddress: string
  cashDrawer: boolean
  scanner: 'usb' | 'serial' | 'bluetooth' | 'none'
  scannerPort: string
}
export const POS_DEVICE_DEFAULTS: PosDevice = { printer: 'browser', printerAddress: '', cashDrawer: false, scanner: 'usb', scannerPort: '' }
const DEVICE_KEY = 'boss.pos.device'

export function loadPosDevice(): PosDevice {
  try { return { ...POS_DEVICE_DEFAULTS, ...(JSON.parse(localStorage.getItem(DEVICE_KEY) ?? '{}') as Partial<PosDevice>) } }
  catch { return { ...POS_DEVICE_DEFAULTS } }
}
export function savePosDevice(d: PosDevice) {
  try { localStorage.setItem(DEVICE_KEY, JSON.stringify(d)) } catch { /* private window — kept for this visit only */ }
}

// ── Each cashier's light / dark choice ───────────────────────────────────────
const themeKey = (userId: number) => `boss.pos.theme.${userId}`
export function loadPosTheme(userId: number, fallback: 'light' | 'dark'): 'light' | 'dark' {
  try { const v = localStorage.getItem(themeKey(userId)); return v === 'dark' || v === 'light' ? v : fallback }
  catch { return fallback }
}
export function savePosTheme(userId: number, theme: 'light' | 'dark') {
  try { localStorage.setItem(themeKey(userId), theme) } catch { /* ignore */ }
}
