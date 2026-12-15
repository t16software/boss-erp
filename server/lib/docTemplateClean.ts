/**
 * Business Control → Templates (system_config.doc_templates): which designs exist and how a saved
 * design is cleaned. Shared by PUT /api/config/doc-templates/:type and the tenant config import.
 */

/** brand = shared brand kit; the others are one document design each */
export const TEMPLATE_TYPES = new Set(['brand', 'sales', 'purchase', 'letterpad', 'payslip'])
const IMAGE_KEYS = new Set(['logoUrl', 'signatureUrl', 'stampUrl'])
// Web addresses may not contain quotes / angle brackets / spaces — they are placed in printed HTML (src="…")
const IMAGE_RE = /^(data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*|https?:\/\/[^\s"'<>`]+)$/

/** Only plain word keys with text / true-false values are kept. Returns an error message when a value is not allowed. */
export function cleanDocTemplate(b: unknown): Record<string, string | boolean> | string {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Template must be an object'
  const clean: Record<string, string | boolean> = {}
  for (const [k, v] of Object.entries(b as Record<string, unknown>)) {
    if (!/^[a-zA-Z]{1,40}$/.test(k)) continue
    if (typeof v === 'boolean') { clean[k] = v; continue }
    if (typeof v !== 'string') continue
    if (IMAGE_KEYS.has(k)) {
      if (v && !IMAGE_RE.test(v)) return `${k}: use a PNG, JPG, WebP or SVG image`
      if (v.length > 600_000) return `${k}: image is too large (max ≈ 450 KB)`
    } else if (v.length > 4000) return `${k} is too long`
    clean[k] = v
  }
  return clean
}
