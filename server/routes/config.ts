import { Router } from 'express'
import pool, { masterPool } from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { encryptSecret } from '../lib/secrets.js'
import { detectMailProvider } from '../lib/mailDetect.js'
import { EMAIL_DEFAULTS, EMAIL_RE, loadEmail, makeTransport, mailFrom, mailErrorMessage, type EmailSettings } from '../lib/orgMailer.js'
import { TEMPLATE_TYPES, cleanDocTemplate } from '../lib/docTemplateClean.js'
import { loadDiscountPolicy, cleanPolicy } from '../lib/discountPolicy.js'
import { SERIES, PREFIX_RE, effectiveSeries, nextSeriesNo, type SeriesConfig } from '../lib/numberSeries.js'

const router = Router()
router.use(authenticate)

/**
 * Make sure the organisation has its settings row. Organisations created from Tenant Management
 * (or before onboarding seeded one) have none, and every section save below updates that row.
 * All columns have defaults, so an empty row is a valid "all defaults" starting point.
 */
async function ensureConfigRow(tenantId: number) {
  await pool.query('INSERT INTO system_config (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING', [tenantId])
}

/** GET /api/config */
router.get('/', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query('SELECT * FROM system_config WHERE tenant_id = $1', [tenantId])
  res.json(rows[0] ? toCamel(rows[0]) : null)
})

/** PUT /api/config */
router.put('/', requireRole('Super Admin', 'Admin', 'Finance Manager'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body
  const { rows } = await pool.query(
    `INSERT INTO system_config
       (tenant_id, fiscal_year, base_currency, timezone, gst_enabled, posting_lock_date,
        back_dated_entries, accounting_method, theme,
        enable_org_type_selection, show_extensions_menu, workspace_hide_tabs, accounting_style, whole_rupee_prices)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, COALESCE($13, 'boss'), COALESCE($14, FALSE))
     ON CONFLICT (tenant_id) DO UPDATE SET
       fiscal_year = EXCLUDED.fiscal_year, base_currency = EXCLUDED.base_currency,
       gst_enabled = EXCLUDED.gst_enabled,   -- timezone is owned by Business Control → Localization
       posting_lock_date = EXCLUDED.posting_lock_date,
       back_dated_entries = EXCLUDED.back_dated_entries,
       accounting_method = EXCLUDED.accounting_method, theme = EXCLUDED.theme,
       enable_org_type_selection = EXCLUDED.enable_org_type_selection,
       show_extensions_menu = EXCLUDED.show_extensions_menu,
       workspace_hide_tabs = EXCLUDED.workspace_hide_tabs,
       -- Accounting style: kept when a save doesn't mention it
       accounting_style = COALESCE($13, system_config.accounting_style),
       whole_rupee_prices = COALESCE($14, system_config.whole_rupee_prices),
       updated_at = NOW()
     RETURNING *`,
    [tenantId, b.fiscalYear, b.baseCurrency, b.timezone ?? 'Asia/Kolkata', b.gstEnabled,
     b.postingLockDate ?? null, b.backDatedEntries ?? false, b.accountingMethod ?? 'Accrual',
     b.theme ? JSON.stringify(b.theme) : null,
     b.enableOrgTypeSelection ?? true, b.showExtensionsMenu ?? true,
     b.workspaceHideTabs ?? false, null,   // accounting style: set by the platform (Tenant Management), never here
     typeof b.wholeRupeePrices === 'boolean' ? b.wholeRupeePrices : null]
  )
  res.json(toCamel(rows[0]))
})

/**
 * PUT /api/config/gst-rates — GST → Rate Slabs: [{ id, label, rate, isDefault }]. Stored on their own,
 * so saving slabs never overwrites other settings. Exactly one slab is the default.
 */
router.put('/gst-rates', requireRole('Super Admin', 'Admin', 'Finance Manager'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const input = (req.body as { rates?: unknown })?.rates
  if (!Array.isArray(input) || input.length > 50) { res.status(400).json({ error: 'Send the list of rate slabs (up to 50).' }); return }
  const rates: { id: string; label: string; rate: number; isDefault: boolean }[] = []
  for (const r of input as Record<string, unknown>[]) {
    const label = String(r?.label ?? '').trim().slice(0, 60)
    const rate = Number(r?.rate)
    if (!label) { res.status(400).json({ error: 'Every slab needs a name.' }); return }
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) { res.status(400).json({ error: `"${label}": the rate must be between 0 and 100.` }); return }
    const id = String(r?.id ?? '').trim().slice(0, 40) || Math.random().toString(36).slice(2, 10)
    if (rates.some(x => x.id === id)) { res.status(400).json({ error: 'Two slabs have the same id.' }); return }
    rates.push({ id, label, rate: Math.round(rate * 1000) / 1000, isDefault: r?.isDefault === true })
  }
  // One default: the first marked, else the first slab
  const def = rates.findIndex(r => r.isDefault)
  rates.forEach((r, i) => { r.isDefault = i === (def >= 0 ? def : 0) })
  const { rows } = await pool.query(
    `INSERT INTO system_config (tenant_id, gst_rates) VALUES ($1, $2::jsonb)
     ON CONFLICT (tenant_id) DO UPDATE SET gst_rates = EXCLUDED.gst_rates, updated_at = NOW()
     RETURNING gst_rates`,
    [tenantId, JSON.stringify(rates)])
  res.json(rows[0].gst_rates)
})

/** GET /api/config/localization */
router.get('/localization', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query(
    `SELECT locale_language, locale_date_format, locale_time_format,
            locale_number_format, locale_currency_pos, locale_week_start, locale_show_ampm, timezone
     FROM system_config WHERE tenant_id = $1`,
    [tenantId]
  )
  res.json(rows[0] ? toCamel(rows[0]) : null)
})

/** Timezones offered in Business Control → Localization */
const TIMEZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles', 'UTC']

/** PUT /api/config/localization */
router.put('/localization', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const b = req.body as {
    localeLanguage?: string; localeDateFormat?: string; localeTimeFormat?: string
    localeNumberFormat?: string; localeCurrencyPos?: string; localeWeekStart?: string
    localeShowAmpm?: boolean; timezone?: string
  }
  // Only the choices the Localization page offers
  const CHOICES: [keyof typeof b, string, string[]][] = [
    ['localeLanguage',     'Language',          ['en-IN', 'en-US', 'en-GB', 'hi-IN', 'ta-IN', 'ar-AE']],
    ['localeDateFormat',   'Date format',       ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD.MM.YYYY']],
    ['localeTimeFormat',   'Time format',       ['12h (AM/PM)', '24h']],
    ['localeNumberFormat', 'Number format',     ['1,00,000.00 (Indian)', '100,000.00 (International)', '100.000,00 (European)']],
    ['localeCurrencyPos',  'Currency position', ['Before amount (₹100)', 'After amount (100₹)']],
    ['localeWeekStart',    'Week start',        ['Sunday', 'Monday', 'Saturday']],
    ['timezone',           'Timezone',          TIMEZONES],
  ]
  for (const [key, label, allowed] of CHOICES) {
    const v = b[key]
    if (v !== undefined && v !== null && !allowed.includes(String(v))) { res.status(400).json({ error: `${label} "${String(v)}" is not supported.` }); return }
  }
  if (b.localeShowAmpm !== undefined && typeof b.localeShowAmpm !== 'boolean') { res.status(400).json({ error: 'Show AM/PM must be true or false.' }); return }
  await ensureConfigRow(tenantId)
  const { rows } = await pool.query(
    `UPDATE system_config
     SET locale_language      = COALESCE($2, locale_language),
         locale_date_format   = COALESCE($3, locale_date_format),
         locale_time_format   = COALESCE($4, locale_time_format),
         locale_number_format = COALESCE($5, locale_number_format),
         locale_currency_pos  = COALESCE($6, locale_currency_pos),
         locale_week_start    = COALESCE($7, locale_week_start),
         locale_show_ampm     = COALESCE($8, locale_show_ampm),
         timezone             = COALESCE($9, timezone),
         updated_at           = NOW()
     WHERE tenant_id = $1
     RETURNING locale_language, locale_date_format, locale_time_format,
               locale_number_format, locale_currency_pos, locale_week_start, locale_show_ampm, timezone`,
    [tenantId, b.localeLanguage, b.localeDateFormat, b.localeTimeFormat,
     b.localeNumberFormat, b.localeCurrencyPos, b.localeWeekStart, b.localeShowAmpm, b.timezone]
  )
  if (!rows[0]) { res.status(404).json({ error: 'Config not found — run migrations first' }); return }
  res.json(toCamel(rows[0]))
})

// ── Invoice defaults (Settings → Invoice) ───────────────────────────────────

const INVOICE_DEFAULTS = {
  invoicePrefix: 'INV-',
  dueDays: 30,
  gstType: 'intra' as 'intra' | 'inter' | 'lut',
  defaultTaxPct: 18,
  defaultUnit: 'Nos',
  placeOfSupply: '',
  lutNo: '',
  notes: 'Thank you for your business.',
  // Layout, seal, signature, bank details and terms are part of the document design:
  // Business Control → Templates (doc_templates) — moved there by migration 0056.
}
type InvoiceDefaults = typeof INVOICE_DEFAULTS
const INVOICE_KEYS = Object.keys(INVOICE_DEFAULTS)

/** Validate a (partial) invoice-defaults body; returns the clean values or an error message */
function cleanInvoiceDefaults(b: Record<string, unknown>): Partial<InvoiceDefaults> | string {
  const out: Partial<InvoiceDefaults> = {}
  const text = (key: keyof InvoiceDefaults, max: number) => {
    if (b[key] === undefined) return null
    if (typeof b[key] !== 'string') return `${key} must be text`
    const v = (b[key] as string).trim()
    if (v.length > max) return `${key} is too long (max ${max} characters)`
    ;(out as Record<string, unknown>)[key] = v
    return null
  }
  for (const [key, max] of [['invoicePrefix', 12], ['defaultUnit', 12], ['placeOfSupply', 60], ['lutNo', 30],
                            ['notes', 500]] as const) {
    const err = text(key, max)
    if (err) return err
  }
  if (b.dueDays !== undefined) {
    const n = Number(b.dueDays)
    if (!Number.isInteger(n) || n < 0 || n > 365) return 'Due days must be a whole number from 0 to 365'
    out.dueDays = n
  }
  if (b.gstType !== undefined) {
    if (b.gstType !== 'intra' && b.gstType !== 'inter' && b.gstType !== 'lut') {
      return 'GST type must be intra (CGST + SGST), inter (IGST) or lut (SEZ / export under LUT)'
    }
    out.gstType = b.gstType
  }
  if (b.defaultTaxPct !== undefined) {
    const n = Number(b.defaultTaxPct)
    if (![0, 5, 12, 18, 28].includes(n)) return 'Default GST rate must be 0, 5, 12, 18 or 28'
    out.defaultTaxPct = n
  }
  return out
}

/** Saved values over the built-in defaults, current keys only */
const invoiceDefaultsOut = (saved?: Record<string, unknown> | null) =>
  ({ ...INVOICE_DEFAULTS, ...Object.fromEntries(Object.entries(saved ?? {}).filter(([k]) => INVOICE_KEYS.includes(k))) })

/** GET /api/config/invoice-defaults — saved values merged over the built-in defaults */
router.get('/invoice-defaults', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT invoice_defaults FROM system_config WHERE tenant_id = $1', [req.user!.tenantId])
    res.json(invoiceDefaultsOut(rows[0]?.invoice_defaults))
  } catch (err) { next(err) }
})

/** PUT /api/config/invoice-defaults — Admin / Finance Manager */
router.put('/invoice-defaults', requireRole('Super Admin', 'Admin', 'Finance Manager'), async (req, res, next) => {
  try {
    const clean = cleanInvoiceDefaults(req.body as Record<string, unknown>)
    if (typeof clean === 'string') { res.status(400).json({ error: clean }); return }
    await ensureConfigRow(req.user!.tenantId)
    const { rows } = await pool.query(
      `UPDATE system_config SET invoice_defaults = invoice_defaults || $2::jsonb, updated_at = NOW()
        WHERE tenant_id = $1 RETURNING invoice_defaults`,
      [req.user!.tenantId, JSON.stringify(clean)])
    if (!rows[0]) { res.status(404).json({ error: 'Settings not found for this organisation' }); return }
    res.json(invoiceDefaultsOut(rows[0].invoice_defaults))
  } catch (err) { next(err) }
})

// ── Letter templates (Create Letter) ──────────────────────────────────────────

const LETTER_FORMATS = new Set(['plain', 'formal', 'memo', 'certificate'])
const LETTER_FIELDS: Record<string, number> = { name: 60, category: 30, subject: 200, salutation: 80, body: 8000, closing: 80 }
const MAX_LETTER_TEMPLATES = 50

/** Validate the full list of saved templates; returns the clean list or an error message */
function cleanLetterTemplates(body: unknown): Record<string, string>[] | string {
  if (!Array.isArray(body)) return 'Expected a list of templates'
  if (body.length > MAX_LETTER_TEMPLATES) return `You can save up to ${MAX_LETTER_TEMPLATES} templates`
  const out: Record<string, string>[] = []
  for (const raw of body) {
    if (!raw || typeof raw !== 'object') return 'Invalid template'
    const t = raw as Record<string, unknown>
    const clean: Record<string, string> = {}
    if (typeof t.id !== 'string' || !/^[\w-]{1,40}$/.test(t.id)) return 'Invalid template id'
    clean.id = t.id
    if (typeof t.format !== 'string' || !LETTER_FORMATS.has(t.format)) return 'Invalid letter format'
    clean.format = t.format
    for (const [k, max] of Object.entries(LETTER_FIELDS)) {
      const v = t[k] ?? ''
      if (typeof v !== 'string') return `${k} must be text`
      if (v.length > max) return `${k} is too long (max ${max} characters)`
      clean[k] = v
    }
    if (!clean.name.trim()) return 'Every template needs a name'
    out.push(clean)
  }
  return out
}

/** GET /api/config/letter-templates — the organisation's saved letter templates */
router.get('/letter-templates', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT letter_templates FROM system_config WHERE tenant_id = $1', [req.user!.tenantId])
    res.json(rows[0]?.letter_templates ?? [])
  } catch (err) { next(err) }
})

/** PUT /api/config/letter-templates — replace the saved list (any signed-in user may save letters) */
router.put('/letter-templates', async (req, res, next) => {
  try {
    const clean = cleanLetterTemplates(req.body)
    if (typeof clean === 'string') { res.status(400).json({ error: clean }); return }
    await ensureConfigRow(req.user!.tenantId)
    const { rows } = await pool.query(
      `UPDATE system_config SET letter_templates = $2::jsonb, updated_at = NOW()
        WHERE tenant_id = $1 RETURNING letter_templates`,
      [req.user!.tenantId, JSON.stringify(clean)])
    if (!rows[0]) { res.status(404).json({ error: 'Settings not found for this organisation' }); return }
    res.json(rows[0].letter_templates)
  } catch (err) { next(err) }
})

// ── Business Control → Email (SMTP) ───────────────────────────────────────────

/** Never send the password back — only whether one is stored */
const publicEmail = ({ passwordEnc, ...s }: EmailSettings) => ({ ...s, hasPassword: !!passwordEnc })

/** Validate SMTP fields from a request (password: '' / missing = keep the stored one) */
function cleanEmail(b: Record<string, unknown>, prev: EmailSettings): EmailSettings | string {
  const s: EmailSettings = {
    enabled:   !!b.enabled,
    smtpHost:  String(b.smtpHost ?? '').trim().slice(0, 200),
    smtpPort:  Number(b.smtpPort ?? 587),
    username:  String(b.username ?? '').trim().slice(0, 200),
    fromEmail: String(b.fromEmail ?? '').trim().slice(0, 200),
    fromName:  String(b.fromName ?? '').trim().slice(0, 120),
    useTls:    b.useTls === undefined ? true : !!b.useTls,
    passwordEnc: prev.passwordEnc,
  }
  if (!Number.isInteger(s.smtpPort) || s.smtpPort < 1 || s.smtpPort > 65535) return 'SMTP port must be a number between 1 and 65535.'
  if (s.enabled) {
    if (!s.smtpHost) return 'SMTP host is required.'
    if (!/^[a-z0-9.-]+$/i.test(s.smtpHost)) return 'SMTP host looks wrong (e.g. smtp.gmail.com).'
    if (!EMAIL_RE.test(s.fromEmail)) return 'From email must be a valid address.'
  }
  const pw = typeof b.password === 'string' ? b.password : ''
  if (pw) s.passwordEnc = encryptSecret(pw.slice(0, 300))
  if (b.clearPassword === true) s.passwordEnc = ''
  return s
}

router.get('/email', requireRole('Super Admin', 'Admin'), async (req, res) => {
  res.json(publicEmail(await loadEmail(req.user!.tenantId)))
})

/** GET /api/config/email/detect?email=you@company.com — which provider hosts that mailbox (from MX records) */
router.get('/email/detect', requireRole('Super Admin', 'Admin'), async (req, res) => {
  try {
    res.json(await detectMailProvider(String(req.query.email ?? '')))
  } catch (err) {
    const e = err as { status?: number; message: string }
    res.status(e.status ?? 500).json({ error: e.message })
  }
})

router.put('/email', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const s = cleanEmail(req.body as Record<string, unknown>, await loadEmail(tenantId))
  if (typeof s === 'string') { res.status(400).json({ error: s }); return }
  await ensureConfigRow(tenantId)
  const { rows } = await pool.query(
    `UPDATE system_config SET email_settings = $2::jsonb, updated_at = NOW() WHERE tenant_id = $1 RETURNING email_settings`,
    [tenantId, JSON.stringify(s)])
  if (!rows[0]) { res.status(404).json({ error: 'Settings not found for this organisation' }); return }
  res.json(publicEmail({ ...EMAIL_DEFAULTS, ...rows[0].email_settings }))
})

/** POST /api/config/email/test { to, ...form } — really sends, using the form values (falls back to saved ones) */
router.post('/email/test', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const b = req.body as Record<string, unknown>
  const to = String(b.to ?? '').trim()
  if (!EMAIL_RE.test(to)) { res.status(400).json({ error: 'Enter a valid recipient email address.' }); return }
  const saved = await loadEmail(req.user!.tenantId)
  const { passwordEnc: _pw, ...savedFields } = saved
  const s = cleanEmail({ ...savedFields, ...b, enabled: true }, saved)   // form values win, saved ones fill the gaps
  if (typeof s === 'string') { res.status(400).json({ error: s }); return }
  const transport = makeTransport(s, typeof b.password === 'string' ? b.password : undefined)
  try {
    await transport.sendMail({
      from: mailFrom(s),
      to,
      subject: 'BOSS Cloud — test email',
      text: 'This is a test email from BOSS Cloud. Your SMTP settings work.',
      html: '<p>This is a test email from <b>BOSS Cloud</b>.</p><p>Your SMTP settings work.</p>',
    })
    res.json({ ok: true, message: `Test email sent to ${to}` })
  } catch (err) {
    res.status(400).json({ error: mailErrorMessage(err) })
  } finally { transport.close() }
})

// ── Business Control → Number Series ──────────────────────────────────────────
/** Every series with its settings and the number the next record will get */
async function seriesList(tenantId: number) {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rows: [r] } = await c.query('SELECT number_series FROM system_config WHERE tenant_id = $1', [tenantId])
    const saved = (r?.number_series ?? {}) as Record<string, SeriesConfig>
    const out = []
    for (const def of SERIES) {
      const eff = effectiveSeries(def, saved[def.key])
      let next = ''
      await c.query('SAVEPOINT s')
      try { next = await nextSeriesNo(c, def, tenantId); await c.query('RELEASE SAVEPOINT s') }
      catch { next = ''; await c.query('ROLLBACK TO SAVEPOINT s') }   // a module's table may be missing
      out.push({ key: def.key, label: def.label, group: def.group, modules: def.modules, defaultPrefix: def.prefix, defaultDigits: def.digits, ...eff, next, custom: !!saved[def.key] })
    }
    await c.query('COMMIT')
    return out
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err } finally { c.release() }
}

/** GET /api/config/number-series */
router.get('/number-series', async (req, res) => { res.json(await seriesList(req.user!.tenantId)) })

/** PUT /api/config/number-series — { <key>: { prefix, digits, start } | null (back to the original format) } (Admins) */
router.put('/number-series', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const body = (req.body ?? {}) as Record<string, unknown>
  await ensureConfigRow(tenantId)
  const { rows: [r] } = await pool.query('SELECT number_series FROM system_config WHERE tenant_id = $1', [tenantId])
  const saved = { ...((r?.number_series ?? {}) as Record<string, SeriesConfig>) }
  for (const [key, v] of Object.entries(body)) {
    const def = SERIES.find(s => s.key === key)
    if (!def) { res.status(400).json({ error: `Unknown number series "${key}".` }); return }
    if (v === null) { delete saved[key]; continue }
    const o = (v ?? {}) as Record<string, unknown>
    const prefix = String(o.prefix ?? '').trim()
    const digits = Number(o.digits), start = Number(o.start ?? 1)
    if (!PREFIX_RE.test(prefix)) { res.status(400).json({ error: `${def.label}: the prefix may use letters, numbers, / . _ - and {FY} {YYYY} {YY} {MM} (up to 24 characters).` }); return }
    if (!Number.isInteger(digits) || digits < 1 || digits > 10) { res.status(400).json({ error: `${def.label}: digits must be 1 to 10.` }); return }
    if (!Number.isInteger(start) || start < 1 || start > 999_999_999) { res.status(400).json({ error: `${def.label}: the start number must be 1 or more.` }); return }
    // Same as the original format → stored as "not customised"
    if (prefix === def.prefix && digits === def.digits && start === 1) delete saved[key]
    else saved[key] = { prefix, digits, start }
  }
  await pool.query('UPDATE system_config SET number_series = $2::jsonb, updated_at = NOW() WHERE tenant_id = $1', [tenantId, JSON.stringify(saved)])
  res.json(await seriesList(tenantId))
})

// ── Business Control → Discounts ───────────────────────────────────────────────
/** GET /api/config/discounts — the organisation's discount policy (every signed-in user: forms follow it) */
router.get('/discounts', async (req, res) => {
  res.json(await loadDiscountPolicy(req.user!.tenantId))
})

/** PUT /api/config/discounts — { salesEnabled, salesMaxPct, posEnabled, posMaxLinePct, posMaxBillPct } (Admins) */
router.put('/discounts', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  for (const k of ['salesMaxPct', 'posMaxLinePct', 'posMaxBillPct']) {
    if (b[k] !== undefined && !(Number(b[k]) >= 0 && Number(b[k]) <= 100)) { res.status(400).json({ error: 'Maximum discount must be between 0 and 100%.' }); return }
  }
  const policy = cleanPolicy({ ...(await loadDiscountPolicy(req.user!.tenantId)), ...b })
  await ensureConfigRow(req.user!.tenantId)
  await pool.query('UPDATE system_config SET discount_policy = $2::jsonb, updated_at = NOW() WHERE tenant_id = $1', [req.user!.tenantId, JSON.stringify(policy)])
  // Keep POS Config's own switch in step (older screens read it)
  await pool.query('UPDATE pos_config SET allow_cash_discount = $2 WHERE tenant_id = $1', [req.user!.tenantId, policy.posEnabled]).catch(() => {})
  res.json(policy)
})

// ── Business Control → Templates (document designs) ───────────────────────────

/** GET /api/config/doc-templates → { sales?, purchase?, letterpad? } (fields saved so far) */
router.get('/doc-templates', async (req, res) => {
  const { rows } = await pool.query('SELECT doc_templates FROM system_config WHERE tenant_id = $1', [req.user!.tenantId])
  res.json(rows[0]?.doc_templates ?? {})
})

/** PUT /api/config/doc-templates/:type — save one document design */
router.put('/doc-templates/:type', requireRole('Super Admin', 'Admin', 'Finance Manager'), async (req, res) => {
  const type = String(req.params.type)
  if (!TEMPLATE_TYPES.has(type)) { res.status(400).json({ error: 'Unknown template type' }); return }
  const clean = cleanDocTemplate(req.body)
  if (typeof clean === 'string') { res.status(400).json({ error: clean }); return }
  await ensureConfigRow(req.user!.tenantId)
  const { rows } = await pool.query(
    `UPDATE system_config SET doc_templates = jsonb_set(COALESCE(doc_templates, '{}'::jsonb), $2::text[], $3::jsonb), updated_at = NOW()
      WHERE tenant_id = $1 RETURNING doc_templates`,
    [req.user!.tenantId, [type], JSON.stringify(clean)])
  if (!rows[0]) { res.status(404).json({ error: 'Settings not found for this organisation' }); return }
  res.json(rows[0].doc_templates)
})

// ── Translation overrides ──────────────────────────────────────────────────────

const ALLOWED_LANGS = new Set(['en', 'ta', 'hi', 'ar'])

/**
 * GET /api/config/translations/:lang
 * Returns the stored custom translation JSON for the given language code.
 * Returns {} if no custom translations are saved yet.
 */
router.get('/translations/:lang', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { lang } = req.params
  if (!ALLOWED_LANGS.has(lang)) { res.status(400).json({ error: 'Unknown language' }); return }
  const { rows } = await pool.query(
    `SELECT data FROM locale_translations WHERE tenant_id = $1 AND language = $2`,
    [tenantId, lang]
  )
  res.json(rows[0]?.data ?? {})
})

/**
 * PUT /api/config/translations/:lang
 * Saves (or replaces) the custom translation JSON for the given language code.
 * Body must be a valid JSON object — validated before persisting.
 */
router.put('/translations/:lang', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const lang = String(req.params.lang)
  if (!ALLOWED_LANGS.has(lang)) { res.status(400).json({ error: 'Unknown language' }); return }
  const data = req.body
  if (typeof data !== 'object' || Array.isArray(data) || data === null) {
    res.status(400).json({ error: 'Body must be a JSON object' }); return
  }
  const { rows } = await pool.query(
    `INSERT INTO locale_translations (tenant_id, language, data, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (tenant_id, language)
     DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
     RETURNING data, updated_at`,
    [tenantId, lang, JSON.stringify(data)]
  )
  res.json({ language: lang, data: rows[0].data, updatedAt: rows[0].updated_at })
})
router.get('/flags', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query('SELECT * FROM feature_flags WHERE tenant_id = $1 ORDER BY key', [tenantId])
  res.json(rows.map(toCamel))
})

/** PUT /api/config/flags/:key */
router.put('/flags/:key', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const { key } = req.params
  const { enabled } = req.body as { enabled: boolean }
  const { rows } = await pool.query(
    `INSERT INTO feature_flags (tenant_id, key, enabled)
     VALUES ($1, $2, $3)
     ON CONFLICT (tenant_id, key) DO UPDATE SET enabled = EXCLUDED.enabled
     RETURNING *`,
    [tenantId, key, enabled]
  )
  res.json(toCamel(rows[0]))
})

// ── Org Types ──────────────────────────────────────────────────────────────────

/** GET /api/config/org-types */
router.get('/org-types', async (_req, res) => {
  const { rows } = await masterPool.query(
    `SELECT * FROM org_types ORDER BY sort_order, id`
  )
  res.json(rows.map(r => ({
    id:             r.id,
    name:           r.name,
    description:    r.description,
    icon:           r.icon,
    defaultModules: r.default_modules ?? [],
    isActive:       r.is_active,
    sortOrder:      r.sort_order,
    createdAt:      r.created_at,
  })))
})

/** POST /api/config/org-types */
router.post('/org-types', requireRole('Super Admin'), async (req, res) => {
  const { name, description = '', icon = 'Building2', defaultModules = [], isActive = true, sortOrder = 0 } =
    req.body as { name?: string; description?: string; icon?: string; defaultModules?: string[]; isActive?: boolean; sortOrder?: number }
  if (!name?.trim()) { res.status(400).json({ error: 'Name is required' }); return }
  const { rows } = await masterPool.query(
    `INSERT INTO org_types (name, description, icon, default_modules, is_active, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [name.trim(), description, icon, defaultModules, isActive, sortOrder]
  )
  const r = rows[0]
  res.status(201).json({ id: r.id, name: r.name, description: r.description, icon: r.icon,
    defaultModules: r.default_modules ?? [], isActive: r.is_active, sortOrder: r.sort_order, createdAt: r.created_at })
})

/** PUT /api/config/org-types/:id */
router.put('/org-types/:id', requireRole('Super Admin'), async (req, res) => {
  const id = Number(req.params.id)
  const { name, description = '', icon = 'Building2', defaultModules = [], isActive = true, sortOrder = 0 } =
    req.body as { name?: string; description?: string; icon?: string; defaultModules?: string[]; isActive?: boolean; sortOrder?: number }
  if (!name?.trim()) { res.status(400).json({ error: 'Name is required' }); return }
  const { rows } = await masterPool.query(
    `UPDATE org_types SET name=$1, description=$2, icon=$3, default_modules=$4, is_active=$5, sort_order=$6
     WHERE id=$7 RETURNING *`,
    [name.trim(), description, icon, defaultModules, isActive, sortOrder, id]
  )
  if (!rows[0]) { res.status(404).json({ error: 'Org type not found' }); return }
  const r = rows[0]
  res.json({ id: r.id, name: r.name, description: r.description, icon: r.icon,
    defaultModules: r.default_modules ?? [], isActive: r.is_active, sortOrder: r.sort_order, createdAt: r.created_at })
})

/** DELETE /api/config/org-types/:id */
router.delete('/org-types/:id', requireRole('Super Admin'), async (req, res) => {
  const id = Number(req.params.id)
  await masterPool.query('DELETE FROM org_types WHERE id = $1', [id])
  res.status(204).end()
})

export default router
