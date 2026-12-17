import { Router } from 'express'
import { DEFAULT_OFF_MODULES } from '../lib/permissionCatalog.js'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { CATALOG, FIXED_ROLES, normalisePermissions, forgetRolePermissions, catalogFor } from '../lib/permissions.js'
import { forgetAccessCache } from '../middleware/auth.js'

/** Modules a role can be given here: role modules the organisation hasn't switched off */
async function roleModules(tenantId: number): Promise<Set<string>> {
  // A module's own switch if the organisation set one, else its default (some are off until turned on)
  const { rows } = await pool.query(`SELECT key, enabled FROM feature_flags WHERE tenant_id = $1`, [tenantId])
  const flag = new Map(rows.map((r: { key: string; enabled: boolean }) => [r.key, r.enabled]))
  return new Set(CATALOG.filter(m => flag.get(m.key) ?? !DEFAULT_OFF_MODULES.has(m.key)).map(m => m.key))
}

/** A role's permissions as saved: module × event grants (organisation's modules only) + other grantable ones */
async function cleanPermissions(role: string, tenantId: number, input: unknown): Promise<string[]> {
  const list = Array.isArray(input) ? input.filter((p): p is string => typeof p === 'string') : []
  const allowed = await grantablePerms(role, tenantId)
  const other = list.filter(p => !p.includes('.') && (allowed === null || allowed.includes(p)))
  return normalisePermissions([...list.filter(p => p.includes('.')), ...other], await roleModules(tenantId))
}

const ROLE_NAME_RE = /^[A-Za-z][A-Za-z0-9 &/().-]{1,39}$/

// Static permissions per system role — used server-side for privilege-escalation checks
const SYSTEM_ROLE_PERMS: Record<string, string[]> = {
  'Super Admin': [], // empty = unrestricted (handled by isSuperAdmin check)
  'Admin': [
    'branding:manage', 'branch:manage', 'settings:manage',
    'users:read', 'users:write', 'roles:manage',
    'documents:read', 'documents:write', 'notifications:read',
    'coa:read', 'coa:write', 'ledger:read', 'ledger:write',
    'purchase:read', 'purchase:write', 'sales:read', 'sales:write',
    'pf:read', 'pf:write', 'sf:read', 'sf:write',
    'customer:read', 'customer:write', 'vendor:read', 'vendor:write',
    'product:read', 'product:write', 'inventory:read', 'inventory:write',
    'reports:read', 'pos:read', 'pos:write', 'crm:read', 'crm:write',
    'hrm:read', 'hrm:write', 'vehicle:read', 'vehicle:write', 'travel:read', 'travel:write', 'ecommerce:read', 'ecommerce:write', 'chatbot:read', 'chatbot:write',
    'assets:read', 'assets:write', 'projects:read', 'projects:write',
    'payroll:read', 'payroll:write', 'mrp:read', 'mrp:write', 'helpdesk:read', 'helpdesk:write',
    'whatsapp:read', 'whatsapp:write', 'budget:read', 'budget:write',
    'recruitment:read', 'recruitment:write', 'maintenance:read', 'maintenance:write',
    'surveys:read', 'surveys:write', 'support:read', 'support:write',
    'departments:read', 'departments:write', 'localization:manage', 'email:manage',
  ],
}

/**
 * Returns the set of permissions the requesting user is allowed to grant.
 * Super Admin → unrestricted (returns null = skip filter).
 * Admin → intersect with their system role perms + plan feature_flags.
 */
async function grantablePerms(role: string, tenantId: number): Promise<string[] | null> {
  if (role === 'Super Admin') return null // no restriction
  const base = SYSTEM_ROLE_PERMS[role] ?? []
  // Further restrict to modules enabled by the tenant's plan
  const { rows } = await pool.query(
    `SELECT key FROM feature_flags WHERE tenant_id = $1 AND enabled = TRUE`,
    [tenantId]
  )
  const enabledModules = new Set(rows.map((r: { key: string }) => r.key))
  // Permission "namespace" → module key mapping (prefix before : maps to module)
  const MODULE_PERM_PREFIX: Record<string, string> = {
    coa: 'coa', ledger: 'ledgers', purchase: 'purchases', sales: 'sales',
    pf: 'purchase-flow', sf: 'sales-flow', customer: 'customers', vendor: 'vendors',
    product: 'products', inventory: 'inventory', pos: 'pos', crm: 'crm',
    hrm: 'hrm', vehicle: 'vehicle', travel: 'travel', ecommerce: 'ecommerce', chatbot: 'chatbot', assets: 'assets', projects: 'projects',
    payroll: 'payroll', mrp: 'mrp', helpdesk: 'helpdesk', whatsapp: 'whatsapp', budget: 'budget',
    recruitment: 'recruitment', maintenance: 'maintenance', surveys: 'surveys',
    support: 'support', departments: 'departments', localization: 'localization',
    email: 'email', reports: 'reports',
  }
  return base.filter(p => {
    const prefix = p.split(':')[0]
    const mod = MODULE_PERM_PREFIX[prefix]
    // Structural perms (users, roles, branch, etc.) are always allowed for Admin
    if (!mod) return true
    return enabledModules.has(mod)
  })
}

const router = Router()
router.use(authenticate)

/** GET /api/roles */
router.get('/', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query(
    'SELECT * FROM roles WHERE tenant_id = $1 ORDER BY is_custom, name',
    [tenantId]
  )
  res.json(rows.map(toCamel))
})

/** GET /api/roles/catalog — the modules a role can be given here, with their pages and each page's events */
router.get('/catalog', requireRole('Super Admin', 'Admin'), async (req, res) => {
  res.json(catalogFor(await roleModules(req.user!.tenantId)))
})

/** POST /api/roles */
router.post('/', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const { name: rawName, description = '', permissions = [] } = req.body as {
    name: string; description?: string; permissions?: string[]; isCustom?: boolean
  }
  const name = String(rawName ?? '').trim().replace(/\s+/g, ' ')
  if (!name) { res.status(400).json({ error: 'Role name is required' }); return }
  // Built-in staff roles keep their name (their permissions are saved here too); Admin / Super Admin are fixed
  const isCustom = !FIXED_ROLES.includes(name)
  if (name === 'Admin' || name === 'Super Admin') { res.status(403).json({ error: `The ${name} role always has full access and can't be changed.` }); return }
  if (isCustom && !ROLE_NAME_RE.test(name)) { res.status(400).json({ error: 'Role name: 2–40 characters — letters, numbers, spaces and & / ( ) . -' }); return }
  if (isCustom && FIXED_ROLES.some(f => f.toLowerCase() === name.toLowerCase())) { res.status(400).json({ error: `"${name}" is a built-in role — choose another name.` }); return }
  if (isCustom) {
    const { rows: [dup] } = await pool.query('SELECT 1 FROM roles WHERE tenant_id = $1 AND lower(name) = lower($2) AND name <> $2', [tenantId, name])
    if (dup) { res.status(409).json({ error: `A role named "${name}" already exists.` }); return }
  }
  // Privilege-escalation guard + only the organisation's modules
  const safePerms = await cleanPermissions(req.user!.role, tenantId, permissions)
  if (!safePerms.some(p => p.endsWith('.view'))) { res.status(400).json({ error: 'Give the role access to at least one module.' }); return }

  const { rows } = await pool.query(
    `INSERT INTO roles (tenant_id, name, description, permissions, is_custom)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, name) DO UPDATE
       SET description = EXCLUDED.description,
           permissions = EXCLUDED.permissions,
           is_custom   = EXCLUDED.is_custom
     RETURNING *`,
    [tenantId, name, String(description).slice(0, 300), safePerms, isCustom]
  )
  forgetRolePermissions(tenantId)
  res.status(201).json(toCamel(rows[0]))
})

/** PUT /api/roles/:id */
router.put('/:id', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId

  // Guard: Admin role is a fixed system role — not editable
  const { rows: existing } = await pool.query(
    'SELECT name, is_custom FROM roles WHERE id = $1 AND tenant_id = $2',
    [req.params.id, tenantId]
  )
  if (!existing[0]) { res.status(404).json({ error: 'Not found' }); return }
  if (existing[0].name === 'Admin' || existing[0].name === 'Super Admin') {
    res.status(403).json({ error: 'The Admin role cannot be modified' }); return
  }
  const before = existing[0].name as string

  const { description, permissions } = req.body as { name?: string; description?: string; permissions?: string[] }
  let name = (req.body as { name?: unknown }).name === undefined ? undefined : String((req.body as { name?: unknown }).name).trim().replace(/\s+/g, ' ')
  const isCustom: boolean | undefined = undefined
  // Built-in roles keep their names; a custom role may be renamed (its users move with it)
  if (name !== undefined && name !== before) {
    if (FIXED_ROLES.includes(before)) { res.status(400).json({ error: 'Built-in roles can\'t be renamed.' }); return }
    if (!ROLE_NAME_RE.test(name)) { res.status(400).json({ error: 'Role name: 2–40 characters — letters, numbers, spaces and & / ( ) . -' }); return }
    if (FIXED_ROLES.some(f => f.toLowerCase() === name!.toLowerCase())) { res.status(400).json({ error: `"${name}" is a built-in role — choose another name.` }); return }
    const { rows: [dup] } = await pool.query('SELECT 1 FROM roles WHERE tenant_id = $1 AND lower(name) = lower($2) AND id <> $3', [tenantId, name, req.params.id])
    if (dup) { res.status(409).json({ error: `A role named "${name}" already exists.` }); return }
  } else name = undefined
  const updates: string[] = []
  const params: unknown[] = [req.params.id, tenantId]
  let idx = 3

  // Privilege-escalation guard on permission update
  let safePerms = permissions
  if (permissions !== undefined) {
    safePerms = await cleanPermissions(req.user!.role, tenantId, permissions)
    if (!safePerms.some(p => p.endsWith('.view'))) { res.status(400).json({ error: 'Give the role access to at least one module.' }); return }
  }

  if (name !== undefined)        { updates.push(`name = $${idx++}`);        params.push(name) }
  if (description !== undefined) { updates.push(`description = $${idx++}`); params.push(description) }
  if (safePerms !== undefined)   { updates.push(`permissions = $${idx++}`); params.push(safePerms) }
  if (isCustom !== undefined)    { updates.push(`is_custom = $${idx++}`);   params.push(isCustom) }
  if (updates.length === 0) { res.status(400).json({ error: 'Nothing to update' }); return }
  const { rows } = await pool.query(
    `UPDATE roles SET ${updates.join(', ')} WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    params
  )
  if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return }
  // A renamed role takes its users with it
  if (name && name !== before) {
    await pool.query('UPDATE app_users SET role = $1 WHERE tenant_id = $2 AND role = $3', [name, tenantId, before])
    forgetAccessCache()
  }
  forgetRolePermissions(tenantId)
  res.json(toCamel(rows[0]))
})

/** DELETE /api/roles/:id — custom roles only, and only when no user has it */
router.delete('/:id', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows: [r] } = await pool.query('SELECT name FROM roles WHERE id = $1 AND tenant_id = $2', [req.params.id, tenantId])
  if (!r) { res.status(204).send(); return }
  if (FIXED_ROLES.includes(r.name)) { res.status(400).json({ error: 'Built-in roles can\'t be deleted.' }); return }
  const { rows: [u] } = await pool.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM app_users WHERE tenant_id = $1 AND role = $2', [tenantId, r.name])
  if (u.n > 0) { res.status(400).json({ error: `${u.n} user${u.n === 1 ? ' has' : 's have'} the "${r.name}" role — give them another role first.` }); return }
  await pool.query('DELETE FROM roles WHERE id = $1 AND tenant_id = $2', [req.params.id, tenantId])
  forgetRolePermissions(tenantId)
  res.status(204).send()
})

export default router
