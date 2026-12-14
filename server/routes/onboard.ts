/**
 * POST /api/onboard        — public tenant self-service signup
 * GET  /api/onboard/plans  — public list of platform plans
 */
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { randomBytes } from 'crypto'
import type { PoolClient } from 'pg'
// Signup is public (no tenant context): `pool` is the master DB here
import { masterPool as pool, poolForTenant } from '../db.js'
import { ensureTenantDatabase, dropTenantDatabase } from '../lib/tenant-db.js'
import { signToken } from '../middleware/auth.js'
import { BASE_DOMAIN, uniqueSubdomain } from '../lib/subdomain.js'
import { installDefaultCoa } from './coa.js'
import { toCamel } from '../lib/transform.js'
import { sendWelcomeEmail } from '../lib/mailer.js'

const router = Router()

// ── GET /api/onboard/plans ─────────────────────────────────────────────────
// No auth. Returns Active plans from the platform tenant (id=1).
// A plan is "public" when: tenant_id=1 AND status='Active' AND is_platform=TRUE.
router.get('/plans', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM plans WHERE tenant_id = 1 AND is_platform = TRUE AND status = 'Active' ORDER BY monthly_price`
  )
  res.json(rows.map(toCamel))
})

// ── GET /api/onboard/org-types ─────────────────────────────────────────────
// No auth. Returns active org types for the signup page.
router.get('/org-types', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM org_types WHERE is_active = TRUE ORDER BY sort_order, id`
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

// ── GET /api/onboard/settings ──────────────────────────────────────────────
// No auth. Returns public-safe platform settings for the onboarding page.
router.get('/settings', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT enable_org_type_selection, show_extensions_menu, workspace_hide_tabs
     FROM system_config WHERE tenant_id = 1 LIMIT 1`
  )
  const row = rows[0]
  res.json({
    enableOrgTypeSelection: row ? row.enable_org_type_selection : true,
    showExtensionsMenu:     row ? row.show_extensions_menu      : true,
    workspaceHideTabs:      row ? row.workspace_hide_tabs       : false,
  })
})

// ── GET /api/onboard/resolve-code?base=ACME ───────────────────────────────
// No auth. Returns the first available org code starting from the base value.
// Tries: base → base2 → base3 … up to base99.
router.get('/resolve-code', async (req, res) => {
  const raw = String(req.query.base ?? '').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 10)
  if (!raw || raw.length < 2) { res.status(400).json({ error: 'base is required' }); return }

  const candidates = [raw, ...Array.from({ length: 98 }, (_, i) => `${raw.slice(0, 18)}${i + 2}`)]
  for (const code of candidates) {
    const { rows } = await pool.query('SELECT 1 FROM tenants WHERE code = $1', [code])
    if (!rows[0]) { res.json({ code }); return }
  }
  // Fallback: random suffix
  const suffix = randomBytes(3).toString('hex').toUpperCase()
  res.json({ code: `${raw.slice(0, 14)}${suffix}` })
})

// ── POST /api/onboard ──────────────────────────────────────────────────────
// No auth. Creates a new tenant + Admin user atomically.
const EMAIL_RE    = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/
const ORG_CODE_RE = /^[A-Z0-9]{2,20}$/
const BCRYPT_ROUNDS = 12

/** Generate a random 8-character alphanumeric password */
function generatePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  let pwd = ''
  const bytes = randomBytes(8)
  for (const b of bytes) pwd += chars[b % chars.length]
  return pwd
}

router.post('/', async (req, res) => {
  const {
    orgName, orgCode, currency = 'INR', timezone = 'Asia/Kolkata',
    adminName, adminEmail, adminPhone = '',
    planId,
  } = req.body as {
    orgName?: string; orgCode?: string; currency?: string; timezone?: string
    adminName?: string; adminEmail?: string; adminPhone?: string
    planId?: number
  }

  // ── Validation ─────────────────────────────────────────────────────────
  if (!orgName?.trim())               { res.status(400).json({ error: 'Organisation name is required' }); return }
  if (!orgCode || !ORG_CODE_RE.test(orgCode)) {
    res.status(400).json({ error: 'Org code must be 2–20 uppercase letters/digits (e.g. ACME)' }); return
  }
  if (!adminName?.trim())             { res.status(400).json({ error: 'Admin name is required' }); return }
  if (!adminEmail || !EMAIL_RE.test(adminEmail)) {
    res.status(400).json({ error: 'Valid admin email is required' }); return
  }

  // ── Verify plan exists and is a platform plan ──────────────────────────
  let plan: Record<string, unknown> | null = null
  if (planId) {
    const { rows: planRows } = await pool.query(
      `SELECT * FROM plans WHERE id = $1 AND tenant_id = 1 AND is_platform = TRUE AND status = 'Active'`,
      [planId]
    )
    if (!planRows[0]) { res.status(400).json({ error: 'Selected plan is not available' }); return }
    plan = planRows[0]
  }

  const loginEmail = adminEmail.toLowerCase()

  // ── Step 1: register tenant + reserve admin email in the master DB ─────────
  let tenantId: number
  let subdomain = ''
  const master = await pool.connect()
  try {
    await master.query('BEGIN')

    // Duplicate org code check
    const { rows: existingTenant } = await master.query(
      'SELECT id FROM tenants WHERE code = $1',
      [orgCode.toUpperCase()]
    )
    if (existingTenant[0]) {
      await master.query('ROLLBACK')
      res.status(409).json({ error: 'Organisation code already taken. Try a different code.' })
      return
    }

    // Duplicate email check (global, across all tenant DBs)
    const { rows: existingUser } = await master.query(
      'SELECT 1 FROM user_directory WHERE email = $1',
      [loginEmail]
    )
    if (existingUser[0]) {
      await master.query('ROLLBACK')
      res.status(409).json({ error: 'An account with this email already exists.' })
      return
    }

    // Create tenant
    // Own address: acme.<APP_BASE_DOMAIN>, from the organisation code
    subdomain = await uniqueSubdomain(orgCode, master)
    const { rows: tenantRows } = await master.query<{ id: number }>(
      `INSERT INTO tenants (code, name, currency, timezone, phone, status, plan_id, subdomain)
       VALUES ($1, $2, $3, $4, $5, 'Active', $6, $7)
       RETURNING id`,
      [orgCode.toUpperCase(), orgName.trim(), currency, timezone, adminPhone.trim(), plan ? plan.id : null, subdomain]
    )
    tenantId = tenantRows[0].id
    await master.query(
      'INSERT INTO user_directory (email, tenant_id, user_id) VALUES ($1, $2, 0)',
      [loginEmail, tenantId]
    )
    await master.query('COMMIT')
  } catch (err) {
    await master.query('ROLLBACK')
    throw err
  } finally {
    master.release()
  }

  // ── Step 2: create the tenant's own database and seed it ───────────────────
  let dbCreated = false
  let client: PoolClient | null = null
  try {
    dbCreated = (await ensureTenantDatabase(tenantId)).created
    client = await poolForTenant(tenantId).connect()
    await client.query('BEGIN')

    // Auto-generate a temporary password — shown once on the signup screen, changed at first sign-in
    const adminPassword = generatePassword()
    // Create Admin user
    const passwordHash = await bcrypt.hash(adminPassword, BCRYPT_ROUNDS)
    // The main branch was created with the database (ensureTenantDatabase) — the admin works there
    const { rows: userRows } = await client.query(
      `INSERT INTO app_users (tenant_id, name, email, password_hash, role, status, must_change_password, branch_code)
       VALUES ($1, $2, $3, $4, 'Admin', 'Active', TRUE,
               COALESCE((SELECT code FROM branches WHERE tenant_id = $1 AND is_main), 'MAIN'))
       RETURNING id, name, email, role`,
      [tenantId, adminName.trim(), adminEmail.toLowerCase(), passwordHash]
    )
    const user = userRows[0]
    await client.query(`UPDATE branches SET currency = $2 WHERE tenant_id = $1 AND is_main`, [tenantId, currency])
    // Default stock location — stock counts / adjustments need one from day one
    await client.query(
      `INSERT INTO stock_locations (tenant_id, code, name, type) VALUES ($1, 'MAIN', 'Main Store', 'Store') ON CONFLICT DO NOTHING`,
      [tenantId]
    )

    // Create system config — fiscal year derived from current date (April = new FY)
    const now = new Date()
    const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
    const fiscalYear = `${fyStart}-${String(fyStart + 1).slice(-2)}`
    await client.query(
      `INSERT INTO system_config (tenant_id, fiscal_year, base_currency, timezone) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id) DO UPDATE SET fiscal_year = EXCLUDED.fiscal_year, base_currency = EXCLUDED.base_currency, timezone = EXCLUDED.timezone`,
      [tenantId, fiscalYear, currency, timezone]
    )

    // Seed feature flags from the plan's included_modules
    if (plan && Array.isArray(plan.included_modules)) {
      for (const moduleKey of plan.included_modules as string[]) {
        await client.query(
          `INSERT INTO feature_flags (tenant_id, key, label, enabled) VALUES ($1, $2, $2, TRUE)
           ON CONFLICT (tenant_id, key) DO UPDATE SET enabled = TRUE`,
          [tenantId, moduleKey]
        )
      }
    }

    // Seed default tenant roles
    const DEFAULT_ROLES: Array<{ name: string; description: string; permissions: string[] }> = [
      {
        name: 'Finance Manager',
        description: 'COA, ledger and document access',
        permissions: [
          'coa:read', 'coa:write', 'ledger:read', 'ledger:write', 'documents:read',
          'purchase:read', 'purchase:write', 'sales:read', 'sales:write',
          'pf:read', 'pf:write', 'sf:read', 'sf:write',
          'customer:read', 'vendor:read', 'product:read',
          'inventory:read', 'inventory:write', 'reports:read',
          'pos:read', 'pos:write', 'crm:read', 'crm:write',
          'assets:read', 'budget:read', 'payroll:read', 'support:read', 'support:write',
        ],
      },
      {
        name: 'Branch Accountant',
        description: 'Ledger posting and COA read',
        permissions: [
          'coa:read', 'ledger:read', 'ledger:write', 'documents:read',
          'purchase:read', 'sales:read', 'pf:read', 'pf:write', 'sf:read', 'sf:write',
          'customer:read', 'vendor:read', 'product:read', 'inventory:read',
          'reports:read', 'pos:read', 'pos:write', 'assets:read', 'budget:read',
          'support:read', 'support:write',
        ],
      },
      {
        name: 'Auditor',
        description: 'Read-only across COA and ledgers',
        permissions: [
          'coa:read', 'ledger:read', 'documents:read',
          'purchase:read', 'sales:read', 'pf:read', 'sf:read',
          'customer:read', 'vendor:read', 'product:read', 'inventory:read',
          'reports:read', 'pos:read', 'assets:read', 'budget:read',
          'payroll:read', 'support:read',
        ],
      },
    ]
    for (const role of DEFAULT_ROLES) {
      await client.query(
        `INSERT INTO roles (tenant_id, name, description, permissions, is_custom)
         VALUES ($1, $2, $3, $4, FALSE)
         ON CONFLICT (tenant_id, name) DO NOTHING`,
        [tenantId, role.name, role.description, role.permissions]
      )
    }

    // Standard chart of accounts so sales / purchase postings land on real accounts
    await installDefaultCoa(client, tenantId)

    await client.query('COMMIT')
    await pool.query('UPDATE user_directory SET user_id = $1 WHERE email = $2', [user.id, loginEmail])

    // Send welcome email with the generated password (non-blocking)
    sendWelcomeEmail({
      to: adminEmail.toLowerCase(),
      orgName: orgName.trim(),
      adminName: adminName.trim(),
      password: adminPassword,
    }).catch((err: unknown) => console.error('Welcome email failed:', err))

    // Restricted session: the signup screen shows the temporary password, then the user must set their own
    const sessionUser = { id: user.id, tenantId, name: user.name, email: user.email, role: user.role, mustChangePassword: true }
    // The organisation's own sign-in address, when a base domain is configured
    const workspaceUrl = BASE_DOMAIN ? `https://${subdomain}.${BASE_DOMAIN}` : null
    res.status(201).json({ token: signToken(sessionUser), user: sessionUser, tempPassword: adminPassword, subdomain, workspaceUrl })
  } catch (err) {
    console.error('[ONBOARD] Tenant provisioning failed, rolling back:', (err as Error).message)
    if (client) await client.query('ROLLBACK').catch(() => {})
    client?.release()
    client = null
    // Undo step 1 (and the new database) so the org code and email can be retried
    if (dbCreated) await dropTenantDatabase(tenantId).catch(e => console.error('[ONBOARD] drop DB failed:', e))
    await pool.query('DELETE FROM user_directory WHERE tenant_id = $1', [tenantId]).catch(() => {})
    await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]).catch(() => {})
    if (!res.headersSent) res.status(500).json({ error: 'Could not create your organisation. Please try again.' })
  } finally {
    client?.release()
  }
})

export default router
