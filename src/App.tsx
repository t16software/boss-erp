import React, { Suspense, useMemo, useState, useRef, useEffect } from 'react'
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import './App.css'
import {
  LayoutDashboard, BookOpen, BookText, ReceiptText, GitBranch, Settings, TrendingUp, AlertOctagon, Users, ShieldCheck, FolderOpen, MessageSquare, SlidersHorizontal, ShoppingCart, Receipt, Workflow, GitMerge, UserCheck, Truck, Package, Boxes, LayoutGrid, BarChart2, ShoppingBag, Network, CreditCard, Handshake, UserCog, Car, Plane, Bot, Landmark, KanbanSquare, Wallet, Headphones, MessageCircle, PieChart, Briefcase, Wrench, ClipboardCheck, Store, Building2, Globe, Mail, BadgePercent, FileText, Factory, History,
} from 'lucide-react'


import type { ModuleKey, ModuleManifest, CoaAccount, LedgerEntry, Branch, AppUser, Tenant, Document, DocFolder, DocLinkedModule, Notification, SystemConfig, SalesOrder, Vendor, VendorGroupDef, Customer, CustomerGroupDef, Product, ProductCategory, PurchaseFlowData, SalesFlowData, InventoryData, PosOrder, PosConfig, PosCashSession, PosCounter, ExtensionConfig, Plan, RoleRecord } from './types'
import { ROLE_PERMISSIONS, can } from './services/rbac'
import { setTenantPolicy, getTenantPolicy, type TenantPolicy } from './services/tenantPolicy'
import { canDo, LEDGER_TAB_PAGE, GST_TAB_PAGE, INVENTORY_TAB_PAGE, REPORT_TAB_PAGE, WAREHOUSE_TAB_PAGE, SALES_TAB_PAGE, PURCHASE_TAB_PAGE } from './services/rolePermissions'
import { DEFAULT_CONFIG, DEFAULT_VENDOR_GROUPS, DEFAULT_CUSTOMER_GROUPS } from './services/store'
import { api, apiInFlight, getToken, decodeJwt, onApiChange, clearSessionData, endSession, TOKEN_STORAGE_KEY } from './services/api'
import { affectedBy, neededOn, ALL_SHARED, type SharedData } from './services/liveRefresh'
import { applyInstallBranding } from './services/installBranding'
import { ensureAppIcons } from './services/appIcon'
import { loadHostBranding, storedHostBranding } from './services/branding'
import i18n, { loadCustomTranslations } from './i18n'
import { applyLanguage, applyTheme, effectiveTheme, readLook, saveLook } from './services/lookCache'
import { loadTemplateData } from './services/docTemplates'
import { reloadBranchScope } from './services/branchScope'
import LoginPage    from './modules/auth/LoginPage'
import OnboardPage  from './modules/auth/OnboardPage'
import SetPasswordPage from './modules/auth/SetPasswordPage'

import * as ConfigService from './services/config.service'
import { recomputeAutoGroups } from './services/customer.service'
import { normalizeSalesFlow } from './services/sales-flow.service'
import { normalizePurchaseFlow } from './services/purchase-flow.service'

// ── Lazily-loaded module pages ──────────────────────────────────────────────
const CoaPage          = React.lazy(() => import('./modules/coa/CoaPage'))
const LedgersPage      = React.lazy(() => import('./modules/ledgers/LedgersPage'))
const AccountBooks     = React.lazy(() => import('./modules/ledgers/AccountBooks'))
const PurchasesPage    = React.lazy(() => import('./modules/purchases/PurchasesPage'))
const SalesPage        = React.lazy(() => import('./modules/sales/SalesPage'))
const PurchaseFlowPage = React.lazy(() => import('./modules/purchase-flow/PurchaseFlowPage'))
const SalesFlowPage    = React.lazy(() => import('./modules/sales-flow/SalesFlowPage'))
const UsersPage        = React.lazy(() => import('./modules/users/UsersPage'))
const ActivityLogPage  = React.lazy(() => import('./modules/users/ActivityLogPage'))
const RolesPage        = React.lazy(() => import('./modules/users/RolesPage'))
const ProfileModal     = React.lazy(() => import('./modules/users/ProfileModal'))
const TenantsPage      = React.lazy(() => import('./modules/tenants/TenantsPage'))
const DocumentsPage    = React.lazy(() => import('./modules/documents/DocumentsPage'))
const NotificationsPage = React.lazy(() => import('./modules/documents/NotificationsPage'))
const ConfigPage       = React.lazy(() => import('./modules/config/ConfigPage'))
const CustomersPage    = React.lazy(() => import('./modules/customers/CustomersPage'))
const VendorsPage      = React.lazy(() => import('./modules/vendors/VendorsPage'))
const ProductsPage     = React.lazy(() => import('./modules/products/ProductsPage'))
const BranchPage       = React.lazy(() => import('./modules/org/BranchPage'))
const InventoryPage    = React.lazy(() => import('./modules/inventory/InventoryPage'))
const WarehousePage    = React.lazy(() => import('./modules/warehouse/WarehousePage'))
const SettingsPage     = React.lazy(() => import('./modules/settings/SettingsPage'))
const ExtensionsPage   = React.lazy(() => import('./modules/extensions/ExtensionsPage'))
const ReportsPage      = React.lazy(() => import('./modules/reports/ReportsPage'))
const POSPage          = React.lazy(() => import('./modules/pos/POSPage'))
const PlansPage        = React.lazy(() => import('./modules/plans/PlansPage'))
const PlanUpgradePage  = React.lazy(() => import('./modules/plans/PlanUpgradePage'))
const PlanUpgradeLogsPage = React.lazy(() => import('./modules/plans/PlanUpgradeLogsPage'))
const ErrorLogsPage    = React.lazy(() => import('./modules/admin/ErrorLogsPage'))
const CrmPage          = React.lazy(() => import('./modules/crm/CrmPage'))
const HrmPage          = React.lazy(() => import('./modules/hrm/HrmPage'))
const VehiclePage      = React.lazy(() => import('./modules/vehicle/VehiclePage'))
const DriverTrackPage  = React.lazy(() => import('./modules/vehicle/DriverTrackPage'))
const VerifyDocumentPage = React.lazy(() => import('./modules/verify/VerifyDocumentPage'))
const TravelPage       = React.lazy(() => import('./modules/travel/TravelPage'))
const EcommercePage    = React.lazy(() => import('./modules/ecommerce/EcommercePage'))
const ChatbotPage      = React.lazy(() => import('./modules/chatbot/ChatbotPage'))
const AssistantPanel   = React.lazy(() => import('./modules/chatbot/AssistantPanel'))
const AssetsPage       = React.lazy(() => import('./modules/assets/AssetsPage'))
const ProjectsPage     = React.lazy(() => import('./modules/projects/ProjectsPage'))
const PayrollPage      = React.lazy(() => import('./modules/payroll/PayrollPage'))
const ManufacturingPage = React.lazy(() => import('./modules/mfg/ManufacturingPage'))
const HelpdeskPage     = React.lazy(() => import('./modules/helpdesk/HelpdeskPage'))
const WhatsappPage     = React.lazy(() => import('./modules/whatsapp/WhatsappPage'))
const BudgetPage       = React.lazy(() => import('./modules/budget/BudgetPage'))
const RecruitmentPage  = React.lazy(() => import('./modules/recruitment/RecruitmentPage'))
const MaintenancePage  = React.lazy(() => import('./modules/maintenance/MaintenancePage'))
const SurveysPage      = React.lazy(() => import('./modules/surveys/SurveysPage'))
const SupportPage      = React.lazy(() => import('./modules/support/SupportPage'))
const DepartmentsPage  = React.lazy(() => import('./modules/org/DepartmentsPage'))
const LocalizationPage = React.lazy(() => import('./modules/config/LocalizationPage'))
const EmailPage        = React.lazy(() => import('./modules/config/EmailPage'))
const VouchersPage     = React.lazy(() => import('./modules/vouchers/VouchersPage'))
const TemplatesPage    = React.lazy(() => import('./modules/config/TemplatesPage'))
const TemplateEditorStandalone = React.lazy(() =>
  import('./modules/config/TemplatesPage').then(m => ({ default: m.TemplateEditorStandalone }))
)
const WorkspacePage    = React.lazy(() => import('./modules/workspace/WorkspacePage'))
const GSTPage          = React.lazy(() => import('./modules/gst/GSTPage'))
const StickerPrintPage = React.lazy(() => import('./modules/print/StickerPrintPage'))
const CreateLetterPage = React.lazy(() => import('./modules/print/CreateLetterPage'))
const QuickInvoicePage = React.lazy(() => import('./modules/print/QuickInvoicePage'))
const QuickGrnPage     = React.lazy(() => import('./modules/purchases/QuickGrnPage'))
const QuickExpensePage = React.lazy(() => import('./modules/vouchers/QuickExpensePage'))
const DashboardPage    = React.lazy(() => import('./modules/shared/DashboardPage'))

/** Coerce Postgres NUMERIC string fields on PosCashSession rows to numbers */
function coerceSessions(rows: PosCashSession[]): PosCashSession[] {
  return rows.map(s => ({
    ...s,
    openingBalance:  Number(s.openingBalance)  || 0,
    closingBalance:  s.closingBalance  != null ? Number(s.closingBalance)  || 0 : undefined,
    expectedBalance: s.expectedBalance != null ? Number(s.expectedBalance) || 0 : undefined,
    difference:      s.difference      != null ? Number(s.difference)      || 0 : undefined,
  }))
}

import { ToastStack } from './modules/shared/ToastStack'
import { useNotificationFeed, useUnreadNotifications } from './services/notificationFeed'
import SupportBanner from './modules/shared/SupportBanner'
import GlobalTooltip from './modules/shared/GlobalTooltip'
import { isModuleAvailable } from './services/moduleAvailability'
import type { Toast } from './modules/shared/ToastStack'
import { PlanLimitModal } from './modules/shared/PlanLimitModal'
import { PageSkeleton, skeletonVariant } from './modules/shared/PageSkeleton'
import { ShellContext } from './contexts/ShellContext'
import type { LedgersTab, PurchaseTab, SalesTab, CustomerTab, VendorTab, CrmTab, FleetTab, TravelTab, HrTab, PayTab, MfgTab, EcomTab, ChatTab, WaTab, WarehouseTab, ProductTab, InventoryTab, ReportTab, GstTab, SettingsTab } from './contexts/ShellContext'
import { AppSidebar } from './modules/shared/AppSidebar'
import { WhatsNewOnUpdate } from './modules/shared/WhatsNew'
import { setCustomerCreateAllowed, CUSTOMER_CREATED, setVendorCreateAllowed, setProductCreateAllowed, VENDOR_CREATED, PRODUCT_CREATED } from './services/customerQuickAdd'
import { styleOf } from './services/accountingStyle'
import { PRODUCTS_CHANGED } from './services/newProducts'
import { setWholeRupeePrices } from './services/numberInputs'
import type { SyncResult } from './services/syncResult'
import { AppTopbar }  from './modules/shared/AppTopbar'
import { ErrorBoundary } from './modules/shared/ErrorBoundary'



const MODULE_REGISTRY: ModuleManifest[] = [
  // -- Core -----------------------------------------------------------------
  { key:'dashboard',    label:'Dashboard',     title:'Dashboard',               icon:<LayoutDashboard size={18}/>, category:'Core' },
  // -- Sales -----------------------------------------------------------------
  { key:'customers',    label:'Customers',     title:'Customer Management',     icon:<UserCheck size={18}/>,       category:'Sales',         requiredPermission:'customer:read' },
  { key:'sales',        label:'Sales',         title:'Sales Management',        icon:<Receipt size={18}/>,         category:'Sales',         requiredPermission:'sales:read' },
  { key:'sales-flow',   label:'Sales Flow',    title:'Sales Process Flow',      icon:<GitMerge size={18}/>,        category:'Sales',         requiredPermission:'sf:read' },
  // -- Procurement -----------------------------------------------------------
  { key:'vendors',      label:'Vendors',       title:'Vendor Management',       icon:<Truck size={18}/>,           category:'Procurement',   requiredPermission:'vendor:read' },
  { key:'purchases',    label:'Purchases',     title:'Purchase Management',     icon:<ShoppingCart size={18}/>,    category:'Procurement',   requiredPermission:'purchase:read' },
  { key:'purchase-flow',label:'Purchase Flow', title:'Purchase Process Flow',   icon:<Workflow size={18}/>,        category:'Procurement',   requiredPermission:'pf:read' },
  // -- Inventory -------------------------------------------------------------
  { key:'products',     label:'Products',      title:'Product Catalogue',       icon:<Package size={18}/>,         category:'Inventory',     requiredPermission:'product:read' },
  { key:'inventory',    label:'Inventory',     title:'Inventory Management',    icon:<Boxes size={18}/>,           category:'Inventory',     requiredPermission:'inventory:read' },
  // -- Warehouse -------------------------------------------------------------
  { key:'warehouse',    label:'Warehouse',     title:'Warehouse Management',    icon:<Store size={18}/>,           category:'Warehouse',     requiredPermission:'inventory:read' },
  { key:'pos',          label:'POS',           title:'Point of Sale',           icon:<ShoppingBag size={18}/>,     category:'Sales',         requiredPermission:'pos:read' },
  { key:'crm',          label:'CRM',           title:'CRM',                     icon:<Handshake size={18}/>,       category:'Sales',         requiredPermission:'crm:read' },
  // -- HR ------------------------------------------------------------------
  { key:'hrm',          label:'HRMS',          title:'HRMS', icon:<UserCog size={18}/>,         category:'HR',            requiredPermission:'hrm:read' },
  { key:'recruitment',  label:'Recruitment',   title:'Recruitment',               icon:<Briefcase size={18}/>,       category:'HR',            requiredPermission:'recruitment:read' },
  { key:'payroll',      label:'Payroll',       title:'Payroll',                   icon:<Wallet size={18}/>,          category:'HR',            requiredPermission:'payroll:read' },
  // -- Operations -----------------------------------------------------------
  { key:'mrp',          label:'Manufacturing', title:'Manufacturing / MRP',       icon:<Factory size={18}/>,         category:'Operations',    requiredPermission:'mrp:read' },
  { key:'travel',       label:'Tours & Travel', title:'Tours & Travel',            icon:<Plane size={18}/>,           category:'Operations',    requiredPermission:'travel:read' },
  { key:'ecommerce',    label:'E-Commerce',     title:'E-Commerce Integration',    icon:<ShoppingCart size={18}/>,    category:'Sales',         requiredPermission:'ecommerce:read' },
  { key:'chatbot',      label:'AI Chatbot',     title:'AI Chatbot',                icon:<Bot size={18}/>,             category:'Support',       requiredPermission:'chatbot:read' },
  { key:'vehicle',      label:'Fleet',         title:'Fleet & Vehicle Tracking',        icon:<Car size={18}/>,             category:'Operations',    requiredPermission:'vehicle:read' },
  { key:'assets',       label:'Assets',        title:'Asset Management',          icon:<Landmark size={18}/>,        category:'Operations',    requiredPermission:'assets:read' },
  { key:'projects',     label:'Projects',      title:'Project Management',        icon:<KanbanSquare size={18}/>,    category:'Operations',    requiredPermission:'projects:read' },
  { key:'maintenance',  label:'Maintenance',   title:'Maintenance',               icon:<Wrench size={18}/>,          category:'Operations',    requiredPermission:'maintenance:read' },
  { key:'budget',       label:'Budget',        title:'Budget Management',         icon:<PieChart size={18}/>,        category:'Finance',       requiredPermission:'budget:read' },
  // -- Support ---------------------------------------------------------------
  { key:'helpdesk',     label:'Helpdesk',      title:'Helpdesk & Support',        icon:<Headphones size={18}/>,      category:'Support',       requiredPermission:'helpdesk:read' },
  { key:'whatsapp',     label:'WhatsApp',      title:'WhatsApp Messaging',        icon:<MessageCircle size={18}/>,   category:'Support',       requiredPermission:'whatsapp:read' },
  { key:'surveys',      label:'Surveys',       title:'Surveys & Feedback',        icon:<ClipboardCheck size={18}/>,  category:'Support',       requiredPermission:'surveys:read' },
  // -- Finance ---------------------------------------------------------------
  { key:'coa',          label:'COA',           title:'Accounts Management',      icon:<BookOpen size={18}/>,        category:'Finance',       requiredPermission:'coa:read' },
  { key:'ledgers',      label:'Ledgers',       title:'Ledger Maintenance',      icon:<BookText size={18}/>,        category:'Finance',       requiredPermission:'ledger:read' },
  { key:'accounting-vouchers', label:'Vouchers', title:'Accounting Vouchers',     icon:<ReceiptText size={18}/>,     category:'Finance',       requiredPermission:'ledger:read' },
  { key:'documents',    label:'Documents',     title:'Document Storage',        icon:<FolderOpen size={18}/>,      category:'Finance',       requiredPermission:'documents:read' },
  { key:'gst',          label:'GST',           title:'GST Management',          icon:<BadgePercent size={18}/>,    category:'Finance',       requiredPermission:'gst:read' },
  // -- Reports ----------------------------------------------------------------
  { key:'reports',      label:'Reports',       title:'Business Reports',        icon:<BarChart2 size={18}/>,       category:'Reports',       requiredPermission:'reports:read' },
  // -- Administration --------------------------------------------------------
  { key:'branch',       label:'Branch',        title:'Branch Management',       icon:<GitBranch size={18}/>,       category:'Administration',requiredPermission:'branch:manage' },
  { key:'departments',  label:'Departments',   title:'Department Management',   icon:<Building2 size={18}/>,       category:'Administration',requiredPermission:'departments:read' },
  { key:'users',        label:'Users',         title:'User Management',         icon:<Users size={18}/>,           category:'Administration',requiredPermission:'users:read' },
  { key:'roles',        label:'Roles',         title:'Roles & Permissions',     icon:<ShieldCheck size={18}/>,     category:'Administration',requiredPermission:'roles:manage' },
  { key:'activity-log', label:'Activity Log',  title:'Activity Log',            icon:<History size={18}/>,         category:'Administration',requiredPermission:'roles:manage' },
  { key:'localization', label:'Localization',  title:'Localization',            icon:<Globe size={18}/>,           category:'Administration',requiredPermission:'localization:manage' },
  { key:'email',        label:'Email',         title:'Email Settings',          icon:<Mail size={18}/>,            category:'Administration',requiredPermission:'email:manage' },
  { key:'templates',    label:'Templates',     title:'Document Templates',      icon:<FileText size={18}/>,        category:'Administration',requiredPermission:'templates:manage' },
  { key:'settings',     label:'Settings',      title:'Business Control',                icon:<Settings size={18}/>,        category:'Config',        requiredPermission:'settings:manage' },
  { key:'extensions',   label:'Extensions',    title:'Extension Marketplace',   icon:<LayoutGrid size={18}/>,      category:'Config',        requiredPermission:'ext:install' },
  { key:'plans',             label:'Plans',         title:'Plans & Pricing',          icon:<CreditCard size={18}/>,      category:'Config',        requiredPermission:'plan:manage' },
  { key:'plan-upgrade',      label:'Upgrade Plan',  title:'Upgrade Plan',             icon:<TrendingUp size={18}/>,       category:'Config' },
  { key:'plan-upgrade-logs', label:'Upgrade Logs',  title:'Plan Upgrade Logs',        icon:<TrendingUp size={18}/>,       category:'Config',        requiredPermission:'saas:admin' },
  { key:'error-logs',        label:'Error Log',     title:'Error Log',                icon:<AlertOctagon size={18}/>,     category:'Config',        requiredPermission:'saas:admin' },
  // -- Hidden (topbar / no sidebar entry) -----------------------------------
  { key:'tenants',      label:'Tenants',       title:'Tenant Management',       icon:<Network size={18}/>,         category:'Config',        requiredPermission:'tenant:read' },
  { key:'notifications',label:'Notifications', title:'Notification Centre',     icon:<MessageSquare size={18}/>,   category:'Communication', requiredPermission:'notifications:read' },
  { key:'config',       label:'Config',        title:'Configuration Engine',    icon:<SlidersHorizontal size={18}/>,category:'Config',       requiredPermission:'config:manage' },
  { key:'support',      label:'Support',       title:'Support Portal',          icon:<Headphones size={18}/>,      category:'Communication', requiredPermission:'support:read' },
]

const CATEGORY_ORDER: ModuleManifest['category'][] = ['Core','Sales','Procurement','Inventory','Warehouse','Finance','HR','Operations','Support','Reports','Administration']

const LOCKED_MODULE_KEYS: readonly ModuleKey[] = ['dashboard', 'settings']

/** Modules whose sections are all listed in the Workspace-mode sidebar (their tab strip is hidden there) */
const SIDEBAR_TAB_MODULES: readonly ModuleKey[] = [
  'coa', 'ledgers', 'accounting-vouchers', 'customers', 'vendors', 'crm', 'vehicle', 'travel', 'hrm', 'payroll', 'mrp', 'ecommerce', 'chatbot', 'whatsapp', 'purchases', 'sales', 'products', 'inventory', 'warehouse', 'reports', 'gst', 'pos',
  'branch', 'departments', 'users', 'roles', 'localization', 'email', 'templates', 'settings',
]


const ENABLED_MODULES_KEY = 'freerp_enabled_modules'

/** The settings PUT /config saves — GST rate slabs, GST settings and the GSTIN are saved by their own routes,
 *  so a change to them alone sends nothing here */
const configPayload = ({ gstRates: _r, gstSettings: _s, gstin: _g, ...rest }: SystemConfig) => rest

/** The POS setup as saved on the server (PUT /pos/config) */
const posPayload = (c: PosConfig) => ({
  upiVpa: c.upi?.vpa ?? '', upiName: c.upi?.name ?? '', upiDescription: c.upi?.description ?? '',
  receiptFooter: c.receiptFooter, allowCashDiscount: c.allowCashDiscount, requireCustomer: c.requireCustomer,
  counters: c.counters ?? [], settings: c.settings,
})

const DEFAULT_ENABLED: Record<ModuleKey, boolean> = {
  dashboard:true, coa:true, ledgers:true, purchases:true, sales:true, branch:true, settings:true,
  users:true, 'activity-log':true, roles:true, tenants:true, documents:true, notifications:true, config:true,
  'purchase-flow':true, 'sales-flow':true,
  customers:true, vendors:true, products:true, inventory:true, warehouse:true, extensions:true, reports:true,
  pos:false, plans:true, crm:false,
  hrm:false, vehicle:false, assets:false, projects:false, payroll:false, mrp:false,
  helpdesk:false, whatsapp:false, budget:false, recruitment:false, maintenance:false, surveys:false,
  support:true,
  departments:true, localization:true, email:true, templates:true,
  workspace:true, website:false,
  'plan-upgrade': true,
  'plan-upgrade-logs': true,
  'error-logs': true,
  gst: true,
  'accounting-vouchers': false,   // extension — on when installed
  travel: false,                  // extension — on when installed
  ecommerce: false,               // extension — on when installed
  chatbot: false,                 // extension — on when installed
}

function App() {
  const location   = useLocation()
  const navigate   = useNavigate()
  // "Add to Home Screen": BOSS with this address's organisation icon (services/installBranding.ts)
  useEffect(() => {
    applyInstallBranding(storedHostBranding(), location.pathname)
    void loadHostBranding().then(b => applyInstallBranding(b, location.pathname))
  }, [location.pathname])
  const [loggedInUser, setLoggedInUser] = useState<AppUser | null>(() => {
    try {
      const token = getToken()
      if (token) {
        const payload = decodeJwt<{ userId: number; tenantId: number; role: string; email: string; name?: string; pwdChange?: boolean; exp: number
          support?: { name: string; email: string; tenantName?: string } }>(token)
        if (payload && payload.exp * 1000 > Date.now()) {
          return {
            id:        payload.userId,
            name:      payload.name ?? payload.email,
            email:     payload.email,
            role:      payload.role as AppUser['role'],
            tenantId:  payload.tenantId,
            status:    'Active',
            lastLogin: '',
            mustChangePassword: payload.pwdChange === true,
            ...(payload.support ? { support: payload.support } : {}),
          }
        }
        clearSessionData()   // expired: the previous person's data goes with the token
      }
    } catch { /* localStorage unavailable */ }
    return null
  })

  // Another tab signed out, or signed in as someone else: this tab follows, so it never keeps
  // showing the previous person's data
  const signedInId = loggedInUser ? `${loggedInUser.tenantId}:${loggedInUser.id}` : ''
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== TOKEN_STORAGE_KEY) return
      const p = e.newValue ? decodeJwt<{ userId: number; tenantId: number }>(e.newValue) : null
      const now = p ? `${p.tenantId}:${p.userId}` : ''
      if (now !== signedInId) window.location.replace('/')
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [signedInId])

  // Temporary password from signup, so the Set Password screen doesn't ask for it again (memory only)
  const [tempPassword, setTempPassword] = useState<string | undefined>()
  const handleLogin = (user: AppUser, temp?: string) => {
    setTempPassword(temp)
    setLoggedInUser(user)
  }

  const handleUserUpdate = (updated: Pick<AppUser, 'name'>) => {
    setLoggedInUser(prev => prev ? { ...prev, ...updated } : prev)
  }

  // Sign-out clears everything of this person and restarts the app (services/api.ts endSession):
  // POS register / shift, branch, caches and open screens don't carry over to the next person
  const handleLogout = () => {
    const done = () => endSession()
    // Tell the server first (audit log); don't keep the person waiting if it's slow or offline
    Promise.race([api.post('/auth/logout', {}), new Promise(r => setTimeout(r, 1500))]).then(done, done)
  }

  // Driver's tracking page (Fleet extension) — opened from a private link, no sign-in needed
  const trackMatch = location.pathname.match(/^\/track\/([A-Za-z0-9_-]{16,40})\/?$/)
  if (trackMatch) {
    return (
      <React.Suspense fallback={<div style={{ padding: 24, color: '#64748b' }}>Loading…</div>}>
        <DriverTrackPage trackKey={trackMatch[1]}/>
      </React.Suspense>
    )
  }

  // Public document verification (QR on letters) — anyone, no sign-in
  const verifyMatch = location.pathname.match(/^\/verify\/([A-Za-z0-9_-]{2,30})\/?$/)
  if (verifyMatch) {
    return (
      <React.Suspense fallback={<div style={{ padding: 24, color: '#64748b' }}>Loading…</div>}>
        <VerifyDocumentPage orgCode={verifyMatch[1]}/>
      </React.Suspense>
    )
  }

  if (!loggedInUser) {
    if (location.pathname === '/signup') {
      return <OnboardPage onBackToLogin={() => navigate('/')} onLogin={handleLogin} />
    }
    return <LoginPage onLogin={handleLogin} onSignup={() => navigate('/signup')} />
  }

  // Still on a generated password — the server refuses everything else until it is changed
  if (loggedInUser.mustChangePassword) {
    return (
      <SetPasswordPage
        user={loggedInUser}
        tempPassword={tempPassword}
        onDone={() => { setTempPassword(undefined); setLoggedInUser(u => u ? { ...u, mustChangePassword: false } : u) }}
        onLogout={handleLogout}
      />
    )
  }

  // Standalone template editor — full-page, no app shell, no sidebar/header
  if (location.pathname === '/template-editor') {
    return (
      <React.Suspense fallback={<div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', color:'#64748b', fontSize:14 }}>Loading editor…</div>}>
        <TemplateEditorStandalone />
      </React.Suspense>
    )
  }
  if (location.pathname === '/sticker-print') {
    return (
      <React.Suspense fallback={<div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', color:'#64748b', fontSize:14 }}>Loading…</div>}>
        <StickerPrintPage />
      </React.Suspense>
    )
  }
  if (location.pathname === '/quick-invoice') {
    return (
      <React.Suspense fallback={<div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', color:'#64748b', fontSize:14 }}>Loading…</div>}>
        <QuickInvoicePage />
      </React.Suspense>
    )
  }
  if (location.pathname === '/quick-expense') {
    return (
      <React.Suspense fallback={<div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', color:'#64748b', fontSize:14 }}>Loading…</div>}>
        <QuickExpensePage />
      </React.Suspense>
    )
  }
  if (location.pathname === '/quick-grn') {
    return (
      <React.Suspense fallback={<div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', color:'#64748b', fontSize:14 }}>Loading…</div>}>
        <QuickGrnPage />
      </React.Suspense>
    )
  }
  if (location.pathname === '/create-letter') {
    return (
      <React.Suspense fallback={<div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', color:'#64748b', fontSize:14 }}>Loading…</div>}>
        <CreateLetterPage />
      </React.Suspense>
    )
  }

  return <AppShell activeUser={loggedInUser} onLogout={handleLogout} onUserUpdate={handleUserUpdate} />
}

type ShellProps = { activeUser: AppUser; onLogout: () => void; onUserUpdate: (u: Pick<AppUser, 'name'>) => void }

function AppShell({ activeUser, onLogout, onUserUpdate }: ShellProps) {
  const [roleRecords, setRoleRecords] = useState<RoleRecord[]>([])
  // Staff roles use the permissions saved in Business Control → Roles; Super Admin / Admin are fixed
  const userPermissions = useMemo(() => {
    const fixed = ROLE_PERMISSIONS[activeUser.role] ?? []
    // Super Admin inside an organisation (support session): its Admin, and installs its extensions
    if (activeUser.support) return [...fixed, 'ext:install' as const]
    if (activeUser.role === 'Super Admin' || activeUser.role === 'Admin') return fixed
    // Built-in staff roles and the organisation's custom roles (Business Control → Roles)
    return roleRecords.find(r => r.name === activeUser.role)?.permissions ?? fixed
  }, [activeUser.role, activeUser.support, roleRecords])
  const userCan = (p: Parameters<typeof can>[1]) => userPermissions.includes(p)

  const navigate = useNavigate()
  const location = useLocation()

  // Derive active module from URL path (e.g. /coa → 'coa')
  const SHELL_ROUTES: ModuleKey[] = ['workspace', 'website', 'plan-upgrade']
  // Where the app opens: phones and tablets on the Workspace (big tiles, fits the screen),
  // computers on the Dashboard. Either can still be opened from the top bar.
  const touchHome = useMemo(() => window.matchMedia('(max-width: 1024px), (pointer: coarse) and (max-width: 1366px)').matches, [])
  const pathKey = location.pathname.replace(/^\//, '') as ModuleKey
  const activeModule: ModuleKey = MODULE_REGISTRY.some(m => m.key === pathKey) || SHELL_ROUTES.includes(pathKey) ? pathKey : 'dashboard'

  const [showProfile, setShowProfile] = useState(false)
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false)
  const [workspaceMode, setWorkspaceModeRaw] = useState<boolean>(() => {
    // Restore across page refreshes. If we land on workspace/dashboard it's always false.
    if (pathKey === 'workspace' || pathKey === 'dashboard') return false
    return sessionStorage.getItem('freerp_workspace_mode') === 'true'
  })
  const setWorkspaceMode = (v: boolean) => {
    sessionStorage.setItem('freerp_workspace_mode', String(v))
    setWorkspaceModeRaw(v)
  }
  const [modeConfirm, setModeConfirm] = useState<{ targetKey: ModuleKey; toMode: 'workspace' | 'app' } | null>(null)
  const [ledgerTab, setLedgerTab]   = useState<LedgersTab>('journal')
  const [purchaseTab, setPurchaseTab] = useState<PurchaseTab>('order')
  // A link to /sales?tab=invoice (e.g. "Open in Sales" after Quick Invoice saves) opens that tab
  const [salesTab, setSalesTab]       = useState<SalesTab>(() => {
    const t = window.location.pathname === '/sales' ? new URLSearchParams(window.location.search).get('tab') : null
    return t && ['proposal', 'packing-list', 'delivery', 'invoice', 'credit-note', 'proforma'].includes(t) ? t as SalesTab : 'proposal'
  })
  const [customerTab, setCustomerTab] = useState<CustomerTab>('customers')
  const [vendorTab, setVendorTab] = useState<VendorTab>('vendors')
  const [crmTab, setCrmTab] = useState<CrmTab>('pipeline')
  const [fleetTab, setFleetTab] = useState<FleetTab>('live')
  const [travelTab, setTravelTab] = useState<TravelTab>('bookings')
  const [hrTab, setHrTab] = useState<HrTab>('employees')
  const [payTab, setPayTab] = useState<PayTab>('runs')
  const [mfgTab, setMfgTab] = useState<MfgTab>('overview')
  const [ecomTab, setEcomTab] = useState<EcomTab>('channels')
  const [chatTab, setChatTab] = useState<ChatTab>('setup')
  const [waTab, setWaTab] = useState<WaTab>('inbox')
  const [warehouseTab, setWarehouseTab] = useState<WarehouseTab>('locations')
  const [productTab, setProductTab]   = useState<ProductTab>('products')
  const [inventoryTab, setInventoryTab] = useState<InventoryTab>('stocks')
  /** Product whose stock detail the Inventory page opens with (from the product view) */
  const [inventoryFocus, setInventoryFocus] = useState<number | null>(null)
  const [reportTab, setReportTab] = useState<ReportTab>('sales')
  const [gstTab, setGstTab] = useState<GstTab>('overview')
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('company')
  const [openFlyoutKey, setOpenFlyoutKey] = useState<string | null>(null)
  const [flyoutTop, setFlyoutTop] = useState(0)
  const [flyoutFlipped, setFlyoutFlipped] = useState(false)
  const [extensionConfigs, setExtensionConfigs] = useState<Record<string, ExtensionConfig>>(() => {
    // Marketplace settings remembered with the menu (see MenuCache below), so the Extensions page is right at once
    try { return (JSON.parse(localStorage.getItem(`boss_menu_${activeUser.tenantId}_${activeUser.id}_${activeUser.role}`) ?? 'null') as { ext?: Record<string, ExtensionConfig> } | null)?.ext ?? {} } catch { return {} }
  })
  const [planList, setPlanList] = useState<Plan[]>([])
  const flyoutCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const openFlyout = (key: string, el: HTMLButtonElement | null) => {
    if (flyoutCloseTimer.current) clearTimeout(flyoutCloseTimer.current)
    if (el) {
      const rect = el.getBoundingClientRect()
      const FLYOUT_MAX_H = 320
      const flipped = rect.top + FLYOUT_MAX_H > window.innerHeight
      setFlyoutFlipped(flipped)
      setFlyoutTop(flipped ? window.innerHeight - rect.bottom : rect.top)
    }
    if (key) setOpenFlyoutKey(key)
  }
  const closeFlyout = () => {
    flyoutCloseTimer.current = setTimeout(() => setOpenFlyoutKey(null), 200)
  }
  const [enabledModules, setEnabledModules] = useState<Record<ModuleKey, boolean>>(DEFAULT_ENABLED)
  // Roles & Permissions: the modules a role can be given (on for this organisation), and the custom roles users can get
  // Quick Access (topbar) isn't a module of its own but its items are set per role too
  const roleModuleKeys = useMemo(() => ['quick', ...(Object.keys(enabledModules) as ModuleKey[]).filter(k => enabledModules[k] && isModuleAvailable(k))], [enabledModules])
  const customRoleNames = useMemo(() => roleRecords.filter(r => r.isCustom).map(r => r.name), [roleRecords])

  // ── Menus: the few things that decide the sidebar load first, on their own ──────
  const menuCacheKey = `boss_menu_${activeUser.tenantId}_${activeUser.id}_${activeUser.role}`
  /** Last menu this user saw here: access per module, which extensions are installed, marketplace settings */
  type MenuCache = { access: Partial<Record<ModuleKey, boolean>>; flags: Partial<Record<ModuleKey, boolean>>; ext?: Record<string, ExtensionConfig> }
  const [menuCache] = useState<MenuCache | null>(() => {
    try { const r = localStorage.getItem(menuCacheKey); const c = r ? JSON.parse(r) as MenuCache : null; return c?.access && c.flags ? c : null } catch { return null }
  })
  const [menuLoaded, setMenuLoaded] = useState(false)
  /** The early fetch got the installed extensions — the big data load then leaves them alone */
  const flagsLiveRef = useRef(false)
  // A very slow server never keeps the app behind the loader: after a while open it with what we have
  const [bootTimedOut, setBootTimedOut] = useState(false)
  useEffect(() => { const id = window.setTimeout(() => setBootTimedOut(true), 15000); return () => window.clearTimeout(id) }, [])
  useEffect(() => {
    let alive = true
    void Promise.allSettled([
      api.get<{ key: string; enabled: boolean }[]>('/config/flags'),
      api.get<RoleRecord[]>('/roles'),
      api.get<Tenant[]>('/tenants'),
      api.get<ExtensionConfig[]>('/extensions/configs'),
    ]).then(([flags, roles, tns, extCfgs]) => {
      if (!alive) return
      if (flags.status === 'fulfilled') {
        const merged = { ...DEFAULT_ENABLED }
        for (const f of flags.value) if (f.key in merged) (merged as Record<string, boolean>)[f.key] = f.enabled
        flagsLiveRef.current = true
        setEnabledModules(merged)
      }
      if (roles.status === 'fulfilled') setRoleRecords(roles.value)
      if (tns.status === 'fulfilled') setTenants(tns.value)
      if (extCfgs.status === 'fulfilled') setExtensionConfigs(Object.fromEntries(extCfgs.value.map(c => [c.key, c])))
      setMenuLoaded(true)
    })
    return () => { alive = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Installed extensions shared with this organisation's other open tabs (install in one → all update).
  // Written only after the real list has loaded, never the built-in defaults.
  const enabledKey = `${ENABLED_MODULES_KEY}_${activeUser.tenantId}`
  useEffect(() => {
    if (!menuLoaded) return
    try { localStorage.setItem(enabledKey, JSON.stringify(enabledModules)) } catch { /* ignore */ }
  }, [menuLoaded, enabledModules, enabledKey])

  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === enabledKey && e.newValue) {
        try { setEnabledModules({ ...DEFAULT_ENABLED, ...JSON.parse(e.newValue) as Record<ModuleKey, boolean> }) } catch { /* ignore */ }
      }
    }
    window.addEventListener('storage', handler)
    return () => window.removeEventListener('storage', handler)
  }, [enabledKey])

  const [coaList,   setCoaList]   = useState<CoaAccount[]>([])
  const [ledgers,   setLedgers]   = useState<LedgerEntry[]>([])
  const [branches,  setBranches]  = useState<Branch[]>([])
  // Branch fields show only with 2+ active branches — refresh that when the list changes
  useEffect(() => { if (branches.length) void reloadBranchScope() }, [branches])
  const [users,     setUsers]     = useState<AppUser[]>([])
  // Start from the look remembered for this organisation (see services/lookCache.ts)
  const [initialLook] = useState(() => readLook(activeUser.tenantId))
  const [tenants,   setTenants]   = useState<Tenant[]>(() => (initialLook?.tenant ? [initialLook.tenant as Tenant] : []))
  const [documents, setDocuments] = useState<Document[]>([])
  const [folders,   setFolders]   = useState<DocFolder[]>([])
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [sysConfig, setSysConfig] = useState<SystemConfig>(() =>
    initialLook?.config ? { ...DEFAULT_CONFIG, ...initialLook.config, theme: { ...DEFAULT_CONFIG.theme, ...initialLook.config.theme } } : DEFAULT_CONFIG)
  // One GSTIN for the whole app: Business Control → Company Profile (used by POS receipts, GSTR-1, e-way bills)
  const companyGstin = tenants.find(t => t.id === activeUser.tenantId)?.gstNo || undefined
  const gstConfig = useMemo(() => ({ ...sysConfig, gstin: companyGstin }), [sysConfig, companyGstin])

  useEffect(() => {
    // Organisation branding may be partial (e.g. only a logo) — gaps come from the settings theme
    applyTheme(effectiveTheme(sysConfig, tenants.find(x => x.id === activeUser.tenantId)))
  }, [sysConfig, tenants, activeUser.tenantId])
  const [vendors,      setVendors]      = useState<Vendor[]>([])
  const [vendorGroups, setVendorGroups] = useState<VendorGroupDef[]>(DEFAULT_VENDOR_GROUPS)
  const [customers, setCustomers] = useState<Customer[]>([])
  const [customerGroups, setCustomerGroups] = useState<CustomerGroupDef[]>(DEFAULT_CUSTOMER_GROUPS)
  const [products,         setProducts]         = useState<Product[]>([])
  const [productCategories, setProductCategories] = useState<ProductCategory[]>([])
  const [salesOrders,    setSalesOrders]    = useState<SalesOrder[]>([])
  const [pfData, setPfData] = useState<PurchaseFlowData>({ requests: [], quotations: [], orders: [], grns: [], invoices: [], debitNotes: [] })
  const [sfData, setSfData] = useState<SalesFlowData>({ proposals: [], packingLists: [], deliveryVouchers: [], invoices: [], creditNotes: [], proformaInvoices: [] })
  const [inventoryData, setInventoryData] = useState<InventoryData>({ locations: [], zones: [], aisles: [], racks: [], bins: [], movements: [], adjustments: [], valuationMethod: 'Weighted Average' })
  const [posOrders, setPosOrders] = useState<PosOrder[]>([])
  const [posConfig, setPosConfig] = useState<PosConfig>({ tenantId: 1, upi: { vpa: 'merchant@upi', name: 'My Store', description: 'POS Payment' }, receiptFooter: 'Thank you for your purchase!', allowCashDiscount: false, requireCustomer: false, counters: [{ id: 1, name: 'Main Counter', tenantId: 1 } as PosCounter] })
  const [posCashSessions, setPosCashSessions] = useState<PosCashSession[]>([])
  const [posView, setPosView] = useState<'register' | 'config'>('register')
  const [toasts, setToasts] = useState<Toast[]>([])
  const [planLimitMsg, setPlanLimitMsg] = useState<string | null>(null)
  const [dataLoading, setDataLoading] = useState(true)

  // Display preferences, per user and per browser: summary strips (off by default) and hover tooltips
  const prefsKey = `boss_ui_prefs_${activeUser.id}`
  const [uiPrefs, setUiPrefs] = useState<{ showSummary: boolean; showTooltips: boolean }>(() => {
    try { const r = localStorage.getItem(prefsKey); if (r) return { showSummary: false, showTooltips: true, ...JSON.parse(r) } } catch { /* ignore */ }
    return { showSummary: false, showTooltips: true }
  })
  const setUiPref = (key: 'showSummary' | 'showTooltips', value: boolean) => setUiPrefs(prev => {
    const next = { ...prev, [key]: value }
    try { localStorage.setItem(prefsKey, JSON.stringify(next)) } catch { /* ignore */ }
    return next
  })

  // ── Listen for plan-limit events emitted by api.ts on HTTP 402 ──────────────
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ message: string }>).detail
      setPlanLimitMsg(detail.message)
    }
    window.addEventListener('plan-limit', handler)
    return () => window.removeEventListener('plan-limit', handler)
  }, [])

  // ── Load data from API on mount (replaces seed data when API is up) ──────────
  useEffect(() => {
    const load = async () => {
      try {
        const [
          apiCoa, apiLedgers, apiBranches, apiUsers,
          apiVendors, apiVendorGroups, apiCustomers, apiCustomerGroups,
          apiProducts, apiProductCategories,
          apiSalesOrders,
          apiDocuments, apiNotifications,
          apiTenants, apiConfig,
          apiPfRequests, apiPfQuotations, apiPfOrders, apiPfGrns, apiPfInvoices, apiPfDebitNotes,
          apiSfProposals, apiSfPackingLists, apiSfDeliveryVouchers, apiSfInvoices, apiSfCreditNotes, apiSfProforma,
          apiInvLocations, apiInvMovements, apiInvAdjustments,
          apiInvZones, apiInvAisles, apiInvRacks, apiInvBins,
          apiPosOrders, apiPosConfig, apiPosSessions,
          apiFlags, apiRoles, apiPlans, _apiExtInstalls, apiExtConfigs,
        ] = await Promise.allSettled([
          api.get<CoaAccount[]>('/coa'),
          api.get<LedgerEntry[]>('/ledger'),
          api.get<Branch[]>('/branches'),
          api.get<AppUser[]>('/users'),
          api.get<Vendor[]>('/vendors'),
          api.get<VendorGroupDef[]>('/vendors/groups'),
          api.get<Customer[]>('/customers'),
          api.get<CustomerGroupDef[]>('/customers/groups'),
          api.get<Product[]>('/products'),
          api.get<ProductCategory[]>('/products/categories'),
          api.get<SalesOrder[]>('/sales'),
          api.get<Document[]>('/documents'),
          api.get<Notification[]>('/notifications'),
          api.get<Tenant[]>('/tenants'),
          api.get<SystemConfig | null>('/config'),
          api.get<PurchaseFlowData['requests']>('/purchase-flow/requests'),
          api.get<PurchaseFlowData['quotations']>('/purchase-flow/quotations'),
          api.get<PurchaseFlowData['orders']>('/purchase-flow/orders'),
          api.get<PurchaseFlowData['grns']>('/purchase-flow/grns'),
          api.get<PurchaseFlowData['invoices']>('/purchase-flow/invoices'),
          api.get<PurchaseFlowData['debitNotes']>('/purchase-flow/debit-notes'),
          api.get<SalesFlowData['proposals']>('/sales-flow/proposals'),
          api.get<SalesFlowData['packingLists']>('/sales-flow/packing-lists'),
          api.get<SalesFlowData['deliveryVouchers']>('/sales-flow/delivery-vouchers'),
          api.get<SalesFlowData['invoices']>('/sales-flow/invoices'),
          api.get<SalesFlowData['creditNotes']>('/sales-flow/credit-notes'),
          api.get<SalesFlowData['proformaInvoices']>('/sales-flow/proforma'),
          api.get<InventoryData['locations']>('/inventory/locations'),
          api.get<InventoryData['movements']>('/inventory/movements'),
          api.get<InventoryData['adjustments']>('/inventory/adjustments'),
          api.get<InventoryData['zones']>('/inventory/zones'),
          api.get<InventoryData['aisles']>('/inventory/aisles'),
          api.get<InventoryData['racks']>('/inventory/racks'),
          api.get<InventoryData['bins']>('/inventory/bins'),
          api.get<PosOrder[]>('/pos/orders'),
          api.get<PosConfig | null>('/pos/config'),
          api.get<PosCashSession[]>('/pos/sessions'),
          api.get<{ key: string; enabled: boolean }[]>('/config/flags'),
          api.get<RoleRecord[]>('/roles'),
          api.get<Plan[]>('/plans'),
          api.get<{ id: number; key: string }[]>('/extensions/installs'),
          api.get<ExtensionConfig[]>('/extensions/configs'),
        ])

        if (apiCoa.status === 'fulfilled')              setCoaList(apiCoa.value)
        if (apiLedgers.status === 'fulfilled')           setLedgers(apiLedgers.value)
        if (apiBranches.status === 'fulfilled')          setBranches(apiBranches.value)
        if (apiUsers.status === 'fulfilled')             setUsers(apiUsers.value)
        if (apiVendors.status === 'fulfilled')           setVendors(apiVendors.value)
        if (apiVendorGroups.status === 'fulfilled')      setVendorGroups(apiVendorGroups.value)
        if (apiCustomers.status === 'fulfilled')         setCustomers(apiCustomers.value)
        if (apiCustomerGroups.status === 'fulfilled')    setCustomerGroups(apiCustomerGroups.value)
        if (apiProducts.status === 'fulfilled')          setProducts(apiProducts.value)
        if (apiProductCategories.status === 'fulfilled') setProductCategories(apiProductCategories.value)
        if (apiSalesOrders.status === 'fulfilled')       setSalesOrders(apiSalesOrders.value.map(o => ({
          ...o,
          grandTotal:    Number(o.grandTotal)    || 0,
          subtotal:      Number(o.subtotal)      || 0,
          totalDiscount: Number(o.totalDiscount) || 0,
          totalTax:      Number(o.totalTax)      || 0,
        })))
        if (apiDocuments.status === 'fulfilled')         setDocuments(apiDocuments.value)
        api.get<DocFolder[]>('/documents/folders').then(setFolders).catch(() => { /* module not enabled */ })
        if (apiNotifications.status === 'fulfilled')     setNotifications(apiNotifications.value)
        if (apiTenants.status === 'fulfilled')           setTenants(apiTenants.value)
        if (apiConfig.status === 'fulfilled' && apiConfig.value) {
          // A new organisation has no saved theme (null) — keep the default theme instead
          const loaded = { ...apiConfig.value, theme: { ...DEFAULT_CONFIG.theme, ...apiConfig.value.theme } }
          savedConfigRef.current = JSON.stringify(configPayload(loaded))   // what the server has — not written straight back
          setSysConfig(loaded)
          // The organisation's language (and right-to-left for Arabic) — remembered for the next load
          api.get<{ localeLanguage: string }>('/config/localization')
            .then(loc => { if (loc?.localeLanguage) { applyLanguage(loc.localeLanguage); saveLook(activeUser.tenantId, { language: loc.localeLanguage }) } })
            .catch(() => {})
        }

        // Document designs (Templates) — remembered so documents and Quick Access pages open in them at once
        void loadTemplateData()

        // Custom wording for this organisation — applied now and remembered for the next load
        const token = getToken()
        if (token) loadCustomTranslations(token).then(tr => saveLook(activeUser.tenantId, { translations: tr })).catch(() => {})

        // Purchase Flow
        const pfLoaded: Partial<PurchaseFlowData> = {}
        if (apiPfRequests.status === 'fulfilled')    pfLoaded.requests    = apiPfRequests.value
        if (apiPfQuotations.status === 'fulfilled')  pfLoaded.quotations  = apiPfQuotations.value
        if (apiPfOrders.status === 'fulfilled')      pfLoaded.orders      = apiPfOrders.value
        if (apiPfGrns.status === 'fulfilled')        pfLoaded.grns        = apiPfGrns.value
        if (apiPfInvoices.status === 'fulfilled')    pfLoaded.invoices    = apiPfInvoices.value
        if (apiPfDebitNotes.status === 'fulfilled')  pfLoaded.debitNotes  = apiPfDebitNotes.value
        if (Object.keys(pfLoaded).length > 0)        setPfData(prev => ({ ...prev, ...normalizePurchaseFlow(pfLoaded as Parameters<typeof normalizePurchaseFlow>[0]) }))

        // Sales Flow
        const sfLoaded: Partial<SalesFlowData> = {}
        if (apiSfProposals.status === 'fulfilled')       sfLoaded.proposals        = apiSfProposals.value
        if (apiSfPackingLists.status === 'fulfilled')    sfLoaded.packingLists     = apiSfPackingLists.value
        if (apiSfDeliveryVouchers.status === 'fulfilled') sfLoaded.deliveryVouchers = apiSfDeliveryVouchers.value
        if (apiSfInvoices.status === 'fulfilled')        sfLoaded.invoices         = apiSfInvoices.value
        if (apiSfCreditNotes.status === 'fulfilled')     sfLoaded.creditNotes      = apiSfCreditNotes.value
        if (apiSfProforma.status === 'fulfilled')        sfLoaded.proformaInvoices = apiSfProforma.value
        if (Object.keys(sfLoaded).length > 0)            setSfData(prev => ({ ...prev, ...normalizeSalesFlow(sfLoaded as Parameters<typeof normalizeSalesFlow>[0]) }))

        // Inventory
        const invLoaded: Partial<InventoryData> = {}
        if (apiInvLocations.status === 'fulfilled')    invLoaded.locations    = apiInvLocations.value
        if (apiInvMovements.status === 'fulfilled')     invLoaded.movements    = apiInvMovements.value
        if (apiInvAdjustments.status === 'fulfilled')   invLoaded.adjustments  = apiInvAdjustments.value
        if (apiInvZones.status === 'fulfilled')         invLoaded.zones        = apiInvZones.value
        if (apiInvAisles.status === 'fulfilled')        invLoaded.aisles       = apiInvAisles.value
        if (apiInvRacks.status === 'fulfilled')         invLoaded.racks        = apiInvRacks.value
        if (apiInvBins.status === 'fulfilled')          invLoaded.bins         = apiInvBins.value
        if (Object.keys(invLoaded).length > 0)         setInventoryData(prev => ({ ...prev, ...invLoaded }))

        // POS
        if (apiPosOrders.status === 'fulfilled')   setPosOrders(apiPosOrders.value.map(o => ({
          ...o,
          items:         o.items ?? [],
          grandTotal:    Number(o.grandTotal)    || 0,
          subtotal:      Number(o.subtotal)      || 0,
          totalDiscount: Number(o.totalDiscount) || 0,
          totalTax:      Number(o.totalTax)      || 0,
          amountPaid:    Number(o.amountPaid)    || 0,
          change:        Number(o.change)        || 0,
        })))
        if (apiPosConfig.status === 'fulfilled' && apiPosConfig.value) {
          const r = apiPosConfig.value as Record<string, unknown>
          const loadedCounters = Array.isArray(r.counters) ? (r.counters as PosCounter[]) : []
          // Always ensure at least one default counter
          const counters: PosCounter[] = loadedCounters.length > 0
            ? loadedCounters
            : [{ id: 1, name: 'Main Counter', tenantId: r.tenantId as number ?? activeUser.tenantId }]
          const loadedPos: PosConfig = {
            tenantId:          r.tenantId as number,
            upi:               { vpa: (r.upiVpa ?? '') as string, name: (r.upiName ?? '') as string, description: (r.upiDescription ?? '') as string },
            receiptFooter:     (r.receiptFooter ?? '') as string,
            allowCashDiscount: (r.allowCashDiscount ?? true) as boolean,
            requireCustomer:   (r.requireCustomer ?? false) as boolean,
            counters,
            settings:          (r.settings ?? undefined) as PosConfig['settings'],
          }
          savedPosRef.current = JSON.stringify(posPayload(loadedPos))   // what the server has
          setPosConfig(loadedPos)
        }
        if (apiPosSessions.status === 'fulfilled') setPosCashSessions(coerceSessions(apiPosSessions.value))

        // Feature flags — only if the early menu fetch couldn't get them (otherwise an install made
        // while this was loading would be undone by this older copy)
        if (flagsLiveRef.current) { /* already live */ } else if (apiFlags.status === 'fulfilled') {
          const merged = { ...DEFAULT_ENABLED }
          for (const f of apiFlags.value) {
            if (f.key in merged) (merged as Record<string, boolean>)[f.key] = f.enabled
          }
          setEnabledModules(merged)
        } else {
          // Fallback: try localStorage
          try {
            const stored = localStorage.getItem(enabledKey)
            if (stored) setEnabledModules({ ...DEFAULT_ENABLED, ...JSON.parse(stored) as Record<ModuleKey, boolean> })
          } catch { /* ignore */ }
        }

        // Roles
        if (apiRoles.status === 'fulfilled' && !flagsLiveRef.current) setRoleRecords(apiRoles.value)

        // Plans
        if (apiPlans.status === 'fulfilled') setPlanList(apiPlans.value)

        // Extension installs — merge into enabledModules (ext_installs is secondary to feature_flags)
        // The feature_flags result already handles enabledModules; ext_installs is just for audit trail

        // Extension configs (keyed by extension key)
        if (apiExtConfigs.status === 'fulfilled') {
          const cfgMap: Record<string, ExtensionConfig> = {}
          for (const c of apiExtConfigs.value) cfgMap[c.key] = c
          setExtensionConfigs(cfgMap)
        }
      } catch {
        addToast('error', 'Could not reach the server. Check your connection and refresh the page.')
      } finally {
        setDataLoading(false)
      }
    }
    void load()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUser.tenantId])

  // ── Write-through helpers: update local state + sync to API ──────────────────
  const apiSync = {
    /**
     * Diff old/new arrays → call POST/PUT/DELETE as appropriate. Resolves to true once the server has it, or to the
     * server's message when it refused — so a form stays open with what was typed (SyncResult) instead of losing it.
     */
    sync: <T extends { id: number }>(
      endpoint: string,
      oldArr: T[],
      newArr: T[],
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      onCreated?: (saved: T) => void,
    ): Promise<SyncResult> => {
      const msg = (err: unknown, fallback: string) => err instanceof Error ? err.message : fallback
      setter(newArr) // optimistic update
      if (newArr.length > oldArr.length) {
        const added = newArr.find(n => !oldArr.some(o => o.id === n.id))
        if (!added) return Promise.resolve(true)
        return api.post<T>(`${endpoint}`, added).then(saved => {
          setter(prev => prev.map(x => x.id === added.id ? saved : x))
          onCreated?.(saved)
          return true as const
        }).catch(err => {
          // Not saved (e.g. a code already used) — take the optimistic row back out; the form keeps what was typed
          setter(prev => prev.filter(x => x.id !== added.id))
          const m = msg(err, `Failed to save to ${endpoint}`)
          addToast('error', m)
          return m
        })
      } else if (newArr.length < oldArr.length) {
        const removed = oldArr.find(o => !newArr.some(n => n.id === o.id))
        if (!removed) return Promise.resolve(true)
        return api.delete<void>(`${endpoint}/${removed.id}`).then(() => true as const).catch(err => {
          setter(prev => prev.some(x => x.id === removed.id) ? prev : [...prev, removed])   // still there
          const m = msg(err, `Failed to delete from ${endpoint}`)
          addToast('error', m)
          return m
        })
      } else {
        // Send every changed row — bulk edits (e.g. renaming a group moves all its customers) change several at once
        const updated = newArr.filter(n => {
          const old = oldArr.find(o => o.id === n.id)
          return old && JSON.stringify(old) !== JSON.stringify(n)
        })
        return Promise.all(updated.map(row => {
          const before = oldArr.find(o => o.id === row.id)!
          return api.put<T>(`${endpoint}/${row.id}`, row).then(saved => {
            setter(prev => prev.map(x => x.id === row.id ? saved : x))
            return true as const
          }).catch(err => {
            setter(prev => prev.map(x => x.id === row.id ? before : x))   // put the saved values back
            const m = msg(err, `Failed to update ${endpoint}`)
            addToast('error', m)
            return m
          })
        })).then(results => results.find((r): r is string => r !== true) ?? true)
      }
    },
  }

  /** Re-read a master list after a restore — not through apiSync, which would POST the restored row again */
  const reloadList = <T,>(endpoint: string, setter: React.Dispatch<React.SetStateAction<T[]>>) => () => {
    api.get<T[]>(endpoint).then(setter).catch(err => addToast('error', err instanceof Error ? err.message : `Could not reload ${endpoint}`))
  }

  /** Sync a single sub-array within a nested data object to its API endpoint */
  const syncSubArr = <T extends { id: number }>(endpoint: string, oldArr: T[], newArr: T[]) => {
    if (newArr === oldArr) return
    if (newArr.length > oldArr.length) {
      const added = newArr.find(n => !oldArr.some(o => o.id === n.id))
      if (added) api.post<T>(endpoint, added).catch(console.error)
    } else if (newArr.length < oldArr.length) {
      const removed = oldArr.find(o => !newArr.some(n => n.id === o.id))
      if (removed) api.delete<void>(`${endpoint}/${removed.id}`).catch(console.error)
    } else {
      const updated = newArr.find(n => {
        const old = oldArr.find(o => o.id === n.id)
        return old && JSON.stringify(old) !== JSON.stringify(n)
      })
      if (updated) api.put<T>(`${endpoint}/${updated.id}`, updated).catch(console.error)
    }
  }

  const handlePfUpdate = (newData: PurchaseFlowData) => {
    syncSubArr('/purchase-flow/requests',    pfData.requests,    newData.requests)
    syncSubArr('/purchase-flow/quotations',  pfData.quotations,  newData.quotations)
    syncSubArr('/purchase-flow/orders',      pfData.orders,      newData.orders)
    syncSubArr('/purchase-flow/grns',        pfData.grns,        newData.grns)
    syncSubArr('/purchase-flow/invoices',    pfData.invoices,    newData.invoices)
    syncSubArr('/purchase-flow/debit-notes', pfData.debitNotes,  newData.debitNotes)
    setPfData(newData)
  }

  /**
   * Sales tabs read and write the API directly, so after any change there we
   * re-fetch sales documents (dashboard, customer balances, auto groups) and
   * products (deliveries move stock on the server).
   */
  const reloadSalesFlow = () => {
    void Promise.allSettled([
      api.get<unknown[]>('/sales-flow/proposals'),
      api.get<unknown[]>('/sales-flow/packing-lists'),
      api.get<unknown[]>('/sales-flow/delivery-vouchers'),
      api.get<unknown[]>('/sales-flow/invoices'),
      api.get<unknown[]>('/sales-flow/credit-notes'),
      api.get<unknown[]>('/sales-flow/proforma'),
      api.get<Product[]>('/products'),
    ]).then(([pr, pl, dv, inv, cn, pi, prod]) => {
      const raw: Parameters<typeof normalizeSalesFlow>[0] = {}
      if (pr.status  === 'fulfilled') raw.proposals        = pr.value
      if (pl.status  === 'fulfilled') raw.packingLists     = pl.value
      if (dv.status  === 'fulfilled') raw.deliveryVouchers = dv.value
      if (inv.status === 'fulfilled') raw.invoices         = inv.value
      if (cn.status  === 'fulfilled') raw.creditNotes      = cn.value
      if (pi.status  === 'fulfilled') raw.proformaInvoices = pi.value
      setSfData(prev => ({ ...prev, ...normalizeSalesFlow(raw) }))
      if (prod.status === 'fulfilled') setProducts(prod.value)
    })
  }

  const handleSfUpdate = (newData: SalesFlowData) => {
    syncSubArr('/sales-flow/proposals',          sfData.proposals,        newData.proposals)
    syncSubArr('/sales-flow/packing-lists',       sfData.packingLists,     newData.packingLists)
    syncSubArr('/sales-flow/delivery-vouchers',   sfData.deliveryVouchers, newData.deliveryVouchers)
    syncSubArr('/sales-flow/invoices',            sfData.invoices,         newData.invoices)
    syncSubArr('/sales-flow/credit-notes',        sfData.creditNotes,      newData.creditNotes)
    syncSubArr('/sales-flow/proforma',            sfData.proformaInvoices, newData.proformaInvoices)
    setSfData(newData)
    // Customer auto groups are recomputed by the effect below whenever invoices change
  }

  // Keep customer auto groups in line with billing totals — on load, after invoice
  // changes, and when group thresholds are edited. Idempotent: only changed rows are saved.
  useEffect(() => {
    if (dataLoading) return
    const tid = activeUser?.tenantId
    // Groups not loaded (e.g. request failed) — don't wipe existing auto groups
    if (!tid || !customerGroups.some(g => g.tenantId === tid)) return
    const next = recomputeAutoGroups(customers, sfData.invoices, customerGroups, tid)
    if (next !== customers) apiSync.sync('/customers', customers, next, setCustomers)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataLoading, activeUser?.tenantId, customers, sfData.invoices, customerGroups])

  const handleInventoryUpdate = (newData: InventoryData) => {
    syncSubArr('/inventory/locations',    inventoryData.locations,    newData.locations)
    syncSubArr('/inventory/movements',    inventoryData.movements,    newData.movements)
    syncSubArr('/inventory/adjustments',  inventoryData.adjustments,  newData.adjustments)
    syncSubArr('/inventory/zones',        inventoryData.zones,        newData.zones)
    syncSubArr('/inventory/aisles',       inventoryData.aisles,       newData.aisles)
    syncSubArr('/inventory/racks',        inventoryData.racks,        newData.racks)
    syncSubArr('/inventory/bins',         inventoryData.bins,         newData.bins)
    setInventoryData(newData)
  }

  // The organisation's home-screen icon follows its logo / initials and colour — drawn again (once)
  // by an Admin's browser when they change (services/appIcon.ts)
  useEffect(() => {
    if (activeUser.role !== 'Admin' || activeUser.support) return
    const t = tenants.find(x => x.id === activeUser.tenantId)
    if (!t) return
    const theme = { ...sysConfig.theme, ...(t.theme ?? {}) }
    void ensureAppIcons(theme, theme.brandName || t.name)
      .then(u => { if (u) setTenants(prev => prev.map(x => x.id === u.id ? { ...x, ...u } : x)) })
      .catch(() => { /* tried again next time */ })
  }, [tenants, activeUser.role, activeUser.tenantId, activeUser.support, sysConfig.theme])

  /** Fresh stock movements, adjustments and product stock after the server changed them */
  const reloadInventory = async () => {
    const [movements, adjustments, prods] = await Promise.all([
      api.get<InventoryData['movements']>('/inventory/movements'),
      api.get<InventoryData['adjustments']>('/inventory/adjustments'),
      api.get<Product[]>('/products'),
    ])
    setInventoryData(prev => ({ ...prev, movements, adjustments }))
    setProducts(prods)
  }

  /**
   * Live refresh: after a save, the shared data the server may have changed as a side effect (a GRN
   * adds stock, an invoice posts to the ledger …) is marked out of date. What the open page shows is
   * re-read at once; the rest when a page that shows it opens (services/liveRefresh.ts). Saves in quick
   * succession are gathered into one refresh. Coming back to the tab after a while marks everything
   * out of date, to pick up what other users changed meanwhile.
   */
  const staleRef = useRef(new Set<SharedData>())
  const flushStaleRef = useRef<() => void>(() => {})
  const pathRef = useRef(location.pathname)
  useEffect(() => { pathRef.current = location.pathname; flushStaleRef.current() }, [location.pathname])
  useEffect(() => {
    if (dataLoading) return
    let stopped = false
    let timer: number | undefined
    const keep = <T,>(set: (v: T) => void) => (r: PromiseSettledResult<T>) => { if (!stopped && r.status === 'fulfilled') set(r.value) }

    const refresh = (what: Set<SharedData>) => {
      if (what.has('products')) void Promise.allSettled([api.get<Product[]>('/products')]).then(([r]) => keep(setProducts)(r))
      if (what.has('inventory')) {
        void Promise.allSettled([
          api.get<InventoryData['movements']>('/inventory/movements'),
          api.get<InventoryData['adjustments']>('/inventory/adjustments'),
          api.get<InventoryData['locations']>('/inventory/locations'),
        ]).then(([mv, adj, loc]) => {
          if (stopped) return
          setInventoryData(prev => ({
            ...prev,
            ...(mv.status === 'fulfilled' ? { movements: mv.value } : {}),
            ...(adj.status === 'fulfilled' ? { adjustments: adj.value } : {}),
            ...(loc.status === 'fulfilled' ? { locations: loc.value } : {}),
          }))
        })
      }
      if (what.has('purchases')) {
        const keys = ['requests', 'quotations', 'orders', 'grns', 'invoices', 'debitNotes'] as const
        const paths = ['requests', 'quotations', 'orders', 'grns', 'invoices', 'debit-notes']
        void Promise.allSettled(paths.map(p => api.get<unknown[]>(`/purchase-flow/${p}`))).then(rs => {
          if (stopped) return
          const loaded: Partial<PurchaseFlowData> = {}
          rs.forEach((r, i) => { if (r.status === 'fulfilled') (loaded as Record<string, unknown>)[keys[i]] = r.value })
          setPfData(prev => ({ ...prev, ...normalizePurchaseFlow(loaded as Parameters<typeof normalizePurchaseFlow>[0]) }))
        })
      }
      if (what.has('sales')) {
        const keys = ['proposals', 'packingLists', 'deliveryVouchers', 'invoices', 'creditNotes', 'proformaInvoices'] as const
        const paths = ['proposals', 'packing-lists', 'delivery-vouchers', 'invoices', 'credit-notes', 'proforma']
        void Promise.allSettled(paths.map(p => api.get<unknown[]>(`/sales-flow/${p}`))).then(rs => {
          if (stopped) return
          const raw: Record<string, unknown[]> = {}
          rs.forEach((r, i) => { if (r.status === 'fulfilled') raw[keys[i]] = r.value })
          setSfData(prev => ({ ...prev, ...normalizeSalesFlow(raw as Parameters<typeof normalizeSalesFlow>[0]) }))
        })
      }
      if (what.has('ledger')) {
        void Promise.allSettled([api.get<LedgerEntry[]>('/ledger'), api.get<CoaAccount[]>('/coa')]).then(([led, coa]) => {
          keep(setLedgers)(led); keep(setCoaList)(coa)
        })
      }
    }

    /** Re-read what is out of date and shown on the open page */
    const flush = () => {
      const now = new Set(neededOn(pathRef.current).filter(d => staleRef.current.has(d)))
      if (!now.size) return
      now.forEach(d => staleRef.current.delete(d))
      refresh(now)
    }
    flushStaleRef.current = flush
    flush()

    const offChange = onApiChange(({ path }) => {
      const hit = affectedBy(path)
      if (!hit.length) return
      hit.forEach(d => staleRef.current.add(d))
      window.clearTimeout(timer)
      timer = window.setTimeout(flush, 300)
    })

    let hiddenAt = 0
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
      if (hiddenAt && Date.now() - hiddenAt > 60_000) { ALL_SHARED.forEach(d => staleRef.current.add(d)); flush() }
      hiddenAt = 0
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      stopped = true
      window.clearTimeout(timer)
      flushStaleRef.current = () => {}
      offChange()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [dataLoading, activeUser.tenantId])

  /** POS checkout: the server saves the order and books its paid invoice in one transaction */
  const handlePosCheckout = async (order: PosOrder) => {
    const saved = await api.post<PosOrder>('/pos/orders', order).catch(err => {
      // Refused (e.g. a price changed): the register re-prices its cart from the fresh product list
      api.get<Product[]>('/products').then(setProducts).catch(() => {})
      throw err
    })
    setPosOrders(prev => [saved, ...prev])
    // Stock and the invoice changed on the server — live refresh re-reads them
    return saved
  }

  /** Void a POS sale: invoice cancelled, stock returned, ledger reversed (server side) */
  const handlePosVoid = async (id: number) => {
    const saved = await api.patch<PosOrder>(`/pos/orders/${id}/void`, {})
    setPosOrders(prev => prev.map(o => o.id === id ? saved : o))
    return saved
  }

  /** Sync POS cash sessions to API — handles open (POST) and close (PUT /:id/close) */
  const handlePosSessionsUpdate = (newSessions: PosCashSession[]) => {
    const prev = posCashSessions
    setPosCashSessions(newSessions)

    const refreshSessions = () =>
      api.get<PosCashSession[]>('/pos/sessions')
        .then(all => setPosCashSessions(coerceSessions(all)))
        .catch(console.error)
    // The server says whether the Admins get the shift email — and why not when they don't
    type Notify = { send: boolean; to: number; reason?: string } | null | undefined
    const mailToast = (notify: Notify, what: string) => {
      if (!notify) return
      if (notify.send) addToast('info', `${what} is being emailed to ${notify.to === 1 ? 'the Admin' : `${notify.to} recipients`}.`)
      else addToast('info', `${what} not emailed — ${notify.reason}.`)
    }
    // A shift the server refused must not look open / closed here
    const failed = (action: string) => (err: unknown) => {
      addToast('error', `${action}: ${err instanceof Error ? err.message : 'request failed'}`)
      refreshSessions()
    }

    if (newSessions.length > prev.length) {
      // New session opened
      const added = newSessions.find(s => !prev.some(p => p.id === s.id))
      if (added) {
        api.post<PosCashSession>('/pos/sessions', {
          cashierId: added.cashierId,
          cashierName: added.cashierName,
          openingBalance: added.openingBalance,
          counterId: added.counterId ?? null,
          counterName: added.counterName ?? null,
        }).then(r => { mailToast((r as PosCashSession & { notify?: Notify }).notify, 'Shift opening'); refreshSessions() })
          .catch(failed('Shift not opened'))
      }
    } else {
      // Session closed
      const closedSession = newSessions.find(s => {
        const old = prev.find(p => p.id === s.id)
        return old && old.status === 'Open' && s.status === 'Closed'
      })
      if (closedSession) {
        api.put(`/pos/sessions/${closedSession.id}/close`, {
          closingBalance: closedSession.closingBalance ?? 0,
          expectedBalance: closedSession.expectedBalance ?? 0,
          notes: closedSession.notes ?? '',
        }).then(r => { mailToast((r as { notify?: Notify }).notify, 'Closing summary'); refreshSessions() })
          .catch(failed('Shift not closed'))
      }
    }
  }

  // The organisation's access policy (Super Admin): pages / actions it turns off are hidden for everyone —
  // read on sign-in and when the app comes back to the front (a change applies without signing out)
  const [policyTick, setPolicyTick] = useState(0)
  useEffect(() => {
    let alive = true
    const load = () => api.get<TenantPolicy>('/tenants/me/policy')
      .then(p => { if (!alive) return; if (JSON.stringify(p) !== JSON.stringify(getTenantPolicy())) { setTenantPolicy(p); setPolicyTick(t => t + 1) } })
      .catch(() => { /* older server: no policy */ })
    void load()
    const onFocus = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', onFocus)
    return () => { alive = false; document.removeEventListener('visibilitychange', onFocus); setTenantPolicy(null) }
  }, [activeUser.tenantId, activeUser.id])

  // Remember the organisation's settings and branding for the next load (display settings only)
  useEffect(() => {
    if (dataLoading) return
    const t = tenants.find(x => x.id === activeUser.tenantId)
    saveLook(activeUser.tenantId, { config: sysConfig, ...(t ? { tenant: { id: t.id, name: t.name, theme: t.theme, gstNo: t.gstNo, moduleOverrides: t.moduleOverrides } } : {}) })
  }, [dataLoading, sysConfig, tenants, activeUser.tenantId])

  // Save organisation settings when they really change — never the built-in defaults before the
  // organisation's own have loaded, nor the value just loaded (React runs effects twice in development,
  // so "skip the first run" is not enough) — and only for roles allowed to change them (others, e.g.
  // switching the FY, only affect their own view)
  const savedConfigRef = useRef(JSON.stringify(configPayload(sysConfig)))
  const canSaveConfig = ['Super Admin', 'Admin', 'Finance Manager'].includes(activeUser.role)
  useEffect(() => {
    const json = JSON.stringify(configPayload(sysConfig))
    if (json === savedConfigRef.current || !canSaveConfig) return
    savedConfigRef.current = json
    api.put('/config', sysConfig).catch(err => {
      savedConfigRef.current = ''   // not saved: the next change tries again
      addToast('error', err instanceof Error ? err.message : 'Could not save settings')
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sysConfig])

  // POS setup: saved when it really changes (same rule as the settings above)
  const savedPosRef = useRef(JSON.stringify(posPayload(posConfig)))
  useEffect(() => {
    const json = JSON.stringify(posPayload(posConfig))
    if (json === savedPosRef.current) return
    savedPosRef.current = json
    api.put('/pos/config', posPayload(posConfig)).catch(err => { savedPosRef.current = ''; console.error(err) })
  }, [posConfig])

  const toastCounter = useRef(0)
  const addToast = (type: Toast['type'], message: string, opts: Partial<Pick<Toast, 'title' | 'ms'>> = {}) => {
    if (!message?.trim()) return   // pages call onError('') to clear — never show an empty toast
    const id = ++toastCounter.current
    const ms = opts.ms ?? (type === 'error' ? 5000 : 3000)
    setToasts(p => [...p, { id, type, message, title: opts.title, ms }])
    setTimeout(() => setToasts(p => p.filter(t => t.id !== id)), ms)
  }
  const dismissToast = (id: number) => setToasts(p => p.filter(t => t.id !== id))

  const liveModuleAccess = useMemo(() => {
    const tenantOverrides = activeUser.role === 'Super Admin'
      ? ({} as Partial<Record<ModuleKey, boolean>>)
      : (tenants.find(t => t.id === activeUser.tenantId)?.moduleOverrides ?? {})
    return MODULE_REGISTRY.reduce((acc, m) => {
      // Dashboard is a page of its own in Roles & Permissions (General → Dashboard)
      const hasPerm = m.key === 'dashboard' ? canDo(activeUser.role, userPermissions, 'dashboard.home')
        // Warehouse: any of its pages (its own module in Roles & Permissions; older roles via Inventory)
        : m.key === 'warehouse' ? Object.values(WAREHOUSE_TAB_PAGE).some(p => canDo(activeUser.role, userPermissions, p))
        : m.requiredPermission ? userPermissions.includes(m.requiredPermission) : true
      const globalEnabled = enabledModules[m.key]
      const tenantEnabled = tenantOverrides[m.key] ?? globalEnabled
      acc[m.key] = tenantEnabled && hasPerm && isModuleAvailable(m.key)
      return acc
    }, {} as Record<ModuleKey, boolean>)
  }, [enabledModules, userPermissions, tenants, activeUser.role, activeUser.tenantId])

  // The app opens behind a full-page loader until the menu data (installed extensions, roles,
  // organisation overrides, marketplace settings) has loaded — so nothing shows and then hides.
  // Only if the server is too slow (loader timed out) do we fall back to the menus remembered here.
  const moduleAccess = menuLoaded || !menuCache ? liveModuleAccess : { ...liveModuleAccess, ...menuCache.access }
  const menuFlags = menuLoaded || !menuCache ? enabledModules : { ...enabledModules, ...menuCache.flags }
  const menuReady = menuLoaded || bootTimedOut
  /**
   * First open: the loader stays until the page underneath is completely ready — menus and main
   * data loaded, the page's own requests finished, no placeholders, fonts and images in. Checked
   * for a short quiet spell so a page that starts a second request right after the first isn't
   * shown half-done. A slow server never keeps it up longer than the time limit.
   */
  const [bootPhase, setBootPhase] = useState<'loading' | 'leaving' | 'done'>('loading')
  useEffect(() => {
    if (bootPhase !== 'loading') return
    if (bootTimedOut) { setBootPhase('leaving'); return }
    if (!menuLoaded || dataLoading) return
    let quietSince = 0
    const id = window.setInterval(() => {
      const shell = document.querySelector('.app-shell')
      const busy = !shell
        || apiInFlight() > 0
        || !!shell.querySelector('.ske-root, [aria-busy="true"]')
        || document.fonts?.status === 'loading'
        || [...shell.querySelectorAll<HTMLImageElement>('img')].some(i => !i.complete && i.loading !== 'lazy')
      const now = performance.now()
      if (busy) { quietSince = 0; return }
      if (!quietSince) quietSince = now
      if (now - quietSince >= 300) setBootPhase('leaving')
    }, 80)
    return () => window.clearInterval(id)
  }, [bootPhase, menuLoaded, dataLoading, bootTimedOut])
  // Fade the loader out, then remove it
  useEffect(() => {
    if (bootPhase !== 'leaving') return
    const id = window.setTimeout(() => setBootPhase('done'), 440)
    return () => window.clearTimeout(id)
  }, [bootPhase])
  useEffect(() => {
    if (!menuLoaded) return
    try { localStorage.setItem(menuCacheKey, JSON.stringify({ access: liveModuleAccess, flags: enabledModules, ext: extensionConfigs })) } catch { /* private mode */ }
  }, [menuLoaded, liveModuleAccess, enabledModules, extensionConfigs, menuCacheKey])

  // A role without the Dashboard opens on the Workspace (phones / tablets always do)
  const homeModule: ModuleKey = moduleAccess.dashboard ? 'dashboard' : 'workspace'
  const homePath = touchHome ? '/workspace' : `/${homeModule}`
  const effectiveModule = SHELL_ROUTES.includes(activeModule) || moduleAccess[activeModule] ? activeModule : homeModule
  // Tabs the role can't open: move to the first one it can
  useEffect(() => {
    const first = (map: Record<string, string>, cur: string, set: (t: never) => void) => {
      if (canDo(activeUser.role, userPermissions, map[cur])) return
      const ok = Object.keys(map).find(t => canDo(activeUser.role, userPermissions, map[t]))
      if (ok) set(ok as never)
    }
    first(LEDGER_TAB_PAGE, ledgerTab, setLedgerTab)
    first(GST_TAB_PAGE, gstTab, setGstTab)
    first(INVENTORY_TAB_PAGE, inventoryTab, setInventoryTab)
    first(REPORT_TAB_PAGE, reportTab, setReportTab)
    first(WAREHOUSE_TAB_PAGE, warehouseTab, setWarehouseTab)
    first(SALES_TAB_PAGE, salesTab, setSalesTab)
    first(PURCHASE_TAB_PAGE, purchaseTab, setPurchaseTab)
  }, [activeUser.role, userPermissions, ledgerTab, gstTab, inventoryTab, reportTab, warehouseTab, salesTab, purchaseTab, policyTick])

  // Accounts: each screen once — General Ledger became the Trial Balance; with the Vouchers extension installed,
  // vouchers are made there (Journal Entries would repeat it), so the Accounts module opens on the Day Book
  const vouchersInstalled = !!moduleAccess['accounting-vouchers']
  useEffect(() => {
    if (ledgerTab === 'gl') setLedgerTab('tb')
    else if (ledgerTab === 'journal' && vouchersInstalled) setLedgerTab('daybook')
    else if ((ledgerTab === 'pl' || ledgerTab === 'bs') && styleOf(sysConfig) !== 'tally') setLedgerTab('tb')
  }, [ledgerTab, vouchersInstalled, sysConfig])

  // Tally accounts: Tally's voucher keys — F4 Contra, F5 Payment, F6 Receipt, F7 Journal, F8 Sales, F9 Purchase
  const tallyKeys = useRef<(e: KeyboardEvent) => void>(() => {})
  tallyKeys.current = (e: KeyboardEvent) => {
    if (styleOf(sysConfig) !== 'tally' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
    const type = ({ F4: 'contra', F5: 'payment', F6: 'receipt', F7: 'journal' } as Record<string, string>)[e.key]
    if (type) {
      if (!userCan('ledger:write')) return
      e.preventDefault()
      if (!vouchersInstalled && type !== 'journal') { addToast('error', 'Contra, Payment and Receipt vouchers come with the Vouchers extension (Marketplace) — F7 makes a Journal voucher.'); return }
      try { sessionStorage.setItem('boss.newVoucher', type) } catch { /* private mode */ }
      if (vouchersInstalled) handleModuleChange('accounting-vouchers')
      else { handleModuleChange('ledgers'); setLedgerTab('journal') }
      window.dispatchEvent(new Event('boss:new-voucher'))
      return
    }
    if (e.key === 'F8' && moduleAccess['sales'] && userCan('sales:write')) { e.preventDefault(); handleModuleChange('sales'); setSalesTab('invoice') }
    if (e.key === 'F9' && moduleAccess['purchases'] && userCan('purchase:write')) { e.preventDefault(); handleModuleChange('purchases'); setPurchaseTab('invoice') }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => tallyKeys.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])

  // Business Control → Finance & Tax → Whole-rupee prices: price boxes round as they are left
  useEffect(() => { setWholeRupeePrices(!!sysConfig.wholeRupeePrices) }, [sysConfig.wholeRupeePrices])

  // Products added on a purchase (new items received): reload the list so they can be sold straight away
  useEffect(() => {
    const reload = () => { api.get<Product[]>('/products').then(setProducts).catch(() => {}) }
    window.addEventListener(PRODUCTS_CHANGED, reload)
    return () => window.removeEventListener(PRODUCTS_CHANGED, reload)
  }, [])

  // "+ Add customer" in the sales documents' customer search (shared/QuickCustomer.tsx): only for users who may
  // create customers; a customer added there joins the list every screen uses
  setCustomerCreateAllowed(canDo(activeUser.role, userPermissions, 'customers.list', 'create'))
  setVendorCreateAllowed(canDo(activeUser.role, userPermissions, 'vendors.list', 'create'))
  setProductCreateAllowed(canDo(activeUser.role, userPermissions, 'products.list', 'create'))
  // Vendors / products added from a "+ Add" in any picker join the lists every screen uses
  useEffect(() => {
    const onVendor = (e: Event) => { const v = (e as CustomEvent<Vendor>).detail; if (v?.id) setVendors(p => (p.some(x => x.id === v.id) ? p : [...p, v])) }
    const onProduct = (e: Event) => { const x = (e as CustomEvent<Product>).detail; if (x?.id) setProducts(p => (p.some(y => y.id === x.id) ? p : [...p, x])) }
    window.addEventListener(VENDOR_CREATED, onVendor); window.addEventListener(PRODUCT_CREATED, onProduct)
    return () => { window.removeEventListener(VENDOR_CREATED, onVendor); window.removeEventListener(PRODUCT_CREATED, onProduct) }
  }, [])
  useEffect(() => {
    const onCreated = (e: Event) => {
      const c = (e as CustomEvent<Customer>).detail
      if (c?.id) setCustomers(p => (p.some(x => x.id === c.id) ? p : [...p, c]))
    }
    window.addEventListener(CUSTOMER_CREATED, onCreated)
    return () => window.removeEventListener(CUSTOMER_CREATED, onCreated)
  }, [])
  const effectiveModuleDef = MODULE_REGISTRY.find(m => m.key === effectiveModule) ?? MODULE_REGISTRY[0]

  // While POS is open: pick up shifts closed automatically (POS → Config → Shift & cash) or elsewhere
  const posSessionsRef = useRef(posCashSessions)
  posSessionsRef.current = posCashSessions
  useEffect(() => {
    if (effectiveModule !== 'pos') return
    const refresh = () => {
      api.get<PosCashSession[]>('/pos/sessions').then(all => {
        const next = coerceSessions(all)
        const was = posSessionsRef.current
        const autoClosed = next.filter(s => s.autoClosed && was.some(p => p.id === s.id && p.status === 'Open'))
        if (autoClosed.length) addToast('info', `${autoClosed.map(s => s.counterName || 'Your').join(', ')} shift was closed automatically — open a new shift to keep billing.`)
        if (JSON.stringify(next) !== JSON.stringify(was)) setPosCashSessions(next)
      }).catch(() => {})
    }
    const timer = setInterval(refresh, 60_000)
    window.addEventListener('focus', refresh)
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveModule])

  // Notifications made while the app is open (a website lead, a chatbot hand-off…): a toast, the bell's
  // unread count, and open pages re-read their data — see services/notificationFeed.ts
  useNotificationFeed({
    enabled: !dataLoading && userCan('notifications:read'),
    notifications,
    onArrive: fresh => {
      setNotifications(p => [...fresh.filter(n => !p.some(x => x.id === n.id)), ...p])
      // A few at most, oldest first — the bell has the rest
      fresh.slice(0, 3).reverse().forEach(n => addToast('info', n.subject, { title: 'Notification', ms: 8000 }))
      if (fresh.length > 3) addToast('info', `${fresh.length - 3} more — open the bell to see them all.`, { title: 'Notifications', ms: 8000 })
    },
  })
  const unreadNotifications = useUnreadNotifications(notifications, {
    userKey: `${activeUser.tenantId}_${activeUser.id}`,
    ready: !dataLoading,
    viewing: effectiveModule === 'notifications',
  })


  // Sidebar shows / hides when switching between the Workspace (or POS / Extensions) and a page.
  // While it slides (~0.3s) a light skeleton stands in for the page, so a heavy page's first render
  // doesn't freeze the animation; the page then mounts and fades in.
  const sidebarHidden = effectiveModule === 'extensions' || effectiveModule === 'pos' || pathKey === 'pos' || effectiveModule === 'workspace'
  const [settledHidden, setSettledHidden] = useState(sidebarHidden)
  const reduceMotion = useMemo(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  useEffect(() => {
    if (settledHidden === sidebarHidden) return
    const id = window.setTimeout(() => setSettledHidden(sidebarHidden), reduceMotion ? 0 : 300)
    return () => window.clearTimeout(id)
  }, [sidebarHidden, settledHidden, reduceMotion])
  const sidebarMoving = settledHidden !== sidebarHidden



  const doModuleChange = (key: ModuleKey) => {
    if (!SHELL_ROUTES.includes(key) && !moduleAccess[key]) return
    if (key === 'workspace' || key === 'dashboard') {
      setWorkspaceMode(false)
    } else if (effectiveModule === 'workspace') {
      setWorkspaceMode(true)
      // Reset sub-tabs to defaults so workspace entry always shows the primary view
      if (key === 'sales')     setSalesTab('proposal')
      if (key === 'purchases') setPurchaseTab('order')
      if (key === 'customers') setCustomerTab('customers')
      if (key === 'vendors')   setVendorTab('vendors')
      if (key === 'crm')       setCrmTab('pipeline')
      if (key === 'vehicle')   setFleetTab('live')
      if (key === 'travel')    setTravelTab('bookings')
      if (key === 'hrm')       setHrTab('employees')
      if (key === 'payroll')   setPayTab('runs')
      if (key === 'mrp')       setMfgTab('overview')
      if (key === 'ecommerce') setEcomTab('channels')
      if (key === 'chatbot')   setChatTab('setup')
      if (key === 'whatsapp')  setWaTab('inbox')
      if (key === 'warehouse') setWarehouseTab('locations')
      if (key === 'products')  setProductTab('products')
      if (key === 'inventory') setInventoryTab('stocks')
      if (key === 'ledgers' || key === 'coa') setLedgerTab('journal')
      if (key === 'reports')   setReportTab('sales')
    }
    navigate('/' + key)
    if (window.matchMedia('(max-width:900px)').matches) setIsSidebarOpen(false)
  }

  const handleModuleChange = (key: ModuleKey) => {
    if (!SHELL_ROUTES.includes(key) && !moduleAccess[key]) return
    // Intercept workspace ↔ app mode switches for confirmation
    // — skip confirm when already in workspace mode (e.g. sidebar "← Workspace" back button)
    const goingToWorkspace  = key === 'workspace' && effectiveModule !== 'workspace' && !workspaceMode
    const goingToAppMode    = key === 'dashboard' && (effectiveModule === 'workspace' || workspaceMode)
    if (goingToWorkspace || goingToAppMode) {
      setModeConfirm({ targetKey: key, toMode: goingToWorkspace ? 'workspace' : 'app' })
      return
    }
    doModuleChange(key)
  }


  const featureFlags = MODULE_REGISTRY.filter(m => isModuleAvailable(m.key)).map(m => ({ key: m.key, label: m.label, icon: m.icon, category: m.category, enabled: enabledModules[m.key], locked: LOCKED_MODULE_KEYS.includes(m.key) }))
  const toggleFlag = (key: ModuleKey) => {
    const result = ConfigService.toggleFeatureFlag(enabledModules, key, LOCKED_MODULE_KEYS)
    if (result.ok) {
      setEnabledModules(result.data)
      api.put(`/config/flags/${key}`, { enabled: result.data[key] }).catch(console.error)
    }
  }

  const handleExtInstall = async (key: string): Promise<boolean> => {
    const updates: Partial<Record<ModuleKey, boolean>> = { [key]: true }
    if (key === 'documents') updates.notifications = true
    if (key === 'payroll') updates.hrm = true
    try {
      await api.post('/extensions/installs', { key })
      await Promise.all(Object.keys(updates).map(k => api.put(`/config/flags/${k}`, { enabled: true })))
      setEnabledModules(p => ({ ...p, ...updates }))
      return true
    } catch (e) {
      addToast('error', e instanceof Error ? e.message : 'Could not install the extension')
      return false
    }
  }

  const handleExtUninstall = async (key: string): Promise<boolean> => {
    try {
      await api.put(`/config/flags/${key}`, { enabled: false })
      setEnabledModules(p => ({ ...p, [key]: false }))
      api.delete(`/extensions/installs/${key}`).catch(() => {})   // audit trail only
      return true
    } catch (e) {
      addToast('error', e instanceof Error ? e.message : 'Could not uninstall the extension')
      return false
    }
  }

  const handleExtConfigChange = (key: string, cfg: ExtensionConfig) => {
    const before = extensionConfigs[key]
    setExtensionConfigs(p => ({ ...p, [key]: cfg }))
    api.put(`/extensions/configs/${key}`, cfg).catch((e: unknown) => {
      setExtensionConfigs(p => { const n = { ...p }; if (before) n[key] = before; else delete n[key]; return n })
      addToast('error', e instanceof Error ? e.message : 'Could not save the extension settings')
    })
  }

  const groupedModules = CATEGORY_ORDER.map(cat => ({ cat, items:MODULE_REGISTRY.filter(m => m.category===cat && isModuleAvailable(m.key)) })).filter(g => g.items.length>0)

  const activeTenantTheme = { ...DEFAULT_CONFIG.theme, ...sysConfig.theme,...tenants.find(t => t.id === activeUser.tenantId)?.theme }
  // The platform organisation shows the BOSS wordmark unless it uploaded its own logo
  const sidebarLogoUrl   = activeTenantTheme.logoUrl || (activeUser.tenantId === 1 ? '/brand/boss-wordmark.png' : undefined)
  const sidebarBrandName = activeTenantTheme.brandName || tenants.find(t => t.id === activeUser.tenantId)?.name || 'BOSS Cloud'
  const sidebarLogoText  = activeTenantTheme.logoText  || (activeUser.tenantId === 1 ? 'BE' : sidebarBrandName.slice(0, 2).toUpperCase())

  const shellContextValue = {
    activeUser,
    userPermissions,
    onLogout,
    notify: (type: 'success' | 'error', message: string) => addToast(type, message),
    openInWorkspace: (key: ModuleKey) => { setWorkspaceMode(true); navigate('/' + key) },
    uiPrefs,
    setUiPref,
    effectiveModule,
    moduleAccess,
    menuReady,
    enabledModules: menuFlags,
    onModuleChange: handleModuleChange,
    ledgerTab,
    purchaseTab,
    salesTab,
    customerTab,
    vendorTab,
    crmTab,
    fleetTab,
    travelTab,
    hrTab,
    payTab,
    mfgTab,
    ecomTab,
    chatTab,
    waTab,
    warehouseTab,
    productTab,
    inventoryTab,
    reportTab,
    gstTab,
    settingsTab,
    posView,
    onLedgerTabChange:    setLedgerTab,
    onPurchaseTabChange:  setPurchaseTab,
    onSalesTabChange:     setSalesTab,
    onCustomerTabChange:  setCustomerTab,
    onVendorTabChange:    setVendorTab,
    onCrmTabChange:       setCrmTab,
    onFleetTabChange:     setFleetTab,
    onTravelTabChange:    setTravelTab,
    onHrTabChange:        setHrTab,
    onPayTabChange:       setPayTab,
    onMfgTabChange:       setMfgTab,
    onEcomTabChange:      setEcomTab,
    onChatTabChange:      setChatTab,
    onWaTabChange:        setWaTab,
    onWarehouseTabChange: setWarehouseTab,
    onProductTabChange:   setProductTab,
    onInventoryTabChange: setInventoryTab,
    onReportTabChange:    setReportTab,
    onGstTabChange:       setGstTab,
    onSettingsTabChange:  setSettingsTab,
    onPosViewChange:      setPosView,
    openFlyoutKey,
    flyoutTop,
    flyoutFlipped,
    effectiveModuleDef,
    groupedModules,
    onFlyoutOpen:  openFlyout,
    onFlyoutClose: closeFlyout,
    isSidebarOpen,
    isSidebarCollapsed,
    onSidebarClose:  () => setIsSidebarOpen(false),
    // Phone / tablet: slide the sidebar in or out. Desktop: switch between full sidebar and icon rail.
    // (Doing both at once left the desktop rail toggled by phone taps.)
    onSidebarToggle: () => {
      if (window.matchMedia('(max-width: 900px)').matches) setIsSidebarOpen(p => !p)
      else setIsSidebarCollapsed(p => !p)
    },
    workspaceMode,
    logoUrl:    sidebarLogoUrl,
    logoText:   sidebarLogoText,
    brandName:  sidebarBrandName,
    sysConfig,
    notifications,
    unreadNotifications,
    onFiscalYearChange: (fy: string) => setSysConfig(c => ({ ...c, fiscalYear: fy })),
    onProfileOpen: () => setShowProfile(true),
    dataLoading,
  } as const

  const bootLoader = (
    <div className={`app-boot${bootPhase === 'leaving' ? ' is-leaving' : ''}`} role="status" aria-live="polite" aria-hidden={bootPhase === 'leaving'}>
      <div className="app-boot-card">
        {/* 3×3 tiles in the theme colours, popping and flipping in a diagonal wave */}
        <div className="app-boot-tiles" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <span key={i}/>)}</div>
        <div className="app-boot-text">{i18n.t('common.loading')}</div>
      </div>
    </div>
  )
  // Until the menus are known nothing else is drawn (a page could otherwise redirect while the
  // installed extensions are still unknown); then the page loads underneath the loader
  // The loader is always the second child of the same fragment, so it is ONE element for the whole
  // start-up (menus → data → page) — never re-created, so its animation never restarts or jumps
  if (!menuReady) return <>{null}{bootLoader}</>

  return (<>
    <ShellContext.Provider value={shellContextValue}>
    <div className={`app-shell${sidebarHidden ? ' sidebar-hidden' : ''}${isSidebarCollapsed ? ' sidebar-collapsed' : ''}${effectiveModule === 'pos' || pathKey === 'pos' ? ' pos-mode' : ''}${effectiveModule === 'documents' ? ' drive-mode' : ''}${effectiveModule === 'extensions' ? ' extensions-mode' : ''}${workspaceMode && SIDEBAR_TAB_MODULES.includes(effectiveModule) ? ' workspace-mode' : ''}${uiPrefs.showSummary ? '' : ' hide-summaries'}`}>
      <div className={isSidebarOpen ? 'sidebar-overlay show' : 'sidebar-overlay'} onClick={() => setIsSidebarOpen(false)} />
      <SupportBanner user={activeUser}/>
      <WhatsNewOnUpdate/>

      <div className="app-body">
      <AppSidebar />
      <AppTopbar />

      <main className="page-content">
          <Suspense fallback={<PageSkeleton variant={skeletonVariant(effectiveModule)} />}>
          {(dataLoading && !(effectiveModule === 'extensions' && menuReady)) || sidebarMoving ? <PageSkeleton variant={skeletonVariant(effectiveModule)} /> : <>
          {/* A module this user / organisation can't use (switched off, no permission, not available) → the home page */}
          {/* Keyed by path: every page change replays the enter animation */}
          <div className="page-anim" key={location.pathname}>
          {/* A crash inside one page stays inside the page area; changing page remounts (resets) it */}
          <ErrorBoundary inPage>
          {activeModule !== effectiveModule ? <Navigate to={homePath} replace/> : <Routes>
          <Route path="/" element={<Navigate to={homePath} replace/>}/>
          <Route path="*" element={<Navigate to={homePath} replace/>}/>
          <Route path="/dashboard" element={(
            <DashboardPage
              salesOrders={salesOrders}
              posOrders={posOrders}
              sfData={sfData}
              pfData={pfData}
              products={products}
              productCategories={productCategories}
              inventoryData={inventoryData}
              customers={customers}
              vendors={vendors}
              coaList={coaList}
              ledgers={ledgers}
            />
          )}/>
          <Route path="/coa" element={(
            !userCan('coa:read')
              ? <div className="module-card"><p className="notice">No permission to view COA.</p></div>
              : <CoaPage
                  accounts={coaList}
                  accountingStyle={styleOf(sysConfig)}
                  onUpdate={newArr => apiSync.sync('/coa', coaList, newArr, setCoaList)}
                  onReplace={setCoaList}
                  canWrite={userCan('coa:write')}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                  onModuleChange={(mod, tab) => { handleModuleChange(mod as ModuleKey); if (tab) setLedgerTab(tab as LedgersTab) }}
                  showVouchers={!!moduleAccess['accounting-vouchers']}
                />
          )}/>

          <Route path="/ledgers" element={(
            !userCan('ledger:read')
              ? <div className="module-card"><p className="notice">No permission to view ledgers.</p></div>
              : ['tb', 'daybook', 'cashflow', 'bankreco', 'pl', 'bs'].includes(ledgerTab)
              ? <AccountBooks
                  tab={ledgerTab as 'tb' | 'daybook' | 'cashflow' | 'bankreco' | 'pl' | 'bs'}
                  accountingStyle={styleOf(sysConfig)}
                  branches={branches}
                  canWrite={userCan('ledger:write')}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                  onOpenStatement={code => { try { sessionStorage.setItem('boss.soaAccount', code) } catch { /* private mode */ } setLedgerTab('soa') }}
                />
              : <LedgersPage
                  entries={ledgers}
                  onPosted={saved => setLedgers(prev => [...prev, ...saved])}
                  coaList={coaList}
                  branches={branches}
                  sysConfig={sysConfig}
                  onSysConfigChange={setSysConfig}
                  canWrite={userCan('ledger:write')}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                  tab={ledgerTab as 'journal' | 'soa'}
                  onModuleChange={(mod, tab) => { handleModuleChange(mod as ModuleKey); if (tab) setLedgerTab(tab as LedgersTab) }}
                  showVouchers={!!moduleAccess['accounting-vouchers']}
                />
          )}/>

          <Route path="/purchases" element={(
            !userCan('purchase:read')
              ? <div className="module-card"><p className="notice">No permission to view purchases.</p></div>
              : <PurchasesPage
                  vendors={vendors}
                  branches={branches}
                  products={products}
                  canWrite={userCan('purchase:write')}
                  canBulkDelete={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'}
                  tenantId={activeUser.tenantId}
                  activeTab={purchaseTab}
                  onTabChange={tab => setPurchaseTab(tab as PurchaseTab)}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                  gstEnabled={sysConfig.gstEnabled}
                  onGoToVendors={() => navigate('/vendors')}
                />
          )}/>

          <Route path="/sales" element={(
            !userCan('sales:read')
              ? <div className="module-card"><p className="notice">No permission to view sales.</p></div>
              : <SalesPage
                  orders={salesOrders}
                  customers={customers}
                  branches={branches}
                  products={products}
                  inventoryData={inventoryData}
                  onInventoryUpdate={handleInventoryUpdate}
                  onUpdate={(newArr: SalesOrder[]) => apiSync.sync('/sales', salesOrders, newArr, setSalesOrders)}
                  canWrite={userCan('sales:write')}
                  canBulkDelete={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'}
                  tenantId={activeUser.tenantId}
                  activeTab={salesTab}
                  onTabChange={tab => setSalesTab(tab as SalesTab)}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => { addToast('success', msg); reloadSalesFlow() }}
                  gstEnabled={sysConfig.gstEnabled}
                  onGoToProducts={() => navigate('/products')}
                  sfData={sfData}
                />
          )}/>

          <Route path="/purchase-flow" element={(
            !userCan('pf:read')
              ? <div className="module-card"><p className="notice">No permission to view purchase flow.</p></div>
              : <PurchaseFlowPage
                  data={pfData}
                  onUpdate={handlePfUpdate}
                  vendors={vendors}
                  branches={branches}
                  canWrite={userCan('pf:write')}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                />
          )}/>

          <Route path="/sales-flow" element={(
            !userCan('sf:read')
              ? <div className="module-card"><p className="notice">No permission to view sales flow.</p></div>
              : <SalesFlowPage
                  data={sfData}
                  onUpdate={handleSfUpdate}
                  customers={customers}
                  branches={branches}
                  canWrite={userCan('sf:write')}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                />
          )}/>

          <Route path="/customers" element={(
            !userCan('customer:read')
              ? <div className="module-card"><p className="notice">No permission to view customers.</p></div>
              : <CustomersPage
                  customers={customers}
                  onUpdate={(newArr, onCreated) => apiSync.sync('/customers', customers, newArr, setCustomers, onCreated)}
                  groups={customerGroups}
                  onGroupsUpdate={newArr => apiSync.sync('/customers/groups', customerGroups, newArr, setCustomerGroups)}
                  onReload={reloadList('/customers', setCustomers)}
                  onReloadGroups={reloadList('/customers/groups', setCustomerGroups)}
                  canWrite={userCan('customer:write')}
                  canImport={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                  activeTab={customerTab}
                  onTabChange={tab => setCustomerTab(tab as CustomerTab)}
                  salesInvoices={sfData.invoices}
                />
          )}/>

          <Route path="/vendors" element={(
            !userCan('vendor:read')
              ? <div className="module-card"><p className="notice">No permission to view vendors.</p></div>
              : <VendorsPage
                  vendors={vendors}
                  groups={vendorGroups}
                  onUpdate={newArr => apiSync.sync('/vendors', vendors, newArr, setVendors)}
                  onGroupsUpdate={newArr => apiSync.sync('/vendors/groups', vendorGroups, newArr, setVendorGroups)}
                  onReload={reloadList('/vendors', setVendors)}
                  onReloadGroups={reloadList('/vendors/groups', setVendorGroups)}
                  activeTab={vendorTab}
                  onTabChange={setVendorTab}
                  canWrite={userCan('vendor:write')}
                  canImport={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                />
          )}/>

          <Route path="/products" element={(
            !userCan('product:read')
              ? <div className="module-card"><p className="notice">No permission to view products.</p></div>
              : <ProductsPage
                  products={products}
                  categories={productCategories}
                  onUpdate={newArr => apiSync.sync('/products', products, newArr, setProducts)}
                  onUpdateCategories={newArr => apiSync.sync('/products/categories', productCategories, newArr, setProductCategories)}
                  onReload={reloadList('/products', setProducts)}
                  onReloadCategories={reloadList('/products/categories', setProductCategories)}
                  canWrite={userCan('product:write')}
                  canImport={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'}
                  canBulkDelete={activeUser.role === 'Admin' || activeUser.role === 'Super Admin'}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                  activeTab={productTab}
                  onTabChange={tab => setProductTab(tab as ProductTab)}
                  gstRates={sysConfig.gstRates}
                  movements={userCan('inventory:read') ? inventoryData.movements : undefined}
                  onOpenInventory={userCan('inventory:read') ? id => { setInventoryFocus(id); setInventoryTab('stocks'); navigate('/inventory') } : undefined}
                />
          )}/>

          <Route path="/inventory" element={(
            !userCan('inventory:read')
              ? <div className="module-card"><p className="notice">No permission to view inventory.</p></div>
              : <InventoryPage
                  data={inventoryData}
                  products={products}
                  onUpdate={handleInventoryUpdate}
                  onReload={reloadInventory}
                  canWrite={userCan('inventory:write')}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                  activeTab={inventoryTab}
                  onTabChange={tab => setInventoryTab(tab as InventoryTab)}
                  onGoToProducts={() => navigate('/products')}
                  focusProductId={inventoryFocus}
                  onFocusConsumed={() => setInventoryFocus(null)}
                />
          )}/>

          <Route path="/warehouse" element={(
            !moduleAccess.warehouse
              ? <div className="module-card"><p className="notice">No permission to view warehouse.</p></div>
              : <WarehousePage
                  data={inventoryData}
                  onDirectUpdate={setInventoryData}
                  activeTab={warehouseTab}
                  onTabChange={setWarehouseTab}
                  canWrite   // add / edit / delete: per tab, by the role (WarehousePage)
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                />
          )}/>

          <Route path="/pos" element={(
            !userCan('pos:read')
              ? <div className="module-card"><p className="notice">No permission to view POS.</p></div>
              : <POSPage
                  products={products}
                  categories={productCategories}
                  customers={customers}
                  orders={posOrders}
                  canWrite={userCan('pos:write')}
                  tenantId={activeUser.tenantId}
                  cashierId={activeUser.id}
                  cashierName={activeUser.name}
                  posConfig={posConfig}
                  onUpdateConfig={setPosConfig}
                  cashSessions={posCashSessions}
                  onUpdateSessions={handlePosSessionsUpdate}
                  initialView={posView}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                  onCheckout={handlePosCheckout}
                  onVoid={handlePosVoid}
                  gstEnabled={sysConfig.gstEnabled}
                  gstin={companyGstin}
                />
          )}/>

          <Route path="/branch" element={(
            !userCan('branch:manage')
              ? <div className="module-card"><p className="notice">Branch Management access required.</p></div>
              : <BranchPage
                  branches={branches}
                  onUpdate={newArr => apiSync.sync('/branches', branches, newArr, setBranches)}
                  canWrite={userCan('branch:manage')}
                  tenantId={activeUser.tenantId}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                />
          )}/>

          <Route path="/users" element={(
            <UsersPage
              users={users}
              branches={branches}
              onUpdate={newArr => apiSync.sync('/users', users, newArr, setUsers)}
              onAdd={async (form) => {
                const saved = await api.post<AppUser>('/users', form)
                setUsers(prev => [...prev, saved])
              }}
              canWrite={userCan('users:write')}
              tenantId={activeUser.tenantId}
              currentUserRole={activeUser.role}
              customRoles={customRoleNames}
              onError={msg => addToast('error', msg)}
              onSuccess={msg => addToast('success', msg)}
            />
          )}/>

          <Route path="/activity-log" element={<ActivityLogPage/>}/>

          <Route path="/roles" element={(
            <RolesPage
              canManage={userCan('roles:manage')}
              currentUserRole={activeUser.role}
              roleRecords={roleRecords}
              onRolesUpdate={setRoleRecords}
              visibleModules={roleModuleKeys}
            />
          )}/>

          <Route path="/departments" element={(
            <DepartmentsPage
              canWrite={userCan('departments:write')}
              tenantId={activeUser.tenantId}
              onError={msg => addToast('error', msg)}
              onSuccess={msg => addToast('success', msg)}
            />
          )}/>

          <Route path="/localization" element={(
            <LocalizationPage
              canWrite={userCan('localization:manage')}
              onError={msg => addToast('error', msg)}
              onSuccess={msg => addToast('success', msg)}
            />
          )}/>

          <Route path="/email" element={(
            <EmailPage
              isSuperAdmin={activeUser.role === 'Super Admin'}
              canWrite={userCan('email:manage')}
              onError={msg => addToast('error', msg)}
              onSuccess={msg => addToast('success', msg)}
            />
          )}/>

          <Route path="/templates" element={(
            <TemplatesPage
              canWrite={userCan('templates:manage')}
              onError={msg => addToast('error', msg)}
              onSuccess={msg => addToast('success', msg)}
            />
          )}/>

          <Route path="/tenants" element={(
            <TenantsPage
              tenants={tenants}
              onUpdate={(newArr, onCreated) => apiSync.sync('/tenants', tenants, newArr, setTenants, onCreated)}
              onReload={() => { api.get<Tenant[]>('/tenants').then(setTenants).catch(() => {}) }}
              canWrite={userCan('tenant:write')}
              onError={msg => addToast('error', msg)}
              onSuccess={msg => addToast('success', msg)}
              allModules={MODULE_REGISTRY
                .filter(m => !(['tenants', 'config'] as ModuleKey[]).includes(m.key) && isModuleAvailable(m.key))
                .map(m => ({ key: m.key, label: m.label, category: m.category as string, icon: m.icon }))}
              globalModules={enabledModules}
              defaultModules={DEFAULT_ENABLED}
              lockedModules={LOCKED_MODULE_KEYS}
            />
          )}/>

          <Route path="/documents" element={(
            <DocumentsPage documents={documents} onAdd={async d => {
              try {
                const saved = await api.post<Document>('/documents', d)
                setDocuments(prev => [saved, ...prev])
                addToast('success', `${saved.name} uploaded`)
                return true
              } catch (e) { addToast('error', e instanceof Error ? e.message : 'Upload failed'); return false }
            }} onDelete={async id => {
              try {
                await api.delete(`/documents/${id}`)
                setDocuments(prev => prev.filter(d => d.id !== id))
                addToast('success', 'File deleted')
              } catch (e) { addToast('error', e instanceof Error ? e.message : 'Could not delete the file') }
            }}
            folders={folders}
            onAddFolder={async f => {
              try {
                const saved = await api.post<DocFolder>('/documents/folders', f)
                setFolders(prev => [...prev, saved])
                addToast('success', `Folder "${saved.name}" created`)
              } catch (e) { addToast('error', e instanceof Error ? e.message : 'Could not create the folder') }
            }}
            onDeleteFolder={async id => {
              try {
                await api.delete(`/documents/folders/${id}`)
                // Sub-folders go with it and their files move to My Drive — reload both from the server
                const [docs, fols] = await Promise.all([api.get<Document[]>('/documents'), api.get<DocFolder[]>('/documents/folders')])
                setDocuments(docs); setFolders(fols)
                addToast('success', 'Folder deleted — its files moved to My Drive')
              } catch (e) { addToast('error', e instanceof Error ? e.message : 'Could not delete the folder') }
            }}
            canWrite={userCan('documents:write')} currentUser={activeUser.name} tenantId={activeUser.tenantId}
            moduleRefs={{
              'sales-order':        salesOrders.map(o => ({ id: o.id, no: o.soNo })),
              'sales-invoice':      sfData.invoices.map(i => ({ id: i.id, no: i.sinvNo })),
              'purchase-order':     pfData.orders.map(o => ({ id: o.id, no: o.pfPoNo })),
              'purchase-invoice':   pfData.invoices.map(i => ({ id: i.id, no: i.pinvNo })),
              'purchase-grn':       pfData.grns.map(g => ({ id: g.id, no: g.grnNo })),
              'sales-delivery':     sfData.deliveryVouchers.map(d => ({ id: d.id, no: d.dvNo })),
              'credit-note':        sfData.creditNotes.map(c => ({ id: c.id, no: c.cnNo })),
              'debit-note':         pfData.debitNotes.map(n => ({ id: n.id, no: n.dnNo })),
              'proposal':           sfData.proposals.map(p => ({ id: p.id, no: p.propNo })),
              'proforma':           sfData.proformaInvoices.map(p => ({ id: p.id, no: p.piNo })),
              'stock-movement':     [],
              'stock-adjustment':   [],
              'customer':           customers.map(c => ({ id: c.id, no: String(c.id) })),
              'vendor':             vendors.map(v => ({ id: v.id, no: String(v.id) })),
              'product':            products.map(p => ({ id: p.id, no: String(p.id) })),
              'general':            [],
            } satisfies Record<DocLinkedModule, { id: number; no: string }[]>}
            />
          )}/>

          <Route path="/notifications" element={(
            <NotificationsPage notifications={notifications}/>
          )}/>

          <Route path="/config" element={(
            <ConfigPage config={sysConfig} onChange={setSysConfig} featureFlags={featureFlags} onToggleFlag={toggleFlag}
              canManage={userCan('config:manage')}
              tenants={tenants} onTenantsChange={newArr => apiSync.sync('/tenants', tenants, newArr, setTenants)} activeTenantId={activeUser.tenantId}
              activeUser={activeUser}
              syncInstalled={new Set((['documents', 'pos'] as ModuleKey[]).filter(k => enabledModules[k]))}
              onInstall={handleExtInstall}
              onUninstall={handleExtUninstall}
              extensionConfigs={extensionConfigs}
              onExtConfigChange={handleExtConfigChange}
            />
          )}/>

          <Route path="/accounting-vouchers" element={(
            !userCan('ledger:read')
              ? <div className="module-card"><p className="notice">No permission to view vouchers.</p></div>
              : <VouchersPage
                  canWrite={userCan('ledger:write')}
                  coaList={coaList}
                  tenantId={activeUser.tenantId}
                  companyName={tenants.find(t => t.id === activeUser.tenantId)?.name ?? ''}
                  onPosted={() => api.get<LedgerEntry[]>('/ledger').then(setLedgers).catch(() => {})}
                  onModuleChange={(mod, tab) => { handleModuleChange(mod as ModuleKey); if (tab) setLedgerTab(tab as LedgersTab) }}
                  onError={msg => addToast('error', msg)}
                  onSuccess={msg => addToast('success', msg)}
                />
          )}/>

          <Route path="/reports" element={(
            !userCan('reports:read')
              ? <div className="module-card"><p className="notice">Reports permission required.</p></div>
              : <ReportsPage activeUser={activeUser} gstEnabled={sysConfig.gstEnabled}/>
          )}/>

          <Route path="/gst" element={(
            !userCan('gst:read')
              ? <div className="module-card"><p className="notice">GST access permission required.</p></div>
              : <GSTPage
                  activeTab={gstTab}
                  onTabChange={tab => setGstTab(tab)}
                  sysConfig={gstConfig}
                  onConfigChange={({ gstin: _gstin, ...c }) => setSysConfig(c)}
                  canWrite={userCan('gst:write')}
                  products={products}
                  onProductsUpdate={newArr => apiSync.sync('/products', products, newArr, setProducts)}
                  tenantId={activeUser.tenantId}
                />
          )}/>

          <Route path="/extensions" element={activeUser.role !== 'Super Admin' && !activeUser.support ? <Navigate to="/" replace/> : (
            <ExtensionsPage
              activeUser={activeUser}
              onSuccess={msg => addToast('success', msg)}
              syncInstalled={new Set((['documents', 'pos', 'crm', 'accounting-vouchers', 'travel', 'ecommerce', 'chatbot', 'hrm', 'vehicle', 'assets', 'projects', 'payroll', 'helpdesk', 'whatsapp', 'budget', 'recruitment', 'maintenance', 'surveys', 'mrp'] as ModuleKey[]).filter(k => menuFlags[k]))}
              onInstall={userCan('ext:install') ? handleExtInstall : undefined}
              onUninstall={userCan('ext:install') ? handleExtUninstall : undefined}
              onClose={() => navigate(-1)}
              adminMode={userCan('ext:manage')}
              extensionConfigs={extensionConfigs}
              onExtConfigChange={userCan('ext:manage') ? handleExtConfigChange : undefined}
            />
          )}/>

          <Route path="/plans" element={(
            !userCan('plan:manage')
              ? <div className="module-card"><p className="notice">Plans management is restricted to Super Admin.</p></div>
              : <PlansPage
                  plans={planList}
                  onUpdate={newArr => apiSync.sync('/plans', planList, newArr, setPlanList)}
                  onSuccess={msg => addToast('success', msg)}
                  onError={msg => addToast('error', msg)}
                />
          )}/>

          <Route path="/plan-upgrade" element={(
            <PlanUpgradePage
              currentRole={activeUser.role}
              tenantId={activeUser.tenantId}
              tenants={tenants}
              onSuccess={msg => addToast('success', msg)}
              onError={msg => addToast('error', msg)}
            />
          )}/>

          <Route path="/plan-upgrade-logs" element={(
            !userCan('saas:admin')
              ? <div className="module-card"><p className="notice">Plan upgrade logs are restricted to Super Admin.</p></div>
              : <PlanUpgradeLogsPage onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/error-logs" element={(
            !userCan('saas:admin')
              ? <div className="module-card"><p className="notice">The error log is restricted to the platform Super Admin.</p></div>
              : <ErrorLogsPage onError={msg => addToast('error', msg)} onSuccess={msg => addToast('success', msg)} />
          )}/>

          <Route path="/crm" element={(
            !userCan('crm:read')
              ? <div className="module-card"><p className="notice">CRM access required.</p></div>
              : <CrmPage
                  canWrite={userCan('crm:write')}
                  tenantId={activeUser.tenantId}
                  activeTab={crmTab}
                  onTabChange={setCrmTab}
                  customers={customers.filter(c => !c.deletedAt)}
                  onCustomerCreated={c => setCustomers(p => [...p, { ...(c as unknown as Customer), creditLimit: Number(c.creditLimit) || 0 }])}
                  userName={activeUser.name}
                  onSuccess={msg => addToast('success', msg)}
                  onError={msg => addToast('error', msg)}
                />
          )}/>

          <Route path="/hrm" element={(
            !userCan('hrm:read')
              ? <div className="module-card"><p className="notice">HRM access required.</p></div>
              : <HrmPage canWrite={userCan('hrm:write')} activeTab={hrTab} onTabChange={setHrTab} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/vehicle" element={(
            !userCan('vehicle:read')
              ? <div className="module-card"><p className="notice">Fleet Management access required.</p></div>
              : <VehiclePage canWrite={userCan('vehicle:write')} tenantId={activeUser.tenantId} activeTab={fleetTab} onTabChange={setFleetTab} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/chatbot" element={(
            !userCan('chatbot:read')
              ? <div className="module-card"><p className="notice">AI Chatbot access required.</p></div>
              : <ChatbotPage canAdmin={['Super Admin', 'Admin'].includes(activeUser.role)} canReply={userCan('chatbot:write')} travelOn={!!moduleAccess['travel']}
                  activeTab={chatTab} onTabChange={setChatTab}
                  onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/ecommerce" element={(
            !userCan('ecommerce:read')
              ? <div className="module-card"><p className="notice">E-Commerce access required.</p></div>
              : <EcommercePage canWrite={userCan('ecommerce:write')} canAdmin={['Super Admin', 'Admin'].includes(activeUser.role)}
                  activeTab={ecomTab} onTabChange={setEcomTab}
                  onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/travel" element={(
            !userCan('travel:read')
              ? <div className="module-card"><p className="notice">Tours &amp; Travel access required.</p></div>
              : <TravelPage canWrite={userCan('travel:write')} fleetOn={!!moduleAccess['vehicle']}
                  companyName={tenants.find(t => t.id === activeUser.tenantId)?.name ?? ''}
                  activeTab={travelTab} onTabChange={setTravelTab}
                  onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/assets" element={(
            !userCan('assets:read')
              ? <div className="module-card"><p className="notice">Asset Management access required.</p></div>
              : <AssetsPage canWrite={userCan('assets:write')} tenantId={activeUser.tenantId} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/projects" element={(
            !userCan('projects:read')
              ? <div className="module-card"><p className="notice">Project Management access required.</p></div>
              : <ProjectsPage canWrite={userCan('projects:write')} tenantId={activeUser.tenantId} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/mrp" element={(
            !userCan('mrp:read')
              ? <div className="module-card"><p className="notice">Manufacturing access required.</p></div>
              : <ManufacturingPage canWrite={userCan('mrp:write')} activeTab={mfgTab} onTabChange={setMfgTab} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/payroll" element={(
            !userCan('payroll:read')
              ? <div className="module-card"><p className="notice">Payroll access required.</p></div>
              : <PayrollPage canWrite={userCan('payroll:write')} activeTab={payTab} onTabChange={setPayTab} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/helpdesk" element={(
            !userCan('helpdesk:read')
              ? <div className="module-card"><p className="notice">Helpdesk access required.</p></div>
              : <HelpdeskPage canWrite={userCan('helpdesk:write')} tenantId={activeUser.tenantId} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/whatsapp" element={(
            !userCan('whatsapp:read')
              ? <div className="module-card"><p className="notice">WhatsApp Messaging access required.</p></div>
              : <WhatsappPage canWrite={userCan('whatsapp:write')} canAdmin={['Super Admin', 'Admin'].includes(activeUser.role)} activeTab={waTab} onTabChange={setWaTab} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/budget" element={(
            !userCan('budget:read')
              ? <div className="module-card"><p className="notice">Budget Management access required.</p></div>
              : <BudgetPage canWrite={userCan('budget:write')} tenantId={activeUser.tenantId} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/recruitment" element={(
            !userCan('recruitment:read')
              ? <div className="module-card"><p className="notice">Recruitment access required.</p></div>
              : <RecruitmentPage canWrite={userCan('recruitment:write')} tenantId={activeUser.tenantId} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/maintenance" element={(
            !userCan('maintenance:read')
              ? <div className="module-card"><p className="notice">Maintenance access required.</p></div>
              : <MaintenancePage canWrite={userCan('maintenance:write')} tenantId={activeUser.tenantId} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/surveys" element={(
            !userCan('surveys:read')
              ? <div className="module-card"><p className="notice">Surveys access required.</p></div>
              : <SurveysPage canWrite={userCan('surveys:write')} tenantId={activeUser.tenantId} onSuccess={msg => addToast('success', msg)} onError={msg => addToast('error', msg)} />
          )}/>

          <Route path="/support" element={(
            !userCan('support:read')
              ? <div className="module-card"><p className="notice">Support access required.</p></div>
              : <SupportPage
                  canWrite={userCan('support:write')}
                  isPlatform={activeUser.role === 'Super Admin'}
                  tenantId={activeUser.tenantId}
                  activeUserName={activeUser.name}
                  onSuccess={msg => addToast('success', msg)}
                  onError={msg => addToast('error', msg)}
                />
          )}/>

          <Route path="/workspace" element={<WorkspacePage/>}/>

          <Route path="/settings" element={(
            !userCan('settings:manage')
              ? <div className="module-card"><p className="notice">Settings permission required.</p></div>
              : <SettingsPage
                  config={sysConfig}
                  onChange={setSysConfig}
                  activeUser={activeUser}
                  onSuccess={msg => addToast('success', msg)}
                  onError={msg => addToast('error', msg)}
                  tenants={tenants}
                  onTenantUpdated={updated => setTenants(prev => prev.map(t => t.id === updated.id ? { ...t, ...updated } : t))}
                  onUpgrade={() => handleModuleChange('plan-upgrade')}
                />
          )}/>
          </Routes>}
          </ErrorBoundary>
          </div>
          </>}
          </Suspense>
        </main>
      </div>
      <GlobalTooltip enabled={uiPrefs.showTooltips}/>
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
      {/* In-app AI assistant (AI Chatbot extension) — every signed-in user of an organisation that has it */}
      {moduleAccess['chatbot'] && effectiveModule !== 'pos' && (
        <Suspense fallback={null}><AssistantPanel userName={activeUser.name}/></Suspense>
      )}

      {planLimitMsg && (
        <PlanLimitModal
          message={planLimitMsg}
          plans={planList}
          currentRole={activeUser.role}
          tenantId={activeUser.tenantId}
          tenants={tenants}
          currentPlanId={tenants.find(t => t.id === activeUser.tenantId)?.planId}
          onClose={() => setPlanLimitMsg(null)}
        />
      )}

      {/* ── Workspace / App Mode confirm modal ── */}
      {modeConfirm && (
        <div className="mode-confirm-overlay">
          <div className="mode-confirm-modal" onClick={e => e.stopPropagation()}>
            <div className="mode-confirm-header">
              <div className="mode-confirm-icon">
                {modeConfirm.toMode === 'workspace'
                  ? <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
                  : <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/><rect x="3" y="3" width="18" height="18" rx="2"/></svg>
                }
              </div>
              <h3 className="mode-confirm-title">
                {modeConfirm.toMode === 'workspace' ? 'Switch to Workspace?' : 'Switch to App Mode?'}
              </h3>
            </div>
            <p className="mode-confirm-desc">
              {modeConfirm.toMode === 'workspace'
                ? 'You’ll be taken to the Workspace launcher. Please make sure any unsaved work is saved before switching.'
                : 'You’ll enter App Mode with the full sidebar and navigation. Please save any unsaved work before continuing.'}
            </p>
            <div className="mode-confirm-actions">
              <button className="mode-confirm-cancel" onClick={() => setModeConfirm(null)}>Stay Here</button>
              <button className="mode-confirm-ok" onClick={() => { doModuleChange(modeConfirm.targetKey); setModeConfirm(null) }}>
                {modeConfirm.toMode === 'workspace' ? 'Go to Workspace' : 'Enter App Mode'}
              </button>
            </div>
          </div>
        </div>
      )}

      <Suspense fallback={null}>
      {showProfile && (
        <ProfileModal
          user={activeUser}
          tenants={tenants}
          onClose={() => setShowProfile(false)}
          onSave={onUserUpdate}
          onSuccess={msg => addToast('success', msg)}
        />
      )}
      </Suspense>
    </div>
    </ShellContext.Provider>
    {bootPhase !== 'done' && bootLoader}
  </>)
}

export default App
