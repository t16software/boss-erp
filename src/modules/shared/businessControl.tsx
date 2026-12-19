/**
 * Business Control — the one list of organisation-level settings, used by the sidebar (both modes)
 * and by the tab bar at the top of every Business Control page. Each setting appears exactly once:
 *
 *   Organisation        Company Profile · Branches · Departments
 *   People & Access     Users · Roles & Permissions
 *   Preferences         Finance & Tax · Localization · Invoice Settings · Number Series · Discounts
 *   Documents & Brand   Branding · Templates · Email
 *   Subscription        Billing & Plan
 *
 * Company Profile, Finance & Tax, Invoice Settings, Branding and Billing are sections of the
 * Settings page (module 'settings' + settingsTab); the others are their own modules.
 */
import type { ReactNode } from 'react'
import {
  Building, GitBranch, Building2, Users, ShieldCheck, Landmark, Globe, FileCog, Palette, FileText, Mail, CreditCard, Percent, Hash, History,
} from 'lucide-react'
import type { ModuleKey } from '../../types'
import { useShell, type SettingsTab } from '../../contexts/ShellContext'

export type BcItem = { id: string; label: string; module: ModuleKey; tab?: SettingsTab; icon: ReactNode }
export type BcGroup = { label: string; items: BcItem[] }

export const BC_GROUPS: BcGroup[] = [
  { label: 'Organisation', items: [
    { id: 'company',      label: 'Company Profile',     module: 'settings', tab: 'company', icon: <Building size={15}/> },
    { id: 'branch',       label: 'Branches',            module: 'branch',                   icon: <GitBranch size={15}/> },
    { id: 'departments',  label: 'Departments',         module: 'departments',              icon: <Building2 size={15}/> },
  ] },
  { label: 'People & Access', items: [
    { id: 'users',        label: 'Users',               module: 'users',                    icon: <Users size={15}/> },
    { id: 'roles',        label: 'Roles & Permissions', module: 'roles',                    icon: <ShieldCheck size={15}/> },
    { id: 'activity',     label: 'Activity Log',        module: 'activity-log',             icon: <History size={15}/> },
  ] },
  { label: 'Preferences', items: [
    { id: 'finance',      label: 'Finance & Tax',       module: 'settings', tab: 'finance', icon: <Landmark size={15}/> },
    { id: 'localization', label: 'Localization',        module: 'localization',             icon: <Globe size={15}/> },
    { id: 'invoice',      label: 'Invoice Settings',    module: 'settings', tab: 'invoice', icon: <FileCog size={15}/> },
    { id: 'numbering',    label: 'Number Series',       module: 'settings', tab: 'numbering', icon: <Hash size={15}/> },
    { id: 'discounts',    label: 'Discounts',           module: 'settings', tab: 'discounts', icon: <Percent size={15}/> },
  ] },
  { label: 'Documents & Brand', items: [
    { id: 'branding',     label: 'Branding',            module: 'settings', tab: 'branding', icon: <Palette size={15}/> },
    { id: 'templates',    label: 'Templates',           module: 'templates',                icon: <FileText size={15}/> },
    { id: 'email',        label: 'Email',               module: 'email',                    icon: <Mail size={15}/> },
  ] },
  { label: 'Subscription', items: [
    { id: 'billing',      label: 'Billing & Plan',      module: 'settings', tab: 'billing', icon: <CreditCard size={15}/> },
  ] },
]

export const BC_ITEMS: BcItem[] = BC_GROUPS.flatMap(g => g.items)
/** Every module that lives under Business Control */
export const BC_MODULES: ModuleKey[] = [...new Set(BC_ITEMS.map(i => i.module))]

/** Active state / access / navigation for the Business Control items */
export function useBusinessControl() {
  const { effectiveModule, moduleAccess, onModuleChange, settingsTab, onSettingsTabChange } = useShell()
  const isActive = (i: BcItem) => effectiveModule === i.module && (!i.tab || settingsTab === i.tab)
  const isEnabled = (i: BcItem) => moduleAccess[i.module] ?? false
  const open = (i: BcItem) => { if (i.tab) onSettingsTabChange(i.tab); onModuleChange(i.module) }
  return { isActive, isEnabled, open, inBusinessControl: BC_MODULES.includes(effectiveModule) }
}
