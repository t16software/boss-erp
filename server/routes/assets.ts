/**
 * Asset Management extension  (/api/assets)  — module key "assets"
 *
 *   /summary                       register totals, depreciation this year, alerts (warranty / AMC / insurance / service due)
 *   /lookups                       branches, employees, asset and money accounts for the forms
 *   /categories                    default method / life / rate / COA account per category
 *   /                              asset register (+ /:id detail with schedule, transfers, maintenance)
 *   /:id/transfer                  move to another branch / location / custodian
 *   /:id/dispose                   sale or write-off (catch-up depreciation + gain / loss voucher)
 *   /:id/maintenance               service log
 *   /depreciation/preview|runs     run depreciation for a period, undo the latest run
 *
 * Ledger effects: lib/assets.ts. Access: assets:read / assets:write.
 */
import { Router, type RequestHandler } from 'express'
import type { PoolClient } from 'pg'
import pool from '../db.js'
import { authenticate } from '../middleware/auth.js'
import { toCamel } from '../lib/transform.js'
import { RuleError, nextDocNo, sqlDate } from '../lib/sales-rules.js'
import { round2 as r2 } from '../lib/sales-effects.js'
import { tenantToday } from '../lib/tenantTime.js'
import { nextSeriesNo, seriesByKey } from '../lib/numberSeries.js'
import { can } from './hrm.js'
import {
  ensureCategories, previewRun, postRun, undoRun, assetAccount, capitalise, dispose, projectSchedule, calcDepreciation, fyStart, addDays,
  isLive, isRealDate, LIVE_SQL, reverseKeepingBranch, postBranchTransfer,
} from '../lib/assets.js'

const router = Router()
router.use(authenticate)
const installed: RequestHandler = async (req, res, next) => {
  const { rows } = await pool.query(`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND key = 'assets'`, [req.user!.tenantId])
  if (!rows[0]?.enabled) { res.status(403).json({ error: 'Asset Management is not installed — install it from the Extensions marketplace.' }); return }
  next()
}
router.use(installed)
const READ = can('assets:read'), WRITE = can('assets:write')

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const num = (v: unknown) => Number(v) || 0
const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new RuleError('Not found.'); return n }
const who = (req: { user?: { name?: string; email: string } }) => req.user!.name ?? req.user!.email
const isDay = isRealDate
const day = (v: unknown, label: string) => { if (!isDay(v)) throw new RuleError(`${label} is missing or not a valid date.`); return String(v).trim() }
const optDay = (v: unknown) => (isDay(v) ? String(v).trim() : null)
const withTx = async <T>(fn: (c: PoolClient) => Promise<T>) => {
  const c = await pool.connect()
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
}
const DATE_COLS = ['purchase_date', 'in_use_date', 'depreciated_upto', 'warranty_until', 'amc_until', 'insurance_until', 'disposal_date', 'date', 'next_due', 'period_from', 'period_to', 'prev_upto']
const out = (r: Record<string, unknown>) => {
  const o = toCamel(r) as Record<string, unknown>
  for (const k of DATE_COLS) if (k in r) o[k.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase())] = r[k] ? sqlDate(r[k]) : null
  return o
}
const withBook = (r: Record<string, unknown>) => ({ ...out(r), bookValue: r2(num(r.cost) - num(r.accum_dep)) })

const ASSET_SELECT = `
  SELECT a.*, c.name AS category_name, e.name AS custodian_name, e.emp_code AS custodian_code, b.name AS branch_name
    FROM assets a JOIN asset_categories c ON c.id = a.category_id
    LEFT JOIN employees e ON e.id = a.custodian_id
    LEFT JOIN branches b ON b.tenant_id = a.tenant_id AND b.code = a.branch_code`

// ── Overview ────────────────────────────────────────────────────────────────────
router.get('/summary', READ, async (req, res) => {
  const t = req.user!.tenantId
  const today = await tenantToday(pool, t)
  const soon = addDays(today, 30)
  const lastMonthEnd = addDays(`${today.slice(0, 7)}-01`, -1)
  const { rows: [s] } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE ${LIVE_SQL}) AS in_use,
            COUNT(*) FILTER (WHERE status = 'In Maintenance') AS in_maintenance,
            COUNT(*) FILTER (WHERE status IN ('Disposed','Written Off')) AS disposed,
            COALESCE(SUM(cost) FILTER (WHERE ${LIVE_SQL}), 0) AS cost,
            COALESCE(SUM(accum_dep) FILTER (WHERE ${LIVE_SQL}), 0) AS accum,
            COUNT(*) FILTER (WHERE ${LIVE_SQL} AND method <> 'NONE' AND cost - accum_dep > salvage_value
                             AND COALESCE(depreciated_upto, in_use_date - 1) < $2::date AND in_use_date <= $2::date) AS dep_pending
       FROM assets WHERE tenant_id = $1`, [t, lastMonthEnd])
  const { rows: [fy] } = await pool.query('SELECT COALESCE(SUM(amount), 0) AS dep FROM asset_depreciation WHERE tenant_id = $1 AND period_to >= $2', [t, fyStart(today)])
  const { rows: byCat } = await pool.query(
    `SELECT c.name, COUNT(a.id)::int AS count, COALESCE(SUM(a.cost), 0) AS cost, COALESCE(SUM(a.cost - a.accum_dep), 0) AS book
       FROM asset_categories c JOIN assets a ON a.category_id = c.id AND a.${LIVE_SQL}
      WHERE c.tenant_id = $1 GROUP BY c.id ORDER BY 3 DESC`, [t])
  const { rows: expiring } = await pool.query(
    `SELECT id, asset_code, name, kind, until FROM (
       SELECT id, asset_code, name, 'Warranty' AS kind, warranty_until AS until FROM assets WHERE tenant_id = $1 AND ${LIVE_SQL} AND warranty_until BETWEEN $2::date - 7 AND $3
       UNION ALL SELECT id, asset_code, name, 'AMC', amc_until FROM assets WHERE tenant_id = $1 AND ${LIVE_SQL} AND amc_until BETWEEN $2::date - 7 AND $3
       UNION ALL SELECT id, asset_code, name, 'Insurance', insurance_until FROM assets WHERE tenant_id = $1 AND ${LIVE_SQL} AND insurance_until BETWEEN $2::date - 7 AND $3
     ) x ORDER BY until`, [t, today, soon])
  const { rows: service } = await pool.query(
    `SELECT DISTINCT ON (a.id) a.id, a.asset_code, a.name, m.next_due AS until, 'Service due' AS kind
       FROM asset_maintenance m JOIN assets a ON a.id = m.asset_id
      WHERE m.tenant_id = $1 AND a.${LIVE_SQL} AND m.next_due IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM asset_maintenance m2 WHERE m2.asset_id = m.asset_id AND m2.date > m.date)
        AND m.next_due <= $2::date + 7
      ORDER BY a.id, m.next_due`, [t, today])
  res.json({
    inUse: num(s.in_use), inMaintenance: num(s.in_maintenance), disposed: num(s.disposed),
    cost: num(s.cost), accumDep: num(s.accum), bookValue: r2(num(s.cost) - num(s.accum)), depThisYear: num(fy.dep),
    depPending: num(s.dep_pending), lastMonthEnd, today,
    byCategory: byCat.map(r => ({ name: r.name, count: r.count, cost: num(r.cost), book: num(r.book) })),
    alerts: [...expiring, ...service].map(r => ({ id: r.id, assetCode: r.asset_code, name: r.name, kind: r.kind, until: sqlDate(r.until), overdue: sqlDate(r.until) < today }))
      .sort((a, b) => a.until.localeCompare(b.until)),
  })
})

router.get('/lookups', READ, async (req, res) => {
  const t = req.user!.tenantId
  const [branches, employees, accounts] = await Promise.all([
    pool.query(`SELECT code, name FROM branches WHERE tenant_id = $1 AND status = 'Active' ORDER BY code`, [t]),
    pool.query(`SELECT id, emp_code, name, branch_code FROM employees WHERE tenant_id = $1 AND status <> 'Exited' ORDER BY name`, [t]),
    pool.query(
      `SELECT a.code, a.name, a.type, a.account_group FROM coa_accounts a
        WHERE a.tenant_id = $1 AND a.active AND a.type IN ('Asset','Liability')
          AND NOT EXISTS (SELECT 1 FROM coa_accounts ch WHERE ch.tenant_id = a.tenant_id AND ch.parent_code = a.code)
        ORDER BY a.code`, [t]),
  ])
  const isFixed = (a: { account_group: string; name: string }) => /fixed asset/i.test(a.account_group) && !/depreciation/i.test(a.name)
  res.json({
    branches: branches.rows,
    employees: employees.rows.map(toCamel),
    assetAccounts: accounts.rows.filter(a => a.type === 'Asset' && isFixed(a)).map(a => ({ code: a.code, name: a.name })),
    // Where purchase money comes from / sale money goes: cash, bank, payables and other current balances
    moneyAccounts: accounts.rows.filter(a => !isFixed(a) && !/depreciation|inventory|stock|work in progress/i.test(a.name)).map(a => ({ code: a.code, name: a.name, type: a.type })),
  })
})

// ── Categories ──────────────────────────────────────────────────────────────────
/** GET /api/assets/next-code — the code a new asset will get (Number Series), shown on the form first */
router.get('/next-code', READ, async (req, res, next) => {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const code = await nextSeriesNo(c, seriesByKey('asset')!, req.user!.tenantId)
    await c.query('COMMIT')
    res.json({ code })
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); next(err) } finally { c.release() }
})
router.get('/categories', READ, async (req, res) => {
  const t = req.user!.tenantId
  const c = await pool.connect()
  try { await ensureCategories(c, t) } finally { c.release() }
  const { rows } = await pool.query(
    `SELECT c.*, (SELECT COUNT(*) FROM assets a WHERE a.category_id = c.id)::int AS asset_count, coa.name AS coa_name
       FROM asset_categories c LEFT JOIN coa_accounts coa ON coa.tenant_id = c.tenant_id AND coa.code = c.asset_coa_code
      WHERE c.tenant_id = $1 ORDER BY c.active DESC, c.name`, [t])
  res.json(rows.map(toCamel))
})
const catVals = (b: Record<string, unknown>) => {
  const name = str(b.name, 80)
  if (!name) throw new RuleError('Category name is required.')
  const method = ['SLM', 'WDV', 'NONE'].includes(String(b.method)) ? String(b.method) : 'SLM'
  const life = Math.round(num(b.usefulLifeMonths)), rate = num(b.wdvRatePct), salvage = num(b.salvagePct)
  if (method === 'SLM' && (life <= 0 || life > 1200)) throw new RuleError('Useful life must be between 1 and 1200 months.')
  if (method === 'WDV' && (rate <= 0 || rate > 100)) throw new RuleError('WDV rate must be between 0 and 100%.')
  if (salvage < 0 || salvage > 100) throw new RuleError('Salvage % must be between 0 and 100.')
  return [name, method, Math.max(0, life), rate, salvage, str(b.assetCoaCode, 20), b.active !== false]
}
router.post('/categories', WRITE, async (req, res) => {
  const { rows: [r] } = await pool.query(
    `INSERT INTO asset_categories (tenant_id, name, method, useful_life_months, wdv_rate_pct, salvage_pct, asset_coa_code, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user!.tenantId, ...catVals(req.body ?? {})])
    .catch(e => { if (e.code === '23505') throw new RuleError('That category already exists.'); throw e })
  res.status(201).json(toCamel(r))
})
router.put('/categories/:cid', WRITE, async (req, res) => {
  const { rows: [r] } = await pool.query(
    `UPDATE asset_categories SET name = $3, method = $4, useful_life_months = $5, wdv_rate_pct = $6, salvage_pct = $7, asset_coa_code = $8, active = $9
      WHERE tenant_id = $1 AND id = $2 RETURNING *`, [req.user!.tenantId, id(req.params.cid), ...catVals(req.body ?? {})])
    .catch(e => { if (e.code === '23505') throw new RuleError('That category already exists.'); throw e })
  if (!r) { res.status(404).json({ error: 'Not found' }); return }
  res.json(toCamel(r))
})
router.delete('/categories/:cid', WRITE, async (req, res) => {
  const t = req.user!.tenantId, cid = id(req.params.cid)
  const { rowCount } = await pool.query('SELECT 1 FROM assets WHERE tenant_id = $1 AND category_id = $2 LIMIT 1', [t, cid])
  if (rowCount) { await pool.query('UPDATE asset_categories SET active = FALSE WHERE tenant_id = $1 AND id = $2', [t, cid]); res.json({ deactivated: true }); return }
  // The standard set is re-created when none are left, so the last one stays
  const { rows: [n] } = await pool.query('SELECT COUNT(*)::int AS n FROM asset_categories WHERE tenant_id = $1', [t])
  if (n.n <= 1) throw new RuleError('Keep at least one category — edit it instead.')
  await pool.query('DELETE FROM asset_categories WHERE tenant_id = $1 AND id = $2', [t, cid])
  res.status(204).end()
})

// ── Register ────────────────────────────────────────────────────────────────────
router.get('/', READ, async (req, res) => {
  const { rows } = await pool.query(`${ASSET_SELECT} WHERE a.tenant_id = $1 ORDER BY a.asset_code`, [req.user!.tenantId])
  res.json(rows.map(withBook))
})

router.get('/:aid(\\d+)', READ, async (req, res) => {
  const t = req.user!.tenantId, aid = id(req.params.aid)
  const { rows: [a] } = await pool.query(`${ASSET_SELECT} WHERE a.tenant_id = $1 AND a.id = $2`, [t, aid])
  if (!a) { res.status(404).json({ error: 'Not found' }); return }
  const [hist, transfers, maint] = await Promise.all([
    pool.query('SELECT * FROM asset_depreciation WHERE tenant_id = $1 AND asset_id = $2 ORDER BY period_to, id', [t, aid]),
    pool.query('SELECT * FROM asset_transfers WHERE tenant_id = $1 AND asset_id = $2 ORDER BY date DESC, id DESC', [t, aid]),
    pool.query('SELECT * FROM asset_maintenance WHERE tenant_id = $1 AND asset_id = $2 ORDER BY date DESC, id DESC', [t, aid]),
  ])
  const live = isLive(a.status)
  res.json({
    ...withBook(a),
    depreciation: hist.rows.map(out),
    schedule: live ? projectSchedule(a, hist.rows) : projectSchedule({ ...a, method: 'NONE' }, hist.rows),
    transfers: transfers.rows.map(out),
    maintenance: maint.rows.map(out),
    maintenanceCost: r2(maint.rows.reduce((s, m) => s + num(m.cost), 0)),
  })
})

type AssetVals = {
  name: string; categoryId: number; serialNo: string; makeModel: string; branchCode: string; location: string; custodianId: number | null
  vendorName: string; invoiceNo: string; purchaseDate: string; inUseDate: string; cost: number; salvageValue: number
  method: string; usefulLifeMonths: number; wdvRatePct: number; status: string; warrantyUntil: string | null; amcUntil: string | null; insuranceUntil: string | null; notes: string
}
function assetVals(b: Record<string, unknown>): AssetVals {
  const name = str(b.name, 160)
  if (!name) throw new RuleError('Asset name is required.')
  const purchaseDate = day(b.purchaseDate, 'Purchase date')
  const inUseDate = isDay(b.inUseDate) ? String(b.inUseDate) : purchaseDate
  if (inUseDate < purchaseDate) throw new RuleError('"Put to use" date can\'t be before the purchase date.')
  const cost = r2(num(b.cost)), salvageValue = r2(num(b.salvageValue))
  if (cost <= 0 || cost > 1e13) throw new RuleError('Enter the asset cost.')
  if (salvageValue < 0 || salvageValue > cost) throw new RuleError('Salvage value must be between 0 and the cost.')
  const method = ['SLM', 'WDV', 'NONE'].includes(String(b.method)) ? String(b.method) : 'SLM'
  const usefulLifeMonths = Math.round(num(b.usefulLifeMonths)), wdvRatePct = num(b.wdvRatePct)
  if (method === 'SLM' && (usefulLifeMonths <= 0 || usefulLifeMonths > 1200)) throw new RuleError('Useful life must be between 1 and 1200 months.')
  if (method === 'WDV' && (wdvRatePct <= 0 || wdvRatePct > 100)) throw new RuleError('WDV rate must be between 0 and 100%.')
  const status = isLive(b.status) ? String(b.status) : 'Active'
  return {
    name, categoryId: id(b.categoryId), serialNo: str(b.serialNo, 80), makeModel: str(b.makeModel, 120), branchCode: str(b.branchCode, 20),
    location: str(b.location, 120), custodianId: Number(b.custodianId) > 0 ? Number(b.custodianId) : null,
    vendorName: str(b.vendorName, 160), invoiceNo: str(b.invoiceNo, 60), purchaseDate, inUseDate, cost, salvageValue,
    method, usefulLifeMonths: Math.max(0, usefulLifeMonths), wdvRatePct, status,
    warrantyUntil: optDay(b.warrantyUntil), amcUntil: optDay(b.amcUntil), insuranceUntil: optDay(b.insuranceUntil), notes: str(b.notes, 2000),
  }
}

router.post('/', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body ?? {}
  const v = assetVals(b)
  // Assets bought before using this system: depreciation already charged, up to a date
  const openingDep = r2(num(b.openingDep))
  const openingUpto = optDay(b.openingUpto)
  if (openingDep < 0 || openingDep > v.cost - v.salvageValue + 0.001) throw new RuleError('Depreciation already charged can\'t be more than cost less salvage value.')
  if (openingDep > 0 && !openingUpto) throw new RuleError('Enter the date the earlier depreciation runs up to.')
  if (openingUpto && openingUpto < v.inUseDate) throw new RuleError('Earlier depreciation date is before the asset was put to use.')
  const paidFrom = str(b.paidFrom, 20)
  const today = await tenantToday(pool, t)
  if (v.purchaseDate > today) throw new RuleError('Purchase date can\'t be in the future.')

  const row = await withTx(async c => {
    const { rows: [cat] } = await c.query('SELECT id FROM asset_categories WHERE tenant_id = $1 AND id = $2', [t, v.categoryId])
    if (!cat) throw new RuleError('Choose a category.')
    const code = await nextDocNo(c, 'assets', 'asset_code', t, str(b.assetCode, 30).toUpperCase(), 'AST')
    const coa = await assetAccount(c, t, v.categoryId)
    const { rows: [a] } = await c.query(
      `INSERT INTO assets (tenant_id, asset_code, name, category_id, serial_no, make_model, branch_code, location, custodian_id, vendor_name, invoice_no,
         purchase_date, in_use_date, cost, salvage_value, method, useful_life_months, wdv_rate_pct, opening_dep, accum_dep, depreciated_upto,
         asset_coa_code, status, warranty_until, amc_until, insurance_until, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19,$20,$21,$22,$23,$24,$25,$26,$27) RETURNING *`,
      [t, code, v.name, v.categoryId, v.serialNo, v.makeModel, v.branchCode, v.location, v.custodianId, v.vendorName, v.invoiceNo,
       v.purchaseDate, v.inUseDate, v.cost, v.salvageValue, v.method, v.usefulLifeMonths, v.wdvRatePct, openingDep, openingUpto,
       coa, v.status, v.warrantyUntil, v.amcUntil, v.insuranceUntil, v.notes, who(req)])
    if (paidFrom) await capitalise(c, t, a, paidFrom)
    return a
  })
  res.status(201).json(withBook(row))
})

router.put('/:aid(\\d+)', WRITE, async (req, res) => {
  const t = req.user!.tenantId, aid = id(req.params.aid)
  const v = assetVals(req.body ?? {})
  const row = await withTx(async c => {
    const { rows: [a] } = await c.query('SELECT * FROM assets WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [t, aid])
    if (!a) throw new RuleError('Not found.')
    if (!isLive(a.status)) throw new RuleError('A disposed asset can\'t be edited.')
    const { rowCount: depd } = await c.query('SELECT 1 FROM asset_depreciation WHERE asset_id = $1 LIMIT 1', [aid])
    // Once money or depreciation is in the ledger the figures behind it stay; method / life / salvage changes apply from now on
    if (a.purchase_voucher && (r2(num(a.cost)) !== v.cost || sqlDate(a.purchase_date) !== v.purchaseDate))
      throw new RuleError(`Cost and purchase date are posted in ${a.purchase_voucher} and can't be changed.`)
    if (depd && (sqlDate(a.in_use_date) !== v.inUseDate || r2(num(a.cost)) !== v.cost))
      throw new RuleError('Depreciation has been charged on this asset, so its cost and put-to-use date can\'t change.')
    if (v.salvageValue > r2(num(a.cost) - num(a.accum_dep)) + 0.001 && v.salvageValue !== r2(num(a.salvage_value)))
      throw new RuleError('Salvage value can\'t be more than the current book value.')
    if (v.cost < num(a.accum_dep)) throw new RuleError('Cost can\'t be less than depreciation already charged.')
    const coa = v.categoryId !== a.category_id && !a.purchase_voucher ? await assetAccount(c, t, v.categoryId) : a.asset_coa_code
    const { rows: [r] } = await c.query(
      `UPDATE assets SET name = $3, category_id = $4, serial_no = $5, make_model = $6, location = $7, custodian_id = $8, vendor_name = $9, invoice_no = $10,
              purchase_date = $11, in_use_date = $12, cost = $13, salvage_value = $14, method = $15, useful_life_months = $16, wdv_rate_pct = $17,
              status = $18, warranty_until = $19, amc_until = $20, insurance_until = $21, notes = $22, asset_coa_code = $23, branch_code = $24, updated_at = NOW()
        WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [t, aid, v.name, v.categoryId, v.serialNo, v.makeModel, v.location, v.custodianId, v.vendorName, v.invoiceNo, v.purchaseDate, v.inUseDate,
       v.cost, v.salvageValue, v.method, v.usefulLifeMonths, v.wdvRatePct, v.status, v.warrantyUntil, v.amcUntil, v.insuranceUntil, v.notes, coa,
       // Branch moves go through Transfer so they are logged; only a never-set branch can be filled in here
       a.branch_code || v.branchCode])
    return r
  })
  res.json(withBook(row))
})

router.delete('/:aid(\\d+)', WRITE, async (req, res) => {
  const t = req.user!.tenantId, aid = id(req.params.aid)
  const today = await tenantToday(pool, t)
  await withTx(async c => {
    const { rows: [a] } = await c.query('SELECT * FROM assets WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [t, aid])
    if (!a) throw new RuleError('Not found.')
    const { rowCount } = await c.query('SELECT 1 FROM asset_depreciation WHERE asset_id = $1 LIMIT 1', [aid])
    if (rowCount || a.disposal_voucher) throw new RuleError('Depreciation has been posted for this asset — dispose or write it off instead of deleting.')
    if (a.purchase_voucher) await reverseKeepingBranch(c, t, a.purchase_voucher, today)
    await c.query('DELETE FROM assets WHERE tenant_id = $1 AND id = $2', [t, aid])
  })
  res.status(204).end()
})

// ── Transfer ────────────────────────────────────────────────────────────────────
router.post('/:aid(\\d+)/transfer', WRITE, async (req, res) => {
  const t = req.user!.tenantId, aid = id(req.params.aid), b = req.body ?? {}
  const today = await tenantToday(pool, t)
  const date = isDay(b.date) ? String(b.date) : today
  if (date > today) throw new RuleError('Transfer date can\'t be in the future.')
  const row = await withTx(async c => {
    const { rows: [a] } = await c.query(
      `SELECT a.*, e.name AS custodian_name FROM assets a LEFT JOIN employees e ON e.id = a.custodian_id WHERE a.tenant_id = $1 AND a.id = $2 FOR UPDATE OF a`, [t, aid])
    if (!a) throw new RuleError('Not found.')
    if (!isLive(a.status)) throw new RuleError('A disposed asset can\'t be transferred.')
    const toBranch = str(b.toBranch, 20), toLocation = str(b.toLocation, 120)
    const toCustodian = Number(b.toCustodianId) > 0 ? Number(b.toCustodianId) : null
    let toName = ''
    if (toCustodian) {
      const { rows: [e] } = await c.query('SELECT name FROM employees WHERE tenant_id = $1 AND id = $2', [t, toCustodian])
      if (!e) throw new RuleError('Choose a valid employee.')
      toName = e.name
    }
    if (toBranch === (a.branch_code ?? '') && toLocation === (a.location ?? '') && toCustodian === a.custodian_id) throw new RuleError('Nothing changes — pick a new branch, location or custodian.')
    await c.query(
      `INSERT INTO asset_transfers (tenant_id, asset_id, date, from_branch, to_branch, from_location, to_location, from_custodian, to_custodian, reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [t, aid, date, a.branch_code ?? '', toBranch, a.location ?? '', toLocation, a.custodian_name ?? '', toName, str(b.reason, 300), who(req)])
    await postBranchTransfer(c, t, a, a.branch_code ?? '', toBranch, date)
    const { rows: [r] } = await c.query(
      'UPDATE assets SET branch_code = $3, location = $4, custodian_id = $5, updated_at = NOW() WHERE tenant_id = $1 AND id = $2 RETURNING *', [t, aid, toBranch, toLocation, toCustodian])
    return r
  })
  res.json(withBook(row))
})

// ── Disposal ────────────────────────────────────────────────────────────────────
router.get('/:aid(\\d+)/disposal-preview', READ, async (req, res) => {
  const t = req.user!.tenantId
  const { rows: [a] } = await pool.query('SELECT * FROM assets WHERE tenant_id = $1 AND id = $2', [t, id(req.params.aid)])
  if (!a) { res.status(404).json({ error: 'Not found' }); return }
  const date = isDay(req.query.date) ? String(req.query.date) : await tenantToday(pool, t)
  const c = a.method === 'NONE' ? null : calcDepreciation(a, date)
  const catchUp = c?.amount ?? 0
  res.json({ date, catchUp, bookValue: r2(num(a.cost) - num(a.accum_dep) - catchUp) })
})
router.post('/:aid(\\d+)/dispose', WRITE, async (req, res) => {
  const t = req.user!.tenantId, b = req.body ?? {}
  const today = await tenantToday(pool, t)
  const row = await withTx(c => dispose(c, t, id(req.params.aid), {
    date: day(b.date, 'Disposal date'), amount: num(b.amount), receivedIn: str(b.receivedIn, 20), writeOff: b.writeOff === true, notes: str(b.notes, 1000),
  }, today))
  res.json(withBook(row))
})

// ── Maintenance log ─────────────────────────────────────────────────────────────
const KINDS = ['Preventive', 'Breakdown', 'AMC Visit', 'Inspection', 'Upgrade']
const maintVals = (b: Record<string, unknown>, today: string) => {
  const date = isDay(b.date) ? String(b.date) : today
  const cost = r2(num(b.cost)), downtime = num(b.downtimeHours)
  if (cost < 0 || downtime < 0) throw new RuleError('Cost and downtime can\'t be negative.')
  const nextDue = optDay(b.nextDue)
  if (nextDue && nextDue <= date) throw new RuleError('Next due date must be after the service date.')
  return [date, KINDS.includes(String(b.kind)) ? String(b.kind) : 'Preventive', str(b.description, 500), str(b.vendorName, 160), cost, downtime,
    b.status === 'Open' ? 'Open' : 'Done', nextDue]
}
/** An open service record takes the asset out of use; closing or deleting the last one puts it back */
async function syncMaintenanceStatus(assetId: number) {
  await pool.query(
    `UPDATE assets SET status = CASE WHEN EXISTS (SELECT 1 FROM asset_maintenance m WHERE m.asset_id = assets.id AND m.status = 'Open')
                                     THEN 'In Maintenance' ELSE 'Active' END, updated_at = NOW()
      WHERE id = $1 AND status IN ('Active','In Maintenance')
        AND (status = 'In Maintenance') <> EXISTS (SELECT 1 FROM asset_maintenance m WHERE m.asset_id = assets.id AND m.status = 'Open')`, [assetId])
}
router.get('/maintenance', READ, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT m.*, a.asset_code, a.name AS asset_name FROM asset_maintenance m JOIN assets a ON a.id = m.asset_id
      WHERE m.tenant_id = $1 ORDER BY m.date DESC, m.id DESC LIMIT 500`, [req.user!.tenantId])
  res.json(rows.map(out))
})
router.post('/:aid(\\d+)/maintenance', WRITE, async (req, res) => {
  const t = req.user!.tenantId, aid = id(req.params.aid)
  const { rows: [a] } = await pool.query('SELECT id, status FROM assets WHERE tenant_id = $1 AND id = $2', [t, aid])
  if (!a) { res.status(404).json({ error: 'Not found' }); return }
  const vals = maintVals(req.body ?? {}, await tenantToday(pool, t))
  const { rows: [r] } = await pool.query(
    `INSERT INTO asset_maintenance (tenant_id, asset_id, date, kind, description, vendor_name, cost, downtime_hours, status, next_due, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [t, aid, ...vals, who(req)])
  await syncMaintenanceStatus(aid)
  res.status(201).json(out(r))
})
router.put('/maintenance/:mid', WRITE, async (req, res) => {
  const t = req.user!.tenantId, mid = id(req.params.mid)
  const vals = maintVals(req.body ?? {}, await tenantToday(pool, t))
  const { rows: [r] } = await pool.query(
    `UPDATE asset_maintenance SET date = $3, kind = $4, description = $5, vendor_name = $6, cost = $7, downtime_hours = $8, status = $9, next_due = $10
      WHERE tenant_id = $1 AND id = $2 RETURNING *`, [t, mid, ...vals])
  if (!r) { res.status(404).json({ error: 'Not found' }); return }
  await syncMaintenanceStatus(r.asset_id)
  res.json(out(r))
})
router.delete('/maintenance/:mid', WRITE, async (req, res) => {
  const { rows: [r] } = await pool.query('DELETE FROM asset_maintenance WHERE tenant_id = $1 AND id = $2 RETURNING asset_id', [req.user!.tenantId, id(req.params.mid)])
  if (r) await syncMaintenanceStatus(r.asset_id)
  res.status(204).end()
})

// ── Depreciation runs ───────────────────────────────────────────────────────────
router.get('/depreciation/preview', READ, async (req, res) => {
  const t = req.user!.tenantId
  const upto = day(req.query.upto, 'Period end')
  const items = await previewRun(pool, t, upto)
  res.json({
    upto, total: r2(items.reduce((s, i) => s + i.calc.amount, 0)),
    items: items.map(({ asset: a, calc }) => ({
      id: a.id, assetCode: a.asset_code, name: a.name, categoryName: a.category_name, branchCode: a.branch_code, method: a.method,
      from: calc.from, to: calc.to, days: calc.days, opening: calc.opening, amount: calc.amount, closing: calc.closing,
    })),
  })
})
router.get('/depreciation/runs', READ, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM asset_dep_runs WHERE tenant_id = $1 ORDER BY id DESC LIMIT 200', [req.user!.tenantId])
  res.json(rows.map(out))
})
router.get('/depreciation/runs/:rid', READ, async (req, res) => {
  const t = req.user!.tenantId
  const { rows } = await pool.query(
    `SELECT d.*, a.asset_code, a.name FROM asset_depreciation d JOIN assets a ON a.id = d.asset_id WHERE d.tenant_id = $1 AND d.run_id = $2 ORDER BY a.asset_code`, [t, id(req.params.rid)])
  res.json(rows.map(out))
})
router.post('/depreciation/runs', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  const upto = day(req.body?.upto, 'Period end')
  const today = await tenantToday(pool, t)
  const run = await withTx(c => postRun(c, t, upto, today, who(req)))
  res.status(201).json(out(run))
})
router.post('/depreciation/runs/:rid/undo', WRITE, async (req, res) => {
  const t = req.user!.tenantId
  await withTx(c => undoRun(c, t, id(req.params.rid)))
  res.json({ ok: true })
})

export default router
