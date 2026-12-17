/**
 * GET /api/branding?host=<window.location.host>  — public, no sign-in
 *
 * Which organisation an address belongs to, and how its sign-in page should look:
 *   { baseDomain, tenant: null }                      platform address (main domain)
 *   { baseDomain, tenant: { name, logoUrl, … } }      acme.<base> — that organisation
 *   { baseDomain, tenant: null, unknown: true }       a subdomain nobody owns
 * Only what a sign-in page shows is returned.
 *
 * GET /api/branding/icon/:size.png?host=<host>  (size 192 | 512) — the organisation's home-screen icon
 */
import { Router } from 'express'
import { BASE_DOMAIN, tenantForHost } from '../lib/subdomain.js'

const router = Router()

router.get('/', async (req, res) => {
  const t = await tenantForHost(req.query.host)
  res.set('Cache-Control', 'public, max-age=60')
  if (t === null) { res.json({ baseDomain: BASE_DOMAIN || null, tenant: null }); return }
  if (t === 'unknown') { res.json({ baseDomain: BASE_DOMAIN || null, tenant: null, unknown: true }); return }
  const theme = t.theme ?? {}
  const pick = (k: string) => (typeof theme[k] === 'string' && theme[k] ? theme[k] as string : undefined)
  res.json({
    baseDomain: BASE_DOMAIN || null,
    tenant: {
      name:         pick('brandName') ?? t.name,
      suspended:    t.status !== 'Active',
      logoUrl:      pick('logoUrl'),
      logoText:     pick('logoText'),
      primaryColor: pick('primaryColor'),
      accentColor:  pick('accentColor'),
      // The organisation has a home-screen icon (its version, so a new logo is picked up)
      appIcon:      typeof theme.appIcon512 === 'string' ? (pick('appIconKey') ?? '1') : undefined,
    },
  })
})

/** The organisation's square home-screen icon ("Add to Home Screen" / installed app) */
router.get('/icon/:size.png', async (req, res) => {
  const size = req.params.size
  if (size !== '192' && size !== '512') { res.status(404).end(); return }
  const t = await tenantForHost(req.query.host)
  const data = t && t !== 'unknown' ? (t.theme ?? {})[`appIcon${size}`] : undefined
  const m = typeof data === 'string' ? /^data:image\/png;base64,(.+)$/.exec(data) : null
  if (!m) { res.status(404).end(); return }
  // Cross-origin: the app and the API live on different addresses
  res.set('Cross-Origin-Resource-Policy', 'cross-origin')
  res.set('Cache-Control', 'public, max-age=86400')
  res.type('png').send(Buffer.from(m[1], 'base64'))
})

export default router
