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
import { api } from './api'

export type TemplateType = 'sales' | 'purchase' | 'letterpad'
export type LayoutStyle  = 'modern' | 'classic'
export type FontFamily   = 'system' | 'serif' | 'mono'
export type FontSize     = 'small' | 'normal' | 'large' | 'xlarge'
export type LetterFormat = 'plain' | 'formal' | 'memo' | 'certificate'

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

/** Saved designs + company details + branding (cached; call clearTemplateCache() after saving) */
export function loadTemplateData(): Promise<TemplateData> {
  cache ??= Promise.all([
    api.get<SavedTemplates>('/config/doc-templates').catch(() => ({} as SavedTemplates)),
    api.get<Tenant[]>('/tenants').catch(() => [] as Tenant[]),
    api.get<{ theme?: { logoUrl?: string; primaryColor?: string } }>('/config').catch(() => null),
  ]).then(([saved, tenants, config]) => {
    const t = tenants[0] ?? {}
    const theme = { ...(config?.theme ?? {}), ...(t.theme ?? {}) }
    return {
      saved: saved ?? {},
      company: { companyName: t.name ?? '', gstNumber: t.gstNo ?? '', phone: t.phone ?? '', address: t.address ?? '', email: t.email ?? '', website: t.website ?? '', tagline: t.tagline ?? '' },
      base: { logoUrl: theme.logoUrl ?? '', ...(theme.primaryColor ? { primaryColor: theme.primaryColor } : {}) },
    }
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

/** The organisation's design for one document type (null while loading) */
export function useDocTemplate(type: TemplateType): TemplateConfig | null {
  const [cfg, setCfg] = useState<TemplateConfig | null>(null)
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
