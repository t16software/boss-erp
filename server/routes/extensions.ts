import { Router } from 'express'
import pool from '../db.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'

const router = Router()
router.use(authenticate)

// ─── Extension Installs ──────────────────────────────────────────────────────

/** GET /api/extensions/installs — returns list of installed extension keys */
router.get('/installs', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query(
    'SELECT * FROM extension_installs WHERE tenant_id = $1 ORDER BY key',
    [tenantId]
  )
  res.json(rows.map(toCamel))
})

/** POST /api/extensions/installs — install an extension */
router.post('/installs', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const { key } = req.body as { key: string }
  if (!key?.trim()) { res.status(400).json({ error: 'Extension key is required' }); return }
  const { rows } = await pool.query(
    `INSERT INTO extension_installs (tenant_id, key)
     VALUES ($1, $2)
     ON CONFLICT (tenant_id, key) DO UPDATE SET installed_at = NOW()
     RETURNING *`,
    [tenantId, key.trim()]
  )
  res.status(201).json(toCamel(rows[0]))
})

/** DELETE /api/extensions/installs/:key — uninstall an extension */
router.delete('/installs/:key', requireRole('Super Admin', 'Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  await pool.query(
    'DELETE FROM extension_installs WHERE tenant_id = $1 AND key = $2',
    [tenantId, req.params.key]
  )
  res.status(204).send()
})

// ─── Extension Configs (Super Admin overrides) ───────────────────────────────

/** GET /api/extensions/configs */
router.get('/configs', async (req, res) => {
  const tenantId = req.user!.tenantId
  const { rows } = await pool.query(
    'SELECT * FROM extension_configs WHERE tenant_id = $1 ORDER BY key',
    [tenantId]
  )
  res.json(rows.map(toCamel))
})

/** PUT /api/extensions/configs/:key — upsert config for one extension */
router.put('/configs/:key', requireRole('Super Admin'), async (req, res) => {
  const tenantId = req.user!.tenantId
  const { key } = req.params
  const b = req.body as {
    visible?: boolean; statusOverride?: string; priceOverride?: string
    billingCycle?: string; trialDays?: number; notes?: string
  }
  const { rows } = await pool.query(
    `INSERT INTO extension_configs
       (tenant_id, key, visible, status_override, price_override, billing_cycle, trial_days, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (tenant_id, key) DO UPDATE SET
       visible         = EXCLUDED.visible,
       status_override = EXCLUDED.status_override,
       price_override  = EXCLUDED.price_override,
       billing_cycle   = EXCLUDED.billing_cycle,
       trial_days      = EXCLUDED.trial_days,
       notes           = EXCLUDED.notes
     RETURNING *`,
    [
      tenantId, key,
      b.visible ?? true, b.statusOverride ?? 'default',
      b.priceOverride ?? '', b.billingCycle ?? '',
      b.trialDays ?? 0, b.notes ?? ''
    ]
  )
  res.json(toCamel(rows[0]))
})

export default router
