import { Router } from 'express'
import pool, { masterPool, PLATFORM_TENANT_ID } from '../db.js'
import type { RequestHandler } from 'express'
import { authenticate, requireRole } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'

const router = Router()
router.use(authenticate)

/** Installing is the platform's: the Super Admin, or the Super Admin signed in to an organisation (support session) */
const platformInstall: RequestHandler = (req, res, next) => {
  if (req.user!.role === 'Super Admin' || req.user!.support) { next(); return }
  res.status(403).json({ error: 'Extensions are installed by the platform administrator.' })
}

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

/** POST /api/extensions/installs — install an extension. The marketplace is hidden from tenants:
 *  only the Super Admin installs (a tenant's modules come from its plan / Organisations → Configure). */
router.post('/installs', platformInstall, async (req, res) => {
  const tenantId = req.user!.tenantId
  const { key } = req.body as { key: string }
  if (!key?.trim()) { res.status(400).json({ error: 'Extension key is required' }); return }
  // The platform marketplace decides what organisations may install (hidden / coming soon → no)
  if (req.user!.role !== 'Super Admin') {
    const cfg = await platformConfig(key.trim())
    if (cfg && (cfg.visible === false || cfg.status_override === 'coming-soon')) {
      res.status(400).json({ error: 'This extension is not available to install yet' }); return
    }
  }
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
router.delete('/installs/:key', platformInstall, async (req, res) => {
  const tenantId = req.user!.tenantId
  await pool.query(
    'DELETE FROM extension_installs WHERE tenant_id = $1 AND key = $2',
    [tenantId, req.params.key]
  )
  res.status(204).send()
})

// ─── Extension Configs (Super Admin overrides) ───────────────────────────────
// One marketplace for the whole platform: kept in the master DB under the platform organisation,
// so every organisation sees the visibility / status / price the Super Admin set.

async function platformConfig(key: string) {
  const { rows } = await masterPool.query(
    'SELECT visible, status_override FROM extension_configs WHERE tenant_id = $1 AND key = $2',
    [PLATFORM_TENANT_ID, key]
  )
  return rows[0] as { visible: boolean; status_override: string } | undefined
}

/** GET /api/extensions/configs */
router.get('/configs', async (req, res) => {
  const { rows } = await masterPool.query(
    'SELECT * FROM extension_configs WHERE tenant_id = $1 ORDER BY key',
    [PLATFORM_TENANT_ID]
  )
  // Pricing notes are for the Super Admin only
  res.json(rows.map(toCamel).map(r => req.user!.role === 'Super Admin' ? r : { ...r, notes: '' }))
})

/** PUT /api/extensions/configs/:key — upsert config for one extension */
router.put('/configs/:key', requireRole('Super Admin'), async (req, res) => {
  const tenantId = PLATFORM_TENANT_ID
  const { key } = req.params
  const b = req.body as {
    visible?: boolean; statusOverride?: string; priceOverride?: string
    billingCycle?: string; trialDays?: number; notes?: string
  }
  const { rows } = await masterPool.query(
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
