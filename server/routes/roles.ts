import { Router } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'

// Static permissions per system role — used server-side for privilege-escalation checks
const SYSTEM_ROLE_PERMS: Record<string, string[]> = {
  'Super Admin': [], // empty = unrestricted (handled by isSuperAdmin check)
  'Admin': [
    'ext:install', 'branding:manage', 'branch:manage', 'settings:manage',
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

/** POST /api/roles */
router.post('/', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const { name, description = '', permissions = [], isCustom = true } = req.body as {
    name: string; description?: string; permissions?: string[]; isCustom?: boolean
  }
  if (!name?.trim()) { res.status(400).json({ error: 'Role name is required' }); return }

  // Privilege-escalation guard: strip any permissions the caller cannot grant
  const allowed = await grantablePerms(req.user!.role, tenantId)
  const safePerms = allowed === null ? permissions : permissions.filter(p => allowed.includes(p))

  const { rows } = await pool.query(
    `INSERT INTO roles (tenant_id, name, description, permissions, is_custom)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, name) DO UPDATE
       SET description = EXCLUDED.description,
           permissions = EXCLUDED.permissions,
           is_custom   = EXCLUDED.is_custom
     RETURNING *`,
    [tenantId, name.trim(), description, safePerms, isCustom]
  )
  res.status(201).json(toCamel(rows[0]))
})

/** PUT /api/roles/:id */
router.put('/:id', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId

  // Guard: Admin role is a fixed system role — not editable
  const { rows: existing } = await pool.query(
    'SELECT name FROM roles WHERE id = $1 AND tenant_id = $2',
    [req.params.id, tenantId]
  )
  if (existing[0]?.name === 'Admin') {
    res.status(403).json({ error: 'The Admin role cannot be modified' }); return
  }

  const { name, description, permissions, isCustom } = req.body as {
    name?: string; description?: string; permissions?: string[]; isCustom?: boolean
  }
  const updates: string[] = []
  const params: unknown[] = [req.params.id, tenantId]
  let idx = 3

  // Privilege-escalation guard on permission update
  let safePerms = permissions
  if (permissions !== undefined) {
    const allowed = await grantablePerms(req.user!.role, tenantId)
    safePerms = allowed === null ? permissions : permissions.filter(p => allowed.includes(p))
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
  res.json(toCamel(rows[0]))
})

/** DELETE /api/roles/:id */
router.delete('/:id', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  await pool.query('DELETE FROM roles WHERE id = $1 AND tenant_id = $2', [req.params.id, tenantId])
  res.status(204).send()
})

export default router
