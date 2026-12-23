// ─── Core ERP Types ──────────────────────────────────────────────────────────
import type React from 'react'

export type Role =
  | 'Super Admin'
  | 'Admin'
  | 'Finance Manager'
  | 'Branch Accountant'
  | 'Auditor'

export type Permission =
  // ── Platform-level (SaaS Super Admin only) ────────────────────────────────
  | 'saas:admin'
  | 'tenant:read'    | 'tenant:write'
  | 'config:manage'
  | 'plan:manage'
  | 'ext:manage'
  // ── Tenant-level ─────────────────────────────────────────────────────────
  | 'ext:install'
  | 'branding:manage'
  | 'branch:manage'
  | 'settings:manage'
  | 'users:read'     | 'users:write'
  | 'roles:manage'
  | 'documents:read' | 'documents:write'
  | 'notifications:read'
  // ── Operational ───────────────────────────────────────────────────────────
  | 'coa:read'       | 'coa:write'
  | 'ledger:read'    | 'ledger:write'
  | 'purchase:read'  | 'purchase:write'
  | 'sales:read'     | 'sales:write'
  | 'pf:read'        | 'pf:write'
  | 'sf:read'        | 'sf:write'
  | 'customer:read'  | 'customer:write'
  | 'vendor:read'    | 'vendor:write'
  | 'product:read'   | 'product:write'
  | 'inventory:read' | 'inventory:write'
  | 'reports:read'
  | 'pos:read'        | 'pos:write'
  | 'crm:read'        | 'crm:write'
  | 'hrm:read'         | 'hrm:write'
  | 'vehicle:read'     | 'vehicle:write'
  | 'travel:read'      | 'travel:write'
  | 'ecommerce:read'   | 'ecommerce:write'
  | 'chatbot:read'     | 'chatbot:write'
  | 'assets:read'      | 'assets:write'
  | 'projects:read'    | 'projects:write'
  | 'payroll:read'     | 'payroll:write'
  | 'mrp:read'         | 'mrp:write'
  | 'helpdesk:read'    | 'helpdesk:write'
  | 'whatsapp:read'    | 'whatsapp:write'
  | 'budget:read'      | 'budget:write'
  | 'recruitment:read' | 'recruitment:write'
  | 'maintenance:read' | 'maintenance:write'
  | 'surveys:read'     | 'surveys:write'
  | 'support:read'     | 'support:write'
  | 'departments:read' | 'departments:write'
  | 'localization:manage'
  | 'email:manage'
  | 'templates:manage'
  | 'gst:read'        | 'gst:write'

export type ModuleKey =
  | 'dashboard'
  | 'coa'
  | 'ledgers'
  | 'purchases'
  | 'sales'
  | 'purchase-flow'
  | 'sales-flow'
  | 'customers'
  | 'vendors'
  | 'products'
  | 'inventory'
  | 'warehouse'
  | 'branch'
  | 'settings'
  | 'users'
  | 'activity-log'
  | 'roles'
  | 'tenants'
  | 'documents'
  | 'notifications'
  | 'config'
  | 'extensions'
  | 'reports'
  | 'pos'
  | 'crm'
  | 'hrm'
  | 'vehicle'
  | 'assets'
  | 'projects'
  | 'payroll'
  | 'mrp'
  | 'helpdesk'
  | 'whatsapp'
  | 'budget'
  | 'recruitment'
  | 'maintenance'
  | 'surveys'
  | 'plans'
  | 'plan-upgrade'
  | 'plan-upgrade-logs'
  | 'error-logs'
  | 'support'
  | 'departments'
  | 'localization'
  | 'email'
  | 'workspace'
  | 'website'
  | 'gst'
  | 'templates'
  | 'accounting-vouchers'
  | 'travel'
  | 'ecommerce'
  | 'chatbot'

export type ModuleCategory =
  | 'Core' | 'Sales' | 'Procurement' | 'Inventory' | 'Warehouse' | 'Finance'
  | 'HR' | 'Operations' | 'Support' | 'Administration' | 'Reports' | 'Communication'
  | 'Admin' | 'Access' | 'Communication' | 'Config' | 'Business'

export type ModuleManifest = {
  key: ModuleKey
  label: string
  title: string
  icon: React.ReactNode
  requiredPermission?: Permission
  category: ModuleCategory
}

// ─── Subscription Plan ────────────────────────────────────────────────────────
export type Plan = {
  id: number
  name: string
  description: string
  monthlyPrice: number
  annualPrice: number
  currency: string
  maxUsers: number
  maxBranches: number
  maxWarehouses: number
  maxProducts: number        // -1 = unlimited
  maxInvoices: number        // -1 = unlimited
  maxCustomers: number       // -1 = unlimited
  maxVendors: number         // -1 = unlimited
  documentStorageMb: number  // 0 = none
  freeExtensions: number
  reportLevel: 'Basic' | 'Advanced' | 'Custom'
  supportLevel: 'Payable' | 'Free' | 'Priority'
  includedModules: ModuleKey[]
  features: string[]
  status: 'Active' | 'Draft' | 'Archived'
  isPopular?: boolean
  isPlatform?: boolean
  createdAt: string
}

// ─── Plan Upgrade Audit Log ──────────────────────────────────────────────────
export type PlanUpgradeLog = {
  id: number
  tenantId: number
  tenantName: string
  tenantCode: string
  fromPlanId: number | null
  fromPlanName: string
  toPlanId: number
  toPlanName: string
  upgradedById: number | null
  upgradedByEmail: string
  upgradedByName: string
  notes: string
  createdAt: string
}

// ─── Tenant ───────────────────────────────────────────────────────────────────
export type Tenant = {
  id: number
  code: string
  name: string
  currency: string
  timezone: string
  gstNo: string
  phone?: string
  address?: string
  email?: string
  website?: string
  tagline?: string
  planId?: number | null
  /** Own sign-in address: <subdomain>.<base domain> */
  subdomain?: string | null
  status: 'Active' | 'Suspended'
  createdAt: string
  theme?: AppTheme
  moduleOverrides?: Partial<Record<ModuleKey, boolean>>
}

// ─── User & Access ────────────────────────────────────────────────────────────
export type AppUser = {
  id: number
  name: string
  email: string
  role: Role
  tenantId: number
  status: 'Active' | 'Inactive'
  lastLogin?: string
  /** Signed in with a generated password — must set their own before using the app */
  mustChangePassword?: boolean
  /** Branch the user works in; branch users only see that branch's records */
  branchCode?: string
  /** Platform support session: the Super Admin working inside this organisation as its Admin */
  support?: { name: string; email: string; tenantName?: string }
}

export type RoleDefinition = {
  name: Role
  permissions: Permission[]
  description: string
}

export type RoleRecord = {
  id: number
  name: string
  description: string
  permissions: Permission[]
  isCustom: boolean
  tenantId: number
  createdAt: string
}

// ─── Theme & Config ───────────────────────────────────────────────────────────
export type AccountingMethod = 'Cash' | 'Accrual'

export type AppTheme = {
  primaryColor: string
  darkColor: string
  accentColor: string
  lightTint: string
  midTint: string
  tintBg: string
  logoText?: string
  brandName?: string
  logoUrl?: string
  /** Version of the home-screen icon drawn from the logo / initials (services/appIcon.ts) */
  appIconKey?: string
}

/** A named GST rate slab managed from GST Management */
export type GstRate = {
  id: string          // uuid / nanoid
  label: string       // e.g. "Standard Rate", "Luxury"
  rate: number        // 0 | 5 | 12 | 18 | 28 | custom
  isDefault?: boolean // pre-populate on new products
}

/** GST → Settings — how the organisation files (server/routes/gst.ts) */
export type GstSettings = {
  businessType: 'regular' | 'composition' | 'sez' | 'unregistered'
  /** Monthly, or quarterly under QRMP (composition dealers: CMP-08 every quarter) */
  filingFrequency: 'monthly' | 'quarterly'
  /** Composition tax rate (%) */
  compositionRate: number
  reverseCharge: boolean
  eInvoicing: boolean
  /** A line without an HSN code is an error in the checks before filing */
  hsnMandatory: boolean
  /** HSN codes need 6 digits (else 4) */
  turnoverAbove5Cr: boolean
  /** Date of GST registration — returns and checks start here (null: registered for all the books) */
  registeredFrom?: string | null
}

export type SystemConfig = {
  fiscalYear: string
  baseCurrency: string
  timezone: string
  gstEnabled: boolean
  defaultGstType?: 'cgst_sgst' | 'igst'
  gstin?: string
  /** Custom GST rate slabs managed from GST Management → Rates tab */
  gstRates?: GstRate[]
  /** GST → Settings (saved by PUT /api/gst/settings): business type, filing frequency, HSN rules … */
  gstSettings?: GstSettings | null
  /** Prefix for tax invoices, e.g. "INV" → INV-001 */
  gstInvoicePrefix?: string
  /** Prefix for bill of supply (composition / exempt), e.g. "BOS" */
  gstBillOfSupplyPrefix?: string
  postingLockDate: string
  backDatedEntries: boolean
  accountingMethod: AccountingMethod
  /** Finance & Tax → Accounting style: 'boss' (default) or 'tally' — Tally's words and groups (display only) */
  accountingStyle?: 'boss' | 'tally'
  /** Business Control → Finance & Tax: prices in whole rupees (rounded when entered and when saved) */
  wholeRupeePrices?: boolean
  theme: AppTheme
  /** Show org-type selection step on the signup / onboarding page */
  enableOrgTypeSelection: boolean
  /** Show the Extensions Marketplace button in the sidebar footer */
  showExtensionsMenu: boolean
  /** Hide module-level tab navigation when in workspace mode */
  workspaceHideTabs: boolean
}

export type FeatureFlag = {
  key: ModuleKey
  label: string
  enabled: boolean
  locked: boolean
}

// ─── Extension Config ─────────────────────────────────────────────────────────
export type ExtensionConfig = {
  key: string
  visible: boolean
  statusOverride: 'default' | 'available' | 'coming-soon'
  priceOverride: string
  billingCycle: 'monthly' | 'annual' | 'one-time' | 'free' | ''
  trialDays: number
  notes: string
}

// ─── Org Type ─────────────────────────────────────────────────────────────────
export type OrgTypeConfig = {
  id: number
  name: string
  description: string
  icon: string          // lucide icon name, e.g. "ShoppingCart"
  defaultModules: ModuleKey[]
  isActive: boolean
  sortOrder: number
  createdAt: string
}

// ─── Shared service result ────────────────────────────────────────────────────
export type ServiceResult<T> = { ok: true; data: T } | { ok: false; error: string }
