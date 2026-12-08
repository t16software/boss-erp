import { Fragment, useEffect, useState, type ReactNode } from 'react'
import {
  BookOpen,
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
  Warehouse, Map as MapIcon, LayoutPanelTop, Box, Handshake, Target, UserPlus, CalendarCheck, Radio, BarChart3,
} from 'lucide-react'

/** POS opens in its own window sized to the screen (a fixed 1280×800 window is cut off on laptops) */
function openPosWindow() {
  const w = Math.max(800, window.screen.availWidth || 1280), h = Math.max(600, window.screen.availHeight || 800)
  const win = window.open('/pos', 'pos-register', `popup,width=${w},height=${h},left=0,top=0`)
  if (win) win.focus()
  else window.location.assign('/pos')   // popups blocked → open POS in this tab instead
}
import { MODULE_ACCENTS, SCENE_CAPTIONS } from '../workspace/workspaceTheme'
import { useTranslation } from 'react-i18next'
import { useShell } from '../../contexts/ShellContext'
import { BC_GROUPS, BC_MODULES, useBusinessControl } from './businessControl'
import type { CustomerTab, VendorTab, CrmTab, WarehouseTab, PurchaseTab, SalesTab, ProductTab, InventoryTab, ReportTab, GstTab } from '../../contexts/ShellContext'
import type { ModuleKey } from '../../types'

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
  if (module === 'coa' || module === 'ledgers') return 'accounts'
  if (BUSINESS_KEYS.includes(module)) return 'business'
  if (['customers', 'crm', 'purchases', 'sales', 'products', 'inventory', 'reports', 'pos'].includes(module)) return module
  return null
}

export function AppSidebar() {
  const {
    effectiveModule,
    effectiveModuleDef,
    moduleAccess,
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
  } = useShell()

  const { t } = useTranslation()
  const CRM_SECTIONS: { tab: CrmTab; label: string; icon: ReactNode }[] = [
    { tab: 'pipeline', label: 'Pipeline', icon: <Target size={15}/> },
    { tab: 'leads', label: 'Leads', icon: <UserPlus size={15}/> },
    { tab: 'contacts', label: 'Contacts', icon: <Users size={15}/> },
    { tab: 'activities', label: 'Activities', icon: <CalendarCheck size={15}/> },
    { tab: 'capture', label: 'Lead Capture', icon: <Radio size={15}/> },
    { tab: 'reports', label: 'Reports', icon: <BarChart3 size={15}/> },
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
  const toggleSubmenu = (key: string) => setOpenSubmenu(prev => (prev === key ? null : key))

  // Collapsed on desktop = icon rail (labels hidden). Mobile uses the slide-in drawer instead.
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia(DESKTOP_QUERY).matches)
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY)
    const onChange = () => setIsDesktop(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const isRail = isSidebarCollapsed && isDesktop

  const renderSubmenu = (key: string, icon: ReactNode, label: string, isActive: boolean, enabled: boolean, subItems: SubItem[]) => {
    const isOpen = !isRail && openSubmenu === key
    return (
      <div key={key} className={`nav-submenu-wrap${isOpen ? ' open' : ''}`}>
        <button
          className={`nav-item${isActive ? ' active' : ''}${!enabled ? ' disabled' : ''}`}
          disabled={!enabled}
          onClick={() => {
            // In the rail, a submenu icon expands the sidebar with that submenu open
            if (isRail) { setOpenSubmenu(key); onSidebarToggle() }
            else toggleSubmenu(key)
          }}
          aria-expanded={isOpen}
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
      </div>
    )
  }

  // ── Focused sidebar: only when user entered module via workspace ──
  const ACCT_KEYS: ModuleKey[] = ['coa', 'ledgers']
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
    if (ACCT_KEYS.includes(effectiveModule)) {
      return [
        { icon: <ListTree size={15}/>,    label: t('subNav.chartOfAccounts'),    isActive: effectiveModule === 'coa',                                 enabled: moduleAccess['coa']     ?? false, action: () => onModuleChange('coa') },
        { icon: <NotebookPen size={15}/>, label: t('subNav.journalEntries'),      isActive: effectiveModule === 'ledgers' && ledgerTab === 'journal', enabled: moduleAccess['ledgers'] ?? false, action: () => { onModuleChange('ledgers'); onLedgerTabChange('journal') } },
        { icon: <BookOpen size={15}/>,    label: t('subNav.generalLedger'),       isActive: effectiveModule === 'ledgers' && ledgerTab === 'gl',      enabled: moduleAccess['ledgers'] ?? false, action: () => { onModuleChange('ledgers'); onLedgerTabChange('gl') } },
        { icon: <FileText size={15}/>,    label: t('subNav.statementOfAccounts'), isActive: effectiveModule === 'ledgers' && ledgerTab === 'soa',     enabled: moduleAccess['ledgers'] ?? false, action: () => { onModuleChange('ledgers'); onLedgerTabChange('soa') } },
      ]
    }
    if (effectiveModule === 'customers') {
      return [
        { icon: <Users size={15}/>,  label: t('nav.customers'), isActive: customerTab === 'customers', enabled: moduleAccess['customers'] ?? false, action: () => { onModuleChange('customers'); onCustomerTabChange('customers') } },
        { icon: <Layers size={15}/>, label: t('subNav.groups'),  isActive: customerTab === 'groups',    enabled: moduleAccess['customers'] ?? false, action: () => { onModuleChange('customers'); onCustomerTabChange('groups') } },
      ]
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
        .map(([tab, label, icon]) => ({ icon, label, isActive: warehouseTab === tab, enabled: moduleAccess['warehouse'] ?? false, action: () => { onModuleChange('warehouse'); onWarehouseTabChange(tab) } }))
    }
    if (effectiveModule === 'purchases') {
      const labels = [t('subNav.purchaseRequest'), t('subNav.quotation'), t('subNav.purchaseOrder'), t('subNav.goodsReceivedNote'), t('subNav.invoice'), t('subNav.debitNote')]
      const tabs: PurchaseTab[] = ['request', 'quotation', 'order', 'grn', 'invoice', 'debit-note']
      const icons = [<ClipboardList size={15}/>, <FileQuestion size={15}/>, <ShoppingCart size={15}/>, <PackageCheck size={15}/>, <Receipt size={15}/>, <FileMinus size={15}/>]
      return labels.map((label, i) => ({ icon: icons[i], label, isActive: purchaseTab === tabs[i], enabled: moduleAccess['purchases'] ?? false, action: () => { onModuleChange('purchases'); onPurchaseTabChange(tabs[i]) } }))
    }
    if (effectiveModule === 'sales') {
      const labels = [t('subNav.saleProposal'), t('subNav.packingList'), t('subNav.delivery'), t('subNav.invoice'), t('subNav.creditNote'), t('subNav.proforma')]
      const tabs: SalesTab[] = ['proposal', 'packing-list', 'delivery', 'invoice', 'credit-note', 'proforma']
      const icons = [<FileSignature size={15}/>, <PackageOpen size={15}/>, <Truck size={15}/>, <Receipt size={15}/>, <FileMinus size={15}/>, <FileText size={15}/>]
      return labels.map((label, i) => ({ icon: icons[i], label, isActive: salesTab === tabs[i], enabled: moduleAccess['sales'] ?? false, action: () => { onModuleChange('sales'); onSalesTabChange(tabs[i]) } }))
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
    }
    if (effectiveModule === 'reports') {
      const labels = [t('nav.sales'), t('nav.purchases'), t('nav.inventory'), t('subNav.finance'), t('nav.customers'), t('nav.vendors'), t('nav.gst')]
      const tabs: ReportTab[] = ['sales', 'purchases', 'inventory', 'finance', 'customers', 'vendors', 'gst']
      const icons = [<TrendingUp size={15}/>, <ShoppingCart size={15}/>, <Boxes size={15}/>, <Landmark size={15}/>, <Users size={15}/>, <Truck size={15}/>, <Percent size={15}/>]
      return labels.map((label, i) => ({ icon: icons[i], label, isActive: reportTab === tabs[i], enabled: moduleAccess['reports'] ?? false, action: () => { onModuleChange('reports'); onReportTabChange(tabs[i]) } }))
    }
    if (effectiveModule === 'gst') {
      const items: { label: string; tab: GstTab; icon: ReactNode }[] = [
        { label: t('subNav.gstSettings'), tab: 'settings', icon: <Settings2 size={15}/> },
        { label: 'Rate Slabs',            tab: 'slabs',    icon: <Tags size={15}/> },
        { label: t('subNav.gstReport'),   tab: 'report',   icon: <BarChart2 size={15}/> },
        { label: 'GSTR-1',                tab: 'gstr1',    icon: <FileText size={15}/> },
        { label: 'GSTR-3B',               tab: 'gstr3b',   icon: <FileCheck size={15}/> },
        { label: 'GSTR-2 / ITC',          tab: 'gstr2',    icon: <ArrowDownCircle size={15}/> },
        { label: 'ITC Tracker',           tab: 'itc',      icon: <Wallet size={15}/> },
        { label: 'HSN / Rates',           tab: 'hsn',      icon: <Hash size={15}/> },
        { label: 'E-way Bill',            tab: 'ewb',      icon: <Truck size={15}/> },
      ]
      return items.map(({ label, tab, icon }) => ({ icon, label, isActive: gstTab === tab, enabled: moduleAccess['gst'] ?? false, action: () => { onModuleChange('gst'); onGstTabChange(tab) } }))
    }
    if (effectiveModule === 'pos') {
      return [
        { icon: <Monitor size={15}/>,   label: t('subNav.openRegister'), isActive: false,                    enabled: moduleAccess['pos'] ?? false, action: () => openPosWindow() },
        { icon: <Settings2 size={15}/>, label: t('subNav.posConfig'),    isActive: effectiveModule === 'pos', enabled: moduleAccess['pos'] ?? false, action: () => { onModuleChange('pos'); onPosViewChange('config') } },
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
        onClick={onSidebarToggle}
        title={isRail ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-label={isRail ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!isRail}
      >
        {isRail ? <ChevronRight size={14}/> : <ChevronLeft size={14}/>}
      </button>
    )}
    <aside className={isSidebarOpen ? 'sidebar open' : 'sidebar'}>
      <div className="sidebar-brand">
        {logoUrl
          ? <img src={logoUrl} className="sidebar-logo-img" alt={brandName} />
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

      {/* ── Full module nav (dashboard / workspace) ── */}
      {!isFocused && (
      <nav className="sidebar-nav">
        {groupedModules.map(({ cat, items }) => {
          const rendered = items.map(item => {
              // -- Accounts submenu: COA + all Ledger tabs ------------------
              if (item.key === 'coa') {
                const coaEnabled = moduleAccess['coa']
                const ldgEnabled = moduleAccess['ledgers']
                return renderSubmenu('accounts', <BookOpen size={18}/>, t('nav.coa'),
                  effectiveModule === 'coa' || effectiveModule === 'ledgers', coaEnabled || ldgEnabled, [
                    { label: t('subNav.chartOfAccounts'),     enabled: coaEnabled, isActive: effectiveModule === 'coa', action: () => onModuleChange('coa') },
                    { label: t('subNav.journalEntries'),      enabled: ldgEnabled, isActive: effectiveModule === 'ledgers' && ledgerTab === 'journal', action: () => { onModuleChange('ledgers'); onLedgerTabChange('journal') } },
                    { label: t('subNav.generalLedger'),       enabled: ldgEnabled, isActive: effectiveModule === 'ledgers' && ledgerTab === 'gl',      action: () => { onModuleChange('ledgers'); onLedgerTabChange('gl') } },
                    { label: t('subNav.statementOfAccounts'), enabled: ldgEnabled, isActive: effectiveModule === 'ledgers' && ledgerTab === 'soa',     action: () => { onModuleChange('ledgers'); onLedgerTabChange('soa') } },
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
              // Skip ledgers – merged into Accounts submenu
              if (item.key === 'ledgers') return null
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
              if (item.key === 'users' || item.key === 'roles' || item.key === 'departments' || item.key === 'localization' || item.key === 'email' || item.key === 'templates') return null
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
                  tabs.map(fi => ({ label: fi.label, enabled: pEnabled, isActive: pActive && purchaseTab === fi.tab, action: () => { onModuleChange('purchases'); onPurchaseTabChange(fi.tab) } })))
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
                  tabs.map(fi => ({ label: fi.label, enabled: sEnabled, isActive: sActive && salesTab === fi.tab, action: () => { onModuleChange('sales'); onSalesTabChange(fi.tab) } })))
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
                  tabs.map(fi => ({ label: fi.label, enabled: iEnabled, isActive: iActive && inventoryTab === fi.tab, action: () => { onModuleChange('inventory'); onInventoryTabChange(fi.tab) } })))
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
                  tabs.map(fi => ({ label: fi.label, enabled: wEnabled, isActive: wActive && warehouseTab === fi.tab, action: () => { onModuleChange('warehouse'); onWarehouseTabChange(fi.tab) } })))
              }
              // -- GST submenu: every GST section -------------------------
              if (item.key === 'gst') {
                const gActive  = effectiveModule === 'gst'
                const gEnabled = moduleAccess['gst']
                const tabs: { label: string; tab: GstTab }[] = [
                  { label: t('subNav.gstSettings'), tab: 'settings' }, { label: 'Rate Slabs', tab: 'slabs' },
                  { label: t('subNav.gstReport'), tab: 'report' }, { label: 'GSTR-1', tab: 'gstr1' }, { label: 'GSTR-3B', tab: 'gstr3b' },
                  { label: 'GSTR-2 / ITC', tab: 'gstr2' }, { label: 'ITC Tracker', tab: 'itc' }, { label: 'HSN / Rates', tab: 'hsn' },
                  { label: 'E-way Bill', tab: 'ewb' },
                ]
                return renderSubmenu('gst', item.icon, t('nav.gst', item.label), gActive, gEnabled,
                  tabs.map(fi => ({ label: fi.label, enabled: gEnabled, isActive: gActive && gstTab === fi.tab, action: () => { onModuleChange('gst'); onGstTabChange(fi.tab) } })))
              }
              // Extension-gated modules: hide when disabled
              if (!enabledModules[item.key]) return null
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
                ]
                return renderSubmenu('reports', <BarChart2 size={18}/>, t('nav.reports'), rActive, rEnabled,
                  tabs.map(fi => ({ label: fi.label, enabled: rEnabled, isActive: rActive && reportTab === fi.tab, action: () => { onModuleChange('reports'); onReportTabChange(fi.tab) } })))
              }
              // -- POS submenu: Register (opens new tab) + Config ----------
              if (item.key === 'pos') {
                const posEnabled = moduleAccess['pos']
                return renderSubmenu('pos', <ShoppingBag size={18}/>, t('nav.pos'), effectiveModule === 'pos', posEnabled, [
                  { label: t('subNav.openRegister'), enabled: posEnabled, isActive: false, action: () => openPosWindow() },
                  { label: t('subNav.posConfig'),    enabled: posEnabled, isActive: false, action: () => { onModuleChange('pos'); onPosViewChange('config') } },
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

      {/* -- Sidebar Footer: Extensions ---------------------------------- */}
      {sysConfig.showExtensionsMenu !== false && (
      <div className="sidebar-footer">
        <button className="sidebar-ext-launch-btn" onClick={() => window.open('/extensions', '_blank', 'noopener')} title={t('common.extensionsMarketplace')}>
          <LayoutGrid size={15} style={{ flexShrink: 0 }}/> <span className="nav-label">{t('common.extensionsMarketplace')}</span>
        </button>
      </div>
      )}
    </aside>
    </>
  )
}
