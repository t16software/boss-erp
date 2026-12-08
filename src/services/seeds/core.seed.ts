// ─── Core Seed Data (Tenants, Users, Auth, Config) ───────────────────────────
import type { Tenant, AppUser, SystemConfig } from '../../types'
import { DEFAULT_THEME } from '../themes'

export const TENANTS: Tenant[] = [
  { id: 1, code: 'ACME', name: 'Acme Corp',   currency: 'INR', timezone: 'Asia/Kolkata',       gstNo: '33AABCU9603R1ZX', status: 'Active', createdAt: '2025-01-01',
    theme: { ...DEFAULT_THEME, logoText: 'AC', brandName: 'Acme Corp' } },
  { id: 2, code: 'GLOB', name: 'Global Ltd',  currency: 'USD', timezone: 'America/New_York',   gstNo: '', status: 'Active', createdAt: '2025-03-15',
    theme: { primaryColor: '#1d4ed8', darkColor: '#1e3a8a', accentColor: '#38bdf8', lightTint: '#dbeafe', midTint: '#93c5fd', tintBg: '#eff6ff', logoText: 'GL', brandName: 'Global Ltd' } },
]

export const USERS: AppUser[] = [
  { id: 1, name: 'Arun Kumar',      email: 'arun@acme.com',    role: 'Admin',           tenantId: 1, status: 'Active', lastLogin: '2026-04-14 09:10' },
  { id: 2, name: 'Priya S',         email: 'priya@acme.com',   role: 'Finance Manager', tenantId: 1, status: 'Active', lastLogin: '2026-04-13 17:45' },
  { id: 3, name: 'Meena R',         email: 'meena@acme.com',   role: 'Branch Accountant', tenantId: 1, status: 'Active', lastLogin: '2026-04-12 11:20' },
  { id: 4, name: 'External Auditor',email: 'audit@glob.com',   role: 'Auditor',         tenantId: 2, status: 'Active', lastLogin: '2026-04-10 08:00' },
  { id: 5, name: 'Super Root',      email: 'root@freerp.io',   role: 'Super Admin',     tenantId: 1, status: 'Active', lastLogin: '2026-04-14 10:00' },
]

/** Demo password for every account is "demo" */
export const DEMO_CREDENTIALS: Record<string, string> = {
  'arun@acme.com':  'demo',
  'priya@acme.com': 'demo',
  'meena@acme.com': 'demo',
  'audit@glob.com': 'demo',
  'root@freerp.io': 'demo',
}

export const DEFAULT_CONFIG: SystemConfig = {
  fiscalYear: '2026-27',
  baseCurrency: 'INR',
  timezone: 'Asia/Kolkata',
  gstEnabled: true,
  postingLockDate: '2026-03-31',
  backDatedEntries: false,
  accountingMethod: 'Accrual',
  enableOrgTypeSelection: true,
  showExtensionsMenu: true,
  workspaceHideTabs: false,
  theme: { ...DEFAULT_THEME },
}
