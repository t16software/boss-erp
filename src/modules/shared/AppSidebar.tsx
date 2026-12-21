import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  BookOpen, Scale, CalendarDays, Waves,
  ReceiptText,
  UserCheck,
  Building2,
  ShoppingCart,
  Receipt,
  Package,
  Boxes,
  ShoppingBag,
  LayoutGrid,
  ChevronRight,
  X,
  BarChart2,
  ArrowLeft,
  ChevronLeft,
  ListTree, NotebookPen, FileText, Users, Layers, ClipboardList, FileQuestion, PackageCheck, FileMinus,
  FileSignature, PackageOpen, Truck, Tags, ArrowRightLeft, SlidersHorizontal, Calculator, TrendingUp,
  Landmark, Percent, Settings2, FileCheck, ArrowDownCircle, Wallet, Hash, Monitor,
  Warehouse, Map as MapIcon, LayoutPanelTop, Box, Handshake, Target, UserPlus, CalendarCheck, Radio, BarChart3, Car, Route, Plane, CarTaxiFront, TreePalm, BusFront, Wrench, Fuel, BellRing, CalendarRange, TicketPercent, Store, ScrollText, Link2, Bot, MessagesSquare, Megaphone, BellRing as BellIcon, MessageCircle as WaIcon, UsersRound, Banknote, UserCog, Factory, CalendarClock, Cog, Table2,
} from 'lucide-react'

import { MODULE_ACCENTS, SCENE_CAPTIONS } from '../workspace/workspaceTheme'
import { useTranslation } from 'react-i18next'
import { useShell } from '../../contexts/ShellContext'
import { BC_GROUPS, BC_MODULES, useBusinessControl } from './businessControl'
import type { CustomerTab, VendorTab, CrmTab, FleetTab, TravelTab, HrTab, PayTab, MfgTab, EcomTab, ChatTab, WaTab, WarehouseTab, PurchaseTab, SalesTab, ProductTab, InventoryTab, ReportTab, GstTab, LedgersTab } from '../../contexts/ShellContext'
import type { ModuleKey } from '../../types'
import { usePageAccess, SALES_TAB_PAGE, PURCHASE_TAB_PAGE, REPORT_TAB_PAGE, GST_TAB_PAGE, LEDGER_TAB_PAGE, INVENTORY_TAB_PAGE, WAREHOUSE_TAB_PAGE } from '../../services/rolePermissions'
import { VersionTag } from './WhatsNew'
import { styleOf, word, type Word } from '../../services/accountingStyle'

/** Convert hyphenated module key to camelCase nav translation key */
function navKey(key: string) {
  return key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
}

const DESKTOP_QUERY = '(min-width: 901px)'

/** Sidebar section labels per module category */
const NAV_GROUP_LABELS: Record<string, string> = { Core: 'Overview', HR: 'People' }

type FocusedItem = { label: string; isActive: boolean; enabled: boolean; action: () => void; icon?: ReactNode; heading?: string }
type SubItem = FocusedItem

const BUSINESS_KEYS: ModuleKey[] = BC_MODULES

/** Which collapsible sidebar submenu contains the given module */
function submenuKeyFor(module: ModuleKey): string | null {
  if (module === 'coa' || module === 'ledgers' || module === 'accounting-vouchers') return 'accounts'
  if (BUSINESS_KEYS.includes(module)) return 'business'
  if (['customers', 'crm', 'purchases', 'sales', 'products', 'inventory', 'reports', 'pos', 'vehicle', 'travel', 'ecommerce', 'chatbot', 'whatsapp'].includes(module)) return module
  return null
}

export function AppSidebar() {
  const {
    effectiveModule,
    effectiveModuleDef,
    moduleAccess,
    menuReady,
    enabledModules,
    onModuleChange,
    groupedModules,
    ledgerTab,
    purchaseTab,
    salesTab,
    customerTab,
    vendorTab,
    crmTab,
    onCrmTabChange,
    fleetTab,
    onFleetTabChange,
    travelTab,
    hrTab,
    payTab,
    mfgTab,
    ecomTab,
    onEcomTabChange,
    chatTab,
    onChatTabChange,
    waTab,
    onWaTabChange,
    onTravelTabChange,
    onHrTabChange,
    onPayTabChange,
    onMfgTabChange,
    warehouseTab,
    productTab,
    inventoryTab,
    onLedgerTabChange,
    onPurchaseTabChange,
    onSalesTabChange,
    onCustomerTabChange,
    onVendorTabChange,
    onWarehouseTabChange,
    onProductTabChange,
    onInventoryTabChange,
    reportTab,
    onReportTabChange,
    gstTab,
    onGstTabChange,
    posView,
    onPosViewChange,
    isSidebarOpen,
    isSidebarCollapsed,
    onSidebarClose,
    onSidebarToggle,
    logoUrl,
    logoText,
    brandName,
    workspaceMode,
    sysConfig,
    activeUser,
  } = useShell()
  // Finance & Tax → Accounting style: Tally's words for the Accounts menu
  const tallyStyle = styleOf(sysConfig) === 'tally'
  const acctWord = (w: Word, key: string) => tallyStyle ? word('tally', w) : t(key)

  const { t } = useTranslation()
  // Roles & Permissions: only the pages this role may open
  const canPage = usePageAccess()
  const CRM_SECTIONS: { tab: CrmTab; label: string; icon: ReactNode }[] = [
    { tab: 'pipeline', label: 'Pipeline', icon: <Target size={15}/> },
    { tab: 'leads', label: 'Leads', icon: <UserPlus size={15}/> },
    { tab: 'contacts', label: 'Contacts', icon: <Users size={15}/> },
    { tab: 'activities', label: 'Activities', icon: <CalendarCheck size={15}/> },
    { tab: 'capture', label: 'Lead Capture', icon: <Radio size={15}/> },
    { tab: 'reports', label: 'Reports', icon: <BarChart3 size={15}/> },
  ]
  const FLEET_SECTIONS: { tab: FleetTab; label: string; icon: ReactNode }[] = [
    { tab: 'live', label: 'Live Map', icon: <Radio size={15}/> },
    { tab: 'vehicles', label: 'Vehicles', icon: <Car size={15}/> },
    { tab: 'drivers', label: 'Drivers', icon: <Users size={15}/> },
    { tab: 'trips', label: 'Trips', icon: <Route size={15}/> },
    { tab: 'service', label: 'Maintenance', icon: <Wrench size={15}/> },
    { tab: 'expenses', label: 'Fuel & Expenses', icon: <Fuel size={15}/> },
    { tab: 'alerts', label: 'Alerts & Zones', icon: <BellRing size={15}/> },
    { tab: 'reports', label: 'Fleet Reports', icon: <BarChart3 size={15}/> },
  ]
  const CHAT_SECTIONS: { tab: ChatTab; label: string; icon: ReactNode }[] = [
    { tab: 'setup', label: 'Bot Setup', icon: <Bot size={15}/> },
    { tab: 'knowledge', label: 'Knowledge', icon: <BookOpen size={15}/> },
    { tab: 'conversations', label: 'Conversations', icon: <MessagesSquare size={15}/> },
  ]
  const WA_SECTIONS: { tab: WaTab; label: string; icon: ReactNode }[] = [
    { tab: 'inbox', label: 'Inbox', icon: <WaIcon size={15}/> },
    { tab: 'campaigns', label: 'Campaigns', icon: <Megaphone size={15}/> },
    { tab: 'templates', label: 'Templates', icon: <FileText size={15}/> },
    { tab: 'notifications', label: 'Notifications', icon: <BellIcon size={15}/> },
    { tab: 'settings', label: 'Settings', icon: <Settings2 size={15}/> },
  ]
  const ECOM_SECTIONS: { tab: EcomTab; label: string; icon: ReactNode }[] = [
    { tab: 'channels', label: 'Channels', icon: <Store size={15}/> },
    { tab: 'orders', label: 'Online Orders', icon: <ShoppingCart size={15}/> },
    { tab: 'links', label: 'Product Links', icon: <Link2 size={15}/> },
    { tab: 'log', label: 'Sync Log', icon: <ScrollText size={15}/> },
  ]
  const HR_SECTIONS: { tab: HrTab; label: string; icon: ReactNode }[] = [
    { tab: 'employees', label: 'Employees', icon: <UsersRound size={15}/> },
    { tab: 'attendance', label: 'Attendance', icon: <CalendarCheck size={15}/> },
    { tab: 'leave', label: 'Leave', icon: <Plane size={15}/> },
    { tab: 'settings', label: 'HR Settings', icon: <Settings2 size={15}/> },
  ]
  const PAY_SECTIONS: { tab: PayTab; label: string; icon: ReactNode }[] = [
    { tab: 'runs', label: 'Pay Runs', icon: <Banknote size={15}/> },
    { tab: 'statutory', label: 'PF / ESI / PT / TDS', icon: <Landmark size={15}/> },
    { tab: 'settings', label: 'Payroll Settings', icon: <Settings2 size={15}/> },
  ]
  const MFG_SECTIONS: { tab: MfgTab; label: string; icon: ReactNode }[] = [
    { tab: 'overview', label: 'Overview', icon: <Factory size={15}/> },
    { tab: 'orders', label: 'Work Orders', icon: <ClipboardList size={15}/> },
    { tab: 'boms', label: 'Bills of Materials', icon: <Layers size={15}/> },
    { tab: 'planning', label: 'Planning (MRP)', icon: <CalendarClock size={15}/> },
    { tab: 'centres', label: 'Work Centres', icon: <Cog size={15}/> },
  ]
  const TRAVEL_SECTIONS: { tab: TravelTab; label: string; icon: ReactNode }[] = [
    { tab: 'bookings', label: 'Cab Bookings', icon: <CarTaxiFront size={15}/> },
    { tab: 'tariffs', label: 'Price Plans', icon: <Tags size={15}/> },
    { tab: 'packages', label: 'Tour Packages', icon: <TreePalm size={15}/> },
    { tab: 'bus', label: 'Bus & Seats', icon: <BusFront size={15}/> },
    { tab: 'availability', label: 'Availability', icon: <CalendarRange size={15}/> },
    { tab: 'coupons', label: 'Offers & Coupons', icon: <TicketPercent size={15}/> },
  ]
  const bc = useBusinessControl()
  /** Business Control items, each group's first item carrying the group heading */
  const bcItems: SubItem[] = BC_GROUPS.flatMap(g => g.items.map((i, n) => ({
    label: i.label, icon: i.icon, heading: n === 0 ? g.label : undefined,
    isActive: bc.isActive(i), enabled: bc.isEnabled(i), action: () => bc.open(i),
  })))

  // ── Collapsible submenus: click a parent to open/close; one open at a time ──
  const activeSubmenuKey = submenuKeyFor(effectiveModule)
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(activeSubmenuKey)
  // Auto-expand the submenu that holds the current module when it changes
  useEffect(() => {
    if (activeSubmenuKey) setOpenSubmenu(activeSubmenuKey)
  }, [activeSubmenuKey])
  /**
   * After a submenu opens (0.25s animation), scroll the sidebar so the whole submenu is in view —
   * e.g. Business Control near the bottom. If it is taller than the sidebar, scroll only until its
   * own heading reaches the top, so the user still sees which menu they opened.
   */
  const revealSubmenu = (key: string) => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.setTimeout(() => {
      const wrap = document.querySelector<HTMLElement>(`[data-submenu-key="${CSS.escape(key)}"]`)
      const nav = wrap?.closest<HTMLElement>('.sidebar-nav')
      if (!wrap || !nav || !wrap.classList.contains('open')) return
      const w = wrap.getBoundingClientRect(), n = nav.getBoundingClientRect()
      const hidden = w.bottom - n.bottom + 8          // how much of the submenu is below the fold
      if (hidden <= 0) return
      const toTop = Math.max(0, w.top - n.top - 4)   // never scroll its heading out of view
      nav.scrollBy({ top: Math.min(hidden, toTop), behavior: reduced ? 'auto' : 'smooth' })
    }, reduced ? 0 : 280)
  }
  const toggleSubmenu = (key: string) => {
    const opening = openSubmenu !== key
    setOpenSubmenu(opening ? key : null)
    if (opening) revealSubmenu(key)
  }

  // Collapsed on desktop = icon rail (labels hidden). Mobile uses the slide-in drawer instead.
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia(DESKTOP_QUERY).matches)
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY)
    const onChange = () => setIsDesktop(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const isRail = isSidebarCollapsed && isDesktop

  // ── Icon rail: a submenu opens as a floating panel beside its icon (the sidebar stays collapsed) ──
  const [flyout, setFlyout] = useState<{ key: string; top: number; left: number } | null>(null)
  const flyoutRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!flyout) return
    const onDown = (e: MouseEvent) => {
      const el = e.target as Element
      if (flyoutRef.current?.contains(el) || el.closest?.(`[data-flyout-key="${flyout.key}"]`)) return
      setFlyout(null)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFlyout(null) }
    const close = () => setFlyout(null)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [flyout])
  // Keep the panel on screen when it would run past the bottom
  useLayoutEffect(() => {
    const el = flyoutRef.current
    if (!flyout || !el) return
    el.style.top = `${Math.max(8, Math.min(flyout.top, window.innerHeight - el.offsetHeight - 8))}px`
  }, [flyout])

  const renderSubmenu = (key: string, icon: ReactNode, label: string, isActive: boolean, enabled: boolean, subItems: SubItem[]) => {
    const isOpen = !isRail && openSubmenu === key
    return (
      <div key={key} className={`nav-submenu-wrap${isOpen ? ' open' : ''}`} data-submenu-key={key}>
        <button
          className={`nav-item${isActive ? ' active' : ''}${!enabled ? ' disabled' : ''}${isRail && flyout?.key === key ? ' flyout-open' : ''}`}
          disabled={!enabled}
          data-flyout-key={key}
          onClick={e => {
            if (!isRail) { toggleSubmenu(key); return }
            // In the rail, the submenu opens beside the icon; click again to close
            const r = e.currentTarget.getBoundingClientRect()
            setFlyout(f => (f?.key === key ? null : { key, top: r.top, left: r.right + 8 }))
          }}
          aria-expanded={isRail ? flyout?.key === key : isOpen}
          aria-haspopup={isRail ? 'menu' : undefined}
          title={label}
        >
          <span className="nav-icon">{icon}</span>
          <span className="nav-label">{label}</span>
          <ChevronRight size={13} className="nav-submenu-arrow"/>
        </button>
        {/* Always rendered so it can animate closed; inert keeps hidden items out of tab order */}
        <div className="nav-submenu-collapse" inert={!isOpen}>
          <div className="nav-submenu-inner">
            <div className="nav-submenu">
              {subItems.map(si => (
                <Fragment key={si.label}>
                {si.heading && <div className="nav-subgroup">{si.heading}</div>}
                <button
                  className={`nav-subitem${si.isActive ? ' active' : ''}${!si.enabled ? ' disabled' : ''}`}
                  disabled={!si.enabled}
                  onClick={si.action}
                >
                  {si.label}
                </button>
                </Fragment>
              ))}
            </div>
          </div>
        </div>
        {isRail && flyout?.key === key && createPortal(
          <div ref={flyoutRef} className="nav-rail-flyout" role="menu" aria-label={label} style={{ top: flyout.top, left: flyout.left }}>
            <div className="nav-rail-flyout-title">{label}</div>
            {subItems.map(si => (
              <Fragment key={si.label}>
                {si.heading && <div className="nav-subgroup">{si.heading}</div>}
                <button
                  role="menuitem"
                  className={`nav-subitem${si.isActive ? ' active' : ''}${!si.enabled ? ' disabled' : ''}`}
                  disabled={!si.enabled}
                  onClick={() => { setFlyout(null); si.action() }}
                >
                  {si.label}
                </button>
              </Fragment>
            ))}
          </div>,
          document.body,
        )}
      </div>
    )
  }

  /**
   * Accounts menu — the organisation's accounting style (Tenant Management → Modules) decides it.
   * BOSS: Chart of Accounts, Journal Entries (or Vouchers when installed), Statement of Accounts and the books.
   * Tally: Gateway of Tally's order — Masters, Transactions (F4–F9), Display with Profit & Loss A/c and Balance Sheet.
   * Each screen is listed once: Trial Balance replaced General Ledger, the Day Book lists every voucher.
   */
  const accountsItems = (): FocusedItem[] => {
    const ldg = moduleAccess['ledgers'] ?? false
    const book = (tab: LedgersTab, label: string, icon: ReactNode): FocusedItem[] => canPage(LEDGER_TAB_PAGE[tab])
      ? [{ icon, label, isActive: effectiveModule === 'ledgers' && ledgerTab === tab, enabled: ldg, action: () => { onModuleChange('ledgers'); onLedgerTabChange(tab) } }]
      : []
    const under = (heading: string, items: FocusedItem[]) => items.map((it, n) => n === 0 ? { ...it, heading } : it)
    const chart: FocusedItem = { icon: <ListTree size={15}/>, label: acctWord('chart', 'subNav.chartOfAccounts'), isActive: effectiveModule === 'coa', enabled: moduleAccess['coa'] ?? false, action: () => onModuleChange('coa') }
    // Vouchers extension installed: it is where every voucher is made (Journal Entries would repeat it)
    const entry: FocusedItem[] = moduleAccess['accounting-vouchers']
      ? [{ icon: <ReceiptText size={15}/>, label: tallyStyle ? 'Accounting Vouchers' : 'Vouchers', isActive: effectiveModule === 'accounting-vouchers', enabled: true, action: () => onModuleChange('accounting-vouchers') }]
      : book('journal', acctWord('journal', 'subNav.journalEntries'), <NotebookPen size={15}/>)
    if (tallyStyle) return [
      ...under('Masters', [chart]),
      ...under('Transactions · F4–F9', entry),
      ...under('Display', [
        ...book('daybook', 'Day Book', <CalendarDays size={15}/>),
        ...book('soa', 'Ledger Account', <FileText size={15}/>),
        ...book('tb', 'Trial Balance', <Scale size={15}/>),
        ...book('pl', 'Profit & Loss A/c', <TrendingUp size={15}/>),
        ...book('bs', 'Balance Sheet', <Landmark size={15}/>),
        ...book('cashflow', 'Cash Flow', <Waves size={15}/>),
        ...book('bankreco', 'Bank Reconciliation', <Landmark size={15}/>),
      ]),
    ]
    return [
      chart,
      ...entry,
      ...book('soa', t('subNav.statementOfAccounts'), <FileText size={15}/>),
      ...book('tb', t('subNav.trialBalance'), <Scale size={15}/>),
      ...book('daybook', t('subNav.dayBook'), <CalendarDays size={15}/>),
      ...book('cashflow', t('subNav.cashFlow'), <Waves size={15}/>),
      ...book('bankreco', t('subNav.bankReconciliation'), <Landmark size={15}/>),
    ]
  }

  // ── Focused sidebar: only when user entered module via workspace ──
  const ACCT_KEYS: ModuleKey[] = ['coa', 'ledgers', 'accounting-vouchers']
  const BC_KEYS:   ModuleKey[] = BC_MODULES
  // In the icon rail the focused nav keeps showing only this module's sections (as icons)
  const isFocused: boolean = workspaceMode && effectiveModule !== 'workspace'

  const focusedGroupTitle = ACCT_KEYS.includes(effectiveModule)
    ? t('nav.coa')
    : BC_KEYS.includes(effectiveModule)
      ? t('nav.businessControl')
      : effectiveModuleDef?.label ?? effectiveModuleDef?.title ?? effectiveModule

  // Same colour and icon as the module's Workspace tile
  const focusKey = ACCT_KEYS.includes(effectiveModule) ? 'coa' : BC_KEYS.includes(effectiveModule) ? '__bc__' : effectiveModule
  const focusAccent = MODULE_ACCENTS[focusKey] ?? 'var(--bp)'
  const focusIcon = BC_KEYS.includes(effectiveModule) ? <Building2 size={18}/> : (effectiveModuleDef?.icon ?? <LayoutGrid size={18}/>)

  const focusedItems: FocusedItem[] = (() => {
    if (ACCT_KEYS.includes(effectiveModule)) return accountsItems()
    if (effectiveModule === 'customers') {
      return [
        { icon: <Users size={15}/>,  label: t('nav.customers'), isActive: customerTab === 'customers', enabled: moduleAccess['customers'] ?? false, action: () => { onModuleChange('customers'); onCustomerTabChange('customers') } },
        { icon: <Layers size={15}/>, label: t('subNav.groups'),  isActive: customerTab === 'groups',    enabled: moduleAccess['customers'] ?? false, action: () => { onModuleChange('customers'); onCustomerTabChange('groups') } },
      ]
    }
    if (effectiveModule === 'whatsapp') {
      return WA_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: waTab === tab, enabled: moduleAccess['whatsapp'] ?? false, action: () => { onModuleChange('whatsapp'); onWaTabChange(tab) } }))
    }
    if (effectiveModule === 'chatbot') {
      return CHAT_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: chatTab === tab, enabled: moduleAccess['chatbot'] ?? false, action: () => { onModuleChange('chatbot'); onChatTabChange(tab) } }))
    }
    if (effectiveModule === 'ecommerce') {
      return ECOM_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: ecomTab === tab, enabled: moduleAccess['ecommerce'] ?? false, action: () => { onModuleChange('ecommerce'); onEcomTabChange(tab) } }))
    }
    if (effectiveModule === 'mrp') {
      return MFG_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: mfgTab === tab, enabled: moduleAccess['mrp'] ?? false, action: () => { onModuleChange('mrp'); onMfgTabChange(tab) } }))
    }
    if (effectiveModule === 'hrm') {
      return HR_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: hrTab === tab, enabled: moduleAccess['hrm'] ?? false, action: () => { onModuleChange('hrm'); onHrTabChange(tab) } }))
    }
    if (effectiveModule === 'payroll') {
      return PAY_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: payTab === tab, enabled: moduleAccess['payroll'] ?? false, action: () => { onModuleChange('payroll'); onPayTabChange(tab) } }))
    }
    if (effectiveModule === 'travel') {
      return TRAVEL_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: travelTab === tab, enabled: moduleAccess['travel'] ?? false, action: () => { onModuleChange('travel'); onTravelTabChange(tab) } }))
    }
    if (effectiveModule === 'vehicle') {
      return FLEET_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: fleetTab === tab, enabled: moduleAccess['vehicle'] ?? false, action: () => { onModuleChange('vehicle'); onFleetTabChange(tab) } }))
    }
    if (effectiveModule === 'crm') {
      return CRM_SECTIONS.map(({ tab, label, icon }) => ({ icon, label, isActive: crmTab === tab, enabled: moduleAccess['crm'] ?? false, action: () => { onModuleChange('crm'); onCrmTabChange(tab) } }))
    }
    if (effectiveModule === 'vendors') {
      return ([['vendors', t('nav.vendors'), <Truck key="v" size={15}/>], ['groups', t('subNav.groups'), <Layers key="g" size={15}/>]] as [VendorTab, string, ReactNode][])
        .map(([tab, label, icon]) => ({ icon, label, isActive: vendorTab === tab, enabled: moduleAccess['vendors'] ?? false, action: () => { onModuleChange('vendors'); onVendorTabChange(tab) } }))
    }
    if (effectiveModule === 'warehouse') {
      return ([['locations', 'Locations', <Warehouse key="l" size={15}/>], ['zones', 'Zones', <MapIcon key="z" size={15}/>], ['aisles', 'Aisles', <LayoutPanelTop key="a" size={15}/>],
               ['racks', 'Racks', <Layers key="r" size={15}/>], ['bins', 'Bins', <Box key="b" size={15}/>]] as [WarehouseTab, string, ReactNode][])
        .filter(([tab]) => canPage(WAREHOUSE_TAB_PAGE[tab])).map(([tab, label, icon]) => ({ icon, label, isActive: warehouseTab === tab, enabled: moduleAccess['warehouse'] ?? false, action: () => { onModuleChange('warehouse'); onWarehouseTabChange(tab) } }))
    }
    if (effectiveModule === 'purchases') {
      const labels = [t('subNav.purchaseRequest'), t('subNav.quotation'), t('subNav.purchaseOrder'), t('subNav.goodsReceivedNote'), t('subNav.invoice'), t('subNav.debitNote')]
      const tabs: PurchaseTab[] = ['request', 'quotation', 'order', 'grn', 'invoice', 'debit-note']
      const icons = [<ClipboardList size={15}/>, <FileQuestion size={15}/>, <ShoppingCart size={15}/>, <PackageCheck size={15}/>, <Receipt size={15}/>, <FileMinus size={15}/>]
      return labels.map((label, i) => ({ icon: icons[i], label, isActive: purchaseTab === tabs[i], enabled: moduleAccess['purchases'] ?? false, action: () => { onModuleChange('purchases'); onPurchaseTabChange(tabs[i]) } }))
        .filter((_, i) => canPage(PURCHASE_TAB_PAGE[tabs[i]]))
    }
    if (effectiveModule === 'sales') {
      const labels = [t('subNav.saleProposal'), t('subNav.packingList'), t('subNav.delivery'), t('subNav.invoice'), t('subNav.creditNote'), t('subNav.proforma')]
      const tabs: SalesTab[] = ['proposal', 'packing-list', 'delivery', 'invoice', 'credit-note', 'proforma']
      const icons = [<FileSignature size={15}/>, <PackageOpen size={15}/>, <Truck size={15}/>, <Receipt size={15}/>, <FileMinus size={15}/>, <FileText size={15}/>]
      return labels.map((label, i) => ({ icon: icons[i], label, isActive: salesTab === tabs[i], enabled: moduleAccess['sales'] ?? false, action: () => { onModuleChange('sales'); onSalesTabChange(tabs[i]) } }))
        .filter((_, i) => canPage(SALES_TAB_PAGE[tabs[i]]))
    }
    if (effectiveModule === 'products') {
      return [
        { icon: <Package size={15}/>, label: t('nav.products'),    isActive: productTab === 'products', enabled: moduleAccess['products'] ?? false, action: () => { onModuleChange('products'); onProductTabChange('products') } },
        { icon: <Tags size={15}/>,    label: t('subNav.category'), isActive: productTab === 'category', enabled: moduleAccess['products'] ?? false, action: () => { onModuleChange('products'); onProductTabChange('category') } },
      ]
    }
    if (effectiveModule === 'inventory') {
      const labels = [t('subNav.stocks'), t('subNav.movements'), t('subNav.adjustments'), t('subNav.valuation')]
      const tabs: InventoryTab[] = ['stocks', 'movements', 'adjustments', 'valuation']
      const icons = [<Boxes size={15}/>, <ArrowRightLeft size={15}/>, <SlidersHorizontal size={15}/>, <Calculator size={15}/>]
      return labels.map((label, i) => ({ icon: icons[i], label, isActive: inventoryTab === tabs[i], enabled: moduleAccess['inventory'] ?? false, action: () => { onModuleChange('inventory'); onInventoryTabChange(tabs[i]) } }))
        .filter((_, i) => canPage(INVENTORY_TAB_PAGE[tabs[i]]))
    }
    if (effectiveModule === 'reports') {
      const labels = [t('nav.sales'), t('nav.purchases'), t('nav.inventory'), t('subNav.finance'), t('nav.customers'), t('nav.vendors'), t('nav.gst'), 'Data explorer']
      const tabs: ReportTab[] = ['sales', 'purchases', 'inventory', 'finance', 'customers', 'vendors', 'gst', 'explorer']
      const icons = [<TrendingUp size={15}/>, <ShoppingCart size={15}/>, <Boxes size={15}/>, <Landmark size={15}/>, <Users size={15}/>, <Truck size={15}/>, <Percent size={15}/>, <Table2 size={15}/>]
      return labels.map((label, i) => ({ icon: icons[i], label, isActive: reportTab === tabs[i], enabled: moduleAccess['reports'] ?? false, action: () => { onModuleChange('reports'); onReportTabChange(tabs[i]) } }))
        .filter((_, i) => canPage(REPORT_TAB_PAGE[tabs[i]]))
    }
    if (effectiveModule === 'gst') {
      const items: { label: string; tab: GstTab; icon: ReactNode }[] = [
        { label: 'Overview',              tab: 'overview', icon: <BarChart2 size={15}/> },
        { label: 'GSTR-1',                tab: 'gstr1',    icon: <FileText size={15}/> },
        { label: 'GSTR-3B',               tab: 'gstr3b',   icon: <FileCheck size={15}/> },
        { label: 'Purchases & 2B',        tab: 'gstr2',    icon: <ArrowDownCircle size={15}/> },
        { label: 'ITC Ledger',            tab: 'itc',      icon: <Wallet size={15}/> },
        { label: 'HSN / Rates',           tab: 'hsn',      icon: <Hash size={15}/> },
        { label: 'E-way Bill',            tab: 'ewb',      icon: <Truck size={15}/> },
        { label: 'Rate Slabs',            tab: 'slabs',    icon: <Tags size={15}/> },
        { label: t('subNav.gstSettings'), tab: 'settings', icon: <Settings2 size={15}/> },
      ]
      return items.filter(({ tab }) => canPage(GST_TAB_PAGE[tab])).map(({ label, tab, icon }) => ({ icon, label, isActive: gstTab === tab, enabled: moduleAccess['gst'] ?? false, action: () => { onModuleChange('gst'); onGstTabChange(tab) } }))
    }
    if (effectiveModule === 'pos') {
      return [
        // The register opens in this tab (no separate window)
        { icon: <Monitor size={15}/>,   label: t('subNav.openRegister'), isActive: effectiveModule === 'pos' && posView === 'register', enabled: moduleAccess['pos'] ?? false, action: () => { onModuleChange('pos'); onPosViewChange('register') } },
        { icon: <Settings2 size={15}/>, label: t('subNav.posConfig'),    isActive: effectiveModule === 'pos' && posView === 'config',   enabled: moduleAccess['pos'] ?? false, action: () => { onModuleChange('pos'); onPosViewChange('config') } },
      ]
    }
    if (BC_KEYS.includes(effectiveModule)) return bcItems
    return []
  })()

  return (
    <>
    {/* Desktop collapse toggle — sits on the sidebar's right edge (outside the aside, which clips overflow) */}
    {isDesktop && (
      <button
        className="sidebar-edge-toggle"
        onClick={() => { setFlyout(null); onSidebarToggle() }}
        title={isRail ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-label={isRail ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!isRail}
      >
        {isRail ? <ChevronRight size={14}/> : <ChevronLeft size={14}/>}
      </button>
    )}
    <aside className={isSidebarOpen ? 'sidebar open' : 'sidebar'}>
      <div className={`sidebar-brand${logoUrl ? ' has-logo' : ''}`}>
        {logoUrl
          ? <img src={logoUrl} className="sidebar-logo-img" alt={brandName} title={brandName} />
          : <span className="sidebar-logo">{logoText.slice(0, 2)}</span>}
        <button className="sidebar-close-btn" onClick={onSidebarClose} aria-label="Close menu"><X size={16}/></button>
      </div>

      {/* ── Focused module nav ── */}
      {isFocused && (
        <nav className="sidebar-nav sidebar-focused" style={{ '--focus-accent': focusAccent } as React.CSSProperties}>
          <button className="sidebar-back-btn" onClick={() => onModuleChange('workspace')} title={t('topbar.workspace')}>
            <ArrowLeft size={14}/> <span>{t('topbar.workspace')}</span>
          </button>
          <div className="sidebar-module-card" title={focusedGroupTitle}>
            <span className="sidebar-module-icon">{focusIcon}</span>
            <span className="sidebar-module-text">
              <span className="sidebar-module-title">{focusedGroupTitle}</span>
              {SCENE_CAPTIONS[focusKey] && <span className="sidebar-module-caption">{SCENE_CAPTIONS[focusKey]}</span>}
            </span>
          </div>
          <div className="nav-group sidebar-focus-list">
            {(focusedItems.length > 0 ? focusedItems : [{ label: focusedGroupTitle, isActive: true, enabled: true, action: () => onModuleChange(effectiveModule), icon: focusIcon } as FocusedItem]).map(item => (
              <Fragment key={item.label}>
              {item.heading && <div className="sidebar-focus-group">{item.heading}</div>}
              <button
                className={`sidebar-focus-item${item.isActive ? ' active' : ''}${!item.enabled ? ' disabled' : ''}`}
                onClick={item.action}
                disabled={!item.enabled}
                title={item.label}
              >
                <span className="sidebar-focus-icon">{item.icon ?? <ChevronRight size={14}/>}</span>
                <span className="sidebar-focus-label">{item.label}</span>
              </button>
              </Fragment>
            ))}
          </div>
        </nav>
      )}

      {/* ── First visit, menu data still loading: placeholder rows instead of a half-built menu ── */}
      {!isFocused && !menuReady && (
        <nav className="sidebar-nav sidebar-nav-loading" aria-busy="true" aria-label="Loading menu">
          {[0, 1, 2].map(g => (
            <div key={g} className="nav-group">
              <span className="sb-skel sb-skel-head"/>
              {Array.from({ length: g === 0 ? 4 : 3 }, (_, i) => <span key={i} className="sb-skel sb-skel-row"/>)}
            </div>
          ))}
        </nav>
      )}

      {/* ── Full module nav (dashboard / workspace) ── */}
      {!isFocused && menuReady && (
      <nav className="sidebar-nav">
        {groupedModules.map(({ cat, items }) => {
          const rendered = items.map(item => {
              // Not installed / switched off for this organisation: no menu at all (core modules are on by default)
              if (!enabledModules[item.key]) return null
              // -- Accounts submenu: COA + all Ledger tabs ------------------
              if (item.key === 'coa') {
                const coaEnabled = moduleAccess['coa']
                const ldgEnabled = moduleAccess['ledgers']
                const vchEnabled = !!moduleAccess['accounting-vouchers']
                return renderSubmenu('accounts', <BookOpen size={18}/>, t('nav.coa'),
                  effectiveModule === 'coa' || effectiveModule === 'ledgers' || effectiveModule === 'accounting-vouchers', coaEnabled || ldgEnabled || vchEnabled, [
                    ...accountsItems(),
                  ])
              }
              // -- Customers submenu: Customers + Groups --------------------
              if (item.key === 'customers') {
                const cActive  = effectiveModule === 'customers'
                const cEnabled = moduleAccess['customers']
                const tabs: { label: string; tab: CustomerTab }[] = [
                  { label: t('nav.customers'), tab: 'customers' },
                  { label: t('subNav.groups'), tab: 'groups' },
                ]
                return renderSubmenu('customers', <UserCheck size={18}/>, t('nav.customers'), cActive, cEnabled,
                  tabs.map(fi => ({ label: fi.label, enabled: cEnabled, isActive: cActive && customerTab === fi.tab, action: () => { onModuleChange('customers'); onCustomerTabChange(fi.tab) } })))
              }
              // -- CRM submenu: Pipeline · Leads · Contacts · Activities -------
              if (item.key === 'crm') {
                const cActive  = effectiveModule === 'crm'
                const cEnabled = moduleAccess['crm']
                return renderSubmenu('crm', <Handshake size={18}/>, 'CRM', cActive, cEnabled,
                  CRM_SECTIONS.map(fi => ({ label: fi.label, enabled: cEnabled, isActive: cActive && crmTab === fi.tab, action: () => { onModuleChange('crm'); onCrmTabChange(fi.tab) } })))
              }
              // -- WhatsApp submenu ------------------------------------------
              if (item.key === 'whatsapp') {
                const wActive  = effectiveModule === 'whatsapp'
                const wEnabled = moduleAccess['whatsapp']
                return renderSubmenu('whatsapp', <WaIcon size={18}/>, 'WhatsApp', wActive, wEnabled,
                  WA_SECTIONS.map(fi => ({ label: fi.label, enabled: wEnabled, isActive: wActive && waTab === fi.tab, action: () => { onModuleChange('whatsapp'); onWaTabChange(fi.tab) } })))
              }
              // -- AI Chatbot submenu ----------------------------------------
              if (item.key === 'chatbot') {
                const aActive  = effectiveModule === 'chatbot'
                const aEnabled = moduleAccess['chatbot']
                return renderSubmenu('chatbot', <Bot size={18}/>, 'AI Chatbot', aActive, aEnabled,
                  CHAT_SECTIONS.map(fi => ({ label: fi.label, enabled: aEnabled, isActive: aActive && chatTab === fi.tab, action: () => { onModuleChange('chatbot'); onChatTabChange(fi.tab) } })))
              }
              // -- E-Commerce submenu ----------------------------------------
              if (item.key === 'ecommerce') {
                const eActive  = effectiveModule === 'ecommerce'
                const eEnabled = moduleAccess['ecommerce']
                return renderSubmenu('ecommerce', <ShoppingCart size={18}/>, 'E-Commerce', eActive, eEnabled,
                  ECOM_SECTIONS.map(fi => ({ label: fi.label, enabled: eEnabled, isActive: eActive && ecomTab === fi.tab, action: () => { onModuleChange('ecommerce'); onEcomTabChange(fi.tab) } })))
              }
              // -- Manufacturing submenu --------------------------------------
              if (item.key === 'mrp') {
                const mActive = effectiveModule === 'mrp', mEnabled = moduleAccess['mrp']
                return renderSubmenu('mrp', <Factory size={18}/>, 'Manufacturing', mActive, mEnabled,
                  MFG_SECTIONS.map(fi => ({ label: fi.label, enabled: mEnabled, isActive: mActive && mfgTab === fi.tab, action: () => { onModuleChange('mrp'); onMfgTabChange(fi.tab) } })))
              }
              // -- HRMS / Payroll submenus -----------------------------------
              if (item.key === 'hrm') {
                const hActive = effectiveModule === 'hrm', hEnabled = moduleAccess['hrm']
                return renderSubmenu('hrm', <UserCog size={18}/>, 'HRMS', hActive, hEnabled,
                  HR_SECTIONS.map(fi => ({ label: fi.label, enabled: hEnabled, isActive: hActive && hrTab === fi.tab, action: () => { onModuleChange('hrm'); onHrTabChange(fi.tab) } })))
              }
              if (item.key === 'payroll') {
                const pActive = effectiveModule === 'payroll', pEnabled = moduleAccess['payroll']
                return renderSubmenu('payroll', <Wallet size={18}/>, 'Payroll', pActive, pEnabled,
                  PAY_SECTIONS.map(fi => ({ label: fi.label, enabled: pEnabled, isActive: pActive && payTab === fi.tab, action: () => { onModuleChange('payroll'); onPayTabChange(fi.tab) } })))
              }
              // -- Tours & Travel submenu ------------------------------------
              if (item.key === 'travel') {
                const tActive  = effectiveModule === 'travel'
                const tEnabled = moduleAccess['travel']
                return renderSubmenu('travel', <Plane size={18}/>, 'Tours & Travel', tActive, tEnabled,
                  TRAVEL_SECTIONS.map(fi => ({ label: fi.label, enabled: tEnabled, isActive: tActive && travelTab === fi.tab, action: () => { onModuleChange('travel'); onTravelTabChange(fi.tab) } })))
              }
              // -- Fleet submenu: Live Map · Vehicles · Drivers · Trips ------
              if (item.key === 'vehicle') {
                const fActive  = effectiveModule === 'vehicle'
                const fEnabled = moduleAccess['vehicle']
                return renderSubmenu('vehicle', <Car size={18}/>, t('nav.vehicle'), fActive, fEnabled,
                  FLEET_SECTIONS.map(fi => ({ label: fi.label, enabled: fEnabled, isActive: fActive && fleetTab === fi.tab, action: () => { onModuleChange('vehicle'); onFleetTabChange(fi.tab) } })))
              }
              // -- Vendors submenu: Vendors + Groups (same as Customers) ---
              if (item.key === 'vendors') {
                const vActive  = effectiveModule === 'vendors'
                const vEnabled = moduleAccess['vendors']
                const tabs: { label: string; tab: VendorTab }[] = [
                  { label: t('nav.vendors'),   tab: 'vendors' },
                  { label: t('subNav.groups'), tab: 'groups' },
                ]
                return renderSubmenu('vendors', <Truck size={18}/>, t('nav.vendors'), vActive, vEnabled,
                  tabs.map(fi => ({ label: fi.label, enabled: vEnabled, isActive: vActive && vendorTab === fi.tab, action: () => { onModuleChange('vendors'); onVendorTabChange(fi.tab) } })))
              }
              // Skip ledgers and vouchers – merged into Accounts submenu
              if (item.key === 'ledgers' || item.key === 'accounting-vouchers') return null
              // Skip purchase-flow / sales-flow – merged into Purchases/Sales submenus
              if (item.key === 'purchase-flow' || item.key === 'sales-flow') return null
              // Skip extensions when marketplace sidebar is disabled globally
              if (item.key === 'extensions' && sysConfig.showExtensionsMenu === false) return null
              // Skip config – moved to topbar
              if (item.key === 'config') return null
              // Skip notifications – moved to topbar bell
              if (item.key === 'notifications') return null
              // -- Business Control submenu: organisation, people, preferences, documents, subscription
              if (item.key === 'branch') {
                return renderSubmenu('business', <Building2 size={18}/>, t('nav.businessControl'), BUSINESS_KEYS.includes(effectiveModule),
                  bcItems.some(i => i.enabled), bcItems)
              }
              if (item.key === 'users' || item.key === 'roles' || item.key === 'activity-log' || item.key === 'departments' || item.key === 'localization' || item.key === 'email' || item.key === 'templates') return null
              // -- Purchases submenu ---------------------------------------
              if (item.key === 'purchases') {
                const pActive  = effectiveModule === 'purchases'
                const pEnabled = moduleAccess['purchases']
                const tabs: { label: string; tab: PurchaseTab }[] = [
                  { label: t('subNav.purchaseRequest'),   tab: 'request' },
                  { label: t('subNav.quotation'),         tab: 'quotation' },
                  { label: t('subNav.purchaseOrder'),     tab: 'order' },
                  { label: t('subNav.goodsReceivedNote'), tab: 'grn' },
                  { label: t('subNav.invoice'),           tab: 'invoice' },
                  { label: t('subNav.debitNote'),         tab: 'debit-note' },
                ]
                return renderSubmenu('purchases', <ShoppingCart size={18}/>, t('nav.purchases'), pActive, pEnabled,
                  tabs.filter(fi => canPage(PURCHASE_TAB_PAGE[fi.tab])).map(fi => ({ label: fi.label, enabled: pEnabled, isActive: pActive && purchaseTab === fi.tab, action: () => { onModuleChange('purchases'); onPurchaseTabChange(fi.tab) } })))
              }
              // -- Sales submenu -------------------------------------------
              if (item.key === 'sales') {
                const sActive  = effectiveModule === 'sales'
                const sEnabled = moduleAccess['sales']
                const tabs: { label: string; tab: SalesTab }[] = [
                  { label: t('subNav.saleProposal'), tab: 'proposal' },
                  { label: t('subNav.packingList'),  tab: 'packing-list' },
                  { label: t('subNav.delivery'),     tab: 'delivery' },
                  { label: t('subNav.invoice'),      tab: 'invoice' },
                  { label: t('subNav.creditNote'),   tab: 'credit-note' },
                  { label: t('subNav.proforma'),     tab: 'proforma' },
                ]
                return renderSubmenu('sales', <Receipt size={18}/>, t('nav.sales'), sActive, sEnabled,
                  tabs.filter(fi => canPage(SALES_TAB_PAGE[fi.tab])).map(fi => ({ label: fi.label, enabled: sEnabled, isActive: sActive && salesTab === fi.tab, action: () => { onModuleChange('sales'); onSalesTabChange(fi.tab) } })))
              }
              // -- Products submenu ----------------------------------------
              if (item.key === 'products') {
                const pActive  = effectiveModule === 'products'
                const pEnabled = moduleAccess['products']
                const tabs: { label: string; tab: ProductTab }[] = [
                  { label: t('nav.products'),    tab: 'products' },
                  { label: t('subNav.category'), tab: 'category' },
                ]
                return renderSubmenu('products', <Package size={18}/>, t('nav.products'), pActive, pEnabled,
                  tabs.map(fi => ({ label: fi.label, enabled: pEnabled, isActive: pActive && productTab === fi.tab, action: () => { onModuleChange('products'); onProductTabChange(fi.tab) } })))
              }
              // -- Inventory submenu ---------------------------------------
              if (item.key === 'inventory') {
                const iActive  = effectiveModule === 'inventory'
                const iEnabled = moduleAccess['inventory']
                const tabs: { label: string; tab: InventoryTab }[] = [
                  { label: t('subNav.stocks'),      tab: 'stocks' },
                  { label: t('subNav.movements'),   tab: 'movements' },
                  { label: t('subNav.adjustments'), tab: 'adjustments' },
                  { label: t('subNav.valuation'),   tab: 'valuation' },
                ]
                return renderSubmenu('inventory', <Boxes size={18}/>, t('nav.inventory'), iActive, iEnabled,
                  tabs.filter(fi => canPage(INVENTORY_TAB_PAGE[fi.tab])).map(fi => ({ label: fi.label, enabled: iEnabled, isActive: iActive && inventoryTab === fi.tab, action: () => { onModuleChange('inventory'); onInventoryTabChange(fi.tab) } })))
              }
              // -- Warehouse submenu: Locations / Zones / Aisles / Racks / Bins
              if (item.key === 'warehouse') {
                const wActive  = effectiveModule === 'warehouse'
                const wEnabled = moduleAccess['warehouse']
                const tabs: { label: string; tab: WarehouseTab }[] = [
                  { label: 'Locations', tab: 'locations' }, { label: 'Zones', tab: 'zones' }, { label: 'Aisles', tab: 'aisles' },
                  { label: 'Racks', tab: 'racks' }, { label: 'Bins', tab: 'bins' },
                ]
                return renderSubmenu('warehouse', item.icon, t('nav.warehouse', item.label), wActive, wEnabled,
                  tabs.filter(fi => canPage(WAREHOUSE_TAB_PAGE[fi.tab])).map(fi => ({ label: fi.label, enabled: wEnabled, isActive: wActive && warehouseTab === fi.tab, action: () => { onModuleChange('warehouse'); onWarehouseTabChange(fi.tab) } })))
              }
              // -- GST submenu: every GST section -------------------------
              if (item.key === 'gst') {
                const gActive  = effectiveModule === 'gst'
                const gEnabled = moduleAccess['gst']
                const tabs: { label: string; tab: GstTab }[] = [
                  { label: 'Overview', tab: 'overview' }, { label: 'GSTR-1', tab: 'gstr1' }, { label: 'GSTR-3B', tab: 'gstr3b' },
                  { label: 'Purchases & 2B', tab: 'gstr2' }, { label: 'ITC Ledger', tab: 'itc' }, { label: 'HSN / Rates', tab: 'hsn' },
                  { label: 'E-way Bill', tab: 'ewb' }, { label: 'Rate Slabs', tab: 'slabs' }, { label: t('subNav.gstSettings'), tab: 'settings' },
                ]
                return renderSubmenu('gst', item.icon, t('nav.gst', item.label), gActive, gEnabled,
                  tabs.filter(fi => canPage(GST_TAB_PAGE[fi.tab])).map(fi => ({ label: fi.label, enabled: gEnabled, isActive: gActive && gstTab === fi.tab, action: () => { onModuleChange('gst'); onGstTabChange(fi.tab) } })))
              }
              // -- Reports submenu -----------------------------------------
              if (item.key === 'reports') {
                const rActive  = effectiveModule === 'reports'
                const rEnabled = moduleAccess['reports']
                const tabs: { label: string; tab: ReportTab }[] = [
                  { label: t('nav.sales'),      tab: 'sales'     },
                  { label: t('nav.purchases'),  tab: 'purchases' },
                  { label: t('nav.inventory'),  tab: 'inventory' },
                  { label: t('subNav.finance'), tab: 'finance'   },
                  { label: t('nav.customers'),  tab: 'customers' },
                  { label: t('nav.vendors'),    tab: 'vendors'   },
                  { label: 'Data explorer',     tab: 'explorer'  },
                ]
                return renderSubmenu('reports', <BarChart2 size={18}/>, t('nav.reports'), rActive, rEnabled,
                  tabs.filter(fi => canPage(REPORT_TAB_PAGE[fi.tab])).map(fi => ({ label: fi.label, enabled: rEnabled, isActive: rActive && reportTab === fi.tab, action: () => { onModuleChange('reports'); onReportTabChange(fi.tab) } })))
              }
              // -- POS submenu: Register (in this tab) + Config ----------
              if (item.key === 'pos') {
                const posEnabled = moduleAccess['pos']
                return renderSubmenu('pos', <ShoppingBag size={18}/>, t('nav.pos'), effectiveModule === 'pos', posEnabled, [
                  { label: t('subNav.openRegister'), enabled: posEnabled, isActive: effectiveModule === 'pos' && posView === 'register', action: () => { onModuleChange('pos'); onPosViewChange('register') } },
                  { label: t('subNav.posConfig'),    enabled: posEnabled, isActive: effectiveModule === 'pos' && posView === 'config', action: () => { onModuleChange('pos'); onPosViewChange('config') } },
                ])
              }
              return (
                <div key={item.key}>
                  <button
                    className={`nav-item${effectiveModule === item.key ? ' active' : ''}${!moduleAccess[item.key] ? ' disabled' : ''}`}
                    onClick={() => onModuleChange(item.key)}
                    disabled={!moduleAccess[item.key]}
                    title={item.label}
                  >
                    <span className="nav-icon">{item.icon}</span>
                    <span className="nav-label">{t('nav.' + navKey(item.key), { defaultValue: item.label })}</span>
                  </button>
                </div>
              )
            }).filter(Boolean)
          if (rendered.length === 0) return null
          return (
            <div key={cat} className="nav-group">
              {/* Section label ("• SALES") — only for groups with several entries, hidden in the icon rail */}
              {!isRail && rendered.length > 1 && (
                <div className="nav-group-label">{t(`navGroup.${cat}`, { defaultValue: NAV_GROUP_LABELS[cat] ?? cat })}</div>
              )}
              {rendered}
            </div>
          )
        })}
      </nav>
      )}

      {/* -- Sidebar Footer: Extensions (the marketplace is the platform's — Super Admin only) -- */}
      {sysConfig.showExtensionsMenu !== false && (activeUser?.role === 'Super Admin' || !!activeUser?.support) && (
      <div className="sidebar-footer">
        <button className="sidebar-ext-launch-btn" onClick={() => window.open('/extensions', '_blank', 'noopener')} title={t('common.extensionsMarketplace')}>
          <LayoutGrid size={15} style={{ flexShrink: 0 }}/> <span className="nav-label">{t('common.marketplace')}</span>
        </button>
      </div>
      )}
      <div className="sidebar-version"><VersionTag prefix="BOSS " icon/></div>
    </aside>
    </>
  )
}
