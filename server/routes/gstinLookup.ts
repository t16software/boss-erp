/**
 * GSTIN lookup (lib/gstLookup.ts).
 *
 * Organisations — under Customers, so the Customers page permissions apply (a lookup is a paid call: it needs
 * "Create" on Customers):
 *   GET  /api/customers/gstin-lookup/status        { enabled } — show the "Fetch details" button?
 *   POST /api/customers/gstin-lookup  { gstin, refresh? }  → the taxpayer's name, address, status …
 *
 * Platform (its Super Admin only) — Finance & Tax → GST number lookup:
 *   GET  /api/platform/gst-lookup                  settings (never the secret) + this month's usage
 *   PUT  /api/platform/gst-lookup  { enabled, environment, apiKey?, apiSecret?, clearKeys? }
 *   POST /api/platform/gst-lookup/test  { gstin? }  a real lookup with the saved key
 */
import { Router, type Request, type Response, type NextFunction } from 'express'
import { authenticate } from '../middleware/auth.js'
import { PLATFORM_TENANT_ID } from '../db.js'
import { isEnabled, lookupGstin, loadSettings, publicSettings, saveSettings, usageThisMonth, LookupError } from '../lib/gstLookup.js'

const fail = (res: Response, err: unknown) => {
  if (err instanceof LookupError) { res.status(err.status).json({ error: err.message }); return }
  console.error('[gstin-lookup]', err)
  res.status(500).json({ error: 'The GST lookup failed — please try again.' })
}

// ── Organisations ──────────────────────────────────────────────────────────────
export const customerGstinRouter = Router()
customerGstinRouter.use(authenticate)

customerGstinRouter.get('/status', async (_req, res) => {
  res.json({ enabled: await isEnabled().catch(() => false) })
})

customerGstinRouter.post('/', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  try { res.json(await lookupGstin(req.user!.tenantId, b.gstin, { refresh: b.refresh === true })) }
  catch (err) { fail(res, err) }
})

// ── Platform ───────────────────────────────────────────────────────────────────
export const platformGstLookupRouter = Router()
platformGstLookupRouter.use(authenticate)
const platformAdmin = (req: Request, res: Response, next: NextFunction) => {
  const u = req.user
  if (u?.role === 'Super Admin' && u.tenantId === PLATFORM_TENANT_ID && !u.support) { next(); return }
  res.status(403).json({ error: 'Only the platform\'s Super Admin can change the GST lookup.' })
}
platformGstLookupRouter.use(platformAdmin)

platformGstLookupRouter.get('/', async (_req, res) => {
  try { res.json({ ...publicSettings(await loadSettings()), usage: await usageThisMonth() }) }
  catch (err) { fail(res, err) }
})

platformGstLookupRouter.put('/', async (req, res) => {
  try {
    const s = await saveSettings((req.body ?? {}) as Record<string, unknown>, req.user!.email ?? '')
    res.json({ ...publicSettings(s), usage: await usageThisMonth() })
  } catch (err) { fail(res, err) }
})

platformGstLookupRouter.post('/test', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  // The GST portal's own sample GSTIN unless one is given; refresh, so the key itself is tried
  try { res.json(await lookupGstin(req.user!.tenantId, b.gstin || '27AAPFU0939F1ZV', { refresh: true })) }
  catch (err) { fail(res, err) }
})
