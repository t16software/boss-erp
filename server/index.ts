/**
 * BOSS ERP API Server
 * Entry point: server/index.ts
 *
 * Start:  npx tsx server/index.ts
 * Prod:   node dist-server/index.js
 */
import 'dotenv/config'
import express from 'express'
import './lib/async-errors.js'   // must come before the routers are created
import cors from 'cors'
import helmet from 'helmet'
import { pool } from './db.js'

// ── Route modules ─────────────────────────────────────────────────────────────
import authRouter         from './routes/auth.js'
import tenantsRouter      from './routes/tenants.js'
import supportRouter      from './routes/support.js'
import searchRouter       from './routes/search.js'
import departmentsRouter  from './routes/departments.js'
import mailRouter         from './routes/mail.js'
import reportsRouter      from './routes/reports.js'
import crmRouter          from './routes/crm.js'
import usersRouter        from './routes/users.js'
import branchesRouter     from './routes/branches.js'
import coaRouter          from './routes/coa.js'
import ledgerRouter       from './routes/ledger.js'
import customersRouter    from './routes/customers.js'
import vendorsRouter      from './routes/vendors.js'
import productsRouter     from './routes/products.js'
import purchasesRouter    from './routes/purchases.js'
import salesRouter        from './routes/sales.js'
import purchaseFlowRouter from './routes/purchase-flow.js'
import salesFlowRouter    from './routes/sales-flow.js'
import inventoryRouter    from './routes/inventory.js'
import posRouter          from './routes/pos.js'
import documentsRouter    from './routes/documents.js'
import notificationsRouter from './routes/notifications.js'
import configRouter       from './routes/config.js'
import rolesRouter        from './routes/roles.js'
import plansRouter        from './routes/plans.js'
import extensionsRouter   from './routes/extensions.js'
import onboardRouter      from './routes/onboard.js'
import activityLogsRouter from './routes/activity-logs.js'
import billingRouter      from './routes/billing.js'
import { publicLeadsRouter } from './routes/crmCapture.js'
import errorsRouter from './routes/errors.js'
import { recordError, requestInfo, describe } from './lib/errorLog.js'

const app = express()
const PORT = Number(process.env.PORT ?? 5000)

// ── Middleware ─────────────────────────────────────────────────────────────────
app.use(helmet())
const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map(s => s.trim())
  : null

// Public lead capture (website forms on the company's own domain) has its own open CORS policy
const PUBLIC_LEADS = '/api/public/leads/'
const appCors = cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (curl, mobile apps, same-origin)
    if (!origin) return callback(null, true)
    // In production use explicit allowlist; in dev allow any localhost port
    if (allowedOrigins) {
      if (allowedOrigins.includes(origin)) return callback(null, true)
      return callback(new Error('Not allowed by CORS'))
    }
    if (/^http:\/\/localhost:\d+$/.test(origin)) return callback(null, true)
    return callback(new Error('Not allowed by CORS'))
  },
  credentials: true,
})
app.use((req, res, next) => (req.path.startsWith(PUBLIC_LEADS) ? next() : appCors(req, res, next)))
// Emailed documents carry the printed sheet (with logo / seal images) — allow more for that route only
const jsonSmall = express.json({ limit: '2mb' })
const jsonMail  = express.json({ limit: '8mb' })
// Lead webhooks: keep the raw body (Meta signs it) and accept plain HTML form posts too
const jsonLeads = express.json({ limit: '256kb', verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = buf } })
const formLeads = express.urlencoded({ extended: false, limit: '256kb' })
app.use((req, res, next) => {
  if (req.path.startsWith(PUBLIC_LEADS)) return jsonLeads(req, res, err => (err ? next(err) : formLeads(req, res, next)))
  return (req.path === '/api/mail/send' ? jsonMail : jsonSmall)(req, res, next)
})

// ── Health check ───────────────────────────────────────────────────────────────
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1')
    res.json({ status: 'ok', db: 'connected', ts: new Date().toISOString() })
  } catch {
    res.status(503).json({ status: 'error', db: 'disconnected' })
  }
})

// ── API Routes ─────────────────────────────────────────────────────────────────
// Public routes first (no auth middleware)
app.use('/api/public/leads',  publicLeadsRouter)
app.use('/api/errors',        errorsRouter)
app.use('/api/onboard',       onboardRouter)
app.use('/api/auth',          authRouter)
app.use('/api/tenants',       tenantsRouter)
app.use('/api/support',       supportRouter)
app.use('/api/search',        searchRouter)
app.use('/api/departments',   departmentsRouter)
app.use('/api/mail',          mailRouter)
app.use('/api/reports',       reportsRouter)
app.use('/api/crm',           crmRouter)
app.use('/api/users',         usersRouter)
app.use('/api/branches',      branchesRouter)
app.use('/api/coa',           coaRouter)
app.use('/api/ledger',        ledgerRouter)
app.use('/api/customers',     customersRouter)
app.use('/api/vendors',       vendorsRouter)
app.use('/api/products',      productsRouter)
app.use('/api/purchases',     purchasesRouter)
app.use('/api/sales',         salesRouter)
app.use('/api/purchase-flow', purchaseFlowRouter)
app.use('/api/sales-flow',    salesFlowRouter)
app.use('/api/inventory',     inventoryRouter)
app.use('/api/pos',           posRouter)
app.use('/api/documents',     documentsRouter)
app.use('/api/notifications', notificationsRouter)
app.use('/api/config',        configRouter)
app.use('/api/roles',         rolesRouter)
app.use('/api/plans',         plansRouter)
app.use('/api/extensions',    extensionsRouter)
app.use('/api/activity-logs', activityLogsRouter)
app.use('/api/billing',      billingRouter)

// ── 404 ────────────────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' })
})

// ── Global error handler ───────────────────────────────────────────────────────
app.use((err: Error & { status?: number; code?: string; detail?: string }, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[API ERROR]', err.message)
  // Deliberate client errors (business rules, validation) carry a 4xx status
  if (err.status && err.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: err.message }); return
  }
  // Postgres constraint errors — explain instead of a bare 500
  if (err.code === '23505') { res.status(409).json({ error: `Already exists: ${err.detail ?? 'duplicate value'}` }); return }
  if (err.code === '23514') { res.status(400).json({ error: 'Invalid value for this record (check constraint failed).' }); return }
  if (err.code === '23503') { res.status(400).json({ error: 'This record references something that no longer exists.' }); return }
  // Anything else is a server fault — keep it in the platform error log
  void recordError({ source: 'server', ...describe(err), status: 500, ...requestInfo(req), context: { query: req.query, detail: err.detail } })
  res.status(500).json({ error: 'Internal server error' })
})

app.listen(PORT, () => {
  console.log(`✓ BOSS ERP API running on http://localhost:${PORT}`)
})

// ── Prevent unhandled errors from crashing the process ─────────────────────────
process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason)
  void recordError({ source: 'server', level: 'fatal', ...describe(reason), context: { kind: 'unhandledRejection' } })
})
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err.message)
  void recordError({ source: 'server', level: 'fatal', ...describe(err), context: { kind: 'uncaughtException' } })
})

export default app
