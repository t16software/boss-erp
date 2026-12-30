// ─── Shell Context ────────────────────────────────────────────────────────────
// Provides navigation state to Sidebar and Topbar without prop drilling.
import { createContext, useContext } from 'react'
import type { ModuleKey, ModuleManifest, AppUser, SystemConfig, Notification, Permission } from '../types'

export type LedgersTab  = 'journal' | 'gl' | 'soa' | 'tb' | 'daybook' | 'cashflow' | 'bankreco' | 'pl' | 'bs'
export type PurchaseTab = 'request' | 'quotation' | 'order' | 'grn' | 'invoice' | 'debit-note'
export type SalesTab    = 'proposal' | 'packing-list' | 'delivery' | 'invoice' | 'credit-note' | 'proforma'
export type CustomerTab = 'customers' | 'groups'
export type VendorTab = 'vendors' | 'groups'
export type CrmTab = 'pipeline' | 'leads' | 'contacts' | 'activities' | 'capture' | 'reports'
export type FleetTab = 'live' | 'vehicles' | 'drivers' | 'trips' | 'service' | 'expenses' | 'alerts' | 'reports'
export type ChatTab = 'setup' | 'knowledge' | 'conversations'
export type WaTab = 'inbox' | 'campaigns' | 'templates' | 'notifications' | 'settings'
export type EcomTab = 'channels' | 'orders' | 'links' | 'log'
export type TravelTab = 'bookings' | 'tariffs' | 'packages' | 'bus' | 'availability' | 'coupons'
export type HrTab = 'employees' | 'attendance' | 'leave' | 'settings'
export type PayTab = 'runs' | 'statutory' | 'settings'
export type MfgTab = 'overview' | 'orders' | 'boms' | 'planning' | 'centres'
export type WarehouseTab = 'locations' | 'zones' | 'aisles' | 'racks' | 'bins'
export type ProductTab  = 'products' | 'category'
export type InventoryTab = 'stocks' | 'movements' | 'adjustments' | 'valuation'
export type ReportTab   = 'sales' | 'purchases' | 'inventory' | 'finance' | 'customers' | 'vendors' | 'gst' | 'explorer'
export type GstTab      = 'overview' | 'gstr1' | 'gstr3b' | 'gstr2' | 'itc' | 'hsn' | 'ewb' | 'slabs' | 'settings'
/** Business Control sections served by the Settings page */
export type SettingsTab = 'company' | 'finance' | 'invoice' | 'numbering' | 'discounts' | 'branding' | 'billing'

export type ShellContextValue = {
  // ── Auth ──────────────────────────────────────────────────────────────────
  activeUser: AppUser
  /** What the signed-in user may do (staff roles follow Business Control → Roles) */
  userPermissions: Permission[]
  onLogout: () => void
  /** Show a toast message from anywhere in the shell */
  notify: (type: 'success' | 'error', message: string) => void
  /** Open a module from the Workspace grid, staying in Workspace mode (used for Dashboard) */
  openInWorkspace: (key: ModuleKey) => void
  /** Per-user display preferences (user menu switches) */
  uiPrefs: { showSummary: boolean; showTooltips: boolean }
  setUiPref: (key: 'showSummary' | 'showTooltips', value: boolean) => void

  // ── Module navigation ─────────────────────────────────────────────────────
  effectiveModule: ModuleKey
  effectiveModuleDef: ModuleManifest
  moduleAccess: Record<ModuleKey, boolean>
  /** False only on a first visit before the menu data arrives — the sidebar shows a skeleton */
  menuReady:    boolean
  enabledModules: Record<ModuleKey, boolean>
  onModuleChange: (key: ModuleKey) => void
  groupedModules: { cat: ModuleManifest['category']; items: ModuleManifest[] }[]

  // ── Sub-tabs ──────────────────────────────────────────────────────────────
  ledgerTab:    LedgersTab
  purchaseTab:  PurchaseTab
  salesTab:     SalesTab
  customerTab:  CustomerTab
  vendorTab:    VendorTab
  crmTab:       CrmTab
  fleetTab:     FleetTab
  travelTab:    TravelTab
  hrTab:        HrTab
  payTab:       PayTab
  mfgTab:       MfgTab
  ecomTab:      EcomTab
  chatTab:      ChatTab
  waTab:        WaTab
  warehouseTab: WarehouseTab
  productTab:   ProductTab
  inventoryTab: InventoryTab
  reportTab:    ReportTab
  gstTab:       GstTab
  settingsTab:  SettingsTab
  posView:      'register' | 'config'
  onLedgerTabChange:    (tab: LedgersTab)    => void
  onPurchaseTabChange:  (tab: PurchaseTab)   => void
  onSalesTabChange:     (tab: SalesTab)      => void
  onCustomerTabChange:  (tab: CustomerTab)   => void
  onVendorTabChange:    (tab: VendorTab)     => void
  onCrmTabChange:       (tab: CrmTab)        => void
  onFleetTabChange:     (tab: FleetTab)      => void
  onTravelTabChange:    (tab: TravelTab)     => void
  onHrTabChange:        (tab: HrTab)         => void
  onPayTabChange:       (tab: PayTab)        => void
  onMfgTabChange:       (tab: MfgTab)        => void
  onEcomTabChange:      (tab: EcomTab)       => void
  onChatTabChange:      (tab: ChatTab)       => void
  onWaTabChange:        (tab: WaTab)         => void
  onWarehouseTabChange: (tab: WarehouseTab)  => void
  onProductTabChange:   (tab: ProductTab)    => void
  onInventoryTabChange: (tab: InventoryTab)  => void
  onReportTabChange:    (tab: ReportTab)     => void
  onGstTabChange:       (tab: GstTab)        => void
  onSettingsTabChange:  (tab: SettingsTab)   => void
  onPosViewChange:      (view: 'register' | 'config') => void

  // ── Flyout ────────────────────────────────────────────────────────────────
  openFlyoutKey: string | null
  flyoutTop:     number
  flyoutFlipped: boolean
  onFlyoutOpen:  (key: string, el: HTMLButtonElement | null) => void
  onFlyoutClose: () => void

  // ── Sidebar ───────────────────────────────────────────────────────────────
  isSidebarOpen:      boolean
  isSidebarCollapsed: boolean
  onSidebarClose:     () => void
  onSidebarToggle:    () => void
  workspaceMode:      boolean

  // ── Branding (resolved from tenant/config) ────────────────────────────────
  logoUrl?:    string
  logoText:    string
  brandName:   string

  // ── System config & notifications (read-only slice for topbar) ────────────
  sysConfig:          SystemConfig
  notifications:      Notification[]
  /** In-App notifications newer than the last visit to the Notification Centre (bell count) */
  unreadNotifications: number
  onFiscalYearChange: (fy: string) => void
  onProfileOpen:      () => void

  // ── Loading state ─────────────────────────────────────────────────────────
  dataLoading: boolean
}

const ShellContext = createContext<ShellContextValue | null>(null)

/** Shell context when available (null outside the app shell, e.g. stand-alone pages) */
export function useShellMaybe(): ShellContextValue | null {
  return useContext(ShellContext)
}

export function useShell(): ShellContextValue {
  const ctx = useContext(ShellContext)
  if (!ctx) throw new Error('useShell must be used inside ShellProvider')
  return ctx
}

export { ShellContext }
