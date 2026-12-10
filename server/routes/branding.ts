/**
 * GET /api/branding?host=<window.location.host>  — public, no sign-in
 *
 * Which organisation an address belongs to, and how its sign-in page should look:
 *   { baseDomain, tenant: null }                      platform address (main domain)
 *   { baseDomain, tenant: { name, logoUrl, … } }      acme.<base> — that organisation
 *   { baseDomain, tenant: null, unknown: true }       a subdomain nobody owns
 * Only what a sign-in page shows is returned.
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
    },
  })
})

export default router
