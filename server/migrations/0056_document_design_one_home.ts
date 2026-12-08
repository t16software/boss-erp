/**
 * Migration 0056 — give every document-design setting one home.
 *
 * Before: seal, signature, bank details, terms and the invoice layout lived in Settings → Invoice
 * (system_config.invoice_defaults) AND in the document templates. After: they live only in
 * Business Control → Templates (system_config.doc_templates):
 *   brand  — document colour, font, seal (stampUrl), signature + signatory, bank details (shared)
 *   sales / purchase / letterpad — layout, what to show, watermark, terms, footer, letter options
 * Settings → Invoice keeps numbering, due days, GST, units and default notes only.
 *
 * Values already set in a template win; invoice defaults only fill gaps. Old per-template
 * colour / font / images / bank fields are lifted into the shared brand kit.
 */
import type pg from 'pg'

type Json = Record<string, unknown>
const MOVED = ['invoiceStyle', 'sealUrl', 'signatureUrl', 'terms', 'bankDetails']
const BRAND_FROM_TEMPLATE = ['primaryColor', 'fontFamily', 'stampUrl', 'signatureUrl', 'signatureLabel']
const DROPPED = ['logoUrl', 'accentColor', 'headerStyle', 'numberPrefix', 'showQr', 'bankName', 'accountNumber', 'ifscCode', 'upiId',
  'companyName', 'tagline', 'address', 'phone', 'email', 'website', 'gstNumber']

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export async function up(client: pg.PoolClient) {
  const { rows } = await client.query<{ tenant_id: number; invoice_defaults: Json | null; doc_templates: Json | null }>(
    'SELECT tenant_id, invoice_defaults, doc_templates FROM system_config')

  for (const row of rows) {
    const inv: Json = { ...(row.invoice_defaults ?? {}) }
    const tpl: Record<string, Json> = { ...((row.doc_templates ?? {}) as Record<string, Json>) }
    const brand: Json = { ...(tpl.brand ?? {}) }
    const fill = (target: Json, key: string, value: unknown) => {
      if (target[key] === undefined && value !== undefined && value !== '') target[key] = value
    }

    // 1. Brand kit from the old per-document templates (sales first, then purchase, then letter pad)
    for (const type of ['sales', 'purchase', 'letterpad']) {
      const t = tpl[type] ?? {}
      for (const k of BRAND_FROM_TEMPLATE) fill(brand, k, t[k])
      const bank = [str(t.bankName) && `Bank: ${str(t.bankName)}`, str(t.accountNumber) && `A/c No: ${str(t.accountNumber)}`,
        str(t.ifscCode) && `IFSC: ${str(t.ifscCode)}`, str(t.upiId) && `UPI: ${str(t.upiId)}`].filter(Boolean).join('\n')
      fill(brand, 'bankDetails', bank)
    }
    // 2. …and from Settings → Invoice
    fill(brand, 'stampUrl', str(inv.sealUrl))
    fill(brand, 'signatureUrl', str(inv.signatureUrl))
    fill(brand, 'bankDetails', str(inv.bankDetails))

    // 3. Sales template: layout + terms from Settings → Invoice when it had none
    const sales: Json = { ...(tpl.sales ?? {}) }
    if (inv.invoiceStyle === 'classic' || inv.invoiceStyle === 'modern') fill(sales, 'layoutStyle', inv.invoiceStyle)
    fill(sales, 'termsText', str(inv.terms))
    if (str(inv.sealUrl)) fill(sales, 'showStamp', true)
    if (str(inv.bankDetails)) fill(sales, 'showBankDetails', true)

    // 4. Per-document templates keep only per-document settings
    const next: Record<string, Json> = {}
    for (const [type, t] of Object.entries({ ...tpl, sales })) {
      if (type === 'brand') continue
      const clean: Json = {}
      for (const [k, v] of Object.entries(t ?? {})) {
        if (DROPPED.includes(k) || BRAND_FROM_TEMPLATE.includes(k) || k === 'bankDetails') continue
        clean[k] = k === 'layoutStyle' ? (v === 'classic' || v === 'formal' ? 'classic' : 'modern') : v
      }
      if (Object.keys(clean).length) next[type] = clean
    }
    if (Object.keys(brand).length) next.brand = brand

    for (const k of MOVED) delete inv[k]
    await client.query(
      'UPDATE system_config SET invoice_defaults = $2::jsonb, doc_templates = $3::jsonb, updated_at = NOW() WHERE tenant_id = $1',
      [row.tenant_id, JSON.stringify(inv), JSON.stringify(next)])
  }
}

export async function down() {
  // Data move only — the moved values stay in doc_templates (nothing is lost).
}
