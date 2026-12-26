import crypto from 'node:crypto'
import { Router } from 'express'
// The tenant registry lives in the master DB; each tenant's data lives in its own DB
import bcrypt from 'bcryptjs'
import { masterPool as pool, poolForTenant, PLATFORM_TENANT_ID } from '../db.js'
import { sendPasswordResetEmail, platformMailer } from '../lib/mailer.js'
import { wipePreview, wipeBusinessData, unclassified, KEPT_LABELS } from '../lib/dataWipe.js'
import { USER_COLS, USER_EMAIL_RE, BCRYPT_ROUNDS, tenantRoles, generatePassword, createTenantUser } from '../lib/tenantUsers.js'
import { authenticate, requireRole, forgetAccessCache } from '../middleware/auth.js'
import { startSupportSession } from '../lib/supportSession.js'
import { toCamel, toSnake } from '../lib/transform.js'
import { ensureTenantDatabase, dropTenantDatabase, syncTenantRow } from '../lib/tenant-db.js'
import { checkSubdomain, uniqueSubdomain } from '../lib/subdomain.js'
import { gstinStatus } from '../lib/gst.js'
import { getPolicy, cleanPolicy, forgetPolicy, EMPTY_POLICY, FLOW_CHAINS, FLOW_RULES, APPROVAL_DOCS } from '../lib/tenantPolicy.js'
import { CATALOG, EVENT_DEFS } from '../lib/permissionCatalog.js'
import { parseTenantConfig, importTenantConfig, exportTenantConfig, ConfigImportError } from '../lib/tenantConfig.js'

/**
 * Request bodies become column names in the INSERT / UPDATE below, so they are trimmed to the
 * real columns of `tenants` (read once from the master DB) — anything else is dropped. This is
 * what stops a crafted key such as "name = 'x', plan_id" from reaching the SQL text.
 */
const SAFE_COLUMN = /^[a-z][a-z0-9_]*$/
let tenantColumnSet: Set<string> | null = null
async function onlyTenantColumns(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!tenantColumnSet) {
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants'`)
    tenantColumnSet = new Set(rows.map(r => r.column_name))
  }
  for (const k of Object.keys(body)) if (!SAFE_COLUMN.test(k) || !tenantColumnSet.has(k)) delete body[k]
  return body
}

const router = Router()

/** A tenant row for the app — without the home-screen icon images (served by /api/branding/icon) */
function presentTenant(row: Record<string, unknown>) {
  const t = toCamel(row)
  if (t.theme && typeof t.theme === 'object') {
    const { appIcon192: _a, appIcon512: _b, ...theme } = t.theme as Record<string, unknown>
    t.theme = theme
  }
  return t
}
router.use(authenticate)

/** GET /api/tenants — Super Admin sees all; others see only their own */
router.get('/', async (req, res, next) => {
  try {
    const isSuperAdmin = req.user!.role === 'Super Admin'
    const q = (req.query.q as string | undefined)?.trim()
    let sql = isSuperAdmin ? 'SELECT * FROM tenants' : 'SELECT * FROM tenants WHERE id = $1'
    const params: unknown[] = isSuperAdmin ? [] : [req.user!.tenantId]
    if (q && isSuperAdmin) {
      sql += ` WHERE (name ILIKE $1 OR code ILIKE $2)`
      params.push(`%${q}%`, `%${q}%`)
    }
    sql += ' ORDER BY name'
    const { rows } = await pool.query(sql, params)
    res.json(rows.map(presentTenant))
  } catch (err) { next(err) }
})

/** GET /api/tenants/upgrade-logs — Super Admin only */
router.get('/upgrade-logs', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT l.*, t.name AS tenant_name, t.code AS tenant_code
       FROM plan_upgrade_logs l
       JOIN tenants t ON t.id = l.tenant_id
       ORDER BY l.created_at DESC
       LIMIT 500`
    )
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

/**
 * PUT /api/tenants/me/profile — Admin or Super Admin updates own tenant's contact fields
 * (name, gst_no, phone, address, email, website, tagline)
 */
router.put('/me/profile', requireRole('Super Admin', 'Admin'), async (req, res, next) => {
  try {
    const { tenantId } = req.user!
    const { name, gstNo, phone, address, email, tagline } = req.body as {
      name?: string; gstNo?: string; phone?: string
      address?: string; email?: string; website?: string; tagline?: string
    }
    // Printed on every document — keep it valid
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 120)) {
      res.status(400).json({ error: 'Company name is required (up to 120 characters).' }); return
    }
    // It gives the organisation's state (IGST or CGST + SGST) and goes on every GST return — check it fully
    const gstState = gstNo ? gstinStatus(gstNo) : 'none'
    if (gstState !== 'none' && gstState !== 'valid') {
      res.status(400).json({ error: gstState === 'checksum' ? 'This GSTIN has a typing mistake (its last character does not match).'
        : gstState === 'state' ? "The GSTIN's first two digits are not a GST state code." : 'GSTIN must be 15 characters, e.g. 33AAACD1234F1ZE.' }); return
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      res.status(400).json({ error: 'Enter a valid email address.' }); return
    }
    for (const [label, v, max] of [['Phone', phone, 30], ['Address', address, 300], ['Tagline', tagline, 120]] as const) {
      if (v !== undefined && (typeof v !== 'string' || v.length > max)) { res.status(400).json({ error: `${label} is too long (max ${max} characters).` }); return }
    }
    // The website is shown as a link — only plain http(s) addresses are stored ('' clears it)
    let website = (req.body as { website?: unknown }).website as string | undefined
    if (website !== undefined && website !== null) {
      website = String(website).trim()
      if (website) {
        let ok = false
        try { const u = new URL(website); ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') } catch { ok = false }
        if (!ok || website.length > 200) { res.status(400).json({ error: 'Enter a valid website address, e.g. https://www.yourbusiness.com' }); return }
      }
    }
    const { rows: [before] } = await pool.query('SELECT COALESCE(gst_no, \'\') AS gst_no FROM tenants WHERE id = $1', [tenantId])
    const { rows } = await pool.query(
      `UPDATE tenants SET
         name    = COALESCE($1, name),
         gst_no  = COALESCE($2, gst_no),
         phone   = COALESCE($3, phone),
         address = COALESCE($4, address),
         email   = COALESCE($5, email),
         website = COALESCE($6, website),
         tagline = COALESCE($7, tagline)
       WHERE id = $8 RETURNING *`,
      [name?.trim() ?? null, gstNo === undefined ? null : String(gstNo).trim().toUpperCase(), phone?.trim() ?? null,
       address?.trim() ?? null, email?.trim() ?? null, website ?? null, tagline?.trim() ?? null,
       tenantId]
    )
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    // First GSTIN: GST applies from today (GST → Settings can change the registration date)
    if (!String(before?.gst_no ?? '').trim() && String(rows[0].gst_no ?? '').trim()) {
      await poolForTenant(tenantId).query(
        `INSERT INTO system_config (tenant_id, gst_settings) VALUES ($1, jsonb_build_object('registeredFrom', CURRENT_DATE::text))
         ON CONFLICT (tenant_id) DO UPDATE SET gst_settings = COALESCE(system_config.gst_settings, '{}'::jsonb) || jsonb_build_object('registeredFrom', CURRENT_DATE::text)
         WHERE system_config.gst_settings->>'registeredFrom' IS NULL`, [tenantId]).catch(() => { /* settings row written later */ })
    }
    await syncTenantRow(tenantId)
    res.json(presentTenant(rows[0]))
  } catch (err) { next(err) }
})

/**
 * PUT /api/tenants/me/branding — Admin or Super Admin updates their own tenant's
 * look: theme colours, logo initials, brand name and uploaded logo (data URL).
 * Body: { primaryColor, darkColor, accentColor, lightTint, midTint, tintBg, logoText, brandName, logoUrl,
 *         appIcon192, appIcon512, appIconKey }
 * The app icons are square PNGs the browser makes from the logo (or initials) — the "Add to Home
 * Screen" icon, served by GET /api/branding/icon/:size.png (src/services/appIcon.ts).
 */
const ICON_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/
const MAX_ICON_CHARS = 400_000
const HEX_RE  = /^#[0-9a-f]{6}$/i
const LOGO_RE = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/
const MAX_LOGO_CHARS = 700_000   // ≈ 500 KB image after base64
router.put('/me/branding', requireRole('Admin', 'Super Admin'), async (req, res, next) => {
  try {
    const { tenantId } = req.user!
    const b = req.body as Record<string, unknown>
    const theme: Record<string, unknown> = {}
    for (const key of ['primaryColor', 'darkColor', 'accentColor', 'lightTint', 'midTint', 'tintBg']) {
      if (b[key] === undefined) continue
      if (typeof b[key] !== 'string' || !HEX_RE.test(b[key] as string)) {
        res.status(400).json({ error: `${key} must be a colour like #2545d3` }); return
      }
      theme[key] = b[key]
    }
    for (const key of ['appIcon192', 'appIcon512']) {
      if (b[key] === undefined) continue
      if (typeof b[key] !== 'string' || !ICON_RE.test(b[key] as string) || (b[key] as string).length > MAX_ICON_CHARS) {
        res.status(400).json({ error: 'App icon must be a PNG image under 300 KB.' }); return
      }
      theme[key] = b[key]
    }
    if (typeof b.appIconKey === 'string') theme.appIconKey = b.appIconKey.slice(0, 40)
    if (typeof b.logoText === 'string')  theme.logoText  = b.logoText.trim().slice(0, 3).toUpperCase()
    if (typeof b.brandName === 'string') theme.brandName = b.brandName.trim().slice(0, 60)
    if (b.logoUrl !== undefined && b.logoUrl !== null && b.logoUrl !== '') {
      if (typeof b.logoUrl !== 'string' || !LOGO_RE.test(b.logoUrl)) {
        res.status(400).json({ error: 'Logo must be a PNG, JPG, WebP or SVG image.' }); return
      }
      if (b.logoUrl.length > MAX_LOGO_CHARS) {
        res.status(413).json({ error: 'Logo is too large — please use an image under 500 KB.' }); return
      }
      theme.logoUrl = b.logoUrl
    }

    // Merge onto the current theme; logoUrl: null / '' removes the logo
    const { rows: cur } = await pool.query('SELECT theme FROM tenants WHERE id = $1', [tenantId])
    if (!cur[0]) { res.status(404).json({ error: 'Not found' }); return }
    const merged: Record<string, unknown> = { ...(cur[0].theme ?? {}), ...theme }
    if (b.logoUrl === null || b.logoUrl === '') delete merged.logoUrl

    const { rows } = await pool.query(
      'UPDATE tenants SET theme = $1::jsonb WHERE id = $2 RETURNING *',
      [JSON.stringify(merged), tenantId]
    )
    await syncTenantRow(tenantId)
    res.json(presentTenant(rows[0]))
  } catch (err) { next(err) }
})

/** GET /api/tenants/:id */
router.get('/:id', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tenants WHERE id = $1', [req.params.id])
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    res.json(presentTenant(rows[0]))
  } catch (err) { next(err) }
})

/** POST /api/tenants/:id/upgrade-plan — Admin (own tenant) or Super Admin (any tenant) */
router.post('/:id/upgrade-plan', async (req, res, next) => {
  try {
    const user = req.user!
    const tenantId = parseInt(req.params.id, 10)
    // Platform support (the Super Admin signed in to the organisation) may assign private plans too
    const isSuperAdmin = user.role === 'Super Admin' || !!user.support

    // Admin can only upgrade their own tenant
    if (!isSuperAdmin && user.tenantId !== tenantId) {
      res.status(403).json({ error: 'Forbidden' }); return
    }

    const { planId, notes } = req.body as { planId: number; notes?: string }
    if (!planId) { res.status(400).json({ error: 'planId is required' }); return }

    // Verify plan exists and is Active
    const planRes = await pool.query('SELECT * FROM plans WHERE id = $1', [planId])
    if (!planRes.rows[0]) { res.status(404).json({ error: 'Plan not found' }); return }
    // A private plan (not shown on sign-up, e.g. Angel) is assigned by the Super Admin only
    if (!isSuperAdmin && !planRes.rows[0].is_platform) { res.status(403).json({ error: 'This plan is assigned by the platform administrator.' }); return }
    if (planRes.rows[0].status !== 'Active') {
      res.status(400).json({ error: 'Plan is not active' }); return
    }
    const newPlan = planRes.rows[0]

    // Fetch current tenant plan for the log
    const tenantRes = await pool.query('SELECT id, name, plan_id FROM tenants WHERE id = $1', [tenantId])
    if (!tenantRes.rows[0]) { res.status(404).json({ error: 'Tenant not found' }); return }
    const tenant = tenantRes.rows[0]

    const fromPlanId: number | null = tenant.plan_id ?? null
    let fromPlanName = ''
    if (fromPlanId) {
      const fp = await pool.query('SELECT name FROM plans WHERE id = $1', [fromPlanId])
      fromPlanName = fp.rows[0]?.name ?? ''
    }

    // Who changed it. upgraded_by_id points at the platform's users (master database): a platform user, or the
    // Super Admin behind a support session. An organisation's own Admin lives in its own database — name and
    // email only (their id there would break the link, or point at someone else).
    const by = user.support
      ? { id: user.support.userId, email: user.support.email, name: user.support.name }
      : { id: user.tenantId === PLATFORM_TENANT_ID ? user.userId : null, email: user.email, name: user.name ?? user.email }

    // The plan and its log together
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('UPDATE tenants SET plan_id = $1 WHERE id = $2', [planId, tenantId])
      await client.query(
        `INSERT INTO plan_upgrade_logs
           (tenant_id, from_plan_id, from_plan_name, to_plan_id, to_plan_name,
            upgraded_by_id, upgraded_by_email, upgraded_by_name, notes)
         VALUES ($1,$2,$3,$4,$5,(SELECT id FROM app_users WHERE id = $6),$7,$8,$9)`,
        [tenantId, fromPlanId, fromPlanName, planId, newPlan.name, by.id, by.email, by.name, notes ?? ''])
      await client.query('COMMIT')
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e }
    finally { client.release() }

    // Sync feature_flags from the new plan's included_modules
    await enablePlanModules(tenantId, newPlan.included_modules)

    res.json({
      tenantId,
      tenantName: tenant.name,
      fromPlanId,
      fromPlanName,
      toPlanId: planId,
      toPlanName: newPlan.name,
      activatedModules: newPlan.included_modules ?? [],
    })
  } catch (err) { next(err) }
})

/**
 * POST /api/tenants — Super Admin only. Body: tenant fields + optional admin { name, email }.
 * All or nothing: the tenant row, its database (all migrations + main branch) and the first Admin
 * are made together; if any step fails, what was made is removed again — never a half-built tenant.
 * With an admin, the response carries adminUser { name, email, tempPassword } (shown once, also emailed).
 */
router.post('/', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const rawAdmin = (req.body as { admin?: { name?: unknown; email?: unknown } }).admin
    let admin: { name: string; email: string } | null = null
    if (rawAdmin && typeof rawAdmin === 'object') {
      admin = { name: String(rawAdmin.name ?? '').trim(), email: String(rawAdmin.email ?? '').trim().toLowerCase() }
      if (!admin.name || admin.name.length > 120) { res.status(400).json({ error: 'Admin name is required (up to 120 characters).' }); return }
      if (!USER_EMAIL_RE.test(admin.email)) { res.status(400).json({ error: 'Enter a valid admin email address.' }); return }
      const { rowCount: taken } = await pool.query('SELECT 1 FROM user_directory WHERE email = $1', [admin.email])
      if (taken) { res.status(409).json({ error: `An account with ${admin.email} already exists — use another admin email.` }); return }
    }
    const body = toSnake(req.body as Record<string, unknown>)
    delete body.admin
    delete body.id
    delete body.created_at      // let DB use DEFAULT NOW()
    delete body.module_overrides // not a tenants column
    // Own sign-in address: the one given (validated), or one made from the code (ACME → acme)
    if (body.subdomain) {
      const s = checkSubdomain(body.subdomain)
      if (!s.ok) { res.status(400).json({ error: s.error }); return }
      body.subdomain = s.value
    } else {
      body.subdomain = await uniqueSubdomain(String(body.code ?? ''))
    }
    // Plan picked by the Super Admin (any Active plan, private ones like Angel included)
    let planModules: string[] = []
    if (body.plan_id !== undefined && body.plan_id !== null && body.plan_id !== '') {
      const { rows: [plan] } = await pool.query(`SELECT included_modules FROM plans WHERE id = $1 AND status = 'Active'`, [Number(body.plan_id)])
      if (!plan) { res.status(400).json({ error: 'The selected plan is not available.' }); return }
      body.plan_id = Number(body.plan_id)
      planModules = plan.included_modules ?? []
    } else delete body.plan_id
    await onlyTenantColumns(body)
    const keys = Object.keys(body)
    const values = Object.values(body)
    const cols = keys.join(', ')
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ')
    const { rows } = await pool.query(
      `INSERT INTO tenants (${cols}) VALUES (${placeholders}) RETURNING *`,
      values
    )
    const id = rows[0].id as number
    let adminUser: { name: string; email: string; tempPassword?: string } | null = null
    try {
      await ensureTenantDatabase(id)
      readyTenants.add(id)
      await enablePlanModules(id, planModules)
      if (admin) {
        const made = await createTenantUser(rows[0], { ...admin, role: 'Admin', status: 'Active' })
        if ('error' in made) throw Object.assign(new Error(made.error), { status: made.status })
        adminUser = { ...admin, tempPassword: made.tempPassword }
      }
    } catch (err) {
      // Undo: no tenant without a complete database and its admin
      await pool.query('DELETE FROM user_directory WHERE tenant_id = $1', [id]).catch(() => {})
      await dropTenantDatabase(id).catch((e: unknown) => console.error(`[tenants] could not drop database of failed tenant ${id}:`, e))
      await pool.query('DELETE FROM tenants WHERE id = $1', [id]).catch(() => {})
      const status = (err as { status?: number }).status
      if (status && status < 500) { res.status(status).json({ error: (err as Error).message }); return }
      throw err
    }
    res.status(201).json({ ...presentTenant(rows[0]), ...(adminUser ? { adminUser } : {}) })
  } catch (err) {
    const e = err as { code?: string; constraint?: string }
    if (e.code === '23505' && e.constraint === 'idx_tenants_subdomain') {
      res.status(400).json({ error: 'That subdomain is already used by another organisation.' }); return
    }
    next(err)
  }
})

/**
 * POST /api/tenants/:id/enter — Super Admin signs in to an organisation and works in it as its Admin
 * (a platform support session; lib/supportSession.ts). Leave with POST /api/auth/support/exit.
 */
router.post('/:id/enter', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const me = req.user!
    if (me.support || me.tenantId !== PLATFORM_TENANT_ID) { res.status(400).json({ error: 'Go back to the platform first.' }); return }
    const id = Number(req.params.id)
    if (id === PLATFORM_TENANT_ID) { res.status(400).json({ error: 'This is the platform organisation — you are already in it.' }); return }
    const t = await tenantRow(id)   // also brings its database up to date
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const session = await startSupportSession({ id, name: String(t.name ?? '') }, me)
    res.json({ ...session, tenant: { id, name: t.name } })
  } catch (err) { next(err) }
})

/** PUT /api/tenants/:id — Super Admin only */
router.put('/:id', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const body = toSnake(req.body as Record<string, unknown>)
    delete body.id
    delete body.created_at      // immutable after creation
    delete body.module_overrides // not a tenants column
    // Own address (acme.<base>): validated; empty removes it. The platform lives on the main domain.
    if ('subdomain' in body) {
      if (Number(req.params.id) === 1 || body.subdomain === '' || body.subdomain === null) body.subdomain = null
      else {
        const s = checkSubdomain(body.subdomain)
        if (!s.ok) { res.status(400).json({ error: s.error }); return }
        body.subdomain = s.value
      }
    }
    await onlyTenantColumns(body)
    const keys = Object.keys(body)
    if (!keys.length) { res.status(400).json({ error: 'Nothing to update' }); return }
    const values = Object.values(body)
    const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(', ')
    const { rows } = await pool.query(
      `UPDATE tenants SET ${sets} WHERE id = $${keys.length + 1} RETURNING *`,
      [...values, req.params.id]
    )
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    await syncTenantRow(rows[0].id as number)
    if ('status' in body) forgetAccessCache()
    res.json(presentTenant(rows[0]))
  } catch (err) {
    const e = err as { code?: string; constraint?: string }
    if (e.code === '23505' && e.constraint === 'idx_tenants_subdomain') {
      res.status(400).json({ error: 'That subdomain is already used by another organisation.' }); return
    }
    next(err)
  }
})

// ── A tenant's users (Super Admin) ────────────────────────────────────────────
// Each organisation's users live in its own database; logins are found through the master
// user_directory (email → tenant). These routes keep both in step.
const SA = requireRole('Super Admin')
/**
 * Tenants whose database is known to be complete in this server process. One whose creation was
 * cut short (server restarted mid-setup) is finished — remaining migrations, settings row, main
 * branch — the first time it is opened here, instead of failing on missing columns.
 */
const readyTenants = new Set<number>()

/** Turn on a plan's modules in the tenant's feature flags (new organisation / plan change) */
async function enablePlanModules(tenantId: number, modules: string[] | null | undefined) {
  for (const key of modules ?? []) {
    await poolForTenant(tenantId).query(
      `INSERT INTO feature_flags (tenant_id, key, enabled)
       VALUES ($1, $2, TRUE)
       ON CONFLICT (tenant_id, key) DO UPDATE SET enabled = TRUE`,
      [tenantId, key]
    )
  }
}
async function tenantRow(id: number) {
  if (!Number.isInteger(id) || id < 1) return null
  const { rows } = await pool.query('SELECT t.*, p.name AS plan_name, p.max_users FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id WHERE t.id = $1', [id])
  const t = rows[0] ?? null
  if (t && !readyTenants.has(t.id as number)) {
    await ensureTenantDatabase(t.id as number)
    readyTenants.add(t.id as number)
  }
  return t
}

// ── Configuration file (JSON): company, categories, products, customers, templates ──
/** GET /api/tenants/:id/config — the organisation's current set-up as a config file */
router.get('/:id/config', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    // ?sections=customers,vendors,… — only those parts of the file
    const sections = typeof req.query.sections === 'string' ? req.query.sections.split(',').map(s => s.trim()).filter(Boolean) : undefined
    res.json(await exportTenantConfig(t.id as number, sections))
  } catch (err) { next(err) }
})

/** POST /api/tenants/:id/config — import a config file (adds new records, updates matching ones; ?dryRun=1 only checks it) */
router.post('/:id/config', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const parsed = parseTenantConfig(req.body)
    if (!parsed.ok) { res.status(400).json({ error: `The config file has ${parsed.errors.length} problem(s).`, details: parsed.errors }); return }
    if (req.query.dryRun === '1') { res.json({ ok: true, dryRun: true }); return }
    const summary = await importTenantConfig(t.id as number, parsed.config)
    res.json({ ok: true, summary })
  } catch (err) {
    if (err instanceof ConfigImportError) { res.status(400).json({ error: 'The config file could not be imported.', details: [err.message] }); return }
    next(err)
  }
})

// ── Access policy (Tenant Management → Access & flow; lib/tenantPolicy.ts) ──────────────────────

/** GET /api/tenants/me/policy — the signed-in organisation's policy (the app hides what it turns off) */
router.get('/me/policy', async (req, res) => {
  res.json(await getPolicy(req.user!.tenantId))
})

/** GET /api/tenants/:id/policy — Super Admin: the policy, what can be set, the plan's limits and current usage */
router.get('/:id/policy', SA, async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    const { rows: [t] } = await pool.query(
      `SELECT t.access_policy, p.name AS plan_name, p.max_users, p.max_branches, p.max_warehouses, p.max_products, p.max_invoices,
              p.max_customers, p.max_vendors, p.document_storage_mb
         FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id WHERE t.id = $1`, [id])
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const db = poolForTenant(id)
    const n = (sql: string) => db.query(sql, [id]).then(r => Number(r.rows[0]?.n ?? 0)).catch(() => 0)
    const [users, branches, warehouses, products, customers, vendors, sInv, pInv, bytes] = await Promise.all([
      n(`SELECT COUNT(*) n FROM app_users WHERE tenant_id = $1 AND status = 'Active'`), n('SELECT COUNT(*) n FROM branches WHERE tenant_id = $1'),
      n('SELECT COUNT(*) n FROM warehouses WHERE tenant_id = $1'), n('SELECT COUNT(*) n FROM products WHERE tenant_id = $1 AND deleted_at IS NULL'),
      n('SELECT COUNT(*) n FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL'), n('SELECT COUNT(*) n FROM vendors WHERE tenant_id = $1 AND deleted_at IS NULL'),
      n('SELECT COUNT(*) n FROM sales_invoices WHERE tenant_id = $1 AND deleted_at IS NULL'), n('SELECT COUNT(*) n FROM purchase_invoices WHERE tenant_id = $1 AND deleted_at IS NULL'),
      n('SELECT COALESCE(SUM(bytes), 0) n FROM documents WHERE tenant_id = $1'),
    ])
    const lim = (v: unknown) => v === null || v === undefined ? -1 : Number(v)
    res.json({
      policy: t.access_policy ? cleanPolicy(t.access_policy) : EMPTY_POLICY,
      catalog: CATALOG.map(m => ({ key: m.key, label: m.label, group: m.group, pages: m.pages.map(p => ({ key: p.key, label: p.label, events: p.events })) })),
      events: Object.fromEntries(Object.entries(EVENT_DEFS).map(([k, e]) => [k, e.label])),
      flow: { chains: FLOW_CHAINS, rules: FLOW_RULES, approval: Object.entries(APPROVAL_DOCS).map(([page, d]) => ({ page, label: d.label })) },
      plan: {
        name: t.plan_name ?? null,
        limits: { users: lim(t.max_users), branches: lim(t.max_branches), warehouses: lim(t.max_warehouses), products: lim(t.max_products),
                  customers: lim(t.max_customers), vendors: lim(t.max_vendors), invoices: lim(t.max_invoices), storageMb: lim(t.document_storage_mb) },
      },
      usage: { users, branches, warehouses, products, customers, vendors, invoices: sInv + pInv, storageMb: Math.round(bytes / 1024 / 1024 * 10) / 10 },
    })
  } catch (err) { next(err) }
})

/** PUT /api/tenants/:id/policy — Super Admin: save the organisation's policy (applies within a few seconds) */
router.put('/:id/policy', SA, async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (id === PLATFORM_TENANT_ID) { res.status(400).json({ error: 'The platform organisation has no access policy.' }); return }
    const policy = cleanPolicy((req.body as { policy?: unknown })?.policy)
    const { rowCount } = await pool.query('UPDATE tenants SET access_policy = $2::jsonb WHERE id = $1', [id, JSON.stringify(policy)])
    if (!rowCount) { res.status(404).json({ error: 'Organisation not found' }); return }
    forgetPolicy(id)
    res.json(policy)
  } catch (err) { next(err) }
})

/**
 * GET / PUT /api/tenants/:id/accounting-style — Super Admin (Tenant Management → Modules): 'boss' or 'tally'.
 * Kept in the organisation's own settings (system_config), so its screens follow it at once.
 */
router.get('/:id/accounting-style', SA, async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    const { rows: [r] } = await poolForTenant(id).query('SELECT accounting_style FROM system_config WHERE tenant_id = $1', [id])
    res.json({ style: r?.accounting_style === 'tally' ? 'tally' : 'boss' })
  } catch (err) { next(err) }
})
router.put('/:id/accounting-style', SA, async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    const style = (req.body as { style?: unknown })?.style
    if (style !== 'boss' && style !== 'tally') { res.status(400).json({ error: 'Choose BOSS or Tally accounts.' }); return }
    const { rows: [t] } = await pool.query('SELECT id FROM tenants WHERE id = $1', [id])
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const db = poolForTenant(id)
    const { rowCount } = await db.query('UPDATE system_config SET accounting_style = $2, updated_at = NOW() WHERE tenant_id = $1', [id, style])
    if (!rowCount) await db.query('INSERT INTO system_config (tenant_id, accounting_style) VALUES ($1, $2) ON CONFLICT (tenant_id) DO UPDATE SET accounting_style = EXCLUDED.accounting_style', [id, style])
    res.json({ style })
  } catch (err) { next(err) }
})

/** GET /api/tenants/:id/summary — users, plan and sign-in activity at a glance */
router.get('/:id/summary', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Not found' }); return }
    const { rows } = await poolForTenant(t.id).query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'Active')::int AS active,
              COUNT(*) FILTER (WHERE role = 'Admin')::int AS admins,
              COUNT(*) FILTER (WHERE must_change_password)::int AS pending_password,
              MAX(last_login) AS last_login
         FROM app_users WHERE tenant_id = $1`, [t.id])
    res.json({ ...toCamel(rows[0] ?? {}), planId: t.plan_id ?? null, planName: t.plan_name ?? null, maxUsers: t.max_users ?? null, roles: tenantRoles(t.id) })
  } catch (err) { next(err) }
})

/** GET /api/tenants/:id/users */
router.get('/:id/users', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Not found' }); return }
    const { rows } = await poolForTenant(t.id).query(`SELECT ${USER_COLS} FROM app_users WHERE tenant_id = $1 ORDER BY name`, [t.id])
    res.json(rows.map(toCamel))
  } catch (err) { next(err) }
})

/**
 * POST /api/tenants/:id/users — { name, email, role, status?, password? }
 * Without a password one is generated, emailed to the user, returned once (to share if mail is off)
 * and must be changed at first sign-in.
 */
router.post('/:id/users', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const b = req.body as { name?: string; email?: string; role?: string; status?: string; password?: string }
    const name = String(b.name ?? '').trim()
    const email = String(b.email ?? '').trim().toLowerCase()
    const role = String(b.role ?? '')
    const status = b.status ?? 'Active'
    if (!name || name.length > 120)       { res.status(400).json({ error: 'Name is required (up to 120 characters).' }); return }
    if (!USER_EMAIL_RE.test(email))       { res.status(400).json({ error: 'Enter a valid email address.' }); return }
    if (!tenantRoles(t.id).includes(role)) { res.status(400).json({ error: `Role must be one of: ${tenantRoles(t.id).join(', ')}` }); return }
    if (status !== 'Active' && status !== 'Inactive') { res.status(400).json({ error: 'Status must be Active or Inactive.' }); return }
    if (b.password && b.password.length < 8) { res.status(400).json({ error: 'Password must be at least 8 characters.' }); return }
    const made = await createTenantUser(t, { name, email, role, status, password: b.password })
    if ('error' in made) { res.status(made.status).json({ error: made.error }); return }
    res.status(201).json(made)
  } catch (err) { next(err) }
})

/** PUT /api/tenants/:id/users/:userId — { name?, email?, role?, status?, mustChangePassword? } */
router.put('/:id/users/:userId', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const userId = Number(req.params.userId)
    const b = req.body as { name?: string; email?: string; role?: string; status?: string; mustChangePassword?: boolean }
    const sets: string[] = []
    const vals: unknown[] = []
    const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length + 2}`) }
    if (b.name !== undefined) {
      const name = String(b.name).trim()
      if (!name || name.length > 120) { res.status(400).json({ error: 'Name is required (up to 120 characters).' }); return }
      add('name', name)
    }
    let email: string | undefined
    if (b.email !== undefined) {
      email = String(b.email).trim().toLowerCase()
      if (!USER_EMAIL_RE.test(email)) { res.status(400).json({ error: 'Enter a valid email address.' }); return }
      const { rows: taken } = await pool.query(
        'SELECT 1 FROM user_directory WHERE email = $1 AND NOT (tenant_id = $2 AND user_id = $3)', [email, t.id, userId])
      if (taken[0]) { res.status(409).json({ error: 'An account with this email already exists.' }); return }
      add('email', email)
    }
    if (b.role !== undefined) {
      if (!tenantRoles(t.id).includes(b.role)) { res.status(400).json({ error: `Role must be one of: ${tenantRoles(t.id).join(', ')}` }); return }
      add('role', b.role)
    }
    if (b.status !== undefined) {
      if (b.status !== 'Active' && b.status !== 'Inactive') { res.status(400).json({ error: 'Status must be Active or Inactive.' }); return }
      if (b.status === 'Inactive' && userId === req.user!.userId && t.id === req.user!.tenantId) { res.status(400).json({ error: 'You cannot deactivate your own account.' }); return }
      add('status', b.status)
    }
    if (b.mustChangePassword !== undefined) add('must_change_password', b.mustChangePassword === true)
    if (!sets.length) { res.status(400).json({ error: 'Nothing to update' }); return }
    const { rows } = await poolForTenant(t.id).query(
      `UPDATE app_users SET ${sets.join(', ')} WHERE id = $1 AND tenant_id = $2 RETURNING ${USER_COLS}`, [userId, t.id, ...vals])
    if (!rows[0]) { res.status(404).json({ error: 'User not found' }); return }
    if (email) await pool.query('UPDATE user_directory SET email = $1 WHERE tenant_id = $2 AND user_id = $3', [email, t.id, userId])
    if (b.status !== undefined) forgetAccessCache()
    res.json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/** POST /api/tenants/:id/users/:userId/reset-password — { password? }: set one, or generate + email one */
router.post('/:id/users/:userId/reset-password', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const given = (req.body as { password?: string }).password
    if (given && given.length < 8) { res.status(400).json({ error: 'Password must be at least 8 characters.' }); return }
    const password = given || generatePassword()
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS)
    const { rows } = await poolForTenant(t.id).query(
      `UPDATE app_users SET password_hash = $1, must_change_password = TRUE WHERE id = $2 AND tenant_id = $3 RETURNING ${USER_COLS}`,
      [hash, Number(req.params.userId), t.id])
    if (!rows[0]) { res.status(404).json({ error: 'User not found' }); return }
    if (!given) {
      sendPasswordResetEmail({ to: rows[0].email as string, name: rows[0].name as string, password })
        .catch((err: unknown) => console.error('Password reset email failed:', err))
    }
    res.json({ user: toCamel(rows[0]), email: rows[0].email, ...(given ? {} : { tempPassword: password }) })
  } catch (err) { next(err) }
})

/** DELETE /api/tenants/:id/users/:userId */
router.delete('/:id/users/:userId', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const userId = Number(req.params.userId)
    if (userId === req.user!.userId && t.id === req.user!.tenantId) { res.status(400).json({ error: 'You cannot delete your own account.' }); return }
    const { rows } = await poolForTenant(t.id).query('DELETE FROM app_users WHERE id = $1 AND tenant_id = $2 RETURNING id', [userId, t.id])
    if (!rows[0]) { res.status(404).json({ error: 'User not found' }); return }
    await pool.query('DELETE FROM user_directory WHERE tenant_id = $1 AND user_id = $2', [t.id, userId])
    res.status(204).end()
  } catch (err) { next(err) }
})

/**
 * POST /api/tenants/:id/users-action — { action }: whole-organisation controls
 *   force-password-change  every user sets a new password at next sign-in
 *   deactivate-all / activate-all  (the signed-in Super Admin is never deactivated)
 */
router.post('/:id/users-action', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Organisation not found' }); return }
    const action = (req.body as { action?: string }).action
    const self = t.id === req.user!.tenantId ? req.user!.userId : 0
    const sql = action === 'force-password-change' ? 'UPDATE app_users SET must_change_password = TRUE WHERE tenant_id = $1 AND id <> $2'
      : action === 'deactivate-all' ? `UPDATE app_users SET status = 'Inactive' WHERE tenant_id = $1 AND id <> $2`
      : action === 'activate-all' ? `UPDATE app_users SET status = 'Active' WHERE tenant_id = $1 AND id <> $2`
      : null
    if (!sql) { res.status(400).json({ error: 'Unknown action' }); return }
    const { rowCount } = await poolForTenant(t.id).query(sql, [t.id, self])
    forgetAccessCache()
    res.json({ ok: true, affected: rowCount ?? 0 })
  } catch (err) { next(err) }
})

// ── Delete all business data (testing) — lib/dataWipe.ts ──
// Two confirmations: the organisation code typed on the warning, then the platform's delete key (DATA_WIPE_KEY in
// the server's .env — fixed, like a password, known only to whoever runs the platform) together with a code emailed
// to the business email. Without DATA_WIPE_KEY set the feature is off. Every request is kept in data_wipes (master).
const WIPE_MINUTES = 10
const WIPE_TRIES = 5
const wipeHash = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const wipeCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
const escHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

const WIPE_KEY_MIN = 8
/** The delete key from the server's environment ('' = not set: deleting is off) */
const wipeKey = () => { const k = (process.env.DATA_WIPE_KEY ?? '').trim(); return k.length >= WIPE_KEY_MIN ? k : '' }
const keyMatches = (given: string) => {
  const k = wipeKey()
  return !!k && crypto.timingSafeEqual(Buffer.from(wipeHash(`key:${given}`)), Buffer.from(wipeHash(`key:${k}`)))
}
/** Where the code goes: the business email */
const businessEmail = (t: Record<string, unknown>) => { const e = String(t.email ?? '').trim(); return USER_EMAIL_RE.test(e) ? e : '' }
const NO_KEY = `Deleting business data is turned off: set DATA_WIPE_KEY (at least ${WIPE_KEY_MIN} characters) in the server's .env and restart the server.`

async function sendWipeCode(to: string, code: string, which: string, t: Record<string, unknown>, by: string) {
  const org = `${String(t.name)} (${String(t.code)})`
  const subject = `${code} — code to DELETE ALL DATA of ${String(t.name)}`
  const html = `<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;color:#0f172a">
    <div style="height:4px;background:#dc2626;border-radius:2px"></div>
    <p style="margin-top:18px"><b>${escHtml(by)}</b> asked to <b style="color:#b91c1c">delete all business data</b> of <b>${escHtml(org)}</b>:
      customers, vendors, products, stock, sales, purchases, POS, accounts entries, HR, letters, documents and more. The business profile, settings and users stay.</p>
    <p>The ${escHtml(which)} code (needed together with the platform's delete key):</p>
    <p style="font-size:30px;font-weight:800;letter-spacing:8px;margin:18px 0;color:#b91c1c">${code}</p>
    <p style="color:#64748b;font-size:13px">It works for ${WIPE_MINUTES} minutes. If you did not expect this, do not share the code — nothing is deleted without it.</p>
  </div>`
  const text = `${by} asked to DELETE ALL BUSINESS DATA of ${org}. ${which} code: ${code} (works for ${WIPE_MINUTES} minutes), needed together with the platform's delete key. If you did not expect this, do not share it.`
  const m = platformMailer()
  if (m) { await m.transport.sendMail({ from: m.from, to, subject, html, text }); return }
  if (process.env.NODE_ENV === 'production') throw new Error('Email is not set up on the server, so the codes cannot be sent.')
  console.log(`\n[data-wipe] ${which} code for ${to} (${org}): ${code}\n`)   // development: no SMTP set
}

/** GET /api/tenants/:id/data-wipe — what would be deleted (counts), what stays, where the codes go */
router.get('/:id/data-wipe', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Not found' }); return }
    if (t.id === PLATFORM_TENANT_ID) { res.status(400).json({ error: "The platform organisation's data cannot be deleted." }); return }
    const groups = await wipePreview(t.id as number)
    const { rows: last } = await pool.query(
      `SELECT requested_by, status, deleted, done_at FROM data_wipes WHERE tenant_id = $1 AND status = 'Done' ORDER BY done_at DESC LIMIT 1`, [t.id])
    res.json({
      groups, total: groups.reduce((s, g) => s + g.count, 0), kept: KEPT_LABELS,
      businessEmail: businessEmail(t), keySet: !!wipeKey(), notTouched: await unclassified(t.id as number),
      lastWipe: last[0] ? toCamel(last[0]) : null,
    })
  } catch (err) { next(err) }
})

/** POST /api/tenants/:id/data-wipe/start { code } — the organisation code; emails the code to the business email */
router.post('/:id/data-wipe/start', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t) { res.status(404).json({ error: 'Not found' }); return }
    if (t.id === PLATFORM_TENANT_ID) { res.status(400).json({ error: "The platform organisation's data cannot be deleted." }); return }
    if (String((req.body as { code?: unknown }).code ?? '').trim() !== String(t.code)) {
      res.status(400).json({ error: `Type the organisation code ${String(t.code)} exactly to continue.` }); return
    }
    if (!wipeKey()) { res.status(400).json({ error: NO_KEY }); return }
    const u = req.user!
    const email = businessEmail(t)
    if (!email) { res.status(400).json({ error: `${String(t.name)} has no business email. Add it to the organisation first — one code is sent there.` }); return }
    const { rows: [recent] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM data_wipes WHERE tenant_id = $1 AND created_at > NOW() - INTERVAL '1 hour'`, [t.id])
    if (recent.n >= 5) { res.status(429).json({ error: 'Too many requests for this organisation. Try again in an hour.' }); return }
    // A new request replaces any earlier one still waiting
    await pool.query(`UPDATE data_wipes SET status = 'Replaced' WHERE tenant_id = $1 AND status = 'Pending'`, [t.id])
    const token = crypto.randomBytes(24).toString('hex')
    const businessCode = wipeCode()
    const by = `${u.name || u.email} (${u.email})`
    await pool.query(
      `INSERT INTO data_wipes (tenant_id, token, requested_by_id, requested_by, platform_email, business_email, platform_code_hash, business_code_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + make_interval(mins => $9))`,
      [t.id, token, u.userId, by, '(delete key)', email, '', wipeHash(`${token}:b:${businessCode}`), WIPE_MINUTES])
    try {
      await sendWipeCode(email, businessCode, 'business', t, by)
    } catch (e) {
      await pool.query(`UPDATE data_wipes SET status = 'Failed', error = $2 WHERE token = $1`, [token, (e as Error).message])
      res.status(502).json({ error: `The code could not be emailed: ${(e as Error).message}` }); return
    }
    res.json({ requestId: token, businessEmail: email, minutes: WIPE_MINUTES })
  } catch (err) { next(err) }
})

/** POST /api/tenants/:id/data-wipe/confirm { requestId, key, businessCode } — the delete key + the emailed code; deletes everything */
router.post('/:id/data-wipe/confirm', SA, async (req, res, next) => {
  try {
    const t = await tenantRow(Number(req.params.id))
    if (!t || t.id === PLATFORM_TENANT_ID) { res.status(404).json({ error: 'Not found' }); return }
    if (!wipeKey()) { res.status(400).json({ error: NO_KEY }); return }
    const b = req.body as { requestId?: unknown; key?: unknown; businessCode?: unknown }
    const token = String(b.requestId ?? ''), key = String(b.key ?? '').slice(0, 200), bc = String(b.businessCode ?? '').trim()
    const { rows: [w] } = await pool.query(
      `SELECT id, business_code_hash, attempts, status, expires_at < NOW() AS expired, requested_by_id
         FROM data_wipes WHERE tenant_id = $1 AND token = $2`, [t.id, token])
    if (!w || w.status !== 'Pending' || w.requested_by_id !== req.user!.userId) { res.status(400).json({ error: 'This request is no longer open. Start again.' }); return }
    if (w.expired) { await pool.query(`UPDATE data_wipes SET status = 'Expired' WHERE id = $1`, [w.id]); res.status(400).json({ error: 'The codes have expired. Start again.' }); return }
    const same = (h: string, s: string) => crypto.timingSafeEqual(Buffer.from(wipeHash(s)), Buffer.from(h))
    const ok = keyMatches(key) && /^\d{6}$/.test(bc) && same(w.business_code_hash, `${token}:b:${bc}`)
    if (!ok) {
      const tries = w.attempts + 1
      await pool.query(`UPDATE data_wipes SET attempts = $2, status = CASE WHEN $2 >= ${WIPE_TRIES} THEN 'Blocked' ELSE status END WHERE id = $1`, [w.id, tries])
      res.status(400).json({ error: tries >= WIPE_TRIES ? 'Too many wrong tries. Start again.' : `The delete key or the code is wrong. ${WIPE_TRIES - tries} tries left.` }); return
    }
    // Only one run, even if confirmed twice at once
    const { rowCount } = await pool.query(`UPDATE data_wipes SET status = 'Running' WHERE id = $1 AND status = 'Pending'`, [w.id])
    if (!rowCount) { res.status(409).json({ error: 'This request is already running.' }); return }
    let result
    try { result = await wipeBusinessData(t.id as number) } catch (e) {
      await pool.query(`UPDATE data_wipes SET status = 'Failed', error = $2, done_at = NOW() WHERE id = $1`, [w.id, (e as Error).message])
      throw e
    }
    await pool.query(`UPDATE data_wipes SET status = 'Done', deleted = $2, done_at = NOW() WHERE id = $1`, [w.id, JSON.stringify(result)])
    // The organisation's activity log starts again with this entry
    const u = req.user!
    await poolForTenant(t.id as number).query(
      `INSERT INTO activity_logs (tenant_id, doc_type, doc_id, doc_no, action, notes, user_email, user_id, user_name, source)
       VALUES ($1, 'organisation', $1, $2, 'Business data deleted', $3, $4, NULL, $5, 'server')`,
      [t.id, String(t.code), `${result.total} records deleted by platform support (${u.email}). Business profile, settings and users kept.`, u.email, `${u.name ?? u.email} (platform support)`])
    forgetAccessCache()
    res.json(result)
  } catch (err) { next(err) }
})

/** DELETE /api/tenants/:id — Super Admin only */
router.delete('/:id', requireRole('Super Admin'), async (req, res, next) => {
  try {
    if (Number(req.params.id) === PLATFORM_TENANT_ID) { res.status(400).json({ error: 'The platform organisation cannot be deleted.' }); return }
    const { rowCount } = await pool.query('DELETE FROM tenants WHERE id = $1', [req.params.id])
    if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
    // Revoke logins. The tenant's database is kept (not dropped) so its data can be recovered.
    await pool.query('DELETE FROM user_directory WHERE tenant_id = $1', [req.params.id])
    forgetAccessCache()
    res.status(204).send()
  } catch (err) { next(err) }
})

export default router

