import { Router } from 'express'
// The tenant registry lives in the master DB; each tenant's data lives in its own DB
import { masterPool as pool, poolForTenant } from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel, toSnake } from '../lib/transform.js'
import { ensureTenantDatabase, syncTenantRow } from '../lib/tenant-db.js'
import { checkSubdomain, uniqueSubdomain } from '../lib/subdomain.js'

const router = Router()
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
    res.json(rows.map(toCamel))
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
    if (gstNo && !/^[0-9]{2}[A-Z0-9]{13}$/.test(String(gstNo).trim().toUpperCase())) {
      res.status(400).json({ error: 'GSTIN must be 15 characters, e.g. 33AAACD1234F1Z5.' }); return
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
    await syncTenantRow(tenantId)
    res.json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/**
 * PUT /api/tenants/me/branding — Admin or Super Admin updates their own tenant's
 * look: theme colours, logo initials, brand name and uploaded logo (data URL).
 * Body: { primaryColor, darkColor, accentColor, lightTint, midTint, tintBg, logoText, brandName, logoUrl }
 */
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
    res.json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/** GET /api/tenants/:id */
router.get('/:id', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tenants WHERE id = $1', [req.params.id])
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    res.json(toCamel(rows[0]))
  } catch (err) { next(err) }
})

/** POST /api/tenants/:id/upgrade-plan — Admin (own tenant) or Super Admin (any tenant) */
router.post('/:id/upgrade-plan', async (req, res, next) => {
  try {
    const user = req.user!
    const tenantId = parseInt(req.params.id, 10)
    const isSuperAdmin = user.role === 'Super Admin'

    // Admin can only upgrade their own tenant
    if (!isSuperAdmin && user.tenantId !== tenantId) {
      res.status(403).json({ error: 'Forbidden' }); return
    }

    const { planId, notes } = req.body as { planId: number; notes?: string }
    if (!planId) { res.status(400).json({ error: 'planId is required' }); return }

    // Verify plan exists and is Active
    const planRes = await pool.query('SELECT * FROM plans WHERE id = $1', [planId])
    if (!planRes.rows[0]) { res.status(404).json({ error: 'Plan not found' }); return }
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

    // Update tenant plan
    await pool.query('UPDATE tenants SET plan_id = $1 WHERE id = $2', [planId, tenantId])

    // Sync feature_flags from the new plan's included_modules
    const modules: string[] = newPlan.included_modules ?? []
    for (const key of modules) {
      await poolForTenant(tenantId).query(
        `INSERT INTO feature_flags (tenant_id, key, enabled)
         VALUES ($1, $2, TRUE)
         ON CONFLICT (tenant_id, key) DO UPDATE SET enabled = TRUE`,
        [tenantId, key]
      )
    }

    // Write audit log
    await pool.query(
      `INSERT INTO plan_upgrade_logs
         (tenant_id, from_plan_id, from_plan_name, to_plan_id, to_plan_name,
          upgraded_by_id, upgraded_by_email, upgraded_by_name, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        tenantId,
        fromPlanId, fromPlanName,
        planId, newPlan.name,
        user.userId, user.email, user.name ?? user.email,
        notes ?? '',
      ]
    )

    res.json({
      tenantId,
      tenantName: tenant.name,
      fromPlanId,
      fromPlanName,
      toPlanId: planId,
      toPlanName: newPlan.name,
      activatedModules: modules,
    })
  } catch (err) { next(err) }
})

/** POST /api/tenants — Super Admin only */
router.post('/', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const body = toSnake(req.body as Record<string, unknown>)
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
    const keys = Object.keys(body)
    const values = Object.values(body)
    const cols = keys.join(', ')
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ')
    const { rows } = await pool.query(
      `INSERT INTO tenants (${cols}) VALUES (${placeholders}) RETURNING *`,
      values
    )
    await ensureTenantDatabase(rows[0].id as number)
    res.status(201).json(toCamel(rows[0]))
  } catch (err) {
    const e = err as { code?: string; constraint?: string }
    if (e.code === '23505' && e.constraint === 'idx_tenants_subdomain') {
      res.status(400).json({ error: 'That subdomain is already used by another organisation.' }); return
    }
    next(err)
  }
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
    const keys = Object.keys(body)
    const values = Object.values(body)
    const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(', ')
    const { rows } = await pool.query(
      `UPDATE tenants SET ${sets} WHERE id = $${keys.length + 1} RETURNING *`,
      [...values, req.params.id]
    )
    if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
    await syncTenantRow(rows[0].id as number)
    res.json(toCamel(rows[0]))
  } catch (err) {
    const e = err as { code?: string; constraint?: string }
    if (e.code === '23505' && e.constraint === 'idx_tenants_subdomain') {
      res.status(400).json({ error: 'That subdomain is already used by another organisation.' }); return
    }
    next(err)
  }
})

/** DELETE /api/tenants/:id — Super Admin only */
router.delete('/:id', requireRole('Super Admin'), async (req, res, next) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM tenants WHERE id = $1', [req.params.id])
    if (!rowCount) { res.status(404).json({ error: 'Not found' }); return }
    // Revoke logins. The tenant's database is kept (not dropped) so its data can be recovered.
    await pool.query('DELETE FROM user_directory WHERE tenant_id = $1', [req.params.id])
    res.status(204).send()
  } catch (err) { next(err) }
})

export default router

