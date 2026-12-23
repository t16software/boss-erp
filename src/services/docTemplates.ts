/**
 * Document templates (Business Control → Templates): how sales documents, purchase documents and
 * letters are printed. Every setting has one home:
 *
 *   Settings → General → Company profile   name, tagline, address, phone, email, website, GSTIN
 *   Settings → Branding                    logo (and the app colours, used until a document colour is chosen)
 *   Settings → Invoice                     numbering, due days, GST, units, default notes
 *   Templates → Brand kit (doc_templates.brand)       document colour, font, seal, signature, bank details
 *   Templates → each document (doc_templates.<type>)  layout, what to show, watermark, terms, footer, letter options
 *
 * Saved per organisation in system_config.doc_templates via /api/config/doc-templates/:type.
 */
import { useEffect, useState } from 'react'
import { api, decodeJwt, getToken } from './api'
import { listBankAccounts, formatBankAccount, type BankAccount } from './bankAccounts'

export type TemplateType = 'sales' | 'purchase' | 'letterpad' | 'payslip'   // payslip: only with the Payroll extension
export type LayoutStyle  = 'modern' | 'classic'
export type FontFamily   = 'system' | 'serif' | 'mono'
export type FontSize     = 'small' | 'normal' | 'large' | 'xlarge'
export type LetterFormat = 'plain' | 'formal' | 'memo' | 'certificate'
/** Letter Pad design: the standard letterhead, or BOSS (colour stripe, contact chips, dark footer band) */
export type LetterDesign = 'standard' | 'boss'

export type TemplateConfig = {
  // From the organisation profile / branding (read-only in the template editor)
  companyName: string; tagline: string; address: string; phone: string; email: string; website: string; gstNumber: string
  logoUrl: string
  // Brand kit — shared by every document
  primaryColor: string; fontFamily: FontFamily; fontSize: FontSize
  stampUrl: string; signatureUrl: string; signatureLabel: string
  bankDetails: string
  // This document
  layoutStyle: LayoutStyle
  showLogo: boolean; showStamp: boolean; showSignature: boolean; showBankDetails: boolean
  showWatermark: boolean; watermarkText: string
  termsText: string; footerNote: string
  letterFormat: LetterFormat; letterRefNo: string; showLetterDate: boolean; showToBlock: boolean; showSubjectLine: boolean
  letterDesign: LetterDesign; showVerifyQr: boolean
  // Payslip (Payroll extension) — rendered on the server: lib/hr/payslipDoc.ts
  showAttendance: boolean; showEmployerContrib: boolean; showYtd: boolean; showTaxNote: boolean; showEmpBank: boolean
}

export const TEMPLATE_DEFAULTS: TemplateConfig = {
  companyName: '', tagline: '', address: '', phone: '', email: '', website: '', gstNumber: '', logoUrl: '',
  primaryColor: '#2545d3', fontFamily: 'system', fontSize: 'normal',
  stampUrl: '', signatureUrl: '', signatureLabel: 'Authorised Signatory', bankDetails: '',
  layoutStyle: 'modern',
  showLogo: true, showStamp: true, showSignature: true, showBankDetails: true,
  showWatermark: false, watermarkText: 'ORIGINAL',
  termsText: 'Payment due within the agreed credit period. Goods once sold will not be taken back.',
  footerNote: 'Thank you for your business!',
  letterFormat: 'plain', letterRefNo: '', showLetterDate: true, showToBlock: true, showSubjectLine: true,
  letterDesign: 'standard', showVerifyQr: true,
  showAttendance: true, showEmployerContrib: true, showYtd: true, showTaxNote: false, showEmpBank: true,
}

/** Per-type starting points */
export const TYPE_DEFAULTS: Record<TemplateType, Partial<TemplateConfig>> = {
  sales: {},
  purchase: {
    showBankDetails: false,
    termsText: 'Supply strictly as per the items, quantities and rates above. Please quote this PO number on your invoice and delivery challan.',
    footerNote: 'This is a computer-generated purchase document.',
  },
  letterpad: { showBankDetails: false, termsText: '', footerNote: '' },
  payslip: { showBankDetails: false, showStamp: false, showSignature: false, watermarkText: 'CONFIDENTIAL', termsText: '', footerNote: 'This is a computer-generated payslip and does not need a signature.' },
}

/** Fields that belong to the organisation profile, not to a template */
export const COMPANY_FIELDS = ['companyName', 'tagline', 'address', 'phone', 'email', 'website', 'gstNumber'] as const
/** Brand kit: set once, used by every document */
export const BRAND_FIELDS = ['primaryColor', 'fontFamily', 'fontSize', 'stampUrl', 'signatureUrl', 'signatureLabel', 'bankDetails'] as const
/** Never saved in a template (comes from the profile / Settings → Branding) */
const NOT_SAVED = new Set<string>([...COMPANY_FIELDS, 'logoUrl'])

type Tenant = {
  name?: string; gstNo?: string; phone?: string; address?: string; email?: string; website?: string; tagline?: string
  theme?: { logoUrl?: string; primaryColor?: string }
}
export type SavedTemplates = Partial<Record<TemplateType | 'brand', Partial<TemplateConfig>>>
export type TemplateData = {
  saved: SavedTemplates
  company: Partial<TemplateConfig>
  /** Settings → Branding: logo + app colour (the document colour until one is chosen) */
  base: Partial<TemplateConfig>
}

let cache: Promise<TemplateData> | null = null
let cacheTenant: number | null = null

/** The signed-in user's organisation (from the token) */
const tokenTenant = (): number | null => {
  const t = getToken()
  return (t ? decodeJwt<{ tenantId?: number }>(t)?.tenantId : null) ?? null
}
// Remembered per organisation in this browser, so documents, Quick Access pages and the template
// editor open in the organisation's design instead of the default one while it loads (display settings only)
const storeKey = (tenantId: number) => `boss_tpl_${tenantId}`
function rememberTemplateData(tenantId: number, d: TemplateData) {
  try { localStorage.setItem(storeKey(tenantId), JSON.stringify(d)) } catch { /* private mode / full */ }
}

/** The design remembered for this organisation, available at once (null before its first load) */
export function peekTemplateData(): TemplateData | null {
  const tid = tokenTenant()
  if (!tid) return null
  try { const r = localStorage.getItem(storeKey(tid)); return r ? JSON.parse(r) as TemplateData : null } catch { return null }
}

/** The app's theme colour in effect (applied from the organisation's settings at startup) */
export function appPrimary(): string {
  if (typeof document === 'undefined') return TEMPLATE_DEFAULTS.primaryColor
  return getComputedStyle(document.documentElement).getPropertyValue('--bp').trim() || TEMPLATE_DEFAULTS.primaryColor
}

/** The design for one document type right now: remembered design, else defaults in the app's colour */
export function peekTemplate(type: TemplateType): TemplateConfig {
  const d = peekTemplateData()
  return d ? templateFor(type, d) : mergeTemplate(type, {}, {}, { primaryColor: appPrimary() })
}

/** Accent for simple printed documents (vouchers, travel bills): the organisation's document colour */
export function docAccent(): string {
  const c = peekTemplate('sales').primaryColor
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#1e1b6e'
}

/** Saved designs + company details + branding (cached; call clearTemplateCache() after saving) */
export function loadTemplateData(): Promise<TemplateData> {
  const tid = tokenTenant()
  if (cacheTenant !== tid) { cache = null; cacheTenant = tid }
  cache ??= Promise.all([
    api.get<SavedTemplates>('/config/doc-templates').catch(() => ({} as SavedTemplates)),
    api.get<(Tenant & { id?: number })[]>('/tenants').catch(() => [] as (Tenant & { id?: number })[]),
    api.get<{ theme?: { logoUrl?: string; primaryColor?: string } }>('/config').catch(() => null),
    listBankAccounts().catch(() => [] as BankAccount[]),
  ]).then(([saved, tenants, config, banks]) => {
    const list = Array.isArray(tenants) ? tenants : []
    const t = list.find(x => x.id === tid) ?? list[0] ?? {}
    const theme = { ...(config?.theme ?? {}), ...(t.theme ?? {}) }
    const defaultBank = (Array.isArray(banks) ? banks : []).find(b => b.isDefault && b.status === 'Active')
    const data: TemplateData = {
      saved: saved ?? {},
      company: {
        companyName: t.name ?? '', gstNumber: t.gstNo ?? '', phone: t.phone ?? '', address: t.address ?? '', email: t.email ?? '', website: t.website ?? '', tagline: t.tagline ?? '',
        // Settings → Finance → Bank Accounts: the default account is what documents print (else the Brand Kit text)
        ...(defaultBank ? { bankDetails: formatBankAccount(defaultBank) } : {}),
      },
      base: { logoUrl: theme.logoUrl ?? '', ...(theme.primaryColor ? { primaryColor: theme.primaryColor } : {}) },
    }
    if (tid) rememberTemplateData(tid, data)
    return data
  })
  return cache
}
export const clearTemplateCache = () => { cache = null }

const pick = (o: Partial<TemplateConfig> | undefined, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => keys.includes(k))) as Partial<TemplateConfig>
const omit = (o: Partial<TemplateConfig> | undefined, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k) && !NOT_SAVED.has(k))) as Partial<TemplateConfig>

/** Defaults → branding → brand kit → this document's settings → company profile */
export function mergeTemplate(type: TemplateType, saved: SavedTemplates, company: Partial<TemplateConfig>, base: Partial<TemplateConfig> = {}): TemplateConfig {
  const cfg: TemplateConfig = {
    ...TEMPLATE_DEFAULTS, ...TYPE_DEFAULTS[type], ...base,
    ...pick(saved.brand, BRAND_FIELDS), ...omit(saved[type], BRAND_FIELDS),
    ...company, logoUrl: base.logoUrl ?? '',
  }
  if (cfg.layoutStyle !== 'classic') cfg.layoutStyle = 'modern'   // older templates had more styles
  if (cfg.letterDesign !== 'boss') cfg.letterDesign = 'standard'
  return cfg
}

/** The design for one document type from loaded data */
export const templateFor = (type: TemplateType, d: TemplateData) => mergeTemplate(type, d.saved, d.company, d.base)

/** Split an edited design into what is saved where: brand kit vs this document */
export function splitDesign(cfg: TemplateConfig) {
  const brand = pick(cfg, BRAND_FIELDS)
  const doc = omit(cfg, BRAND_FIELDS)
  return { brand, doc }
}

/** The organisation's design for one document type: the remembered design at once, refreshed from the server */
export function useDocTemplate(type: TemplateType): TemplateConfig {
  const [cfg, setCfg] = useState<TemplateConfig>(() => peekTemplate(type))
  useEffect(() => {
    let live = true
    loadTemplateData().then(d => { if (live) setCfg(templateFor(type, d)) })
    return () => { live = false }
  }, [type])
  return cfg
}

/** Text size on printed documents (multiplies every font size on the sheet) */
export const FONT_SCALE: Record<FontSize, number> = { small: 0.9, normal: 1, large: 1.1, xlarge: 1.2 }
export const fontScale = (s: string | undefined) => FONT_SCALE[s as FontSize] ?? 1

export const FONT_STACK: Record<FontFamily, string> = {
  system: "'Inter', 'Segoe UI', Arial, sans-serif",
  serif:  "Georgia, 'Times New Roman', serif",
  mono:   "'JetBrains Mono', Consolas, monospace",
}
