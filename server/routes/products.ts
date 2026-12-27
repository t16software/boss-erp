import { Router, type Request, type Response, type NextFunction } from 'express'
import pool, { withAllBranches } from '../db.js'
import { crudRouter } from '../lib/crud.js'
import { limitProducts } from '../middleware/planLimits.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { todayStr } from '../lib/sales-rules.js'
import { postOpeningStock } from '../lib/sales-effects.js'
import { codeNotReused } from '../lib/codes.js'
import { wholeRupeePrices, roundRupee } from '../lib/wholeRupee.js'

const categoriesRouter = crudRouter({
  table: 'product_categories',
  orderBy: 'name',
  searchColumns: ['name'],
  softDelete: true,
})

const productsRouter = crudRouter({
  table: 'products',
  orderBy: 'name',
  searchColumns: ['name', 'code', 'hsn'],
  softDelete: true,
  preCreate: limitProducts(),
})

/**
 * Stock only changes through stock movements (opening stock, GRN, delivery / invoice, adjustment,
 * transfer, production), so the stock register always adds up to the product's stock.
 *   create  a starting quantity becomes an "Opening Stock" movement
 *   update  stock in the body is ignored — a product form saved with an old figure must not
 *           overwrite stock that sales or purchases changed meanwhile
 */
const stockKeys = ['stockQty', 'stock_qty'] as const
const openingStock = (req: Request, res: Response, next: NextFunction) => {
  const b = req.body as Record<string, unknown>
  const qty = Math.max(0, Number(b.stockQty ?? b.stock_qty) || 0)
  for (const k of stockKeys) delete b[k]
  if (!qty) { next(); return }
  // After the product row is created (stock 0), record the opening stock and set the quantity
  const json = res.json.bind(res)
  res.json = ((row: Record<string, unknown>) => {
    if (res.statusCode !== 201 || !row?.id) return json(row)
    const t = req.user!.tenantId
    void (async () => {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const { rows: [p] } = await client.query('SELECT id, code, name, unit, type, purchase_price FROM products WHERE id = $1 AND tenant_id = $2', [row.id, t])
        if (p && p.type !== 'Service') {
          const cost = Number(p.purchase_price) || 0
          const movNo = `OPEN-${p.id}-${p.code}`.slice(0, 40)
          await client.query(
            `INSERT INTO stock_movements (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost, reference_no, notes)
             VALUES ($1,$2,$3,'Opening Stock',$4,$5,$6,$7,$8,$9,$10,'Opening stock','Entered when the product was created')`,
            [t, movNo, todayStr(), p.id, p.code, p.name, p.unit ?? 'Nos', qty, cost, Math.round(qty * cost * 100) / 100])
          // …and its value in the books: DR Stock in Hand, CR Opening Balance Equity
          await postOpeningStock(client, t, movNo, todayStr(), '', qty * cost, `${p.code} ${p.name}`)
          await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2', [qty, p.id])
          row.stockQty = qty
        }
        await client.query('COMMIT')
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {})
        console.error('[products] opening stock', (e as Error).message)
      } finally { client.release() }
      json(row)
    })()
    return res
  }) as typeof res.json
  next()
}
const ignoreStock = (req: Request, _res: Response, next: NextFunction) => {
  const b = req.body as Record<string, unknown>
  for (const k of stockKeys) delete b[k]
  next()
}

/**
 * Bulk delete (Admins) — e.g. to clear the catalogue before uploading it again. Soft delete, like a single
 * delete: the rows move to Show Deleted (restorable) and documents that used them keep their history.
 * Uploading the product file again brings a deleted product back by its code, updated (tenantConfig import).
 *   body: { ids: number[] } or { all: true };  withProducts / withCategories also deletes the other list
 */
function bulkIds(body: unknown): { ids: number[] | null; all: boolean; error?: string } {
  const b = (body ?? {}) as { ids?: unknown; all?: unknown }
  if (b.all === true) return { ids: null, all: true }
  if (!Array.isArray(b.ids) || !b.ids.length) return { ids: null, all: false, error: 'Choose what to delete.' }
  const ids = [...new Set(b.ids.map(Number))].filter(n => Number.isInteger(n) && n > 0)
  if (!ids.length || ids.length > 10000) return { ids: null, all: false, error: 'Choose what to delete.' }
  return { ids, all: false }
}

const bulkProducts = async (req: Request, res: Response) => {
  const { ids, all, error } = bulkIds(req.body)
  if (error) { res.status(400).json({ error }); return }
  const t = req.user!.tenantId
  const withCategories = (req.body as { withCategories?: unknown }).withCategories === true
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rowCount: products } = await c.query(
      `UPDATE products SET deleted_at = NOW() WHERE tenant_id = $1 AND deleted_at IS NULL ${all ? '' : 'AND id = ANY($2)'}`,
      all ? [t] : [t, ids])
    let categories = 0
    if (withCategories && all) {
      ({ rowCount: categories } = await c.query('UPDATE product_categories SET deleted_at = NOW() WHERE tenant_id = $1 AND deleted_at IS NULL', [t]) as { rowCount: number })
    }
    await c.query('COMMIT')
    res.json({ products: products ?? 0, categories })
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
}

const bulkCategories = async (req: Request, res: Response) => {
  const { ids, all, error } = bulkIds(req.body)
  if (error) { res.status(400).json({ error }); return }
  const t = req.user!.tenantId
  const withProducts = (req.body as { withProducts?: unknown }).withProducts === true
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rows } = await c.query<{ id: number }>(
      `UPDATE product_categories SET deleted_at = NOW() WHERE tenant_id = $1 AND deleted_at IS NULL ${all ? '' : 'AND id = ANY($2)'} RETURNING id`,
      all ? [t] : [t, ids])
    let products = 0
    if (withProducts && rows.length) {
      ({ rowCount: products } = await c.query('UPDATE products SET deleted_at = NOW() WHERE tenant_id = $1 AND deleted_at IS NULL AND category_id = ANY($2)',
        [t, rows.map(r => r.id)]) as { rowCount: number })
    }
    await c.query('COMMIT')
    res.json({ categories: rows.length, products })
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
}

const router = Router()
router.post('/bulk-delete', authenticate, requireRole('Super Admin', 'Admin'), bulkProducts)
router.post('/categories/bulk-delete', authenticate, requireRole('Super Admin', 'Admin'), bulkCategories)
router.use('/categories', categoriesRouter)
/**
 * GET /api/products/next-code — the code offered on a new product: P001, P002 … after the highest P-number used by any
 * product, live or deleted, in any branch (the same series new items received on a purchase take).
 */
router.get('/next-code', authenticate, async (req, res, next) => {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const { rows: [r] } = await withAllBranches(c, () => c.query<{ n: number | null }>(
      `SELECT MAX(SUBSTRING(code FROM '^[Pp]([0-9]+)$')::int) AS n FROM products WHERE tenant_id = $1`, [req.user!.tenantId]))
    await c.query('COMMIT')
    res.json({ code: `P${String((r?.n ?? 0) + 1).padStart(3, '0')}` })
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); next(err) } finally { c.release() }
})
const productCode = codeNotReused('products', 'code', 'code', 'product')
/** Whole-rupee prices (Finance & Tax): purchase and selling prices rounded as they are saved */
const wholeRupee = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    if (await wholeRupeePrices(pool, req.user!.tenantId)) {
      const b = req.body as Record<string, unknown>
      for (const k of ['purchasePrice', 'purchase_price', 'sellingPrice', 'selling_price']) if (k in b) b[k] = roundRupee(b[k])
    }
    next()
  } catch (err) { next(err) }
}
router.post('/', authenticate, productCode, wholeRupee, openingStock)
router.put('/:id', authenticate, productCode, wholeRupee, ignoreStock)
router.use(productsRouter)

export default router
