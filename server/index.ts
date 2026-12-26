/**
 * BOSS Cloud API Server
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
import lettersRouter      from './routes/letters.js'
import expensesRouter     from './routes/expenses.js'
import brandingRouter     from './routes/branding.js'
import vouchersRouter     from './routes/vouchers.js'
import fleetRouter        from './routes/fleet.js'
import fleetAdvRouter     from './routes/fleetAdvanced.js'
import trackRouter        from './routes/track.js'
import travelRouter       from './routes/travel.js'
import ecommerceRouter    from './routes/ecommerce.js'
import hrmRouter          from './routes/hrm.js'
import payrollRouter      from './routes/payroll.js'
import mfgRouter          from './routes/mfg.js'
import assetsRouter       from './routes/assets.js'
import ecomWebhookRouter  from './routes/ecomWebhook.js'
import aiRouter           from './routes/ai.js'
import aiPublicRouter     from './routes/aiPublic.js'
import whatsappRouter     from './routes/whatsapp.js'
import waWebhookRouter    from './routes/waWebhook.js'
import { startWhatsAppJobs } from './lib/whatsapp/jobs.js'
import { startEcomJobs }  from './lib/ecom/jobs.js'
import { startPosAutoClose } from './lib/posAutoClose.js'
import { startRecurringInvoices } from './lib/recurringInvoices.js'
import { roundMoneyInBody } from './lib/moneyRound.js'
import mailRouter         from './routes/mail.js'
import reportsRouter      from './routes/reports.js'
import gstRouter          from './routes/gst.js'
import { startBilling }   from './lib/billing.js'
import crmRouter          from './routes/crm.js'
import usersRouter        from './routes/users.js'
import branchesRouter     from './routes/branches.js'
import coaRouter          from './routes/coa.js'
import ledgerRouter       from './routes/ledger.js'
import customersRouter    from './routes/customers.js'
import booksRouter from './routes/books.js'
import { customerGstinRouter, platformGstLookupRouter } from './routes/gstinLookup.js'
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
import dataFileRouter     from './routes/dataFile.js'
import bankAccountsRouter from './routes/bankAccounts.js'
import rolesRouter        from './routes/roles.js'
import plansRouter        from './routes/plans.js'
import extensionsRouter   from './routes/extensions.js'
import onboardRouter      from './routes/onboard.js'
import activityLogsRouter from './routes/activity-logs.js'
import billingRouter      from './routes/billing.js'
import { publicLeadsRouter } from './routes/crmCapture.js'
import { docVerifyRouter } from './routes/docVerify.js'
import { recordNotesRouter } from './routes/recordNotes.js'
import { docBulkDeleteRouter } from './routes/docBulkDelete.js'
import errorsRouter from './routes/errors.js'
import { recordError, requestInfo, describe } from './lib/errorLog.js'
import { BASE_DOMAIN } from './lib/subdomain.js'

const app = express()
const PORT = Number(process.env.PORT ?? 5000)

// ── Middleware ─────────────────────────────────────────────────────────────────
app.use(helmet())
const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map(s => s.trim())
  : null
/** Organisation subdomains of an allowed origin: https://bosserp.com also allows https://acme.bosserp.com */
const isSubdomainOfAllowed = (origin: string) => {
  try {
    const o = new URL(origin)
    // Organisation addresses: <label>.<base domain> (https://www.bosserp.com allows https://acme.bosserp.com)
    if (BASE_DOMAIN && o.hostname.endsWith(`.${BASE_DOMAIN}`) && /^[a-z0-9-]+$/i.test(o.hostname.slice(0, -(BASE_DOMAIN.length + 1)))
        && (allowedOrigins ?? []).some(a => { try { return new URL(a).protocol === o.protocol } catch { return false } })) return true
    return (allowedOrigins ?? []).some(a => {
      try {
        const u = new URL(a)
        return o.protocol === u.protocol && o.port === u.port && /^[a-z0-9-]+$/i.test(o.hostname.slice(0, -(u.hostname.length + 1)))
          && o.hostname.endsWith(`.${u.hostname}`)
      } catch { return false }
    })
  } catch { return false }
}

// Public lead capture (website forms on the company's own domain) has its own open CORS policy
const PUBLIC_LEADS = '/api/public/leads/'
// Store webhooks (Shopify / WooCommerce) — server-to-server, signed over the raw body
const PUBLIC_ECOM = '/api/public/ecom/'
// AI chat widget (on customers' sites) and WhatsApp webhook — own CORS / signature checks
const PUBLIC_AI = '/api/public/ai/'
// WhatsApp Cloud API webhook (Meta) — signed over the raw body
const PUBLIC_WA = '/api/public/whatsapp/'
const appCors = cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (curl, mobile apps, same-origin)
    if (!origin) return callback(null, true)
    // In production use explicit allowlist; in dev allow any localhost port
    if (allowedOrigins) {
      if (allowedOrigins.includes(origin) || isSubdomainOfAllowed(origin)) return callback(null, true)
      return callback(new Error('Not allowed by CORS'))
    }
    if (/^http:\/\/([a-z0-9-]+\.)?localhost:\d+$/.test(origin)) return callback(null, true)
    return callback(new Error('Not allowed by CORS'))
  },
  credentials: true,
})
app.use((req, res, next) => (req.path.startsWith(PUBLIC_LEADS) || req.path.startsWith(PUBLIC_ECOM) || req.path.startsWith(PUBLIC_AI) || req.path.startsWith(PUBLIC_WA) ? next() : appCors(req, res, next)))
// Emailed documents carry the printed sheet (with logo / seal images) — allow more for that route only
const jsonSmall = express.json({ limit: '2mb' })
const jsonMail  = express.json({ limit: '8mb' })
// Lead webhooks: keep the raw body (Meta signs it) and accept plain HTML form posts too
const jsonLeads = express.json({ limit: '256kb', verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = buf } })
const formLeads = express.urlencoded({ extended: false, limit: '256kb' })
const jsonEcom  = express.json({ limit: '4mb', verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = buf } })
app.use((req, res, next) => {
  if (req.path.startsWith(PUBLIC_LEADS)) return jsonLeads(req, res, err => (err ? next(err) : formLeads(req, res, next)))
  if (req.path.startsWith(PUBLIC_ECOM) || req.path.startsWith(PUBLIC_AI) || req.path.startsWith(PUBLIC_WA)) return jsonEcom(req, res, err => (err ? next(err) : formLeads(req, res, next)))
  // Printed documents and files sent by email or WhatsApp are larger than ordinary requests
  return (req.path === '/api/mail/send' || req.path === '/api/whatsapp/send-document' || /^\/api\/whatsapp\/contacts\/\d+\/file$/.test(req.path) || /^\/api\/hrm\/employees\/\d+\/documents$/.test(req.path) || req.path === '/api/documents' || /^\/api\/tenants\/\d+\/config$/.test(req.path) || req.path === '/api/data-file' || req.path === '/api/gst/2b' ? jsonMail : jsonSmall)(req, res, next)
})
// API bodies are JSON objects; a bare list / value would break the handlers' field reads (500).
// Routes that take a list: the public lead webhook (several leads), a journal voucher (its lines) and the
// letter templates (the whole list).
const LIST_BODY = (req: express.Request) => req.path.startsWith(PUBLIC_LEADS)
  || (req.method === 'POST' && req.path === '/api/ledger')
  || (req.method === 'PUT' && req.path === '/api/config/letter-templates')
app.use((req, res, next) => {
  const b: unknown = req.body
  if (b !== undefined && (b === null || typeof b !== 'object' || (Array.isArray(b) && !LIST_BODY(req)))) {
    res.status(400).json({ error: 'The request body must be a JSON object.' }); return
  }
  next()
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
app.use('/api/public/ecom',   ecomWebhookRouter)  // store webhooks (token + signature)
app.use('/api/public/ai',     aiPublicRouter)     // AI chat widget
app.use('/api/public/whatsapp', waWebhookRouter)  // WhatsApp Cloud API webhook (token + signature)
app.use('/api/public/verify', docVerifyRouter)    // document verification page (/verify/<org code>)
app.use('/api/errors',        errorsRouter)
app.use(recordNotesRouter)                       // /api/<module>/:id/internal-notes — team-only notes on any record
app.use(docBulkDeleteRouter)                     // /api/sales-flow|purchase-flow/<kind>/bulk-delete — Delete all (Admins)
app.use('/api/onboard',       onboardRouter)
app.use('/api/auth',          authRouter)
app.use('/api/tenants',       tenantsRouter)
app.use('/api/support',       supportRouter)
app.use('/api/search',        searchRouter)
app.use('/api/departments',   departmentsRouter)
app.use('/api/letters',       lettersRouter)
app.use('/api/expenses',      expensesRouter)     // Quick Access → Record Expense (EXP- vouchers)
app.use('/api/branding',      brandingRouter)
app.use('/api/vouchers',      vouchersRouter)
app.use('/api/fleet',         fleetRouter)
app.use('/api/fleet',         fleetAdvRouter)     // maintenance, expenses, geofences, alerts, reports
app.use('/api/travel',        travelRouter)
app.use('/api/track',         trackRouter)        // public GPS feed (tracking keys)
app.use('/api/ecommerce',     ecommerceRouter)
app.use('/api/hrm',           hrmRouter)
app.use('/api/payroll',       payrollRouter)
app.use('/api/mfg',           mfgRouter)
app.use('/api/assets',        assetsRouter)
app.use('/api/ai',            aiRouter)
app.use('/api/whatsapp',      whatsappRouter)
app.use('/api/mail',          mailRouter)
app.use('/api/reports',       reportsRouter)
app.use('/api/gst',           gstRouter)
app.use('/api/crm',           crmRouter)
app.use('/api/users',         usersRouter)
app.use('/api/branches',      branchesRouter)
app.use('/api/coa',           coaRouter)
app.use('/api/ledger',        ledgerRouter)
app.use('/api/books', booksRouter)   // Trial Balance, Day Book, Cash Flow, Bank Reconciliation
app.use('/api/customers/gstin-lookup', customerGstinRouter)   // before /api/customers (its own routes)
app.use('/api/customers',     customersRouter)
app.use('/api/platform/gst-lookup', platformGstLookupRouter)
// Money in paise (2 decimals) on every sales / purchase document saved (lib/moneyRound.ts)
app.use(['/api/sales-flow', '/api/purchase-flow'], roundMoneyInBody)
app.use('/api/vendors/gstin-lookup', customerGstinRouter)     // before /api/vendors — the same lookup with vendor rights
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
app.use('/api/data-file',     dataFileRouter)
app.use('/api/bank-accounts', bankAccountsRouter)
app.use('/api/roles',         rolesRouter)
app.use('/api/plans',         plansRouter)
app.use('/api/extensions',    extensionsRouter)
// Served under a neutral path too: browser privacy / ad blockers drop requests to "…activity-logs"
// URLs, which showed up as "Failed to fetch" and silently lost history entries
app.use('/api/doc-history', activityLogsRouter)
app.use('/api/activity-logs', activityLogsRouter)
app.use('/api/billing',      billingRouter)

// ── 404 ────────────────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' })
})

// ── Global error handler ───────────────────────────────────────────────────────
app.use((err: Error & { status?: number; code?: string; detail?: string }, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // A browser on a site that isn't allowed (CORS) — the caller's problem, not a server fault
  if (err.message === 'Not allowed by CORS') { res.status(403).json({ error: 'This site is not allowed to call the API.' }); return }
  if ((err as { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: 'That is too large to save — use a smaller image (a logo under 500 KB) and try again.' }); return
  }
  console.error('[API ERROR]', err.message)
  // Deliberate client errors (business rules, validation) carry a 4xx status
  if (err.status && err.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: err.message }); return
  }
  // Postgres constraint errors — explain instead of a bare 500
  if (err.code === '23505') {
    // A branch user can't see other branches' records, so say where the duplicate may be
    const elsewhere = req.user?.branchScope ? ' (it may belong to another branch)' : ''
    res.status(409).json({ error: `Already exists${elsewhere}: ${err.detail ?? 'duplicate value'}` }); return
  }
  // Row-level security: the record belongs to a branch this user doesn't work in
  if (err.code === '42501' && /row-level security/i.test(err.message)) {
    res.status(403).json({ error: 'This record belongs to another branch.' }); return
  }
  if (err.code === '23514') { res.status(400).json({ error: 'Invalid value for this record (check constraint failed).' }); return }
  if (err.code === '23503') { res.status(400).json({ error: 'This record references something that no longer exists.' }); return }
  // ON DELETE RESTRICT, e.g. an account that has ledger postings
  if (err.code === '23001') { res.status(400).json({ error: 'This record is used by other records (e.g. ledger postings) and cannot be deleted.' }); return }
  // Text longer than its column, e.g. "value too long for type character varying(80)"
  if (err.code === '22001') {
    const max = /\((\d+)\)/.exec(err.message)?.[1]
    res.status(400).json({ error: `A value is too long${max ? ` — one of the fields allows at most ${max} characters` : ''}. Shorten it and try again.` }); return
  }
  if (err.code === '22003') { res.status(400).json({ error: 'A number is too large for this field.' }); return }
  // Malformed input that reached the database: text where a number / date / id belongs, bad JSON …
  if (err.code === '22P02') { res.status(400).json({ error: 'A value has the wrong format — check numbers and IDs and try again.' }); return }
  if (err.code === '22007' || err.code === '22008') { res.status(400).json({ error: 'A date is not valid — use the date picker and try again.' }); return }
  if (err.code === '22023' || err.code === '22004' || err.code === '2201X' || err.code === '2201W') { res.status(400).json({ error: 'A value is not valid for this field.' }); return }
  if (err.code === '22021' || err.code === '22P05') { res.status(400).json({ error: 'The text contains characters that can\'t be saved.' }); return }
  // The database is behind the code (a table / column the code expects is missing): say so, not "Internal server error"
  if (err.code === '42P01' || err.code === '42703') {
    void recordError({ source: 'server', ...describe(err), status: 503, ...requestInfo(req), context: { query: req.query, hint: 'database not migrated' } })
    res.status(503).json({ error: 'The server\'s database needs an update for this page. Please ask your administrator to restart the server (it updates the database as it starts) — then try again. What you typed is still on the screen.' }); return
  }
  // Anything else is a server fault — keep it in the platform error log
  void recordError({ source: 'server', ...describe(err), status: 500, ...requestInfo(req), context: { query: req.query, detail: err.detail } })
  res.status(500).json({ error: 'Internal server error' })
})

/**
 * Apply pending migrations before taking requests — new code never runs on a database that is behind (that gave
 * "relation … does not exist" errors). Production also runs migrate.js first (Dockerfile), so this finds nothing to
 * do there. AUTO_MIGRATE=false turns it off. A failure is logged loudly and the server still starts.
 */
async function migrateOnStart() {
  if (process.env.AUTO_MIGRATE === 'false') return
  try {
    const { migrateAll } = await import('./lib/migrateAll.js')
    await migrateAll(msg => console.log(`[migrate] ${msg.trim()}`))
  } catch (err) {
    console.error('\n[migrate] ✗ Database update failed — some pages may not work until it is fixed:', err instanceof Error ? err.message : err, '\n')
  }
}

void migrateOnStart().then(() => app.listen(PORT, () => {
  console.log(`✓ BOSS Cloud API running on http://localhost:${PORT}`)
  console.log(BASE_DOMAIN
    ? `✓ Organisation addresses: <subdomain>.${BASE_DOMAIN}${process.env.APP_BASE_DOMAIN ? '' : ' (from CORS_ORIGIN)'}`
    : '! APP_BASE_DOMAIN is not set — organisation addresses use <subdomain>.localhost (development only)')
  startEcomJobs()
  startWhatsAppJobs()
  startPosAutoClose()
  startRecurringInvoices()
  startBilling()
}))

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
